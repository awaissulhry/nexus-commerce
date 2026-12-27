/**
 * ISR v2 RE-2 — Replenishment › Suggestions, the page's pure logic (boards R01, R02, R03, R16). No React, no Next: the
 * tests import it in Node.
 *
 *   suggestionsAddress / suggestionsQuery   the page's whole state in the address (replParams + this page's extras)
 *   readState                               a failed read is never "Nothing to reorder"
 *   filterRows / sortRows / buildPage       the list: filters, multi-sort (families keep their order inside), paging
 *   familyOf                                a family row = SUM of speed, stock, sales, order qty and value (never the average)
 *   presetCounts / tiles                    the numbers above the grid, each said once (the ladder's: supplyModel)
 *   holdsTooMuch / PRESET_RULES             "Over cover" and "New SKUs": which SKUs they are, and the rule in words
 *   focusTarget                             the keys act on the row you SEE
 *   euros / eurUnitCents / rowValueCents    money in full euros ("€148,920"), never 10× off
 *   orderStepOf / orderAsk                  the row's one step after the drafts that exist (the server's `orderGap`): raise the
 *                                           draft, set a supplier, draft the rest, or open the draft that covers the need
 *   whyLines / whyNotHere                   the "Why?" equation and "Why isn't my SKU here?"
 */
import { dismissedUntil, waitsForOrder, type Dismissed } from '../_lib/dismissed'
import { SUPPLY_LEVELS, SUPPLY_OVER_DAYS, supplySeverity, type SupplyLevel, type SupplyOrderGap, type SupplyStatus } from '@nexus/shared/supply-status'
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { euros } from '../_shell/replFlow'
import {
  levelsFromUrgency, parseSuggestionParams, serializeSuggestionParams, type SuggestionParams, type Urgency,
} from '../_lib/replParams'
import type { TickNode } from '../_lib/treeTicks'
import { LEVEL_WORDS, levelOf, worstOf } from './supplyModel'
import { toParams, type SearchInput } from '../../_area/window/windowParam'

export { euros }

// ── The read ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OpenPoRef {
  purchaseOrderId: string
  poNumber: string
  status: string
  expectedAt: string | null
  remainingUnits: number
  countsAsSupply?: boolean
  /** Null: a PO nobody gets. */
  supplierId?: string | null
}

export interface OpenShipmentRef {
  shipmentId: string
  type: string
  status: string
  expectedAt: string | null
  remainingUnits: number
  reference: string | null
  countsAsSupply?: boolean
}

export interface PrepEvent {
  eventId: string
  name: string
  startDate: string
  prepDeadline: string
  daysUntilStart: number
  daysUntilDeadline: number
  expectedLift: number
  extraUnitsRecommended: number
}

/** The fields of one GET /fulfillment/replenishment suggestion the page reads. */
export interface SuggestionRow {
  productId: string
  sku: string
  name: string
  currentStock: number
  effectiveStock: number
  inboundWithinLeadTime: number
  totalOpenInbound: number
  onOrder?: number
  fbaInbound?: number
  openShipments?: OpenShipmentRef[]
  openPurchaseOrders?: OpenPoRef[]
  unitsSold30d: number
  velocity: number
  forecastSource: 'FORECAST' | 'TRAILING_VELOCITY'
  forecastedDemandLeadTime?: number | null
  daysOfStockLeft: number | null
  orderByDate?: string | null
  orderByInDays?: number | null
  orderByStatus?: 'OK' | 'SOON' | 'OVERDUE' | null
  reorderPoint: number
  reorderQuantity: number
  urgency: Urgency
  needsReorder: boolean
  /** What the drafts leave to order (the server's one rule); absent on an answer from an older server. */
  orderGap?: SupplyOrderGap | null
  /** Dismissed, and the dismissal still holds: it does not wait for a decision. */
  dismissed?: Dismissed | null
  isManufactured: boolean
  ruleActive?: boolean
  parentId: string | null
  parentSku: string | null
  parentName: string | null
  parentThumbnailUrl?: string | null
  thumbnailUrl: string | null
  amazonAsin?: string | null
  fulfillmentMethod: 'FBA' | 'FBM' | 'BOTH' | null
  fbaStock: number
  fbmStock: number
  preferredSupplierId: string | null
  supplierName?: string | null
  moq?: number | null
  casePack?: number | null
  leadTimeDays: number
  recommendationId?: string | null
  safetyStockUnits?: number | null
  eoqUnits?: number | null
  constraintsApplied?: string[]
  servicePercentEffective?: number | null
  unitCostCents?: number | null
  unitCostCurrency?: string | null
  fxRateUsed?: number | null
  freightCostPerUnitCents?: number | null
  prepEvent?: PrepEvent | null
  prepEventId?: string | null
  /** FBA v3 X09: the SKU's supply status, put on the row by the page (`useSuggestionsSupply`), not by this read. */
  supply?: SupplyStatus | null
  /** Why there is no status ("Reading…", "status not read"); null with one. */
  supplyNote?: string | null
  /** The SKU is new (GET …/new-skus), put on the row by the page: the day of its first sale, null when it was not sold yet. */
  isNew?: { firstSoldOn: string | null } | null
  channelCover?: Array<{ channel: string; marketplace: string; velocityPerDay: number; available: number; daysOfCover: number | null }>
}

export interface ContainerFill {
  supplierId: string
  supplierName: string
  mode: string
  totalCbm: number
  totalKg: number
  fillPercentByCbm: number | null
  fillPercentByWeight: number | null
  freightCostCents: number | null
  topUpSuggestions?: Array<{ productId: string; sku: string; addUnits: number; marginalFreightSavedCents: number }>
}

export interface SuggestionsAnswer {
  suggestions: SuggestionRow[]
  counts?: { critical: number; high: number; medium: number; low: number }
  containerFill?: ContainerFill[]
  sharedStock?: { products: number; lenders: string[] } | null
}

/** The answer when it has the list the grid draws; else null (a broken answer is a failed read, never "nothing"). */
export function answerFrom(body: unknown): SuggestionsAnswer | null {
  const b = body as SuggestionsAnswer | null
  if (!b || !Array.isArray(b.suggestions)) return null
  return b
}

/** What the grid area draws. A failed read is NEVER the empty state (live bug WS:1660). */
export type ReadState = 'loading' | 'failed' | 'empty' | 'filtered-empty' | 'rows'

export function readState(o: { answer: SuggestionsAnswer | null; failed: boolean; shown: number; filtered: boolean }): ReadState {
  if (!o.answer) return o.failed ? 'failed' : 'loading'
  if (o.shown > 0) return 'rows'
  return o.filtered ? 'filtered-empty' : 'empty'
}

/** "HTTP 503" (the shared poll's words) → "Nexus answered 503." */
export function readFailedWords(error: string | null | undefined): string {
  const m = /HTTP (\d{3})/.exec(error ?? '')
  if (m) return `Nexus answered ${m[1]}.`
  return error?.trim() ? error.trim() : 'Nexus did not answer.'
}

// ── The address ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The presets by the urgency bar (R01) that are not a replParams `filter`. */
export const PRESETS = ['order-now', 'out-of-stock', 'no-supplier', 'over-cover', 'new-skus'] as const
export type Preset = (typeof PRESETS)[number]

/** GET …/replenishment/new-skus (new-skus.service.ts). */
export interface NewSkusAnswer { days: number; since: string; products: Array<{ productId: string; firstSoldOn: string | null }> }

/** What the two presets list, in words on the page. `days` = what the server counts as new; `all` = More shows every SKU already. */
export const PRESET_RULES = {
  'over-cover': `Stock for more than ${SUPPLY_OVER_DAYS} days at the speed of today, over all or at Amazon. There is nothing to order here. A SKU that does not sell has no speed and is not in this list.`,
  'new-skus': (days: number, all: boolean) => `First sold in the last ${days} days, or added in these days and not sold yet. The speed counts 30 days, so it can be too low.${all ? '' : ' More › Also SKUs that need nothing shows the rest.'}`,
} as const

/** The same rule in a few words, for the line that stands there anyway: a line of its own pushed the table down at each press. */
export const PRESET_SHORT = {
  'over-cover': `with stock for more than ${SUPPLY_OVER_DAYS} days`,
  'new-skus': (days: number) => `to decide, first sold or added in the last ${days} days`,
} as const

/** "More" (R01): buy or make, forecast source, and "also SKUs that need nothing". */
export const MORE = ['buy', 'make', 'forecast', 'trailing', 'all'] as const
export type MoreKey = (typeof MORE)[number]

export const SALES_WINDOWS = [7, 14, 30, 60, 90] as const

export interface SuggestionsState extends SuggestionParams {
  preset: Preset | null
  /** Supplier ids; 'none' = rows with no supplier. */
  supplier: string[]
  more: MoreKey[]
  /** Recommend from (R5): `period` is a view only, it stores nothing. */
  basis: 'forecast' | 'period'
  /** Uplift % on the period basis (−90…500, the API's range). */
  uplift: number
  /** The Sales column's window, days. */
  salesDays: number
  /** The event the banner's "Show the N SKUs" picked. */
  event: string
}

export const DEFAULT_SORTS = ['urgency.asc', 'orderBy.asc'] as const

const listOf = <T extends string>(list: readonly T[], raw: string | null): T[] => {
  const seen = new Set((raw ?? '').split(',').map(s => s.trim().toLowerCase()))
  return list.filter(x => seen.has(x))
}

export function suggestionsAddress(search: SearchInput): SuggestionsState {
  const base = parseSuggestionParams(search)
  const p = toParams(search)
  const preset = (p.get('preset') ?? '').trim().toLowerCase()
  const uplift = Number(p.get('uplift'))
  const sales = Number(p.get('salesDays'))
  return {
    ...base,
    preset: (PRESETS as readonly string[]).includes(preset) ? (preset as Preset) : null,
    supplier: (p.get('supplier') ?? '').split(',').map(s => s.trim()).filter(Boolean),
    more: listOf(MORE, p.get('more')),
    basis: p.get('basis') === 'period' ? 'period' : 'forecast',
    uplift: Number.isFinite(uplift) ? Math.min(500, Math.max(-90, Math.round(uplift))) : 0,
    salesDays: (SALES_WINDOWS as readonly number[]).includes(sales) ? sales : 30,
    event: (p.get('event') ?? '').trim(),
  }
}

/** Back to a query (no '?'); defaults left out. */
export function suggestionsQuery(s: SuggestionsState): string {
  const out = new URLSearchParams(serializeSuggestionParams(s))
  if (s.preset) out.set('preset', s.preset)
  if (s.supplier.length) out.set('supplier', s.supplier.join(','))
  if (s.more.length) out.set('more', s.more.join(','))
  if (s.basis === 'period') out.set('basis', 'period')
  if (s.basis === 'period' && s.uplift) out.set('uplift', String(s.uplift))
  if (s.salesDays !== 30) out.set('salesDays', String(s.salesDays))
  if (s.event) out.set('event', s.event)
  return out.toString()
}

/** The GET's query: window 30 + the inputs the server computes with. Only these re-read the list. */
export function apiQuery(s: SuggestionsState): string {
  const q = new URLSearchParams({ window: '30' })
  if (s.channel) q.set('channel', s.channel)
  if (s.marketplace) q.set('marketplace', s.marketplace)
  if (s.basis === 'period') {
    q.set('recBasis', 'period')
    if (s.uplift) q.set('upliftPct', String(s.uplift))
  }
  return q.toString()
}

/** A filter or search is on (the empty state then says "nothing matches", not "nothing to reorder"). */
export function hasFilters(s: SuggestionsState): boolean {
  return !!(s.q || s.filter || s.supply.length || s.preset || s.supplier.length || s.event || s.channel || s.marketplace
    || s.more.some(m => m !== 'all'))
}

/** Every filter off; sort, view, page size, basis kept. */
export function clearFilters(s: SuggestionsState): SuggestionsState {
  return { ...s, q: '', filter: null, supply: [], preset: null, supplier: [], more: s.more.filter(m => m === 'all'), event: '', channel: '', marketplace: '', page: 1 }
}

/** What a saved view keeps: the filters and sort, never the page, the window or the basis (a basis is a view only). */
export type ViewState = Pick<SuggestionsState, 'q' | 'filter' | 'supply' | 'preset' | 'supplier' | 'more' | 'channel' | 'marketplace' | 'sorts' | 'pageSize'>

export function viewStateOf(s: SuggestionsState): ViewState {
  const { q, filter, supply, preset, supplier, more, channel, marketplace, sorts, pageSize } = s
  return { q, filter, supply, preset, supplier, more, channel, marketplace, sorts, pageSize }
}

/**
 * A saved view applied over the address (the default view on load, R01: "applied on load; live never applied it").
 * The address the visit opened with wins where it says something (a link's `?supply=` is not overruled by the default
 * view); the view fills the rest. Read back through the address parser, so an old view cannot set a bad value. A view
 * saved before the ONE ladder kept `urgency` tiers: they become its levels.
 */
export function viewUnderAddress(saved: Partial<ViewState> & { urgency?: readonly string[] }, landing: SearchInput, current: SuggestionsState): SuggestionsState {
  const said = toParams(landing)
  if (said.has('urgency')) said.set('supply', '')
  const view: Partial<ViewState> = saved.supply === undefined && saved.urgency ? { ...saved, supply: levelsFromUrgency(saved.urgency) } : saved
  const merged: SuggestionsState = { ...current, page: 1 }
  const take = <K extends keyof ViewState>(key: K, param: string) => {
    if (said.has(param) || view[key] === undefined) return
    ;(merged as unknown as Record<string, unknown>)[key] = view[key]
  }
  take('q', 'q'); take('filter', 'filter'); take('supply', 'supply'); take('preset', 'preset'); take('supplier', 'supplier')
  take('more', 'more'); take('channel', 'channel'); take('marketplace', 'marketplace'); take('sorts', 'sorts'); take('pageSize', 'pageSize')
  return suggestionsAddress(suggestionsQuery(merged))
}

// ── Money ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One unit's cost in EUR cents: the supplier currency through its rate (1 EUR = rate × foreign); null when unknown. */
export function eurUnitCents(r: Pick<SuggestionRow, 'unitCostCents' | 'unitCostCurrency' | 'fxRateUsed'>): number | null {
  if (r.unitCostCents == null || !Number.isFinite(r.unitCostCents)) return null
  const cur = (r.unitCostCurrency ?? 'EUR').toUpperCase()
  if (cur === 'EUR') return r.unitCostCents
  if (!r.fxRateUsed || r.fxRateUsed <= 0) return null
  return Math.round(r.unitCostCents / r.fxRateUsed)
}

/** The server kept the cost back (no right to see it). That is not "nobody knows the cost": then it is null. */
export const costHidden = (r: Pick<SuggestionRow, 'unitCostCents'>): boolean => isHidden(r.unitCostCents)

/** Landed: the unit in EUR plus its share of the freight (EUR). */
export function landedUnitCents(r: SuggestionRow): number | null {
  const unit = eurUnitCents(r)
  return unit == null ? null : unit + Math.max(0, r.freightCostPerUnitCents ?? 0)
}

/** The value of `qty` units (default: the suggestion), EUR cents; null when the cost is not known. */
export function rowValueCents(r: SuggestionRow, qty: number = r.reorderQuantity): number | null {
  const unit = landedUnitCents(r)
  return unit == null ? null : unit * Math.max(0, qty)
}

/** "€148,920"; no amount → "—". */
export function moneyOrDash(cents: number | null | undefined): string {
  return cents == null || !Number.isFinite(cents) ? '—' : euros(cents)
}

/** A foreign unit cost in its own currency, for the small text after the euros: "(CNY 41.20)". */
export function foreignWords(r: SuggestionRow): string | null {
  const cur = (r.unitCostCurrency ?? 'EUR').toUpperCase()
  if (cur === 'EUR' || r.unitCostCents == null) return null
  return `(${cur} ${(r.unitCostCents / 100).toFixed(2)})`
}

// ── Row facts ────────────────────────────────────────────────────────────────────────────────────────────────────────

type DraftRef = Pick<OpenPoRef, 'purchaseOrderId' | 'poNumber' | 'status' | 'supplierId'>

/** What the order step reads: a suggestion row, or the SKU window's own row. */
export interface OrderStepRow<P extends DraftRef = DraftRef> {
  reorderQuantity: number
  isManufactured: boolean
  preferredSupplierId?: string | null
  openPurchaseOrders?: readonly P[]
  orderGap?: SupplyOrderGap | null
}

/** The open draft (DRAFT / REVIEW) this SKU is on: the one that holds the most of it, else the first. */
export function openDraftOf<P extends DraftRef>(r: Pick<OrderStepRow<P>, 'openPurchaseOrders' | 'orderGap'>): P | null {
  const drafts = (r.openPurchaseOrders ?? []).filter(p => p.status === 'DRAFT' || p.status === 'REVIEW')
  return drafts.find(p => p.purchaseOrderId === r.orderGap?.draft?.poId) ?? drafts[0] ?? null
}

/** The supplier's own open draft with this SKU: new lines join it (a PO in review, or with no supplier, takes none). */
export const joinDraftOf = (r: Pick<SuggestionRow, 'openPurchaseOrders'>, supplierId: string): OpenPoRef | null =>
  (r.openPurchaseOrders ?? []).find(p => p.status === 'DRAFT' && (p.supplierId === undefined || p.supplierId === supplierId)) ?? null

/**
 * The supplier's open drafts these SKUs are on, once each. With more than one, new lines join the newest: the server picks
 * it, and this read does not say which one that is.
 */
export function supplierDrafts(rows: ReadonlyArray<Pick<SuggestionRow, 'openPurchaseOrders'>>, supplierId: string): OpenPoRef[] {
  const all = rows.flatMap(r => (r.openPurchaseOrders ?? []).filter(p => p.status === 'DRAFT' && (p.supplierId === undefined || p.supplierId === supplierId)))
  return [...new Map(all.map(p => [p.purchaseOrderId, p])).values()]
}

export type OrderRaise = NonNullable<SupplyOrderGap['raise']>

/** Units one press orders: the suggestion less what the drafts hold (a raise: the draft line's new number). */
export const orderAsk = (r: Pick<OrderStepRow, 'reorderQuantity' | 'orderGap'>): number =>
  r.orderGap && r.orderGap.need > 0 ? r.orderGap.ask : r.reorderQuantity

export type OrderStep<P extends DraftRef = DraftRef> =
  /** The drafts cover the need: nothing left to order, open the draft. */
  | { kind: 'open'; draft: P }
  /** Nobody to buy from. */
  | { kind: 'supplier'; ask: number }
  /** The supplier's open draft holds too little: set its line. */
  | { kind: 'raise'; ask: number; raise: OrderRaise }
  | { kind: 'draft' | 'make'; ask: number }

/** The row's one step. A draft is only "done" when it covers the need: a draft of 1 for a need of 22 is raised. */
export function orderStepOf<P extends DraftRef>(r: OrderStepRow<P>): OrderStep<P> {
  const gap = r.orderGap ?? null
  const draft = openDraftOf(r)
  const ask = orderAsk(r)
  if (draft && (!gap || gap.covered)) return { kind: 'open', draft }
  if (r.isManufactured) return { kind: 'make', ask }
  if (!r.preferredSupplierId) return { kind: 'supplier', ask }
  if (gap?.raise) return { kind: 'raise', ask, raise: gap.raise }
  return { kind: 'draft', ask }
}

/** "Raise PO-2661 1 → 22"; with the person's own number, that one. */
export const raiseWords = (raise: OrderRaise, to: number | string = raise.to): string => `Raise ${raise.poNumber} ${raise.from} → ${to}`

/** "In PO-2661" (covered) · "1 of 22 on a draft" · null: no draft holds any of it. */
export function draftHoldWords(r: OrderStepRow): string | null {
  const step = orderStepOf(r)
  if (step.kind === 'open') return `In ${step.draft.poNumber}`
  return r.orderGap && r.orderGap.held > 0 ? `${r.orderGap.held} of ${r.orderGap.need} on a draft` : null
}

/** No preferred supplier and bought (not made): nothing can be drafted until one is picked. */
export const noSupplier = (r: SuggestionRow): boolean => !r.isManufactured && !r.preferredSupplierId

export function supplierWords(r: SuggestionRow): string {
  if (r.isManufactured) return 'Our workshop'
  if (!r.preferredSupplierId) return 'No supplier'
  return r.supplierName?.trim() || 'Supplier without a name'
}

/** "32 d late" · "In 4 d" · "Today" · "—". */
export function orderByWords(r: Pick<SuggestionRow, 'orderByInDays'>): string {
  const d = r.orderByInDays
  if (d == null || !Number.isFinite(d)) return '—'
  if (d < 0) return `${Math.abs(Math.round(d))} d late`
  if (d === 0) return 'Today'
  return `In ${Math.round(d)} d`
}

/** "Order by 11 Nov" (Rome day). */
export function orderByDay(r: Pick<SuggestionRow, 'orderByDate'>): string | null {
  if (!r.orderByDate) return null
  const d = new Date(r.orderByDate)
  if (Number.isNaN(d.getTime())) return null
  return `Order by ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' }).format(d)}`
}

/** "Out of stock" · "3 days" · "∞" (no sales). */
export function coverWords(r: Pick<SuggestionRow, 'daysOfStockLeft' | 'effectiveStock' | 'currentStock'>): string {
  if (r.currentStock <= 0 && r.effectiveStock <= 0) return 'Out of stock'
  if (r.daysOfStockLeft == null) return 'No sales'
  return `${r.daysOfStockLeft} ${r.daysOfStockLeft === 1 ? 'day' : 'days'}`
}

/** "3.8/d · 112 in 30 d". */
export function speedWords(velocity: number, sold: number, days: number): string {
  return `${round1(velocity)}/d · ${sold} in ${days} d`
}

export const round1 = (n: number): string => (Math.round(n * 10) / 10).toLocaleString('en-GB')

/** The sub-line under the suggested qty: why this number, in short ("EOQ 48 · MOQ met", "MOQ 60 → pack 4"). */
export function qtyReason(r: SuggestionRow): string {
  if (r.isManufactured) {
    const short = Math.max(0, Math.ceil(r.reorderPoint - r.effectiveStock))
    return `Shortfall ${short} → ${r.reorderQuantity}`
  }
  const moq = r.moq ?? null
  const eoq = r.eoqUnits ?? null
  if (moq && eoq != null && eoq < moq && r.reorderQuantity >= moq) return `EOQ ${eoq} → MOQ ${moq}`
  if (moq && r.reorderQuantity === moq) return `MOQ ${moq}`
  if (r.casePack && r.casePack > 1 && r.reorderQuantity % r.casePack === 0 && eoq != null && r.reorderQuantity !== eoq) return `top-up → case ${r.casePack}`
  if (eoq != null && r.reorderQuantity === eoq) return `EOQ ${eoq}`
  return r.forecastSource === 'FORECAST' ? 'Forecast' : 'Period basis'
}

// ── Filters ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const coverUnder7 = (r: SuggestionRow) => r.daysOfStockLeft != null && r.daysOfStockLeft < 7
const orderByPassed = (r: SuggestionRow) => r.orderByStatus === 'OVERDUE' || (r.orderByInDays != null && r.orderByInDays < 0)

/**
 * The rows the page decides on: those that need an order (More › "also SKUs that need nothing" shows the rest). A
 * dismissed one is never among them: `filter=DISMISSED` lists those, and only those.
 */
export function baseRows(rows: readonly SuggestionRow[], s: Pick<SuggestionsState, 'more' | 'filter'> & { preset?: Preset | null }): SuggestionRow[] {
  if (s.filter === 'DISMISSED') return rows.filter(r => r.dismissed)
  // Too much stock never waits for an order: "Over cover" looks at every SKU.
  return s.more.includes('all') || s.preset === 'over-cover' ? rows.filter(r => !r.dismissed) : rows.filter(waitsForOrder)
}

/** Over cover: the supply status Over, and never a SKU that needs an order. While the status is not read: the same rule on the suggestion's own cover. */
export const holdsTooMuch = (r: Pick<SuggestionRow, 'needsReorder' | 'supply' | 'velocity' | 'currentStock' | 'daysOfStockLeft'>): boolean =>
  !r.needsReorder && (r.supply ? r.supply.level === 'OVER' : r.velocity > 0 && r.currentStock > 0 && (r.daysOfStockLeft ?? 0) > SUPPLY_OVER_DAYS)

/** The pieces above the days that count as enough (stock here, at Amazon and on the way). */
export const piecesTooMany = (r: Pick<SuggestionRow, 'effectiveStock' | 'velocity'>): number =>
  Math.max(0, Math.floor(r.effectiveStock - r.velocity * SUPPLY_OVER_DAYS))

/** "310 too many"; none over all, so it is the stock at Amazon that is too much for what Amazon sells. */
export const tooManyWords = (pieces: number): string => (pieces > 0 ? `${pieces.toLocaleString('en-GB')} too many` : 'too much at Amazon')

/** The hint of the tag "New": "First sold 14 Dec. The speed counts 30 days, so it can be too low." */
export function newWords(n: { firstSoldOn: string | null }): string {
  if (!n.firstSoldOn) return 'Not sold yet.'
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${n.firstSoldOn}T12:00:00Z`))
  return `First sold ${day}. The speed counts 30 days, so it can be too low.`
}

/** The number the page suggests: 0 for a SKU with too much stock (the read still carries its usual order size). */
export const suggestedQty = (r: SuggestionRow): number => (holdsTooMuch(r) ? 0 : r.reorderQuantity)

export function presetMatch(r: SuggestionRow, p: Preset): boolean {
  if (p === 'over-cover') return holdsTooMuch(r)
  if (p === 'new-skus') return !!r.isNew
  // The same status as the bar (X09). Order now also keeps the suggestion's own High: Low on the ladder, but due now.
  if (p === 'order-now') return levelOf(r) === 'OUT' || levelOf(r) === 'CRITICAL' || r.urgency === 'CRITICAL' || r.urgency === 'HIGH'
  if (p === 'out-of-stock') return levelOf(r) === 'OUT'
  return noSupplier(r)
}

/** Lower-case words a search matches: SKU, title, parent, supplier, ASIN. */
const haystack = (r: SuggestionRow) => [r.sku, r.name, r.parentName ?? '', r.parentSku ?? '', r.supplierName ?? '', r.amazonAsin ?? ''].join(' ').toLowerCase()

export interface EventLite { id: string; skus: Array<{ productId: string }> }

/** Every filter but the supply level (the supply bar counts what the other filters leave). */
export function filterRowsExceptLevel(rows: readonly SuggestionRow[], s: SuggestionsState, events: readonly EventLite[] = []): SuggestionRow[] {
  const q = s.q.trim().toLowerCase()
  const ev = s.event ? events.find(e => e.id === s.event) : null
  const evIds = ev ? new Set(ev.skus.map(x => x.productId)) : null
  return baseRows(rows, s).filter(r => {
    if (q && !haystack(r).includes(q)) return false
    if (s.filter === 'NEEDS_REORDER' && !r.needsReorder) return false
    if (s.filter === 'COVER_UNDER_7' && !coverUnder7(r)) return false
    if (s.filter === 'ORDER_BY_PASSED' && !orderByPassed(r)) return false
    if (s.preset && !presetMatch(r, s.preset)) return false
    if (s.supplier.length) {
      const key = r.preferredSupplierId ?? 'none'
      if (!s.supplier.includes(key)) return false
    }
    if (s.more.includes('buy') && !s.more.includes('make') && r.isManufactured) return false
    if (s.more.includes('make') && !s.more.includes('buy') && !r.isManufactured) return false
    if (s.more.includes('forecast') && !s.more.includes('trailing') && r.forecastSource !== 'FORECAST') return false
    if (s.more.includes('trailing') && !s.more.includes('forecast') && r.forecastSource !== 'TRAILING_VELOCITY') return false
    if (s.event && !(r.prepEventId === s.event || evIds?.has(r.productId))) return false
    return true
  })
}

/** Each level chip is exactly its level. */
export function filterRows(rows: readonly SuggestionRow[], s: SuggestionsState, events: readonly EventLite[] = []): SuggestionRow[] {
  const left = filterRowsExceptLevel(rows, s, events)
  return s.supply.length ? left.filter(r => s.supply.includes(levelOf(r))) : left
}

/** A press on a preset; pressed again it is off. No SKU is Over and Low, or Over and nearly out: Over cover drops the levels and the tile. */
export function withPreset(s: SuggestionsState, p: Preset | null): SuggestionsState {
  const preset = s.preset === p ? null : p
  return { ...s, preset, ...(preset === 'over-cover' ? { supply: [], filter: null } : {}), page: 1 }
}

/** A press on a part of the ladder; null = every level. What is Over waits for no order, so it is the preset's list. */
export function withLevel(s: SuggestionsState, level: SupplyLevel | null): SuggestionsState {
  if (!level) return { ...s, supply: [], filter: null, page: 1 }
  if (level === 'OVER' && !s.more.includes('all')) return { ...withPreset(s, 'over-cover'), filter: null }
  return { ...s, supply: SUPPLY_LEVELS.filter(l => (l === level ? !s.supply.includes(l) : s.supply.includes(l))), preset: s.preset === 'over-cover' ? null : s.preset, filter: null, page: 1 }
}

/** The levels ticked in the Supply status filter. All of them = no filter; Over stands alone, as its preset. */
export function withLevels(s: SuggestionsState, next: readonly string[]): SuggestionsState {
  const on = SUPPLY_LEVELS.filter(l => next.includes(l))
  const over = on.includes('OVER') && on.length < SUPPLY_LEVELS.length && !s.more.includes('all')
  if (over && s.preset !== 'over-cover') return withLevel(s, 'OVER')
  const supply = on.length === SUPPLY_LEVELS.length ? [] : over ? on.filter(l => l !== 'OVER') : on
  return { ...s, supply, preset: s.preset === 'over-cover' ? null : s.preset, filter: null, page: 1 }
}

/**
 * The number on each preset = the SKUs its press lists. null = not known: a SKU that needs nothing has its supply status
 * read only when it is listed (`over`), and which SKUs are new is a read of its own (`isNew`).
 */
export function presetCounts(
  rows: readonly SuggestionRow[], s: SuggestionsState, events: readonly EventLite[], known: { over: boolean; isNew: boolean },
): Record<Preset, number | null> {
  const n = (p: Preset) => filterRows(rows, withPreset({ ...s, preset: null }, p), events).length
  return {
    'order-now': n('order-now'), 'out-of-stock': n('out-of-stock'), 'no-supplier': n('no-supplier'),
    'over-cover': known.over ? n('over-cover') : null,
    'new-skus': known.isNew ? n('new-skus') : null,
  }
}

// ── Sort ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const SORT_FIELDS = ['urgency', 'orderBy', 'cover', 'value', 'qty', 'stock', 'velocity', 'sku', 'name', 'supplier'] as const
export type SortField = (typeof SORT_FIELDS)[number]

const far = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? Number.POSITIVE_INFINITY : n)

function cmpField(field: string): ((a: SuggestionRow, b: SuggestionRow) => number) | null {
  switch (field) {
    // `urgency` stays the key (saved views, links); it sorts by the ONE ladder (X09).
    case 'urgency': return (a, b) => supplySeverity(levelOf(a)) - supplySeverity(levelOf(b))
    case 'orderBy': return (a, b) => far(a.orderByInDays) - far(b.orderByInDays)
    case 'cover': return (a, b) => far(a.daysOfStockLeft) - far(b.daysOfStockLeft)
    case 'value': return (a, b) => (rowValueCents(a) ?? -1) - (rowValueCents(b) ?? -1)
    case 'qty': return (a, b) => a.reorderQuantity - b.reorderQuantity
    case 'stock': return (a, b) => a.effectiveStock - b.effectiveStock
    case 'velocity': return (a, b) => a.velocity - b.velocity
    case 'sku': return (a, b) => a.sku.localeCompare(b.sku)
    case 'name': return (a, b) => a.name.localeCompare(b.name)
    case 'supplier': return (a, b) => supplierWords(a).localeCompare(supplierWords(b))
    default: return null
  }
}

/** The sort in force: the address's, else Supply status then Order by (X09 "Sort: Supply status, Order by"); Over cover: the most days first. */
export function sortsOf(s: Pick<SuggestionsState, 'sorts'> & { preset?: Preset | null }): string[] {
  const valid = s.sorts.filter(x => cmpField(x.split('.')[0]) !== null)
  return valid.length ? valid : s.preset === 'over-cover' ? ['cover.desc'] : [...DEFAULT_SORTS]
}

/** Multi-sort, in order; the SKU breaks a tie so the order never jumps between reads. */
export function sortRows(rows: readonly SuggestionRow[], sorts: readonly string[]): SuggestionRow[] {
  const cmps = sorts.map(spec => {
    const [field, dir] = spec.split('.')
    const c = cmpField(field)
    return c ? (a: SuggestionRow, b: SuggestionRow) => c(a, b) * (dir === 'desc' ? -1 : 1) : null
  }).filter((c): c is (a: SuggestionRow, b: SuggestionRow) => number => c !== null)
  return [...rows].sort((a, b) => {
    for (const c of cmps) { const r = c(a, b); if (r !== 0) return r }
    return a.sku.localeCompare(b.sku)
  })
}

/** The Sort chip's choices: each one a multi-sort (kept in `?sorts=`). */
export const SORT_CHOICES: ReadonlyArray<{ value: string; label: string; short: string }> = [
  { value: 'urgency.asc,orderBy.asc', label: 'Supply status, then order by', short: 'Supply status' },
  { value: 'orderBy.asc,urgency.asc', label: 'Order by, soonest first', short: 'Order by ↑' },
  { value: 'value.desc,urgency.asc', label: 'Value to order, highest first', short: 'Value ↓' },
  { value: 'cover.asc,urgency.asc', label: 'Cover, lowest first', short: 'Cover ↑' },
  { value: 'cover.desc', label: 'Cover, highest first', short: 'Cover ↓' },
  { value: 'qty.desc', label: 'Suggested quantity, highest first', short: 'Qty ↓' },
  { value: 'supplier.asc,urgency.asc', label: 'Supplier A–Z, then supply status', short: 'Supplier A–Z' },
  { value: 'sku.asc', label: 'SKU A–Z', short: 'SKU ↑' },
]

// ── Families and the page ────────────────────────────────────────────────────────────────────────────────────────────

/** A parent with its variations on this list: SUM of speed, stock, sales, order qty and value (never the average). */
export interface Family {
  id: string
  parentId: string
  name: string
  sku: string | null
  thumbnailUrl: string | null
  /** All its variations in the read (the "of 4"). */
  variations: number
  /** Its variations on the list (the ticks and Draft PO · n act on them). */
  childIds: string[]
  /** Its variations that need an order. */
  needing: number
  /** Its variations on the list that are dismissed (the Dismissed list only). */
  dismissed: number
  /** Its variations on the list with too much stock, and their pieces above what is enough. */
  tooMuch: number
  tooMany: number
  /** The worst level of its variations on the list, and the variation that sets it. */
  level: SupplyLevel
  worst: SuggestionRow | null
  /** The earliest order-by of its variations, days (negative = late). */
  worstOrderBy: number | null
  velocity: number
  sold: number
  stock: number
  orderQty: number
  valueCents: number
  /** Variations without a known cost (their value is not in the sum). */
  noCost: number
  supplierName: string | null
  mixedSuppliers: boolean
}

export function familyOf(parentId: string, members: readonly SuggestionRow[], allInRead: readonly SuggestionRow[]): Family {
  const first = members[0]
  const needing = members.filter(waitsForOrder)
  const worst = worstOf(members)
  const orderBys = members.map(m => m.orderByInDays).filter((d): d is number => d != null && Number.isFinite(d))
  const suppliers = new Set(members.map(m => supplierWords(m)))
  let valueCents = needing.some(costHidden) ? NaN : 0
  let noCost = 0
  for (const m of needing) {
    const v = rowValueCents(m)
    if (v == null) noCost++
    else valueCents += v
  }
  return {
    id: `family:${parentId}`,
    parentId,
    name: first?.parentName?.trim() || first?.parentSku || 'Product family',
    sku: first?.parentSku ?? null,
    thumbnailUrl: first?.parentThumbnailUrl ?? first?.thumbnailUrl ?? null,
    variations: allInRead.filter(r => r.parentId === parentId).length || members.length,
    childIds: members.map(m => m.productId),
    needing: needing.length,
    dismissed: members.filter(m => m.dismissed).length,
    tooMuch: members.filter(holdsTooMuch).length,
    tooMany: members.filter(holdsTooMuch).reduce((n, m) => n + piecesTooMany(m), 0),
    level: worst ? levelOf(worst) : 'OK',
    worst,
    worstOrderBy: orderBys.length ? Math.min(...orderBys) : null,
    velocity: members.reduce((s, m) => s + m.velocity, 0),
    sold: members.reduce((s, m) => s + m.unitsSold30d, 0),
    stock: members.reduce((s, m) => s + m.effectiveStock, 0),
    orderQty: needing.reduce((s, m) => s + m.reorderQuantity, 0),
    valueCents,
    noCost,
    supplierName: suppliers.size === 1 ? [...suppliers][0] : null,
    mixedSuppliers: suppliers.size > 1,
  }
}

export type DisplayRow =
  | { kind: 'family'; id: string; family: Family; sizes: SkuDisplayRow[] }
  | SkuDisplayRow
export interface SkuDisplayRow { kind: 'sku'; id: string; row: SuggestionRow; familyId: string | null }

/**
 * The sorted rows with each family kept together: a family stands where its first variation (by the sort) stands, and
 * its variations keep the sort's order inside it. A parent with one variation on the list draws as a plain row.
 */
export function groupSorted(sorted: readonly SuggestionRow[]): SuggestionRow[][] {
  const groups: SuggestionRow[][] = []
  const at = new Map<string, number>()
  for (const r of sorted) {
    if (!r.parentId) { groups.push([r]); continue }
    const i = at.get(r.parentId)
    if (i === undefined) { at.set(r.parentId, groups.length); groups.push([r]) } else groups[i].push(r)
  }
  return groups
}

export interface PageView {
  /** The top rows, in order; a family carries its sizes on this page (`useChildRows` puts them under it). */
  rows: DisplayRow[]
  /** SKUs on this page (the footer's "1–25 of 47" counts SKUs). */
  skuIds: string[]
  total: number
  offset: number
  families: number
  plain: number
}

/**
 * One page: the SKUs `offset … offset + size` of the grouped order, each family's header drawn over its variations on
 * the page (a family cut by the page edge draws its header on both pages).
 */
export function buildPage(
  filtered: readonly SuggestionRow[], sorts: readonly string[], page: number, size: number,
  allInRead: readonly SuggestionRow[],
): PageView {
  const groups = groupSorted(sortRows(filtered, sorts))
  const flat = groups.flat()
  const total = flat.length
  const pages = Math.max(1, Math.ceil(total / size))
  const p = Math.min(Math.max(1, page), pages)
  const offset = (p - 1) * size
  const onPage = new Set(flat.slice(offset, offset + size).map(r => r.productId))
  const rows: DisplayRow[] = []
  let families = 0
  let plain = 0
  for (const g of groups) {
    const here = g.filter(r => onPage.has(r.productId))
    if (!here.length) continue
    if (g.length > 1 && g[0].parentId) {
      const fam = familyOf(g[0].parentId, g, allInRead)
      rows.push({ kind: 'family', id: fam.id, family: fam, sizes: here.map(r => ({ kind: 'sku', id: r.productId, row: r, familyId: fam.id })) })
      families++
    } else {
      for (const r of here) rows.push({ kind: 'sku', id: r.productId, row: r, familyId: null })
      plain += here.length
    }
  }
  return { rows, skuIds: [...onPage], total, offset, families, plain }
}

/**
 * The row a key acts on: the row drawn at the focused index (the live page walked a hidden flat list, so `p` could
 * draft a row you could not see). A family row gives its family; nothing focused → null.
 */
export function focusTarget(display: readonly DisplayRow[], index: number | null): DisplayRow | null {
  if (index == null || index < 0 || index >= display.length) return null
  return display[index]
}

/** What a row's tick box stands for: a family for every size of it on the list (also on the next page), a SKU for itself. */
export const tickNode = (d: DisplayRow): TickNode => ({ id: d.id, leaves: d.kind === 'family' ? d.family.childIds : [d.id] })

// ── The numbers above the grid ───────────────────────────────────────────────────────────────────────────────────────

export interface KpisAnswer {
  recommendationsAwaitingReview?: { count: number; totalCents: number }
  stockoutRisk7d?: { count: number }
  /** Pieces here now (own and Amazon) at landed cost in euro; `withoutCost`: products here with no cost in euro, not in the sum. */
  workingCapital?: { totalCents?: number; withoutCost?: number }
  forecastAccuracy?: { avgPercentError: number | null; withinBandRate: number | null; sampleCount: number }
}

export interface StockoutSummary { totalLostUnits: number; totalLostRevenueCents: number; eventsInWindow: number; openCount: number }

export interface Tile { id: string; label: string; value: string; hint: string }

/** The six tiles (R01). A number no read gives is "—", never a made-up 0. */
export function tiles(o: {
  rows: readonly SuggestionRow[] | null; kpis: KpisAnswer | null; stockouts: StockoutSummary | null
}): Tile[] {
  const rows = o.rows
  const passed = rows ? rows.filter(orderByPassed).length : null
  const under7 = rows ? rows.filter(coverUnder7).length : null
  // Only what needs an order has a value to order: a SKU that is listed for another reason has none.
  const toOrder = rows?.filter(r => r.needsReorder) ?? null
  let value: number | null = null
  let noCost = 0
  const hidden = !!toOrder?.some(costHidden)
  if (toOrder && !hidden) {
    value = 0
    for (const r of toOrder) { const v = rowValueCents(r); if (v == null) noCost++; else value += v }
  }
  const acc = o.kpis?.forecastAccuracy
  const err = acc && acc.sampleCount > 0 && acc.avgPercentError != null ? `${Math.round(acc.avgPercentError)} %` : '—'
  const band = acc && acc.sampleCount > 0 && acc.withinBandRate != null ? `${Math.round(acc.withinBandRate * 100)} % inside the band` : 'Not measured yet'
  const n = (x: number | null) => (x == null ? '—' : x.toLocaleString('en-GB'))
  return [
    { id: 'orderByPassed', label: 'Order-by passed', value: n(passed), hint: 'Filters: order-by date passed' },
    { id: 'stockout7', label: 'Stockout in 7 d', value: n(under7), hint: 'Filters: under 7 days of cover' },
    {
      id: 'value', label: 'Value to order', value: hidden ? HIDDEN_WORD : value == null ? '—' : euros(value),
      hint: toOrder ? `${toOrder.length} ${toOrder.length === 1 ? 'SKU' : 'SKUs'}${noCost ? ` · ${noCost} without a cost` : ''}` : '—',
    },
    { id: 'capital', label: 'Working capital', value: o.kpis?.workingCapital ? euros(o.kpis.workingCapital.totalCents) : '—', hint: `Here now, own and Amazon${o.kpis?.workingCapital?.withoutCost ? ` · ${o.kpis.workingCapital.withoutCost} without a cost in €` : ''}` },
    { id: 'error', label: 'Forecast error · 30 d', value: o.kpis ? err : '—', hint: o.kpis ? band : '—' },
    {
      id: 'lost', label: 'Lost sales · 30 d', value: o.stockouts ? euros(o.stockouts.totalLostRevenueCents) : '—',
      hint: o.stockouts ? `${o.stockouts.totalLostUnits.toLocaleString('en-GB')} units · ${o.stockouts.eventsInWindow} stockouts` : '—',
    },
  ]
}

// ── Events banner ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface UpcomingEvent {
  id: string
  name: string
  startDate: string
  prepDeadline: string
  daysUntilStart: number
  daysUntilDeadline: number
  skuCount: number
  needPoCount: number
  skus: Array<{ productId: string; sku: string; name: string }>
}

const dayWords = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(d)
}

/**
 * The one-line event banner (R01): the next PO deadline with SKUs still to order, then a prep window already passed.
 * Null when nothing needs saying.
 */
export function eventBanner(events: readonly UpcomingEvent[]): { text: string; short: string; show: UpcomingEvent } | null {
  const ahead = events.filter(e => e.daysUntilDeadline >= 0 && e.needPoCount > 0).sort((a, b) => a.daysUntilDeadline - b.daysUntilDeadline)
  const passed = events.filter(e => e.daysUntilDeadline < 0 && e.daysUntilStart >= 0 && e.needPoCount > 0)
  const next = ahead[0] ?? passed[0]
  if (!next) return null
  const parts: string[] = []
  if (ahead[0]) {
    const e = ahead[0]
    const when = e.daysUntilDeadline === 0 ? 'today' : `in ${e.daysUntilDeadline} ${e.daysUntilDeadline === 1 ? 'day' : 'days'}`
    parts.push(`Last day to PO: ${dayWords(e.prepDeadline)} for the ${e.name} (${when}, ${e.needPoCount} SKUs)`)
  }
  if (passed[0]) parts.push(`${passed[0].name} prep window passed on ${dayWords(passed[0].prepDeadline)} (${passed[0].needPoCount} SKUs)`)
  const short = ahead[0] ? `Last day to PO ${dayWords(ahead[0].prepDeadline)} · ${ahead[0].needPoCount} SKUs` : parts[0]
  return { text: parts.join(' · '), short, show: next }
}

// ── Why? ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface WhyLine { words: string; value: string; strong?: boolean }

/** The short equation behind the suggested qty (R01 "Why 168"); the full waterfall is the window's (R04). */
export function whyLines(r: SuggestionRow): WhyLine[] {
  const lt = r.leadTimeDays
  const demand = r.forecastedDemandLeadTime ?? r.velocity * lt
  const safety = r.safetyStockUnits ?? Math.max(0, r.reorderPoint - Math.round(demand))
  const onOrder = r.onOrder ?? 0
  const transit = Math.max(0, r.effectiveStock - r.currentStock - onOrder)
  const shortfall = Math.max(0, Math.ceil(r.reorderPoint - r.effectiveStock))
  const lines: WhyLine[] = [
    { words: `Demand over lead time · ${round1(r.velocity)} a day × ${lt} d`, value: String(Math.round(demand)) },
    { words: `+ Safety stock${r.servicePercentEffective ? ` · ${Math.round(r.servicePercentEffective)} % service` : ''}`, value: String(Math.round(safety)) },
    { words: '= Reorder point', value: String(r.reorderPoint), strong: true },
    { words: `− On hand · own ${r.fbmStock} + FBA ${r.fbaStock}`, value: String(r.currentStock) },
    { words: '− On order · open POs', value: String(onOrder) },
    { words: '− In transit · inbound, transfers', value: String(transit) },
    { words: '= Shortfall', value: String(shortfall), strong: true },
  ]
  if (r.eoqUnits != null) lines.push({ words: r.eoqUnits < shortfall ? `EOQ ${r.eoqUnits} is smaller → topped up` : `EOQ ${r.eoqUnits}`, value: String(Math.max(shortfall, r.eoqUnits)) })
  if (r.moq) lines.push({ words: `MOQ ${r.moq} ${r.reorderQuantity >= r.moq ? 'met' : 'not met'}${r.casePack && r.casePack > 1 ? ` · case pack ${r.casePack}` : ''}`, value: `+ ${Math.max(0, r.reorderQuantity - Math.max(shortfall, r.eoqUnits ?? 0))}` })
  lines.push({ words: 'Suggested', value: String(r.reorderQuantity), strong: true })
  return lines
}

/** The event note under the equation: the lift is in the forecast once, never added again. */
export function whyEventNote(r: SuggestionRow): string | null {
  const e = r.prepEvent
  if (!e) return null
  return `${e.name} lift ×${round1(e.expectedLift)} is inside the forecast once; it is not added again.`
}

export interface WhyNotHere { found: boolean; sku: string; lines: WhyLine[]; verdict: string }

/** "Why isn't my SKU here?" (R02): the answer comes from the same read as the grid. */
export function whyNotHere(all: readonly SuggestionRow[], sku: string, sharedProducts = 0): WhyNotHere {
  const want = sku.trim().toLowerCase()
  const r = all.find(x => x.sku.toLowerCase() === want)
  if (!r) {
    return {
      found: false, sku: sku.trim(), lines: [],
      verdict: sharedProducts > 0
        ? `Not in the read: it may be inactive, a parent, or one of the ${sharedProducts} SKUs another business restocks (shared stock).`
        : 'Not in the read: it may be inactive or a parent product.',
    }
  }
  const above = r.effectiveStock - r.reorderPoint
  return {
    found: true, sku: r.sku,
    lines: [
      { words: 'Active for replenishment', value: r.ruleActive === false ? 'No' : 'Yes' },
      { words: 'Stock + on order + in transit', value: String(r.effectiveStock) },
      { words: 'Reorder point', value: String(r.reorderPoint) },
      { words: 'Needs an order', value: r.needsReorder ? 'Yes' : `No · ${Math.max(0, above)} above`, strong: true },
    ],
    verdict: r.dismissed ? `${dismissedUntil(r.dismissed)}: somebody decided not to order it now. The Dismissed list brings it back.`
      : r.needsReorder ? 'It needs an order: a filter or the search hides it.' : 'It does not need an order now.',
  }
}

// ── Channel · market ─────────────────────────────────────────────────────────────────────────────────────────────────

export const CHANNELS: ReadonlyArray<{ value: string; label: string; markets: boolean }> = [
  { value: 'AMAZON', label: 'Amazon', markets: true },
  { value: 'EBAY', label: 'eBay', markets: true },
  { value: 'SHOPIFY', label: 'Shopify', markets: false },
  { value: 'ETSY', label: 'Etsy', markets: false },
  { value: 'WOOCOMMERCE', label: 'WooCommerce', markets: false },
]

/** One grouped list (live had channel and market twice): "Amazon", "Amazon · IT", … The value is `CHANNEL:MARKET`. */
export function channelMarketOptions(markets: readonly string[]): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [{ value: '', label: 'All channels and markets' }]
  for (const c of CHANNELS) {
    out.push({ value: `${c.value}:`, label: c.label })
    if (c.markets) for (const m of markets) out.push({ value: `${c.value}:${m}`, label: `${c.label} · ${m}` })
  }
  return out
}

export const channelMarketValue = (s: Pick<SuggestionsState, 'channel' | 'marketplace'>): string =>
  s.channel || s.marketplace ? `${s.channel}:${s.marketplace}` : ''

export function fromChannelMarket(value: string): { channel: string; marketplace: string } {
  const [c = '', m = ''] = value.split(':')
  return { channel: c.toUpperCase(), marketplace: m.toUpperCase() }
}

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The 18 columns of the live export (incl. safety stock, EOQ, constraints, lead time), supplier by NAME. */
export const CSV_COLUMNS: ReadonlyArray<{ header: string; value: (r: SuggestionRow) => string | number }> = [
  { header: 'SKU', value: r => r.sku },
  { header: 'Name', value: r => r.name },
  { header: 'Supply status', value: r => LEVEL_WORDS[levelOf(r)] },
  { header: 'On hand', value: r => r.currentStock },
  { header: 'Inbound (lead time)', value: r => r.inboundWithinLeadTime },
  { header: 'Effective stock', value: r => r.effectiveStock },
  { header: 'Speed (units a day)', value: r => r.velocity },
  { header: 'Days of cover', value: r => r.daysOfStockLeft ?? '' },
  { header: 'Order by', value: r => r.orderByDate?.slice(0, 10) ?? '' },
  { header: 'Reorder point', value: r => r.reorderPoint },
  { header: 'Suggested qty', value: r => suggestedQty(r) },
  { header: 'Value (EUR)', value: r => { const v = rowValueCents(r, suggestedQty(r)); return v == null ? '' : Math.round(v / 100) } },
  { header: 'Safety stock', value: r => r.safetyStockUnits ?? '' },
  { header: 'EOQ', value: r => r.eoqUnits ?? '' },
  { header: 'Constraints', value: r => (r.constraintsApplied ?? []).join('|') },
  { header: 'Lead time (days)', value: r => r.leadTimeDays },
  { header: 'Supplier', value: r => supplierWords(r) },
  { header: 'Recommendation ID', value: r => r.recommendationId ?? '' },
]

export function suggestionsCsv(rows: readonly SuggestionRow[]): string {
  const cell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return [CSV_COLUMNS.map(c => cell(c.header)).join(','), ...rows.map(r => CSV_COLUMNS.map(c => cell(c.value(r))).join(','))].join('\n')
}
