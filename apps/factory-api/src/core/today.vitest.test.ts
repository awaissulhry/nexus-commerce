import { describe, expect, it } from 'vitest'
import { onItsDay, todayOfCompanies } from './today'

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
})
