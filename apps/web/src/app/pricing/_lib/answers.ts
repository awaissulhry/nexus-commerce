/** Pricing — the answers of the server (`apps/api/src/routes/pricing-page.routes.ts`). Money: whole cents of the market; null = not known. */
import type { PriceParts } from '@nexus/shared/price-keep'

export type Why = 'SALE' | 'OWN' | 'AUTO' | 'RULE' | 'AMAZON' | 'MASTER' | 'NONE'
export type Need = 'LOST' | 'UNDER' | 'LOW' | 'WRONG' | 'NO_COST' | 'SALE_ENDED' | 'SALE_HIGH' | 'REFUSED'
export interface PriceSend { state: 'WAITS' | 'SENDING' | 'AGAIN' | 'REFUSED' | 'HELD'; priceCents: number | null; at: string; words: string | null }
export interface PriceCell {
  listingId: string
  v: number
  priceCents: number | null
  why: Why
  normalCents: number | null
  whyNormal: Why
  follows: boolean
  masterCents?: number
  percent?: number
  sale?: { priceCents: number; from: string | null; until: string | null; name: string | null; saleId: string | null }
  next?: { priceCents: number; from: string; until: string | null; name: string | null }
  keepCents: number | null
  margin: number | null
  parts: number | null
  floorCents: number | null
  floorHow: 'TYPED' | 'MARGIN' | 'COSTS' | null
  ceilingCents: number | null
  /** The floor of the product cannot be looked at here: no rate for the money of this market today. */
  noRate?: true
  /** The typed floor and ceiling are in other money than this market: they move with the rate, so they are a question here and no wall. */
  limitsAsk?: true
  /** With `limitsAsk`, when a typed floor counts: the smallest margin of the product, worked out in this money. That one stays a wall. */
  marginCents?: number
  buyBox?: 'WON' | 'LOST'
  sellerCents?: number
  winCents?: number | null
  liveCents?: number
  send?: PriceSend
  suggestion?: { id: string; priceCents: number }
  needs?: Need[]
  off?: 'DRAFT' | 'PAUSED' | 'ENDED'
  more?: Array<{ listingId: string; v: number; label: string | null; priceCents: number | null }>
}
export interface PriceSize {
  productId: string
  sku: string
  size: string | null
  sold: number
  costCents: number | null
  masterCents: number | null
  floorCents: number | null
  ceilingCents: number | null
  minMargin: number
  marginTyped: boolean
  cells: Record<string, PriceCell>
}
export interface PriceRow { key: string; familyId: string; name: string; colour: string | null; sku: string; photo: string | null; type: string | null; brand: string | null; sold: number; sizes: PriceSize[] }
export interface PriceColumn { key: string; channel: string; channelName: string; market: string; name: string; currency: string; account: string | null; /** Only where the money is not that of the master price: how much of it 1 of the master is today; null = no rate. */ rate?: number | null }
export type PartsRow = PriceParts & { how: { fee: 'CHANNEL' | 'MEASURED' | 'LIST'; vat: 'KNOWN' | 'ESTIMATE' } }
export interface PriceCounts { families: number; sizes: number; prices: number; onSale: number; costKnown: number; needs: Record<Need, number>; buyBox: { won: number; seen: number } }
export interface PricesAnswer { master: string; columns: PriceColumn[]; parts: PartsRow[]; rows: PriceRow[]; counts: PriceCounts; types: string[]; at: string; returnsKnown: boolean; found: number; from: number; money: boolean }

export interface PriceCheck {
  listingId: string
  sku: string
  size: string | null
  where: string
  currency: string
  nowCents: number | null
  nextCents: number | null
  keepNow: number | null
  keepNext: number | null
  marginNow: number | null
  marginNext: number | null
  floorCents: number | null
  ceilingCents: number | null
  ok: boolean
  same?: true
  no?: string
  words?: string
  useCents?: number
  ask?: string
  /** `ask` is about a floor that nobody could look at: no rate for this money today. */
  noRate?: true
  /** `ask` is about the typed floor or ceiling with the rate of today. */
  limitsAsk?: true
}
export type Yes = 'MANY' | 'COMMA' | 'LOW'
export interface PriceSaved {
  saved: number
  same: number
  refused: PriceCheck[]
  low: PriceCheck[]
  question?: { kind: Yes; words: string }
  changeId?: string
  leavesAt?: string
  held?: Array<{ listingId: string; words: string }>
}
export interface PriceLineAsk { listingId: string; priceCents: number | null; seenCents?: number | null; currency?: string }
export interface UndoAnswer { back: number; left: Array<{ listingId: string; sku: string; where: string; words: string }>; already?: true; leavesAt: string | null }

export interface WhyStep { key: 'SALE' | 'OWN' | 'AUTO' | 'MASTER'; name: string; words: string; priceCents: number | null; state: 'WINS' | 'WAITS' | 'NOT_SET' | 'BEHIND' }
export interface WhyAnswer {
  listingId: string
  sentence: string
  steps: WhyStep[]
  history: Array<{ from: string; priceCents: number; by: string | null; words: string }>
  sales: Array<{ from: string; to: string; priceCents: number; name: string | null }>
  lowest30Cents: number | null
  sends: Array<{ at: string; priceCents: number | null; state: string; words: string | null }>
  sellers: Array<{ at: string; ours: boolean; priceCents: number | null; lowestCents: number | null }>
}

// ── Sales and offers ──
export type SaleKind = 'SALE' | 'TYPED' | 'EVENT' | 'BUY_MORE' | 'PRICE_CHANGE'
export type SaleWhen = 'RUNNING' | 'PLANNED' | 'ENDED'
export type SaleHow = 'PERCENT' | 'AMOUNT' | 'PRICE'
export type SaleVerb = 'END' | 'CHANGE' | 'AGAIN' | 'PUT_BACK' | 'BY_HAND'
export interface SaleAsk { name: string; how: SaleHow; value: number; currency: string | null; endsIn90: boolean; firstDay: string; lastDay: string; productIds: string[]; where: string[]; own?: Record<string, number> }
export interface Tier { minQty: number; percentOff: number }
export interface SaleRow {
  id: string
  kind: SaleKind
  when: SaleWhen
  name: string
  products: Array<{ key: string; name: string; colour: string | null; photo: string | null }>
  productCount: number
  sizes: number
  how: { type: SaleHow | 'TIERS' | 'FROM_TO'; value: number | null; currency: string | null; /** FROM_TO: the lowest of its sizes; `…Most`: the highest, when they differ. */ fromCents?: number | null; toCents?: number | null; fromMost?: number; toMost?: number; tiers?: Tier[] }
  where: string[]
  whereNames: string[]
  firstDay: string | null
  lastDay: string | null
  day: number | null
  days: number | null
  sold: { pieces: number; before: number } | null
  lowest: { margin: number; name: string; where: string } | null
  state: { code: 'LIVE' | 'UNDER_FLOOR' | 'PLANNED' | 'STOCK_SHORT' | 'BY_HAND' | 'NOT_BACK' | 'NOT_SENT' | 'ENDED' | 'DRAFT'; words: string }
  stock: { here: number; needed: number } | null
  overlaps: string[]
  problems: Array<{ sku: string; where: string; words: string }>
  actions: SaleVerb[]
  ask: SaleAsk | null
  /** The mark of the sale as this row read it: "Change" sends it back, so that an old window never writes over a newer sale. */
  seen?: string
  listingIds?: string[]
  /** PRICE_CHANGE: every size it is for. */
  changeIds?: string[]
  productIds?: string[]
  /** PRICE_CHANGE: the planned price of each product, in the order of `productIds`. */
  toCents?: Array<number | null>
}
export interface PlannedAnswer { ids: string[]; count: number; day: string; fromDay?: string }
export interface SalesAnswer {
  rows: SaleRow[]
  counts: Record<SaleWhen, number>
  channels: Array<{ channel: string; way: string; words: string; held: string | null }>
  leftovers: { count: number; ids: string[]; names: string[]; words: string } | null
  money: boolean
  at: string
}
export interface PlanLine {
  listingId: string
  productId: string
  sku: string
  name: string
  colour: string | null
  size: string | null
  column: string
  way: 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'BY_HAND'
  currency: string
  nowCents: number | null
  saleCents: number | null
  keepCents: number | null
  margin: number | null
  oldCents: number | null
  shownPercent: number | null
  ok: boolean
  no?: 'FLOOR' | 'NOT_LOWER' | 'OTHER_SALE' | 'NOT_BELOW' | 'CURRENCY' | 'NOT_ON' | 'CHANNEL' | 'NO_PRICE'
  words?: string
  useCents?: number
  ask?: string
  noRate?: true
  limitsAsk?: true
}
export interface PlanAnswer {
  lines: PlanLine[]
  count: number
  left: number
  low: number
  along: number
  lowest: { margin: number; name: string; column: string } | null
  columns: Array<{ key: string; way: PlanLine['way']; name: string; words: string; held: string | null; lines: number }>
}
export interface SaleSaved { saleId: string | null; count: number; left: PlanLine[]; low: PlanLine[]; question?: string; refused: Array<{ sku: string; column: string; words: string }> }
export interface EndAnswer { ended: boolean; undoId?: string | null; failed: Array<{ sku: string; column: string; words: string }> }

// ── Auto-pricing ──
export interface RuleParams { amountCents?: number; percent?: number; days?: number; everyDays?: number }
export interface RuleField { key: keyof RuleParams; label: string; unit: 'money' | 'percent' | 'days'; from: number; to: number; start: number }
export interface RuleKind { kind: string; name: string; never: string; channels: string[]; fields: RuleField[]; /** Why this person cannot use this kind. */ held?: string }
export interface RuleRow {
  id: string; kind: string | null; name: string; words: string; never: string; on: boolean; params: RuleParams; markets: string[]; types: string[]; productIds: string[]
  whereNames: string[]; forWhat: string; prices: number; sizes: number; waits: number; state: string; lastLook: string | null
  /** The mark of the rule as it was read: it goes back with a change, so that an old window does not write over a newer change. */
  seen?: string
  /** The rule works with the cost and this person may not see money: they switch it, another person changes it. */
  costHidden?: true
}
export interface WaitingRow {
  ids: string[]; name: string; colour: string | null; photo: string | null; sizes: string[]; column: string; where: string; currency: string
  oldCents: number; newCents: number; reason: string; rule: string; keepOld: number | null; keepNew: number | null; marginOld: number | null; marginNew: number | null; floorCents: number | null; ceilingCents: number | null; since: string
}
export interface DoneRow {
  ids: string[]; listingIds: string[]; name: string; sizes: string[]; column: string; where: string; currency: string; at: string; oldCents: number; newCents: number
  outcome: 'BOX_BACK' | 'BOX_KEPT' | 'BOX_LOST' | 'UNDER_FLOOR' | 'CHANGED_SINCE' | 'TAKEN_BACK' | 'SAID_NO' | 'NONE'; words: string; changeId: string | null; canUndo: boolean
}
export interface AutoAnswer {
  state: 'OFF' | 'SUGGESTS'
  everyMinutes: number
  lastLook: string | null
  buyBox: { now: number | null; weekAgo: number | null; seen: number; askedAt: string | null }
  waiting: WaitingRow[]
  lostWithoutRule: { prices: number; where: string[] }
  rules: RuleRow[]
  rulesOn: number
  done: DoneRow[]
  kinds: RuleKind[]
  places: Array<{ key: string; name: string; channel: string }>
  types: string[]
  money: boolean
}
export interface RulePreview { prices: number; sizes: number; count: number; words: string; forWhat: string; wishes: Array<{ sku: string; name: string; size: string | null; where: string; currency: string; oldCents: number; newCents: number; reason: string }> }
export interface TabsAnswer { prices: number; sales: number; auto: number }
