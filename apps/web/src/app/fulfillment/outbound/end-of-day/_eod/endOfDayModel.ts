/**
 * Outbound › End of day (plan U7; boards O34EndOfDay, O34EndOfDayPhone), as pure functions (no React): Node tests
 * import it.
 *
 *   (visual pass, board O34) the tiles went to the shell's flow strip; the numbered step cards became:
 *   checklist  Close the day: (1) every printed parcel shipped, (2) a pickup for every carrier with parcels, (3) handover
 *              list (a help, it does not hold the day). "Day closed" is held until 1 and 2 hold.
 *   today bar  GET /fulfillment/outbound/today: due today shipped · labelled · in progress · not started, late from before.
 *   lanes      one lane per carrier with parcels or a pickup today, 08:00–20:00: its windows, a now marker, its words.
 *   cards      one card per carrier with parcels: the parcels as icons (10, then "+n"), Mark n shipped, Print handover list.
 *   step 1     the Label printed parcels (one read, the newest 200) and the own courier's with a typed number: All printed · Printed today; "Mark all n shipped"
 *              asks once ("Mark n parcels shipped?", per carrier; an order that a person must look at first is named there, shipAsks) and sends ≤ 200 ids (bulk-mark-shipped, keyed). A label
 *              whose void has no known outcome never ships from here (the API refuses it): it is left out and said.
 *   step 2     today's pickups of every carrier Nexus holds (GET carriers/:code/pickups), and always Amazon Buy Shipping's
 *              (used through Amazon, it may have no carrier row; the API answers none): a one-time pickup for today, a
 *              weekly one whose days hold today. Sendcloud's are asked of Sendcloud; the others are recorded in Nexus only.
 *              R-V12: Buy Shipping's lane never opens the Sendcloud form: "Mark picked up" records a one-time pickup for
 *              today at this minute (Nexus only, `PICKED_UP_NOTE`), and it counts toward Day closed.
 *              Only a one-time pickup is cancelled here; a recurring one is changed in Settings › Carriers.
 *   step 3     the handover list: one paper per carrier from the same read, for the driver to sign (`handover.ts`). Nexus keeps no
 *              record of it: the step is done while this page is open and one was printed.
 */
import { italianHolidayOn } from '@nexus/shared/fba-working-day'
import { SHIP_MAX, VOID_UNSURE } from '../../shipments/_ship/printedModel'
import type { ShipRow } from '../../shipments/_ship/shipmentsModel'
import { splitAsks } from '../../_lib/askFirst'
import { daysWords, today as todayYmd, type PickupWarehouse } from '../../carriers/_carriers/pickupForm'
import { pickupRows, type Pickup, type PickupRow } from '../../carriers/_carriers/pickupsMetricsModel'

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The newest Label printed parcels, one read: the API's page cap, which is also bulk-mark-shipped's cap. */
export const PRINTED_PAGE_SIZE = SHIP_MAX
export const PRINTED_QUERY = `tab=label_printed&pageSize=${PRINTED_PAGE_SIZE}`
/** A label of Friday, looked at on Monday: Shipments lists it under Exceptions (no pickup after 48 h). It is still here, so it counts here (06-19). */
export const OLD_PRINTED_QUERY = `tab=exceptions&reason=NO_PICKUP_48H&pageSize=${PRINTED_PAGE_SIZE}`
/** A parcel of the own courier has no label to print here: it waits on Label to buy, and is ready when its number is typed. Then it goes today too. */
export const OWN_COURIER_QUERY = `tab=label_to_buy&carrierCode=MANUAL&ownCourier=ready&pageSize=${PRINTED_PAGE_SIZE}`
export const POLL_MS = 60_000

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
    `Only parcels with a printed label${plan.rows.some((r) => r.status !== 'LABEL_PRINTED') ? ', or with the typed number of your own courier,' : ''} move. Up to ${SHIP_MAX} at a time.`,
    ...(plan.left ? [`${parcelWords(plan.left)} more stay for the next press.`] : []),
    ...(plan.waitingVoid ? [`${parcelWords(plan.waitingVoid)} with a void that did not answer stay: check ${plan.waitingVoid === 1 ? 'it' : 'them'} in Shipments first.`] : []),
  ]
}

/** The own courier: no label from Nexus (its number is typed), and Nexus books no pickup for it. */
export const OWN_COURIER = 'MANUAL'
/** How many parcels of the list go with it: the words of step 1 name them. */
export const ownCourierCount = (rows: readonly Pick<ShipRow, 'carrierCode'>[]): number => rows.filter((r) => r.carrierCode === OWN_COURIER).length

/** Parcels in the question whose orders a person must look at first ("The buyer pressed Cancel on eBay"), and the ones that go without them. */
export const shipAsks = (rows: readonly ShipRow[]) => splitAsks(rows, (r) => ({ id: r.id, ref: r.order?.channelOrderId || 'No order' }))

// ── Step 2: pickups today ───────────────────────────────────────────────────────────────────────────────────────────

/** Amazon Buy Shipping: used through Amazon, its pickups are recorded in Nexus only (R-V12). */
export const BUY_SHIPPING = 'AMAZON_BUY_SHIPPING'

/** The carriers whose pickups the page reads: every carrier row Nexus holds and Buy Shipping, in the board's order. */
export function pickupCarriers(items: readonly { code: string }[] | null | undefined): string[] {
  const codes = [...new Set([...(items ?? []).map((c) => c.code), BUY_SHIPPING])]
  const known = CARRIER_ORDER.map(([c]) => c)
  return [...known.filter((c) => codes.includes(c)), ...codes.filter((c) => !known.includes(c)).sort()]
}

/** A pickup that comes today: a one-time pickup for today (stored as midnight UTC of its day), a weekly one on today's day. No weekly one on a
 *  national holiday: the daily job books none then (one that it booked all the same still stands here). */
export function isTodayPickup(p: Pick<Pickup, 'isRecurring' | 'daysOfWeek' | 'scheduledFor' | 'status'> & Partial<Pick<Pickup, 'lastDispatchAt'>>, now: Date): boolean {
  if (p.status !== 'ACTIVE' && p.status !== 'CANCELLATION_REQUESTED') return false
  if (p.isRecurring) {
    const today = todayYmd(now.getTime())
    if (italianHolidayOn(today) && !(p.lastDispatchAt && todayYmd(Date.parse(p.lastDispatchAt)) === today)) return false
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
  /** "15:00–17:00" · "From 15:00" · "Carrier's window". */
  time: PickupRow['time']
  /** A "Mark picked up" record (R-V12): no window on the lane, "Picked up 13:48" in words. */
  pickedUp: boolean
  /** The carrier card's line: "Pickup 15:00–17:00" · "Picked up 13:48". */
  cardWords: string
  windowStart: string | null
  windowEnd: string | null
  /** The lane's words: "15:00–17:00 · Recurring Mon–Fri · sent to Sendcloud today 08:00". */
  words: string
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
    if (isPickedUpMark(p)) {
      const at = p.windowStart ?? ''
      return {
        id: row.id,
        carrierCode: code,
        title: `${carrierName(code)} · picked up today ${at}`.trim(),
        detail: ['One-time', 'recorded in Nexus only'].join(' · '),
        error: null,
        status: p.status === 'ACTIVE' ? { label: 'Picked up', tone: 'success' as const } : row.status,
        canCancel: row.open && !row.recurring,
        recurring: false,
        refMono: false,
        time: row.time,
        pickedUp: true,
        cardWords: `Picked up ${at}`.trim(),
        windowStart: p.windowStart,
        windowEnd: p.windowEnd,
        words: ['Picked up', at].filter(Boolean).join(' ') + ' · recorded in Nexus only',
      }
    }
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
      time: row.time,
      pickedUp: false,
      cardWords: `Pickup ${row.time === 'Carrier\'s window' ? 'in the carrier\'s window' : row.time}`,
      windowStart: p.windowStart,
      windowEnd: p.windowEnd,
      words: [row.time === 'Carrier\'s window' ? 'The carrier\'s window' : row.time, p.isRecurring ? `Recurring ${daysWords(p.daysOfWeek)}` : 'One-time', last && last !== '—' ? last : null].filter(Boolean).join(' · '),
    }
  })
}

export const PICKUPS_NOTE = 'Buy Shipping and own-courier pickups are recorded in Nexus only: book them with the carrier too. Recurring pickups are set in Settings, Carriers.'

/** The `notes` of a "Mark picked up" record: how the lane tells it from a booked pickup. */
export const PICKED_UP_NOTE = 'Marked picked up at End of day'
export const isPickedUpMark = (p: Pick<Pickup, 'notes' | 'isRecurring'>) => !p.isRecurring && p.notes === PICKED_UP_NOTE

/** POST carriers/AMAZON_BUY_SHIPPING/pickups for "Mark picked up": one-time, today (midnight UTC of the day, as the form
 *  sends it), from this minute, Nexus only. */
export function pickedUpBody(now: Date, warehouseId: string | null) {
  return {
    isRecurring: false,
    scheduledFor: `${todayYmd(now.getTime())}T00:00:00.000Z`,
    windowStart: clock(now),
    windowEnd: null,
    warehouseId,
    notes: PICKED_UP_NOTE,
  }
}
export const PICKED_UP_HELP = 'Amazon Buy Shipping parcels go with the carrier Amazon chose. Mark them picked up when it collects them: recorded in Nexus only.'
export const BOOK_ONLY_SENDCLOUD = 'Sendcloud is not connected: a pickup is booked through its connection. Connect it in Settings, Carriers.'

// ── Visual pass (board O34): checklist, today bar, lanes, carrier cards ─────────────────────────────────────────────

/** GET /fulfillment/outbound/today, the part this page reads (the Rome day). */
export interface TodayAnswer {
  day: string
  done: { shipped: number }
  /** "Close the day" was pressed today, here or on another computer. */
  closed?: { at: string; by: string | null } | null
  due: { total: number; shipped: number; labelled: number; inProgress: number; noParcel: number; overdueOpen: number }
}

export type CloseState = 'done' | 'current' | 'todo'
export interface CloseStep { id: 'shipped' | 'pickups' | 'handover'; label: string; detail: string; state: CloseState }
export interface CloseView {
  steps: CloseStep[]
  /** Why "Day closed" is held; null = it may be pressed. */
  held: string | null
  /** "Close the day · Wed 9 Dec". */
  title: string
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const shortDay = (now: Date) => `${WEEKDAY_SHORT[now.getDay()]} ${now.getDate()} ${MONTH_SHORT[now.getMonth()]}`

/**
 * The close-the-day checklist. `printed` = parcels printed, not shipped (null = not read); `carriers` = the carriers
 * with printed parcels and whether each has a pickup today (null = the pickups were not read). `papers` = the carriers
 * whose handover list was printed since this page is open; `shippedToday` = parcels that left today (null = not read);
 * `own` = how many of `printed` go with the own courier (it asks for no pickup here).
 */
export function closeView(now: Date, printed: number | null, carriers: ReadonlyArray<{ name: string; booked: boolean }> | null, papers: readonly string[] = [], shippedToday: number | null = null, own = 0): CloseView {
  const shipDone = printed === 0
  const unbooked = carriers?.filter((c) => !c.booked) ?? []
  const pickDone = carriers != null && unbooked.length === 0
  const shipDetail = printed == null ? 'Not read' : printed === 0 ? 'Nothing printed waits' : own ? `${parcelWords(printed)} not shipped · ${own} by your own courier` : `${parcelWords(printed)} printed, not shipped`
  const pickDetail = carriers == null ? 'Pickups not read'
    : carriers.length === 0 ? (own ? 'Your own courier: nothing to book here' : 'No carrier has parcels')
      : `${carriers.length - unbooked.length} of ${carriers.length} booked${unbooked.length ? ` · ${unbooked.map((c) => `${c.name}: none`).join(' · ')}` : ''}`
  // No parcel waits and none left: no driver comes, so there is no list to sign.
  const noDriver = printed === 0 && shippedToday === 0 && !papers.length
  const first = !shipDone ? 'shipped' : !pickDone ? 'pickups' : null
  const state = (id: CloseStep['id'], done: boolean): CloseState => (done ? 'done' : first === id ? 'current' : 'todo')
  return {
    title: `Close the day · ${shortDay(now)}`,
    steps: [
      { id: 'shipped', label: 'Every printed parcel shipped', detail: shipDetail, state: state('shipped', shipDone) },
      { id: 'pickups', label: 'A pickup for every carrier with parcels', detail: pickDetail, state: state('pickups', pickDone) },
      { id: 'handover', label: 'Handover list printed', detail: papers.length ? papers.join(', ') : noDriver ? 'No parcel goes today' : 'For the driver to sign · does not hold the day', state: papers.length || noDriver ? 'done' : 'todo' },
    ],
    held: shipDone && pickDone ? null
      : !shipDone ? (printed == null ? 'The printed parcels were not read.' : 'Mark every printed parcel shipped first.')
        : carriers == null ? 'The pickups were not read.' : `Book a pickup for ${unbooked.map((c) => c.name).join(', ')} first.`,
  }
}

export interface TodayBarView {
  segments: Array<{ id: string; label: string; value: number; tone: 'good' | 'seq-1' | 'seq-3' | 'neutral'; heldReason?: string }>
  shipped: number
  labelled: number
  toGo: number
  due: number
  lateBefore: number
  /** Orders that left today and were due on another day: the late ones a person sent count too. */
  otherDays: number
}

/** The today bar (the queue's, kit V-03): orders due today in four parts, the open late ones from before. */
export function todayBar(t: TodayAnswer): TodayBarView {
  const d = t.due
  return {
    segments: [
      { id: 'shipped', label: 'Shipped', value: d.shipped, tone: 'good', heldReason: 'Nothing due today has shipped yet' },
      { id: 'labelled', label: 'Labelled', value: d.labelled, tone: 'seq-3', heldReason: 'Nothing due today is labelled, not shipped' },
      { id: 'inProgress', label: 'In progress', value: d.inProgress, tone: 'seq-1', heldReason: 'Nothing due today is being picked or packed' },
      { id: 'noParcel', label: 'Not started', value: d.noParcel, tone: 'neutral', heldReason: 'Every order due today has a parcel' },
    ],
    shipped: d.shipped,
    labelled: d.labelled,
    toGo: d.inProgress + d.noParcel,
    due: d.total,
    lateBefore: d.overdueOpen,
    otherDays: Math.max(0, t.done.shipped - d.shipped),
  }
}

/** The lanes' day: 08:00 → 20:00, in minutes. */
export const LANE_FROM = 8 * 60
export const LANE_TO = 20 * 60

const minutesOf = (hhmm: string | null): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
const clampLane = (m: number) => Math.min(LANE_TO, Math.max(LANE_FROM, m))
/** "13:48". */
export function clock(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}
/** Where now sits on a lane, in minutes from 08:00; null before 08:00 and after 20:00 (no marker: never pinned to an end). */
export function laneNow(now: Date): number | null {
  const m = now.getHours() * 60 + now.getMinutes()
  return m < LANE_FROM || m > LANE_TO ? null : m - LANE_FROM
}
/** Now outside the lanes' day in words ("before 08:00" · "after 20:00"); null inside it. */
export function outsideWords(now: Date): string | null {
  const m = now.getHours() * 60 + now.getMinutes()
  return m < LANE_FROM ? 'before 08:00' : m > LANE_TO ? 'after 20:00' : null
}

const hourWords = (min: number) => `${String(Math.floor((LANE_FROM + min) / 60)).padStart(2, '0')}:00`
/** The axis' hours (08:00 · 11:00 · 17:00 · 20:00), in minutes from 08:00. */
export const AXIS_HOURS = [0, 180, 540, 720] as const
/** How far (minutes) an hour's words keep from "Now 13:48": about 60 px either way, wide or phone. */
export const axisGap = (narrow: boolean) => (narrow ? 150 : 60)

/** The shared axis under the lanes: the hours, and "Now 13:48" where now is; an hour too near now gives way to it. */
export function axisMarkers(nowAt: number | null, nowLabel: string, gap: number): Array<{ at: number; label: string }> {
  const hours = AXIS_HOURS.filter((h) => nowAt == null || Math.abs(nowAt - h) > gap).map((h) => ({ at: h, label: hourWords(h) }))
  return nowAt == null ? hours : [...hours, { at: nowAt, label: nowLabel }].sort((a, b) => a.at - b.at)
}

export interface LaneView {
  code: string
  name: string
  /** Printed parcels waiting for this carrier. */
  parcels: number
  nText: string
  /** Meter parts in minutes from 08:00: track gaps and the windows, in time order (overlaps dropped). */
  parts: Array<{ id: string; label: string; value: number; gap?: boolean; tone?: 'seq-1' }>
  /** The words under the bar. */
  words: string
  /** The first pickup today, or null: "No pickup booked" + Book. */
  pickup: TodayPickup | null
  /** Every pickup today (each its status, a one-time one its Cancel). */
  pickups: TodayPickup[]
}

/**
 * The carriers of the page: the ones with parcels, and the ones whose last parcels were marked shipped here (`gone`: carrier → how
 * many). Those keep their lane and their card until new parcels come: nothing on the page moves under the hand after a press.
 */
export function pageCarriers(rows: readonly Pick<ShipRow, 'carrierCode'>[], gone: ReadonlyMap<string, number> = new Map()) {
  const here = byCarrier(rows)
  const left = [...gone.keys()].filter((code) => !here.some((c) => c.code === code))
  return byCarrier([...rows, ...left.map((carrierCode) => ({ carrierCode }))]).map((c) => (left.includes(c.code) ? { ...c, count: 0, text: parcelWords(0) } : c))
}
/**
 * Do more parcels of the carriers that just left stay behind? The list still holds the ones that left until it is read again:
 * they do not count, or the notice would come for a moment and push the page down and up.
 */
export function moreOfSame(left: readonly Pick<ShipRow, 'id' | 'carrierCode'>[], rows: readonly Pick<ShipRow, 'id' | 'carrierCode'>[]): boolean {
  const ids = new Set(left.map((r) => r.id)), codes = new Set(left.map((r) => r.carrierCode))
  return rows.some((r) => codes.has(r.carrierCode) && !ids.has(r.id))
}
/** The carriers that need a pickup today, for step 2: with parcels, and not the own courier (one that is recorded for it counts). */
export const needsPickup = (l: Pick<LaneView, 'code' | 'parcels' | 'pickup'>): boolean => l.parcels > 0 && (l.code !== OWN_COURIER || !!l.pickup)
export const NO_BOOK_OWN = 'Nexus books no pickup for your own courier: ask it to come yourself'

/** One lane per carrier with printed parcels or a pickup today, carriers with parcels first (board order). */
export function lanes(printed: ReadonlyArray<{ code: string; name: string; count: number }>, pickups: readonly TodayPickup[]): LaneView[] {
  const codes = [...printed.map((c) => c.code), ...[...new Set(pickups.map((p) => p.carrierCode))].filter((c) => !printed.some((x) => x.code === c))]
  return codes.map((code) => {
    const mine = pickups.filter((p) => p.carrierCode === code)
    const parcels = printed.find((c) => c.code === code)?.count ?? 0
    const windows = mine
      .filter((p) => !p.pickedUp)
      .map((p) => {
        const a = minutesOf(p.windowStart)
        const b = minutesOf(p.windowEnd)
        if (a == null && b == null) return null
        const from = clampLane(a ?? b! - 60)
        const to = clampLane(b ?? a! + 60)
        return to > from ? { id: p.id, from: from - LANE_FROM, to: to - LANE_FROM, label: `pickup ${p.time}` } : null
      })
      .filter((w): w is NonNullable<typeof w> => !!w)
      .sort((x, y) => x.from - y.from)
    const parts: LaneView['parts'] = []
    let at = 0
    for (const w of windows) {
      if (w.from < at) continue
      if (w.from > at) parts.push({ id: `gap-${w.id}`, label: '', value: w.from - at, gap: true })
      parts.push({ id: w.id, label: w.label, value: w.to - w.from, tone: 'seq-1' })
      at = w.to
    }
    const first = mine[0] ?? null
    return {
      code,
      name: carrierName(code),
      parcels,
      nText: parcels ? `${parcelWords(parcels)} waiting` : 'No parcel waiting',
      parts,
      words: first ? mine.map((p) => p.words).join(' · then ') : code === OWN_COURIER ? 'Your own courier: ask it to come, or take the parcels there' : 'No pickup booked: book one or take the parcels to the carrier',
      pickup: first,
      pickups: mine,
    }
  })
}

/** "Next pickup Sendcloud in 1 h 12": the soonest window start still ahead today, or null. */
export function nextPickup(rows: readonly TodayPickup[], now: Date): { name: string; at: Date } | null {
  const nowMin = now.getHours() * 60 + now.getMinutes()
  let best: { name: string; min: number } | null = null
  for (const p of rows) {
    const m = minutesOf(p.windowStart)
    if (p.pickedUp || m == null || m <= nowMin) continue
    if (!best || m < best.min) best = { name: carrierName(p.carrierCode), min: m }
  }
  if (!best) return null
  const at = new Date(now)
  at.setHours(Math.floor(best.min / 60), best.min % 60, 0, 0)
  return { name: best.name, at }
}

/** The parcels drawn as icons on a carrier card: up to 10, then "+n". */
export const PARCEL_ICONS = 10
/** `shipped`: its last parcels were marked shipped here; `n` says how many. */
export interface CarrierCardView { code: string; name: string; pickup: string; n: number; nText: string; booked: boolean; shipped: boolean; icons: number; plus: string | null }

export function carrierCards(lanesView: readonly LaneView[], gone: ReadonlyMap<string, number> = new Map()): CarrierCardView[] {
  return lanesView.filter((l) => l.parcels > 0 || gone.has(l.code)).map((l) => {
    const shipped = l.parcels === 0
    const n = shipped ? gone.get(l.code)! : l.parcels
    return {
      code: l.code,
      name: l.name,
      pickup: l.pickup ? l.pickup.cardWords : l.code === OWN_COURIER ? 'Nexus books no pickup' : 'No pickup booked',
      n,
      nText: shipped ? `${n} shipped` : parcelWords(n),
      booked: !!l.pickup || l.code === OWN_COURIER,
      shipped,
      icons: Math.min(n, PARCEL_ICONS),
      plus: n > PARCEL_ICONS ? `+${n - PARCEL_ICONS}` : null,
    }
  })
}

export const CLOSED_BODY = 'Every printed parcel is marked shipped and every carrier with parcels had a pickup booked.'
export const closedTitle = (shippedToday: number | null) => (shippedToday == null ? 'Day closed' : `Day closed · ${shippedToday} shipped today`)

// ── Step 3: handover list ───────────────────────────────────────────────────────────────────────────────────────────

/** Why a carrier's list cannot be printed; null: it can. */
export const handoverHeld = (plan: Pick<ShipPlan, 'rows' | 'waitingVoid'>, read: boolean): string | null =>
  (!read ? 'Reading the printed parcels…' : plan.rows.length > 0 ? null : plan.waitingVoid ? VOID_UNSURE : 'No parcel for this carrier')
/** On the paper when more parcels are printed than one read holds: it never passes for the whole heap. */
export const handoverNote = (complete: boolean): string | null => (complete ? null : 'Not every parcel is on this list: more are printed than one list holds.')

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PAGE_TITLE = 'End of day'
export const STEP_WORDS = {
  ship: { title: 'Ship what is printed', d: 'Parcels with a label that are not marked shipped yet, and your own courier\'s when the number is typed' },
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
