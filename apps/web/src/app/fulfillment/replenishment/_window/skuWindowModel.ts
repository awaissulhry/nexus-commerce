/**
 * ISR v2 RE-3 — the rules of the Replenishment window (`?sku=<sku>&tab=`, boards R04 · R05 · R06 · R16Window). Pure:
 * no React, no Next, no fetch — the tests import it in Node; the tabs only draw what it returns.
 *
 *   windowRowFrom(row)              a page row or a list-read row → the window's own row (only the fields it uses)
 *   legacyDrawerSku(body)           old `?drawer=<productId>`: the forecast-detail answer → its SKU (the host rewrites)
 *   supplyLevelOf(row)              the header tag's level from the suggestion, until the supply status is read (L8, X10)
 *   heroOf(row, rec, opts)          R04 hero: "Order 168 today · 32 days late" + why, tone by severity
 *   whySteps(input)                 R04 "Why 168": the Waterfall steps; the parts always sum to the suggestion
 *   askOf / windowStep              the footer after the drafts: raise the draft, set a supplier, or open the covering draft
 *   stepQuantity / casesWords       the footer quantity: steps by the case pack, "= 14 cases"
 *   euros / unitEuros / foreign     € first, whole euros for totals ("€5,796"), a foreign price after it ("(¥238.00)")
 *   draftOutcome(answer)            what a Draft PO / Work order answer means: made · already on a draft · 409 · failed · unknown
 *   accuracyTiles / forecastDays    R05 Forecast: the 4 accuracy tiles (bias from the read's own series), the day bars
 *   coverRows                       R05 Channels: cover per channel × market
 *   historyRows                     R06 History: each stored suggestion and what happened to it
 *
 * Never a control that changes an Amazon FBA quantity: the Amazon numbers here are read only (RULINGS O8).
 */
import { isAtRisk, levelOfUrgency, type SupplyLevel, type SupplyOrderGap, type SupplyStatus } from '@nexus/shared/supply-status'
import { orderAsk, raiseWords, type OrderRaise } from '../_suggestions/suggestionsModel'
import { moneyWords, NO_MONEY } from '../../_lib/money'
import { dayWords, clockWords, type WhenOptions } from '../../_lib/whenWords'

/* ─── the row ─────────────────────────────────────────────────────────────────────────────────────────────────── */

export type Urgency = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'

export interface WindowShipment { type: string; status?: string; expectedAt: string | null; remainingUnits: number; countsAsSupply?: boolean }
export interface WindowPo { purchaseOrderId: string; poNumber: string; status: string; expectedAt: string | null; remainingUnits: number; countsAsSupply?: boolean }
export interface WindowCover { channel: string; marketplace: string; velocityPerDay: number; available: number; locationCode: string | null; source: string; daysOfCover: number | null }
export interface WindowLocation { locationId: string; locationCode: string; locationName: string; locationType: string; servesMarketplaces: string[]; quantity: number; reserved: number; available: number }
export interface WindowPrepEvent { name: string; startDate: string; prepDeadline: string; daysUntilDeadline: number; expectedLift: number }

/** What the window reads of a suggestion row (`GET /fulfillment/replenishment` → `suggestions[]`). A page row with more fields fits. */
export interface WindowRow {
  productId: string
  sku: string
  name: string
  thumbnailUrl?: string | null
  urgency: Urgency
  needsReorder: boolean
  dismissed?: { at: string; until: string } | null
  isManufactured: boolean
  reorderPoint: number
  reorderQuantity: number
  velocity: number
  leadTimeDays: number
  totalAvailable?: number
  currentStock?: number
  fbaStock?: number
  onOrder?: number
  inboundWithinLeadTime?: number
  fbaInbound?: number
  effectiveStock?: number
  daysOfStockLeft?: number | null
  orderByDate?: string | null
  orderByInDays?: number | null
  fulfillmentMethod?: 'FBA' | 'FBM' | 'BOTH' | null
  preferredSupplierId?: string | null
  supplierName?: string | null
  moq?: number | null
  safetyStockUnits?: number
  eoqUnits?: number
  constraintsApplied?: string[]
  servicePercentEffective?: number
  recommendationId?: string | null
  /** What the drafts leave to order (the server's one rule). */
  orderGap?: SupplyOrderGap | null
  landedCostPerUnitCents?: number | null
  unitCostCents?: number | null
  unitCostCurrency?: string
  fxRateUsed?: number | null
  prepEvent?: WindowPrepEvent | null
  channelCover?: WindowCover[]
  byLocation?: WindowLocation[]
  openShipments?: WindowShipment[]
  openPurchaseOrders?: WindowPo[]
  amazonRecommendedQty?: number | null
}

const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback
}
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
const URGENCIES: readonly Urgency[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']

/** Any row-shaped object (a page row, a list-read row) → the window's row; null without a product id and a SKU. */
export function windowRowFrom(raw: unknown): WindowRow | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.productId !== 'string' || typeof r.sku !== 'string') return null
  const urgency = URGENCIES.includes(r.urgency as Urgency) ? (r.urgency as Urgency) : 'LOW'
  return {
    ...(r as unknown as WindowRow),
    name: typeof r.name === 'string' ? r.name : r.sku,
    urgency,
    needsReorder: r.needsReorder === true,
    isManufactured: r.isManufactured === true,
    reorderPoint: num(r.reorderPoint),
    reorderQuantity: num(r.reorderQuantity),
    velocity: num(r.velocity),
    leadTimeDays: num(r.leadTimeDays),
  }
}

/** The list read's row for `sku` (SKUs compare without case). */
export function findRowBySku(rows: readonly unknown[] | null | undefined, sku: string): WindowRow | null {
  const want = sku.trim().toLowerCase()
  for (const raw of rows ?? []) {
    const row = windowRowFrom(raw)
    if (row && row.sku.toLowerCase() === want) return row
  }
  return null
}

/** Old `?drawer=<productId>`: the forecast-detail answer's SKU, or null (the host then drops the old key). */
export function legacyDrawerSku(body: unknown): string | null {
  const sku = (body as { product?: { sku?: unknown } } | null)?.product?.sku
  return typeof sku === 'string' && sku.trim() ? sku.trim() : null
}

/* ─── money and numbers ───────────────────────────────────────────────────────────────────────────────────────── */

/** A total in whole euros: 579600 cents → "€5,796"; none → "—". */
export function euros(cents: number | null | undefined): string {
  return cents == null || !Number.isFinite(cents) ? NO_MONEY : moneyWords(cents / 100, 'EUR', { decimals: 'whole' })
}

/** A unit price: 3450 → "€34.50". */
export function unitEuros(cents: number | null | undefined): string {
  return cents == null || !Number.isFinite(cents) ? NO_MONEY : moneyWords(cents / 100, 'EUR')
}

/** The supplier's own price after the euros, small: "(¥238.00)"; EUR or none → ''. */
export function foreignWords(cents: number | null | undefined, currency: string | null | undefined): string {
  const code = (currency ?? 'EUR').trim().toUpperCase()
  if (code === 'EUR' || cents == null || !Number.isFinite(cents)) return ''
  return `(${moneyWords(cents / 100, code)})`
}

/** "3.8 a day" (one decimal, none on a whole number). */
export function perDay(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `${Number.isInteger(n) ? n : n.toFixed(1)} a day`
}

/** "18 Jan" (day and month; the year only for a day more than ~6 months away, "8 Jan 2025"). */
export function shortDay(at: string | number | Date | null | undefined, opts: WhenOptions = {}): string {
  const words = dayWords(at, opts)
  if (words === '—') return words
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(String(at))
  const now = opts.now == null ? Date.now() : opts.now instanceof Date ? opts.now.getTime() : opts.now
  const near = Math.abs(ms - now) < 200 * 86_400_000
  return words.replace(/^[A-Z][a-z]{2} /, '').replace(near ? / \d{4}$/ : /$^/, '')
}

const DAY = 86_400_000

/* ─── header ──────────────────────────────────────────────────────────────────────────────────────────────────── */

export type WordTone = 'danger' | 'warning' | 'info' | 'success' | 'neutral'

/**
 * The header tag while the SKU's supply status (lane F's read) is not here: the suggestion on the ONE ladder (RULINGS L8).
 * 0 sellable → Out; the engine's Critical stays Critical; old High / Medium → Low; old Low → OK.
 */
export function supplyLevelOf(row: Pick<WindowRow, 'urgency' | 'totalAvailable' | 'needsReorder'>): SupplyLevel {
  if (row.totalAvailable != null && row.totalAvailable <= 0 && row.needsReorder) return 'OUT'
  return levelOfUrgency(row.urgency)
}

const CHANNEL_WORD: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', SHARED_POOL: 'Shared stock' }
export const channelWord = (channel: string): string => CHANNEL_WORD[channel.toUpperCase()] ?? channel

/** "Amazon IT · DE · eBay IT": the markets the SKU sells on, the channel said once. */
export function marketsWords(cover: readonly Pick<WindowCover, 'channel' | 'marketplace'>[] | null | undefined): string {
  const by = new Map<string, string[]>()
  for (const c of cover ?? []) {
    if (c.channel === 'SHARED_POOL') continue
    const list = by.get(c.channel) ?? []
    if (!list.includes(c.marketplace)) list.push(c.marketplace)
    by.set(c.channel, list)
  }
  return [...by.entries()].map(([ch, mk]) => `${channelWord(ch)} ${mk.join(' · ')}`).join(' · ')
}

/** "Suggestions · 2 of 47": the DetailModal counter with the list's name first (DESIGN-BRIEF Addendum 1). */
export function listPosition(listName: string | null | undefined): (place: number, total: number) => string {
  return (place, total) => (listName ? `${listName} · ${place} of ${total}` : `${place} of ${total}`)
}

/** `[` / `]` (board R04 note): the tab before / after, stopping at the ends; null for another key or inside a text field. */
export function bracketTab<T extends string>(tabs: readonly T[], current: T, key: string, inField: boolean): T | null {
  if (inField || (key !== '[' && key !== ']')) return null
  const i = tabs.indexOf(current)
  const next = tabs[Math.min(tabs.length - 1, Math.max(0, i + (key === ']' ? 1 : -1)))]
  return next === current ? null : next
}

/**
 * The runway's two warning bands (R04: under 7 d, 7–14 d). A 7-day band on a long runway is too narrow for its words,
 * and the two labels ran into each other: below ~72 px a band the second label is dropped (the colour stays; the
 * first label names the danger). Also dropped when the PO lands so early (`landsOn`) that its own words, drawn to the left
 * of its line (~100 px), would cover it.
 */
export function runwayBands(horizonDays: number, plotPx: number, landsOn = Infinity): Array<{ until: number; tone: 'bad' | 'warn'; label: string }> {
  const bandPx = horizonDays > 0 ? (7 / horizonDays) * plotPx : plotPx
  const clear = (landsOn / 7) * bandPx - 100 >= bandPx + 50 || landsOn <= 7
  return [
    { until: 7, tone: 'bad', label: 'Under 7 d' },
    { until: 14, tone: 'warn', label: bandPx >= 72 && clear ? '7–14 d' : '' },
  ]
}

/**
 * The runway's axis words: "Day N", but the quarter tick (the DS's minor one, day round(horizon ÷ 4)) says nothing when it
 * sits closer than ~40 px to the PO-lands tick ("Day 36Day 45" on a 144-day runway).
 */
export function runwayDayWords(horizonDays: number, targetDay: number, plotPx: number): (n: number) => string {
  const minor = Math.round(horizonDays / 4)
  const close = horizonDays > 0 && minor !== targetDay && (Math.abs(minor - targetDay) / horizonDays) * plotPx < 40
  return (n) => (close && n === minor ? '' : `Day ${n}`)
}

/**
 * The crumb words when the window's SKU is not in the page's list (its filter hides it, or a pasted link): the DS
 * counter draws "Suggestions · 2 of 41" only for a row in the list, so the window says where it is instead.
 */
export function outsideListWords(listName: string | null, hasList: boolean, inList: boolean): string | null {
  if (!hasList || inList) return null
  return `${listName ? `${listName} · ` : ''}not in this list now`
}

/* ─── hero ────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface Hero { tone: WordTone; title: string; desc: string }

/** The colour of the header tag's level, so the two never disagree. */
const LEVEL_TONE: Record<SupplyLevel, WordTone> = { OUT: 'danger', CRITICAL: 'danger', LOW: 'warning', OK: 'neutral', OVER: 'neutral' }

/** R04 hero: the decision in one line and why. `storedAt`: the stored suggestion's time ("Stored suggestion of 04:30"). */
export function heroOf(row: WindowRow, opts: { now: number; storedAt?: string | null; qty?: number; supply?: Pick<SupplyStatus, 'level' | 'next'> | null } & WhenOptions): Hero {
  const qty = opts.qty ?? suggestedOf(row)
  if (row.dismissed) {
    return { tone: 'neutral', title: `Dismissed until ${shortDay(row.dismissed.until, opts)}`, desc: 'Somebody decided not to order it now. It comes back on that day, or sooner if it turns more urgent.' }
  }
  const stored = opts.storedAt ? ` Stored suggestion of ${clockWords(opts.storedAt, opts)}.` : ''
  if (!row.needsReorder || qty <= 0) {
    // X10: never a green "covered" over a supply status at risk: what is coming covers the need, it is not here yet.
    if (opts.supply && isAtRisk(opts.supply.level)) {
      return { tone: 'warning', title: 'No new order needed', desc: `With what is on the way, stock covers the lead time and the safety stock. Next: ${opts.supply.next.words}.${stored}` }
    }
    return { tone: 'success', title: 'No order needed now', desc: `Stock covers the lead time and the safety stock.${stored}` }
  }
  const verb = row.isManufactured ? 'Make' : 'Order'
  const late = row.orderByInDays != null && row.orderByInDays < 0 ? ` · ${-row.orderByInDays} days late` : ''
  const by = row.orderByInDays != null && row.orderByInDays > 0 && row.orderByDate ? ` by ${shortDay(row.orderByDate, opts)}` : ' today'
  const title = `${verb} ${qty}${by}${late}`
  const parts: string[] = []
  const left = row.daysOfStockLeft
  if (left != null) {
    parts.push(left <= 0 ? 'Out of stock now.' : `Out of stock in ${left} days (${shortDay(opts.now, opts)} + ${left}).`)
  }
  if (row.leadTimeDays > 0) {
    const lands = opts.now + row.leadTimeDays * DAY
    parts.push(`A ${row.isManufactured ? 'work order' : 'PO'} ${row.isManufactured ? 'started' : 'drafted'} today lands about ${shortDay(lands, opts)} (${row.leadTimeDays} d).`)
  }
  return { tone: LEVEL_TONE[opts.supply?.level ?? supplyLevelOf(row)], title, desc: `${parts.join(' ')}${stored}`.trim() }
}

/** R04 event line: "Winter sale DE from 8 Jan (×1.15) · last day to PO 16 Dec for this supplier." */
export function eventLine(ev: WindowPrepEvent | null | undefined, opts: WhenOptions = {}): string | null {
  if (!ev) return null
  const lift = Number.isFinite(ev.expectedLift) && ev.expectedLift > 0 ? ` (×${ev.expectedLift.toFixed(2)})` : ''
  const deadline = ev.daysUntilDeadline < 0
    ? `prep window passed on ${shortDay(ev.prepDeadline, opts)}`
    : `last day to PO ${shortDay(ev.prepDeadline, opts)} for this supplier`
  return `${ev.name} from ${shortDay(ev.startDate, opts)}${lift} · ${deadline}.`
}

/* ─── why this quantity (R04 Waterfall) ───────────────────────────────────────────────────────────────────────── */

export interface WhyInput {
  velocity: number
  leadTimeDays: number
  servicePct?: number | null
  reorderPoint: number
  safety: number
  onHandOwn: number
  onHandFba: number
  onOrder: number
  inTransit: number
  eoq?: number | null
  moq?: number | null
  casePack?: number | null
  suggested: number
}

export interface WhyStep { id: string; kind: 'start' | 'step' | 'total'; label: string; amount: number; tone?: 'good' | 'info' }

/** The row's parts of "why": what the server used (reorder point = lead-time demand + safety; stock = on hand + on the way). */
export function whyInputOf(row: WindowRow, opts: { suggested?: number; casePack?: number | null; moq?: number | null } = {}): WhyInput {
  const onHand = num(row.totalAvailable, num(row.currentStock))
  const fba = Math.min(onHand, Math.max(0, num(row.fbaStock)))
  const onOrder = Math.max(0, num(row.onOrder))
  const inTransit = Math.max(0, num(row.inboundWithinLeadTime) - onOrder)
  return {
    velocity: row.velocity,
    leadTimeDays: row.leadTimeDays,
    servicePct: row.servicePercentEffective ?? null,
    reorderPoint: row.reorderPoint,
    safety: Math.max(0, num(row.safetyStockUnits)),
    onHandOwn: onHand - fba,
    onHandFba: fba,
    onOrder,
    inTransit,
    eoq: row.eoqUnits ?? null,
    moq: opts.moq ?? row.moq ?? null,
    casePack: opts.casePack ?? null,
    suggested: opts.suggested ?? suggestedOf(row),
  }
}

const sign = (n: number) => (n === 0 ? 0 : n) // no "−0"

/**
 * The Waterfall steps, in the board's order. The start and steps always sum to the last total (the suggestion): the
 * rounding step is whatever lies between the shortfall and the suggestion (MOQ, case pack, EOQ, a rule's quantity).
 */
export function whySteps(i: WhyInput): WhyStep[] {
  const demand = i.reorderPoint - i.safety
  const onHand = i.onHandOwn + i.onHandFba
  const shortfall = i.reorderPoint - onHand - i.onOrder - i.inTransit
  const service = i.servicePct != null && Number.isFinite(i.servicePct) ? ` · ${Math.round(i.servicePct)} % service` : ''
  const head: WhyStep[] = [
    { id: 'demand', kind: 'start', label: `Demand over lead time · ${perDay(i.velocity)} × ${i.leadTimeDays} d`, amount: sign(demand), tone: 'info' },
    { id: 'safety', kind: 'step', label: `+ Safety stock${service}`, amount: sign(i.safety) },
    { id: 'rop', kind: 'total', label: '= Reorder point', amount: sign(i.reorderPoint) },
    { id: 'onhand', kind: 'step', label: `− On hand · own ${i.onHandOwn} + Amazon FBA ${i.onHandFba}`, amount: sign(-onHand) },
    { id: 'onorder', kind: 'step', label: '− On order · open POs', amount: sign(-i.onOrder) },
    { id: 'transit', kind: 'step', label: '− In transit · inbound, transfers, Amazon receiving', amount: sign(-i.inTransit) },
    { id: 'shortfall', kind: 'total', label: '= Shortfall', amount: sign(shortfall) },
  ]
  return [...head, ...whyBridge(shortfall, i), { id: 'suggested', kind: 'total', label: 'Suggested', amount: sign(i.suggested), tone: 'good' }]
}

/**
 * From the shortfall to the suggestion, each step named by its cause — never a made-up line to reach a number:
 * - covered (shortfall ≤ 0, nothing to order): "Covered · N above the reorder point, nothing to order" up to 0;
 * - EOQ top-up, MOQ raise, case-pack round-up, each only when it is what the server's number shows (it does not pass it);
 * - what is left over: "Server rule: ±N".
 */
export function whyBridge(shortfall: number, i: Pick<WhyInput, 'eoq' | 'moq' | 'casePack' | 'suggested'>): WhyStep[] {
  const out: WhyStep[] = []
  let q = shortfall
  if (q <= 0) {
    if (q < 0 && i.suggested >= 0) {
      out.push({ id: 'covered', kind: 'step', label: `Covered · ${-q} above the reorder point, nothing to order`, amount: sign(-q) })
      q = 0
    }
  } else {
    const raise = (id: string, label: string, to: number) => {
      if (to > q && to <= i.suggested) { out.push({ id, kind: 'step', label, amount: to - q }); q = to }
    }
    if (i.eoq != null && i.eoq > 0) raise('eoq', `+ EOQ top-up to ${i.eoq}`, i.eoq)
    if (i.moq != null && i.moq > 1) raise('moq', `+ MOQ raise to ${i.moq}`, i.moq)
    if (i.casePack != null && i.casePack > 1) raise('case', `+ Case pack round-up to ${Math.ceil(q / i.casePack) * i.casePack} (${i.casePack} a case)`, Math.ceil(q / i.casePack) * i.casePack)
  }
  const gap = i.suggested - q
  if (gap !== 0) out.push({ id: 'server', kind: 'step', label: `Server rule: ${gap > 0 ? '+' : '−'}${Math.abs(gap)}`, amount: gap })
  return out
}

/**
 * The quantity the window suggests: the server's, unless the stored suggestion says nothing to order (needsReorder
 * false, or the parts leave no shortfall) — then 0, and Draft PO waits for a typed quantity.
 */
export function suggestedOf(row: WindowRow): number {
  if (row.needsReorder === false) return 0
  const i = whyInputOf(row, { suggested: 0 })
  const shortfall = i.reorderPoint - i.onHandOwn - i.onHandFba - i.onOrder - i.inTransit
  return shortfall <= 0 ? 0 : Math.max(0, row.reorderQuantity)
}

/** What the footer starts at: the suggestion less what the drafts hold (a raise: the draft line's new number). */
export const askOf = (row: WindowRow): number => (suggestedOf(row) === 0 ? 0 : orderAsk(row))

export type WindowStep =
  /** The drafts cover the need: open the draft (typing a quantity orders more anyway). */
  | { kind: 'open'; poId: string; poNumber: string }
  /** Nobody to buy from: a draft without a supplier reaches nobody. */
  | { kind: 'supplier' }
  | { kind: 'raise'; raise: OrderRaise; label: string; heldReason: string | null }
  /** Draft PO, or a work order for a made SKU. */
  | { kind: 'order' }

/** The footer's one primary, for the supplier picked and the quantity typed. */
export function windowStep(row: WindowRow, at: { supplierId: string | null; edited: boolean; qty: number | null }): WindowStep {
  const gap = row.orderGap ?? null
  if (gap?.covered && gap.need > 0 && gap.draft && !at.edited) return { kind: 'open', poId: gap.draft.poId, poNumber: gap.draft.poNumber }
  if (row.isManufactured) return { kind: 'order' }
  if (!at.supplierId) return { kind: 'supplier' }
  const raise = gap?.raise
  if (!raise || at.supplierId !== row.preferredSupplierId) return { kind: 'order' }
  return {
    kind: 'raise', raise, label: raiseWords(raise, at.qty ?? '—'),
    heldReason: at.qty != null && at.qty <= raise.from ? `${raise.poNumber} already has ${raise.from}, and a raise never lowers a draft: open it to order less` : null,
  }
}

/** The running total after the last step (start + steps); equals the last total's amount. */
export function whyRunningTotal(steps: readonly WhyStep[]): number {
  let running = 0
  for (const s of steps) {
    if (s.kind === 'start') running = s.amount
    else if (s.kind === 'step') running += s.amount
  }
  return running
}

/* ─── footer quantity ─────────────────────────────────────────────────────────────────────────────────────────── */

/** One case less / more (a case pack of 0 or none = one unit); never below one step. */
export function stepQuantity(qty: number, casePack: number | null | undefined, dir: 1 | -1): number {
  const step = casePack && casePack > 1 ? casePack : 1
  const q = Math.max(0, Math.floor(Number.isFinite(qty) ? qty : 0))
  if (dir > 0) return (Math.floor(q / step) + 1) * step
  const down = q % step === 0 ? q - step : Math.floor(q / step) * step
  return Math.max(step, down)
}

/** "14 cases"; "14 cases + 3" off the case; no case pack → "168 units". */
export function casesWords(qty: number, casePack: number | null | undefined): string {
  if (!casePack || casePack <= 1) return `${qty} ${qty === 1 ? 'unit' : 'units'}`
  const cases = Math.floor(qty / casePack)
  const rest = qty - cases * casePack
  return `${cases} ${cases === 1 ? 'case' : 'cases'}${rest ? ` + ${rest}` : ''}`
}

/** A typed quantity: a whole number above 0, else null (Draft PO is then held). */
export function parseQuantity(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return n > 0 && n <= 1_000_000 ? n : null
}

/** Why the primary is held, or null. */
export function draftHeldReason(qty: number | null, opts: { busy?: boolean; reading?: boolean; done?: boolean; nothingToOrder?: boolean }): string | null {
  if (opts.reading) return 'Reading the suggestion…'
  if (opts.busy) return 'Working…'
  if (opts.done) return 'Already on a draft: open it'
  if (qty == null && opts.nothingToOrder) return 'Nothing to order now: type a quantity to order anyway'
  if (qty == null) return 'Type a whole number of units above 0'
  return null
}

/* ─── Draft PO / Work order answer ────────────────────────────────────────────────────────────────────────────── */

export type DraftOutcome =
  | { kind: 'made'; title: string; desc: string; poId: string | null; poNumber: string | null; workOrder: boolean }
  | { kind: 'already'; title: string; desc: string; poId: string | null; poNumber: string | null }
  | { kind: 'conflict'; title: string; desc: string }
  | { kind: 'failed'; title: string; desc: string; supplierTab: boolean }
  | { kind: 'unknown'; title: string; desc: string }

export interface DraftAnswer { status: number | null; body: unknown }

const errorOf = (body: unknown): { error: string | null; code: string | null } => {
  const b = (body ?? {}) as { error?: unknown; code?: unknown }
  return { error: typeof b.error === 'string' && b.error.trim() ? b.error.trim() : null, code: typeof b.code === 'string' ? b.code : null }
}

/**
 * What the answer to Draft PO / Work order means (RP-1: one transaction, Idempotency-Key, ALREADY_ON_DRAFT,
 * QUANTITY_REQUIRED). `qty` and `total` are what was sent, for the words.
 */
export function draftOutcome(answer: DraftAnswer, opts: { qty: number; totalCents?: number | null; workOrder?: boolean; productId?: string }): DraftOutcome {
  const { status, body } = answer
  if (status == null) {
    return { kind: 'unknown', title: 'Not sure it was made', desc: 'Nexus did not answer. Press again: the same press cannot make a second draft.' }
  }
  if (status === 409) {
    const { error, code } = errorOf(body)
    // DRAFT_CHANGED (the draft to raise was sent, deleted or lost the line) already says that nothing was ordered.
    const desc = code === 'DRAFT_CHANGED' && error ? error : `${error ?? 'The numbers changed since you opened this window.'} Nothing new was made.`
    return { kind: 'conflict', title: 'Someone changed this first', desc }
  }
  if (status < 200 || status >= 300) {
    const { error, code } = errorOf(body)
    const what = opts.workOrder ? 'Work order not made' : 'Draft PO not made'
    const supplierTab = /SUPPLIER|PRICE/i.test(`${code ?? ''} ${error ?? ''}`)
    const desc = error
      ? `${error} (${status}${code ? ` ${code}` : ''}). Nothing was saved.`
      : `Nexus answered ${status}${code ? ` (${code})` : ''}. Nothing was saved.`
    return { kind: 'failed', title: what, desc, supplierTab }
  }
  const b = (body ?? {}) as { id?: unknown; poNumber?: unknown; kind?: unknown; alreadyOnDraft?: unknown; addedToExisting?: unknown; raised?: { from: number; to: number } | null; items?: unknown }
  const id = typeof b.id === 'string' ? b.id : null
  const poNumber = typeof b.poNumber === 'string' ? b.poNumber : null
  if (b.kind === 'WORK_ORDER' || opts.workOrder) {
    return { kind: 'made', title: `Work order made · ${opts.qty} units`, desc: 'The suggestion now says "Work order" and leaves the list to decide.', poId: id, poNumber: null, workOrder: true }
  }
  if (b.alreadyOnDraft === true) {
    const items = Array.isArray(b.items) ? (b.items as Array<{ productId?: string; quantityOrdered?: number }>) : []
    const line = opts.productId ? items.find((it) => it.productId === opts.productId) : undefined
    const units = line?.quantityOrdered != null ? `: ${line.quantityOrdered} units on it` : ''
    return { kind: 'already', title: 'Already on a draft', desc: `Already in draft ${poNumber ?? 'PO'}${units}. Nothing new was made.`, poId: id, poNumber }
  }
  const money = opts.totalCents != null ? ` · ${euros(opts.totalCents)}` : ''
  const next = `The suggestion now says "In ${poNumber ?? 'a draft PO'}" and stays until the PO is sent or deleted. Prev/Next moves on to the next one.`
  if (b.raised) return { kind: 'made', title: `${poNumber ?? 'The draft'} raised · ${b.raised.from} → ${b.raised.to} units${money}`, desc: next, poId: id, poNumber, workOrder: false }
  const added = b.addedToExisting === true ? `Added to the open draft ${poNumber ?? ''} of this supplier. `.replace('  ', ' ') : ''
  return {
    kind: 'made',
    title: `Draft ${poNumber ?? 'PO'} made · ${opts.qty} units${money}`,
    desc: `${added}${next}`,
    poId: id,
    poNumber,
    workOrder: false,
  }
}

/* ─── Forecast tab (R05) ──────────────────────────────────────────────────────────────────────────────────────── */

export interface SeriesPoint { day: string; actual: number | null; forecast: number | null; lower80?: number | null; upper80: number | null }
export interface ForecastDay { id: string; value: number; label: string; parts: Record<string, number> }

/** The day bars: the last `sold` days with sales numbers, then the first `ahead` forecast days (60 drawn to fit). */
/**
 * The Forecast tab's words when the read holds no stored forecast day (R05 never draws a silent empty chart): what is
 * missing and what the suggestion uses instead. Null when there is a forecast.
 */
export function noForecastWords(aheadDays: number, model: string | null | undefined, speed: number): { title: string; desc: string } | null {
  if (aheadDays > 0) return null
  return {
    title: 'No forecast stored for this SKU yet',
    desc: `The forecast job has not stored days ahead for this SKU${model ? '' : ' (no model in the read)'}, so only the sales are drawn. `
      + `The suggestion uses the speed of the last 30 days instead: ${perDay(speed)}.`,
  }
}

export function forecastDays(series: readonly SeriesPoint[] | null | undefined, opts: { sold?: number; ahead?: number } & WhenOptions = {}): {
  days: ForecastDay[]; soldDays: number; aheadDays: number; readAhead: number; first: string | null; today: string | null; last: string | null
} {
  const all = series ?? []
  const past = all.filter((p) => p.actual != null && p.forecast == null)
  const future = all.filter((p) => p.forecast != null && p.actual == null)
  const sold = past.slice(-(opts.sold ?? 60))
  const ahead = future.slice(0, opts.ahead ?? 90)
  const d = (iso: string) => shortDay(iso, opts)
  const days: ForecastDay[] = [
    ...sold.map((p) => ({ id: p.day, value: num(p.actual), label: `${d(p.day)}: ${num(p.actual)} sold`, parts: { sold: num(p.actual) } })),
    ...ahead.map((p) => {
      const f = num(p.forecast)
      const hi = Math.max(f, num(p.upper80, f))
      const band = Math.round((hi - f) * 10) / 10
      return { id: p.day, value: hi, label: `${d(p.day)}: forecast ${f.toFixed(1)}, up to ${hi.toFixed(1)}`, parts: { forecast: f, band } }
    }),
  ]
  return {
    days, soldDays: sold.length, aheadDays: ahead.length, readAhead: future.length,
    first: sold[0] ? d(sold[0].day) : ahead[0] ? d(ahead[0].day) : null,
    today: ahead[0] ? d(ahead[0].day) : null,
    last: ahead.length ? d(ahead[ahead.length - 1].day) : null,
  }
}

export interface AccuracyRead {
  sampleCount?: number
  mape?: number | null
  mae?: number | null
  bandCalibration?: number | null
  windowDays?: number
  series?: Array<{ forecastUnits: number; actualUnits: number }>
}

export interface Tile { id: string; label: string; value: string; hint: string }

/** Bias from the read's own days: (Σ forecast − Σ sold) ÷ Σ sold, %. None without sales. */
export function biasPct(series: AccuracyRead['series']): number | null {
  let f = 0
  let a = 0
  for (const p of series ?? []) { f += num(p.forecastUnits); a += num(p.actualUnits) }
  return a > 0 ? Math.round(((f - a) / a) * 100) : null
}

/** R05 "How good the forecast is · this SKU": Error (MAPE), Off by (MAE), Inside the band, Bias. */
export function accuracyTiles(acc: AccuracyRead | null | undefined): Tile[] {
  const days = acc?.windowDays ?? 30
  const mape = numOrNull(acc?.mape)
  const mae = numOrNull(acc?.mae)
  const band = numOrNull(acc?.bandCalibration)
  const bias = biasPct(acc?.series)
  const biasHint = bias == null ? 'no sales to compare' : bias > 3 ? 'forecast a bit high' : bias < -3 ? 'forecast a bit low' : 'on target'
  return [
    { id: 'mape', label: `Error · ${days} d`, value: mape == null ? '—' : `${Math.round(mape)} %`, hint: 'MAPE' },
    { id: 'mae', label: 'Off by', value: mae == null ? '—' : perDay(Math.round(mae * 10) / 10), hint: 'MAE' },
    { id: 'band', label: 'Inside the band', value: band == null ? '—' : `${Math.round(band)} %`, hint: 'aim 80 %' },
    { id: 'bias', label: 'Bias', value: bias == null ? '—' : `${bias > 0 ? '+' : bias < 0 ? '−' : ''}${Math.abs(bias)} %`, hint: biasHint },
  ]
}

export interface SignalRow { id: string; signal: string; lift: string; note: string }

/** "Signals inside the forecast": the combined holiday / weather / retail multipliers and their notes. */
export function signalRows(signals: unknown): SignalRow[] {
  const s = (signals ?? {}) as { holiday?: unknown; weather?: unknown; retail?: unknown; notes?: unknown }
  const lift = (v: unknown) => `×${num(v, 1).toFixed(2)}`
  const notes = Array.isArray(s.notes) ? (s.notes as Array<{ source?: string; description?: string; factor?: number }>) : []
  if (notes.length) {
    return notes.slice(0, 8).map((n, i) => ({ id: `n${i}`, signal: n.description ?? n.source ?? 'Signal', lift: lift(n.factor), note: n.source ?? '' }))
  }
  return [
    { id: 'holiday', signal: 'Holidays', lift: lift(s.holiday), note: 'retail calendar' },
    { id: 'retail', signal: 'Retail events', lift: lift(s.retail), note: 'promotion' },
    { id: 'weather', signal: 'Weather', lift: lift(s.weather), note: num(s.weather, 1) === 1 ? 'no signal' : 'weather' },
  ]
}

/* ─── Channels tab (R05) ──────────────────────────────────────────────────────────────────────────────────────── */

export interface CoverRow { id: string; title: string; sub: string; stock: number; speed: string; cover: string; coverDays: number | null; tone: 'bad' | 'warn' | 'ok'; note: string }

/** Cover per channel × market, worst first. `amazonSays`: the Amazon restock report's units per market (read only). */
export function coverRows(cover: readonly WindowCover[] | null | undefined, amazonSays: Readonly<Record<string, number | null>> = {}): CoverRow[] {
  const list = (cover ?? []).filter((c) => c.channel !== 'SHARED_POOL')
  const byLocation = new Map<string, string[]>()
  for (const c of list) {
    if (!c.locationCode || c.source === 'FBA') continue
    const names = byLocation.get(c.locationCode) ?? []
    names.push(channelWord(c.channel))
    byLocation.set(c.locationCode, names)
  }
  return list
    .map((c) => {
      const days = c.daysOfCover == null ? null : Math.max(0, Math.floor(c.daysOfCover))
      const fba = c.source === 'FBA'
      const shared = !fba && c.locationCode ? (byLocation.get(c.locationCode) ?? []).filter((n) => n !== channelWord(c.channel)) : []
      const says = c.channel === 'AMAZON' ? amazonSays[c.marketplace] : null
      const note = says != null ? `Amazon says ${says}` : shared.length ? `shares ${c.locationCode} with ${[...new Set(shared)].join(', ')}` : ''
      return {
        id: `${c.channel}:${c.marketplace}`,
        title: `${channelWord(c.channel)} ${c.marketplace}`,
        sub: fba ? 'FBA' : `Own${c.locationCode ? ` · ${c.locationCode}` : ''}`,
        stock: c.available,
        speed: perDay(c.velocityPerDay),
        cover: days == null ? 'no sales' : `${days} d cover`,
        coverDays: days,
        tone: days == null ? 'ok' : days < 7 ? 'bad' : days < 14 ? 'warn' : 'ok',
        note,
      } satisfies CoverRow
    })
    .sort((a, b) => (a.coverDays ?? Infinity) - (b.coverDays ?? Infinity))
}

/** "Amazon restock report": "recommends 60 (IT 40 · DE 20) · read 04:00"; none → null. */
export function restockWords(rows: readonly { marketplaceCode: string; recommendedReplenishmentQty: number | null; asOf: string | null }[], opts: WhenOptions = {}): string | null {
  const known = rows.filter((r) => r.recommendedReplenishmentQty != null)
  if (!known.length) return null
  const total = known.reduce((a, r) => a + num(r.recommendedReplenishmentQty), 0)
  const parts = known.map((r) => `${r.marketplaceCode} ${r.recommendedReplenishmentQty}`).join(' · ')
  const latest = known.map((r) => r.asOf).filter(Boolean).sort().pop()
  return `recommends ${total} (${parts})${latest ? ` · read ${clockWords(latest, opts)}` : ''}`
}

/* ─── Supplier tab (R06) ──────────────────────────────────────────────────────────────────────────────────────── */

export interface SupplierCandidate {
  supplierId: string
  supplierName: string
  unitCostCentsEur: number | null
  leadTimeDays: number
  leadTimeStdDevDays?: number | null
  moq: number
  casePack: number | null
  currencyCode: string
  isCurrentlyPreferred: boolean
  rank?: number
  notes?: string[]
}

/** "35 d ± 4" (σ when known). */
export function leadWords(c: Pick<SupplierCandidate, 'leadTimeDays' | 'leadTimeStdDevDays'>): string {
  const sd = numOrNull(c.leadTimeStdDevDays)
  return `${c.leadTimeDays} d${sd != null && sd > 0 ? ` ± ${Math.round(sd)}` : ''}`
}

/** The footer's supplier choice: the one picked, else the preferred one, else the first. */
export function chosenSupplier(list: readonly SupplierCandidate[] | null | undefined, picked: string | null): SupplierCandidate | null {
  const all = list ?? []
  return all.find((c) => c.supplierId === picked) ?? all.find((c) => c.isCurrentlyPreferred) ?? all[0] ?? null
}

/** The unit price the footer multiplies: the landed cost of the preferred supplier (the suggestion's), else the candidate's. */
export function unitCentsFor(c: SupplierCandidate | null, row: Pick<WindowRow, 'landedCostPerUnitCents' | 'preferredSupplierId'>): number | null {
  if (c && c.supplierId === row.preferredSupplierId && row.landedCostPerUnitCents != null) return row.landedCostPerUnitCents
  return c?.unitCostCentsEur ?? row.landedCostPerUnitCents ?? null
}

/** Why a price has no € (the "—" beside it): a foreign supplier price with no rate to €, or no price at all. */
export function noEuroWhy(currency: string | null | undefined): string {
  const ccy = (currency ?? '').trim().toUpperCase()
  return ccy && ccy !== 'EUR'
    ? `No € cost: the supplier price is in ${ccy} and no rate is set`
    : 'No € cost: the supplier has no price for this SKU'
}

/** A share typed in % → the fraction the API takes (0 < f ≤ 1), else null. */
export function shareFraction(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 10) / 1000 : null
}

/* ─── History tab (R06) ───────────────────────────────────────────────────────────────────────────────────────── */

export interface HistoryRead {
  id: string
  generatedAt: string
  urgency: string
  reorderQuantity: number
  status: string
  supersededAt?: string | null
  actedAt?: string | null
  resultingPoId?: string | null
  resultingWorkOrderId?: string | null
  overrideQuantity?: number | null
  dismissedAt?: string | null
  dismissedReason?: string | null
  /** The name of the person; null = not known. */
  dismissedBy?: string | null
}

/** Why a suggestion was dismissed, in the person's own words, then who and when: "Slow season · Anna, 14 Dec". */
export function dismissedWords(r: Pick<HistoryRead, 'dismissedAt' | 'dismissedReason' | 'dismissedBy'>, opts: WhenOptions = {}): string {
  const who = [r.dismissedBy?.trim(), r.dismissedAt ? shortDay(r.dismissedAt, opts) : null].filter(Boolean).join(', ')
  return [r.dismissedReason?.trim() || 'no reason was given', who].filter(Boolean).join(' · ')
}

export interface HistoryRow { id: string; run: string; urgency: { word: string; tone: WordTone }; qty: number; decision: { word: string; tone: WordTone }; detail: string; poId: string | null }

const URGENCY_WORD: Record<string, { word: string; tone: WordTone }> = {
  CRITICAL: { word: 'Critical', tone: 'danger' }, HIGH: { word: 'High', tone: 'warning' }, MEDIUM: { word: 'Medium', tone: 'info' }, LOW: { word: 'Low', tone: 'neutral' },
}

/** Each stored suggestion, newest first, and what happened to it (ACTIVE Open · SUPERSEDED Replaced · ACTED Ordered …). */
export function historyRows(rows: readonly HistoryRead[] | null | undefined, opts: WhenOptions = {}): HistoryRow[] {
  const list = [...(rows ?? [])].sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt))
  return list.map((r, i) => {
    const run = `${shortDay(r.generatedAt, opts)} ${clockWords(r.generatedAt, opts)}`
    const urgency = URGENCY_WORD[r.urgency] ?? { word: r.urgency, tone: 'neutral' as WordTone }
    const qty = r.overrideQuantity ?? r.reorderQuantity
    switch (r.status) {
      case 'ACTIVE':
        return { id: r.id, run, urgency, qty, decision: { word: 'Open', tone: 'info' }, detail: i === 0 ? "today's suggestion" : 'still open', poId: null }
      case 'SUPERSEDED':
        return { id: r.id, run, urgency, qty, decision: { word: 'Replaced', tone: 'neutral' }, detail: r.supersededAt ? `replaced ${shortDay(r.supersededAt, opts)}` : 'next run', poId: null }
      case 'DISMISSED':
        return { id: r.id, run, urgency, qty, decision: { word: 'Dismissed', tone: 'warning' }, detail: dismissedWords(r, opts), poId: null }
      case 'ACTED':
        return {
          id: r.id, run, urgency, qty, decision: { word: 'Ordered', tone: 'success' },
          detail: r.resultingWorkOrderId ? 'work order made' : r.resultingPoId ? `on a PO${r.actedAt ? ` · ${shortDay(r.actedAt, opts)}` : ''}` : 'acted on',
          poId: r.resultingPoId ?? null,
        }
      case 'EXPIRED':
        return { id: r.id, run, urgency, qty, decision: { word: 'Expired', tone: 'neutral' }, detail: 'nobody decided in time', poId: null }
      default:
        return { id: r.id, run, urgency, qty, decision: { word: r.status, tone: 'neutral' }, detail: '', poId: null }
    }
  })
}

/* ─── Overview: stock and on the way ──────────────────────────────────────────────────────────────────────────── */

export interface StockRow { id: string; where: string; available: number | null; reserved: number | null; countsFor: string; readOnly: boolean }

const isAmazon = (l: WindowLocation) => /AMAZON|FBA/i.test(l.locationType)

/** The places as the M card's lane words read them (X10): own warehouses by code, Amazon FBA kept apart. */
export function supplyPlaces(locations: readonly WindowLocation[]): { own: { code: string }[]; apart: { kind: 'fba'; code: string }[] } {
  return {
    own: locations.filter((l) => !isAmazon(l)).map((l) => ({ code: l.locationCode })),
    apart: locations.filter(isAmazon).map((l) => ({ kind: 'fba' as const, code: l.locationCode })),
  }
}

/** "Stock now": own warehouses first, then Amazon FBA (read only). */
export function stockRows(locations: readonly WindowLocation[] | null | undefined): StockRow[] {
  const rows = (locations ?? []).map((l) => {
    const amazon = isAmazon(l)
    const markets = l.servesMarketplaces?.length ? l.servesMarketplaces.join(' · ') : ''
    return {
      id: l.locationId,
      where: amazon ? l.locationName || `Amazon FBA ${markets}` : `${l.locationCode} · ${l.locationName || 'own warehouse'}`,
      available: l.available,
      reserved: amazon ? null : l.reserved,
      countsFor: amazon ? `Amazon ${markets || 'FBA'} (read only)` : markets ? markets : 'all channels',
      readOnly: amazon,
    }
  })
  return [...rows.filter((r) => !r.readOnly), ...rows.filter((r) => r.readOnly)]
}

export interface OnTheWayRow { id: 'pos' | 'inbound' | 'transfers' | 'amazon'; label: string; units: number; lands: string }

/** "On the way": open POs, inbound shipments, transfers, Amazon receiving, with the earliest landing day. */
export function onTheWayRows(row: Pick<WindowRow, 'openPurchaseOrders' | 'openShipments' | 'fbaInbound'>, opts: WhenOptions = {}): OnTheWayRow[] {
  const earliest = (dates: (string | null)[]) => {
    const ms = dates.map((d) => (d ? Date.parse(d) : NaN)).filter(Number.isFinite).sort((a, b) => a - b)[0]
    return ms == null ? '—' : shortDay(ms, opts)
  }
  const pos = (row.openPurchaseOrders ?? []).filter((p) => p.countsAsSupply !== false)
  const ships = row.openShipments ?? []
  const inbound = ships.filter((s) => s.type !== 'TRANSFER' && s.type !== 'FBA' && s.countsAsSupply !== false)
  const transfers = ships.filter((s) => s.type === 'TRANSFER')
  return [
    { id: 'pos', label: 'Open POs', units: pos.reduce((a, p) => a + p.remainingUnits, 0), lands: earliest(pos.map((p) => p.expectedAt)) },
    { id: 'inbound', label: 'Inbound shipments', units: inbound.reduce((a, s) => a + s.remainingUnits, 0), lands: earliest(inbound.map((s) => s.expectedAt)) },
    { id: 'transfers', label: 'Transfers', units: transfers.reduce((a, s) => a + s.remainingUnits, 0), lands: earliest(transfers.map((s) => s.expectedAt)) },
    { id: 'amazon', label: 'Amazon receiving', units: Math.max(0, num(row.fbaInbound)), lands: '—' },
  ]
}

/** Runway words under the chart: sales lost before the PO lands ("about 122 units of sales at risk"); none → null. */
export function atRiskWords(row: Pick<WindowRow, 'velocity' | 'leadTimeDays' | 'daysOfStockLeft'>): string | null {
  const left = row.daysOfStockLeft
  if (left == null || row.velocity <= 0 || left >= row.leadTimeDays) return null
  const from = Math.max(0, left)
  const units = Math.round((row.leadTimeDays - from) * row.velocity)
  return `Out of stock from day ${from} until the PO lands on day ${row.leadTimeDays}: about ${units} units of sales at risk.`
}
