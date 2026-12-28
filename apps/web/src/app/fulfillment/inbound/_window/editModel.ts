/**
 * ISR v2 IN-4 — the window's own changes to a shipment: Edit details (board I41EditDetails), Cancel (I10CancelConfirm)
 * and Move to trash / Restore (the More menu). Pure: what each may do, the words, and the requests.
 *
 *   Edit details  PATCH /fulfillment/inbound/:id               reference, ASN, ETA, carrier, tracking, own link, notes;
 *                                                              the supplier too, when the shipment has no PO
 *                 PATCH /fulfillment/inbound/:id/items/:itemId  expected quantity per line (BELOW_RECEIVED, OVER_PO)
 *                 PATCH /fulfillment/inbound/:id/compliance     lot and expiry per line
 *                 Each takes the version the screen showed and answers the next one, so the steps chain; a 409
 *                 VERSION_MOVED / NOT_EDITABLE is the window's one banner, BELOW_RECEIVED / OVER_PO sit under the line.
 *   Cancel        POST /fulfillment/inbound/:id/transition { status: CANCELLED }; a shipment that received units goes to
 *                 Close short instead (I10 "When units were already received").
 *   Trash         POST /fulfillment/inbound/bulk-soft-delete | bulk-restore { ids: [id] }; a shipment with receipts is
 *                 refused (HAS_RECEIPTS) and keeps its record.
 */
import { dayToIso } from '../_create/createModel'
import type { WindowLine, WindowShipment } from './windowModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const received = (s: Pick<WindowShipment, 'items'>) => s.items.reduce((n, l) => n + Math.max(0, l.quantityReceived ?? 0), 0)
const expected = (s: Pick<WindowShipment, 'items'>) => s.items.reduce((n, l) => n + Math.max(0, l.quantityExpected ?? 0), 0)

// ── Who may do what ──

const SHUT = new Set(['CLOSED', 'CANCELLED'])
/** The manual moves to CANCELLED the server allows (inbound.service ALLOWED_MANUAL_TRANSITIONS). */
const CANCELLABLE = new Set(['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'])

export const EDIT_SHUT = "Closed shipments can't be edited."
export const IN_TRASH = 'In Trash. Restore it first.'

/** Why Edit details is held (besides the right and a write in flight), or null. */
export function editHeldOf(s: Pick<WindowShipment, 'status' | 'deletedAt'>): string | null {
  if (s.deletedAt) return IN_TRASH
  if (SHUT.has(s.status)) return s.status === 'CANCELLED' ? "Cancelled shipments can't be edited." : EDIT_SHUT
  return null
}

/** Why Cancel… is held in the menu, or null. Units received → Close short (I10). */
export function cancelHeldOf(s: Pick<WindowShipment, 'status' | 'deletedAt' | 'items'>, name: string): string | null {
  if (s.deletedAt) return IN_TRASH
  if (s.status === 'CANCELLED') return 'Already cancelled.'
  if (!CANCELLABLE.has(s.status)) return SHUT.has(s.status) ? 'Closed: nothing is expected any more.' : 'Received in full: close it instead.'
  const n = received(s)
  if (n > 0) return `${name} received ${plural(n, 'unit')}. Close it short instead.`
  return null
}

/** A shipment Cancel would take but that received units: the dialog sends it to Close short (I10). */
export function cancelGoesToCloseShort(s: Pick<WindowShipment, 'status' | 'deletedAt' | 'items'>): boolean {
  return !s.deletedAt && CANCELLABLE.has(s.status) && received(s) > 0
}

/** Why Move to trash… is held, or null (fix B9: a shipment that received units keeps its record). */
export function trashHeldOf(s: Pick<WindowShipment, 'deletedAt' | 'items'>): string | null {
  if (s.deletedAt) return 'Already in Trash.'
  const n = received(s)
  if (n > 0) return `It received ${plural(n, 'unit')}, so it keeps its record: its receipts back stock movements.`
  return null
}

// ── Cancel (I10) ──

export const CANCEL_REASONS = [
  'Supplier cancelled the delivery',
  'Ordered by mistake',
  'Replaced by another shipment',
  'Goods no longer needed',
  'Other',
] as const

/** Close short… in the window footer (I12, IN-9): it opens THE Close short dialog (`_closeShort`), which says any refusal. */
export function closeShortShown(s: Pick<WindowShipment, 'status' | 'deletedAt' | 'items' | 'type'>): boolean {
  return !s.deletedAt && s.type !== 'FBA' && ['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED', 'RECEIVED', 'RECONCILED'].includes(s.status) && received(s) > 0
}

export function cancelWords(s: Pick<WindowShipment, 'items' | 'purchaseOrderId' | 'purchaseOrder'>): string {
  const units = expected(s)
  const po = s.purchaseOrderId || s.purchaseOrder
  const again = po ? 'This cannot be undone: to expect them again, the purchase order is sent again.' : 'This cannot be undone: to expect them again, make a new inbound.'
  return `Nothing was received, so stock does not change. ${plural(units, 'unit')} ${units === 1 ? 'is' : 'are'} no longer expected here. ${again}`
}

// ── Edit details (I41) ──

export const DETAIL_KEYS = ['reference', 'asnNumber', 'expectedAt', 'carrierCode', 'trackingNumber', 'trackingUrl', 'notes', 'supplierId'] as const
export type DetailKey = (typeof DETAIL_KEYS)[number]

export interface EditDraft {
  details: Record<DetailKey, string>
  /** Line id → as typed. */
  qty: Record<string, string>
  lot: Record<string, string>
  /** yyyy-mm-dd or ''. */
  expiry: Record<string, string>
}

type EditShipment = WindowShipment & Partial<Record<'asnNumber' | 'notes' | 'trackingUrl', string | null>>

/** The supplier can be named here only when no order names it; null: it can. The words stand under the field. */
export function supplierFixed(s: Pick<WindowShipment, 'type' | 'purchaseOrder' | 'purchaseOrderId'>): string | null {
  if (s.purchaseOrderId || s.purchaseOrder) return 'From the purchase order'
  return s.type === 'SUPPLIER' ? null : 'We make it ourselves'
}

/** The calendar day of an ISO time on this computer ('' when none), as the lists show it ("Fri 5 Dec"). */
export function dayOf(iso: string | null | undefined): string {
  if (!iso) return ''
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`
}

export function editDraftOf(s: EditShipment): EditDraft {
  const details: EditDraft['details'] = {
    reference: s.reference ?? '', asnNumber: s.asnNumber ?? '', expectedAt: dayOf(s.expectedAt), carrierCode: s.carrierCode ?? '',
    trackingNumber: s.trackingNumber ?? '', trackingUrl: s.trackingUrl ?? '', notes: s.notes ?? '', supplierId: s.supplier?.id ?? '',
  }
  const qty: Record<string, string> = {}
  const lot: Record<string, string> = {}
  const expiry: Record<string, string> = {}
  for (const l of s.items) {
    qty[l.id] = String(l.quantityExpected)
    lot[l.id] = l.lotNumber ?? ''
    expiry[l.id] = dayOf(l.expiryDate)
  }
  return { details, qty, lot, expiry }
}

export interface EditPlan {
  /** The changed detail fields ('' sent as null: the route clears it). */
  details: Partial<Record<DetailKey, string | null>> | null
  qty: Array<{ itemId: string; sku: string; from: number; to: number }>
  compliance: Array<{ id: string; lotNumber?: string | null; expiryDate?: string | null }>
}

export type EditErrors = Record<string, string>

const MAX: Partial<Record<DetailKey, number>> = { notes: 2000, trackingUrl: 500 }

/** What changed against the version the dialog was opened at, and the problems that stop a save (by field / line). */
export function editPlanOf(base: EditShipment, d: EditDraft): { plan: EditPlan; changes: number; errors: EditErrors } {
  const was = editDraftOf(base)
  const errors: EditErrors = {}
  const details: Partial<Record<DetailKey, string | null>> = {}
  for (const k of DETAIL_KEYS) {
    const now = d.details[k].trim()
    if (now === was.details[k].trim()) continue
    if (now.length > (MAX[k] ?? 120)) errors[k] = `At most ${MAX[k] ?? 120} characters.`
    if (k === 'trackingUrl' && now && !/^https?:\/\/\S+$/i.test(now)) errors[k] = 'A web link that starts with https://'
    details[k] = now === '' ? null : k === 'expectedAt' ? dayToIso(now) : now
  }
  const qty: EditPlan['qty'] = []
  const compliance: EditPlan['compliance'] = []
  for (const l of base.items) {
    const typed = (d.qty[l.id] ?? '').trim()
    if (typed !== String(l.quantityExpected)) {
      if (!/^\d+$/.test(typed)) errors[`qty:${l.id}`] = 'A whole number from 0.'
      else if (Number(typed) < l.quantityReceived) errors[`qty:${l.id}`] = `Can't be below the ${l.quantityReceived} already received.`
      else qty.push({ itemId: l.id, sku: l.sku, from: l.quantityExpected, to: Number(typed) })
    }
    const row: EditPlan['compliance'][number] = { id: l.id }
    const lot = (d.lot[l.id] ?? '').trim()
    if (lot !== was.lot[l.id].trim()) {
      if (lot.length > 120) errors[`lot:${l.id}`] = 'At most 120 characters.'
      row.lotNumber = lot || null
    }
    const exp = d.expiry[l.id] ?? ''
    if (exp !== was.expiry[l.id]) row.expiryDate = exp ? dayToIso(exp) : null
    if ('lotNumber' in row || 'expiryDate' in row) compliance.push(row)
  }
  const plan: EditPlan = { details: Object.keys(details).length ? details : null, qty, compliance }
  const changes = Object.keys(details).length + qty.length + compliance.length
  return { plan, changes, errors }
}

/** "2 quantities need a look" / "1 field needs a look". */
export function editProblemsWords(errors: EditErrors): string | null {
  const keys = Object.keys(errors)
  if (!keys.length) return null
  const qty = keys.filter((k) => k.startsWith('qty:')).length
  if (qty === keys.length) return `${plural(qty, 'quantity', 'quantities')} need${qty === 1 ? 's' : ''} a look`
  return `${plural(keys.length, 'field')} need${keys.length === 1 ? 's' : ''} a look`
}

/** One request of a save, run in order; `body(v)` takes the version the last step answered. */
export interface EditStep { key: string; method: 'PATCH'; path: string; body: (version: number) => Record<string, unknown>; itemId?: string }

export function editSteps(shipmentId: string, plan: EditPlan): EditStep[] {
  const id = encodeURIComponent(shipmentId)
  const steps: EditStep[] = []
  if (plan.details) {
    const details = plan.details
    steps.push({ key: 'details', method: 'PATCH', path: `/fulfillment/inbound/${id}`, body: (v) => ({ expectedVersion: v, ...details }) })
  }
  for (const q of plan.qty) {
    steps.push({ key: `qty:${q.itemId}`, method: 'PATCH', path: `/fulfillment/inbound/${id}/items/${encodeURIComponent(q.itemId)}`, itemId: q.itemId, body: (v) => ({ expectedVersion: v, quantityExpected: q.to }) })
  }
  if (plan.compliance.length) {
    const items = plan.compliance
    steps.push({ key: 'compliance', method: 'PATCH', path: `/fulfillment/inbound/${id}/compliance`, body: (v) => ({ expectedVersion: v, items }) })
  }
  return steps
}

/** The version a step answered ({ version } on all three routes); null when the answer has none. */
export function versionOf(body: unknown): number | null {
  const v = body && typeof body === 'object' ? (body as { version?: unknown }).version : null
  return typeof v === 'number' && Number.isInteger(v) ? v : null
}

/** A line's own refusal (it stays under the line, not in the window's banner). */
export const LINE_CODES = new Set(['BELOW_RECEIVED', 'OVER_PO'])

/** "Saved: reference, ETA and 2 expected quantities." */
export function editSavedWords(plan: EditPlan): string {
  const parts: string[] = []
  if (plan.details) {
    const names: Record<DetailKey, string> = { reference: 'reference', asnNumber: 'ASN number', expectedAt: 'ETA', carrierCode: 'carrier', trackingNumber: 'tracking number', trackingUrl: 'tracking link', notes: 'notes', supplierId: 'supplier' }
    parts.push(...Object.keys(plan.details).map((k) => names[k as DetailKey]))
  }
  if (plan.qty.length) parts.push(plural(plan.qty.length, 'expected quantity', 'expected quantities'))
  if (plan.compliance.length) parts.push(`lot or expiry of ${plural(plan.compliance.length, 'line')}`)
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? 'nothing'
  return `Saved: ${list}.`
}

/** "1 of 3 changes was saved before that." (a 409 in the middle of a save). */
export function partWords(done: number, total: number): string {
  if (done <= 0) return 'Nothing was saved.'
  return `${done} of ${total} changes ${done === 1 ? 'was' : 'were'} saved before that; your typing is kept.`
}

/** The PO's ordered quantity of a line; a line that did not come from a PO line has none. */
export function poQty(line: Pick<WindowLine, 'poLine'>): { words: string; title: string } {
  return line.poLine ? { words: String(line.poLine.quantityOrdered), title: 'Ordered on the PO' } : { words: '—', title: 'This line is not from a PO line' }
}
