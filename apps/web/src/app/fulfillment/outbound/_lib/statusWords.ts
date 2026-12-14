/**
 * Outbound v2 — the words of the status tags (P1-wave1 §1b, StatusTags). Pure: Node tests import it.
 * `URGENCY_DEFS`, `urgencyOfRow`, `shipByWords`, `stockWords` moved here from `_queue/queueModel.ts` (which re-exports
 * them). Tones come from the ONE map (`_ui/statusTone.ts`, R4); dates from `whenWords.ts` (R5).
 *
 *   urgencyOfRow(api) / URGENCY_DEFS   the ship-by bucket of a row: label + tone
 *   shipByWords(iso, now)              "in 5 h", "Late 3 d", "now" (R-V2)
 *   stockWords(row)                    Ready / Short n / Not linked
 *   shipmentStatusWords(status)        a Shipment's status (ShipmentStatusFBM): label + tone
 */
import { statusTone, type StatusTone } from '../../_ui/statusTone'
import type { Urgency } from './outboundParams'
import { durationWords, lateWords } from '../../_lib/ageWords'
import { dayWords } from '../../_lib/whenWords'

export type { StatusTone }

// ── Urgency (ship-by) ────────────────────────────────────────────────────────────────────────────────────────────────

export type UrgencyTone = 'danger' | 'warning' | 'info' | 'neutral'

/** The queue's count key of a bucket (a key of `QueueCounts` in `_queue/queueModel.ts`). */
export type UrgencyCountKey = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'later' | 'unknown'

export interface UrgencyDef { id: Urgency; label: string; api: string; countKey: UrgencyCountKey; tone: UrgencyTone }

const urgency = (id: Urgency, label: string, api: string, countKey: UrgencyCountKey): UrgencyDef =>
  ({ id, label, api, countKey, tone: statusTone(label) as UrgencyTone })

export const URGENCY_DEFS: readonly UrgencyDef[] = [
  urgency('overdue', 'Overdue', 'OVERDUE', 'overdue'),
  urgency('today', 'Due today', 'TODAY', 'today'),
  urgency('tomorrow', 'Due tomorrow', 'TOMORROW', 'tomorrow'),
  urgency('this-week', 'This week', 'THIS_WEEK', 'thisWeek'),
  urgency('later', 'Later', 'LATER', 'later'),
  urgency('unknown', 'No ship-by date', 'UNKNOWN', 'unknown'),
]

/** The API's urgency of a row (`THIS_WEEK`) → its definition; an unknown value is "No ship-by date". */
export function urgencyOfRow(api: string): UrgencyDef {
  return URGENCY_DEFS.find((d) => d.api === api) ?? URGENCY_DEFS[URGENCY_DEFS.length - 1]
}

/** "in 5 h", "Late 3 d", "now"; past two weeks the date. */
export function shipByWords(iso: string | null, now: number): string {
  if (!iso) return 'No date'
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return 'No date'
  const hours = (t - now) / 3_600_000
  if (Math.abs(hours) < 1) return 'now'
  // R-V2 (`ageWords`): hours under 48 h, whole days from 48 h, a space before the unit.
  if (hours < 0) return lateWords(-hours)
  if (hours < 24 * 14) return `in ${durationWords(hours)}`
  return dayWords(iso, { now })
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

/** A Shipment's status in words; the tone is the word's (R4). */
const SHIPMENT_STATUS: Record<ShipmentStatus, string> = {
  DRAFT: 'Draft', READY_TO_PICK: 'Ready to pick', PICKED: 'Picked', PACKED: 'Packed', LABEL_PRINTED: 'Label printed',
  SHIPPED: 'Shipped', IN_TRANSIT: 'In transit', DELIVERED: 'Delivered', CANCELLED: 'Cancelled', RETURNED: 'Returned',
  ON_HOLD: 'On hold',
}

export const SHIPMENT_STATUSES = Object.keys(SHIPMENT_STATUS) as ShipmentStatus[]

/** A Shipment's status → its words and tone. An unknown status shows as itself, in sentence case, neutral. */
export function shipmentStatusWords(status: ShipmentStatus | string): { label: string; tone: StatusTone } {
  const known = SHIPMENT_STATUS[status as ShipmentStatus]
  const words = String(status || 'Unknown').replace(/_/g, ' ').toLowerCase()
  const label = known ?? words.charAt(0).toUpperCase() + words.slice(1)
  return { label, tone: known ? statusTone(label) : 'neutral' }
}
