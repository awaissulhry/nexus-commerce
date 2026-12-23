import { describe, expect, it } from 'vitest'
import { kindKey, LEADER_DAY, mayBeLate, momentOf, proposeTeamShares, shiftLeft, shiftOf, type MayBeLateFacts, type TeamHand, type TeamWaiting } from './leader-day'

const at = (time: string, day = '2026-12-22') => new Date(`${day}T${time}:00.000Z`)
const day = { start: at('08:00'), end: at('18:00') }

describe('the moment follows the leader’s shift', () => {
  it('start, middle, last hour, and still there after it', () => {
    expect(momentOf(day, at('07:30'))).toBe('START')
    expect(momentOf(day, at('08:05'))).toBe('START')
    expect(momentOf(day, at('10:00'))).toBe('MIDDLE')
    expect(momentOf(day, at('13:10'))).toBe('MIDDLE')
    expect(momentOf(day, at('17:00'))).toBe('END')
    expect(momentOf(day, at('18:02'))).toBe('END')
  })
  it('a site with two shifts: the leader of the second has their morning at 14:00', () => {
    const shifts = [{ start: at('06:00'), end: at('14:00') }, { start: at('14:00'), end: at('22:00') }]
    const evening = shiftOf(shifts, [at('13:40')], at('14:05'))
    expect(evening).toBe(shifts[1])
    expect(momentOf(evening, at('14:05'))).toBe('START')
    // The leader of the first still hands over at the same minute.
    const morning = shiftOf(shifts, [at('05:50')], at('14:05'))
    expect(morning).toBe(shifts[0])
    expect(momentOf(morning, at('14:05'))).toBe('END')
  })
  it('a look at the phone at home, hours before, says nothing: the sign-in at the shift does', () => {
    const shifts = [{ start: at('06:00'), end: at('14:00') }, { start: at('14:00'), end: at('22:00') }, { start: at('22:00'), end: at('06:00', '2026-12-23') }]
    // The leader of the afternoon, at 14:47 and at 21:47, minutes before the night.
    expect(shiftOf(shifts, [at('09:00'), at('14:00')], at('14:47'))).toBe(shifts[1])
    expect(shiftOf(shifts, [at('09:00'), at('13:55')], at('21:47'))).toBe(shifts[1])
    // The leader of the morning signs in anew just after the end: it is still their morning.
    expect(shiftOf(shifts, [at('05:50'), at('14:02')], at('14:05'))).toBe(shifts[0])
    // The leader of the night comes half an hour early.
    expect(shiftOf(shifts, [at('09:00'), at('21:30')], at('21:47'))).toBe(shifts[2])
    // Somebody who came late to the morning, and signed in once.
    expect(shiftOf(shifts, [at('09:00')], at('13:00'))).toBe(shifts[0])
  })
  it('a night shift that began yesterday; no shift near; no sign-in known', () => {
    const night = { start: at('22:00', '2026-12-21'), end: at('06:00') }
    expect(shiftOf([night, day], [at('21:50', '2026-12-21')], at('05:30'))).toBe(night)
    expect(shiftOf([day], [], at('02:00'))).toBeNull()
    expect(momentOf(null, at('02:00'))).toBe('START')
    expect(shiftOf([day], [], at('18:30'))).toBe(day)
    expect(shiftOf([day], [at('08:00', '2026-12-21')], at('09:00'))).toBe(day)
  })
  it('a short shift keeps a middle, and how much is left stays between 0 and 1', () => {
    const short = { start: at('08:00'), end: at('11:00') }
    expect(['08:30', '09:30', '10:30'].map((time) => momentOf(short, at(time)))).toEqual(['START', 'MIDDLE', 'END'])
    expect([shiftLeft(day, at('07:00')), shiftLeft(day, at('13:00')), shiftLeft(day, at('19:00')), shiftLeft(null, at('19:00'))]).toEqual([1, 0.5, 0, 1])
  })
})

const hand = (workerId: string, more: Partial<TeamHand> = {}): TeamHand => ({ workerId, here: true, self: false, departmentIds: ['stitch'], has: 0, did: new Set(), notFor: new Set(), ...more })
const basket = (bundleId: string, more: Partial<TeamWaiting> = {}): TeamWaiting => ({ bundleId, first: false, late: null, due: null, since: null, departmentId: 'stitch', styleId: 'suit', operationId: 'sew', ...more })

describe('who gets which basket', () => {
  it('the most urgent basket first; the person with the fewest first, counting what this proposal gives', () => {
    const shares = proposeTeamShares([hand('omar', { has: 1 }), hand('stan')], [basket('c', { due: '2026-12-24' }), basket('a', { due: '2026-12-22' }), basket('b', { due: '2026-12-23' })])
    expect(shares.map((share) => [share.bundleId, share.workerId])).toEqual([['a', 'stan'], ['b', 'omar'], ['c', 'stan']])
  })
  it('two with as many: the one who did this product here before', () => {
    expect(proposeTeamShares([hand('anna'), hand('stan', { did: new Set([kindKey('suit', 'stitch')]) })], [basket('a')])[0]!.workerId).toBe('stan')
    expect(proposeTeamShares([hand('anna'), hand('stan', { did: new Set([kindKey('suit', 'cut')]) })], [basket('a')])[0]!.workerId).toBe('anna')
  })
  it('never somebody who is not here, never the leader, never another department', () => {
    const people = [hand('away', { here: false }), hand('tilde', { self: true }), hand('petra', { departmentIds: ['print'] })]
    expect(proposeTeamShares(people, [basket('a')])).toEqual([{ bundleId: 'a', workerId: null, unfit: false }])
    expect(proposeTeamShares(people, [basket('p', { departmentId: 'print' })])).toEqual([{ bundleId: 'p', workerId: 'petra', unfit: false }])
  })
  it('somebody whose departments nobody wrote down is proposed only when no one of the department is here', () => {
    const open = hand('anna', { departmentIds: [] })
    expect(proposeTeamShares([open, hand('stan', { has: 4 })], [basket('a')])[0]!.workerId).toBe('stan')
    expect(proposeTeamShares([open], [basket('a')])[0]!.workerId).toBe('anna')
    expect(proposeTeamShares([open], [basket('a', { departmentId: null })])[0]!.workerId).toBe('anna')
  })
  it('somebody who is not set up for the step comes after everybody who is, and still before nobody', () => {
    const unfit = hand('anna', { notFor: new Set(['sew']) })
    expect(proposeTeamShares([unfit, hand('stan', { has: 5 })], [basket('a')])[0]!.workerId).toBe('stan')
    expect(proposeTeamShares([unfit], [basket('a')])).toEqual([{ bundleId: 'a', workerId: 'anna', unfit: true }])
    expect(proposeTeamShares([unfit, hand('stan', { has: 5 })], [basket('a', { operationId: 'qc' })])[0]!.workerId).toBe('anna')
  })
  it('one phone screen: at most six at once', () => {
    expect(proposeTeamShares([hand('stan')], Array.from({ length: 9 }, (_, index) => basket(`b${index}`)))).toHaveLength(LEADER_DAY.shares)
  })
})

describe('what may be late', () => {
  const facts = (more: Partial<MayBeLateFacts>): MayBeLateFacts => ({ late: null, promised: '2026-12-22', today: '2026-12-22', stepsLeft: 2, left: 0.5, told: false, ...more })
  it('today: more steps left than fit into the rest of the shift', () => {
    expect(mayBeLate(facts({}))).toBe('MAY')
    expect(mayBeLate(facts({ stepsLeft: 1 }))).toBeNull()
    expect(mayBeLate(facts({ stepsLeft: 1, left: 0.1 }))).toBe('MAY')
  })
  it('tomorrow counts one shift more; a later day says nothing', () => {
    expect(mayBeLate(facts({ promised: '2026-12-23', stepsLeft: 4 }))).toBeNull()
    expect(mayBeLate(facts({ promised: '2026-12-23', stepsLeft: 5 }))).toBe('MAY')
    expect(mayBeLate(facts({ promised: '2026-12-24', stepsLeft: 9 }))).toBeNull()
  })
  it('a day that is over is a fact; what the office was told is not said again; what is finished is not late', () => {
    expect(mayBeLate(facts({ promised: '2026-12-20', late: { why: 'DAY_OVER', days: 2 } }))).toBe('DAY_OVER')
    expect(mayBeLate(facts({ late: { why: 'DAY_OVER', days: 2 }, told: true }))).toBeNull()
    expect(mayBeLate(facts({ stepsLeft: 0 }))).toBeNull()
    expect(mayBeLate(facts({ promised: null }))).toBeNull()
  })
})
