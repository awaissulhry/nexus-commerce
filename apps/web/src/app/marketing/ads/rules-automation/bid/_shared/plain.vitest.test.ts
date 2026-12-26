import { describe, expect, it } from 'vitest'
import { plainText, whenSaid } from './plain'

const now = new Date('2026-05-10T12:00:00Z') // 14:00 in Rome
describe('plain words', () => {
  it('says a moment by its day, also the next one', () => {
    expect(['2026-05-10T04:00:00Z', '2026-05-09T04:00:00Z', '2026-05-11T04:00:00Z', '2026-05-04T06:12:00Z'].map((t) => whenSaid(t, { now }))).toEqual(['Today 06:00', 'Yesterday 06:00', 'Tomorrow 06:00', '4 May 08:12'])
    expect(whenSaid('2026-05-11T04:00:00Z', { now, inside: true })).toBe('tomorrow 06:00')
    expect([whenSaid(null), whenSaid('x')]).toEqual(['–', '–'])
  })
  it('writes the short facts of a table out', () => {
    expect(plainText('7 orders · ACoS 46.4 % · 30 d')).toBe('7 orders, ACoS 46.4%, 30 days')
    expect(plainText('Asked 2 d ago, ends in 1 d')).toBe('Asked 2 days ago, ends in 1 day')
  })
})
