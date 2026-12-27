/**
 * One look of Auto-pricing: every rule that is on looks at its prices, and what it wishes for is written down as a
 * suggestion. NO PRICE CHANGES HERE, whatever the switches say: a person presses "Use this price"
 * (`auto-write.ts`), and that price goes out like a typed one.
 *
 * Runs every few minutes (`jobs/repricing-evaluator.job.ts`). A second run at the same moment writes nothing twice.
 */
import type { RepricingRule } from '@prisma/client'
import prisma from '../../../db.js'
import { resolveAtp } from '../../atp.service.js'
import { engineMode } from '../../automation/engine-switch.service.js'
import { cents } from '../prices/price-now.js'
import { priceBook } from '../prices/price-book.js'
import { forgetPrices, priceTable, type PriceCell, type PriceColumn, type PriceRow, type PriceSize, type PriceTable } from '../prices/prices-read.js'
import { copyOldRules, haveMatchAmazon } from './old-rules.js'
import { isKind, KINDS, oldWish, wishOf, type OldRule, type RuleFacts, type RuleKind, type RuleParams } from './rules.js'
import { goneNow, writeWishes, type PriceWish, type WishCount } from './suggestions.js'

const DAY = 86_400_000
/**
 * A look at the sellers that is older says nothing about today. Amazon is asked once a night (`jobs/pricing-refresh.job.ts`,
 * 02:30 UTC) and answers one product after the other: with exactly one day the suggestions would go and come back each night.
 */
const FRESH_MS = 30 * 3_600_000

export interface Spot { row: PriceRow; size: PriceSize; cell: PriceCell; key: string; column: PriceColumn }
export type RuleLike = Pick<RepricingRule, 'id' | 'channel' | 'marketplace' | 'productId' | 'markets' | 'productTypes' | 'productIds' | 'strategy' | 'params' | 'minPrice' | 'maxPrice' | 'beatPct' | 'beatAmount' | 'activeFromHour' | 'activeToHour' | 'activeDays'>
export const isWide = (rule: Pick<RepricingRule, 'productId'>) => rule.productId === null

export function spotsOf(table: PriceTable): Spot[] {
  const column = new Map(table.columns.map((c) => [c.key, c]))
  return table.rows.flatMap((row) => row.sizes.flatMap((size) => Object.entries(size.cells).map(([key, cell]) => ({ row, size, cell, key, column: column.get(key)! }))))
}

/** Does "only for these products" name this price? The window sends the key of one colour or the id of one size; the old rules hold families. */
export const namedBy = (ids: ReadonlySet<string>, row: Pick<PriceRow, 'key' | 'familyId'>, productId: string): boolean => ids.has(productId) || ids.has(row.key) || ids.has(row.familyId)

/** The prices a rule is about. `matched`: listings with the setting "Match Amazon". */
export function scopeOf(rule: RuleLike, spots: readonly Spot[], matched: ReadonlySet<string>): Spot[] {
  if (!isWide(rule)) return spots.filter((s) => s.size.productId === rule.productId && s.column.channel === rule.channel && (!rule.marketplace || s.column.market === rule.marketplace))
  const channels = isKind(rule.strategy) ? KINDS[rule.strategy].channels : []
  const [markets, types, products] = [new Set(rule.markets), new Set(rule.productTypes), new Set(rule.productIds)]
  return spots.filter((s) => channels.includes(s.column.channel) && (!markets.size || markets.has(s.key)) && (!types.size || types.has(s.row.type ?? ''))
    && (!products.size || namedBy(products, s.row, s.size.productId)) && (rule.strategy !== 'match_amazon' || matched.has(s.cell.listingId)))
}

export interface Seen {
  spots: Spot[]
  matched: ReadonlySet<string>
  box: ReadonlyMap<string, { ours: boolean; boxCents: number | null; lowestCents: number | null; at: Date }>
  stock: ReadonlyMap<string, { here: number; arrivesInDays: number | null }>
  /** "rule|listing" → days since a person answered. */
  answered: ReadonlyMap<string, number>
  won: ReadonlyMap<string, number>
  now: Date
}

/** The listings with the setting "Match Amazon". An own price typed over it stays; one from its suggestion is looked at again. */
export async function matchedOf(spots: readonly Spot[]): Promise<Set<string>> {
  const own = new Set(spots.filter((s) => s.cell.whyNormal === 'OWN').map((s) => s.cell.listingId))
  return new Set((await prisma.channelListing.findMany({ where: { pricingRule: 'MATCH_AMAZON', channel: 'AMAZON' }, select: { id: true } })).map((l) => l.id).filter((id) => !own.has(id)))
}

/** Everything the rules need, in a few reads for all of them. */
export async function lookAround(rules: readonly RuleLike[], table: PriceTable, now: Date): Promise<Seen> {
  const spots = spotsOf(table)
  const matched = await matchedOf(spots)
  const needStock = rules.filter((r) => r.strategy === 'slow_stock' || r.strategy === 'short_stock')
  const products = new Map(needStock.flatMap((r) => scopeOf(r, spots, matched).map((s) => [s.size.productId, s.size.sku] as const)))
  const [boxes, atp, answers, won] = await Promise.all([
    prisma.$queryRaw<Array<{ productId: string; marketplace: string; ours: boolean; box: number | null; lowest: number | null; at: Date }>>`
      SELECT DISTINCT ON (b."productId", b.marketplace) b."productId", b.marketplace, b."isOurOffer" AS ours, b."buyBoxPrice"::float8 AS box, b."lowestCompetitorPrice"::float8 AS lowest, b."observedAt" AS at
        FROM "BuyBoxHistory" b WHERE b.channel = 'AMAZON' AND b."observedAt" > ${new Date(now.getTime() - FRESH_MS)}
       ORDER BY b."productId", b.marketplace, b."observedAt" DESC`,
    products.size ? resolveAtp({ products: [...products].map(([id, sku]) => ({ id, sku })) }) : null,
    prisma.repricingDecision.groupBy({ by: ['ruleId', 'channelListingId'], where: { ruleId: { in: rules.map((r) => r.id) }, state: { in: ['USED', 'NO'] }, decidedAt: { gte: new Date(now.getTime() - 90 * DAY) } }, _max: { decidedAt: true } }),
    wonPrices(rules, now),
  ])
  const inDays = (dates: Array<Date | null>) => { const next = dates.filter((d): d is Date => d !== null && d.getTime() > now.getTime() - DAY).sort((a, b) => a.getTime() - b.getTime())[0]; return next ? Math.max(0, Math.ceil((next.getTime() - now.getTime()) / DAY)) : null }
  return {
    spots, matched, won, now,
    box: new Map(boxes.map((b) => [`${b.productId}|${b.marketplace}`, { ours: b.ours, boxCents: cents(b.box), lowestCents: cents(b.lowest), at: b.at }])),
    stock: new Map([...(atp ?? [])].map(([id, a]) => [id, { here: Math.max(0, a.totalAvailable), arrivesInDays: inDays([...a.openShipments.filter((x) => x.countsAsSupply).map((x) => x.expectedAt), ...a.openPurchaseOrders.filter((x) => x.countsAsSupply).map((x) => x.expectedAt)]) }])),
    answered: new Map(answers.flatMap((a) => (a._max.decidedAt ? [[`${a.ruleId}|${a.channelListingId}`, (now.getTime() - a._max.decidedAt.getTime()) / DAY] as const] : []))),
  }
}

/** The highest price that won the Buy Box in 14 days, for the old rules that ask for it. */
async function wonPrices(rules: readonly RuleLike[], now: Date): Promise<Map<string, number>> {
  const ids = rules.filter((r) => r.strategy === 'maximize_margin_win_box' && r.productId).map((r) => r.productId!)
  if (!ids.length) return new Map()
  const { maxMarginWinPrice } = await import('../../repricing-engine.service.js')
  const rows = await prisma.buyBoxHistory.findMany({ where: { productId: { in: ids }, observedAt: { gte: new Date(now.getTime() - 14 * DAY) }, buyBoxPrice: { not: null } }, select: { productId: true, marketplace: true, buyBoxPrice: true, isOurOffer: true }, orderBy: { observedAt: 'desc' }, take: 5000 })
  const groups = new Map<string, typeof rows>()
  for (const r of rows) { const key = `${r.productId}|${r.marketplace}`; const own = groups.get(key); if (own) own.push(r); else groups.set(key, [r]) }
  return new Map([...groups].flatMap(([key, own]) => { const price = maxMarginWinPrice(own.map((o) => ({ price: Number(o.buyBoxPrice), won: o.isOurOffer }))); return price === null ? [] : [[key, cents(price)!] as const] }))
}

const number = (value: unknown) => (value === null || value === undefined ? null : Number(value))
export const oldRuleOf = (r: RuleLike): OldRule => ({ strategy: r.strategy, minPrice: Number(r.minPrice ?? 0), maxPrice: Number(r.maxPrice ?? 0), beatPct: number(r.beatPct), beatAmount: number(r.beatAmount), activeFromHour: r.activeFromHour, activeToHour: r.activeToHour, activeDays: r.activeDays })

/** What one rule wishes for, for each price it is about. */
export function wishesOf(rule: RuleLike, table: PriceTable, seen: Seen, home: string): PriceWish[] {
  return scopeOf(rule, seen.spots, seen.matched).flatMap((s): PriceWish[] => {
    const box = seen.box.get(`${s.size.productId}|${s.column.market}`)
    const amazon = s.column.channel === 'AMAZON' ? undefined : [`AMAZON:${s.column.market}`, `AMAZON:${home}`].map((key) => [table.columns.find((c) => c.key === key), s.size.cells[key]] as const).find(([c, cell]) => c && cell && !cell.off && cell.normalCents !== null && c.currency === s.column.currency)?.[1]
    const stock = seen.stock.get(s.size.productId)
    const facts: RuleFacts = {
      cell: s.cell, minMargin: s.size.minMargin, currency: s.column.currency, parts: s.cell.parts === null ? null : table.parts[s.cell.parts], box: box && s.column.channel === 'AMAZON' ? { ours: box.ours, lowestCents: box.lowestCents } : null, amazonCents: amazon?.normalCents ?? null,
      stock: stock?.here ?? 0, stockDays: stock && s.size.sold > 0 ? Math.round(stock.here / (s.size.sold / 30)) : null, arrivesInDays: stock?.arrivesInDays ?? null, answeredDaysAgo: seen.answered.get(`${rule.id}|${s.cell.listingId}`) ?? null,
    }
    const amazonBox = s.column.channel === 'AMAZON' ? box : undefined
    const wish = isWide(rule) ? (isKind(rule.strategy) ? wishOf(rule.strategy as RuleKind, (rule.params ?? {}) as RuleParams, facts) : null)
      : oldWish(oldRuleOf(rule), facts, { boxCents: amazonBox?.boxCents ?? null, lowestCents: amazonBox?.lowestCents ?? null, wonCents: seen.won.get(`${s.size.productId}|${s.column.market}`) ?? null }, seen.now)
    return wish ? [{ ...wish, ruleId: rule.id, listingId: s.cell.listingId, oldCents: s.cell.normalCents!, currency: s.column.currency, boxCents: amazonBox?.boxCents, sellerCents: amazonBox?.lowestCents }] : []
  })
}

export interface LookAnswer extends WishCount { mode: 'OFF' | 'SUGGESTS'; rules: number; prices: number }
export async function lookForPrices(now = new Date()): Promise<LookAnswer> {
  const none: LookAnswer = { mode: 'OFF', rules: 0, prices: 0, made: 0, same: 0, changed: 0, gone: 0 }
  if ((await engineMode('repricer', 'AUTO')).mode === 'OFF') return none
  await copyOldRules()
  await haveMatchAmazon()
  const rules = await prisma.repricingRule.findMany({ where: { enabled: true, removedAt: null }, orderBy: [{ place: 'asc' }, { createdAt: 'asc' }] })
  // What a rule asked before it was switched off or taken away is not asked any more.
  const stopped = await prisma.repricingDecision.findMany({ where: { state: 'WAITS', rule: { OR: [{ enabled: false }, { removedAt: { not: null } }] } }, select: { id: true } })
  const gone = await goneNow(stopped.map((d) => d.id), now)
  if (!rules.length) return { ...none, mode: 'SUGGESTS', gone }
  const [table, book] = await Promise.all([priceTable({ now, fresh: true }), priceBook(now)])
  const seen = await lookAround(rules, table, now)
  const all = rules.map((rule) => ({ rule, prices: scopeOf(rule, seen.spots, seen.matched).filter((s) => !s.cell.off).length, wishes: wishesOf(rule, table, seen, book.ctx.home) }))
  // Somebody pressed "Stop all" while the rules were looking.
  if ((await engineMode('repricer', 'AUTO')).mode === 'OFF') return none
  const count = await writeWishes(all.flatMap((a) => a.wishes), rules.map((r) => r.id), now)
  const waits = new Map((await prisma.repricingDecision.groupBy({ by: ['ruleId'], where: { state: 'WAITS' }, _count: { _all: true } })).map((g) => [g.ruleId, g._count._all]))
  await prisma.$transaction(all.map(({ rule, prices, wishes }) => prisma.repricingRule.update({
    where: { id: rule.id },
    data: { lastEvaluatedAt: now, lastLook: { prices, wait: waits.get(rule.id) ?? 0 }, ...(wishes[0] ? { lastDecisionPrice: wishes[0].newCents / 100, lastDecisionReason: wishes[0].reason } : { lastDecisionReason: 'Nothing to do' }) },
  })))
  if (count.made || count.changed || count.gone || gone) forgetPrices()
  return { ...count, gone: count.gone + gone, mode: 'SUGGESTS', rules: rules.length, prices: all.reduce((n, a) => n + a.prices, 0) }
}
