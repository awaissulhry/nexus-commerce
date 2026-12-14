/**
 * Outbound v2 (lead ruling B Q1) — ship-by urgency in calendar days of Europe/Rome: the day edges, 23:30, both DST
 * days, the year end, the board's own dates, and the where clauses agreeing with the row tag. Pure: no database.
 */
import { describe, expect, it } from 'vitest'
import { URGENCIES, urgencyOf, urgencyShipByWhere, urgencyWindows, zoneMidnight, type UrgencyWindows } from './ship-by-urgency.js'

const at = (iso: string) => new Date(iso)
const iso = (w: UrgencyWindows) => ({
  tomorrowStart: w.tomorrowStart.toISOString(), dayAfterStart: w.dayAfterStart.toISOString(), weekEnd: w.weekEnd.toISOString(),
})

/** Does a where from urgencyShipByWhere hold for this ship-by date? */
function holds(where: ReturnType<typeof urgencyShipByWhere>, shipBy: Date | null): boolean {
  const range = where.shipByDate
  if (range === null) return shipBy === null
  if (shipBy === null) return false
  const t = shipBy.getTime()
  return ('lt' in range ? t < range.lt.getTime() : true) && ('gte' in range ? t >= range.gte.getTime() : true)
}

describe('ship-by urgency — calendar days in Europe/Rome', () => {
  it('the board clock (Wed 9 Dec 2026 15:00 Rome): edges at Rome midnights', () => {
    expect(iso(urgencyWindows(at('2026-12-09T14:00:00Z')))).toEqual({
      tomorrowStart: '2026-12-09T23:00:00.000Z', dayAfterStart: '2026-12-10T23:00:00.000Z', weekEnd: '2026-12-15T23:00:00.000Z',
    })
  })

  it("the board's own dates get the board's words (Thu 12:00 is tomorrow, not 'within 24 h')", () => {
    const w = urgencyWindows(at('2026-12-09T14:00:00Z'))
    const rome = (local: string) => at(`${local}+01:00`)
    expect([
      urgencyOf(rome('2026-12-08T18:00:00'), w), urgencyOf(rome('2026-12-09T12:00:00'), w),
      urgencyOf(rome('2026-12-09T18:00:00'), w), urgencyOf(rome('2026-12-09T23:59:00'), w),
      urgencyOf(rome('2026-12-10T00:00:00'), w), urgencyOf(rome('2026-12-10T12:00:00'), w), urgencyOf(rome('2026-12-10T20:00:00'), w),
      urgencyOf(rome('2026-12-11T18:00:00'), w), urgencyOf(rome('2026-12-13T18:00:00'), w), urgencyOf(rome('2026-12-15T23:59:00'), w),
      urgencyOf(rome('2026-12-16T00:00:00'), w), urgencyOf(rome('2026-12-18T18:00:00'), w), urgencyOf(null, w),
    ]).toEqual([
      'OVERDUE', 'OVERDUE',
      'TODAY', 'TODAY',
      'TOMORROW', 'TOMORROW', 'TOMORROW',
      'THIS_WEEK', 'THIS_WEEK', 'THIS_WEEK',
      'LATER', 'LATER', 'UNKNOWN',
    ])
  })

  it('23:30 in Rome: today ends in 30 minutes; 00:30 the next day: a new today', () => {
    const late = urgencyWindows(at('2026-12-09T22:30:00Z'))
    expect(late.tomorrowStart.toISOString()).toBe('2026-12-09T23:00:00.000Z')
    expect(urgencyOf(at('2026-12-09T22:59:59Z'), late)).toBe('TODAY')
    expect(urgencyOf(at('2026-12-09T23:00:00Z'), late)).toBe('TOMORROW')
    expect(urgencyOf(at('2026-12-10T20:00:00Z'), late)).toBe('TOMORROW')
    const afterMidnight = urgencyWindows(at('2026-12-09T23:30:00Z'))
    expect(iso(afterMidnight).tomorrowStart).toBe('2026-12-10T23:00:00.000Z')
    expect(urgencyOf(at('2026-12-10T20:00:00Z'), afterMidnight)).toBe('TODAY')
  })

  it('DST starts (Sun 29 Mar 2026, a 23-hour day): each day starts at its own midnight', () => {
    expect(zoneMidnight(2026, 2, 29).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(zoneMidnight(2026, 2, 30).toISOString()).toBe('2026-03-29T22:00:00.000Z')
    expect(iso(urgencyWindows(at('2026-03-28T12:00:00Z')))).toEqual({
      tomorrowStart: '2026-03-28T23:00:00.000Z', dayAfterStart: '2026-03-29T22:00:00.000Z', weekEnd: '2026-04-03T22:00:00.000Z',
    })
    // 23:30 on the DST day itself (CEST, UTC+2).
    expect(urgencyWindows(at('2026-03-29T21:30:00Z')).tomorrowStart.toISOString()).toBe('2026-03-29T22:00:00.000Z')
  })

  it('DST ends (Sun 25 Oct 2026, a 25-hour day): each day starts at its own midnight', () => {
    expect(zoneMidnight(2026, 9, 25).toISOString()).toBe('2026-10-24T22:00:00.000Z')
    expect(zoneMidnight(2026, 9, 26).toISOString()).toBe('2026-10-25T23:00:00.000Z')
    const w = urgencyWindows(at('2026-10-25T01:30:00Z')) // the second 02:30 of the night in Rome
    expect(iso(w)).toEqual({
      tomorrowStart: '2026-10-25T23:00:00.000Z', dayAfterStart: '2026-10-26T23:00:00.000Z', weekEnd: '2026-10-31T23:00:00.000Z',
    })
    expect(urgencyOf(at('2026-10-25T22:30:00Z'), w)).toBe('TODAY') // 23:30 Rome on the 25-hour day
  })

  it('the year end rolls into January', () => {
    expect(iso(urgencyWindows(at('2026-12-31T22:00:00Z')))).toEqual({
      tomorrowStart: '2026-12-31T23:00:00.000Z', dayAfterStart: '2027-01-01T23:00:00.000Z', weekEnd: '2027-01-06T23:00:00.000Z',
    })
  })

  it('the where clauses (tiles and tab filter) agree with the row tag, for exactly one urgency each', () => {
    for (const now of ['2026-12-09T14:00:00Z', '2026-12-09T22:30:00Z', '2026-03-29T21:30:00Z', '2026-10-25T01:30:00Z']) {
      const w = urgencyWindows(at(now))
      const samples: Array<Date | null> = [null, w.now, w.tomorrowStart, w.dayAfterStart, w.weekEnd]
      for (const edge of [w.now, w.tomorrowStart, w.dayAfterStart, w.weekEnd]) samples.push(new Date(edge.getTime() - 1), new Date(edge.getTime() + 1))
      for (const shipBy of samples) {
        const matching = URGENCIES.filter((u) => holds(urgencyShipByWhere(u, w), shipBy))
        expect([now, shipBy?.toISOString() ?? null, matching]).toEqual([now, shipBy?.toISOString() ?? null, [urgencyOf(shipBy, w)]])
      }
    }
  })
})

describe('Outbound v2 visual pass (B1) — the Rome day helpers', () => {
  it('romeDayKey: 23:30 UTC on a winter day is already the next Rome day; summer is UTC+2', async () => {
    const { romeDayKey } = await import('./ship-by-urgency.js')
    expect(romeDayKey(at('2026-12-10T22:59:59Z'))).toBe('2026-12-10')
    expect(romeDayKey(at('2026-12-10T23:30:00Z'))).toBe('2026-12-11')
    expect(romeDayKey(at('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
    expect(romeDayKey(at('2026-07-01T22:00:00Z'))).toBe('2026-07-02')
    expect(romeDayKey(at('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
  })

  it('romeHour: the Rome wall clock, 0–23, across the March clock change', async () => {
    const { romeHour } = await import('./ship-by-urgency.js')
    expect(romeHour(at('2026-12-10T23:30:00Z'))).toBe(0)
    expect(romeHour(at('2026-12-10T22:30:00Z'))).toBe(23)
    // 2026-03-29: 02:00 → 03:00 Rome at 01:00 UTC.
    expect(romeHour(at('2026-03-29T00:30:00Z'))).toBe(1)
    expect(romeHour(at('2026-03-29T01:30:00Z'))).toBe(3)
    expect(romeHour(at('2026-03-29T21:30:00Z'))).toBe(23)
    expect(romeHour(at('2026-03-29T22:30:00Z'))).toBe(0)
  })

  it('romeTodayStart / romeDayStart: Rome midnights, a 23-hour day on 2026-03-29', async () => {
    const { romeTodayStart, romeDayStart } = await import('./ship-by-urgency.js')
    const now = at('2026-03-29T12:00:00Z')
    expect(romeTodayStart(now).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(romeDayStart(now, 1).toISOString()).toBe('2026-03-29T22:00:00.000Z')
    expect(romeDayStart(now, -6).toISOString()).toBe('2026-03-22T23:00:00.000Z')
    expect(romeTodayStart(at('2026-12-10T23:30:00Z')).toISOString()).toBe('2026-12-10T23:00:00.000Z')
  })

  it('romeDayWindow: one key per civil day across a clock change, since = 00:00 Rome of the first', async () => {
    const { romeDayWindow } = await import('./ship-by-urgency.js')
    const w = romeDayWindow(at('2026-03-30T10:00:00Z'), 3)
    expect(w.keys).toEqual(['2026-03-28', '2026-03-29', '2026-03-30'])
    expect(w.since.toISOString()).toBe('2026-03-27T23:00:00.000Z')
    expect(romeDayWindow(at('2026-12-10T23:30:00Z'), 1)).toEqual({ keys: ['2026-12-11'], since: at('2026-12-10T23:00:00.000Z') })
  })
})
