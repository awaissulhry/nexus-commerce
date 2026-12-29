/**
 * ISR v2 IN-7 — the Receive desk's model (boards I20 desk, I21 line, I22 over-receipt, I23 409, I43 done summary).
 * Framework-free: the tests read it in Node.
 *
 * The one write, POST /api/fulfillment/inbound/:id/receive (apps/api services/inbound.service.ts receiveItems):
 *   - `quantityReceived` is the line's new received TOTAL; `expectedReceived` the total the screen saw. A line that moved
 *     meanwhile books nothing and the route answers 409 `{ error, conflicts: [{ itemId, sku, quantityReceived }] }`
 *     after booking the other lines (I23).
 *   - one save of a line = up to three receipts in ONE request (Good → PASS, Hold → HOLD, Failed + Scrap → FAIL), each
 *     a running total on top of the one before, each with its own key `<tap key>:pass|hold|fail` (`receiveBody`).
 *   - Scrap = received as failed, then POST …/items/:itemId/scrap { from: FAILED, quantity, expectedQuantity, key:scrap,
 *     reason } (`scrapBody`).
 *   - lot, expiry, supplier lot ref and bin ride on every receipt; the server books them in the same transaction.
 *   - ONE key per tap (`newTapKey`), kept for a retry of the same tap: a double tap, a retry or a lost answer books once.
 *     A 409 after a retry is checked against the line's receipts by key (`keysBooked`): our own earlier booking is
 *     success, never "changed meanwhile".
 *   - 409 + `code` (not receivable, QC, lot/bin): the server's sentence, nothing booked (`receiveAnswer`).
 *
 * Over-receipt (I22): a count above what is still to come is asked every time (`overReceipt`, `applyOverChoice`); the
 * over-shipment problem is POST …/discrepancies { reasonCode OVER_SHIP, quantityImpact −n } (schema: −n = n over).
 */
import { centsWords } from '../../_lib/money'
import { dayWords, whenInSentence } from '../../_lib/whenWords'
import { compareUrgent, urgentSkusOf, type UrgentSkus } from '../_lib/urgentModel'

// ── The API rows ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReceiveProduct { title?: string | null; variant?: string | null; thumbnailUrl?: string | null }

export interface ReceiveReceipt {
  id: string
  quantity: number
  qcStatus?: string | null
  receivedAt?: string | null
  receivedBy?: string | null
  idempotencyKey?: string | null
  stockMovementId?: string | null
  lotNumber?: string | null
  expiresAt?: string | null
  supplierLotRef?: string | null
  binCode?: string | null
  notes?: string | null
}

export interface ReceiveLine {
  id: string
  sku: string
  productId?: string | null
  quantityExpected: number
  quantityReceived: number
  quantityPassed?: number
  quantityHeld?: number
  quantityFailed?: number
  quantityScrapped?: number
  unitCostCents?: number | null
  purchaseOrderItemId?: string | null
  photoUrls?: string[] | null
  receipts?: ReceiveReceipt[] | null
  product?: ReceiveProduct | null
  /** IB-8: units per case of the product (carton mode "+1 case"); null when none is saved. */
  unitsPerCase?: number | null
}

export interface ReceiveShipment {
  id: string
  reference?: string | null
  status: string
  type?: string | null
  version?: number
  expectedAt?: string | null
  arrivedAt?: string | null
  createdAt?: string | null
  carrierCode?: string | null
  trackingNumber?: string | null
  asnNumber?: string | null
  currencyCode?: string | null
  exchangeRate?: string | number | null
  deletedAt?: string | null
  warehouse?: { code?: string | null; name?: string | null } | null
  purchaseOrder?: { poNumber?: string | null; supplier?: { name?: string | null } | null } | null
  /** A shipment without a PO names its supplier itself. */
  supplier?: { name?: string | null } | null
  flags?: { openProblems?: number; qcUnits?: number } | null
  /** X07 (lane F FB-3c, the list read only): the line SKUs that are Out / Critical; null when the supply status is off. */
  urgentSkus?: UrgentSkus | null
  items: ReceiveLine[]
}

const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`

// ── Names and words ────────────────────────────────────────────────────────────────────────────────────────────────

/** "PO-2026-0412", else the reference, else the shipment's short id. */
export function shipmentName(s: Pick<ReceiveShipment, 'id' | 'reference' | 'purchaseOrder'>): string {
  return s.purchaseOrder?.poNumber?.trim() || s.reference?.trim() || `Shipment ${s.id.slice(-6)}`
}

export function supplierName(s: Pick<ReceiveShipment, 'purchaseOrder' | 'supplier' | 'type'>): string | null {
  return s.purchaseOrder?.supplier?.name?.trim() || s.supplier?.name?.trim() || (s.type === 'MANUFACTURING' ? 'Own manufacturing' : null)
}

/** "GALE Touring Jacket · Black · L"; no product → the SKU. */
export function lineTitle(line: Pick<ReceiveLine, 'sku' | 'product'>): string {
  const t = line.product?.title?.trim()
  const v = line.product?.variant?.trim()
  if (!t) return line.sku
  return v && !t.includes(v) ? `${t} · ${v}` : t
}

/** Units still to come on a line (never below 0). */
export const toGo = (line: Pick<ReceiveLine, 'quantityExpected' | 'quantityReceived'>) => Math.max(0, line.quantityExpected - line.quantityReceived)

/** Units waiting in Quality check on a line (held + failed). */
export const inQc = (line: Pick<ReceiveLine, 'quantityHeld' | 'quantityFailed'>) => n(line.quantityHeld) + n(line.quantityFailed)

export type LineTagTone = 'good' | 'warn' | 'bad' | 'info'
export interface LineTag { tone: LineTagTone; words: string }

/** The line card's tags (I21): "All in" · "3 on hold" · "1 failed" · "2 to go" · "2 over". */
export function lineTags(line: ReceiveLine): LineTag[] {
  const tags: LineTag[] = []
  const held = n(line.quantityHeld)
  const failed = n(line.quantityFailed)
  const left = toGo(line)
  const over = Math.max(0, line.quantityReceived - line.quantityExpected)
  if (left === 0 && held === 0 && failed === 0) tags.push({ tone: 'good', words: 'All in' })
  if (held > 0) tags.push({ tone: 'warn', words: `${held} on hold` })
  if (failed > 0) tags.push({ tone: 'bad', words: `${failed} failed` })
  if (left > 0) tags.push({ tone: 'info', words: `${left} to go` })
  if (over > 0) tags.push({ tone: 'warn', words: `${over} over` })
  return tags
}

/** The line's stripe: green when all in and decided, amber with units in QC, blue while units are to come. */
export function lineTone(line: ReceiveLine): 'good' | 'warn' | 'info' {
  if (inQc(line) > 0) return 'warn'
  return toGo(line) > 0 ? 'info' : 'good'
}

export interface ShipmentTotals {
  lines: number
  linesIn: number
  received: number
  expected: number
  /** Pieces above what their line expects: they fill no other line. */
  over: number
  passed: number
  held: number
  failed: number
  scrapped: number
  toGo: number
  linesToGo: number
}

export function shipmentTotals(s: Pick<ReceiveShipment, 'items'>): ShipmentTotals {
  const t: ShipmentTotals = { lines: 0, linesIn: 0, received: 0, expected: 0, over: 0, passed: 0, held: 0, failed: 0, scrapped: 0, toGo: 0, linesToGo: 0 }
  for (const l of s.items) {
    t.lines += 1
    t.received += l.quantityReceived
    t.expected += l.quantityExpected
    t.over += Math.max(0, l.quantityReceived - l.quantityExpected)
    t.passed += n(l.quantityPassed)
    t.held += n(l.quantityHeld)
    t.failed += n(l.quantityFailed)
    t.scrapped += n(l.quantityScrapped)
    const left = toGo(l)
    t.toGo += left
    if (left === 0) t.linesIn += 1
    else t.linesToGo += 1
  }
  return t
}

/** Of the pieces expected, how many are in: ten too many of one size do not fill the gap of another. */
export const inOfExpected = (t: Pick<ShipmentTotals, 'received' | 'over'>): number => t.received - t.over

/** "56 of 60 units · 5 on hold · 1 failed · 4 to go" (I21 progress words); pieces too many are named apart. */
export function totalsWords(t: ShipmentTotals): string {
  const parts = [`${inOfExpected(t)} of ${plural(t.expected, 'unit')}`]
  if (t.over) parts.push(`${t.over} too many`)
  if (t.held) parts.push(`${t.held} on hold`)
  if (t.failed) parts.push(`${t.failed} failed`)
  parts.push(t.toGo ? `${t.toGo} to go` : 'all in')
  return parts.join(' · ')
}

/** Days late when the shipment's ETA has passed and units are still to come; null otherwise. */
export function daysLate(s: Pick<ReceiveShipment, 'expectedAt' | 'items'>, now: number): number | null {
  if (!s.expectedAt) return null
  const eta = Date.parse(s.expectedAt)
  if (!Number.isFinite(eta) || shipmentTotals(s).toGo === 0) return null
  const days = Math.floor((now - eta) / 86_400_000)
  return days >= 1 ? days : null
}

/** One unit's cost (I21): "€42.50 ($46.15) a unit, from the PO line" — € first, the PO's own currency after it. */
export function unitCostWords(line: Pick<ReceiveLine, 'unitCostCents' | 'purchaseOrderItemId'>, s: Pick<ReceiveShipment, 'currencyCode' | 'exchangeRate'>): string | null {
  if (line.unitCostCents == null || !Number.isFinite(line.unitCostCents)) return null
  const currency = (s.currencyCode || 'EUR').toUpperCase()
  const from = line.purchaseOrderItemId ? ', from the PO line' : ''
  if (currency === 'EUR') return `${centsWords(line.unitCostCents, 'EUR')} a unit${from}`
  const rate = Number(s.exchangeRate)
  const own = centsWords(line.unitCostCents, currency)
  if (!Number.isFinite(rate) || rate <= 0) return `${own} a unit${from}`
  return `${centsWords(Math.round(line.unitCostCents * rate), 'EUR')} (${own}) a unit${from}`
}

/** The newest receipt of a line that named a bin / a lot: the line card starts with them (I21 "Same as the last receipt"). */
export function lastReceiptValues(line: Pick<ReceiveLine, 'receipts'>): { bin: string | null; lot: string | null; expiry: string | null; supplierLot: string | null } {
  const receipts = [...(line.receipts ?? [])].sort((a, b) => Date.parse(b.receivedAt ?? '') - Date.parse(a.receivedAt ?? ''))
  const withBin = receipts.find((r) => r.quantity > 0 && r.binCode?.trim())
  const withLot = receipts.find((r) => r.quantity > 0 && r.lotNumber?.trim())
  return {
    bin: withBin?.binCode?.trim() ?? null,
    lot: withLot?.lotNumber?.trim() ?? null,
    expiry: withLot?.expiresAt ? withLot.expiresAt.slice(0, 10) : null,
    supplierLot: withLot?.supplierLotRef?.trim() || null,
  }
}

// ── The desk (I20) ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Arrived (here now): receiving early is allowed for the others (on the way). */
export const HERE_STATUSES = ['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] as const
export const ON_THE_WAY_STATUSES = ['SUBMITTED', 'IN_TRANSIT'] as const
/** The desk's one list read: every shipment that can still take units, oldest ETA first. */
export const DESK_LIST_QUERY = `status=${[...HERE_STATUSES, ...ON_THE_WAY_STATUSES].join(',')}&sortBy=expectedAt&sortDir=asc&pageSize=200`

export interface DeskRow {
  shipment: ReceiveShipment
  name: string
  supplier: string | null
  here: boolean
  /** Of the pieces expected, how many are in. */
  received: number
  expected: number
  /** Pieces above what their line expects. */
  over: number
  toGo: number
  held: number
  failed: number
  late: number | null
  /** X07: the line SKUs that are Out / Critical (null: none read); urgent shipments sort first in their group. */
  urgent: UrgentSkus | null
  /** "Receiving · 4 d late · 6 lines · 5 on hold · 1 failed" */
  sub: string
  tone: 'warn' | 'info' | 'neutral'
}

const STATUS_WORD: Record<string, string> = {
  SUBMITTED: 'Sent', IN_TRANSIT: 'In transit', ARRIVED: 'Arrived', RECEIVING: 'Receiving', PARTIALLY_RECEIVED: 'Receiving',
}

function deskSub(s: ReceiveShipment, t: ShipmentTotals, late: number | null, now: number): string {
  const parts: string[] = []
  const started = t.received > 0
  if (s.status === 'ARRIVED' && !started) {
    parts.push(s.arrivedAt ? `Arrived ${whenInSentence(s.arrivedAt, { now })}` : 'Arrived')
    parts.push('not started')
  } else if (s.status === 'ARRIVED' || s.status === 'RECEIVING' || s.status === 'PARTIALLY_RECEIVED') {
    parts.push(started ? 'Receiving' : STATUS_WORD[s.status] ?? s.status)
  } else {
    parts.push(STATUS_WORD[s.status] ?? s.status)
    if (s.expectedAt) parts.push(`ETA ${dayWords(s.expectedAt, { now })}`)
  }
  if (late) parts.push(`${late} d late`)
  const ref = s.reference?.trim()
  const po = s.purchaseOrder?.poNumber?.trim()
  if (ref && ref !== po && !(po && ref.includes(po))) parts.push(ref)
  parts.push(plural(t.lines, 'line'))
  if (t.held) parts.push(`${t.held} on hold`)
  if (t.failed) parts.push(`${t.failed} failed`)
  if (s.carrierCode) parts.push(s.trackingNumber ? `${s.carrierCode} tracking` : s.carrierCode)
  return parts.join(' · ')
}

/** The desk's two groups (I20): here now, then on the way, each urgent first then oldest ETA; old FBA sends, transfers and the bin left out. */
export function deskRows(list: readonly ReceiveShipment[], now: number): { here: DeskRow[]; onTheWay: DeskRow[] } {
  const rows = list
    .filter((s) => !s.deletedAt && s.type !== 'FBA' && s.type !== 'TRANSFER')
    .filter((s) => (HERE_STATUSES as readonly string[]).includes(s.status) || (ON_THE_WAY_STATUSES as readonly string[]).includes(s.status))
    .map((s): DeskRow => {
      const t = shipmentTotals(s)
      const late = daysLate(s, now)
      const here = (HERE_STATUSES as readonly string[]).includes(s.status)
      return {
        shipment: s, name: shipmentName(s), supplier: supplierName(s), here,
        received: inOfExpected(t), expected: t.expected, over: t.over, toGo: t.toGo, held: t.held, failed: t.failed, late, urgent: urgentSkusOf(s.urgentSkus),
        sub: deskSub(s, t, late, now),
        tone: !here ? 'neutral' : t.received > 0 ? 'warn' : 'info',
      }
    })
    .filter((r) => r.toGo > 0 || r.held + r.failed > 0)
  const eta = (r: DeskRow) => {
    const ms = Date.parse(r.shipment.expectedAt ?? '')
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER
  }
  // X07 (I20, and the same list on a phone): urgent shipments first (more Out, then more Critical), then oldest ETA.
  const byEta = (a: DeskRow, b: DeskRow) => compareUrgent(a.urgent, b.urgent) || eta(a) - eta(b)
  return { here: rows.filter((r) => r.here).sort(byEta), onTheWay: rows.filter((r) => !r.here).sort(byEta) }
}

/** The "Pick a shipment" order words: urgent first only when some shipment is urgent. */
export function deskOrderWords(rows: { here: DeskRow[]; onTheWay: DeskRow[] }): string {
  const urgent = [...rows.here, ...rows.onTheWay].some((r) => r.urgent && r.urgent.out + r.urgent.critical > 0)
  return urgent ? 'Urgent first, then oldest expected' : 'Oldest expected first'
}

/** "Today on the dock": units still to receive here now and on the way. */
export function dockUnits(rows: { here: DeskRow[]; onTheWay: DeskRow[] }): { here: number; onTheWay: number } {
  const sum = (list: DeskRow[]) => list.reduce((a, r) => a + r.toGo, 0)
  return { here: sum(rows.here), onTheWay: sum(rows.onTheWay) }
}

/** "· 6 from PO-2026-0412": the shipment with the most units waiting in Quality check, among the desk's rows. */
export function qcLeader(rows: { here: DeskRow[]; onTheWay: DeskRow[] }): { name: string; units: number } | null {
  let best: DeskRow | null = null
  for (const r of [...rows.here, ...rows.onTheWay]) if (r.held + r.failed > 0 && (!best || r.held + r.failed > best.held + best.failed)) best = r
  return best ? { name: best.name, units: best.held + best.failed } : null
}

// ── The line card: count and split (I21) ───────────────────────────────────────────────────────────────────────────

export type Split = { pass: number; hold: number; fail: number; scrap: number }
export const NO_SPLIT: Split = { pass: 0, hold: 0, fail: 0, scrap: 0 }

const whole = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/**
 * The split after the count changed: Hold, Failed and Scrap keep what the person set while they fit; Good is the rest.
 * When the count drops below them they give back in this order: Scrap, Failed, Hold.
 */
export function splitForCount(prev: Split, count: number): Split {
  const total = whole(count)
  let room = total
  const take = (v: number) => {
    const t = Math.min(whole(v), room)
    room -= t
    return t
  }
  const hold = take(prev.hold)
  const fail = take(prev.fail)
  const scrap = take(prev.scrap)
  return { pass: room, hold, fail, scrap }
}

export const splitSum = (s: Split) => s.pass + s.hold + s.fail + s.scrap

/** Why Save waits, in words; null when it can go. */
export function saveHeld(count: number, split: Split): string | null {
  if (whole(count) === 0) return 'Count at least one unit first'
  const sum = splitSum(split)
  if (sum < count) return `${count - sum} left to place in Quality check`
  if (sum > count) return `${sum - count} more placed than counted`
  return null
}

/** The Save button (I21 "Save · 2 good", "Save · 1 good · 1 on hold"). */
export function saveWords(split: Split): string {
  const parts: string[] = []
  if (split.pass) parts.push(`${split.pass} good`)
  if (split.hold) parts.push(`${split.hold} on hold`)
  if (split.fail) parts.push(`${split.fail} failed`)
  if (split.scrap) parts.push(`${split.scrap} scrap`)
  return parts.length ? `Save · ${parts.join(' · ')}` : 'Save'
}

/** The footer's line: "Saves 2 good · bin A-02-3" · "Saves 5 good · 3 over expected". */
export function saveLine(split: Split, bin: string, over: number): string {
  const what = saveWords(split).replace(/^Save · /, '').replace(/^Save$/, 'nothing yet')
  const tail = over > 0 ? ` · ${over} over expected` : bin.trim() ? ` · bin ${bin.trim()}` : ''
  return `Saves ${what}${tail}`
}

/** "After save: 12 of 12 received · line complete" / "15 of 12 received · 3 over" / "11 of 12 received · 1 to go". */
export function afterSaveWords(line: Pick<ReceiveLine, 'quantityExpected'>, base: number, count: number): { total: number; words: string; over: number } {
  const total = base + whole(count)
  const over = Math.max(0, total - line.quantityExpected)
  const left = Math.max(0, line.quantityExpected - total)
  const words = over > 0 ? `${over} over` : left > 0 ? `${left} to go` : 'line complete'
  return { total, words, over }
}

// ── The write: one key per tap ─────────────────────────────────────────────────────────────────────────────────────

/** A fresh key for one tap. The same key goes again on a retry of that tap, never on a new one. */
export function newTapKey(random: () => string = defaultRandom): string {
  return `rcv-${random()}`
}

function defaultRandom(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export interface LotBin { lot: string; expiry: string; supplierLot: string; bin: string; note: string }
export const EMPTY_LOT_BIN: LotBin = { lot: '', expiry: '', supplierLot: '', bin: '', note: '' }

export interface ReceiveItemBody {
  itemId: string
  quantityReceived: number
  expectedReceived: number
  qcStatus: 'PASS' | 'HOLD' | 'FAIL'
  idempotencyKey: string
  lotNumber?: string
  expiresAt?: string
  supplierLotRef?: string
  binCode?: string
  notes?: string
}

export type ReceivePart = 'pass' | 'hold' | 'fail'

/** The receipt keys one save of a split writes, in the order sent. */
export function partKeys(key: string, split: Split): Array<{ part: ReceivePart; key: string; units: number }> {
  const out: Array<{ part: ReceivePart; key: string; units: number }> = []
  if (split.pass) out.push({ part: 'pass', key: `${key}:pass`, units: split.pass })
  if (split.hold) out.push({ part: 'hold', key: `${key}:hold`, units: split.hold })
  if (split.fail + split.scrap) out.push({ part: 'fail', key: `${key}:fail`, units: split.fail + split.scrap })
  return out
}

const QC: Record<ReceivePart, ReceiveItemBody['qcStatus']> = { pass: 'PASS', hold: 'HOLD', fail: 'FAIL' }

/**
 * The receive body of one line's save: one receipt per result (Good, Hold, Failed + Scrap), each a running total on top
 * of the one before it, starting at `base` (the total the screen showed when the person began this count).
 */
export function receiveBody(line: Pick<ReceiveLine, 'id'>, base: number, split: Split, key: string, lotBin: LotBin = EMPTY_LOT_BIN): { items: ReceiveItemBody[] } {
  const extras: Partial<ReceiveItemBody> = {}
  if (lotBin.lot.trim()) extras.lotNumber = lotBin.lot.trim()
  if (lotBin.lot.trim() && lotBin.expiry.trim()) extras.expiresAt = lotBin.expiry.trim()
  if (lotBin.supplierLot.trim()) extras.supplierLotRef = lotBin.supplierLot.trim()
  if (lotBin.bin.trim()) extras.binCode = lotBin.bin.trim()
  if (lotBin.note.trim()) extras.notes = lotBin.note.trim()
  let at = base
  const items = partKeys(key, split).map(({ part, key: partKey, units }) => {
    const item: ReceiveItemBody = { itemId: line.id, quantityReceived: at + units, expectedReceived: at, qcStatus: QC[part], idempotencyKey: partKey, ...extras }
    at += units
    return item
  })
  return { items }
}

/** Fill all expected (I21 header): the rest of every line as good, in one request, one key per line. */
export function fillAllBody(lines: readonly ReceiveLine[], key: string): { items: ReceiveItemBody[] } {
  return {
    items: lines.filter((l) => toGo(l) > 0).map((l) => ({
      itemId: l.id, quantityReceived: l.quantityExpected, expectedReceived: l.quantityReceived, qcStatus: 'PASS' as const, idempotencyKey: `${key}:${l.id}`,
    })),
  }
}

/** Scrap = received as failed, then scrapped with its reason. `failedBefore` = the line's failed units before this save. */
export function scrapBody(key: string, split: Split, failedBefore: number, reason: string) {
  return {
    from: 'FAILED' as const,
    quantity: split.scrap,
    expectedQuantity: whole(failedBefore) + split.fail + split.scrap,
    idempotencyKey: `${key}:scrap`,
    reason: reason.trim() || 'Scrapped at receiving',
  }
}

/** Release (phone I26 "Release n"): every held unit of the line into stock, at the held count the screen saw. */
export function releaseBody(key: string, line: Pick<ReceiveLine, 'quantityHeld'>) {
  const held = whole(line.quantityHeld ?? 0)
  return { from: 'HELD' as const, quantity: held, expectedQuantity: held, idempotencyKey: `${key}:release` }
}

/** The words of a Release button and its result: the held count, never the received total (board I26 note). */
export function releaseWords(line: Pick<ReceiveLine, 'quantityHeld'>): string | null {
  const held = whole(line.quantityHeld ?? 0)
  return held > 0 ? `Release ${held}` : null
}

/** Which receipts of a save the line already holds, by key (a retry after a lost answer finds its own booking). */
export function keysBooked(line: Pick<ReceiveLine, 'receipts'> | null | undefined, key: string, split: Split): 'all' | 'some' | 'none' {
  const parts = partKeys(key, split)
  if (!line || parts.length === 0) return 'none'
  const have = new Set((line.receipts ?? []).map((r) => r.idempotencyKey).filter(Boolean))
  const found = parts.filter((p) => have.has(p.key)).length
  return found === 0 ? 'none' : found === parts.length ? 'all' : 'some'
}

// ── The answer ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReceiveConflict { itemId: string; sku: string; quantityReceived: number }

export type ReceiveAnswer =
  | { kind: 'booked' }
  | { kind: 'moved'; sentence: string; conflicts: ReceiveConflict[] }
  | { kind: 'refused'; sentence: string; code: string | null }
  | { kind: 'denied'; sentence: string }
  | { kind: 'gone'; sentence: string }
  | { kind: 'unknown'; sentence: string }

const errorOf = (body: unknown): string | null => {
  const e = body && typeof body === 'object' ? (body as { error?: unknown }).error : null
  return typeof e === 'string' && e.trim() ? e.trim() : null
}

export const NO_ANSWER = 'No answer from Nexus: it may or may not have booked. Try again: the same save books once.'
export const DENIED = 'You need the Manage inbound permission to receive.'

/** What the receive route answered. `status` null = no answer at all (network). */
export function receiveAnswer(status: number | null, body: unknown): ReceiveAnswer {
  if (status == null) return { kind: 'unknown', sentence: NO_ANSWER }
  if (status >= 200 && status < 300) return { kind: 'booked' }
  const words = errorOf(body)
  if (status === 409) {
    const raw = (body as { conflicts?: unknown } | null)?.conflicts
    if (Array.isArray(raw) && raw.length > 0) {
      const conflicts = raw
        .filter((c): c is ReceiveConflict => !!c && typeof c === 'object' && typeof (c as ReceiveConflict).itemId === 'string')
        .map((c) => ({ itemId: c.itemId, sku: String(c.sku ?? ''), quantityReceived: Number(c.quantityReceived) }))
      return { kind: 'moved', sentence: words ?? 'The line changed meanwhile. Nothing was booked for it.', conflicts }
    }
    const code = (body as { code?: unknown } | null)?.code
    return { kind: 'refused', sentence: words ?? 'Nexus refused the receive. Nothing was booked.', code: typeof code === 'string' ? code : null }
  }
  if (status === 401 || status === 403) return { kind: 'denied', sentence: words ?? DENIED }
  if (status === 404) return { kind: 'gone', sentence: words ?? 'This shipment is gone. Nothing was booked.' }
  if (status >= 500) return { kind: 'unknown', sentence: words ? `${words.replace(/[.!?]+$/, '')}. ${NO_ANSWER}` : NO_ANSWER }
  return { kind: 'refused', sentence: words ?? `Nexus answered ${status}. Nothing was booked.`, code: null }
}

/** The 409 for the open line: "GALE-JKT-BLK-L changed meanwhile: it now shows 11 received." (I23 banner title). */
export function movedTitle(conflict: ReceiveConflict): string {
  return `${conflict.sku} changed meanwhile: it now shows ${conflict.quantityReceived} received.`
}

/** I23's second line: the count stays, the other lines of the save were booked. */
export function movedDetail(count: number, otherLines: boolean): string {
  const others = otherLines ? ' The other lines of this save were booked.' : ''
  return `Nothing was booked for it. Your count of ${count} is still here.${others} Load the new numbers, then enter it again.`
}

// ── Over-receipt (I22) ─────────────────────────────────────────────────────────────────────────────────────────────

export type OverChoice = 'report' | 'aside' | 'keep'

export interface OverReceipt { expected: number; before: number; counted: number; over: number; fits: number }

/** The count goes past what the line expects: the numbers of I22. Null when it fits. */
export function overReceipt(line: Pick<ReceiveLine, 'quantityExpected'>, base: number, count: number): OverReceipt | null {
  const counted = whole(count)
  const over = base + counted - line.quantityExpected
  if (over <= 0) return null
  return { expected: line.quantityExpected, before: base, counted, over: Math.min(over, counted), fits: Math.max(0, line.quantityExpected - base) }
}

/** The I22 choices, in the board's words. */
export function overChoices(o: OverReceipt): Array<{ id: OverChoice; title: string; description: string; button: string }> {
  const u = (k: number) => plural(k, 'unit')
  return [
    {
      id: 'report', title: `Receive ${o.counted} and report an over-shipment`,
      description: `${o.counted === 1 ? 'The unit is' : `All ${o.counted} are`} booked. Problems gets “${u(o.over)} too many”, so that you can claim it from the supplier.`,
      button: `Receive ${o.counted} · report ${o.over} over`,
    },
    {
      id: 'aside', title: `Receive ${o.fits}, put ${o.over} aside`,
      description: `The line ends at ${o.expected} of ${o.expected}. The ${o.over} extra stay out of stock.`,
      button: `Receive ${o.fits} · put ${o.over} aside`,
    },
    {
      id: 'keep', title: `Receive ${o.counted}, no problem`,
      description: 'The supplier sent them on purpose (a free extra, a swap).',
      button: `Receive ${o.counted}`,
    },
  ]
}

/**
 * The count and split a choice books. "Put aside" ends the line at expected: the extra leave Good first, then Hold,
 * Failed and Scrap. `report` = the over-shipment units to report (null: none).
 */
export function applyOverChoice(choice: OverChoice, o: OverReceipt, split: Split): { count: number; split: Split; report: number | null } {
  if (choice !== 'aside') return { count: o.counted, split, report: choice === 'report' ? o.over : null }
  let cut = o.counted - o.fits
  const next = { ...split }
  for (const k of ['pass', 'hold', 'fail', 'scrap'] as const) {
    const t = Math.min(next[k], cut)
    next[k] -= t
    cut -= t
  }
  return { count: o.fits, split: next, report: null }
}

/** POST …/discrepancies for the over-shipment (schema: quantityImpact −n = n over). */
export function overShipmentBody(line: Pick<ReceiveLine, 'id' | 'sku' | 'quantityExpected'>, o: OverReceipt) {
  return {
    itemId: line.id,
    reasonCode: 'OVER_SHIP',
    expectedValue: String(line.quantityExpected),
    actualValue: String(o.before + o.counted),
    quantityImpact: -o.over,
    description: `${line.sku}: ${o.over} more than expected (${o.before + o.counted} of ${line.quantityExpected}), counted at the Receive desk.`,
  }
}

// ── The session log (I21 "This session") ───────────────────────────────────────────────────────────────────────────

export interface SessionRow {
  id: string
  at: number
  shipmentId: string
  sku: string
  title: string
  /** The product's photo; left out on a carton (several products). */
  photo?: string | null
  /** Good / Hold / Failed / Scrap tags with their units, or the refusal. */
  results: Array<{ tone: LineTagTone; words: string }>
  /** Units into stock (Good); null when none. */
  stock: number | null
  movementId: string | null
  who: string | null
  lot: string | null
  bin: string | null
  units: number
  refused: string | null
  /** Words in place of "Stock +n" (a carton's "SKU × 6 · SKU × 2", an undo's correction). */
  detail?: string | null
  /** A carton save (I45): several lines in one save. */
  carton?: boolean
}

export function sessionRow(args: {
  key: string; at: number; shipmentId: string; line: Pick<ReceiveLine, 'sku' | 'product'>; split: Split; lotBin: LotBin; who: string | null
}): SessionRow {
  const { split } = args
  const results: SessionRow['results'] = []
  if (split.pass) results.push({ tone: 'good', words: 'Good' })
  if (split.hold) results.push({ tone: 'warn', words: `Hold ${split.hold}` })
  if (split.fail) results.push({ tone: 'bad', words: `Failed ${split.fail}` })
  if (split.scrap) results.push({ tone: 'bad', words: `Scrap ${split.scrap}` })
  return {
    id: args.key, at: args.at, shipmentId: args.shipmentId, sku: args.line.sku, title: lineTitle(args.line), photo: args.line.product?.thumbnailUrl ?? null, results,
    stock: split.pass || null, movementId: null, who: args.who, lot: args.lotBin.lot.trim() || null, bin: args.lotBin.bin.trim() || null,
    units: splitSum(split), refused: null,
  }
}

/** A refused save in the log (I23: "Refused · 409 · line moved 10 → 11", 0 units). */
export function refusedRow(args: { key: string; at: number; shipmentId: string; line: Pick<ReceiveLine, 'sku' | 'product'>; words: string; tag: string }): SessionRow {
  return {
    id: `${args.key}:refused`, at: args.at, shipmentId: args.shipmentId, sku: args.line.sku, title: lineTitle(args.line), photo: args.line.product?.thumbnailUrl ?? null,
    results: [{ tone: 'bad', words: args.tag }], stock: null, movementId: null, who: null, lot: null, bin: null, units: 0, refused: args.words,
  }
}

/** The stock movement the Good receipt of a save made (read back by its key after the save). */
export function movementOf(line: Pick<ReceiveLine, 'receipts'> | null | undefined, key: string): string | null {
  return (line?.receipts ?? []).find((r) => r.idempotencyKey === `${key}:pass`)?.stockMovementId ?? null
}

// ── Scans ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const norm = (code: string) => code.trim().toUpperCase()

/** The line of this shipment a scanned code names (its SKU, any letter case); null when none. */
export function lineForCode(lines: readonly ReceiveLine[], code: string): ReceiveLine | null {
  const c = norm(code)
  if (!c) return null
  return lines.find((l) => norm(l.sku) === c) ?? null
}

export interface ScanCandidate {
  itemId: string
  sku: string
  quantityExpected: number
  quantityReceived: number
  shipment: { id: string; reference?: string | null; status: string; expectedAt?: string | null }
  /** IB-8: which code found the line — the SKU, or the product's EAN / UPC. */
  matchedBy?: 'sku' | 'ean' | 'upc' | null
  unitsPerCase?: number | null
}

/** GET …/receive-candidates → the open lines for a SKU (the server sorts them oldest ETA first). */
export function candidatesOf(body: unknown): ScanCandidate[] {
  const list = (body as { candidates?: unknown } | null)?.candidates
  if (!Array.isArray(list)) return []
  return list.filter((c): c is ScanCandidate => !!c && typeof c === 'object' && typeof (c as ScanCandidate).itemId === 'string' && !!(c as ScanCandidate).shipment?.id)
}

// ── Done (I43) ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DoneLine { line: ReceiveLine; title: string; expected: number; received: number; left: { tone: LineTagTone; words: string } }

export interface DoneSummary {
  name: string
  /** Of the pieces expected, how many are in. */
  received: number
  expected: number
  percent: number
  /** "100 %", or "50 % · 10 too many". */
  receivedWords: string
  intoStock: number
  stockWords: string
  qc: number
  qcWords: string
  toGo: number
  toGoWords: string
  lines: DoneLine[]
  /** "Close short waits: pass or scrap the 6 units in Quality check first." — null when nothing waits. */
  closeShortWait: string | null
}

export function doneSummary(s: ReceiveShipment): DoneSummary {
  const t = shipmentTotals(s)
  const wh = s.warehouse?.code?.trim() || s.warehouse?.name?.trim()
  const percent = t.expected > 0 ? Math.round((inOfExpected(t) / t.expected) * 100) : 0
  const qc = t.held + t.failed
  const qcParts = [t.held ? `${t.held} on hold` : '', t.failed ? `${t.failed} failed` : ''].filter(Boolean)
  return {
    name: shipmentName(s),
    received: inOfExpected(t),
    expected: t.expected,
    percent,
    receivedWords: `${percent} %${t.over ? ` · ${t.over} too many` : ''}`,
    intoStock: t.passed,
    stockWords: `+${t.passed}${wh ? ` at ${wh}` : ''}`,
    qc,
    qcWords: qcParts.length ? qcParts.join(' · ') : 'Nothing waits',
    toGo: t.toGo,
    toGoWords: t.toGo ? plural(t.linesToGo, 'line') : 'Everything is in',
    lines: s.items.map((line) => {
      const left = toGo(line)
      const q = inQc(line)
      return {
        line, title: lineTitle(line), expected: line.quantityExpected, received: line.quantityReceived,
        left: left > 0 ? { tone: 'info', words: `${left} to go` } : q > 0 ? { tone: 'warn', words: `${q} in QC` } : { tone: 'good', words: 'All in' },
      }
    }),
    closeShortWait: t.toGo > 0 && qc > 0 ? `Close short waits: pass or scrap the ${plural(qc, 'unit')} in Quality check first.` : null,
  }
}
