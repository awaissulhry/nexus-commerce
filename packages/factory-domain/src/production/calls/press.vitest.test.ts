import { describe, expect, it } from 'vitest'
import { answeredBy, isSecondTap, type OpenHurtCall, type PressPlace } from './press'

const T0 = Date.UTC(2026, 11, 22, 10)
const at = (minutes: number, seconds = 0) => new Date(T0 + minutes * 60_000 + seconds * 1000)
const call = (id: string, minutes: number, extra: Partial<OpenHurtCall> = {}): OpenHurtCall & { readonly id: string } => ({ id, status: 'SENT', sentAt: at(minutes), createdAt: at(minutes), seenAt: null, pressedAgainAt: null, rungAt: null, comers: [], ...extra })
const ids = (open: readonly (OpenHurtCall & { readonly id: string })[], when: Date, places: Record<string, PressPlace> = {}, another = false) => answeredBy(open, { at: when, another }, (one) => places[one.id] ?? 'SAME').map((one) => one.id)

describe('who presses for a person hurt is often not the one who is hurt', () => {
  it('the second tap of one press is that call, also when it says "another person"', () => {
    expect([isSecondTap(call('x', 0), at(0, 10)), isSecondTap(call('x', 0), at(0, 11))]).toEqual([true, false])
    expect(ids([call('x', 0)], at(0, 4), { x: 'OTHER' }, true)).toEqual(['x'])
  })

  it('from another place, or for another person: a call of its own', () => {
    expect(ids([call('x', 0)], at(1), { x: 'OTHER' })).toEqual([])
    expect(ids([call('x', 0)], at(0, 40), {}, true)).toEqual([])
  })

  it('at the same place, or where nobody knows the place: the calls of it ring again, all of them', () => {
    expect(ids([call('x', 0), call('y', 1)], at(3))).toEqual(['x', 'y'])
    expect(ids([call('x', 0), call('y', 1)], at(3), { x: 'UNKNOWN', y: 'OTHER' })).toEqual(['x'])
  })

  it('an old one answers nothing, also not at its own place; one somebody is at is not old', () => {
    expect(ids([call('x', 0)], at(31))).toEqual([])
    expect(ids([call('x', 0, { comers: [{ personId: 'p', comingAt: at(1), hereAt: at(2) }] })], at(31))).toEqual(['x'])
  })
})
