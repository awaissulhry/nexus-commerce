/**
 * Outbound › End of day (plan U7; boards O34EndOfDay, O34EndOfDayPhone), as pure functions (no React): Node tests
 * import it.
 *
 *   tiles      Printed, not shipped (Shipments counts.tabs.labelPrinted) · Overdue on the Ship queue and Ship by today,
 *              no parcel yet (pending-orders counts.overdue / counts.today: orders with no live parcel) · Exceptions
 *              (Shipments counts.tabs.exceptions). A count that was not read shows none.
 *   step 1     the Label printed parcels (one read, the newest 200): All printed · Printed today; "Mark all n shipped"
 *              asks once ("Mark n parcels shipped?", per carrier) and sends ≤ 200 ids (bulk-mark-shipped, keyed). A label
 *              whose void has no known outcome never ships from here (the API refuses it): it is left out and said.
 *   step 2     today's pickups of every carrier Nexus holds (GET carriers/:code/pickups): a one-time pickup for today, a
 *              weekly one whose days hold today. Sendcloud's are asked of Sendcloud; the others are recorded in Nexus only.
 *              Only a one-time pickup is cancelled here; a recurring one is changed in Settings › Carriers.
 *   step 3     the handover list: parcels per carrier from the same read; printing it is Coming later (no manifest read).
 */
import { comingLater } from '../../_lib/heldWords'
import { SHIP_MAX, VOID_UNSURE } from '../../shipments/_ship/printedModel'
import type { ShipRow } from '../../shipments/_ship/shipmentsModel'
import { daysWords, today as todayYmd, type PickupWarehouse } from '../../carriers/_carriers/pickupForm'
import { pickupRows, type Pickup } from '../../carriers/_carriers/pickupsMetricsModel'

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The newest Label printed parcels, one read: the API's page cap, which is also bulk-mark-shipped's cap. */
export const PRINTED_PAGE_SIZE = SHIP_MAX
export const PRINTED_QUERY = `tab=label_printed&pageSize=${PRINTED_PAGE_SIZE}`
/** The Ship queue's urgency counts: the legacy pending-orders answer (every order with no live parcel), one row. */
export const QUEUE_QUERY = 'pageSize=1'
export const POLL_MS = 60_000

/** GET /fulfillment/outbound/pending-orders (no tab): the two counts the tiles show, or null when not read. */
export function queueCounts(body: unknown): { overdue: number; today: number } | null {
  const c = (body as { counts?: { overdue?: unknown; today?: unknown } } | null)?.counts
  if (!c || typeof c.overdue !== 'number' || typeof c.today !== 'number') return null
  return { overdue: c.overdue, today: c.today }
}

/** The four tiles, in the board's order; `value` null = not read (no count is shown). */
export interface Tile { id: 'printed' | 'overdue' | 'dueToday' | 'exceptions'; label: string; value: number | null; accent: 'warning' | 'danger' | null }

export function tiles(read: { printed: number | null; exceptions: number | null; queue: { overdue: number; today: number } | null }): Tile[] {
  return [
    { id: 'printed', label: 'Printed, not shipped', value: read.printed, accent: 'warning' },
    { id: 'overdue', label: 'Overdue on the Ship queue', value: read.queue?.overdue ?? null, accent: 'danger' },
    { id: 'dueToday', label: 'Ship by today, no parcel yet', value: read.queue?.today ?? null, accent: null },
    { id: 'exceptions', label: 'Exceptions', value: read.exceptions, accent: 'danger' },
  ]
}

// ── Day words ───────────────────────────────────────────────────────────────────────────────────────────────────────

const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "Wednesday 9 December" (+ " · IT-MAIN" when the business has one warehouse: the board's sub-line). */
export function daySubtitle(now: Date, warehouses: readonly { code: string }[] | null): string {
  const day = `${WEEKDAY_LONG[now.getDay()]} ${now.getDate()} ${MONTH_LONG[now.getMonth()]}`
  return warehouses?.length === 1 ? `${day} · ${warehouses[0].code}` : day
}

/** The same calendar day as `now`, in the screen's time. */
export function isSameDay(iso: string | null | undefined, now: Date): boolean {
  if (!iso) return false
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
}

// ── Step 1: ship what is printed ────────────────────────────────────────────────────────────────────────────────────

export type PrintedFilter = 'all' | 'today'

export interface PrintedView {
  /** The rows the filter shows, newest first (the read's order). */
  shown: ShipRow[]
  /** The chips' counts; null when the read is cut (more printed than one read holds): no count is guessed. */
  all: number | null
  today: number | null
  /** The read holds every printed parcel. */
  complete: boolean
}

export function printedView(rows: readonly ShipRow[], total: number | null, filter: PrintedFilter, now: Date): PrintedView {
  const complete = total != null && total <= rows.length
  const today = rows.filter((r) => isSameDay(r.labelPrintedAt, now))
  return {
    shown: filter === 'today' ? today : [...rows],
    all: total,
    today: complete ? today.length : null,
    complete,
  }
}

/** The carriers as the board names them, in its order; any other carrier after them by its code. */
const CARRIER_ORDER: ReadonlyArray<[string, string]> = [['SENDCLOUD', 'Sendcloud'], ['AMAZON_BUY_SHIPPING', 'Amazon Buy Shipping'], ['MANUAL', 'Manual (own courier)']]
export function carrierName(code: string): string {
  return CARRIER_ORDER.find(([c]) => c === code)?.[1] ?? code
}

export const parcelWords = (n: number) => `${n} ${n === 1 ? 'parcel' : 'parcels'}`

/** "Sendcloud · 4 parcels", per carrier with at least one parcel. */
export function byCarrier(rows: readonly Pick<ShipRow, 'carrierCode'>[]): Array<{ code: string; name: string; count: number; text: string }> {
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.carrierCode, (counts.get(r.carrierCode) ?? 0) + 1)
  const known = CARRIER_ORDER.map(([c]) => c)
  const codes = [...known.filter((c) => counts.has(c)), ...[...counts.keys()].filter((c) => !known.includes(c)).sort()]
  return codes.map((code) => ({ code, name: carrierName(code), count: counts.get(code)!, text: parcelWords(counts.get(code)!) }))
}

export interface ShipPlan {
  /** What one press sends: the shown parcels a ship may move, at most 200. */
  rows: ShipRow[]
  /** Shown parcels whose void has no known outcome: never sent from here. */
  waitingVoid: number
  /** Shown parcels past the 200 of one press. */
  left: number
}

/** The parcels "Mark all n shipped" sends. `blocked`: ids marked "not sure it shipped" by an earlier press. */
export function shipPlan(shown: readonly ShipRow[], blocked: ReadonlySet<string> = new Set()): ShipPlan {
  const free = shown.filter((r) => !r.voidUnconfirmed && !blocked.has(r.id))
  return { rows: free.slice(0, SHIP_MAX), waitingVoid: shown.filter((r) => r.voidUnconfirmed).length, left: Math.max(0, free.length - SHIP_MAX) }
}

/** Why "Mark all n shipped" is held (null = it may be pressed). */
export function shipHeld(plan: ShipPlan, opts: { permission: string | null; running: boolean; read: boolean }): string | null {
  if (opts.permission) return opts.permission
  if (!opts.read) return 'Reading the printed parcels…'
  if (opts.running) return 'Marking…'
  if (plan.rows.length === 0) return plan.waitingVoid ? VOID_UNSURE : 'Nothing printed waits to ship.'
  return null
}

/** The notes under the confirm's carrier list. */
export function shipAsides(plan: ShipPlan): string[] {
  return [
    `Only parcels with a printed label move. Up to ${SHIP_MAX} at a time.`,
    ...(plan.left ? [`${parcelWords(plan.left)} more stay for the next press.`] : []),
    ...(plan.waitingVoid ? [`${parcelWords(plan.waitingVoid)} with a void that did not answer stay: check ${plan.waitingVoid === 1 ? 'it' : 'them'} in Shipments first.`] : []),
  ]
}

// ── Step 2: pickups today ───────────────────────────────────────────────────────────────────────────────────────────

/** The carriers whose pickups the page reads: every carrier row Nexus holds, in the board's order. */
export function pickupCarriers(items: readonly { code: string }[] | null | undefined): string[] {
  const codes = [...new Set((items ?? []).map((c) => c.code))]
  const known = CARRIER_ORDER.map(([c]) => c)
  return [...known.filter((c) => codes.includes(c)), ...codes.filter((c) => !known.includes(c)).sort()]
}

/** A pickup that comes today: a one-time pickup for today (stored as midnight UTC of its day), a weekly one on today's day. */
export function isTodayPickup(p: Pick<Pickup, 'isRecurring' | 'daysOfWeek' | 'scheduledFor' | 'status'>, now: Date): boolean {
  if (p.status !== 'ACTIVE' && p.status !== 'CANCELLATION_REQUESTED') return false
  if (p.isRecurring) {
    // The API's bitmap: Mon = 1 … Sun = 64 (pickupForm DAYS); getDay() counts from Sunday.
    return ((p.daysOfWeek ?? 0) & (1 << ((now.getDay() + 6) % 7))) !== 0
  }
  return !!p.scheduledFor && p.scheduledFor.slice(0, 10) === todayYmd(now.getTime())
}

export interface TodayPickup {
  id: string
  carrierCode: string
  /** "Sendcloud · Mon–Fri 15:00–17:00" · "Amazon Buy Shipping · today 17:00–18:00". */
  title: string
  /** "Recurring · IT-MAIN · Booked by the daily job Today 04:00" · "One-time · IT-MAIN · recorded in Nexus only". */
  detail: string
  /** The last dispatch failed: its words, in the danger tone. */
  error: string | null
  status: { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }
  /** One-time and still open: Cancel here (recurring ones are changed in Settings › Carriers). */
  canCancel: boolean
  recurring: boolean
  /** Sendcloud holds a booking for it (the cancel asks Sendcloud first). */
  refMono: boolean
}

const lower = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s)

/** Today's pickups of one carrier, open ones only, in the API's order. */
export function todayPickups(code: string, pickups: readonly Pickup[], warehouses: readonly PickupWarehouse[], now: Date): TodayPickup[] {
  const today = pickups.filter((p) => isTodayPickup(p, now))
  const byId = new Map(today.map((p) => [p.id, p]))
  return pickupRows(today, warehouses, now.getTime()).map((row) => {
    const p = byId.get(row.id)!
    const sendcloud = code === 'SENDCLOUD'
    const when = p.isRecurring ? daysWords(p.daysOfWeek) : 'today'
    const status = sendcloud ? row.status : p.status === 'ACTIVE' ? { label: 'Recorded', tone: 'neutral' as const } : row.status
    const last = sendcloud ? (row.lastFailed ? null : lower(row.last)) : 'recorded in Nexus only'
    return {
      id: row.id,
      carrierCode: code,
      title: `${carrierName(code)} · ${when} ${row.time === 'Carrier\'s window' ? '(the carrier\'s window)' : row.time}`,
      // No warehouse: a Sendcloud pickup goes to the account's default address; another carrier's names none.
      detail: [p.isRecurring ? 'Recurring' : 'One-time', !p.warehouseId && !sendcloud ? 'No warehouse' : row.warehouse, last && last !== '—' ? last : null].filter(Boolean).join(' · '),
      error: row.lastFailed ? row.last : null,
      status,
      canCancel: row.open && !row.recurring,
      recurring: row.recurring,
      refMono: row.refMono,
    }
  })
}

export const PICKUPS_NOTE = 'Buy Shipping and own-courier pickups are recorded in Nexus only: book them with the carrier too. Recurring pickups are set in Settings, Carriers.'
export const BOOK_ONLY_SENDCLOUD = 'Sendcloud is not connected: a pickup is booked through its connection. Connect it in Settings, Carriers.'

// ── Step 3: handover list ───────────────────────────────────────────────────────────────────────────────────────────

export const HANDOVER_HELD = comingLater('a manifest per carrier needs a new endpoint')

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PAGE_TITLE = 'End of day'
export const STEP_WORDS = {
  ship: { title: 'Ship what is printed', d: 'Parcels with a label that are not marked shipped. Mark them shipped when they leave.' },
  pickups: { title: 'Pickups today', d: 'Per carrier, from each carrier’s pickup list.' },
  handover: { title: 'Handover list', d: 'Parcels per carrier with tracking numbers, for the driver to sign.' },
} as const
export const KEYS_WORDS = { next: 'Next row', previous: 'Previous row', open: 'Open the order', ship: 'Mark all shipped' } as const
export const NOTHING_PRINTED = { title: 'Nothing printed waits to ship', d: 'Every parcel with a label is marked shipped.' } as const
export const NOTHING_TODAY = { title: 'Nothing printed today waits to ship', d: 'Older printed parcels are under All printed.' } as const

/** "Show 5 more in Shipments" (phone: the list shows the first 3). */
export const PHONE_ROWS = 3
export function phoneMoreWords(shown: number): string | null {
  return shown > PHONE_ROWS ? `Show ${shown - PHONE_ROWS} more in Shipments` : null
}

/** The done notice after a press that shipped every parcel it sent. */
export function shippedTitle(n: number): string {
  return `${parcelWords(n)} marked shipped`
}
