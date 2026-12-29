import { describe, expect, it } from 'vitest'
import { oneLevel, sameHours, specialHeld, specialHours, type SpecialDraft } from './special'
import { emptyWeek, paint } from './week'

const s: SpecialDraft = { id: 'a', name: 'Sale', startsAt: '2099-01-04T23:00:00Z', endsAt: '2099-01-06T23:00:00Z', windows: [], defaultTargetKey: 'all', enabled: true }
describe('a special day', () => {
  it('counts its hours and those that change', () => {
    const plan = { week: paint(emptyWeek(), 'all', (_d, h) => h >= 20), rest: 'rest' }
    expect(specialHours(s, plan, 'Europe/Rome', new Date('2098-12-01T00:00:00Z'))).toEqual({ all: 48, change: 40, keys: ['all'], nights: ['all'] })
    // It runs already: only what is still to come.
    expect(specialHours(s, plan, 'Europe/Rome', new Date('2099-01-06T20:30:00Z'))).toMatchObject({ all: 3, change: 0 })
    const week = { ...s, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 6, targetKey: 'min' }] }
    expect(specialHours(week, plan, 'Europe/Rome', new Date('2098-12-01T00:00:00Z'))).toMatchObject({ keys: ['min', 'all'], nights: ['min'], change: 40 })
    expect([oneLevel(s), oneLevel(week)]).toEqual(['all', null])
  })
  it('what is missing, and two on the same hours', () => {
    expect(specialHeld(s)).toBeNull()
    expect(specialHeld({ ...s, name: ' ' })).toContain('name')
    expect(specialHeld({ ...s, endsAt: s.startsAt })).toContain('after the start')
    expect(specialHeld({ ...s, startsAt: '2020-01-01T00:00:00Z', endsAt: '2020-01-02T00:00:00Z' })).toContain('over already')
    expect(specialHeld({ ...s, defaultTargetKey: null })).toContain('what it does')
    const other = { ...s, id: 'b', startsAt: '2099-01-05T00:00:00Z' }
    expect(sameHours(s, [s, other]).map((x) => x.id)).toEqual(['b'])
    expect(sameHours(s, [{ ...other, enabled: false }, { ...other, startsAt: s.endsAt, endsAt: '2099-02-01T00:00:00Z' }])).toEqual([])
  })
})
