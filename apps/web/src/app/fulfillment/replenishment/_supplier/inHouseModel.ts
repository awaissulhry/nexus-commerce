/**
 * ISR v2 RE-4 — By supplier › Made in house (board R09), pure. No React: the tests import it in Node.
 *
 *   toMake(rows, orders)        the made SKUs that need stock, with the open work order that already covers them
 *   workOrderRows(orders, rows) GET /fulfillment/work-orders as rows: ref, product (from the work order
 *                               read, else the suggestions), status words + tone, made, where it came from ("from suggestion · 14 Dec")
 *   makePlaces · completePlan   what "Complete…" books: how many, where, and what lies there then (or why it is held)
 *   completeWords               the answer to Complete, in words
 *   woPressGate                 one Plan press at a time per product: the route has no Idempotency-Key, so a second
 *                               press while the first runs sends nothing (a double click makes one work order)
 */
import { supplySeverity } from '@nexus/shared/supply-status'
import { waitsForOrder } from '../_lib/dismissed'
import type { SuggestionRow } from '../_suggestions/suggestionsModel'
import { levelOf } from '../_suggestions/supplyModel'

export interface WorkOrder {
  id: string
  productId: string
  quantity: number
  status: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | string
  createdAt: string
  completedAt?: string | null
  notes?: string | null
  /** The product it makes, also when it left Replenishment; null = the product is gone. */
  product?: { sku: string; name: string | null; thumbnailUrl: string | null } | null
}

export function workOrdersFrom(body: unknown): WorkOrder[] | null {
  const b = body as { items?: unknown } | null
  if (!b || !Array.isArray(b.items)) return null
  return (b.items as WorkOrder[]).filter(w => w && typeof w.id === 'string')
}

/** "WO-0042" — the same short reference the bulk draft's result uses. */
export const woRef = (id: string): string => `WO-${id.slice(-4).toUpperCase()}`

export const isOpen = (w: Pick<WorkOrder, 'status'>): boolean => w.status === 'PLANNED' || w.status === 'IN_PROGRESS'

export const WO_STATUS: Record<string, { words: string; tone: 'info' | 'warning' | 'success' | 'neutral' }> = {
  PLANNED: { words: 'Planned', tone: 'info' },
  IN_PROGRESS: { words: 'In progress', tone: 'warning' },
  COMPLETED: { words: 'Done', tone: 'success' },
  CANCELLED: { words: 'Cancelled', tone: 'neutral' },
}

export const statusOf = (w: Pick<WorkOrder, 'status'>) => WO_STATUS[w.status] ?? { words: w.status, tone: 'neutral' as const }

export interface MakeRow {
  row: SuggestionRow
  /** The open work order that already covers this SKU (the row then says "WO-0042 planned"). */
  open: WorkOrder | null
}

/** The made SKUs that need stock, worst supply status first. */
export function toMake(rows: readonly SuggestionRow[], orders: readonly WorkOrder[] | null): MakeRow[] {
  return rows
    .filter(r => r.isManufactured && waitsForOrder(r))
    .sort((a, b) => supplySeverity(levelOf(a)) - supplySeverity(levelOf(b)) || (a.daysOfStockLeft ?? 1e9) - (b.daysOfStockLeft ?? 1e9) || a.sku.localeCompare(b.sku))
    .map(row => ({ row, open: (orders ?? []).find(w => w.productId === row.productId && isOpen(w)) ?? null }))
}

const day = (iso: string | null | undefined) => {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' }).format(d)
}

/** Where a work order came from: a suggestion (the notes Nexus writes from Replenishment) or a person by hand. */
export function sourceWords(w: Pick<WorkOrder, 'notes' | 'createdAt'>): string {
  const from = /suggestion/i.test(w.notes ?? '')
  const at = day(w.createdAt)
  return from ? `from suggestion${at ? ` · ${at}` : ''}` : 'by hand'
}

export interface WorkOrderRow {
  wo: WorkOrder
  ref: string
  sku: string | null
  name: string | null
  thumbnailUrl: string | null
  status: { words: string; tone: 'info' | 'warning' | 'success' | 'neutral' }
  /** "60 of 60" when done; "planned 120" while open (Nexus does not count units made before Complete). */
  made: string
  /** 0–100 for the bar: 100 when done, else 0. */
  madePct: number
  source: string
  /** "Booked 4 Dec · +60" for a done one. */
  booked: string | null
}

/** The work orders as rows: open first (newest first), then done (newest first). */
export function workOrderRows(orders: readonly WorkOrder[], rows: readonly SuggestionRow[]): WorkOrderRow[] {
  const byId = new Map(rows.map(r => [r.productId, r]))
  return orders
    .slice()
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(wo => {
      const r = byId.get(wo.productId) ?? null
      const done = wo.status === 'COMPLETED'
      return {
        wo, ref: woRef(wo.id), sku: wo.product?.sku ?? r?.sku ?? null, name: wo.product?.name ?? r?.name ?? null,
        thumbnailUrl: wo.product?.thumbnailUrl ?? r?.thumbnailUrl ?? r?.parentThumbnailUrl ?? null,
        status: statusOf(wo),
        made: done ? `${wo.quantity} of ${wo.quantity}` : `planned ${wo.quantity}`,
        madePct: done ? 100 : 0,
        source: sourceWords(wo),
        booked: done ? `Booked ${day(wo.completedAt) ?? '—'} · +${wo.quantity}` : null,
      }
    })
}

/** The work orders the list shows: open ones, and those done or cancelled in the last 30 days (R09 "Open + done 30 d"). */
export function recentOrders(orders: readonly WorkOrder[], now: number = Date.now()): WorkOrder[] {
  const since = now - 30 * 86_400_000
  return orders.filter(w => isOpen(w) || Date.parse(w.completedAt ?? w.createdAt) >= since)
}

/** The body of POST /fulfillment/work-orders for one made SKU (its recommendation is marked ACTED, RP-1e). */
export function planRequest(row: Pick<SuggestionRow, 'productId' | 'reorderQuantity' | 'recommendationId'>, qty: number = row.reorderQuantity, note?: string): { productId: string; quantity: number; notes: string; recommendationId?: string } {
  return {
    productId: row.productId,
    quantity: Math.max(1, Math.round(qty)),
    notes: note?.trim() || 'Replenishment suggestion',
    ...(row.recommendationId ? { recommendationId: row.recommendationId } : {}),
  }
}

/**
 * One press at a time per product. The work-order route takes no Idempotency-Key, so this client guard is what keeps a
 * double click from making two work orders: a press for a product whose press is still running is refused.
 */
export function woPressGate() {
  const running = new Set<string>()
  return {
    start(productId: string): boolean {
      if (running.has(productId)) return false
      running.add(productId)
      return true
    },
    end(productId: string) { running.delete(productId) },
    busy: (productId: string) => running.has(productId),
  }
}

/** The answer to a Plan press, in words. */
export function planWords(sku: string, qty: number, status: number | null, body: { id?: string; error?: string } | null): { ok: boolean; text: string } {
  if (status == null) return { ok: false, text: `Not sure if the work order for ${sku} was made: Nexus did not answer. Look at the list below before you press again.` }
  if (status < 200 || status >= 300 || !body?.id) return { ok: false, text: body?.error?.trim() || `Nexus answered ${status}. No work order was made.` }
  return { ok: true, text: `Work order ${woRef(body.id)} planned: ${qty} × ${sku}.` }
}

// ── Complete: the pieces are made and go into the stock (POST /fulfillment/work-orders/:id/complete) ────────────────

export interface MakePlace { id: string; code: string; name: string; isDefault: boolean }
/** From GET /fulfillment/work-orders: the own warehouses that are switched on, and what lies there per product (`onHand`). */
export interface MakePlaces { places: MakePlace[]; onHand: Record<string, Record<string, number>> }

export function makePlacesFrom(body: unknown): MakePlaces | null {
  const b = body as { places?: unknown; onHand?: unknown } | null
  if (!b || !Array.isArray(b.places)) return null
  return { places: (b.places as MakePlace[]).filter(p => p && typeof p.id === 'string'), onHand: (b.onHand as MakePlaces['onHand']) ?? {} }
}

/** The place the dialog starts with: the default warehouse, or the only one. Two without a default: a person picks. */
export const firstPlace = (places: readonly MakePlace[]): string => places.find(p => p.isDefault)?.id ?? (places.length === 1 ? places[0]!.id : '')

/** A whole number of pieces, 0 or more; null = not a number of pieces. */
export const parsePieces = (text: string): number | null => (/^\d{1,7}$/.test(text.trim()) ? Number(text.trim()) : null)

const pieces = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'piece' : 'pieces'}`

export interface CompletePlan {
  /** What changes in the stock: "IT-MAIN: 12 now → 130 after". */
  title: string
  /** What the press does, said before it. */
  words: string
  button: string
  held: string | null
}

export function completePlan(wo: Pick<WorkOrder, 'productId' | 'quantity'>, made: string, placeId: string, at: MakePlaces | null): CompletePlan {
  const n = parsePieces(made)
  if (n === null) return { title: 'How many are made?', words: 'Type a whole number, 0 or more.', button: 'Book', held: 'Type how many pieces are made' }
  if (n === 0) return { title: 'No stock moves', words: 'The order is closed with 0 pieces made.', button: 'Close with 0 pieces', held: null }
  const button = `Book ${pieces(n)}`
  if (!at) return { title: 'Reading the warehouses…', words: `${pieces(n)} go into the warehouse you pick.`, button, held: 'Reading the warehouses…' }
  if (!at.places.length) return { title: 'No warehouse of your own is switched on', words: 'Add one, or switch one on, on Stock › Locations.', button, held: 'No warehouse to book into' }
  const place = at.places.find(p => p.id === placeId)
  if (!place) return { title: 'Where do they go?', words: 'Pick a warehouse.', button, held: 'Pick a warehouse' }
  const now = at.onHand[wo.productId]?.[place.id] ?? 0
  const off = n === wo.quantity ? 'as planned' : n < wo.quantity ? `${(wo.quantity - n).toLocaleString('en-GB')} fewer than planned` : `${(n - wo.quantity).toLocaleString('en-GB')} more than planned`
  return {
    title: `${place.code}: ${now.toLocaleString('en-GB')} now → ${(now + n).toLocaleString('en-GB')} after`,
    words: `The order is done with ${pieces(n)}, ${off}.`,
    button, held: null,
  }
}

/** The person's note goes behind the one the order has: "Replenishment suggestion" says where it came from. */
export const withNote = (old: string | null | undefined, note: string): string => [old?.trim(), note.trim()].filter(Boolean).join(' · ')

/** The answer to Complete. `done` = the order is closed (by this press or by another); `sure` = Nexus answered. */
export function completeWords(ref: string, sku: string | null, n: number, place: string | null, status: number | null, body: { error?: string; code?: string } | null): { ok: boolean; done: boolean; sure: boolean; text: string } {
  if (status == null || status === 502 || status === 503 || status === 504) return { ok: false, done: false, sure: false, text: `Nexus did not answer: ${ref} is booked or not. Press again: an order that is done is never booked twice.` }
  if (status === 403) return { ok: false, done: false, sure: true, text: 'You do not have the right to book stock. Nothing was booked.' }
  if (status < 200 || status >= 300) return { ok: false, done: body?.code === 'WORK_ORDER_DONE' || body?.code === 'WORK_ORDER_CANCELLED', sure: true, text: body?.error?.trim() || `Nexus answered ${status}. Nothing was booked.` }
  return { ok: true, done: true, sure: true, text: n > 0 ? `${ref} is done: ${n.toLocaleString('en-GB')} × ${sku ?? 'the product'} booked into ${place ?? 'the warehouse'}.` : `${ref} is closed with 0 pieces. No stock moved.` }
}
