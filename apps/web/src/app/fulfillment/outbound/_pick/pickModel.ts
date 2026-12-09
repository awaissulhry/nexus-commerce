/**
 * Outbound › Pick lists — the page's pure logic (plan U4, P3 §3.4). No React: the tests import it in Node.
 *
 * The API (`GET /api/fulfillment/pick-list`) answers shipments grouped by warehouse, each with its lines and the bin
 * that holds the most free stock of the line's product. The page turns that into ONE walk list: a row per
 * warehouse · bin · SKU, the quantities of every shipment that needs it added up, sorted by bin (unlocated last), so
 * the picker walks the shelves once.
 *
 * A shipment is picked when every one of its rows is ticked: "Mark picked" sends the shipments whose rows are all
 * ticked and says how many still wait for a row (`shipmentsToMark`).
 */

// ── The API answer ───────────────────────────────────────────────────────────────────────────────────────────────

export interface PickItem {
  shipmentItemId: string
  productId: string | null
  sku: string
  productName: string | null
  quantity: number
  location: { locationCode: string; onHand: number; available: number } | null
}

export interface PickShipment {
  shipmentId: string
  status: string
  orderId: string | null
  orderRef: string
  orderChannel: string | null
  customerName: string | null
  createdAt: string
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
}

// ── Tabs and the address ─────────────────────────────────────────────────────────────────────────────────────────

export const PICK_TABS = [
  { id: 'to-pick', label: 'To pick', key: '1', statuses: ['DRAFT', 'READY_TO_PICK'], empty: 'Nothing to pick', emptyHint: 'New shipments show here once they are created in the ship queue.' },
  { id: 'picked', label: 'Picked', key: '2', statuses: ['PICKED'], empty: 'Nothing picked waits for packing', emptyHint: 'Picked shipments show here until they are packed.' },
] as const
export type PickTab = (typeof PICK_TABS)[number]['id']

/** The API reads at most this many shipments (its own cap); more → the page says it shows the oldest ones. */
export const PICK_LIMIT = 500

/** All warehouses. */
export const ALL_WAREHOUSES = 'all'
/** Shipments with no warehouse yet. */
export const NO_WAREHOUSE = 'none'

export interface PickParams {
  tab: PickTab
  /** A warehouse id, `none` or `all`. */
  warehouse: string
}

/**
 * The page's state from its address: `?status=picked` (else To pick; the old `pickable`, `DRAFT` and `READY_TO_PICK`
 * filters are all To pick now) and `?warehouse=<id|none>`.
 */
export function parsePickParams(search: string): PickParams {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const status = q.get('status')
  const warehouse = q.get('warehouse')?.trim()
  return { tab: status === 'picked' ? 'picked' : 'to-pick', warehouse: warehouse || ALL_WAREHOUSES }
}

/** Back to a query string ('' or `?…`); defaults are left out. */
export function serializePickParams(state: PickParams): string {
  const q = new URLSearchParams()
  if (state.tab === 'picked') q.set('status', 'picked')
  if (state.warehouse && state.warehouse !== ALL_WAREHOUSES) q.set('warehouse', state.warehouse)
  const s = q.toString()
  return s ? `?${s}` : ''
}

/** The API query of a tab: its statuses and the cap. */
export function pickApiQuery(tab: PickTab): string {
  const def = PICK_TABS.find((t) => t.id === tab) ?? PICK_TABS[0]
  return `status=${def.statuses.join(',')}&limit=${PICK_LIMIT}`
}

export function pickTabDef(tab: PickTab) {
  return PICK_TABS.find((t) => t.id === tab) ?? PICK_TABS[0]
}

/** The answer hit the cap: older shipments are shown, newer ones wait. */
export function isTruncated(answer: PickListAnswer | null): boolean {
  return !!answer && answer.totals.shipments >= PICK_LIMIT
}

// ── Warehouses ───────────────────────────────────────────────────────────────────────────────────────────────────

export function warehouseKey(w: Pick<PickWarehouse, 'warehouseId'>): string {
  return w.warehouseId ?? NO_WAREHOUSE
}

export interface WarehouseChoice { value: string; label: string }

/** All, then each warehouse in the answer with its shipment count. One warehouse only → no choice to make (empty). */
export function warehouseChoices(answer: PickListAnswer | null): WarehouseChoice[] {
  const list = answer?.warehouses ?? []
  if (list.length < 2) return []
  return [
    { value: ALL_WAREHOUSES, label: `All (${answer?.totals.shipments ?? 0})` },
    ...list.map((w) => ({ value: warehouseKey(w), label: `${w.warehouseId ? w.code : 'No warehouse'} (${w.shipmentCount})` })),
  ]
}

/** The warehouses the page shows: all, or the one chosen (a warehouse no longer in the answer → none). */
export function visibleWarehouses(answer: PickListAnswer | null, warehouse: string): PickWarehouse[] {
  const list = answer?.warehouses ?? []
  return warehouse === ALL_WAREHOUSES ? list : list.filter((w) => warehouseKey(w) === warehouse)
}

// ── The walk list ────────────────────────────────────────────────────────────────────────────────────────────────

export interface PickLineShipment { shipmentId: string; orderRef: string; quantity: number }

export interface PickLine {
  /** warehouse · bin · SKU */
  key: string
  warehouse: string
  warehouseCode: string
  /** The bin, or null: no bin of this warehouse stocks the product. */
  bin: string | null
  sku: string
  productName: string | null
  /** Units to pick, every shipment added up. */
  quantity: number
  onHand: number | null
  available: number | null
  shipments: PickLineShipment[]
}

export function lineKey(warehouse: string, bin: string | null, sku: string): string {
  return `${warehouse}|${bin ?? ''}|${sku}`
}

function itemKey(w: PickWarehouse, item: PickItem): string {
  return lineKey(warehouseKey(w), item.location?.locationCode ?? null, item.sku)
}

/** One row per warehouse · bin · SKU; sorted by warehouse, then bin (unlocated last), then SKU. */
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
            warehouseCode: w.warehouseId ? w.code : 'No warehouse',
            bin: item.location?.locationCode ?? null,
            sku: item.sku,
            productName: item.productName,
            quantity: 0,
            onHand: item.location?.onHand ?? null,
            available: item.location?.available ?? null,
            shipments: [],
          }
          byKey.set(key, line)
        }
        line.quantity += item.quantity
        const on = line.shipments.find((x) => x.shipmentId === s.shipmentId)
        if (on) on.quantity += item.quantity
        else line.shipments.push({ shipmentId: s.shipmentId, orderRef: s.orderRef || s.shipmentId.slice(0, 8), quantity: item.quantity })
      }
    }
  }
  return [...byKey.values()].sort((a, b) =>
    a.warehouseCode.localeCompare(b.warehouseCode)
    || (a.bin === null ? 1 : 0) - (b.bin === null ? 1 : 0)
    || (a.bin ?? '').localeCompare(b.bin ?? '', undefined, { numeric: true })
    || a.sku.localeCompare(b.sku))
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** The stock word of a row: no bin, short (free stock below what to pick), or what is free. */
export function stockWords(line: Pick<PickLine, 'bin' | 'available' | 'quantity'>): { label: string; tone: Tone; detail: string } {
  if (line.bin === null || line.available === null) return { label: 'No bin', tone: 'warning', detail: 'No bin of this warehouse stocks this product.' }
  if (line.available < line.quantity) return { label: `Short ${line.quantity - line.available}`, tone: 'danger', detail: `${line.available} free at ${line.bin}, ${line.quantity} to pick.` }
  return { label: `${line.available} free`, tone: 'neutral', detail: `${line.available} free at ${line.bin}.` }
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

/** The bulk button's held reason, or undefined when it can run. */
export function markHeldReason(plan: MarkPlan, opts: { canPick: boolean; busy: boolean }): string | undefined {
  if (!opts.canPick) return "You need 'Adjust inventory' to mark shipments picked."
  if (opts.busy) return 'Working…'
  if (plan.complete.length === 0) return plan.partial.length ? 'Tick every row of a shipment to mark it picked.' : 'Tick the rows you picked.'
  return undefined
}

export function shipmentWord(n: number): string {
  return `${n} ${n === 1 ? 'shipment' : 'shipments'}`
}

/** The toast after a Mark picked run. */
export function markResultWords(done: number, failed: readonly { orderRef: string; reason: string }[], waiting: number): { words: string; tone: 'success' | 'warning' | 'danger' } {
  const parts: string[] = []
  if (done > 0) parts.push(`${shipmentWord(done)} picked.`)
  if (failed.length > 0) parts.push(`${shipmentWord(failed.length)} refused: ${failed.slice(0, 3).map((f) => `${f.orderRef} — ${f.reason}`).join('; ')}${failed.length > 3 ? ' …' : ''}`)
  if (waiting > 0) parts.push(`${shipmentWord(waiting)} still ${waiting === 1 ? 'has' : 'have'} rows not ticked.`)
  const tone = failed.length > 0 ? (done > 0 ? 'warning' : 'danger') : waiting > 0 ? 'warning' : 'success'
  return { words: parts.join(' ') || 'Nothing was marked.', tone }
}

/** The counts line above the grid. */
export function totalsWords(lines: readonly PickLine[], warehouses: readonly PickWarehouse[]): string {
  const shipments = warehouses.reduce((n, w) => n + w.shipments.length, 0)
  const units = lines.reduce((n, l) => n + l.quantity, 0)
  return `${lines.length} ${lines.length === 1 ? 'row' : 'rows'} · ${units} ${units === 1 ? 'unit' : 'units'} · ${shipmentWord(shipments)}`
}

/** The shipments of a row as words, for the tooltip. */
export function lineShipmentsWords(line: Pick<PickLine, 'shipments'>): string {
  return line.shipments.map((s) => `${s.orderRef} ×${s.quantity}`).join(', ')
}
