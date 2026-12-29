/**
 * Pricing › Auto-pricing, in one read: on or off, what waits for a yes, the rules in plain words, and what was done in the
 * last 14 days with what came of it. The prices, the floors and what is left come from the Prices read.
 */
import type { RepricingRule } from '@prisma/client'
import { keepOf } from '@nexus/shared/price-keep'
import prisma from '../../../db.js'
import { engineMode } from '../../automation/engine-switch.service.js'
import { cents } from '../prices/price-now.js'
import { priceBook } from '../prices/price-book.js'
import { compareSizes } from '../../reviews/review-fit.js'
import { priceTable, type PriceColumn, type PriceTable } from '../prices/prices-read.js'
import { isWide, lookAround, matchedOf, namedBy, oldRuleOf, scopeOf, spotsOf, wishesOf, type RuleLike, type Seen, type Spot } from './auto-run.js'
import { copyOldRules } from './old-rules.js'
import { isKind, KINDS, oldWords, ruleMark, type RuleKind, type RuleParams } from './rules.js'

export interface WaitingRow {
  /** All suggestions of this line: "Use this price" sends them back. */
  ids: string[]
  name: string; colour: string | null; photo: string | null; sizes: string[]
  column: string; where: string; currency: string
  oldCents: number; newCents: number; reason: string; rule: string
  keepOld: number | null; keepNew: number | null; marginOld: number | null; marginNew: number | null; floorCents: number | null; ceilingCents: number | null
  since: string
}
export interface RuleRow {
  id: string
  /** null: a rule of before, for one product on one channel. It can be switched and taken away; make a new one to change it. */
  kind: RuleKind | null
  name: string; words: string; never: string; on: boolean
  params: RuleParams; markets: string[]; types: string[]; productIds: string[]
  whereNames: string[]; forWhat: string; prices: number; sizes: number; waits: number
  /** "4 suggestions wait" · "Nothing to do today" · "Off since 14 Nov" · "Not looked yet" */
  state: string
  lastLook: string | null
  /** The mark of what the window shows (`ruleMark`): it goes back with the change. Not with `costHidden`: the share could be worked out from it. */
  seen?: string
  /** The rule works with the cost, and this person may not see money: its numbers are kept back, and only another person changes it. */
  costHidden?: true
}
export type Outcome = 'BOX_BACK' | 'BOX_KEPT' | 'BOX_LOST' | 'UNDER_FLOOR' | 'CHANGED_SINCE' | 'TAKEN_BACK' | 'SAID_NO' | 'NONE'
export interface DoneRow { ids: string[]; listingIds: string[]; name: string; sizes: string[]; column: string; where: string; currency: string; at: string; oldCents: number; newCents: number; outcome: Outcome; words: string; changeId: string | null; canUndo: boolean }
export interface AutoPage {
  state: 'OFF' | 'SUGGESTS'
  everyMinutes: number
  lastLook: string | null
  /** `askedAt`: when Amazon was asked last (once a night). */
  buyBox: { now: number | null; weekAgo: number | null; seen: number; askedAt: string | null }
  waiting: WaitingRow[]
  /** Lost Buy Boxes that no rule that is on looks at. */
  lostWithoutRule: { prices: number; where: string[] }
  rules: RuleRow[]
  rulesOn: number
  done: DoneRow[]
  kinds: Array<{ kind: RuleKind; name: string; never: string; channels: string[]; fields: (typeof KINDS)[RuleKind]['fields']; /** Why this person cannot use this kind. */ held?: string }>
  places: Array<{ key: string; name: string; channel: string }>
  types: string[]
  money: boolean
}

export const placeName = (c: PriceColumn) => [c.channelName, c.market === 'GLOBAL' ? '' : c.name, c.account ? `(${c.account})` : ''].filter(Boolean).join(' ')
/**
 * These two rules work with what the goods cost us. The new price and the share of the rule together give the cost away, so a person
 * without the right to see money reads neither the share nor the reason, and cannot try such a rule out (25 December 2026).
 */
const COST_RULES: Readonly<Record<string, { words: string; reason: string }>> = {
  keep_margin: { words: 'Leave at least a share of the price', reason: 'Less is left than the rule wants' },
  cost_plus: { words: 'The cost and a share on top', reason: 'The cost and the share of the rule' },
}
export const isCostRule = (kind: unknown): boolean => typeof kind === 'string' && Object.prototype.hasOwnProperty.call(COST_RULES, kind)
export const COST_RULE_WHY = 'This rule works with what the goods cost us. Only a person who may see money can use it.'

const DAY = 86_400_000
const dayWords = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' }).format(d)
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

/** What was done stands here for so long, until a person wants the older ones too. */
const DONE_DAYS = 14

export async function autoPage(money: boolean, now = new Date(), older = false): Promise<AutoPage> {
  await copyOldRules()
  const [table, mode, rules, waiting, done, asked, weekAgo] = await Promise.all([
    priceTable({ now }), engineMode('repricer', 'AUTO'),
    prisma.repricingRule.findMany({ where: { removedAt: null }, orderBy: [{ place: 'asc' }, { createdAt: 'asc' }] }),
    prisma.repricingDecision.findMany({ where: { state: 'WAITS' }, orderBy: { createdAt: 'asc' } }),
    prisma.repricingDecision.findMany({ where: { state: { in: ['USED', 'NO'] }, decidedAt: { gte: new Date(older ? 0 : now.getTime() - DONE_DAYS * DAY) } }, orderBy: { decidedAt: 'desc' }, take: 2000 }),
    prisma.buyBoxHistory.findFirst({ where: { channel: 'AMAZON' }, orderBy: { observedAt: 'desc' }, select: { observedAt: true } }),
    prisma.$queryRaw<Array<{ won: number; seen: number }>>`
      SELECT count(*) FILTER (WHERE ours)::int AS won, count(*)::int AS seen FROM (
        SELECT DISTINCT ON (b."productId", b.marketplace) b."isOurOffer" AS ours FROM "BuyBoxHistory" b
         WHERE b.channel = 'AMAZON' AND b."observedAt" > ${new Date(now.getTime() - 9 * DAY)} AND b."observedAt" <= ${new Date(now.getTime() - 7 * DAY)}
         ORDER BY b."productId", b.marketplace, b."observedAt" DESC) x`,
  ])
  const spots = spotsOf(table)
  const matched = await matchedOf(spots)
  const spotOf = new Map(spots.map((s) => [s.cell.listingId, s]))
  const nameOf = new Map(rules.map((r) => [r.id, r.name ?? 'Rule']))
  const scopes = new Map(rules.map((r) => [r.id, scopeOf(r, spots, matched).filter((s) => !s.cell.off)]))
  const looked = rules.flatMap((r) => r.lastEvaluatedAt ?? []).sort((a, b) => b.getTime() - a.getTime())[0]
  const watched = new Set(rules.filter((r) => r.enabled && ['win_buy_box', 'beat_lowest', 'match_amazon', 'match_buy_box', 'beat_lowest_by_pct', 'beat_lowest_by_amount', 'fixed_to_buy_box_minus', 'maximize_margin_win_box'].includes(r.strategy)).flatMap((r) => scopes.get(r.id)!.map((s) => s.cell.listingId)))
  const lost = spots.filter((s) => s.cell.buyBox === 'LOST' && !watched.has(s.cell.listingId))
  const { won, seen } = table.counts.buyBox
  const share = (part: number, all: number) => (all ? Math.round((part / all) * 100) : null)
  const waits = new Map<string, number>()
  for (const d of waiting) waits.set(d.ruleId, (waits.get(d.ruleId) ?? 0) + 1)
  return {
    state: mode.mode === 'OFF' ? 'OFF' : 'SUGGESTS', everyMinutes: 5, lastLook: looked?.toISOString() ?? null,
    buyBox: { now: share(won, seen), weekAgo: share(weekAgo[0]?.won ?? 0, weekAgo[0]?.seen ?? 0), seen, askedAt: asked?.observedAt.toISOString() ?? null },
    waiting: waitingRows(waiting, spotOf, nameOf, table, money, new Map(rules.map((r) => [r.id, r.strategy]))), lostWithoutRule: { prices: lost.length, where: [...new Set(lost.map((s) => placeName(s.column)))] },
    rules: rules.map((r) => ruleRow(r, scopes.get(r.id)!, waits.get(r.id) ?? 0, table, money)), rulesOn: rules.filter((r) => r.enabled).length,
    done: await doneRows(done, spotOf),
    kinds: Object.values(KINDS).filter((k) => !k.hidden).map(({ kind, name, never, channels, fields }) => ({ kind, name, never, channels, fields, ...(money || !isCostRule(kind) ? {} : { held: COST_RULE_WHY }) })),
    places: table.columns.map((c) => ({ key: c.key, name: placeName(c), channel: c.channel })), types: table.types, money,
  }
}

/** The number on the tab: the lines that wait, counted as the page draws them. */
export async function waitingCount(): Promise<number> {
  const waiting = await prisma.repricingDecision.findMany({ where: { state: 'WAITS' } })
  if (!waiting.length) return 0
  const table = await priceTable()
  return waitingRows(waiting, new Map(spotsOf(table).map((s) => [s.cell.listingId, s])), new Map(), table, false).length
}

type Decision = Awaited<ReturnType<typeof prisma.repricingDecision.findMany>>[number]
/** Sizes with the same old price, new price and reason in one place are one line. */
function waitingRows(rows: readonly Decision[], spotOf: ReadonlyMap<string, Spot>, nameOf: ReadonlyMap<string, string>, table: PriceTable, money: boolean, kindOf: ReadonlyMap<string, string> = new Map()): WaitingRow[] {
  const lines = new Map<string, WaitingRow>()
  for (const d of rows) {
    const s = spotOf.get(d.waitsFor ?? '')
    // Ended, paused or gone since the last look: the next look takes the suggestion away.
    if (!s || s.cell.off) continue
    const [oldCents, newCents] = [cents(d.oldPrice)!, cents(d.newPrice)!]
    const plain = money ? undefined : COST_RULES[kindOf.get(d.ruleId) ?? '']?.reason
    const key = [s.row.key, s.key, oldCents, newCents, d.reason, d.ruleId].join('|')
    const known = lines.get(key)
    if (known) { known.ids.push(d.id); known.sizes.push(s.size.size ?? s.size.sku); continue }
    const parts = s.cell.parts === null ? null : table.parts[s.cell.parts]
    const [before, after] = money && parts ? [keepOf(oldCents, parts), keepOf(newCents, parts)] : [null, null]
    lines.set(key, {
      ids: [d.id], name: s.row.name, colour: s.row.colour, photo: s.row.photo, sizes: [s.size.size ?? s.size.sku], column: s.key, where: placeName(s.column), currency: s.column.currency, oldCents, newCents, reason: plain ?? d.reason, rule: nameOf.get(d.ruleId) ?? '',
      keepOld: before?.keepCents ?? null, keepNew: after?.keepCents ?? null, marginOld: before?.margin ?? null, marginNew: after?.margin ?? null, floorCents: money || s.cell.floorHow === 'TYPED' ? s.cell.floorCents : null, ceilingCents: s.cell.ceilingCents, since: d.createdAt.toISOString(),
    })
  }
  for (const l of lines.values()) l.sizes.sort(compareSizes)
  return [...lines.values()]
}

export function ruleRow(r: RepricingRule, scope: readonly Spot[], waits: number, table: PriceTable, money = true): RuleRow {
  const costHidden = !money && isCostRule(r.strategy)
  const kind = isWide(r) && isKind(r.strategy) ? r.strategy : null
  const params = (r.params ?? {}) as RuleParams
  const columns = new Map(table.columns.map((c) => [c.key, c]))
  const keys = kind && !r.markets.length ? [] : isWide(r) ? r.markets : [...new Set(scope.map((s) => s.key))]
  const everywhere = kind ? (KINDS[kind].channels.length === 1 ? 'Every Amazon market' : KINDS[kind].channels.includes('AMAZON') ? 'Everywhere' : 'eBay and the shops') : `${r.channel} ${r.marketplace ?? ''}`.trim()
  const ids = new Set(r.productIds)
  /** The products of "only for these", each once: one colour that was picked says its colour. */
  const named = new Map(table.rows.filter((row) => row.sizes.some((s) => namedBy(ids, row, s.productId))).map((row) => (ids.has(row.key) && !ids.has(row.familyId) && row.colour ? [row.key, `${row.name} · ${row.colour}`] : [row.familyId, row.name])))
  const first = scope[0]?.row.name
  const last = r.lastLook as { prices?: number } | null
  return {
    id: r.id, kind, name: r.name ?? (kind ? KINDS[kind].name : 'Rule of before'), words: costHidden ? COST_RULES[r.strategy].words : kind ? KINDS[kind].words(params) : oldWords(oldRuleOf(r), scope[0]?.column.currency ?? 'EUR'), never: kind ? KINDS[kind].never : 'never under the floor, never over the ceiling', on: r.enabled,
    params: costHidden ? {} : { amountCents: params.amountCents, percent: params.percent, days: params.days, everyDays: params.everyDays, leaveAtLeast: params.leaveAtLeast }, markets: r.markets, types: r.productTypes, productIds: r.productIds,
    whereNames: keys.length ? keys.flatMap((k) => (columns.has(k) ? [placeName(columns.get(k)!)] : [])) : [everywhere],
    forWhat: r.productId ? first ?? 'A product that is gone' : named.size ? (named.size <= 2 ? [...named.values()].join(', ') : `${named.size} products`) : ids.size ? 'Products that are gone' : r.productTypes.length ? r.productTypes.join(', ') : 'All products',
    prices: scope.length, sizes: new Set(scope.map((s) => s.size.productId)).size, waits,
    state: !r.enabled ? `Off since ${dayWords(r.updatedAt)}` : waits ? `${many(waits, 'suggestion waits', 'suggestions wait')}` : !r.lastEvaluatedAt || !last ? 'Not looked yet' : 'Nothing to do now',
    lastLook: r.lastEvaluatedAt?.toISOString() ?? null, ...(costHidden ? { costHidden: true as const } : { seen: ruleMark(r) }),
  }
}

/** What was used or refused, with what came of it. */
async function doneRows(rows: readonly Decision[], spotOf: ReadonlyMap<string, Spot>): Promise<DoneRow[]> {
  if (!rows.length) return []
  const products = [...new Set(rows.flatMap((d) => { const s = spotOf.get(d.channelListingId ?? ''); return s?.column.channel === 'AMAZON' ? [s.size.productId] : [] }))]
  const first = rows.reduce((a, d) => Math.min(a, d.decidedAt!.getTime()), Date.now())
  const looks = products.length ? await prisma.buyBoxHistory.findMany({ where: { channel: 'AMAZON', productId: { in: products }, observedAt: { gte: new Date(first - DAY) } }, select: { productId: true, marketplace: true, isOurOffer: true, observedAt: true }, orderBy: { observedAt: 'asc' }, take: 20_000 }) : []
  const looksOf = new Map<string, typeof looks>()
  for (const l of looks) { const key = `${l.productId}|${l.marketplace}`; const own = looksOf.get(key); if (own) own.push(l); else looksOf.set(key, [l]) }
  const lines = new Map<string, DoneRow>()
  for (const d of rows) {
    const s = spotOf.get(d.channelListingId ?? '')
    if (!s) continue
    const [oldCents, newCents] = [cents(d.oldPrice)!, cents(d.newPrice)!]
    const { outcome, words } = cameOf(d, s, newCents, looksOf.get(`${s.size.productId}|${s.column.market}`) ?? [])
    const key = [s.row.key, s.key, d.changeId ?? d.decidedAt!.toISOString().slice(0, 16), d.state, oldCents, newCents, words].join('|')
    const known = lines.get(key)
    if (known) { known.ids.push(d.id); known.listingIds.push(s.cell.listingId); known.sizes.push(s.size.size ?? s.size.sku); continue }
    lines.set(key, { ids: [d.id], listingIds: [s.cell.listingId], name: [s.row.name, s.row.colour].filter(Boolean).join(', '), sizes: [s.size.size ?? s.size.sku], column: s.key, where: placeName(s.column), currency: s.column.currency, at: d.decidedAt!.toISOString(), oldCents, newCents, outcome, words, changeId: d.changeId, canUndo: d.state === 'USED' && d.applied && outcome !== 'CHANGED_SINCE' })
  }
  for (const l of lines.values()) l.sizes.sort(compareSizes)
  return [...lines.values()].slice(0, 200)
}

function cameOf(d: Decision, s: Spot, newCents: number, looks: ReadonlyArray<{ isOurOffer: boolean; observedAt: Date }>): { outcome: Outcome; words: string } {
  if (d.state === 'NO') return { outcome: 'SAID_NO', words: 'You said no. Nothing changed' }
  if (!d.applied) return { outcome: 'TAKEN_BACK', words: 'You took it back' }
  if (s.cell.normalCents !== newCents) return { outcome: 'CHANGED_SINCE', words: 'The price was changed again after it' }
  if (s.cell.floorCents !== null && newCents < s.cell.floorCents) return { outcome: 'UNDER_FLOOR', words: 'Now under the floor' }
  const at = d.decidedAt!.getTime()
  const before = [...looks].reverse().find((l) => l.observedAt.getTime() <= at)
  const after = looks.filter((l) => l.observedAt.getTime() > at)
  if (!after.length) return { outcome: 'NONE', words: s.column.channel === 'AMAZON' ? 'Amazon was not asked since' : 'In place' }
  const now = after[after.length - 1].isOurOffer
  if (!now) return { outcome: 'BOX_LOST', words: 'The Buy Box is not ours' }
  if (before?.isOurOffer) return { outcome: 'BOX_KEPT', words: 'Buy Box kept' }
  const minutes = Math.round((after.find((l) => l.isOurOffer)!.observedAt.getTime() - at) / 60_000)
  return { outcome: 'BOX_BACK', words: `Buy Box back in ${minutes < 90 ? `${Math.max(1, minutes)} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`}` }
}

export interface WouldWish { prices: number; sizes: number; /** All of them; `wishes` names the first 50. */ count: number; wishes: Array<{ sku: string; name: string; size: string | null; where: string; currency: string; oldCents: number; newCents: number; reason: string }>; forWhat: RuleRow['forWhat']; words: string }
/** What a rule would suggest now, for the window "New rule" and for Claude's preview. Nothing is written. */
export async function wouldWish(rule: RuleLike, now = new Date()): Promise<WouldWish> {
  const [table, book] = await Promise.all([priceTable({ now }), priceBook(now)])
  const seen: Seen = await lookAround([rule], table, now)
  const scope = scopeOf(rule, seen.spots, seen.matched).filter((s) => !s.cell.off)
  const spotOf = new Map(scope.map((s) => [s.cell.listingId, s]))
  const row = ruleRow({ name: null, enabled: true, lastEvaluatedAt: null, updatedAt: now, lastLook: null, ...rule } as RepricingRule, scope, 0, table)
  const wishes = wishesOf(rule, table, seen, book.ctx.home)
  return {
    prices: scope.length, sizes: row.sizes, forWhat: row.forWhat, words: row.words, count: wishes.length,
    wishes: wishes.slice(0, 50).map((w) => { const s = spotOf.get(w.listingId)!; return { sku: s.size.sku, name: s.row.name, size: s.size.size, where: placeName(s.column), currency: w.currency, oldCents: w.oldCents, newCents: w.newCents, reason: w.reason } }),
  }
}
