/**
 * Outbound › Pick lists — the page's pure logic (plan U4; boards O11PickLists, O11PickListsPhone, O14EmptyCap). No React:
 * the tests import it in Node.
 *
 * The API (`GET /api/fulfillment/pick-list`) answers shipments grouped by warehouse, each with its lines, the bin that
 * holds the most of the line's product and the order's tags. The page turns that into ONE walk list: a row per
 * warehouse · bin · SKU, the quantities of every shipment that needs it added up, sorted by bin (no bin last), so the
 * picker walks the shelves once. A row's chevron shows the shipments behind it.
 *
 * A shipment is picked when every one of its rows is ticked: "Mark picked" sends the shipments whose rows are all
 * ticked and says how many still wait for a row (`shipmentsToMark`). "Mark all N picked" sends every shipment on the list.
 * The phone walks the same rows one bin at a time (`nextLine`, `scanTick`).
 */

import type { OrderPayment } from '@nexus/shared/orders'
import { needsPermission } from '../../_lib/heldWords'
import { channelWords } from '../_lib/outboundWords'
import { asSentence } from '../../_lib/sentence'

// ── The API answer ───────────────────────────────────────────────────────────────────────────────────────────────

/** The order's fulfilment word (apps/api row-display: `fulfilmentTag`). */
export type FulfilmentWord = 'FBA' | 'MCF' | 'FBM' | 'Shopify' | 'Own warehouse'

export interface PickItem {
  shipmentItemId: string
  productId: string | null
  sku: string
  productName: string | null
  variant?: string | null
  thumbnailUrl?: string | null
  quantity: number
  /** The stock level with the most free units in the shipment's warehouse, and its fullest bin. */
  location: { locationCode: string; binCode?: string | null; onHand: number; available: number } | null
}

export interface PickShipment {
  shipmentId: string
  status: string
  orderId: string | null
  orderRef: string
  orderChannel: string | null
  customerName: string | null
  marketplace?: string | null
  fulfilment?: FulfilmentWord | null
  isBusinessOrder?: boolean
  /** The channel says: not paid yet, or paid at the door. */
  payment?: OrderPayment
  isPrime?: boolean
  pickBatch?: { id: string; code: string } | null
  createdAt: string
  /** The order's ship-by (visual pass O11; absent from an older API). */
  shipByDate?: string | null
  /** When the parcel was marked picked (Pack's wait, O15a). */
  pickedAt?: string | null
  carrierCode: string
  itemCount: number
  totalUnits: number
  items: PickItem[]
}

export interface PickWarehouse {
  warehouseId: string | null
  code: string
  name: string
  shipmentCount: number
  shipments: PickShipment[]
}

export interface PickListAnswer {
  warehouses: PickWarehouse[]
  totals: { warehouses: number; shipments: number; items: number; units: number }
  /** Parcels left out because they wait (the buyer was asked, or somebody holds the order). */
  waiting?: number
}

/** The batch list read (`batchListPath`) — only its per-status counts are read here (the Batches tab's count). */
export interface PickBatchCountsAnswer {
  counts?: Partial<Record<'OPEN' | 'PICKING' | 'PICKED' | 'CANCELLED', number>>
}

// ── Tabs and the address ─────────────────────────────────────────────────────────────────────────────────────────

export const PICK_TABS = [
  { id: 'to-pick', label: 'To pick', key: '1', statuses: 'DRAFT,READY_TO_PICK', empty: 'Nothing to pick', emptyHint: 'New shipments show here once they are created in the ship queue.' },
  { id: 'picked', label: 'Picked', key: '2', statuses: 'PICKED', empty: 'Nothing picked waits for packing', emptyHint: 'Picked shipments show here until they are packed.' },
  { id: 'batches', label: 'Batches', key: '3', statuses: '', empty: '', emptyHint: '' },
] as const
export type PickTab = (typeof PICK_TABS)[number]['id']
/** The tabs that read the pick list (Batches reads pick batches). */
export type ListTab = Exclude<PickTab, 'batches'>

/** The API reads at most this many shipments (its own cap); more → the page says it shows the oldest ones. */
export const PICK_LIMIT = 500

/** The list reads itself again this often (and whenever the window gets the focus). */
export const PICK_POLL_MS = 60_000

/** All warehouses. */
export const ALL_WAREHOUSES = 'all'
/** Shipments with no warehouse yet. */
export const NO_WAREHOUSE = 'none'

export interface PickParams {
  tab: PickTab
  /** A warehouse id, `none` or `all`. */
  warehouse: string
  /** The search over SKU, product, bin and order number. */
  q: string
}

/**
 * The page's state from its address: `?status=picked|batches` (else To pick; the old `pickable`, `DRAFT` and
 * `READY_TO_PICK` filters are all To pick now), `?warehouse=<id|none>` and `?q=`.
 */
export function parsePickParams(search: string): PickParams {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const status = q.get('status')
  const warehouse = q.get('warehouse')?.trim()
  return {
    tab: status === 'picked' ? 'picked' : status === 'batches' ? 'batches' : 'to-pick',
    warehouse: warehouse || ALL_WAREHOUSES,
    q: q.get('q')?.trim() ?? '',
  }
}

/** Back to a query string ('' or `?…`); defaults are left out. Other keys of `keep` (the order popup's) stay. */
export function serializePickParams(state: PickParams, keep = ''): string {
  const q = new URLSearchParams(keep.startsWith('?') ? keep.slice(1) : keep)
  for (const key of ['status', 'warehouse', 'q']) q.delete(key)
  if (state.tab !== 'to-pick') q.set('status', state.tab)
  if (state.warehouse && state.warehouse !== ALL_WAREHOUSES) q.set('warehouse', state.warehouse)
  if (state.q.trim()) q.set('q', state.q.trim())
  const s = q.toString()
  return s ? `?${s}` : ''
}

/** The API query of a list tab: its statuses and the cap. */
export function pickApiQuery(tab: ListTab): string {
  return `status=${pickTabDef(tab).statuses}&limit=${PICK_LIMIT}`
}

/** The pick batches read for the Batches tab's count: one row, the counts are for every status. */
export const PICK_BATCH_COUNT_QUERY = 'limit=1'

export function pickTabDef(tab: PickTab) {
  return PICK_TABS.find((t) => t.id === tab) ?? PICK_TABS[0]
}

/** Why a read failed, in words (board O14g: "Nexus answered 503."). */
export function readErrorWords(status: number, body: { error?: unknown } | null): string {
  if (status === 403) return needsPermission('View inventory', 'see the pick list')
  return typeof body?.error === 'string' && body.error.trim() ? asSentence(body.error) : `Nexus answered ${status}.`
}

/** The answer hit the cap: older shipments are shown, newer ones wait. */
export function isTruncated(answer: PickListAnswer | null): boolean {
  return !!answer && answer.totals.shipments >= PICK_LIMIT
}

/** Open + Picking batches, or null while unknown. */
export function openBatchCount(answer: PickBatchCountsAnswer | null): number | null {
  if (!answer?.counts) return null
  return (answer.counts.OPEN ?? 0) + (answer.counts.PICKING ?? 0)
}

export interface PickTabView { id: PickTab; label: string; count: number | null; title?: string }

/** The tab strip: each tab's count when its read answered, none while it is unknown (never a guessed 0). */
export function pickTabs(reads: { toPick: PickListAnswer | null; picked: PickListAnswer | null; batches: PickBatchCountsAnswer | null }): PickTabView[] {
  return [
    // The read stops at 500: "500+" then (Tabs' count is a number, so the words go in the label until it takes text).
    isTruncated(reads.toPick)
      ? { id: 'to-pick', label: `To pick · ${PICK_LIMIT}+`, count: null, title: `${PICK_LIMIT} or more shipments: the list shows the oldest ${PICK_LIMIT}` }
      : { id: 'to-pick', label: 'To pick', count: reads.toPick ? reads.toPick.totals.shipments : null },
    { id: 'picked', label: 'Picked', count: reads.picked ? reads.picked.totals.shipments : null },
    { id: 'batches', label: 'Batches', count: openBatchCount(reads.batches), title: 'Open + Picking batches' },
  ]
}

// ── Warehouses ───────────────────────────────────────────────────────────────────────────────────────────────────

export function warehouseKey(w: Pick<PickWarehouse, 'warehouseId'>): string {
  return w.warehouseId ?? NO_WAREHOUSE
}

export function warehouseWord(w: Pick<PickWarehouse, 'warehouseId' | 'code'>): string {
  return w.warehouseId ? w.code : 'No warehouse'
}

export interface WarehouseChoice { value: string; label: string }

/** All, then each warehouse in the answer with its shipment count. One warehouse only → no choice to make (empty). */
export function warehouseChoices(answer: PickListAnswer | null): WarehouseChoice[] {
  const list = answer?.warehouses ?? []
  if (list.length < 2) return []
  return [
    { value: ALL_WAREHOUSES, label: `All (${answer?.totals.shipments ?? 0})` },
    ...list.map((w) => ({ value: warehouseKey(w), label: `${warehouseWord(w)} (${w.shipmentCount})` })),
  ]
}

/** The warehouses the page shows: all, or the one chosen (a warehouse no longer in the answer → none). */
export function visibleWarehouses(answer: PickListAnswer | null, warehouse: string): PickWarehouse[] {
  const list = answer?.warehouses ?? []
  return warehouse === ALL_WAREHOUSES ? list : list.filter((w) => warehouseKey(w) === warehouse)
}

/** Rows from more than one warehouse are on screen: the grid shows which warehouse each row is in. */
export function showsWarehouse(warehouses: readonly PickWarehouse[]): boolean {
  return warehouses.length > 1
}

// ── The walk list ────────────────────────────────────────────────────────────────────────────────────────────────

export interface PickLineShipment {
  shipmentId: string
  orderId: string | null
  orderRef: string
  channel: string | null
  market: string | null
  /** "Amazon IT · Giulia Ferri" */
  sub: string
  fulfilment: FulfilmentWord | null
  prime: boolean
  business: boolean
  payment?: OrderPayment
  /** The open pick batch the shipment is in. */
  batch: { id: string; code: string } | null
  /** The order's ship-by, or null. */
  shipBy: string | null
  quantity: number
}

export interface PickLine {
  /** warehouse · bin · SKU */
  key: string
  warehouse: string
  warehouseCode: string
  /** The storage bin, or null: no bin of this warehouse holds the product. */
  bin: string | null
  sku: string
  title: string | null
  variant: string | null
  thumbnailUrl: string | null
  /** Units to pick, every shipment added up. */
  quantity: number
  /** On the shelf (the stock level the API chose). */
  onHand: number | null
  /** The earliest ship-by of its shipments, or null. */
  shipBy: string | null
  shipments: PickLineShipment[]
}

export function lineKey(warehouse: string, bin: string | null, sku: string): string {
  return `${warehouse}|${bin ?? ''}|${sku}`
}

function binOf(item: PickItem): string | null {
  return item.location?.binCode ?? null
}

function itemKey(w: PickWarehouse, item: PickItem): string {
  return lineKey(warehouseKey(w), binOf(item), item.sku)
}

function lineShipment(s: PickShipment, quantity: number): PickLineShipment {
  return {
    shipmentId: s.shipmentId,
    orderId: s.orderId,
    orderRef: s.orderRef || s.shipmentId.slice(0, 8),
    channel: s.orderChannel,
    market: s.marketplace ?? null,
    sub: [s.orderChannel ? channelWords(s.orderChannel, s.marketplace) : '', s.customerName].filter(Boolean).join(' · '),
    fulfilment: s.fulfilment ?? null,
    prime: !!s.isPrime,
    business: !!s.isBusinessOrder,
    ...(s.payment ? { payment: s.payment } : {}),
    batch: s.pickBatch ?? null,
    shipBy: s.shipByDate ?? null,
    quantity,
  }
}

/** One row per warehouse · bin · SKU; sorted by warehouse, then bin (no bin last), then SKU. */
export function pickLines(warehouses: readonly PickWarehouse[]): PickLine[] {
  const byKey = new Map<string, PickLine>()
  for (const w of warehouses) {
    for (const s of w.shipments) {
      for (const item of s.items) {
        const key = itemKey(w, item)
        let line = byKey.get(key)
        if (!line) {
          line = {
            key,
            warehouse: warehouseKey(w),
            warehouseCode: warehouseWord(w),
            bin: binOf(item),
            sku: item.sku,
            title: item.productName,
            variant: item.variant ?? null,
            thumbnailUrl: item.thumbnailUrl ?? null,
            quantity: 0,
            onHand: item.location?.onHand ?? null,
            shipBy: null,
            shipments: [],
          }
          byKey.set(key, line)
        }
        line.quantity += item.quantity
        const on = line.shipments.find((x) => x.shipmentId === s.shipmentId)
        if (on) on.quantity += item.quantity
        else line.shipments.push(lineShipment(s, item.quantity))
        if (s.shipByDate && (!line.shipBy || Date.parse(s.shipByDate) < Date.parse(line.shipBy))) line.shipBy = s.shipByDate
      }
    }
  }
  return [...byKey.values()].sort((a, b) =>
    a.warehouseCode.localeCompare(b.warehouseCode)
    || (a.bin === null ? 1 : 0) - (b.bin === null ? 1 : 0)
    || (a.bin ?? '').localeCompare(b.bin ?? '', undefined, { numeric: true })
    || a.sku.localeCompare(b.sku))
}

/** The search: SKU, product, bin or order number, any part, any case. */
export function searchLines(lines: readonly PickLine[], q: string): PickLine[] {
  const needle = q.trim().toLowerCase()
  if (!needle) return [...lines]
  return lines.filter((l) => [l.sku, l.title ?? '', l.bin ?? '', ...l.shipments.map((s) => s.orderRef)].join(' ').toLowerCase().includes(needle))
}

/** "GALE Touring Jacket · Black · L" (title and variant, whichever are known). */
export function itemWords(line: Pick<PickLine, 'title' | 'variant'>): string {
  return [line.title, line.variant].filter(Boolean).join(' · ')
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** The stock word of a row (board): no bin, short (fewer on the shelf than to pick), or enough. */
export function stockWords(line: Pick<PickLine, 'bin' | 'onHand' | 'quantity' | 'warehouseCode'>): { label: string; tone: Tone; detail: string } {
  if (line.bin === null || line.onHand === null) return { label: 'No bin', tone: 'warning', detail: `No bin of ${line.warehouseCode} stocks this product.` }
  const detail = `${line.onHand} on the shelf at ${line.bin}, ${line.quantity} to pick.`
  if (line.onHand < line.quantity) return { label: `Short ${line.quantity - line.onHand}`, tone: 'danger', detail }
  return { label: 'Enough', tone: 'neutral', detail }
}

/** The shipments of a row as words, for the tooltip: "402-… ×1, #4471 ×2". */
export function lineShipmentsWords(line: Pick<PickLine, 'shipments'>): string {
  return line.shipments.map((s) => `${s.orderRef} ×${s.quantity}`).join(', ')
}

/** The shipments a row is for, as the phone says it: "402-…, #4471 ×2". */
export function lineForWords(line: Pick<PickLine, 'shipments'>): string {
  return line.shipments.map((s) => `${s.orderRef}${s.quantity > 1 ? ` ×${s.quantity}` : ''}`).join(', ')
}

// ── Counts and words ─────────────────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function shipmentWord(n: number): string {
  return plural(n, 'shipment', 'shipments')
}

export function shipmentCount(warehouses: readonly PickWarehouse[]): number {
  return warehouses.reduce((n, w) => n + w.shipments.length, 0)
}

/** The toolbar count: the rows shown, their units, and the list's shipments ("8 rows · 9 units · 12 shipments"). */
export function totalsWords(lines: readonly PickLine[], warehouses: readonly PickWarehouse[]): string {
  const units = lines.reduce((n, l) => n + l.quantity, 0)
  return `${plural(lines.length, 'row', 'rows')} · ${plural(units, 'unit', 'units')} · ${shipmentWord(shipmentCount(warehouses))}`
}

/** Parcels nobody should pick yet: said on the page, so the list is never short without a word. null = none. */
export const waitingWords = (answer: Pick<PickListAnswer, 'waiting'> | null | undefined): string | null =>
  (answer?.waiting ? `${plural(answer.waiting, 'parcel waits', 'parcels wait')} and ${answer.waiting === 1 ? 'is' : 'are'} not in this list` : null)

/** The toolbar count with rows ticked: "Ticked 2 of 8 rows · 1 shipment complete". */
export function tickedWords(ticked: number, rows: number, complete: number, elsewhere = 0): string {
  return `Ticked ${ticked} of ${plural(rows, 'row', 'rows')}${elsewhere > 0 ? `, ${elsewhere} of them on other pages` : ''} · ${shipmentWord(complete)} complete`
}

// ── Mark picked ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface MarkPlan {
  /** Every row ticked: these go. */
  complete: PickShipment[]
  /** Some rows ticked, not all: these wait. */
  partial: PickShipment[]
}

/** Which shipments the ticked rows finish. A shipment with no lines never counts as finished. */
export function shipmentsToMark(warehouses: readonly PickWarehouse[], ticked: ReadonlySet<string>): MarkPlan {
  const complete: PickShipment[] = []
  const partial: PickShipment[] = []
  for (const w of warehouses) {
    for (const s of w.shipments) {
      if (s.items.length === 0) continue
      const hits = s.items.filter((item) => ticked.has(itemKey(w, item))).length
      if (hits === s.items.length) complete.push(s)
      else if (hits > 0) partial.push(s)
    }
  }
  return { complete, partial }
}

// ── Ticks that stay true across a read ───────────────────────────────────────────────────────────────────────────────

/**
 * What a tick vouches for: the row's units and which shipments (and how many of each) they are for. A row keeps its key
 * (warehouse · bin · SKU) when a new shipment joins it, so a tick is kept by key AND stamp: when a read brings other
 * shipments or another quantity, the tick no longer says what was picked and is dropped.
 */
export function lineStamp(line: Pick<PickLine, 'quantity' | 'shipments'>): string {
  const parts = line.shipments.map((s) => `${s.shipmentId}×${s.quantity}`).sort()
  return `${line.quantity}|${parts.join(',')}`
}

/** The ticks that still hold on these rows: the row is there and its stamp is the one ticked. */
export function liveTicks(stamps: ReadonlyMap<string, string>, lines: readonly PickLine[]): Set<string> {
  const byKey = new Map(lines.map((l) => [l.key, l]))
  const out = new Set<string>()
  for (const [key, stamp] of stamps) {
    const line = byKey.get(key)
    if (line && lineStamp(line) === stamp) out.add(key)
  }
  return out
}

/** After Mark picked: the ticked rows that carry a refused shipment stay ticked (to retry); the rest clear. */
export function ticksToKeep(lines: readonly PickLine[], ticked: ReadonlySet<string>, refused: ReadonlySet<string>): Set<string> {
  return new Set(lines.filter((l) => ticked.has(l.key) && l.shipments.some((s) => refused.has(s.shipmentId))).map((l) => l.key))
}

/** Every shipment on the list ("Mark all N picked"). */
export function allShipments(warehouses: readonly PickWarehouse[]): PickShipment[] {
  return warehouses.flatMap((w) => w.shipments)
}

const PICK_PERMISSION = needsPermission('Adjust inventory', 'mark shipments picked')

/** The ticked rows' button: its held reason, or undefined when it can run. */
export function markHeldReason(plan: MarkPlan, opts: { canPick: boolean; busy: boolean }): string | undefined {
  if (!opts.canPick) return PICK_PERMISSION
  if (opts.busy) return 'Working…'
  if (plan.complete.length === 0) return plan.partial.length ? 'Tick every row of a shipment to mark it picked.' : 'Tick the rows you picked.'
  return undefined
}

/** "Mark all N picked": its held reason, or undefined when it can run. */
export function markAllHeldReason(count: number, opts: { canPick: boolean; busy: boolean }): string | undefined {
  if (!opts.canPick) return PICK_PERMISSION
  if (opts.busy) return 'Working…'
  if (count === 0) return 'Nothing to pick'
  return undefined
}

export function markWord(complete: number): string {
  return complete ? `Mark ${shipmentWord(complete)} picked` : 'Mark picked'
}

export function markAllWord(count: number): string {
  return `Mark all ${count} picked`
}

/** The tooltip of "Mark all N picked" (board). */
export const MARK_ALL_TITLE = 'Marks every shipment on this list picked (one call per shipment). No stock moves until Mark shipped.'

/** The toast after a Mark picked (`all` = Mark all) run. */
export interface MarkResult {
  tone: 'success' | 'warning' | 'danger'
  /** Toast words (nothing refused), or the banner's title. */
  words: string
  /**
   * Something was refused: a Banner (as the batch's partial result, O14e), one line per refused shipment with the API's
   * reason, and Open the ship queue; null: a toast says it all.
   */
  banner: { lines: string[] } | null
}

export function markResultWords(
  done: number,
  failed: readonly { orderRef: string; reason: string; shipmentId?: string }[],
  waiting: number,
  all = false,
): MarkResult {
  const tone = failed.length > 0 ? (done > 0 ? 'warning' : 'danger') : 'success'
  const still = waiting > 0 ? `${shipmentWord(waiting)} still ${waiting === 1 ? 'has' : 'have'} rows not ticked` : null
  if (failed.length > 0) {
    const title = [done > 0 ? `${shipmentWord(done)} marked picked` : null, `${shipmentWord(failed.length)} not marked picked`].filter(Boolean).join(' · ')
    const lines = failed.map((f) => `${f.orderRef} — ${f.reason}`)
    if (still) lines.push(`${still[0].toUpperCase()}${still.slice(1)}.`)
    return { tone, words: title, banner: { lines } }
  }
  const parts: string[] = []
  if (done > 0) parts.push(`${shipmentWord(done)} marked picked`)
  if (done > 0 && all) parts.push('they wait on Pack')
  if (still) parts.push(still)
  return { words: parts.join(' · ') || 'Nothing was marked.', tone, banner: null }
}

/** "Mark all n picked" while rows are not ticked: one press at the thumb marked every parcel, and nobody asked (06-24). */
export function markAllAsk(shipments: number, notTicked: number) {
  return {
    level: 'confirm' as const,
    title: `Mark all ${shipmentWord(shipments)} picked?`,
    consequences: [`${notTicked} ${notTicked === 1 ? 'row is' : 'rows are'} not ticked. Say yes only when every piece is in the basket: Pack then says that they are ready.`],
    confirmLabel: 'Yes, all are picked',
  }
}

// ── Keys (the ONE hint, left of the pager) ───────────────────────────────────────────────────────────────────────

/** The extra hints after the keys (board O11). */
export const PICK_GESTURE_HINTS = [
  { keyLabel: 'Tap a row', label: 'to tick it' },
  { keyLabel: 'Shift+click', label: 'ticks a range' },
] as const

// ── The phone (floor) ────────────────────────────────────────────────────────────────────────────────────────────

/** The first row not ticked yet: the next bin to walk to. */
export function nextLine(lines: readonly PickLine[], ticked: ReadonlySet<string>): PickLine | null {
  return lines.find((l) => !ticked.has(l.key)) ?? null
}

/** The floor header: "To pick · IT-MAIN" (several warehouses: "To pick · All warehouses"). */
export function phoneTitle(warehouses: readonly PickWarehouse[]): string {
  if (warehouses.length === 0) return 'To pick'
  return `To pick · ${warehouses.length === 1 ? warehouseWord(warehouses[0]) : 'All warehouses'}`
}

/** A floor row: its tone and status word (ticked → Picked; short → "Short n"; else To pick). */
export function phoneRowWords(line: PickLine, on: boolean): { tone: 'success' | 'danger' | 'warning' | 'neutral'; status: string } {
  if (on) return { tone: 'success', status: 'Picked' }
  const stock = stockWords(line)
  if (stock.tone === 'danger') return { tone: 'danger', status: stock.label }
  return { tone: 'neutral', status: 'To pick' }
}

export type ScanResult =
  | { kind: 'ticked'; key: string; words: string }
  | { kind: 'not-here'; words: string }

/**
 * A code scanned (or typed) on the phone: a SKU or a bin label of this list ticks its row (a bin with several rows:
 * the first one not ticked yet). Anything else is not on this list.
 */
export function scanTick(lines: readonly PickLine[], ticked: ReadonlySet<string>, code: string): ScanResult {
  const c = code.trim().toLowerCase()
  const hits = lines.filter((l) => l.sku.toLowerCase() === c || (l.bin !== null && l.bin.toLowerCase() === c))
  const line = hits.find((l) => !ticked.has(l.key)) ?? hits[0]
  if (!line) return { kind: 'not-here', words: `${code.trim()} is not on this list. Put it back.` }
  return { kind: 'ticked', key: line.key, words: `Ticked ${line.sku} · ${line.quantity} from ${line.bin ?? 'no bin'}` }
}
