import { describe, expect, it } from 'vitest'
import { businessDate } from '@nexus/factory-domain/core/time'
import { dayToSay, lastDayOf, onItsClock, onItsDay, onTheirDay, testOnItsDay, todayOfCompanies, zoneToSay } from './today'

const ROME = { id: 'rome', timezone: 'Europe/Rome' }
const NAPLES = { id: 'naples', timezone: 'Europe/Rome' }
const LAHORE = { id: 'lahore', timezone: 'Asia/Karachi' }
const YORK = { id: 'york', timezone: 'America/New_York' }
/** 21:30 on the 23rd in Italy, 01:30 on the 24th in Lahore, 15:30 on the 23rd in New York. */
const NIGHT = new Date('2026-12-23T20:30:00Z')
const NOON = new Date('2026-12-23T11:00:00Z')
type Where = { readonly day?: string; readonly OR?: readonly unknown[] }

describe('today of a group', () => {
  it('is the day of each company; a company nobody knows, or none, has Italy\'s', () => {
    const today = todayOfCompanies([ROME, LAHORE, YORK], NIGHT)
    expect([today.of('rome'), today.of('lahore'), today.of('york'), today.of('gone'), today.of(null)]).toEqual(['2026-12-23', '2026-12-24', '2026-12-23', '2026-12-23', '2026-12-23'])
    expect(today.groups).toEqual([{ day: '2026-12-23', ids: ['rome', 'york'] }, { day: '2026-12-24', ids: ['lahore'] }])
  })

  it('a clock nobody can read counts as Italy\'s: the list of the others still answers', () => {
    const today = todayOfCompanies([ROME, { id: 'crater', timezone: 'Moon/Crater' }, LAHORE], NIGHT)
    expect([today.of('rome'), today.of('crater'), today.of('lahore')]).toEqual(['2026-12-23', '2026-12-23', '2026-12-24'])
    expect(today.clocks.map(({ zone, ids }) => [zone, ids])).toEqual([['Europe/Rome', ['rome', 'crater']], ['Asia/Karachi', ['lahore']]])
  })

  it('asks each plant for its own day by the plant\'s column', () => {
    const today = todayOfCompanies([ROME, LAHORE], NIGHT, 'siteId')
    expect(onItsDay<Where>(today, (day) => ({ day }))).toEqual({ OR: [{ AND: [{ siteId: { in: ['rome'] } }, { day: '2026-12-23' }] }, { AND: [{ siteId: { in: ['lahore'] } }, { day: '2026-12-24' }] }] })
  })

  it('a filter stays the plain one while every company has the same day', () => {
    const where = (day: string): Where => ({ day })
    for (const today of [todayOfCompanies([ROME, LAHORE], NOON), todayOfCompanies([ROME, NAPLES], NIGHT), todayOfCompanies([], NOON)]) expect(onItsDay(today, where)).toEqual({ day: '2026-12-23' })
    // One company alone, in Lahore: its own day, not Italy's.
    expect(onItsDay(todayOfCompanies([LAHORE], NIGHT), where)).toEqual({ day: '2026-12-24' })
  })

  it('else it asks each company for its own', () => {
    expect(onItsDay<Where>(todayOfCompanies([ROME, NAPLES, LAHORE], NIGHT), (day) => ({ day }))).toEqual({
      OR: [{ AND: [{ companyId: { in: ['rome', 'naples'] } }, { day: '2026-12-23' }] }, { AND: [{ companyId: { in: ['lahore'] } }, { day: '2026-12-24' }] }],
    })
  })

  it('a moment is asked on each clock, also while the day is the same; rows of no company are not lost where there can be some', () => {
    const today = todayOfCompanies([ROME, LAHORE], NOON)
    const where = (day: string, zone: string): Where => ({ day: `${day} ${zone}` })
    const rome = { AND: [{ companyId: { in: ['rome'] } }, { day: '2026-12-23 Europe/Rome' }] }
    const lahore = { AND: [{ companyId: { in: ['lahore'] } }, { day: '2026-12-23 Asia/Karachi' }] }
    expect(onItsClock(today, where)).toEqual({ OR: [rome, lahore] })
    expect(onItsClock(today, where, true)).toEqual({ OR: [rome, lahore, { AND: [{ companyId: null }, { day: '2026-12-23 Europe/Rome' }] }] })
    // One clock: the plain question, which leaves nobody out.
    expect(onItsClock(todayOfCompanies([LAHORE], NIGHT), where, true)).toEqual({ day: '2026-12-24 Asia/Karachi' })
  })

  it('says one day and one clock only where all have the same; a list "up to today" goes to the last day there is', () => {
    const both = todayOfCompanies([ROME, LAHORE], NIGHT)
    expect([dayToSay(both), dayToSay(both, 'lahore'), lastDayOf(both), zoneToSay(both), zoneToSay(both, 'lahore')]).toEqual(['2026-12-23', '2026-12-24', '2026-12-24', 'Europe/Rome', 'Asia/Karachi'])
    const alone = todayOfCompanies([LAHORE], NIGHT)
    expect([dayToSay(alone), zoneToSay(alone)]).toEqual(['2026-12-24', 'Asia/Karachi'])
  })

  it('never says a day on a clock that does not show it: two companies, none of them on Italy’s clock', () => {
    const two = todayOfCompanies([LAHORE, { id: 'dubai', timezone: 'Asia/Dubai' }], new Date('2026-12-31T21:30:00.000Z'))
    expect([dayToSay(two), zoneToSay(two)]).toEqual(['2027-01-01', 'Asia/Karachi'])
    expect(businessDate(new Date('2026-12-31T21:30:00.000Z'), zoneToSay(two))).toBe(dayToSay(two))
  })

  it('keeps a row of no company in a filter where the column may be empty', () => {
    const both = todayOfCompanies([ROME, LAHORE], NIGHT)
    const due = (day: string) => ({ due: { lt: day } })
    expect(onItsDay<object>(both, due)).toEqual({ OR: [expect.anything(), expect.anything()] })
    expect(onItsDay<object>(both, due, true)).toEqual({ OR: [expect.anything(), expect.anything(), { AND: [{ companyId: null }, due('2026-12-23')] }] })
    expect(onTheirDay<object>(both, (ids) => ({ list: { companyId: { in: ids } } }), due, { list: { companyId: null } })).toEqual({ OR: [expect.anything(), expect.anything(), { AND: [{ list: { companyId: null } }, due('2026-12-23')] }] })
  })

  it('tests a row on the day of its company, and one of the whole group on the day all share', () => {
    const late = (day: string) => (row: { readonly company: string | null; readonly due: string }) => row.due < day
    const rows = ['rome', 'lahore', null].map((company) => ({ company, due: '2026-12-23' }))
    expect(rows.map(testOnItsDay(todayOfCompanies([ROME, LAHORE], NIGHT), late, (row) => row.company))).toEqual([false, true, false])
    expect(rows.slice(1).map(testOnItsDay(todayOfCompanies([LAHORE], NIGHT), late, (row) => row.company))).toEqual([true, true])
  })
})
