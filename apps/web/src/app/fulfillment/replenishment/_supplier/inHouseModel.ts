/**
 * ISR v2 RE-4 — By supplier › Made in house (board R09), pure. No React: the tests import it in Node.
 *
 *   toMake(rows, orders)        the made SKUs that need stock, with the open work order that already covers them
 *   workOrderRows(orders, rows) GET /fulfillment/work-orders as rows: ref, product (from the work order
 *                               read, else the suggestions), status words + tone, made, where it came from ("from suggestion · 14 Dec")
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
