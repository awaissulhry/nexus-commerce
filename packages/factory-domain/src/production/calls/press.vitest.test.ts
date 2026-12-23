import { describe, expect, it } from 'vitest'
import { answeredBy, isSecondTap, samePlace, type OpenHurtCall } from './press'

const T0 = Date.UTC(2026, 11, 22, 10)
const at = (minutes: number, seconds = 0) => new Date(T0 + minutes * 60_000 + seconds * 1000)
const call = (id: string, minutes: number, extra: Partial<OpenHurtCall> = {}): OpenHurtCall & { readonly id: string } => ({ id, status: 'SENT', sentAt: at(minutes), createdAt: at(minutes), seenAt: null, pressedAgainAt: null, rungAt: null, comers: [], ...extra })
/** `here`: the calls that are surely of the place of the press. */
const ids = (open: readonly (OpenHurtCall & { readonly id: string })[], when: Date, here: readonly string[] = [], says: 'another' | 'again' | null = null) =>
  answeredBy(open, { at: when, another: says === 'another', again: says === 'again' }, (one) => here.includes(one.id)).map((one) => one.id)

describe('who presses for a person hurt is often not the one who is hurt', () => {
  it('the second tap of one press is that call, also when it says "another person"', () => {
    expect([isSecondTap(call('x', 0), at(0, 10)), isSecondTap(call('x', 0), at(0, 11))]).toEqual([true, false])
    expect(ids([call('x', 0)], at(0, 4), [], 'another')).toEqual(['x'])
  })

  it('a call of its own, unless it is surely from the same place: another place, a place nobody knows, another person', () => {
    expect(ids([call('x', 0)], at(1))).toEqual([])
    expect(ids([call('x', 0)], at(0, 40), ['x'], 'another')).toEqual([])
  })

  it('at the same place the calls of it ring again, all of them; "call again" rings every open one', () => {
    expect(ids([call('x', 0), call('y', 1)], at(3), ['x', 'y'])).toEqual(['x', 'y'])
    expect(ids([call('x', 0), call('y', 1)], at(3), ['x'])).toEqual(['x'])
    expect(ids([call('x', 0), call('y', 1)], at(3), [], 'again')).toEqual(['x', 'y'])
  })

  it('an old one answers nothing, also not at its own place or to "call again"; one somebody is at is not old', () => {
    expect([ids([call('x', 0)], at(31), ['x']), ids([call('x', 0)], at(31), [], 'again')]).toEqual([[], []])
    expect(ids([call('x', 0, { comers: [{ personId: 'p', comingAt: at(1), hereAt: at(2) }] })], at(31), ['x'])).toEqual(['x'])
  })

  it('the same place is one that both say; where nobody knows either, the same phone', () => {
    const from = (place: string | null, deviceId = 'phone') => ({ place, deviceId })
    expect(samePlace(from('SEW-01 · Sewing 1', 'tablet'), from('SEW-01 · Sewing 1'))).toBe(true)
    expect(samePlace(from(null), from(null))).toBe(true)
    // They called from SEW-01, and now nobody knows where they are, or only the department of it; or another device knows as little.
    for (const [press, open] of [[null, 'SEW-01 · Sewing 1'], ['Sewing', 'SEW-01 · Sewing 1'], ['Sewing', null]] as const) expect(samePlace(from(press), from(open))).toBe(false)
    expect(samePlace(from(null), from(null, 'tablet'))).toBe(false)
  })
})
