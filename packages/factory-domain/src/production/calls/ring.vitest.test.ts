import { describe, expect, it } from 'vitest'
import { hurtStatus, isOldCall, lifeOf, pressRings, ringDue, type Comer, type HurtCall } from './ring'

const at = (minutes: number, seconds = 0) => new Date(Date.UTC(2026, 0, 5, 8, minutes, seconds))
const call = (extra: Partial<HurtCall> = {}): HurtCall => ({ status: 'SENT', sentAt: at(0), seenAt: null, pressedAgainAt: null, rungAt: null, ...extra })
const comes = (minutes: number, here: number | null = null): Comer => ({ personId: `p${minutes}`, comingAt: at(minutes), hereAt: here === null ? null : at(here) })

describe('a call for a person hurt rings until somebody is there', () => {
  it('after two minutes, and again two minutes after it rang; also when somebody is on the way', () => {
    expect(ringDue(call(), [], at(1, 59))).toBe(false)
    expect(ringDue(call(), [], at(2))).toBe(true)
    expect(ringDue(call({ rungAt: at(2) }), [], at(3, 59))).toBe(false)
    expect(ringDue(call({ rungAt: at(2) }), [], at(4))).toBe(true)
    expect(ringDue(call({ status: 'SEEN', seenAt: at(1) }), [comes(1)], at(2, 59))).toBe(false)
    expect(ringDue(call({ status: 'SEEN', seenAt: at(1) }), [comes(1)], at(3))).toBe(true)
  })

  it('not when somebody is there, not when it is closed, and no more half an hour after the last sign of life', () => {
    expect(ringDue(call(), [comes(1), comes(1, 3)], at(9))).toBe(false)
    for (const status of ['SOLVED', 'CANCELLED']) expect(ringDue(call({ status }), [], at(9)), status).toBe(false)
    expect(ringDue(call({ rungAt: at(28) }), [], at(30))).toBe(true)
    expect(ringDue(call({ rungAt: at(28) }), [], at(30, 1))).toBe(false)
    // Somebody came late: it rings on for them.
    expect(ringDue(call({ rungAt: at(28) }), [comes(29)], at(31))).toBe(true)
  })
})

describe('an old call never answers the press of today', () => {
  it('half an hour without a sign of life makes it old; a ring of the clock is no sign of life', () => {
    expect(isOldCall(call(), [], at(30))).toBe(false)
    expect(isOldCall(call(), [], at(30, 1))).toBe(true)
    expect(isOldCall(call({ rungAt: at(28) }), [], at(31))).toBe(true)
    expect(isOldCall(call({ pressedAgainAt: at(20), rungAt: at(20) }), [], at(45))).toBe(false)
    expect(isOldCall(call({ seenAt: at(20) }), [], at(45))).toBe(false)
    expect(isOldCall(call(), [comes(5, 25)], at(45))).toBe(false)
    expect(lifeOf(call(), [comes(5, 25)])).toEqual(at(25))
    // Four days: somebody was on the way then, and nobody closed it.
    expect(isOldCall(call(), [comes(3)], new Date(at(0).getTime() + 4 * 86_400_000))).toBe(true)
  })

  it('a press rings everybody again; the second tap of one press does not', () => {
    expect(pressRings(call(), at(0, 9))).toBe(false)
    expect(pressRings(call(), at(0, 10))).toBe(true)
    expect(pressRings(call({ rungAt: at(5) }), at(5, 3))).toBe(false)
    expect(pressRings(call({ status: 'SOLVED' }), at(5))).toBe(false)
  })
})

describe('how it stands', () => {
  it('somebody comes, seen, or nobody yet; taken back it is what it was', () => {
    expect(hurtStatus(call(), [])).toBe('SENT')
    expect(hurtStatus(call({ status: 'SEEN', seenAt: at(1) }), [])).toBe('SEEN')
    expect(hurtStatus(call({ status: 'SEEN', seenAt: at(1) }), [comes(1)])).toBe('ON_THE_WAY')
    // A call of before the rows of who comes: its one taker took it back.
    expect(hurtStatus(call({ status: 'ON_THE_WAY', seenAt: at(1) }), [])).toBe('SEEN')
    expect(hurtStatus(call({ status: 'SOLVED' }), [comes(1)])).toBe('SOLVED')
  })
})
