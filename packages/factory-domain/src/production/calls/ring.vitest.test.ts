import { describe, expect, it } from 'vitest'
import { calledAgainSince, type Comer, comingSince, hereSince, type HurtCall, hurtNow, hurtStatus, isOldCall, leftAtOf, lifeOf, nobodyCameFrom, pressRings, ringDue, ringsBeside } from './ring'
import { nobodyComes } from './rules'

const at = (minutes: number, seconds = 0) => new Date(Date.UTC(2026, 0, 5, 8, minutes, seconds))
const call = (extra: Partial<HurtCall> = {}): HurtCall => ({ status: 'SENT', sentAt: at(0), createdAt: at(0), seenAt: null, pressedAgainAt: null, rungAt: null, ...extra })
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

  it('not when somebody is there, not when it is closed; half an hour after the last sign of life every ten minutes, for a shift', () => {
    expect(ringDue(call(), [comes(1), comes(1, 3)], at(9))).toBe(false)
    for (const status of ['SOLVED', 'CANCELLED']) expect(ringDue(call({ status }), [], at(9)), status).toBe(false)
    expect(ringDue(call({ rungAt: at(28) }), [], at(30))).toBe(true)
    expect([ringDue(call({ rungAt: at(28) }), [], at(37, 59)), ringDue(call({ rungAt: at(28) }), [], at(38)), ringDue(call({ rungAt: at(470) }), [], at(480)), ringDue(call({ rungAt: at(470) }), [], at(480, 1))]).toEqual([false, true, true, false])
    // Somebody came late: it rings on for them.
    expect(ringDue(call({ rungAt: at(28) }), [comes(29)], at(31))).toBe(true)
  })
})

describe('"I am here" counts until the person calls again', () => {
  const here = [comes(1, 3)]
  it('a press after it: nobody is there after all, and it rings on every two minutes until somebody says it anew', () => {
    const pressed = call({ status: 'SEEN', seenAt: at(1), pressedAgainAt: at(5), rungAt: at(5) })
    expect(hereSince(call(), here[0]!)).toEqual(at(3))
    expect(hereSince(pressed, here[0]!)).toBeNull()
    expect([ringDue(pressed, here, at(6, 59)), ringDue(pressed, here, at(7)), ringDue({ ...pressed, rungAt: at(7) }, here, at(9))]).toEqual([false, true, true])
    expect(ringDue(pressed, [comes(1, 6)], at(20))).toBe(false)
    // One who came after the press is there; the other one's "here" is over.
    expect(hurtNow(pressed, [comes(1, 3), comes(2, 6)])).toEqual({ calledAt: at(5), coming: ['p1', 'p2'], here: ['p2'] })
  })
})

describe('a press kept with no network', () => {
  it('counts from when it reached the office: it rings two minutes later and on, and is no old call', () => {
    const late = call({ createdAt: at(40) })
    expect([ringDue(late, [], at(41, 59)), ringDue(late, [], at(42)), ringDue({ ...late, rungAt: at(68) }, [], at(70)), ringDue({ ...late, rungAt: at(69) }, [], at(71))]).toEqual([false, true, true, false])
    expect([isOldCall(late, [], at(41)), isOldCall(late, [], at(70, 1))]).toEqual([false, true])
    expect(hurtNow(late, [])).toEqual({ calledAt: at(40), coming: [], here: [] })
  })
})

describe('an old call never answers the press of today', () => {
  it('half an hour without a sign of life makes it old; a ring of the clock is no sign of life', () => {
    expect(isOldCall(call(), [], at(30))).toBe(false)
    expect(isOldCall(call(), [], at(30, 1))).toBe(true)
    expect(isOldCall(call({ rungAt: at(28) }), [], at(31))).toBe(true)
    expect(isOldCall(call({ pressedAgainAt: at(20), rungAt: at(20) }), [], at(45))).toBe(false)
    expect(isOldCall(call({ seenAt: at(20) }), [], at(45))).toBe(false)
    // Somebody is there, and they wait for the ambulance: it is not old, for a shift.
    expect([isOldCall(call(), [comes(5, 25)], at(90)), isOldCall(call(), [comes(5, 25)], at(25 + 480)), isOldCall(call(), [comes(5, 25)], at(25 + 480, 1))]).toEqual([false, false, true])
    expect(isOldCall(call({ pressedAgainAt: at(30) }), [comes(5, 25)], at(61))).toBe(true)
    expect(lifeOf(call(), [comes(5)])).toEqual(at(5))
    // Four days: somebody was on the way then, and nobody closed it.
    expect(isOldCall(call(), [comes(3)], new Date(at(0).getTime() + 4 * 86_400_000))).toBe(true)
  })

  it('it rings again beside the new call of today\'s press, for a shift; it is never closed by it', () => {
    expect([ringsBeside(call(), [], at(29)), ringsBeside(call(), [], at(31)), ringsBeside(call(), [], at(480)), ringsBeside(call(), [], at(480, 1))]).toEqual([false, true, true, false])
    // It rang a moment ago: once is enough.
    expect(ringsBeside(call({ rungAt: at(39, 50) }), [], at(40))).toBe(false)
  })

  it('a press rings everybody again; the second tap of one press, and the next ones of half a minute, do not', () => {
    expect(pressRings(call(), [], at(0, 29))).toBe(false)
    expect(pressRings(call(), [], at(0, 30))).toBe(true)
    expect(pressRings(call({ rungAt: at(5), pressedAgainAt: at(5) }), [], at(5, 20))).toBe(false)
    // The clock rang a moment before: that was no press, so this one counts.
    expect(pressRings(call({ rungAt: at(5) }), [], at(5, 20))).toBe(true)
    expect(pressRings(call({ status: 'SOLVED' }), [], at(5))).toBe(false)
    // The clock rang a moment ago and somebody said "I am here" since: the press is about that, and never swallowed.
    expect(pressRings(call({ rungAt: at(5) }), [comes(4, 5)], at(5, 6))).toBe(true)
    expect(pressRings(call({ rungAt: at(5, 6), pressedAgainAt: at(5, 6) }), [comes(4, 5)], at(5, 7))).toBe(false)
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

  it('nobody comes: sent, also when somebody marked it seen, and again when the only one who came takes it back; not while somebody comes, and not when it is over', () => {
    const nobody = (over: Parameters<typeof call>[0], comers: readonly Comer[] = []) => nobodyComes({ status: hurtStatus(call(over), comers) })
    const seen = { status: 'SEEN', seenAt: at(1) }
    expect([nobody({}), nobody(seen)]).toEqual([true, true])
    expect([nobody(seen, [comes(1)]), nobody(seen, [comes(1, 2)])]).toEqual([false, false])
    expect(nobody({ status: 'ON_THE_WAY', seenAt: at(1) })).toBe(true)
    expect([nobody({ status: 'SOLVED' }), nobody({ status: 'CANCELLED' }, [comes(1)])]).toEqual([false, false])
  })
})

describe('who waits beside the person does not wait for ever for who said that they come', () => {
  const MIN = 60_000
  const comer = (minute: number, here = false) => ({ at: minute * MIN, here })
  it('two minutes after the first of them said so; a second and a third "I am coming" never begin the wait anew', () => {
    expect(nobodyCameFrom([comer(3)])).toBe(5 * MIN)
    expect(nobodyCameFrom([comer(3), comer(4.9), comer(6.5)])).toBe(5 * MIN)
    expect(nobodyCameFrom([comer(6.5), comer(3)])).toBe(5 * MIN)
  })
  it('nobody said it (another sentence is right then), or one of them is there: never', () => {
    expect(nobodyCameFrom([])).toBeNull()
    expect(nobodyCameFrom([comer(3), comer(4, true)])).toBeNull()
  })
  it('somebody was there, and the person called again: the wait begins with that press, for each who is not there', () => {
    const pressed = { pressedAgainAt: at(10) }
    const [was, never, late] = [{ comingAt: at(1), hereAt: at(3) }, { comingAt: at(2), hereAt: null }, { comingAt: at(11), hereAt: null }]
    for (const one of [was, never]) expect(comingSince(pressed, [was, never, late], one)).toEqual(at(10))
    expect(comingSince(pressed, [was, never, late], late)).toEqual(at(11))
  })
  it('nobody was there yet: a press takes nothing from the time they have waited already', () => {
    const never = { comingAt: at(1), hereAt: null }
    expect(comingSince({ pressedAgainAt: at(10) }, [never], never)).toEqual(at(1))
    expect(comingSince({ pressedAgainAt: null }, [{ comingAt: at(1), hereAt: at(3) }, never], never)).toEqual(at(1))
    // Somebody is there since the press: nobody waits.
    expect(comingSince({ pressedAgainAt: at(10) }, [{ comingAt: at(1), hereAt: at(11) }, never], never)).toEqual(at(1))
  })
  it('the first one takes it back: it counts from who still comes', () => {
    expect(nobodyCameFrom([comer(4.9)])).toBe(6.9 * MIN)
  })
})

describe('"Solved" and "By mistake" end only what they were said of', () => {
  const again = { pressedAgainAt: at(10) }
  it('said before the person called again, or on a screen that did not know it: it ends nothing', () => {
    expect(calledAgainSince(again, { at: at(9) })).toBe(true)
    expect(calledAgainSince(again, { at: at(11), sawPressAt: at(0) })).toBe(true)
  })
  it('said after it, by who knew it; or nobody called again: it ends the call', () => {
    expect(calledAgainSince(again, { at: at(11), sawPressAt: at(10) })).toBe(false)
    expect(calledAgainSince(again, { at: at(10), sawPressAt: null })).toBe(false)
    expect(calledAgainSince(again, {})).toBe(false)
    expect(calledAgainSince({ pressedAgainAt: null }, { at: at(1), sawPressAt: at(0) })).toBe(false)
  })
})

it('who was there for long and goes is a sign of life: the call is no old one in that second, and half an hour later it is', () => {
  const alone = call()
  expect(isOldCall(alone, [], at(45))).toBe(true)
  expect(isOldCall({ ...alone, leftAt: at(44) }, [], at(45))).toBe(false)
  expect(isOldCall({ ...alone, leftAt: at(44) }, [], at(75))).toBe(true)
  expect(ringDue({ ...alone, leftAt: at(44), rungAt: at(44) }, [], at(46))).toBe(ringDue({ ...alone, sentAt: at(44), createdAt: at(44), rungAt: at(44) }, [], at(46)))
})

it('a word taken back counts if it was said within a shift of the last press: a helper of today, hours later too; never somebody who only looked at a call of yesterday', () => {
  const back = (coming: number, ended: number) => ({ comingAt: at(coming), endedAt: at(ended) })
  expect(leftAtOf(call(), [])).toBeNull()
  expect(leftAtOf(call(), [back(5, 45), back(6, 20)])).toEqual(at(45))
  expect(leftAtOf(call(), [back(4 * 60, 4 * 60 + 30)])).toEqual(at(4 * 60 + 30))
  expect(leftAtOf(call(), [back(8 * 60, 8 * 60 + 1)])).toEqual(at(8 * 60 + 1))
  expect(leftAtOf(call(), [back(8 * 60 + 1, 8 * 60 + 2)])).toBeNull()
  expect(leftAtOf(call({ pressedAgainAt: at(20 * 60) }), [back(19 * 60, 20 * 60 + 5)])).toEqual(at(20 * 60 + 5))
})
