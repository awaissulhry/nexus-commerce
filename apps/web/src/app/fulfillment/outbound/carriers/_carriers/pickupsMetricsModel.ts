/**
 * The carrier window's Pickups tab (board O31bCarrierPickups) and Metrics tab (board O31cCarrierMetrics), as pure
 * functions (no React): the rows of GET /fulfillment/carriers/:code/pickups, the cancel's words and answers, and the
 * tiles of GET /fulfillment/carriers/:code/metrics (live, or the nightly kept numbers with `_cache`).
 */
import { commandConflict, keepsKey } from '@/lib/command-key'
import { daysWords, type PickupWarehouse } from './pickupForm'
import { eur, ordersFromWords, whenWords, type TagTone } from './carrierWindowModel'

// ── Pickups ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A PickupSchedule row as GET …/pickups answers it. */
export interface Pickup {
  id: string
  warehouseId: string | null
  isRecurring: boolean
  daysOfWeek: number | null
  scheduledFor: string | null
  windowStart: string | null
  windowEnd: string | null
  notes: string | null
  externalRef: string | null
  /** ACTIVE · CANCELLATION_REQUESTED (Sendcloud Support is still asking the carrier) · CANCELLED. */
  status: string
  lastDispatchAt: string | null
  lastDispatchErr: string | null
  createdAt: string
}

/** Still there to cancel: booked, or a cancel Sendcloud Support has not answered yet. */
export const isOpenPickup = (p: Pick<Pickup, 'status'>) => p.status === 'ACTIVE' || p.status === 'CANCELLATION_REQUESTED'

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Thu 10 Dec" (+ the year when not this one): the pickup's day, stored as midnight UTC of the day picked. */
export function pickupDay(iso: string, now: number): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return '—'
  const year = at.getUTCFullYear() === new Date(now).getFullYear() ? '' : ` ${at.getUTCFullYear()}`
  return `${WEEKDAY[at.getUTCDay()]} ${at.getUTCDate()} ${MONTH[at.getUTCMonth()]}${year}`
}

export interface PickupRow {
  id: string
  /** "Every Mon–Fri" · "Once · Thu 10 Dec". */
  when: string
  /** "16:00–18:00" · "From 16:00" · "Carrier's window". */
  time: string
  warehouse: string
  status: { label: string; tone: TagTone }
  /** Sendcloud's pickup id, or what stands in for it. */
  ref: string
  refMono: boolean
  /** The last dispatch or the last error, in a sentence. */
  last: string
  lastFailed: boolean
  open: boolean
  recurring: boolean
}

function timeWords(p: Pick<Pickup, 'windowStart' | 'windowEnd'>): string {
  if (p.windowStart && p.windowEnd) return `${p.windowStart}–${p.windowEnd}`
  if (p.windowStart) return `From ${p.windowStart}`
  if (p.windowEnd) return `Until ${p.windowEnd}`
  return 'Carrier\'s window'
}

function statusOf(p: Pickup): { label: string; tone: TagTone } {
  if (p.status === 'CANCELLATION_REQUESTED') return { label: 'Cancelling', tone: 'warning' }
  if (p.status === 'CANCELLED') return { label: 'Cancelled', tone: 'neutral' }
  if (p.status !== 'ACTIVE') return { label: p.status, tone: 'neutral' }
  if (p.isRecurring) return { label: 'Active', tone: 'success' }
  return p.externalRef ? { label: 'Booked', tone: 'info' } : { label: 'Not booked', tone: 'warning' }
}

export function pickupRows(pickups: readonly Pickup[], warehouses: readonly PickupWarehouse[], now: number): PickupRow[] {
  const rows = pickups.map((p): PickupRow => {
    const w = p.warehouseId ? warehouses.find((x) => x.id === p.warehouseId) : null
    const sent = p.lastDispatchAt ? whenWords(p.lastDispatchAt, now) : null
    const last = p.lastDispatchErr
      ? p.lastDispatchErr
      : p.status === 'CANCELLATION_REQUESTED' ? 'Sendcloud Support is cancelling it with the carrier'
        : p.isRecurring
          ? (sent ? `Booked by the daily job ${sent}` : 'The daily job books it at 04:00 on each chosen day')
          : sent ? `Sent to Sendcloud ${sent}` : '—'
    return {
      id: p.id,
      when: p.isRecurring ? `Every ${daysWords(p.daysOfWeek)}` : `Once · ${p.scheduledFor ? pickupDay(p.scheduledFor, now) : '—'}`,
      time: timeWords(p),
      warehouse: !p.warehouseId ? 'Sendcloud default' : w ? w.code : 'A warehouse that no longer exists',
      status: statusOf(p),
      ref: p.externalRef ?? (p.isRecurring ? 'Booked each morning' : '—'),
      refMono: !!p.externalRef,
      last,
      lastFailed: !!p.lastDispatchErr,
      open: isOpenPickup(p),
      recurring: p.isRecurring,
    }
  })
  // Open pickups first, in the API's order.
  return [...rows.filter((r) => r.open), ...rows.filter((r) => !r.open)]
}

/** The cancel's confirm: what the API does for this pickup (Sendcloud first for a booking it holds). */
export function cancelWords(row: Pick<PickupRow, 'recurring' | 'refMono'>) {
  return {
    title: 'Cancel this pickup?',
    subtitle: row.recurring ? 'A weekly pickup books nothing more.' : 'Nexus asks Sendcloud to cancel it first.',
    body: row.recurring
      ? 'If the daily job booked one for today, Nexus asks Sendcloud to cancel that one too. If Sendcloud refuses, you see why.'
      : row.refMono
        ? 'Nexus asks Sendcloud to cancel it first. If Sendcloud or the carrier refuses, the pickup stays booked and you see why.'
        : 'Sendcloud never booked this pickup, so it is cancelled in Nexus only.',
    keep: 'Keep it',
    confirm: 'Cancel pickup',
  } as const
}

export const NEXUS_ONLY_WORDS = {
  title: 'Sendcloud did not cancel this pickup',
  subtitle: 'It is still booked with Sendcloud.',
  then: 'Cancelling in Nexus only stops it here; Sendcloud keeps the booking. Cancel it with the carrier or in the Sendcloud panel too.',
  keep: 'Keep it',
  confirm: 'Cancel in Nexus only',
} as const

export interface CancelAnswer { ok?: boolean; message?: string; error?: string; canCancelInNexusOnly?: boolean; pickup?: { status?: string } }

export interface PickupNotice { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; description: string }

/** What a cancel answered, unless it offers "Cancel in Nexus only" (the screen asks that next). */
export function cancelNotice(httpOk: boolean, body: CancelAnswer | null, nexusOnly: boolean): PickupNotice {
  if (!httpOk) return { tone: 'danger', title: 'The pickup was not cancelled', description: body?.error ?? 'Nexus did not answer. Nothing was changed.' }
  if (body?.pickup?.status === 'CANCELLATION_REQUESTED') {
    return { tone: 'info', title: 'Cancel asked', description: body.message ?? 'Sendcloud Support is cancelling it with the carrier.' }
  }
  return {
    tone: nexusOnly ? 'warning' : 'success',
    title: nexusOnly ? 'Pickup cancelled in Nexus only' : 'Pickup cancelled',
    description: body?.message ?? (nexusOnly ? 'Sendcloud keeps the booking: cancel it there too.' : 'It books nothing more.'),
  }
}

/** A refused cancel that may be cancelled in Nexus only (409, or 502 when Sendcloud did not answer): a real answer. */
export const offersNexusOnly = (body: CancelAnswer | null) => !!body?.canCancelInNexusOnly

/**
 * What an answer to a cancel means:
 *   offer-nexus-only  Sendcloud refused or did not answer (409 / 502 with canCancelInNexusOnly): a real answer, the
 *                     pickup is still booked; the screen asks "Cancel in Nexus only" next
 *   reused            422 "key used for a different request": this press did not run
 *   unknown           any other 5xx, the proxy's 500, a 409 "still running": the key is kept, the pickup is read again
 *   done / refused    2xx / any other 4xx
 */
export type CancelOutcome = 'done' | 'offer-nexus-only' | 'reused' | 'unknown' | 'refused'

export function cancelOutcome(status: number, body: CancelAnswer | null, nexusOnly: boolean): CancelOutcome {
  if (!nexusOnly && offersNexusOnly(body)) return 'offer-nexus-only'
  if (commandConflict(status, body) === 'reused') return 'reused'
  if (keepsKey(status, body) || status >= 500) return 'unknown'
  return status >= 200 && status < 300 ? 'done' : 'refused'
}

/** The key survives only an unknown outcome (a second press is the same request). */
export const cancelKeepsKey = (outcome: CancelOutcome) => outcome === 'unknown'


// ── Metrics ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const METRIC_WINDOWS = [7, 30, 90] as const
export type MetricWindow = (typeof METRIC_WINDOWS)[number]

/** GET /fulfillment/carriers/:code/metrics. `_cache` when the nightly kept numbers answered (no split by market). */
export interface CarrierMetrics {
  carrierCode: string
  windowDays: number
  shipmentCount: number
  totalCostCents: number
  avgCostCents: number | null
  onTimeCount: number
  lateCount: number
  lateRate: number | null
  deliveredCount: number
  avgDeliveryHours: number | null
  byMarketplace: Array<{ marketplace: string; count: number }>
  _cache?: { hit?: boolean; computedAt: string; ageHours: number }
}

export const metricsPath = (code: string, windowDays: number, fresh: boolean) =>
  `/api/fulfillment/carriers/${encodeURIComponent(code)}/metrics?windowDays=${windowDays}${fresh ? '&fresh=1' : ''}`

/**
 * The six tiles, as drawn; '—' when not known (Delivered is not kept in the nightly numbers). The kept numbers hold the
 * MEDIAN time to deliver, a fresh read the average: the tile says which.
 */
export function metricTiles(m: CarrierMetrics): Array<{ label: string; value: string; title?: string }> {
  const timed = m.onTimeCount + m.lateCount
  return [
    { label: 'Shipments', value: m.shipmentCount.toLocaleString('en-GB') },
    // R12: no stored cost is '—' with 'No cost stored', never €0.00 (the API leaves a cost of 0 or none out of the average).
    m.avgCostCents != null
      ? { label: 'Average cost', value: eur(m.avgCostCents / 100) }
      : { label: 'Average cost', value: '—', title: 'No cost stored' },
    { label: 'On time', value: m.lateRate != null ? `${((1 - m.lateRate) * 100).toFixed(1)}%` : '—' },
    { label: 'Late', value: timed ? m.lateCount.toLocaleString('en-GB') : '—' },
    { label: 'Delivered', value: m._cache ? '—' : m.deliveredCount.toLocaleString('en-GB') },
    {
      label: m._cache ? 'Median time to deliver' : 'Time to deliver',
      value: m.avgDeliveryHours != null ? `${m.avgDeliveryHours} h` : '—',
      title: m._cache ? 'The median from shipped to delivered, in the kept numbers.' : 'The average from shipped to delivered, read just now.',
    },
  ]
}

/** "Read just now" · "Saved 3 h ago · kept up to 25 h". */
export function metricsAge(m: CarrierMetrics): string {
  if (!m._cache) return 'Read just now'
  const h = m._cache.ageHours
  return `Saved ${h < 1 ? 'just now' : `${h} h ago`} · kept up to 25 h`
}

/**
 * An order's market as people say it: "IT" stays; a channel-wide key ("EBAY-GLOBAL": eBay has no per-market split) is
 * "eBay · any market"; none ('unknown', empty) is "No market"; anything else as it is.
 */
export function marketWords(raw: string | null | undefined): string {
  const key = (raw ?? '').trim()
  if (!key || key.toLowerCase() === 'unknown') return 'No market'
  if (key.toUpperCase() === 'GLOBAL') return 'Any market'
  const wide = /^([A-Za-z]+)-GLOBAL$/i.exec(key)
  return wide ? ordersFromWords(wide[1].toUpperCase(), 'GLOBAL') : key
}

/** The By market card's lines; null when the answer is the kept numbers (no split there). */
export function marketLines(m: CarrierMetrics): Array<{ label: string; value: string }> | null {
  if (m._cache) return null
  return m.byMarketplace.map((r) => ({
    label: marketWords(r.marketplace),
    value: `${r.count.toLocaleString('en-GB')} ${r.count === 1 ? 'shipment' : 'shipments'}`,
  }))
}

export const METRICS_WORDS = {
  stale: 'The kept numbers have no split by market and no delivered count. Refresh reads them fresh.',
  costTitle: 'Costs here are not converted to EUR yet',
  costBody: 'This read adds label prices as the carrier billed them. Every label here is in EUR, so the figure holds; a label in another currency would be added as is. Analytics converts each label to EUR.',
  empty: (days: number) => `No shipments in the last ${days} days.`,
} as const

/** What Refresh did (a fresh read of this carrier's numbers). */
export function freshNotice(httpOk: boolean, error: string | null): PickupNotice {
  if (!httpOk) return { tone: 'danger', title: 'The numbers were not read again', description: error ?? 'Nexus did not answer. The numbers shown stay as they were.' }
  return { tone: 'success', title: 'Numbers read again', description: 'Fresh from the shipments, with the split by market.' }
}
