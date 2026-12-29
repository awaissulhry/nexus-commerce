/**
 * What a person does on Pricing › Auto-pricing: use a suggestion or say no, make and change rules, stop and start.
 * "Use this price" goes the way of a typed price (`prices/price-change.ts`): the same checks, 30 seconds, Undo.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { auditLogService } from '../../audit-log.service.js'
import { readEngineSwitch, recordEngineSwitch } from '../../automation/engine-switch.service.js'
import type { AutomationLevel } from '../../automation/automation-levels.js'
import { cents } from '../prices/price-now.js'
import { savePrices, type PriceAnswer, type Yes } from '../prices/price-change.js'
import { forgetPrices } from '../prices/prices-read.js'
import { goneNow } from './suggestions.js'
import { isKind, KINDS, paramsOf, ruleMark, type RuleKind, type RuleParams } from './rules.js'

export class AutoAskError extends Error { constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) { super(message) } }

// ── suggestions ──
export interface UseAnswer extends PriceAnswer { /** Suggestions that were answered before, or whose reason is gone. */ gone: number }
export async function useSuggestions(ids: readonly string[], opts: { by: string | null; yes?: readonly Yes[]; now?: Date }): Promise<UseAnswer> {
  const now = opts.now ?? new Date()
  const rows = await prisma.repricingDecision.findMany({ where: { id: { in: [...new Set(ids)].slice(0, 2000) }, state: 'WAITS', waitsFor: { not: null } }, include: { rule: { select: { id: true, name: true, enabled: true, removedAt: true } } } })
  const answer = await savePrices(rows.map((d) => ({ listingId: d.waitsFor!, priceCents: cents(d.newPrice)!, seenCents: cents(d.oldPrice), currency: d.currency ?? undefined })), {
    by: opts.by, yes: opts.yes, source: 'REPRICER', now, what: rows.length === 1 ? `Auto-pricing: ${rows[0].rule.name ?? 'rule'}` : 'Auto-pricing', ...(new Set(rows.map((r) => r.ruleId)).size === 1 ? { ruleId: rows[0].ruleId } : {}),
  })
  const no = new Map([...answer.refused, ...answer.low].map((r) => [r.listingId, r]))
  const used = answer.changeId ? rows.filter((d) => !no.has(d.waitsFor!)) : []
  if (used.length) await prisma.repricingDecision.updateMany({ where: { id: { in: used.map((d) => d.id) }, state: 'WAITS' }, data: { state: 'USED', applied: true, waitsFor: null, decidedAt: now, decidedBy: opts.by, changeId: answer.changeId } })
  // Somebody changed the price meanwhile, or the listing is gone: this suggestion says nothing any more.
  const over = rows.filter((d) => ['CHANGED', 'GONE'].includes(no.get(d.waitsFor!)?.no ?? ''))
  await goneNow(over.map((d) => d.id), now)
  if (used.length || over.length) forgetPrices()
  return { ...answer, gone: ids.length - rows.length + over.length }
}

export async function sayNo(ids: readonly string[], by: string | null, now = new Date()): Promise<{ count: number }> {
  const { count } = await prisma.repricingDecision.updateMany({ where: { id: { in: [...ids] }, state: 'WAITS' }, data: { state: 'NO', waitsFor: null, decidedAt: now, decidedBy: by } })
  if (count) forgetPrices()
  return { count }
}
/** Undo of "No": it waits again, unless a newer one waits for the same price. */
export async function noUndone(ids: readonly string[], now = new Date()): Promise<{ count: number }> {
  const rows = await prisma.repricingDecision.findMany({ where: { id: { in: [...ids] }, state: 'NO', decidedAt: { gte: new Date(now.getTime() - 86_400_000) }, channelListingId: { not: null } }, select: { id: true, channelListingId: true } })
  let count = 0
  for (const r of rows) {
    try { count += (await prisma.repricingDecision.updateMany({ where: { id: r.id, state: 'NO' }, data: { state: 'WAITS', waitsFor: r.channelListingId, decidedAt: null, decidedBy: null } })).count } catch (error) { if ((error as { code?: string }).code !== 'P2002') throw error }
  }
  if (count) forgetPrices()
  return { count }
}

// ── off / suggests ──
/** "Stop all" works at once: no rule looks any more, and what waited is gone. "Start again" puts the switch back where it was. */
export async function setAuto(state: 'OFF' | 'SUGGESTS', by: string | null, now = new Date()): Promise<{ state: 'OFF' | 'SUGGESTS'; gone: number }> {
  const level = (await readEngineSwitch('repricer'))?.mode ?? 'AUTO'
  if (state === 'OFF') {
    if (level !== 'OFF') await recordEngineSwitch('repricer', level, 'OFF', by, 'Stop all, Auto-pricing')
    const waiting = await prisma.repricingDecision.findMany({ where: { state: 'WAITS' }, select: { id: true } })
    const gone = await goneNow(waiting.map((d) => d.id), now)
    forgetPrices()
    return { state, gone }
  }
  if (level === 'OFF') {
    const stop = await prisma.auditLog.findFirst({ where: { entityType: 'AutomationSwitch', entityId: 'repricer', action: 'set_engine_switch', after: { path: ['mode'], equals: 'OFF' } }, orderBy: { createdAt: 'desc' }, select: { before: true } })
    const was = (stop?.before as { mode?: AutomationLevel } | null)?.mode
    await recordEngineSwitch('repricer', 'OFF', was === 'OBSERVE' ? 'OBSERVE' : 'AUTO', by, 'Start again, Auto-pricing')
  }
  return { state, gone: 0 }
}

// ── rules ──
export interface RuleAsk {
  kind?: string; name?: string; params?: RuleParams; markets?: string[]; types?: string[]; on?: boolean
  /** Only for these products. An empty list is refused: see `allProducts`. */
  productIds?: string[]
  /** The person chose "All of them". The table keeps that as an empty list, and a page that lost its list sends an empty list too: so it is said. */
  allProducts?: boolean
}
const list = (value: unknown, most: number) => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200))].slice(0, most) : [])
const MOST_PRODUCTS = 2000
function productsOf(ask: Pick<RuleAsk, 'productIds' | 'allProducts'>): { productIds?: string[] } {
  if (ask.productIds === undefined && ask.allProducts !== true) return {}
  const productIds = list(ask.productIds, MOST_PRODUCTS + 1)
  if (ask.allProducts === true && productIds.length) throw new AutoAskError('Say if the rule is for all products or for some of them, not both.')
  if (ask.allProducts !== true && !productIds.length) throw new AutoAskError('This rule names no product. Add the products, or choose all of them.')
  if (productIds.length > MOST_PRODUCTS) throw new AutoAskError('A rule can name 2,000 products at most. Take some out, or choose types.')
  return { productIds }
}
function ruleData(ask: RuleAsk, before?: { strategy: string; params: unknown }) {
  const kind = ask.kind ?? before?.strategy
  if (!kind || !isKind(kind)) throw new AutoAskError('Choose what the rule does.')
  const info = KINDS[kind]
  if (!before && info.hidden) throw new AutoAskError('Choose what the rule does.')
  const markets = ask.markets === undefined ? undefined : list(ask.markets, 100)
  const wrong = markets?.find((key) => !info.channels.includes(key.split(':')[0]))
  if (wrong) throw new AutoAskError(`"${info.name}" works on ${info.channels.map((c) => c.charAt(0) + c.slice(1).toLowerCase()).join(', ')} only.`)
  const same = before?.strategy === kind
  const kept = same ? ((before?.params ?? {}) as Record<string, unknown>) : {}
  return {
    strategy: kind, ...(ask.name !== undefined ? { name: ask.name.trim().slice(0, 100) || info.name } : {}),
    ...(ask.params !== undefined || !same ? { params: { ...(kept.leaveAtLeast ? { leaveAtLeast: kept.leaveAtLeast } : {}), ...paramsOf(kind as RuleKind, ask.params) } as Prisma.InputJsonValue } : {}),
    ...(markets ? { markets } : {}), ...(ask.types !== undefined ? { productTypes: list(ask.types, 200) } : {}), ...productsOf(ask), ...(ask.on !== undefined ? { enabled: !!ask.on } : {}),
  }
}
const FIELDS = ['name', 'strategy', 'params', 'markets', 'productTypes', 'productIds', 'enabled', 'place', 'removedAt'] as const
const facts = (r: Record<string, unknown>) => Object.fromEntries(FIELDS.map((f) => [f, r[f] ?? null]))
const audit = (by: string | null, action: string, id: string, before: object | null, after: object) => auditLogService.write({ userId: by, entityType: 'RepricingRule', entityId: id, action, before, after } as never)

/** The draft as the look sees it, for `wouldWish`. */
export const draftRule = (ask: RuleAsk) => ({
  id: 'draft', channel: 'MANY', marketplace: null, productId: null, markets: [] as string[], productTypes: [] as string[], productIds: [] as string[], minPrice: null, maxPrice: null, beatPct: null, beatAmount: null, activeFromHour: null, activeToHour: null, activeDays: [] as number[], params: {} as Prisma.JsonValue,
  ...ruleData(ask) as { strategy: string; params?: Prisma.JsonValue },
})

export async function makeRule(ask: RuleAsk, by: string | null): Promise<{ id: string }> {
  const last = await prisma.repricingRule.findFirst({ where: { removedAt: null }, orderBy: { place: 'desc' }, select: { place: true } })
  const data = ruleData(ask)
  const rule = await prisma.repricingRule.create({ data: { channel: 'MANY', enabled: true, name: KINDS[data.strategy as RuleKind].name, place: (last?.place ?? 0) + 10, createdBy: by, ...data } })
  await audit(by, 'create_rule', rule.id, null, facts(rule))
  return { id: rule.id }
}

/** What a stored rule does; null when it is gone. */
export const kindOfRule = async (id: string): Promise<string | null> => (await prisma.repricingRule.findUnique({ where: { id }, select: { strategy: true } }))?.strategy ?? null

const RULE_CHANGED = 'Somebody changed this rule after you opened it. Nothing was saved. Close this window, open it again and look.'
/** `seen`: the mark of the rule (`seen` of the list) that the window was opened with. The answer brings the new one, for the Undo. */
export async function changeRule(id: string, ask: RuleAsk, by: string | null, now = new Date(), seen?: string): Promise<{ id: string; seen: string }> {
  const before = await prisma.repricingRule.findUnique({ where: { id } })
  if (!before || before.removedAt) throw new AutoAskError('This rule is not there any more.', 404)
  const old = before.productId !== null
  if (old && (ask.kind || ask.params || ask.markets || ask.types || ask.productIds || ask.allProducts)) throw new AutoAskError('This is a rule of before, for one product. Make a new rule instead, then take this one away.')
  const data = old ? { ...(ask.name !== undefined ? { name: ask.name.trim().slice(0, 100) || null } : {}), ...(ask.on !== undefined ? { enabled: !!ask.on } : {}) } : ruleData(ask, before)
  if (seen !== undefined && seen !== ruleMark(before)) throw new AutoAskError(RULE_CHANGED, 409)
  const after = await prisma.$transaction(async (tx) => {
    if (seen !== undefined) {
      // Two windows at the same moment: the second one waits here, and then sees what the first one wrote.
      await tx.$queryRaw`SELECT id FROM "RepricingRule" WHERE id = ${id} FOR UPDATE`
      if (ruleMark(await tx.repricingRule.findUniqueOrThrow({ where: { id } })) !== seen) throw new AutoAskError(RULE_CHANGED, 409)
    }
    return tx.repricingRule.update({ where: { id }, data })
  })
  // Another rule, or a rule that is off: what it asked before does not count.
  const waiting = await prisma.repricingDecision.findMany({ where: { ruleId: id, state: 'WAITS' }, select: { id: true } })
  if (!after.enabled || JSON.stringify(facts(before)) !== JSON.stringify({ ...facts(after), name: before.name })) { await goneNow(waiting.map((d) => d.id), now); forgetPrices() }
  await audit(by, 'update_rule', id, facts(before), facts(after))
  return { id, seen: ruleMark(after) }
}

/** Taken away; `putBack` is its Undo. Its history stays. */
export async function removeRule(id: string, by: string | null, now = new Date()): Promise<{ id: string }> {
  const { count } = await prisma.repricingRule.updateMany({ where: { id, removedAt: null }, data: { removedAt: now } })
  if (!count && !(await prisma.repricingRule.findUnique({ where: { id }, select: { id: true } }))) throw new AutoAskError('This rule is not there any more.', 404)
  const waiting = await prisma.repricingDecision.findMany({ where: { ruleId: id, state: 'WAITS' }, select: { id: true } })
  await goneNow(waiting.map((d) => d.id), now)
  forgetPrices()
  if (count) await audit(by, 'delete_rule', id, { removed: false }, { removed: true })
  return { id }
}
export async function putRuleBack(id: string, by: string | null): Promise<{ id: string }> {
  const { count } = await prisma.repricingRule.updateMany({ where: { id, removedAt: { not: null } }, data: { removedAt: null } })
  if (!count && !(await prisma.repricingRule.findUnique({ where: { id }, select: { id: true } }))) throw new AutoAskError('This rule is not there any more.', 404)
  if (count) await audit(by, 'restore_rule', id, { removed: true }, { removed: false })
  return { id }
}

/** "If two rules want the same price, the first one wins": the new order, all ids from first to last. */
export async function orderRules(ids: readonly string[], by: string | null): Promise<{ count: number }> {
  const rules = await prisma.repricingRule.findMany({ where: { removedAt: null }, orderBy: [{ place: 'asc' }, { createdAt: 'asc' }], select: { id: true } })
  const known = new Set(rules.map((r) => r.id))
  const wanted = [...new Set(ids)].filter((id) => known.has(id))
  // A rule somebody made meanwhile is not in the list of the page: it stays at the end.
  const order = [...wanted, ...rules.map((r) => r.id).filter((id) => !wanted.includes(id))]
  await prisma.$transaction(order.map((id, i) => prisma.repricingRule.update({ where: { id }, data: { place: (i + 1) * 10 } })))
  await audit(by, 'order_rules', 'all', { order: rules.map((r) => r.id) }, { order })
  return { count: order.length }
}
