import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { handoverTimeOf } from './basket/home/view/ForYouList'
import { floorDate, floorDateTime, floorDayTime, floorTime, floorTimeZone, setFloorTimeZone } from './format'

/**
 * owr-a-gh7 (glitch hunt 2026-12-07, row A3) — every floor time in the signed-in device's site clock (Site.timezone, sent with the floor
 * me): a site in Pakistan reads its own hours, not Rome's. Before, every floor time was Rome time (4 hours early there in winter).
 */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const AT = '2026-12-07T08:00:00.000Z'

describe('owr-a-gh7 — the floor\'s times in the site\'s clock', () => {
  afterEach(() => setFloorTimeZone(null))

  it('Rome by default; a site in Karachi reads its own hours (handover, notes, My record, the frame, Sync, the welcome card)', () => {
    expect(floorTimeZone()).toBe('Europe/Rome')
    expect(floorTime(AT, { locale: 'en' })).toBe('09:00')
    setFloorTimeZone('Asia/Karachi')
    expect(floorTimeZone()).toBe('Asia/Karachi')
    expect(floorTime(AT, { locale: 'en' })).toBe('13:00')
    expect(floorDayTime(AT, { locale: 'en' })).toBe('07/12 13:00')
    expect(floorDateTime('2026-12-07T21:30:00.000Z', { locale: 'en' })).toBe('08/12/2026, 02:30')
    expect(floorDate('2026-12-07T21:30:00.000Z', { locale: 'en' })).toBe('08/12/2026')
    expect(handoverTimeOf(AT, 'en')).toBe('07/12 13:00')
  })

  it('a zone a view names stays (a date-only fact in UTC); a name Intl does not know falls back to Rome', () => {
    setFloorTimeZone('Asia/Karachi')
    expect(floorDate('2026-12-07T12:00:00Z', { locale: 'en', timeZone: 'UTC' })).toBe('07/12/2026')
    setFloorTimeZone('Mars/Olympus')
    expect(floorTimeZone()).toBe('Europe/Rome')
    setFloorTimeZone(undefined)
    expect(floorTimeZone()).toBe('Europe/Rome')
  })

  it('the floor app sets the site\'s clock from the floor me (or the device) before its screens draw; Cut and the queue\'s day read it', () => {
    const app = read('./FloorApp.tsx')
    expect(app).toContain('setFloorTimeZone(me?.site.timeZone ?? device?.site.timeZone)')
    expect(app).toContain('{ now: new Date(), timeZone: floorTimeZone() }')
    expect(app).not.toContain('DEFAULT_TIME_ZONE')
    expect(read('./tasks/cutting/Cut.tsx')).toContain('timeZone: floorTimeZone(),')
  })
})
