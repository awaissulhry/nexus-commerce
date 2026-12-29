/** Insights — what the API answers (`apps/api/src/services/insights/tabs.ts`). Money is whole cents in euro without VAT, unless a field says another money. `null` = not known. */

export type PeriodKey = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'month' | 'last_month' | 'quarter' | 'last_quarter' | 'year' | 'last_year' | 'custom'
export type CompareKey = 'before' | 'month' | 'year' | 'none'
export interface PeriodView { key: PeriodKey; firstDay: string; lastDay: string; timeZone: string; until: string | null; compare: { key: CompareKey; firstDay: string; lastDay: string } | null }
export type How = 'REAL' | 'ESTIMATE' | 'PARTLY' | 'NONE'

export interface AboutView {
  cancelledOrders: number; notPaidYetOrders: number; ordersWithoutPrice: number
  withoutExchangeRate: { currency: string; orders: number; paidCents: number }[]
  /** Orders from before the first stored rate of their money: that later rate stands in. */
  laterRates: { currency: string; firstDay: string; orders: number }[]
  vatEstimateOrders: number; exchangeRates: { currency: string; perEuro: number | null; day: string | null }[]
  refundsWithoutAmount: number; dayTotalsUntil: string | null
  /** The last day of the other side is not compared: a channel gave only the total of the whole day. */
  notComparedDay: string | null
  parts?: Record<'fees' | 'shipping' | 'ads' | 'goods', How>
  ordersWithoutShippingCost?: number; sizesWithoutCost?: number
  /** Paid labels of cancelled orders: they count as shipping. `open`: the carrier has not said if the money comes back. `notKnown`: no price or no rate, in no sum. */
  cancelledLabels?: { labels: number; eur: number; open: number; notKnown: number } | null
  ads?: { through: string | null; missingDays: string[]; leftOut: string[]; failed: string[] }
}
interface Tab { period: PeriodView; updatedAt: string; about: AboutView }

export interface Choices { channels: { channel: string; name: string }[]; markets: { market: string; name: string }[] }

// Overview
export interface Tile { now: number | null; before: number | null; change: number | null }
export interface DayPoint { day: string; part: 'NOW' | 'BEFORE' | 'BETWEEN'; sales: number; orders: number; pieces: number; refunds: number; ads?: number; profit?: number | null }
export interface LookLine {
  kind: string; tone: 'bad' | 'warn' | 'good'; eur: number; title: string; detail: string; button: string
  to: { place: 'SALES' | 'PROFIT' | 'SIZES' | 'PURCHASE_ORDER' | 'REPLENISHMENT'; channel?: string; market?: string; show?: 'LOSS' | 'NO_COST'; groupId?: string; productId?: string; id?: string; sku?: string }
}
export interface Face { key: string; name: string; sub: string | null; sku: string | null; photo: string | null; productId: string | null; groupId: string | null }
/** "CHF": all of it was sold in money without an exchange rate. Its euros are not known; `sales` is 0 only for the sums. */
export type NoRate = string | null
export interface MarketRow { market: string; name: string; own: { currency: string; cents: number } | null; sales: number; noRate: NoRate; change: number | null; orders: number; profit?: number | null; margin?: number | null }
export interface BestRow extends Face { pieces: number; sales: number; noRate: NoRate; profit?: number | null; line: number[] }
export interface OverviewAnswer extends Tab {
  money: boolean
  tiles: { sales: Tile; orders: Tile; pieces: Tile; refunds: Tile; ads?: Tile; profit?: Tile; margin?: { now: number | null; before: number | null; points: number | null } }
  days: DayPoint[]; lookAt: LookLine[]; markets: MarketRow[]; best: BestRow[]
  channels: { channel: string; name: string; sales: number; share: number }[]
}

// Sales
export const SALES_GROUPS = ['product', 'size', 'channel', 'market', 'brand', 'type', 'day', 'hour', 'sentby'] as const
export type SalesGroup = (typeof SALES_GROUPS)[number]
export interface SalesRow extends Face {
  sales: number; noRate: NoRate; change: number | null; orders: number; pieces: number; perPiece: number | null; share: number
  stock: number | null; stockDays: number | null; soonGone: string[]; sentBackPercent: number | null; together: { name: string; orders: number }[]; line: number[]
}
export interface NotSoldRow { productId: string; groupId: string; name: string; size: string | null; sku: string; photo: string | null; stock: number; asleep?: number | null; soldIn90Days: number }
export interface SalesAnswer extends Tab {
  by: SalesGroup
  totals: { sales: number; noRate: NoRate; orders: number; pieces: number; perOrder: number | null; sentBackPercent: number | null; change: number | null }
  rows: SalesRow[]; notSold: NotSoldRow[]
  when: { by: 'DAY' | 'WEEKDAY'; rows: { key: string; hours: number[] }[] }
  channels: { channel: string; channelName: string; market: string; marketName: string; sales: number; orders: number }[]
}
export interface SizeCell {
  productId: string; sku: string; size: string | null; sold: number; salesEur: number; soldLong: number; back: number; backPercent: number | null; backOften: boolean; backWhy: 'small' | 'large' | null
  stock: number; stockDays: number | null; soonGone: boolean
  coming: { pieces: number; day: string | null; lateDays: number; order: { id: string; number: string } | null } | null
  stockEur?: number | null; costKnown?: boolean
}
export interface SizeRow { groupId: string; name: string; colour: string | null; sku: string | null; photo: string | null; brand: string | null; type: string | null; sold: number; cells: SizeCell[] }
export interface SizesAnswer { today: string; soldDays: number; backDays: number; scales: { sizes: string[]; groupIds: string[] }[]; rows: SizeRow[] }

// Profit
/** `returnLabels`: the way back that we pay, and the parcels of swaps. */
export interface ProfitNumbers { pieces: number; orders: number; sales: number; noRate: NoRate; refunds: number; fees: number; shipping: number; returnLabels: number; ads: number; goods: number | null; profit: number | null; margin: number | null; why: string | null }
export interface ProfitSize extends ProfitNumbers { key: string; productId: string | null; size: string | null; sku: string }
export interface ProfitProduct extends Face, ProfitNumbers { sizesWithoutCost: number; notCounted: number; withoutCostIds: string[]; sizes: ProfitSize[] }
export type StepKey = 'PAID' | 'VAT' | 'SALES' | 'REFUNDS' | 'FEES' | 'SHIPPING' | 'RETURN_LABELS' | 'ADS' | 'GOODS' | 'NOT_COUNTED' | 'PROFIT'
export interface ProfitAnswer extends Tab {
  totals: ProfitNumbers & { notCounted: number; notCountedSales: number; notCountedPieces: number; change: number | null; marginBefore: number | null }
  steps: { key: StepKey; eur: number; how: How; channels: { channel: string | null; name: string; eur: number; how: How }[] }[]
  channels: { channel: string | null; name: string; sales: number; profit: number | null; margin: number | null }[]
  counts: { all: number; loss: number; noCost: number; under30: number }
  products: ProfitProduct[]; adsWithoutProduct: number
  /** Nexus reads the older days of Amazon's money again, by itself at night, and these days hold some it did not reach yet. `doneFrom`: from this day on it is done. */
  amazonAgain?: { doneFrom: string; goal: string; nightsLeft: number; lastStop: 'TOO_OFTEN' | 'NO_ANSWER' | null } | null
}

// Tax
export type TaxGroup = 'HOME' | 'EU' | 'COMPANY' | 'UK' | 'OUTSIDE' | 'NO_COUNTRY'
export interface TaxRow { group: TaxGroup; country: string | null; area: string | null; name: string; ratePercent: number | null; orders: number; sales: number; refunds: number; vat: number | null; vatOwn: { currency: string; cents: number } | null; paidBy: 'US' | 'CHANNEL' | 'COMPANY' | 'NOBODY' }
export interface TaxOrder { id: string; number: string; day: string; channel: string; country: string | null; currency: string; paid: number | null }
export interface TaxFix { kind: 'NO_RATE' | 'TWO_RATES' | 'NO_COUNTRY' | 'COMPANY_NUMBER' | 'SENT_FROM' | 'NO_PRICE' | 'NO_FX' | 'DAY_SUMS' | 'WRONG_PAPERS' | 'LATER_RATE'; country: string | null; area: string | null; orders: number; paid: number; title: string; detail: string; usualPercent: number | null; rates: { counts: number; market: number } | null; list: TaxOrder[] }
/** Cents with VAT; by rate without it. `sum`: what the day counts; `buyersPaid`: with shipping and less discounts, always. */
export interface DaySums { orders: number; sum: number; buyersPaid: number; byRate: { rate: number; net: number; vat: number }[] }
/** Why an order is not in the takings (services/corrispettivi.service.ts takingsPlaceOf). */
export type TakingsWhy = 'BIN' | 'PAID_BACK' | 'COMPANY' | 'ABROAD' | 'AREA' | 'NO_COUNTRY' | 'OTHER_MONEY'
export interface TakingsOrder { id: string; number: string; paid: number | null; currency: string }
export interface TakingsAnswer {
  /** Do new takings count what the buyers paid? */
  on: boolean
  /** `goodsOnly`: this day counts the goods only, without shipping and discounts. */
  days: { day: string; goodsOnly: boolean; 
    /** `paidBack`: went back to buyers of the file on this day; in no sum. `notMarked`: inside, but nobody marked the buyer. `before`: what the day said by the rule until 25 December 2026; null = the same. */
    file: DaySums & { paidBack: number; toCheck: number; notMarked: TakingsOrder[]; outside: { why: TakingsWhy; orders: TakingsOrder[] }[]; before: { orders: number; sum: number } | null }
    ebay: DaySums & { withInvoice: { orders: number; sum: number }; paidBack: number; toCheck: string[] } }[]
  apart: { companies: number; abroad: number }
  fileHeld: string | null
}
/** A paper that does not say what the buyer paid. Cents in its own money; `right` null = the channel sent no total. */
export interface WrongPaper { kind: 'INVOICE' | 'CREDIT_NOTE' | 'DAY'; number: string; day: string; order: { id: string; number: string; channel: string } | null; currency: string; onPaper: number; right: number | null; difference: number | null; saleDay: string | null; vatOnPaper: number; vatRight: number | null; why: string }
export interface WrongPapersAnswer {
  /** Do new papers count what the buyer paid? */
  on: boolean
  /** Nexus counted these wrong. */
  papers: WrongPaper[]; counts: { invoices: number; creditNotes: number }; tooMuch: number
  /** No mistake: these say the goods only, without shipping and discounts. `right` = what the buyer paid. */
  goodsOnly: WrongPaper[]; goodsOnlyCounts: { invoices: number; creditNotes: number; days: number }
  sums: { onPaper: number; right: number; vatOnPaper: number; vatRight: number }
  ebayOrders: { id: string; number: string; day: string; currency: string; shown: number; right: number; difference: number; paid: number | null }[]
  /** At most this much too high, if somebody typed the eBay sums of that day from the wrong papers. */
  typedDays: { day: string; invoices: number; orders: number; tooHigh: number }[]
}
/** The setting "New invoices and takings count shipping and discounts", with one real order both ways. */
export interface RuleExample { id: string; number: string; channel: string; day: string; lines: { kind: 'ITEM' | 'SHIPPING' | 'OTHER'; name: string; pieces: number; goods: number | null; paid: number }[]; goods: number; paid: number }
export interface RuleLook { on: boolean; takingsFrom: string | null; nextDay: string; example: RuleExample | null; canChange: boolean }
export interface TaxAnswer extends Tab {
  period: PeriodView & { over: boolean; dueDay: string | null }
  /** The channel and market chosen on this tab, in words; null = everything. A part is not what the accountant needs. */
  part: string | null
  rows: TaxRow[]; totals: { orders: number; sales: number; refunds: number; vatToPay: number; paid: number; refundedPaid: number }
  notInVat: string[]; fix: TaxFix[]; months: { month: string; orders: number; sales: number; refunds: number }[]
  papers: { file: string | null; name: string; what: string; state: string; ready: boolean }[]
  /** Every invoice with a number. `takings`: the same sale stands in the file of its day (FILE), or in the eBay sums a person can add by hand (EBAY). */
  invoices: { id: string; number: string; day: string; orderId: string; buyer: 'COMPANY' | 'PRIVATE' | 'NOT_MARKED'; takings: 'FILE' | 'EBAY' | null; name: string | null; country: string | null; vatId: string | null; net: number; vat: number; currency: string; state: string }[]
  creditNotes: { id: string; number: string; day: string; orderId: string | null; orderNo: string | null; why: string | null; net: number; currency: string; state: string }[]
  rates: { country: string; area: string | null; name: string; percent: number | null; from: string | null; usualPercent: number | null; otherPercent: number | null; /** The first day of the rate a person set here. */ fromDay: string | null }[]
  /** Paid back before Nexus could prove it, without a credit note number. `amazonCents` can be without the VAT: never subtract the two. */
  paidBefore: { refundId: string; rmaNumber: string | null; orderId: string | null; orderNumber: string | null; channel: string; day: string; amountCents: number; currencyCode: string; amazonCents: number | null }[]
  newPapers: { on: boolean; takingsFrom: string | null; goodsOnly: number }
  /** Amazon's older days are read again now, and some of these days are not done yet; null = nothing to say. */
  amazonAgain?: ProfitAnswer['amazonAgain']
  mail: { on: boolean; why: string | null }
}

export interface DayNote { id: string | null; day: string; text: string; kind: 'PERSON' | 'SALE_STARTED' | 'SOLD_OUT'; by: string | null }
export interface DayText { day: string; language: 'en' | 'it'; sentences: string[]; text: string | null; writtenAt: string | null; state: 'READY' | 'NONE' | 'WRITING' | 'AI_OFF'; why: string | null }
