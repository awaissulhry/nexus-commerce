/**
 * Outbound v2 — the words of the status tags (P1-wave1 §1b, StatusTags). Pure: Node tests import it.
 * `URGENCY_DEFS`, `urgencyOfRow`, `shipByWords`, `stockWords`, `dateTimeWords` moved here from `_queue/queueModel.ts`
 * (which re-exports them), behaviour unchanged.
 *
 *   urgencyOfRow(api) / URGENCY_DEFS   the ship-by bucket of a row: label + tone
 *   shipByWords(iso, now)              "in 5h", "2d late", "now"
 *   stockWords(row)                    Ready / Short n / Not linked
 *   shipmentStatusWords(status)        a Shipment's status (ShipmentStatusFBM): label + tone
 */
import type { Urgency } from './outboundParams'

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

// ── Urgency (ship-by) ────────────────────────────────────────────────────────────────────────────────────────────────

export type UrgencyTone = 'danger' | 'warning' | 'info' | 'neutral'

/** The queue's count key of a bucket (a key of `QueueCounts` in `_queue/queueModel.ts`). */
export type UrgencyCountKey = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'later' | 'unknown'

export interface UrgencyDef { id: Urgency; label: string; api: string; countKey: UrgencyCountKey; tone: UrgencyTone }

export const URGENCY_DEFS: readonly UrgencyDef[] = [
  { id: 'overdue', label: 'Overdue', api: 'OVERDUE', countKey: 'overdue', tone: 'danger' },
  { id: 'today', label: 'Due today', api: 'TODAY', countKey: 'today', tone: 'warning' },
  { id: 'tomorrow', label: 'Due tomorrow', api: 'TOMORROW', countKey: 'tomorrow', tone: 'info' },
  { id: 'this-week', label: 'This week', api: 'THIS_WEEK', countKey: 'thisWeek', tone: 'neutral' },
  { id: 'later', label: 'Later', api: 'LATER', countKey: 'later', tone: 'neutral' },
  { id: 'unknown', label: 'No ship-by date', api: 'UNKNOWN', countKey: 'unknown', tone: 'neutral' },
]

/** The API's urgency of a row (`THIS_WEEK`) → its definition; an unknown value is "No ship-by date". */
export function urgencyOfRow(api: string): UrgencyDef {
  return URGENCY_DEFS.find((d) => d.api === api) ?? URGENCY_DEFS[URGENCY_DEFS.length - 1]
}

/** "in 5h", "2d late", "now"; past two weeks the date. */
export function shipByWords(iso: string | null, now: number): string {
  if (!iso) return 'No date'
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return 'No date'
  const hours = (t - now) / 3_600_000
  if (Math.abs(hours) < 1) return 'now'
  if (hours < 0) return -hours < 24 ? `${Math.round(-hours)}h late` : `${Math.round(-hours / 24)}d late`
  if (hours < 24) return `in ${Math.round(hours)}h`
  if (hours < 24 * 14) return `in ${Math.round(hours / 24)}d`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

/** "Wed 9 Dec 14:05" in the viewer's clock, or ''. */
export function dateTimeWords(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`
}

// ── Stock ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type StockState = 'READY' | 'SHORT'

export interface ShortLine { sku: string; productId?: string | null; need: number; have: number; reason: 'SHORT' | 'UNLINKED' }

export interface StockInput { stockState: StockState; shortUnits?: number; shortLines: readonly ShortLine[] }

/** The stock chip: Ready, or Short n (n = the units missing; a line with no product link counts its units). */
export function stockWords(row: StockInput): { tone: 'success' | 'warning'; label: string; detail: string } {
  if (row.stockState === 'READY') return { tone: 'success', label: 'Ready', detail: 'Stock covers every line' }
  const unlinked = row.shortLines.filter((l) => l.reason === 'UNLINKED').length
  const units = row.shortUnits || row.shortLines.reduce((n, l) => n + Math.max(0, l.need - l.have), 0)
  const parts = row.shortLines.slice(0, 3).map((l) => (l.reason === 'UNLINKED' ? `${l.sku}: no product linked` : `${l.sku}: need ${l.need}, have ${l.have}`))
  if (row.shortLines.length > 3) parts.push(`+${row.shortLines.length - 3} more`)
  return {
    tone: 'warning',
    label: units > 0 ? `Short ${units}` : unlinked > 0 ? 'Not linked' : 'Short',
    detail: parts.join(' · ') || 'Stock does not cover every line',
  }
}

// ── Shipment status (Prisma enum ShipmentStatusFBM) ─────────────────────────────────────────────────────────────────

export type ShipmentStatus =
  | 'DRAFT' | 'READY_TO_PICK' | 'PICKED' | 'PACKED' | 'LABEL_PRINTED' | 'SHIPPED' | 'IN_TRANSIT' | 'DELIVERED'
  | 'CANCELLED' | 'RETURNED' | 'ON_HOLD'

/** Tones as the Shipments page draws them today (ShipmentsClient STATUS_TONE; 'default' → 'neutral'). */
const SHIPMENT_STATUS: Record<ShipmentStatus, { label: string; tone: StatusTone }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  READY_TO_PICK: { label: 'Ready to pick', tone: 'info' },
  PICKED: { label: 'Picked', tone: 'info' },
  PACKED: { label: 'Packed', tone: 'info' },
  LABEL_PRINTED: { label: 'Label printed', tone: 'warning' },
  SHIPPED: { label: 'Shipped', tone: 'success' },
  IN_TRANSIT: { label: 'In transit', tone: 'success' },
  DELIVERED: { label: 'Delivered', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  RETURNED: { label: 'Returned', tone: 'danger' },
  ON_HOLD: { label: 'On hold', tone: 'warning' },
}

export const SHIPMENT_STATUSES = Object.keys(SHIPMENT_STATUS) as ShipmentStatus[]

/** A Shipment's status → its words and tone. An unknown status shows as itself, in sentence case, neutral. */
export function shipmentStatusWords(status: ShipmentStatus | string): { label: string; tone: StatusTone } {
  const known = SHIPMENT_STATUS[status as ShipmentStatus]
  if (known) return known
  const words = String(status || 'Unknown').replace(/_/g, ' ').toLowerCase()
  return { label: words.charAt(0).toUpperCase() + words.slice(1), tone: 'neutral' }
}
