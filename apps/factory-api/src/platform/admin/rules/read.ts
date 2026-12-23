import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { changesOf, FACTORY_RULES, sameAnswer, type RuleChange } from '@nexus/factory-domain/org/rules'
import type { CommandCaller } from '../../../core/command'
import type { RuleView } from './contract'
import { COMPANY_READS, SITE_READS, type Found } from './sources'

/**
 * GET /admin/rules: the rules of a company (and of a site of it), each from its own part's read (./sources), in the order of the list
 * (factory-domain org/rules), with who changed it last, when and how often: only
 * changes of the row its answer comes from (another company's, or the one for every company while this one has its own, are not its changes).
 */

/** Not the reader's: their role does not open that part, or not at this company or site. The list has nothing of it. */
const notTheirs = (error: unknown): boolean => error instanceof ForbiddenError || error instanceof NotFoundError

/** A few reads at a time: one page never takes every connection of the server. */
const TOGETHER = 4

async function gather(reads: ReadonlyArray<() => Promise<readonly Found[]>>): Promise<Found[]> {
  const found: (readonly Found[])[] = Array.from({ length: reads.length }, () => [])
  let next = 0
  const work = async () => {
    while (next < reads.length) {
      const index = next++
      found[index] = await reads[index]!().catch((error: unknown) => {
        if (notTheirs(error)) return []
        throw error
      })
    }
  }
  await Promise.all(Array.from({ length: Math.min(TOGETHER, reads.length) }, work))
  return found.flat()
}

export const isChanged = (found: Found): boolean => (found.cost ? found.cost.now !== null : found.price ? found.price.now !== null : found.margin ? !sameAnswer(found.margin.nowPct, found.margin.usualPct) : !sameAnswer(found.now, found.usual))

/** Every rule the reader may read there, as its part answers it. */
export async function foundOf(caller: CommandCaller, query: { readonly companyId: string; readonly siteId?: string | undefined }): Promise<Found[]> {
  const { companyId, siteId } = query
  if (siteId !== undefined) {
    const site = await caller.withClient((client) => client.site.findUnique({ where: { id: siteId }, select: { companyId: true } }))
    if (site?.companyId !== companyId) throw new NotFoundError('Site not found.')
  }
  return gather([...COMPANY_READS.map((read) => () => read(caller, companyId)), ...(siteId === undefined ? [] : SITE_READS.map((read) => () => read(caller, siteId, companyId)))])
}

export async function rulesOf(caller: CommandCaller, query: { readonly companyId: string; readonly siteId?: string | undefined }): Promise<{ rules: RuleView[]; changed: number }> {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  const { companyId, siteId } = query
  const found = await foundOf(caller, query)
  const trail = found.length === 0 ? null : await trailOf(caller, rowsAt(context.tenantId, query), [...new Set(found.map((rule) => rule.trail.type))])

  const byId = new Map(found.map((rule) => [rule.id, rule]))
  const rules = FACTORY_RULES.flatMap((entry): RuleView[] => {
    const rule = byId.get(entry.id)
    if (!rule) return []
    const changes = trail ? changesOfRule(trail.changes, rule, { tenantId: context.tenantId, companyId, siteId }) : []
    const last = changes[0] ?? null
    const mine = changes.find((change) => change.actorId === context.actorId)
    const other = isChanged(rule)
    const name = last?.actorId ? trail?.names.get(last.actorId) : undefined
    return [
      {
        id: rule.id,
        now: rule.now,
        usual: rule.usual,
        ...(rule.cost ? { cost: asMoney('cost', { ...rule.cost }) } : {}),
        ...(rule.margin ? { margin: asMoney('margin', { ...rule.margin }) } : {}),
        ...(rule.price ? { price: asMoney('price', { ...rule.price }) } : {}),
        ...(rule.others ? { others: { ...rule.others } } : {}),
        changed: other && last !== null,
        fromStart: other && last === null,
        times: changes.length,
        changedAt: last ? toUtcIso(last.at) : null,
        changedBy: last?.actorId && name ? { id: last.actorId, name } : null,
        mineAt: mine ? toUtcIso(mine.at) : null,
        mayChange: rule.mayChange,
        mayGoBack: other && rule.mayChange && rule.save !== null,
      },
    ]
  })
  return { rules, changed: rules.filter((rule) => rule.changed).length }
}

type Place = { readonly tenantId: string; readonly companyId: string; readonly siteId?: string | undefined }
/** The settings rows a place's answers may come from: the one for every company, the company's, the site's. */
export const rowsAt = (tenantId: string, place: { readonly companyId: string; readonly siteId?: string | undefined }): string[] => [tenantId, place.companyId, ...(place.siteId === undefined ? [] : [place.siteId])]
/**
 * The changes of one rule, newest first. While the company (or the site) has its own answer: only its own row's, never a later one for every
 * company. While it follows the answer for every company: that row's, and its own row's (it had an answer there and gave it up).
 */
export function changesOfRule<Change extends RuleChange & { readonly recordId: string }>(changes: readonly Change[], rule: Found, place: Place): Change[] {
  const rows = rule.trail.at === 'company' ? [place.companyId] : rule.trail.at === 'site' ? [place.siteId] : [place.tenantId, place.companyId]
  const usual = rule.margin ? rule.margin.usualPct : rule.cost || rule.price ? null : rule.usual
  return changesOf(changes.filter((change) => rows.includes(change.recordId)), rule.trail.type, rule.trail.paths, usual)
}

/** The newest changes of these settings rows (the company's, the site's and the one for every company), with the names of who made them. */
export async function trailOf(caller: CommandCaller, recordIds: string[], types: string[]) {
  return caller.withClient(async (client) => {
    const changes = await client.auditLog.findMany({
      where: { recordType: { in: types }, recordId: { in: recordIds } },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: 1000,
      select: { recordType: true, recordId: true, at: true, actorId: true, before: true, after: true, reason: true },
    })
    const actors = [...new Set(changes.flatMap((change) => (change.actorId ? [change.actorId] : [])))]
    const users = actors.length === 0 ? [] : await client.user.findMany({ where: { id: { in: actors } }, select: { id: true, displayName: true } })
    return { changes, names: new Map(users.map((user) => [user.id, user.displayName])) }
  })
}
