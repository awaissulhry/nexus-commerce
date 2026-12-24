import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TIME_ZONE, knownTimeZone, pageDayOf, pageTimeZone, SERVER_DAY_ZONE, setPageTimeZone } from './clock'
import { formatDate, formatDateTime, formatDayTime, formatTime } from './format'
import { inputOf, instantOfInput, momentAt, wallAt, zoneWords } from './moment'
import { momentOf, timesOn } from '../zoned-moment/model'

/** One clock for a page: what is shown, what is typed, and the words "today" beside it. */

const LAHORE = 'Asia/Karachi'
const en = { locale: 'en' } as const

beforeEach(() => vi.stubGlobal('window', {}))
afterEach(() => {
  setPageTimeZone(null)
  vi.unstubAllGlobals()
})

describe('the page shows its company’s clock', () => {
  it('a time without a zone is on the page’s clock; a page that names a better one keeps it', () => {
    const at = '2026-12-23T08:15:00.000Z'
    expect(formatTime(at, en)).toBe('09:15')
    setPageTimeZone(LAHORE)
    expect([formatTime(at, en), formatDateTime(at, en), formatDayTime(at, en)]).toEqual(['13:15', '23/12/2026, 13:15', '23/12 13:15'])
    expect(formatTime(at, { ...en, timeZone: 'Europe/Rome' })).toBe('09:15')
    // Half past midnight there is still the evening before here.
    expect(formatDateTime('2026-12-23T19:30:00.000Z', en)).toBe('24/12/2026, 00:30')
    expect(pageDayOf('2026-12-23T19:30:00.000Z')).toBe('2026-12-24')
  })

  it('a calendar day is the same day on every clock', () => {
    for (const zone of [LAHORE, 'Europe/Rome', 'America/Los_Angeles', 'Pacific/Auckland']) {
      setPageTimeZone(zone)
      expect(formatDate('2026-12-23', en), zone).toBe('23/12/2026')
      expect(formatDate('2026-12-23', { ...en, timeZone: zone }), zone).toBe('23/12/2026')
    }
  })

  it('a zone nobody knows is never taken: the page still draws', () => {
    for (const zone of ['Asia/Nowhere', '', null, undefined]) {
      setPageTimeZone(zone)
      expect(pageTimeZone()).toBe(DEFAULT_TIME_ZONE)
      expect(knownTimeZone(zone)).toBe(false)
    }
  })

  it('the server draws for many companies at once: it never keeps the clock of one', () => {
    vi.unstubAllGlobals()
    setPageTimeZone(LAHORE)
    expect(pageTimeZone()).toBe(DEFAULT_TIME_ZONE)
  })

  it('the server’s "today" does not follow the page yet: a day the page offers is one the server takes', () => {
    setPageTimeZone(LAHORE)
    expect(SERVER_DAY_ZONE).toBe('Europe/Rome')
  })
})

describe('a typed time is the shown time', () => {
  it('17:00 typed in Lahore is read as 17:00 in Lahore, and is that moment for everybody', () => {
    setPageTimeZone(LAHORE)
    const typed = momentOf('2026-12-23', '17:00', '09:00', null, null, pageTimeZone())
    expect(typed).toBe('2026-12-23T12:00:00.000Z')
    expect(formatDateTime(typed, en)).toBe('23/12/2026, 17:00')
    expect(wallAt(typed)).toEqual({ day: '2026-12-23', time: '17:00' })
    expect(inputOf(typed)).toBe('2026-12-23T17:00')
    expect(instantOfInput('2026-12-23T17:00')).toBe(typed)
    expect(zoneWords(new Date(typed), 'en-GB')).toBe('Asia/Karachi (GMT+5)')
  })

  it('the clock a field names wins: the site that ships, on the page of another company', () => {
    expect(momentOf('2026-12-23', '17:00', '09:00', null, null, LAHORE)).toBe('2026-12-23T12:00:00.000Z')
    expect(momentOf('2026-12-23', '17:00', '09:00', null, null, pageTimeZone())).toBe('2026-12-23T16:00:00.000Z')
  })

  it('no day is no moment; a day alone starts at the usual time; the limits hold', () => {
    const [min, max] = [new Date('2026-12-23T06:00:00.000Z'), new Date('2026-12-23T10:00:00.000Z')]
    expect(momentOf('', '17:00', '09:00', null, null, LAHORE)).toBe('')
    expect(momentOf('2026-12-23', '', '09:00', null, null, LAHORE)).toBe('2026-12-23T04:00:00.000Z')
    expect(momentOf('2026-12-23', '09:00', '09:00', min, max, LAHORE)).toBe(min.toISOString())
    expect(momentOf('2026-12-23', '17:00', '09:00', min, max, LAHORE)).toBe(max.toISOString())
    expect(timesOn('2026-12-23', 60, min, max, '', LAHORE)).toEqual(['11:00', '12:00', '13:00', '14:00', '15:00'])
    expect(timesOn('2026-12-23', 60, min, max, '11:20', LAHORE)).toContain('11:20')
    expect([instantOfInput(''), instantOfInput('  '), instantOfInput('tomorrow'), momentAt('2026-12-23', '25:00')]).toEqual([null, null, null, null])
  })

  it('on the night the clocks go forward a time that is not there is not offered', () => {
    const night = timesOn('2026-03-29', 30, null, null, '', 'Europe/Rome')
    expect(night).toContain('01:30')
    expect(night).not.toContain('02:30')
    expect(night).toContain('03:00')
    // Every time that is offered reads back the same.
    for (const time of night) expect(wallAt(momentAt('2026-03-29', time, 'Europe/Rome'), 'Europe/Rome')?.time).toBe(time)
  })
})
