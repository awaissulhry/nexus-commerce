/**
 * ISR v2 IN-11 — Inbound › Quality check (boards I29OnHold, I29OnHoldPhone, I30FailedScrap, I31Decided). Pure: the
 * address, the rows, the bars, the Pass and Scrap plans and their bodies, the answers in words.
 *
 * Reads:
 *   GET /fulfillment/inbound/qc-queue      held / failed lines on open shipments (counts, notes, photos, product, supplier)
 *   GET /fulfillment/inbound/:id           per shipment in the queue: unit cost + currency/rate (€ at stake), warehouse,
 *                                          PO number, receipts (held since, lot and bin), problems on the line.
 *                                          NEED (backend): qc-queue to send heldSince, unit cost in €, warehouse, PO, lot/bin.
 *   GET /fulfillment/inbound/qc-decided    the Decided list (action, from, q, days, page, pageSize; counts + unit totals)
 * Writes (one per line, its own key per tap, the count the screen saw):
 *   POST …/:id/items/:itemId/release-hold  { from, quantity, expectedQuantity, idempotencyKey, lotNumber?, binCode? }
 *   POST …/:id/items/:itemId/scrap         { from, quantity, expectedQuantity, idempotencyKey, reason, reportToSupplier }
 *   POST …/qc-claim                        one claim to the supplier for each shipment, with all the chosen pieces
 *   Refusals (409 InboundQcError): COUNT_MOVED (current), NOTHING_TO_TAKE, BUCKET_SHORT, STOCK_GONE; NOT_RECEIVABLE.
 */
import { withWindow, type SearchInput, type WindowSpec } from '../../_area/window/windowParam'
import { centsWords } from '../../_lib/money'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { toEuroCents } from '../_window/problemsModel'
import type { WindowShipment } from '../_window/windowModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const DAY = 86_400_000

// ── The address ──

export type QcTab = 'hold' | 'failed' | 'decided'
export type QcBucket = 'HELD' | 'FAILED'
export type DecidedAction = 'all' | 'passed' | 'scrapped'
export type DecidedFrom = '' | 'HELD' | 'FAILED' | 'PASSED'
export type DecidedDays = '7' | '30' | '90' | 'all'

/**
 * The page's own keys: `show` (hold | failed | decided), `ship` (one shipment), `line`. Never `shipment` / `tab`: those
 * open THE shipment window over this page (InboundShell).
 */
export interface QcParams {
  tab: QcTab
  /** One shipment's lines only (the window's "Decide n", the desk's links). */
  shipment: string | null
  /** One line (the window's line link): its row is ticked-out first and marked. */
  line: string | null
  q: string
  action: DecidedAction
  from: DecidedFrom
  days: DecidedDays
  page: number
  pageSize: number
}

export const QC_PAGE_SIZES = [25, 50, 100, 200] as const
const TABS: readonly QcTab[] = ['hold', 'failed', 'decided']
const ACTIONS: readonly DecidedAction[] = ['all', 'passed', 'scrapped']
const FROMS: readonly DecidedFrom[] = ['', 'HELD', 'FAILED', 'PASSED']
const DAYS: readonly DecidedDays[] = ['7', '30', '90', 'all']

export function parseQcParams(sp: URLSearchParams | { get(k: string): string | null }): QcParams {
  const pick = <T extends string>(v: string | null, list: readonly T[], dflt: T): T => (v && (list as readonly string[]).includes(v) ? (v as T) : dflt)
  const size = Number(sp.get('pageSize'))
  const page = Number(sp.get('page'))
  return {
    tab: pick(sp.get('show'), TABS, 'hold'),
    shipment: sp.get('ship')?.trim() || null,
    line: sp.get('line')?.trim() || null,
    q: sp.get('q')?.trim() ?? '',
    action: pick(sp.get('action'), ACTIONS, 'all'),
    from: pick(sp.get('from'), FROMS, ''),
    days: pick(sp.get('days'), DAYS, '30'),
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: (QC_PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}

export function serializeQcParams(p: QcParams): string {
  const out = new URLSearchParams()
  if (p.tab !== 'hold') out.set('show', p.tab)
  if (p.shipment) out.set('ship', p.shipment)
  if (p.line) out.set('line', p.line)
  if (p.tab === 'decided') {
    if (p.q) out.set('q', p.q)
    if (p.action !== 'all') out.set('action', p.action)
    if (p.from) out.set('from', p.from)
    if (p.days !== '30') out.set('days', p.days)
  }
  if (p.page > 1) out.set('page', String(p.page))
  if (p.pageSize !== 50) out.set('pageSize', String(p.pageSize))
  return out.toString()
}

/** The Quality check page, at one shipment (and line) when given: every "Decide n in Quality check" link. */
export function qcHref(at: { shipment?: string | null; line?: string | null; tab?: QcTab } = {}): string {
  const qs = serializeQcParams({ ...parseQcParams(new URLSearchParams()), tab: at.tab ?? 'hold', shipment: at.shipment ?? null, line: at.line ?? null })
  return `${INBOUND_ROOT}/qc${qs ? `?${qs}` : ''}`
}

export function decidedUrl(p: QcParams): string {
  const out = new URLSearchParams({ action: p.action, days: p.days, page: String(p.page), pageSize: String(p.pageSize) })
  if (p.from) out.set('from', p.from)
  if (p.q) out.set('q', p.q)
  return `/api/fulfillment/inbound/qc-decided?${out.toString()}`
}

// ── The rows ──

export interface QueueItem {
  itemId: string
  sku: string
  productId?: string | null
  product?: { title: string | null; variant: string | null; thumbnailUrl: string | null } | null
  quantityExpected: number
  quantityReceived: number
  quantityPassed?: number
  quantityHeld?: number
  quantityFailed?: number
  quantityScrapped?: number
  qcStatus?: string | null
  qcNotes?: string | null
  photoUrls?: string[]
  shipment: {
    id: string; type: string; status: string; reference: string | null; expectedAt?: string | null; supplier?: { id: string; name: string } | null
    /** IB-6: sent by the list itself (absent from an older server: then the shipment is read). */
    currencyCode?: string; exchangeRate?: string | null; warehouseCode?: string | null; purchaseOrder?: { id: string; poNumber: string } | null
  }
  /** How many waiting pieces stand in a claim to the supplier already (absent from an older server: none known). */
  claimed?: { held: number; failed: number; passed: number; problems: Array<{ id: string; status: string }> }
  /** IB-6: the oldest waiting receipt, the line cost, the newest waiting receipt's lot and bin. */
  heldSince?: string | null
  unitCostCents?: number | null
  lotNumber?: string | null
  binCode?: string | null
}

/** IB-6: the list row carries what the shipment read gave (cost, rate, warehouse, PO, held since, lot, bin). */
export const queueComplete = (it: QueueItem): boolean => it.heldSince !== undefined

/** IB-6: a Decided row that carries its warehouse and problem needs no shipment read. */
export const decidedComplete = (d: DecidedItem): boolean => d.problem !== undefined && d.warehouse !== undefined

/** The Decided row's warehouse code: the row's own (IB-6), else the shipment read's. */
export const decidedWarehouse = (d: DecidedItem, detail: QcDetail | null | undefined): string | null =>
  (d.warehouse !== undefined ? d.warehouse?.code : detail?.warehouse?.code) ?? null
export interface QueueAnswer { count: number; items: QueueItem[] }

type Problem = { id?: string; reasonCode?: string | null; status?: string | null }
export type QcDetail = WindowShipment & { workOrder?: { id: string; quantity: number } | null; arrivedAt?: string | null }

export interface QcRow {
  id: string
  shipmentId: string
  sku: string
  title: string
  variant: string | null
  image: string | null
  received: number
  expected: number
  good: number
  held: number
  failed: number
  /** How many of them stand in a claim to the supplier already: they are never claimed a second time. */
  claimedHeld: number
  claimedFailed: number
  /** Line one of the Shipment cell: the reference, "Expected from <PO>", the work order. */
  shipmentTitle: string
  po: string | null
  /** The PO's id: its page is found by id, never by the number. */
  poId: string | null
  /** "Pakistan Leatherworks", "Own production"; null not read. */
  supplier: string | null
  warehouse: string | null
  workOrder: boolean
  /** Since when the units wait (the first held or failed receipt); null not known. */
  heldSince: number | null
  /** The unit cost in € cents; null: no cost on the line or no rate (or not read yet). */
  /** NaN: kept back by the server (`euro` says "Hidden", also of a sum with it). */
  unitEurCents: number | null
  note: string | null
  photos: string[]
  /** The receipt's lot and bin the units carry (the Pass dialog's "from the receipt"). */
  lot: string | null
  bin: string | null
}

/** The note a person wrote, without the "[RELEASED 3 …]" log lines the server appends. */
export function noteOf(qcNotes: string | null | undefined): string | null {
  const lines = (qcNotes ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !/^\[(RELEASED|SCRAPPED|PASSED)/i.test(l))
  return lines[0] ?? null
}

export function qcRowOf(it: QueueItem, d: QcDetail | null | undefined): QcRow {
  const line = d?.items.find((l) => l.id === it.itemId)
  const held = Math.max(0, it.quantityHeld ?? 0)
  const failed = Math.max(0, it.quantityFailed ?? 0)
  const waitingReceipts = (line?.receipts ?? []).filter((r) => r.qcStatus === 'HOLD' || r.qcStatus === 'FAIL')
  const full = queueComplete(it)
  const since = full ? (it.heldSince ? [Date.parse(it.heldSince)] : []) : waitingReceipts.map((r) => Date.parse(r.receivedAt)).filter(Number.isFinite)
  const last = full ? { lotNumber: it.lotNumber ?? null, binCode: it.binCode ?? null } : waitingReceipts[waitingReceipts.length - 1] ?? null
  const order = (full ? it.shipment.purchaseOrder : d?.purchaseOrder) ?? null
  const po = order?.poNumber ?? null
  const given = full ? it : line
  const hidden = !!given && isHidden(given.unitCostCents)
  const cost = given?.unitCostCents ?? null
  const money = full ? { currencyCode: it.shipment.currencyCode ?? 'EUR', exchangeRate: it.shipment.exchangeRate ?? null } : d
  const ref = it.shipment.reference?.trim() || null
  const workOrder = !!d?.workOrder || it.shipment.type === 'MANUFACTURING'
  return {
    id: it.itemId,
    shipmentId: it.shipment.id,
    sku: it.sku,
    title: it.product?.title?.trim() || it.sku,
    variant: it.product?.variant ?? null,
    image: it.product?.thumbnailUrl ?? null,
    received: it.quantityReceived,
    expected: it.quantityExpected,
    good: Math.max(0, it.quantityReceived - held - failed - Math.max(0, it.quantityScrapped ?? 0)),
    held,
    failed,
    claimedHeld: Math.min(held, it.claimed?.held ?? 0),
    claimedFailed: Math.min(failed, it.claimed?.failed ?? 0),
    shipmentTitle: ref ?? (po ? `Expected from ${po}` : `Shipment ${it.shipment.id.slice(-6)}`),
    po,
    poId: order?.id ?? null,
    supplier: it.shipment.supplier?.name ?? d?.purchaseOrder?.supplier?.name ?? (workOrder ? 'Own production' : null),
    warehouse: (full ? it.shipment.warehouseCode : d?.warehouse?.code) ?? null,
    workOrder,
    heldSince: since.length ? Math.min(...since) : null,
    unitEurCents: hidden ? NaN : cost != null && money ? toEuroCents(cost, money) : null,
    note: noteOf(it.qcNotes),
    photos: it.photoUrls ?? [],
    lot: last?.lotNumber ?? null,
    bin: last?.binCode ?? null,
  }
}

export const bucketOf = (tab: QcTab): QcBucket => (tab === 'failed' ? 'FAILED' : 'HELD')
export const unitsIn = (r: Pick<QcRow, 'held' | 'failed'>, b: QcBucket) => (b === 'HELD' ? r.held : r.failed)

export const claimedIn = (r: Pick<QcRow, 'claimedHeld' | 'claimedFailed'>, b: QcBucket) => (b === 'HELD' ? r.claimedHeld : r.claimedFailed)
/** The pieces of a bucket that nobody asked the supplier for yet. */
export const unclaimedIn = (r: QcRow, b: QcBucket) => Math.max(0, unitsIn(r, b) - claimedIn(r, b))
/** "3 claimed": beside the split of a row; null: none. */
export const claimedWords = (r: QcRow, b: QcBucket): string | null => (claimedIn(r, b) > 0 ? `${claimedIn(r, b)} claimed` : null)
/** Passing `take` pieces: the unclaimed ones go first. How many of them are pieces the supplier was asked for? */
export const claimedAmongPassed = (r: QcRow, b: QcBucket, take: number) => Math.max(0, take - unclaimedIn(r, b))
/** Scrapping `take` pieces: the claimed ones go first, and are not asked for again. */
export const claimedAmongScrapped = (r: QcRow, b: QcBucket, take: number) => Math.min(take, claimedIn(r, b))

/** The rows of a waiting tab: lines with units in its bucket, the oldest first; one shipment when the address says so. */
export function tabRows(rows: readonly QcRow[], p: Pick<QcParams, 'tab' | 'shipment'>): QcRow[] {
  const b = bucketOf(p.tab)
  return rows
    .filter((r) => unitsIn(r, b) > 0 && (!p.shipment || r.shipmentId === p.shipment))
    .sort((a, z) => (a.heldSince ?? Infinity) - (z.heldSince ?? Infinity) || a.sku.localeCompare(z.sku))
}

/** "5 held of 30", "2 held + 1 failed of 10", "1 failed + 2 held of 10" (the tab's bucket first). */
export function splitWords(r: QcRow, b: QcBucket): string {
  const first = b === 'HELD' ? `${r.held} held` : `${r.failed} failed`
  const other = b === 'HELD' ? (r.failed ? ` + ${r.failed} failed` : '') : (r.held ? ` + ${r.held} held` : '')
  return `${first}${other} of ${r.received}`
}

export function heldDays(r: Pick<QcRow, 'heldSince'>, now: number): number | null {
  return r.heldSince == null ? null : Math.max(0, Math.floor((now - r.heldSince) / DAY))
}

/** € cents at stake on a row for a bucket (unit cost × units waiting); null when not priced. */
export function atStakeOf(r: QcRow, b: QcBucket): number | null {
  return r.unitEurCents == null ? null : r.unitEurCents * unitsIn(r, b)
}

export const euro = (cents: number | null) => (cents == null ? 'not priced' : Number.isNaN(cents) ? HIDDEN_WORD : centsWords(cents, 'EUR'))

// ── The two bars ──

export interface BarPart { id: string; label: string; value: number; tone: 'good' | 'warn' | 'bad' | 'neutral' | `cat-${1 | 2 | 3 | 4 | 5 | 6}`; money?: string }

/** How long they wait: units under 3 d · 3–7 d · over 7 d (the tab's bucket). */
export function ageParts(rows: readonly QcRow[], b: QcBucket, now: number): BarPart[] {
  const parts = { under3: 0, mid: 0, over7: 0 }
  for (const r of rows) {
    const d = heldDays(r, now)
    const n = unitsIn(r, b)
    if (d == null || d < 3) parts.under3 += n
    else if (d <= 7) parts.mid += n
    else parts.over7 += n
  }
  return [
    { id: 'under3', label: 'Under 3 d', value: parts.under3, tone: 'cat-1' },
    { id: 'mid', label: '3–7 d', value: parts.mid, tone: 'warn' },
    { id: 'over7', label: 'Over 7 d', value: parts.over7, tone: 'bad' },
  ]
}

/** € at stake by supplier, biggest first (the cents are the parts' values). */
export function supplierParts(rows: readonly QcRow[], b: QcBucket): BarPart[] {
  const by = new Map<string, number>()
  for (const r of rows) {
    const c = atStakeOf(r, b)
    if (c == null || !(c > 0)) continue
    const k = r.supplier ?? 'No supplier'
    by.set(k, (by.get(k) ?? 0) + c)
  }
  const tones = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'] as const
  return [...by.entries()].sort((a, z) => z[1] - a[1]).map(([name, cents], i) => ({
    id: name, label: name, value: cents, tone: i < tones.length ? tones[(i + 4) % tones.length] : 'neutral', money: centsWords(cents, 'EUR'),
  }))
}

export interface WaitTotals { lines: number; units: number; atStakeCents: number; unpriced: number; over7: number }
export function waitTotals(rows: readonly QcRow[], b: QcBucket, now: number): WaitTotals {
  let units = 0, atStakeCents = 0, unpriced = 0, over7 = 0
  for (const r of rows) {
    const n = unitsIn(r, b)
    units += n
    const c = atStakeOf(r, b)
    if (c == null) unpriced += 1
    else atStakeCents += c
    const d = heldDays(r, now)
    if (d != null && d > 7) over7 += n
  }
  return { lines: rows.length, units, atStakeCents, unpriced, over7 }
}

/** "13 units held · €542.80 at stake · 5 over 7 d". */
export function waitSummary(t: WaitTotals, b: QcBucket): string {
  const money = Number.isNaN(t.atStakeCents) ? 'value hidden' : `${centsWords(t.atStakeCents, 'EUR')}${t.unpriced ? ` + ${plural(t.unpriced, 'line')} not priced` : ''} at stake`
  return `${plural(t.units, 'unit')} ${b === 'HELD' ? 'held' : 'failed'} · ${money}${t.over7 ? ` · ${t.over7} over 7 d` : ''}`
}

// ── Pass and Scrap ──

export interface PlanLine { row: QcRow; seen: number; take: number; lot: string; bin: string }

export function planOf(rows: readonly QcRow[], b: QcBucket): PlanLine[] {
  return rows.filter((r) => unitsIn(r, b) > 0).map((r) => ({ row: r, seen: unitsIn(r, b), take: unitsIn(r, b), lot: r.lot ?? '', bin: r.bin ?? '' }))
}

/** A count typed in the dialog: whole, 0..seen (0 = the line is left out). */
export function clampTake(v: string | number, seen: number): number {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.max(0, Math.min(seen, n)) : 0
}

export function planUnits(plan: readonly PlanLine[]): number {
  return plan.reduce((n, l) => n + l.take, 0)
}

/** € cents the plan moves (passed into the cost layer, or to claim when scrapped); unpriced lines left out. */
export function planCents(plan: readonly PlanLine[]): { cents: number; unpriced: number } {
  let cents = 0, unpriced = 0
  for (const l of plan) {
    if (l.take === 0) continue
    if (l.row.unitEurCents == null) unpriced += 1
    else cents += l.row.unitEurCents * l.take
  }
  return { cents, unpriced }
}

/** A scrap asks the supplier only for pieces that stand in no claim yet: how many those are, and what they cost us. */
export function scrapClaim(plan: readonly PlanLine[], b: QcBucket): { claimed: number; fresh: number; cents: number; unpriced: number } {
  const fresh = plan.map((l) => ({ ...l, take: l.take - claimedAmongScrapped(l.row, b, l.take) }))
  const units = planUnits(fresh)
  return { claimed: planUnits(plan) - units, fresh: units, ...planCents(fresh) }
}

/** One key per tap and line: the same plan sent again (Try again) keeps its keys; a changed line gets a new one. */
export interface TapKeys { sig: string; keys: Record<string, string> }
export function tapKeys(prev: TapKeys | null, plan: readonly PlanLine[], mint: () => string, extra = ''): TapKeys {
  const sigOf = (l: PlanLine) => `${l.row.id}:${l.seen}:${l.take}:${l.lot}:${l.bin}:${extra}`
  const keys: Record<string, string> = {}
  for (const l of plan) {
    const old = prev?.keys[sigOf(l)]
    keys[sigOf(l)] = old ?? mint()
  }
  return { sig: plan.map(sigOf).join('|'), keys }
}
export function keyOf(k: TapKeys, l: PlanLine, extra = ''): string {
  return k.keys[`${l.row.id}:${l.seen}:${l.take}:${l.lot}:${l.bin}:${extra}`]
}

/** POST …/release-hold. `note` (IB-8): the Pass dialog's "Note (optional)", kept with the release; empty → left out. */
export function passBody(l: PlanLine, b: QcBucket, key: string, note = '') {
  const lot = l.lot.trim()
  const bin = l.bin.trim()
  const n = note.trim()
  return {
    from: b, quantity: l.take, expectedQuantity: l.seen, idempotencyKey: key,
    ...(lot && lot !== (l.row.lot ?? '') ? { lotNumber: lot } : {}),
    ...(bin && bin !== (l.row.bin ?? '') ? { binCode: bin } : {}),
    ...(n ? { note: n } : {}),
  }
}

export function scrapBody(l: PlanLine, b: QcBucket, key: string, reason: string, reportToSupplier: boolean) {
  return { from: b, quantity: l.take, expectedQuantity: l.seen, idempotencyKey: key, reason: reason.trim(), reportToSupplier }
}

export const SCRAP_PICKS = ['Damaged in transit', 'Faulty', 'Wrong spec', 'Dirty or wet', 'Missing parts'] as const

/** A quick pick fills the reason: it replaces an earlier pick at the start, and keeps what was typed after it. */
export function pickReason(current: string, pick: string): string {
  const rest = current.replace(new RegExp(`^(${SCRAP_PICKS.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(:\\s*)?`), '').trim()
  return rest ? `${pick}: ${rest}` : pick
}

/** One line's answer in words (a 409 says what happened to that line; the others went through). */
export function lineAnswerWords(sku: string, status: number | null, body: { code?: unknown; error?: unknown; current?: unknown } | null): string {
  if (status == null) return `${sku}: Nexus did not answer. Try again: the same tap is sent again, so it moves once.`
  const code = typeof body?.code === 'string' ? body.code : null
  const error = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null
  if (code === 'COUNT_MOVED') return `${sku}: someone changed this line meanwhile (now ${Number(body?.current) || 0}). Nothing moved on it. Load the new numbers and look again.`
  if (status === 403) return `${sku}: you need the "Manage inbound" right to decide units.`
  if (error) return error.startsWith(sku) ? error : `${sku}: ${error}`
  return `${sku}: Nexus answered ${status}. Nothing moved on it.`
}

export function passTitle(units: number, b: QcBucket): string {
  return `Pass ${plural(units, `${b === 'HELD' ? 'held' : 'failed'} unit`)} into stock`
}
export function scrapTitle(units: number, b: QcBucket): string {
  return `Scrap ${plural(units, `${b === 'HELD' ? 'held' : 'failed'} unit`)}`
}

/** After a run: "8 units passed into stock." / "6 units scrapped. 2 Quality problems filed." */
export function doneWords(kind: 'pass' | 'scrap', units: number, problems: number): string {
  if (kind === 'pass') return `${plural(units, 'unit')} passed into stock.`
  return `${plural(units, 'unit')} scrapped.${problems ? ` ${plural(problems, 'Quality problem')} filed for the supplier.` : ''}`
}

// ── Decided ──

export interface DecidedItem {
  id: string
  action: 'passed' | 'scrapped'
  quantity: number
  from: 'HELD' | 'FAILED' | 'PASSED' | string
  reason: string | null
  decidedAt: string
  decidedBy: { id: string; name: string } | null
  stockMovementId: string | null
  line: { id: string; sku: string; product?: { title: string | null; variant: string | null; thumbnailUrl: string | null } | null }
  shipment: { id: string; reference: string | null; type: string; status: string }
  purchaseOrder: { id: string; poNumber: string } | null
  supplier: { id: string; name: string } | null
  /** IB-6 (absent from an older server): the warehouse, and the Quality problem a scrap filed. */
  warehouse?: { id: string; code: string } | null
  problem?: { id: string; status: string } | null
}
export interface DecidedAnswer {
  page: number; pageSize: number; total: number; totalPages: number
  counts: { passed: number; scrapped: number; all: number }
  totals: { passed: number; scrapped: number }
  items: DecidedItem[]
}

export function fromWords(d: Pick<DecidedItem, 'from' | 'action'>): string {
  if (d.from === 'HELD') return 'Held'
  if (d.from === 'FAILED') return 'Failed'
  if (d.from === 'PASSED') return d.action === 'scrapped' ? 'Passed · write-off' : 'Passed'
  return d.from
}

/** The Stock column: "+2 into IT-MAIN" · "Write-off −1 IT-MAIN" · "No stock moved". */
export function stockWords(d: Pick<DecidedItem, 'action' | 'from' | 'quantity'>, warehouse: string | null): string {
  const at = warehouse ? ` ${warehouse}` : ''
  if (d.action === 'passed') return `+${d.quantity} into${at || ' stock'}`
  if (d.from === 'PASSED') return `Write-off −${d.quantity}${at}`
  return 'No stock moved'
}

const PROBLEM_WORDS: Record<string, string> = {
  QUALITY_ISSUE: 'Quality problem', DAMAGED: 'Damaged problem', SHORT_SHIP: 'Short shipped problem', OVER_SHIP: 'Over-shipped problem', WRONG_ITEM: 'Wrong item problem',
}
/** The scrap's problem on the line (Quality / Damaged), read from the shipment; null: none. */
export function decidedProblem(d: Pick<DecidedItem, 'action' | 'line' | 'problem'>, detail: QcDetail | null | undefined): string | null {
  if (d.action !== 'scrapped') return null
  // IB-6: the row names the problem its scrap filed (always a Quality problem); an older answer reads the shipment.
  if (d.problem !== undefined) return d.problem ? PROBLEM_WORDS.QUALITY_ISSUE ?? 'Quality problem' : null
  if (!detail) return null
  const line = detail.items.find((l) => l.id === d.line.id) as (QcDetail['items'][number] & { discrepancies?: Problem[] }) | undefined
  const p = (line?.discrepancies ?? []).find((x) => x.reasonCode === 'QUALITY_ISSUE' || x.reasonCode === 'DAMAGED')
  return p?.reasonCode ? PROBLEM_WORDS[p.reasonCode] ?? 'Problem' : null
}

export function decidedTitle(d: DecidedItem, detail: QcDetail | null | undefined): string {
  return d.shipment.reference?.trim() || (d.purchaseOrder ? `Expected from ${d.purchaseOrder.poNumber}` : detail?.purchaseOrder?.poNumber ?? `Shipment ${d.shipment.id.slice(-6)}`)
}

/** "Today 09:15" · "11 Dec 16:20". */
export function whenWords(iso: string, now: number): string {
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return '—'
  const clock = t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const today = new Date(now)
  if (t.toDateString() === today.toDateString()) return `Today ${clock}`
  return `${t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${clock}`
}

// ── Words of the page ──

export const QC_TABS_WORDS: Record<QcTab, string> = { hold: 'On hold', failed: 'Failed', decided: 'Decided · 30 d' }

export function emptyWords(p: Pick<QcParams, 'tab' | 'shipment'>): { title: string; hint: string } {
  if (p.shipment) return { title: 'Nothing waits on this shipment', hint: 'Every unit of it is decided. Show every shipment to see the rest.' }
  if (p.tab === 'failed') return { title: 'No failed units', hint: 'Units marked failed at receiving wait here until they are scrapped or passed.' }
  if (p.tab === 'decided') return { title: 'Nothing decided in these days', hint: 'Passes and scraps of held or failed units show here.' }
  return { title: 'Nothing is on hold', hint: 'Units held at receiving wait here until someone passes them into stock or scraps them.' }
}

export const QC_CSV_COLUMNS = [
  { header: 'SKU', value: (r: QcRow) => r.sku },
  { header: 'Product', value: (r: QcRow) => (r.variant ? `${r.title} · ${r.variant}` : r.title) },
  { header: 'Shipment', value: (r: QcRow) => r.shipmentTitle },
  { header: 'PO', value: (r: QcRow) => r.po ?? '' },
  { header: 'Supplier', value: (r: QcRow) => r.supplier ?? '' },
  { header: 'Warehouse', value: (r: QcRow) => r.warehouse ?? '' },
  { header: 'Received', value: (r: QcRow) => r.received },
  { header: 'Held', value: (r: QcRow) => r.held },
  { header: 'Failed', value: (r: QcRow) => r.failed },
  { header: 'In a claim', value: (r: QcRow) => r.claimedHeld + r.claimedFailed },
  { header: 'Held since', value: (r: QcRow) => (r.heldSince ? new Date(r.heldSince).toISOString() : '') },
  { header: 'Unit cost EUR', value: (r: QcRow) => (r.unitEurCents == null ? '' : Number.isNaN(r.unitEurCents) ? HIDDEN_WORD : (r.unitEurCents / 100).toFixed(2)) },
  { header: 'QC note', value: (r: QcRow) => r.note ?? '' },
  { header: 'Photos', value: (r: QcRow) => r.photos.length },
]

export const DECIDED_CSV_COLUMNS = [
  { header: 'SKU', value: (d: DecidedItem) => d.line.sku },
  { header: 'Shipment', value: (d: DecidedItem) => d.shipment.reference ?? '' },
  { header: 'PO', value: (d: DecidedItem) => d.purchaseOrder?.poNumber ?? '' },
  { header: 'Decision', value: (d: DecidedItem) => (d.action === 'passed' ? 'Passed' : 'Scrapped') },
  { header: 'Units', value: (d: DecidedItem) => d.quantity },
  { header: 'From', value: (d: DecidedItem) => fromWords(d) },
  { header: 'Reason', value: (d: DecidedItem) => d.reason ?? '' },
  { header: 'Who', value: (d: DecidedItem) => d.decidedBy?.name ?? '' },
  { header: 'When', value: (d: DecidedItem) => d.decidedAt },
]

// ── IN-12: the row window (boards I32RowWindow, I32bPhotoViewer, I33States) ──

/**
 * A row opens THE shipment window on its line: `?shipment=<id>&line=<itemId>&tab=` (I32). On this page `QcRowWindow`
 * mounts it instead of the shell's host (one window, never two); `line` only means something while it is open and
 * leaves with it. ▲▼ walk the QC rows on show, not the shipment list.
 */
export const QC_ROW_WINDOW: WindowSpec = {
  key: 'shipment', tabKey: 'tab', with: ['line'],
  legacy: [{ key: 'shipmentId', resolve: 'rename' }],
}

/** The query with the window open on a row's line (its tab kept when given), every other key where it was. */
export function rowWindowQuery(search: SearchInput, row: Pick<QcRow, 'id' | 'shipmentId'>, tab?: string | null): string {
  return withWindow(QC_ROW_WINDOW, search, row.shipmentId, { line: row.id }, tab)
}

/**
 * The ids ▲▼ walk: the rows on show now. A line just decided leaves the list but stays where it was in the walk while
 * its window is open, so ▼ still goes to the line after it (and "3 of 5" does not jump).
 */
export function walkIds(before: readonly string[], now: readonly string[], current: string | null): string[] {
  if (!current || now.includes(current)) return [...now]
  const at = before.indexOf(current)
  if (at < 0) return [...now]
  const kept = new Set(now)
  const prev = before.slice(0, at).filter((id) => kept.has(id))
  const after = now.filter((id) => !prev.includes(id))
  return [...prev, current, ...after]
}

/** The window's lead (I32): what waits on the line, or that nothing does any more. */
export function waitLead(row: Pick<QcRow, 'sku' | 'held' | 'failed' | 'heldSince'> | null, sku: string, now: number): { tone: 'warning' | 'success'; title: string; text: string } {
  const n = row ? row.held + row.failed : 0
  if (!row || n === 0) {
    return { tone: 'success', title: `Nothing waits on ${sku} any more`, text: 'Its held and failed units are decided. ▲▼ go on to the next line.' }
  }
  const parts = [row.held ? `${row.held} held` : null, row.failed ? `${row.failed} failed` : null].filter(Boolean).join(' · ')
  const days = row.heldSince == null ? null : Math.max(0, Math.floor((now - row.heldSince) / DAY))
  const since = row.heldSince == null ? '' : ` · held ${days} d, since ${new Date(row.heldSince).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
  return {
    tone: 'warning',
    title: `${plural(n, 'unit')} of ${sku} wait${n === 1 ? 's' : ''} for a decision`,
    text: `${parts}${since}. Close short stays refused until they are decided.`,
  }
}

/** "Pass books lot L26-1107 into bin A-02-3 (the newest held receipt)."; null: the receipt names neither. */
export function passBooksWords(row: Pick<QcRow, 'lot' | 'bin'>): string | null {
  if (!row.lot && !row.bin) return null
  const lot = row.lot ? `lot ${row.lot}` : 'no lot'
  return `Pass books ${lot}${row.bin ? ` into bin ${row.bin}` : ''} (the newest held receipt).`
}

/** The decisions read for one line (Decided, filtered to its SKU, all days). */
export function lineDecidedUrl(sku: string): string {
  return `/api/fulfillment/inbound/qc-decided?${new URLSearchParams({ action: 'all', days: 'all', page: '1', pageSize: '10', q: sku }).toString()}`
}

/** "Passed 3 from Held · 10 Dec 14:02 · Luca B."; the read is by SKU, so only this line's decisions are kept. */
export function lineDecisions(items: readonly DecidedItem[], lineId: string, now: number): string[] {
  return items.filter((d) => d.line.id === lineId).map((d) => {
    const verb = d.action === 'passed' ? 'Passed' : 'Scrapped'
    return `${verb} ${d.quantity} from ${fromWords(d)} · ${whenWords(d.decidedAt, now)}${d.decidedBy?.name ? ` · ${d.decidedBy.name}` : ''}`
  })
}

/** The photo viewer's title (I32b): "GALE-JKT-BLK-L · photo 2 of 3". */
export function photoTitle(sku: string, index: number, count: number): string {
  return `${sku} · photo ${Math.min(count, index + 1)} of ${count}`
}

/** An upload refused: 503 = no photo storage on this server (I33), the rest in Nexus's words. */
export function photoAnswer(status: number | null, body: { error?: unknown } | null): { off: boolean; words: string } {
  if (status === 503) return { off: true, words: 'Photo storage is not set up' }
  if (status == null) return { off: false, words: 'Nexus did not answer. The photo may not be saved: the line is read again.' }
  if (status === 413) return { off: false, words: 'The photo is too large (10 MB at most).' }
  return { off: false, words: typeof body?.error === 'string' && body.error ? body.error : `Nexus answered ${status}.` }
}
export const PHOTO_OFF = 'Add photo is held until photo storage (Cloudinary) is set for this server. Photos already saved still open.'

/** I33 live: lines that came to the tab while the page was open (new, or more units), in words; null none. */
export function newLinesWords(before: readonly QcRow[], after: readonly QcRow[], b: QcBucket): { ids: string[]; title: string; text: string } | null {
  const old = new Map(before.map((r) => [r.id, unitsIn(r, b)]))
  const grew = after.filter((r) => unitsIn(r, b) > (old.get(r.id) ?? 0))
  if (!grew.length) return null
  const word = b === 'HELD' ? 'put on hold' : 'marked failed'
  const fresh = grew.filter((r) => !old.has(r.id)).length
  const title = fresh === grew.length
    ? `${plural(grew.length, 'line was', 'lines were')} ${word} at receiving`
    : `${plural(grew.length, 'line has', 'lines have')} more units ${word}`
  const text = grew.map((r) => (old.has(r.id) ? `${r.sku} (+${unitsIn(r, b) - (old.get(r.id) ?? 0)})` : `${r.sku} (${unitsIn(r, b)} ${b === 'HELD' ? 'held' : 'failed'})`)).join(' · ')
  return { ids: grew.map((r) => r.id), title, text: `${text}. Your ticks and scroll stay.` }
}
