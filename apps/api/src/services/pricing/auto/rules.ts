/**
 * The rules of Auto-pricing. A rule looks at a price and may WISH for another one, with its reason. It never changes a
 * price: a person presses "Use this price" (the Owner's word of 24 December 2026).
 *
 * No wish ever goes under a floor (the typed one and the worked-out one alike: the higher counts) or over a ceiling, touches a price that is
 * in a sale, or crosses money. Pure: the facts come from the Prices read (`auto-run.ts`).
 */
import { createHash } from 'node:crypto'
import { keepOf, lowestPriceFor, type PriceParts } from '@nexus/shared/price-keep'
import type { PriceCell } from '../prices/prices-read.js'
import { pickPrice, type RepricingStrategyV2 } from '../../repricing-engine.service.js'
import { downTo90 } from '../sales/sale-plan.js'
import { money } from '../prices/price-change.js'

export type RuleKind = 'win_buy_box' | 'step_up' | 'slow_stock' | 'short_stock' | 'not_cheaper' | 'beat_lowest' | 'keep_margin' | 'cost_plus' | 'fixed_price' | 'match_amazon'
export interface RuleParams {
  amountCents?: number; percent?: number; days?: number; everyDays?: number
  /** From a rule of before: its own smallest margin, on top of the floor of the price. */
  leaveAtLeast?: number
}
export interface KindInfo { kind: RuleKind; name: string; /** Not offered for a new rule. */ hidden?: true; /** What it may never do. */ never: string; channels: string[]; fields: Array<{ key: keyof RuleParams; label: string; unit: 'money' | 'percent' | 'days'; from: number; to: number; start: number }>; words: (p: RuleParams) => string }

const UNDER = 'never under the floor'
const OVER = 'never over the ceiling'
const eur = (value: number | undefined) => money(value ?? 0, 'EUR')
export const KINDS: Record<RuleKind, KindInfo> = {
  win_buy_box: { kind: 'win_buy_box', name: 'Win the Buy Box', never: UNDER, channels: ['AMAZON'], fields: [], words: () => 'Win the Buy Box' },
  step_up: { kind: 'step_up', name: 'Go up while the Buy Box is ours', never: OVER, channels: ['AMAZON'], fields: [{ key: 'amountCents', label: 'Go up by', unit: 'money', from: 10, to: 5000, start: 100 }, { key: 'everyDays', label: 'At most once in', unit: 'days', from: 1, to: 30, start: 1 }], words: (p) => `Buy Box is ours: go up ${eur(p.amountCents)} ${p.everyDays === 1 ? 'a day' : `every ${p.everyDays} days`}` },
  slow_stock: { kind: 'slow_stock', name: 'Too much stock: go down', never: UNDER, channels: ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'], fields: [{ key: 'days', label: 'More stock than', unit: 'days', from: 14, to: 720, start: 90 }, { key: 'percent', label: 'Go down by', unit: 'percent', from: 1, to: 50, start: 2 }, { key: 'everyDays', label: 'At most once in', unit: 'days', from: 1, to: 90, start: 7 }], words: (p) => `More than ${p.days} days of stock: go down ${p.percent} % ${p.everyDays === 7 ? 'a week' : `every ${p.everyDays} days`}` },
  short_stock: { kind: 'short_stock', name: 'Stock ends before new goods arrive: go up', never: OVER, channels: ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'], fields: [{ key: 'percent', label: 'Go up by', unit: 'percent', from: 1, to: 50, start: 3 }], words: (p) => `Stock ends before new goods arrive: go up ${p.percent} %` },
  not_cheaper: { kind: 'not_cheaper', name: 'Never cheaper than Amazon', never: 'a sale is allowed', channels: ['EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'], fields: [], words: () => 'Never cheaper than Amazon' },
  beat_lowest: { kind: 'beat_lowest', name: 'Stay under the cheapest seller', never: UNDER, channels: ['AMAZON'], fields: [{ key: 'percent', label: 'Under by', unit: 'percent', from: 0, to: 50, start: 1 }], words: (p) => (p.percent ? `Stay ${p.percent} % under the cheapest seller` : 'The same price as the cheapest seller') },
  keep_margin: { kind: 'keep_margin', name: 'Keep a margin', never: OVER, channels: ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'], fields: [{ key: 'percent', label: 'Leave at least', unit: 'percent', from: 1, to: 90, start: 20 }], words: (p) => `Leave at least ${p.percent} %` },
  cost_plus: { kind: 'cost_plus', name: 'Cost and a share on top', never: `${UNDER}, ${OVER}`, channels: ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'], fields: [{ key: 'percent', label: 'On top of the cost', unit: 'percent', from: 1, to: 1000, start: 100 }], words: (p) => `Cost and ${p.percent} % on top, then the VAT` },
  fixed_price: { kind: 'fixed_price', name: 'One price', hidden: true, never: `${UNDER}, ${OVER}`, channels: ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE'], fields: [{ key: 'amountCents', label: 'The price', unit: 'money', from: 1, to: 10_000_000, start: 100 }], words: (p) => `One price: ${eur(p.amountCents)}, where euros are paid` },
  match_amazon: { kind: 'match_amazon', name: 'Match Amazon', hidden: true, never: UNDER, channels: ['AMAZON'], fields: [], words: () => 'Listings that follow "Match Amazon": one cent under the cheapest seller' },
}
export const isKind = (value: string): value is RuleKind => value in KINDS
/** What the window of a rule shows and writes, as one mark: another mark = somebody changed the rule after the window was opened. Its place and its switch are changed elsewhere. */
export const ruleMark = (r: { name: string | null; strategy: string; params: unknown; markets: string[]; productTypes: string[]; productIds: string[] }): string =>
  createHash('sha256').update(JSON.stringify([r.name, r.strategy, r.params, r.markets, r.productTypes, r.productIds])).digest('hex').slice(0, 16)

export interface RuleFacts {
  cell: PriceCell
  /** What a price must leave: the smallest margin of the product, or 15 %. */
  minMargin: number
  currency: string
  parts: PriceParts | null
  /** The last look at the sellers, not older than a day (Amazon only). */
  box: { ours: boolean; lowestCents: number | null } | null
  /** Amazon's normal price of the same size in the home market, in the same money. */
  amazonCents: number | null
  /** Pieces here divided by the pieces sold a day; null = nothing sold in 30 days. */
  stockDays: number | null
  stock: number
  /** Days until the next goods arrive; null = none on the way. */
  arrivesInDays: number | null
  /** Days since a person last answered a wish of this rule for this price. */
  answeredDaysAgo: number | null
}
export interface Wish { newCents: number; reason: string; facts: Record<string, unknown> }

/** Put a wished price inside the floor and the ceiling; null = the limits leave nothing to wish for. */
export function inside(wish: number, cell: PriceCell, floorCents = cell.floorCents): number | null {
  const now = cell.normalCents!
  let price = Math.round(wish)
  if (floorCents !== null && price < floorCents) price = floorCents
  if (cell.ceilingCents !== null && price > cell.ceilingCents) price = cell.ceilingCents
  // A limit turned the step around, or left nothing of it.
  if (price === now || (wish < now) !== (price < now) || price <= 0) return null
  return price
}

/** Under this no rule wishes for a price: the floor of the price, or what covers all costs and the margin, whichever is higher. */
const lowestFor = (f: Pick<RuleFacts, 'cell' | 'parts' | 'minMargin'>): number | null => Math.max(f.cell.floorCents ?? 0, (f.parts && lowestPriceFor(f.parts, f.minMargin)) ?? 0) || null

export function wishOf(kind: RuleKind, params: RuleParams, f: RuleFacts): Wish | null {
  const { cell, currency } = f
  if (cell.off || cell.normalCents === null || cell.sale) return null
  const now = cell.normalCents
  const say = (value: number) => money(value, currency)
  const own = params.leaveAtLeast && f.parts ? lowestPriceFor(f.parts, params.leaveAtLeast) : null
  const floor = Math.max(lowestFor(f) ?? 0, own ?? 0) || null
  const at = (wish: number) => inside(wish, cell, floor)
  const rested = f.answeredDaysAgo === null || f.answeredDaysAgo >= (params.everyDays ?? 0)
  switch (kind) {
    case 'win_buy_box': {
      if (!f.box || f.box.ours || cell.buyBox !== 'LOST' || !cell.winCents) return null
      // A price between the floor and the seller's wins nothing: then there is no suggestion.
      if (floor !== null && cell.winCents < floor) return null
      const price = at(cell.winCents)
      return price === null ? null : { newCents: price, reason: `Another seller asks ${say(cell.sellerCents!)}`, facts: { sellerCents: cell.sellerCents } }
    }
    case 'match_amazon': case 'beat_lowest': {
      const lowest = f.box?.lowestCents
      if (!lowest) return null
      const target = kind === 'match_amazon' ? lowest - 1 : Math.round(lowest * (1 - (params.percent ?? 0) / 100))
      if (floor !== null && target < floor) return null
      const price = at(target)
      return price === null ? null : { newCents: price, reason: `The cheapest other seller asks ${say(lowest)}`, facts: { sellerCents: lowest } }
    }
    case 'step_up': {
      if (!f.box?.ours || cell.buyBox !== 'WON' || !rested) return null
      const price = at(now + (params.amountCents ?? 100))
      return price === null ? null : { newCents: price, reason: 'The Buy Box is ours', facts: {} }
    }
    case 'slow_stock': {
      const days = params.days ?? 90
      if (f.stock <= 0 || !rested) return null
      // Nothing sold in 30 days is more stock than any number of days.
      if (f.stockDays !== null && f.stockDays <= days) return null
      const price = at(downTo90(Math.round(now * (1 - (params.percent ?? 2) / 100))))
      return price === null ? null : { newCents: price, reason: f.stockDays === null ? `${f.stock} pieces, none sold in 30 days` : `Stock for ${f.stockDays} days`, facts: { stockDays: f.stockDays, stock: f.stock } }
    }
    case 'short_stock': {
      // The new price needs some days to work: one step a week.
      if (f.stock <= 0 || f.stockDays === null || f.arrivesInDays === null || f.stockDays >= f.arrivesInDays || (f.answeredDaysAgo !== null && f.answeredDaysAgo < 7)) return null
      const price = at(now * (1 + (params.percent ?? 3) / 100))
      return price === null ? null : { newCents: price, reason: `${f.stock} pieces for ${f.stockDays} days, new goods in ${f.arrivesInDays}`, facts: { stockDays: f.stockDays, arrivesInDays: f.arrivesInDays, stock: f.stock } }
    }
    case 'not_cheaper': {
      if (f.amazonCents === null || now >= f.amazonCents) return null
      const price = at(f.amazonCents)
      return price === null ? null : { newCents: price, reason: `Amazon asks ${say(f.amazonCents)}`, facts: { amazonCents: f.amazonCents } }
    }
    case 'keep_margin': {
      const keep = f.parts && keepOf(now, f.parts)
      if (!keep || keep.margin >= (params.percent ?? 20)) return null
      const target = lowestPriceFor(f.parts!, params.percent ?? 20)
      const price = target === null ? null : at(target)
      return price === null ? null : { newCents: price, reason: `It leaves ${keep.margin} % now`, facts: { margin: keep.margin } }
    }
    case 'cost_plus': {
      if (!f.parts || f.parts.costCents === null) return null
      const price = at(f.parts.costCents * (1 + (params.percent ?? 100) / 100) * (1 + f.parts.vatPercent / 100))
      // Less than 1 % is no news.
      return price === null || Math.abs(price - now) < now * 0.01 ? null : { newCents: price, reason: `The cost is ${say(f.parts.costCents)}`, facts: { costCents: f.parts.costCents } }
    }
    case 'fixed_price': {
      if (currency !== 'EUR' || !params.amountCents) return null
      const price = at(params.amountCents)
      return price === null ? null : { newCents: price, reason: `The rule says ${say(params.amountCents)}`, facts: {} }
    }
  }
}

/** The settings of a rule as the page sent them: only what its kind knows, inside its limits. */
export function paramsOf(kind: RuleKind, given: unknown): RuleParams {
  const from = (given ?? {}) as Record<string, unknown>
  return Object.fromEntries(KINDS[kind].fields.map((f) => { const n = Number(from[f.key] ?? f.start); return [f.key, Math.min(f.to, Math.max(f.from, Number.isFinite(n) ? n : f.start))] }))
}

// ── rules of before, for one product on one channel (made on the old Repricing page or by Claude) ──
export interface OldRule { strategy: string; minPrice: number; maxPrice: number; beatPct: number | null; beatAmount: number | null; activeFromHour: number | null; activeToHour: number | null; activeDays: number[] }
const hours = (r: OldRule) => (r.activeFromHour === null || r.activeToHour === null ? '' : `, from ${r.activeFromHour}:00 to ${r.activeToHour}:00 (UTC)`)
export function oldWords(r: OldRule, currency: string): string {
  const say = (value: number | null) => money(Math.round((value ?? 0) * 100), currency)
  const what: Record<string, string> = {
    match_buy_box: 'The same price as the Buy Box', beat_lowest_by_pct: `${r.beatPct} % under the cheapest seller`, beat_lowest_by_amount: `${say(r.beatAmount)} under the cheapest seller`,
    fixed_to_buy_box_minus: `${say(r.beatAmount)} under the Buy Box`, maximize_margin_win_box: 'The highest price that won the Buy Box', manual: 'Does nothing: it only holds a lowest and a highest price',
  }
  return `${what[r.strategy] ?? r.strategy}, from ${say(r.minPrice)} to ${say(r.maxPrice)}${hours(r)}`
}
/** What the old rule wants, held inside its own range by `pickPrice` and then inside the floor and the ceiling of the price. */
export function oldWish(r: OldRule, f: RuleFacts, market: { boxCents: number | null; lowestCents: number | null; wonCents: number | null }, now: Date): Wish | null {
  const { cell, currency } = f
  if (cell.off || cell.normalCents === null || cell.sale) return null
  const eur = (value: number | null) => (value === null ? null : value / 100)
  const pick = pickPrice({ ...r, strategy: r.strategy as RepricingStrategyV2 }, { currentPrice: cell.normalCents / 100, buyBoxPrice: eur(market.boxCents), lowestCompPrice: eur(market.lowestCents), maxMarginWinPrice: eur(market.wonCents) }, now)
  const price = pick.changed ? inside(Math.round(pick.price * 100), cell, lowestFor(f)) : null
  if (price === null) return null
  const seller = r.strategy.startsWith('beat_lowest') ? market.lowestCents : market.boxCents
  return {
    newCents: price, facts: { sellerCents: seller, ...(pick.capped ? { capped: pick.capped } : {}) },
    reason: `${r.strategy.startsWith('beat_lowest') ? 'The cheapest other seller asks' : r.strategy === 'maximize_margin_win_box' && market.wonCents !== null ? 'This price won the Buy Box before. It is now' : 'The Buy Box is'} ${seller === null ? 'not known' : money(seller, currency)}`,
  }
}
