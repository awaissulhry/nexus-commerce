import { COMPANIES_MANAGE, COMPANIES_VIEW, SITES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../setup/read'
import type { AwayResult } from './contract'
import { standingOf } from './read'

/**
 * The way back of a new company, and the way out of an old one:
 *
 *   POST /org/companies/:id/put-away     the company and its open sites leave every list, in one press. Nothing is deleted: its papers, its
 *                                        history and its short code stay. Refused, with what still stands there, while anything of
 *                                        ./read standingOf is open, and for the last company in use.
 *   POST /org/companies/:id/open-again   the company, and exactly the sites that were put away with it (its audit row names them), are
 *                                        back as they were.
 *
 * Both need companies.manage and sites.manage of the company.
 */

const PUT_AWAY = 'org.putCompanyAway'
const ROW = { id: true, code: true, legalName: true, tradeName: true, status: true, version: true } as const

async function managed(caller: CommandCaller, companyId: string): Promise<void> {
  const actor = actorOf(officeContextOf(caller))
  const row = isUuid(companyId) && can(actor, COMPANIES_VIEW, { companyId }) ? await caller.withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { id: true } })) : null
  if (!row) throw new NotFoundError('Company not found.')
  if (!can(actor, COMPANIES_MANAGE, { companyId }) || !can(actor, SITES_MANAGE, { companyId })) throw new ForbiddenError()
}

const answer = (row: { readonly id: string; readonly legalName: string; readonly tradeName: string | null; readonly status: AwayResult['company']['status']; readonly version: number }, sites: number): AwayResult => ({
  company: { id: row.id, name: row.tradeName?.trim() || row.legalName, status: row.status, version: row.version },
  sites,
})

/** One company at a time is put away or opened: two at once could each leave the other as the last one. */
const lock = (tools: CommandTools) => tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.company-away', current_setting('factory.tenant_id', true)), 0))`

async function turn(tools: CommandTools, siteIds: readonly string[], status: 'ACTIVE' | 'ARCHIVED'): Promise<void> {
  const { tx, audit } = tools
  const from = status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE'
  for (const id of siteIds) {
    const site = await tx.site.update({ where: { id }, data: { status }, select: { companyId: true, code: true } })
    audit({ recordType: 'Site', recordId: id, companyId: site.companyId, siteId: id, before: { status: from }, after: { status } })
  }
}

export async function putCompanyAway(caller: CommandCaller, companyId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<AwayResult> {
  await managed(caller, companyId)
  const actor = actorOf(officeContextOf(caller))
  const { result } = await command(caller, { name: PUT_AWAY, idempotencyKey, input: { companyId, ...body }, record: { type: 'Company', id: companyId, expectedVersion: body.version } }, async (tools) => {
    const { tx, audit } = tools
    await lock(tools)
    // An order (a bill, a worker …) being written for it right now is finished first, and then stands in the way as any other.
    // The other half stays open for a moment: one that read the company as in use and is written only after this press still lands in the closed
    // company. From then on no door leads in: the office asks at every request, the portal and the mail door too. Nothing is lost: "Open it
    // again" brings the company back with it.
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId}::uuid FOR UPDATE`
    const before = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: ROW })
    if (before.status !== 'ACTIVE') throw new InvalidStateError('The company is put away already.', 'La società è già via.')
    if ((await tx.company.count({ where: { status: 'ACTIVE' } })) <= 1) throw new DomainError('conflict', 'It is the only company in use: it stays.', [{ path: 'refusal/LAST', ...inWords('It is the only company in use: it stays.', 'È l’unica società in uso: resta.') }])
    const standing = await standingOf(tx, actor, companyId)
    if (standing.length > 0) {
      throw new DomainError(
        'conflict',
        'Something still stands in the company: finish it or move it first.',
        standing.map((entry) => {
          const line = `${entry.count}${entry.names.length > 0 ? `: ${entry.names.join(', ')}` : ''}`
          return { path: `standing/${entry.what}`, ...inWords(line, line) }
        }),
        { en: 'Something still stands in the company: finish it or move it first.', it: 'Nella società c’è ancora qualcosa: prima finiscilo o spostalo.' },
      )
    }
    const sites = (await tx.site.findMany({ where: { companyId, status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { id: true } })).map((site) => site.id)
    await turn(tools, sites, 'ARCHIVED')
    const row = await tx.company.update({ where: { id: companyId }, data: { status: 'ARCHIVED' }, select: ROW })
    audit({ recordType: 'Company', recordId: companyId, companyId, before: { status: 'ACTIVE' }, after: { status: 'ARCHIVED', sites } })
    return answer(row, sites.length)
  })
  return result
}

export async function openCompanyAgain(caller: CommandCaller, companyId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<AwayResult> {
  await managed(caller, companyId)
  const { result } = await command(caller, { name: 'org.openCompanyAgain', idempotencyKey, input: { companyId, ...body }, record: { type: 'Company', id: companyId, expectedVersion: body.version } }, async (tools) => {
    const { tx, audit } = tools
    await lock(tools)
    const before = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: ROW })
    if (before.status !== 'ARCHIVED') throw new InvalidStateError('The company is in use.', 'La società è in uso.')
    const away = await tx.auditLog.findFirst({ where: { recordType: 'Company', recordId: companyId, action: PUT_AWAY }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
    const named = (away?.after as { readonly sites?: unknown } | null | undefined)?.sites
    // A company put away on the older way (its sites first, one by one) names none: its sites are opened on their own page.
    const ids = Array.isArray(named) ? named.filter((id): id is string => typeof id === 'string' && isUuid(id)) : []
    const sites = (await tx.site.findMany({ where: { id: { in: ids }, companyId, status: 'ARCHIVED' }, orderBy: { id: 'asc' }, select: { id: true } })).map((site) => site.id)
    const row = await tx.company.update({ where: { id: companyId }, data: { status: 'ACTIVE' }, select: ROW })
    await turn(tools, sites, 'ACTIVE')
    audit({ recordType: 'Company', recordId: companyId, companyId, before: { status: 'ARCHIVED' }, after: { status: 'ACTIVE', sites } })
    return answer(row, sites.length)
  })
  return result
}
