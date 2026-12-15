/**
 * ISR v2 IN-8 — the scan edges of the Receive desk (boards I24 no match, I24 several, I44 wrong item, I45 carton mode,
 * I46 undo last). Framework-free: the words, the picker rows, the bodies. Every write goes through the routes IN-7
 * already uses (receive, discrepancies) with one key per tap and the totals the screen saw; nothing here is a second
 * write path.
 */
import type { UndoView, WindowShipment } from '../_window/windowModel'
import { undoBody, undoOf } from '../_window/windowModel'
import { dayWords } from '../../_lib/whenWords'
import {
  lineTitle, overReceipt, receiveBody, shipmentName, supplierName, toGo,
  type LotBin, type OverChoice, type OverReceipt, type ReceiveItemBody, type ReceiveLine, type ReceiveShipment,
  type ScanCandidate, type SessionRow, type Split,
} from './receiveModel'

const whole = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

// ── I24: no match ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Looks like an EAN / UPC (8, 12, 13 or 14 digits): the server matches it against the products' EAN and UPC (IB-8). */
export function looksLikeBarcode(code: string): boolean {
  return /^(\d{8}|\d{12,14})$/.test(code.trim())
}

/** The scan box's red line (board I24 no match). */
export function noMatchWords(code: string): string {
  return `No open line for ${code}. It is not on this shipment or on any open shipment. Nothing was counted.`
}

/** A SKU that is not on this shipment but open on another one. */
export function elsewhereWords(code: string, names: readonly string[]): string {
  const where = names.length === 1 ? names[0] : `${names.length} other open shipments`
  return `${code} is not on this shipment. It is open on ${where}. Nothing was counted.`
}

export const NO_MATCH_HINT = 'Red flash and low tone. Put the item aside, or report it as a wrong item (the supplier sent it instead of something on the PO).'

/** A barcode with no open line (IB-8): no product with that EAN / UPC has an open line. */
export function barcodeNoMatchWords(code: string): string {
  return `${code.trim()} was read as a barcode (EAN / UPC): no product with that barcode has an open line. A scan matches the SKU, the EAN or UPC, a PO no., reference, ASN or tracking.`
}

/** Which code found the line (IB-8): "EAN 8051234567890 = GALE-JKT-BLK-L"; null for a plain SKU scan. */
export function matchWords(c: { sku: string; matchedBy?: string | null }, code: string): string | null {
  if (c.matchedBy !== 'ean' && c.matchedBy !== 'upc') return null
  return `${c.matchedBy.toUpperCase()} ${code.trim()} = ${c.sku}`
}

// ── I45: "+1 case" ─────────────────────────────────────────────────────────────────────────────────────────────────

export const NO_CASE_SIZE = 'No case size is saved for this product: count it unit by unit, or save its case size on the product first.'

/** "+1 case (12)" adds the product's own units per case (IB-8); held with the reason when none is saved. */
export function caseStep(line: { unitsPerCase?: number | null }): { by: number; label: string; held: string | null } {
  const n = whole(line.unitsPerCase)
  return n > 0 ? { by: n, label: `+1 case (${n})`, held: null } : { by: 0, label: '+1 case', held: NO_CASE_SIZE }
}

// ── I24: several open lines → pick one ─────────────────────────────────────────────────────────────────────────────

export interface PickRow {
  shipmentId: string
  itemId: string
  title: string
  sub: string
  toGo: number
  oldest: boolean
}

/**
 * The picker's rows, in the server's order (oldest ETA first). `known` = the desk's shipments, for the PO no., the
 * supplier and the arrival; a shipment the desk has not read shows its reference.
 */
export function pickRows(cands: readonly ScanCandidate[], known: readonly ReceiveShipment[], now: number = Date.now()): PickRow[] {
  const byId = new Map(known.map((s) => [s.id, s]))
  return cands.map((c, i) => {
    const s = byId.get(c.shipment.id)
    const name = s ? shipmentName(s) : c.shipment.reference?.trim() || 'Shipment'
    const supplier = s ? supplierName(s) : null
    const parts: string[] = []
    const eta = c.shipment.expectedAt ?? s?.expectedAt ?? null
    const arrived = s?.arrivedAt ?? null
    if (eta) parts.push(`${arrived ? 'ETA was' : 'ETA'} ${dayWords(eta, { now })}`)
    if (arrived) parts.push(`arrived ${dayWords(arrived, { now })}`)
    else if (c.shipment.status === 'IN_TRANSIT') parts.push('in transit')
    parts.push(`${c.quantityReceived} of ${c.quantityExpected} in`)
    return {
      shipmentId: c.shipment.id,
      itemId: c.itemId,
      title: supplier ? `${name} · ${supplier}` : name,
      sub: parts.join(' · '),
      toGo: Math.max(0, c.quantityExpected - c.quantityReceived),
      oldest: i === 0,
    }
  })
}

export function pickTitle(code: string, n: number): string {
  return `${code} is on ${n} open shipments`
}

// ── I44: wrong item ────────────────────────────────────────────────────────────────────────────────────────────────

export interface WrongItem {
  /** The SKU that was scanned (not on this shipment). */
  sku: string
  /** The line it was sent instead of. */
  lineId: string
  units: number
  note: string
  photoUrls: string[]
}

/** A Wrong item problem on the shipment (the discrepancy route; nothing goes into stock). */
export function wrongItemBody(w: WrongItem, line: Pick<ReceiveLine, 'id' | 'sku'>) {
  const units = whole(w.units)
  const note = w.note.trim()
  return {
    itemId: line.id,
    reasonCode: 'WRONG_ITEM',
    quantityImpact: units,
    expectedValue: line.sku,
    actualValue: w.sku,
    description: `${w.sku} sent instead of ${line.sku}: ${units} ${units === 1 ? 'unit' : 'units'}${note ? `. ${note}` : ''}`,
    photoUrls: w.photoUrls,
  }
}

export function wrongItemHeld(w: Pick<WrongItem, 'units' | 'lineId'>): string | null {
  if (!w.lineId) return 'Pick the line it was sent instead of'
  if (whole(w.units) < 1) return 'Say how many units came'
  return null
}

/** The catalogue line under the scanned SKU: "GALE Touring Jacket · Grey · L · in the catalogue, not on this PO". */
export function catalogueWords(hit: { name?: string | null; title?: string | null } | null): string {
  const name = hit?.title?.trim() || hit?.name?.trim()
  return name ? `${name} · in the catalogue, not on this PO` : 'Not in the catalogue, not on this PO'
}

// ── I45: carton mode ───────────────────────────────────────────────────────────────────────────────────────────────

export interface CartonLine {
  count: number
  hold: number
  /** The line's received total when it went into the carton: the save's seen total. */
  base: number
}

export interface Carton {
  no: number
  startedAt: number
  lines: Record<string, CartonLine>
  /** The line scanned last (Damaged puts its unit on hold). */
  lastLineId: string | null
}

export const newCarton = (no: number, now: number = Date.now()): Carton => ({ no, startedAt: now, lines: {}, lastLineId: null })

/** A scan into the carton: +1 on that line (lines stay at their booked count until the carton is saved). */
export function cartonAdd(c: Carton, line: Pick<ReceiveLine, 'id' | 'quantityReceived'>, by = 1): Carton {
  const was = c.lines[line.id] ?? { count: 0, hold: 0, base: line.quantityReceived }
  const count = Math.max(0, was.count + by)
  const lines = { ...c.lines }
  if (count === 0) delete lines[line.id]
  else lines[line.id] = { ...was, count, hold: Math.min(was.hold, count) }
  return { ...c, lines, lastLineId: count === 0 && c.lastLineId === line.id ? null : line.id }
}

/** Damaged = Hold 1 on the line scanned last; a unit not yet counted is counted. */
export function cartonDamaged(c: Carton): Carton {
  const id = c.lastLineId
  const was = id ? c.lines[id] : null
  if (!id || !was) return c
  const next = was.hold < was.count ? { ...was, hold: was.hold + 1 } : { ...was, count: was.count + 1, hold: was.hold + 1 }
  return { ...c, lines: { ...c.lines, [id]: next } }
}

export function cartonUnits(c: Carton): { units: number; lines: number } {
  const all = Object.values(c.lines)
  return { units: all.reduce((n, l) => n + l.count, 0), lines: all.length }
}

export const cartonSplit = (l: CartonLine): Split => ({ pass: Math.max(0, l.count - l.hold), hold: Math.min(l.hold, l.count), fail: 0, scrap: 0 })

/** The key of one line inside a carton save (one key per line, in one request). */
export const cartonLineKey = (key: string, lineId: string) => `${key}:${lineId}`

/** Over expected inside a carton asks first, line by line (I22): the first line still to ask about. */
export function cartonOverNext(c: Carton, lines: readonly ReceiveLine[], decided: Readonly<Record<string, OverChoice>>): { line: ReceiveLine; over: OverReceipt } | null {
  for (const [id, l] of Object.entries(c.lines)) {
    if (decided[id]) continue
    const line = lines.find((x) => x.id === id)
    const over = line ? overReceipt(line, l.base, l.count) : null
    if (line && over) return { line, over }
  }
  return null
}

/** The carton after the over-receipt answers ("put aside" ends a line at expected; the extra leave Good first). */
export function cartonApply(c: Carton, lines: readonly ReceiveLine[], decided: Readonly<Record<string, OverChoice>>): { carton: Carton; report: Array<{ line: ReceiveLine; over: OverReceipt }> } {
  const report: Array<{ line: ReceiveLine; over: OverReceipt }> = []
  const out: Record<string, CartonLine> = {}
  for (const [id, l] of Object.entries(c.lines)) {
    const line = lines.find((x) => x.id === id)
    const over = line ? overReceipt(line, l.base, l.count) : null
    const choice = decided[id]
    if (line && over && choice === 'aside') {
      const count = over.fits
      if (count > 0) out[id] = { ...l, count, hold: Math.min(l.hold, count) }
      continue
    }
    if (line && over && choice === 'report') report.push({ line, over })
    out[id] = l
  }
  return { carton: { ...c, lines: out }, report }
}

/** One request for the whole carton: every line its own receipts and key, each from the total it had when it went in. */
export function cartonBody(c: Carton, key: string, lotBin: LotBin): { items: ReceiveItemBody[] } {
  return {
    items: Object.entries(c.lines).flatMap(([id, l]) => receiveBody({ id }, l.base, cartonSplit(l), cartonLineKey(key, id), lotBin).items),
  }
}

/** The log row of a saved carton (I45 "Cartons saved": one save per carton). */
export function cartonRow(args: { key: string; at: number; shipmentId: string; carton: Carton; lines: readonly ReceiveLine[]; lotBin: LotBin; who: string | null }): SessionRow {
  const parts = Object.entries(args.carton.lines)
  const held = parts.reduce((n, [, l]) => n + Math.min(l.hold, l.count), 0)
  const units = parts.reduce((n, [, l]) => n + l.count, 0)
  const results: SessionRow['results'] = []
  if (units - held > 0) results.push({ tone: 'good', words: 'Good' })
  if (held > 0) results.push({ tone: 'warn', words: `Hold ${held}` })
  const detail = parts.map(([id, l]) => `${args.lines.find((x) => x.id === id)?.sku ?? 'a line'} × ${l.count}`).join(' · ')
  return {
    id: args.key, at: args.at, shipmentId: args.shipmentId, sku: `Carton ${args.carton.no}`, title: `Carton ${args.carton.no}`, results,
    stock: units - held || null, movementId: null, who: args.who, lot: args.lotBin.lot.trim() || null, bin: args.lotBin.bin.trim() || null,
    units, refused: null, detail, carton: true,
  }
}

// ── I46: undo the last receipt of this session ─────────────────────────────────────────────────────────────────────

export const UNDO_SPLIT_LATER = 'Coming later: undo of a receipt that was split into good + on hold + failed needs one correction per result (backend S, split undo).'
export const UNDO_CARTON_LATER = 'Coming later: a carton books several lines; undo them one by one from the shipment (Receipts › Undo last receipt).'

export interface SessionUndo {
  view: UndoView
  /** Why it cannot be undone from here; null = it can. */
  held: string | null
  body: { items: Array<Record<string, unknown>> }
  shipment: { name: string; before: number; after: number; expected: number; warehouse: string | null }
}

/**
 * Undo of the newest save of this session: the newest receipt of its shipment, booked back as a lower total through the
 * same receive route (the window's `undoOf` / `undoBody`: key `undo:<receipt id>`, the total the screen saw, 409-safe).
 * Only when that newest receipt is this session's own save.
 */
export function sessionUndo(row: SessionRow, ship: ReceiveShipment, now: number = Date.now()): SessionUndo | null {
  const view = undoOf(ship as unknown as WindowShipment, now)
  if (!view) return null
  const key = (view.receipt as { idempotencyKey?: string | null }).idempotencyKey ?? ''
  const mine = key === row.id || key.startsWith(`${row.id}:`)
  let held = view.held
  if (row.carton) held = UNDO_CARTON_LATER
  else if (row.results.length > 1) held = UNDO_SPLIT_LATER
  else if (!mine) held = 'The newest receipt of this shipment is not this save any more: someone received after it. Undo it from the shipment.'
  const before = ship.items.reduce((n, l) => n + whole(l.quantityReceived), 0)
  return {
    view, held, body: undoBody(view),
    shipment: {
      name: shipmentName(ship), before, after: before - (view.line.quantityReceived - view.after),
      expected: ship.items.reduce((n, l) => n + whole(l.quantityExpected), 0), warehouse: ship.warehouse?.code ?? null,
    },
  }
}

/** The log row of a booked undo: a correction, minus the units. */
export function undoneRow(row: SessionRow, u: SessionUndo, at: number): SessionRow {
  const units = u.view.line.quantityReceived - u.view.after
  return {
    id: `undo:${u.view.receipt.id}`, at, shipmentId: row.shipmentId, sku: row.sku, title: row.title,
    results: [{ tone: 'info', words: 'Undone' }], stock: null, movementId: null, who: row.who, lot: null, bin: null,
    units: -units, refused: null, detail: `Correction · −${units} of the ${row.sku} receipt`,
  }
}

export { lineTitle, toGo }
