import type { Prisma } from '@nexus/factory-db'
import { SITES_MANAGE, SITES_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { languageOfWorker, planFloorLanguages, type LanguageState } from '@nexus/factory-domain/privacy/floor-languages'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import type { FloorLanguagesSiteView, SetFloorLanguagesBody } from './contract'

/**
 * The floor languages of the sites (B-W2a-41; PLT-128; design admin.languages "Floor languages"; GATE-PRIVACY):
 *
 *   GET /org/floor-languages                 every site the reader sees (sites.view) with the languages its tablets
 *                                            offer, the active workers per language (workers.view there), and the
 *                                            languages of its company's worker notice in force
 *   PUT /org/sites/:siteId/floor-languages   the site's languages after the change (sites.manage): an ADDED language
 *                                            needs the worker notice in force in it (its text or PDF), a REMOVED one
 *                                            no active worker who reads it (factory-domain privacy/floor-languages);
 *                                            one command on the Site (its version), audited from → to.
 *
 * And by itself, inside another command (audited as the same act): with a worker who reads a language the notice in force has
 * (languageOnForWorker), and with the notice that brings a language somebody reads (languagesOnWithNotice).
 *
 * The floor reads Site.floorLocales from its own Site row (Owner: the mechanism ships with Italian and English; each
 * new language needs the Owner's list, Q23, and the consultant's notice text).
 */

type Client = Prisma.TransactionClient
const WORKERS_VIEW = 'workers.view' satisfies Permission

const actorOfCaller = (caller: CommandCaller): Actor => {
  if (!caller.factoryContext) throw new ApiError('unauthenticated')
  return actorOf(caller.factoryContext)
}

const SITE = { id: true, companyId: true, code: true, name: true, status: true, floorLocales: true, version: true, company: { select: { code: true, legalName: true } } } as const satisfies Prisma.SiteSelect
type SiteRow = Prisma.SiteGetPayload<{ select: typeof SITE }>

/** The worker notice in force per company: its id, label and languages. */
export async function noticesOf(client: Pick<Client, 'privacyNotice'>, companyIds: readonly string[]): Promise<Map<string, { id: string; label: string; locales: string[] }>> {
  const out = new Map<string, { id: string; label: string; locales: string[] }>()
  if (companyIds.length === 0) return out
  const notices = await client.privacyNotice.findMany({
    where: { companyId: { in: [...new Set(companyIds)] }, kind: 'WORKER_FLOOR', status: 'PUBLISHED' },
    select: { id: true, companyId: true, label: true, texts: { select: { locale: true }, orderBy: { locale: 'asc' } } },
  })
  for (const notice of notices) out.set(notice.companyId, { id: notice.id, label: notice.label, locales: notice.texts.map((text) => text.locale) })
  return out
}

/** Active workers per language at each site (only the sites whose workers the reader may see). */
async function workersOf(client: Client, actor: Actor, sites: readonly SiteRow[]): Promise<Map<string, Record<string, number>>> {
  const seen = sites.filter((site) => can(actor, WORKERS_VIEW, { companyId: site.companyId, siteId: site.id }))
  const out = new Map<string, Record<string, number>>()
  if (seen.length === 0) return out
  for (const site of seen) out.set(site.id, {})
  const rows = await client.worker.groupBy({ by: ['siteId', 'locale'], where: { siteId: { in: seen.map((site) => site.id) }, status: 'ACTIVE' }, _count: { _all: true } })
  for (const row of rows) out.get(row.siteId)![row.locale] = row._count._all
  return out
}

function viewOf(site: SiteRow, actor: Actor, notices: Map<string, { id: string; label: string; locales: string[] }>, workers: Map<string, Record<string, number>>): FloorLanguagesSiteView {
  return {
    id: site.id,
    companyId: site.companyId,
    companyCode: site.company.code,
    companyName: site.company.legalName,
    code: site.code,
    name: site.name,
    status: site.status,
    locales: [...site.floorLocales],
    version: site.version,
    workers: workers.get(site.id) ?? null,
    notice: notices.get(site.companyId) ?? null,
    canManage: site.status === 'ACTIVE' && can(actor, SITES_MANAGE, { companyId: site.companyId, siteId: site.id }),
  }
}

/** GET /org/floor-languages. */
export async function listFloorLanguages(caller: CommandCaller, query: { companyId?: string | undefined; includeArchived?: boolean | undefined }): Promise<FloorLanguagesSiteView[]> {
  const actor = actorOfCaller(caller)
  const scope = scopeWhere(actor, SITES_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput
  return caller.withClient(async (client) => {
    const sites = await client.site.findMany({
      where: { AND: [scope, query.companyId ? { companyId: query.companyId } : {}, query.includeArchived ? {} : { status: 'ACTIVE' }] },
      select: SITE,
      orderBy: [{ company: { code: 'asc' } }, { code: 'asc' }],
      take: 500,
    })
    const notices = await noticesOf(client, sites.map((site) => site.companyId))
    const workers = await workersOf(client, actor, sites)
    return sites.map((site) => viewOf(site, actor, notices, workers))
  })
}

/** org.setFloorLanguages: the site's languages after the change, the rules of planFloorLanguages, one audit row. */
export async function setFloorLanguages(caller: CommandCaller, siteId: string, input: SetFloorLanguagesBody, idempotencyKey?: string): Promise<FloorLanguagesSiteView> {
  const actor = actorOfCaller(caller)
  const site = await caller.withClient(async (client) => {
    const found = isUuid(siteId) ? await client.site.findUnique({ where: { id: siteId }, select: SITE }) : null
    if (!found || !can(actor, SITES_VIEW, { companyId: found.companyId, siteId: found.id })) throw new NotFoundError('Site not found.')
    return found
  })
  if (!can(actor, SITES_MANAGE, { companyId: site.companyId, siteId: site.id })) throw new ForbiddenError()
  if (site.status !== 'ACTIVE') throw new DomainError('invalid_state', 'The site is archived.', [{ path: 'params/siteId', message: 'archived' }], { en: 'The site is archived.', it: 'Lo stabilimento è archiviato.' })
  const { result } = await command(
    caller,
    { name: 'org.setFloorLanguages', idempotencyKey, input: { siteId, ...input }, record: { type: 'Site', id: site.id, expectedVersion: input.version } },
    async ({ tx, audit }) => {
      const current = await tx.site.findUniqueOrThrow({ where: { id: site.id }, select: SITE })
      const notice = (await noticesOf(tx, [current.companyId])).get(current.companyId) ?? null
      const counts = await tx.worker.groupBy({ by: ['locale'], where: { siteId: current.id, status: 'ACTIVE' }, _count: { _all: true } })
      const plan = planFloorLanguages(input.locales, {
        current: current.floorLocales,
        noticeLanguages: notice ? notice.locales : null,
        workersByLanguage: Object.fromEntries(counts.map((row) => [row.locale, row._count._all])),
      })
      if (plan.problems.length > 0) throw new DomainError('conflict', plan.problems[0]!.message, [...plan.problems])
      await tx.site.update({ where: { id: current.id }, data: { floorLocales: [...plan.locales] }, select: { id: true } })
      audit({
        recordType: 'Site',
        recordId: current.id,
        companyId: current.companyId,
        siteId: current.id,
        before: { floorLocales: current.floorLocales },
        after: { floorLocales: plan.locales, added: plan.added, removed: plan.removed, notice: notice ? notice.label : null },
        ...(input.reason ? { reason: input.reason } : {}),
      })
      const saved = await tx.site.findUniqueOrThrow({ where: { id: current.id }, select: SITE })
      return viewOf(saved, actor, new Map(notice ? [[saved.companyId, notice]] : []), await workersOf(tx, actor, [saved]))
    },
  )
  return result
}

// ---- a language that comes on by itself ------------------------------------------------------------------------------

type Tools = Pick<CommandTools, 'tx' | 'audit'>

/** Switches a language on for a site that lacks it; the row is held first, so two people who add a worker at once lose neither language. */
async function switchOn(tools: Tools, siteId: string, locale: string): Promise<void> {
  const { tx, audit } = tools
  await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${siteId}::uuid FOR UPDATE`
  const site = await tx.site.findUniqueOrThrow({ where: { id: siteId }, select: { companyId: true, floorLocales: true } })
  if (site.floorLocales.includes(locale)) return
  const floorLocales = [...site.floorLocales, locale]
  await tx.site.update({ where: { id: siteId }, data: { floorLocales, version: { increment: 1 } }, select: { id: true } })
  audit({ action: 'org.setFloorLanguages', recordType: 'Site', recordId: siteId, companyId: site.companyId, siteId, before: { floorLocales: site.floorLocales }, after: { floorLocales, added: [locale], removed: [] } })
}

/**
 * A worker at the site reads this language: it comes on for the site when the company's worker notice in force has it. No right over the
 * site is asked for it: who may add the worker may let them read the floor, and only a language with its notice ever comes on.
 */
export async function languageOnForWorker(tools: Tools, site: { readonly id: string; readonly companyId: string }, locale: string): Promise<{ locale: string; state: LanguageState; site: string }> {
  const now = await tools.tx.site.findUniqueOrThrow({ where: { id: site.id }, select: { name: true, floorLocales: true } })
  const notice = (await noticesOf(tools.tx, [site.companyId])).get(site.companyId) ?? null
  const state = languageOfWorker(locale, { current: now.floorLocales, noticeLanguages: notice?.locales ?? null })
  if (state === 'ON') await switchOn(tools, site.id, locale)
  return { locale, state, site: now.name }
}

/** A worker notice comes into force: at every active site of the company, each language it brings that somebody there reads comes on. */
export async function languagesOnWithNotice(tools: Tools, companyId: string, noticeLanguages: readonly string[]): Promise<{ site: string; locales: string[] }[]> {
  const sites = await tools.tx.site.findMany({ where: { companyId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true, name: true, floorLocales: true } })
  if (sites.length === 0) return []
  const read = await tools.tx.worker.groupBy({ by: ['siteId', 'locale'], where: { siteId: { in: sites.map((site) => site.id) }, status: 'ACTIVE' }, orderBy: [{ siteId: 'asc' }, { locale: 'asc' }], _count: { _all: true } })
  const out: { site: string; locales: string[] }[] = []
  for (const site of sites) {
    const locales = read.filter((row) => row.siteId === site.id && languageOfWorker(row.locale, { current: site.floorLocales, noticeLanguages }) === 'ON').map((row) => row.locale)
    for (const locale of locales) await switchOn(tools, site.id, locale)
    if (locales.length > 0) out.push({ site: site.name, locales })
  }
  return out
}
