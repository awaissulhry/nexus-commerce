/**
 * Outbound v2 (lead ruling B Q1, 2026-12-10) — ship-by urgency in CALENDAR DAYS of the operator's zone (Europe/Rome).
 * "Due today" means before midnight tonight in Rome, "Due tomorrow" before midnight tomorrow; never "in the next 24 h".
 * The ONE rule behind the urgency tiles, the urgency tab filter and the row tag (shipment-read.service.ts), Claude's
 * queue tool and the order report (they read the edges from pendingOrdersWhere):
 *
 *   OVERDUE    shipBy < now
 *   TODAY      now ≤ shipBy < start of tomorrow
 *   TOMORROW   start of tomorrow ≤ shipBy < start of the day after
 *   THIS_WEEK  start of the day after ≤ shipBy < start of today + 7 days
 *   LATER      shipBy ≥ start of today + 7 days
 *   UNKNOWN    no ship-by date
 */
export const SHIP_BY_TIME_ZONE = 'Europe/Rome'

export const URGENCIES = ['OVERDUE', 'TODAY', 'TOMORROW', 'THIS_WEEK', 'LATER', 'UNKNOWN'] as const
export type Urgency = (typeof URGENCIES)[number]

export interface UrgencyWindows {
  now: Date
  /** 00:00 tomorrow in the zone. */
  tomorrowStart: Date
  /** 00:00 the day after tomorrow in the zone. */
  dayAfterStart: Date
  /** 00:00 seven days after today in the zone. */
  weekEnd: Date
}

/** The zone's offset from UTC, in ms, at an instant. */
function offsetMs(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0')
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return local - Math.floor(at / 1000) * 1000
}

/**
 * The instant of 00:00 on a civil date in the zone. The offset is read AT that midnight (two passes), so a day whose
 * clocks change (Rome: 02:00 → 03:00 in March, 03:00 → 02:00 in October) still starts at its own midnight.
 */
export function zoneMidnight(year: number, monthIndex: number, day: number, timeZone = SHIP_BY_TIME_ZONE): Date {
  const utcMidnight = Date.UTC(year, monthIndex, day)
  let at = utcMidnight - offsetMs(utcMidnight, timeZone)
  at = utcMidnight - offsetMs(at, timeZone)
  return new Date(at)
}

export function urgencyWindows(now: Date = new Date(), timeZone = SHIP_BY_TIME_ZONE): UrgencyWindows {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now).split('-').map(Number)
  const start = (plusDays: number) => zoneMidnight(year, month - 1, day + plusDays, timeZone)
  return { now, tomorrowStart: start(1), dayAfterStart: start(2), weekEnd: start(7) }
}

export function urgencyOf(shipBy: Date | null | undefined, w: UrgencyWindows): Urgency {
  if (!shipBy) return 'UNKNOWN'
  const t = shipBy.getTime()
  if (t < w.now.getTime()) return 'OVERDUE'
  if (t < w.tomorrowStart.getTime()) return 'TODAY'
  if (t < w.dayAfterStart.getTime()) return 'TOMORROW'
  if (t < w.weekEnd.getTime()) return 'THIS_WEEK'
  return 'LATER'
}

/** The Prisma where on Order.shipByDate for one urgency (the same edges as urgencyOf). */
export function urgencyShipByWhere(urgency: Urgency, w: UrgencyWindows) {
  switch (urgency) {
    case 'OVERDUE': return { shipByDate: { lt: w.now } }
    case 'TODAY': return { shipByDate: { gte: w.now, lt: w.tomorrowStart } }
    case 'TOMORROW': return { shipByDate: { gte: w.tomorrowStart, lt: w.dayAfterStart } }
    case 'THIS_WEEK': return { shipByDate: { gte: w.dayAfterStart, lt: w.weekEnd } }
    case 'LATER': return { shipByDate: { gte: w.weekEnd } }
    case 'UNKNOWN': return { shipByDate: null }
  }
}
