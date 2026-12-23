import { describe, expect, it } from 'vitest'
import { compareNow, nobodyHas, nowDepartments, nowRowOf, type NowBasket, type NowFacts, type NowPlace } from './rows'
import { PACE_LEAST, pacesOf, workLeftOf } from './pace'

const basket = (bundleId: string, over: Partial<NowBasket> = {}): NowBasket => ({ bundleId, departmentId: 'sew', ready: false, state: 'WAITING', given: false, held: false, since: null, ...over })
const facts = (over: Partial<NowFacts> = {}): NowFacts => ({ calls: [], floorDays: null, late: null, started: true, noTeam: false, givesToPeople: true, officeGives: true, leftToStart: 0, baskets: [basket('b1')], ...over })

describe('Production now: why an order waits, and the one next act', () => {
  it('somebody on the floor asks: the work has stopped, that goes before everything', () => {
    expect(nowRowOf(facts({ calls: ['2026-12-22T07:35:00.000Z'], late: { why: 'DAY_OVER', days: 4 }, floorDays: 2, noTeam: true }))).toMatchObject({ reason: 'CALL', act: 'ANSWER', group: 'DO', filters: ['LATE', 'ASKS', 'NOBODY'] })
  })

  it('baskets nobody has: the ones a press ticks are the waiting ones only', () => {
    const read = nowRowOf(facts({ baskets: [basket('b1'), basket('b2', { state: 'WORKING' }), basket('b3', { given: true }), basket('b4', { held: true }), basket('b5', { ready: true, departmentId: null })] }))
    expect(read).toMatchObject({ reason: 'NOBODY', act: 'GIVE', group: 'DO', about: ['b1'] })
    expect(read.filters).toEqual(['NOBODY', 'HOLD'])
  })

  it('a part that has no work though the rest was started is never hidden behind a rest that is ready; everything on hold goes first', () => {
    const ready = [basket('b1', { ready: true, departmentId: null })]
    expect(nowRowOf(facts({ leftToStart: 1, baskets: ready }))).toMatchObject({ reason: 'PART_LEFT', act: 'START_REST', group: 'DO', filters: ['START', 'READY'] })
    expect(nowRowOf(facts({ leftToStart: 1, baskets: [basket('b1', { state: 'WORKING' })] }))).toMatchObject({ reason: 'PART_LEFT', group: 'DO' })
    expect(nowRowOf(facts({ leftToStart: 1, baskets: [basket('b1', { held: true })] }))).toMatchObject({ reason: 'HOLD', act: 'LET_GO' })
    expect(nowRowOf(facts({ leftToStart: 1, calls: ['2026-12-22T07:35:00.000Z'] }))).toMatchObject({ reason: 'CALL' })
  })

  it('only the team leader gives baskets out there: the office has done its part, so nobody is asked to give; late still goes first', () => {
    const read = nowRowOf(facts({ officeGives: false }))
    expect(read).toMatchObject({ reason: 'NOBODY', act: 'LOOK', group: 'WELL', about: ['b1'], filters: ['NOBODY'] })
    expect(nowRowOf(facts({ officeGives: false, late: { why: 'DAY_OVER', days: 2 } }))).toMatchObject({ reason: 'DAY_OVER', act: 'LATE', group: 'DO' })
    // Who may give there is asked before the day that is over, as before; and no team yet is the office's own act anywhere.
    expect(nowRowOf(facts({ late: { why: 'DAY_OVER', days: 2 } }))).toMatchObject({ reason: 'NOBODY', act: 'GIVE', group: 'DO' })
    expect(nowRowOf(facts({ officeGives: false, noTeam: true }))).toMatchObject({ reason: 'NO_TEAM', act: 'TEAM', group: 'DO' })
  })

  it('a site that gives no basket to a person never says that nobody has it', () => {
    expect(nowRowOf(facts({ givesToPeople: false }))).toMatchObject({ reason: 'WAITS', act: 'LOOK', group: 'WELL', filters: [] })
  })

  it('no team yet goes before nobody: the team is the first act; the chip "Nobody has it" keeps it', () => {
    expect(nowRowOf(facts({ noTeam: true }))).toMatchObject({ reason: 'NO_TEAM', act: 'TEAM', filters: ['NOBODY'], about: ['b1'] })
  })

  it('the floor says late, and the day is over: two reasons, one chip', () => {
    expect(nowRowOf(facts({ floorDays: 2, late: { why: 'FLOOR_SAYS', days: 2 } }))).toMatchObject({ reason: 'FLOOR_SAYS', act: 'LATE', filters: ['LATE', 'ASKS', 'NOBODY'] })
    expect(nowRowOf(facts({ late: { why: 'DAY_OVER', days: 3 }, baskets: [basket('b1', { state: 'WORKING' })] }))).toMatchObject({ reason: 'DAY_OVER', act: 'LATE', group: 'DO', filters: ['LATE'] })
  })

  it('everything on hold: let it go on; one of two on hold: the other one speaks', () => {
    expect(nowRowOf(facts({ baskets: [basket('b1', { held: true })] }))).toMatchObject({ reason: 'HOLD', act: 'LET_GO', about: ['b1'] })
    expect(nowRowOf(facts({ baskets: [basket('b1', { held: true }), basket('b2', { state: 'PAUSED' })] }))).toMatchObject({ reason: 'WORKING', group: 'WELL', filters: ['HOLD'] })
  })

  it('not started, ready, given', () => {
    expect(nowRowOf(facts({ started: false, baskets: [] }))).toMatchObject({ reason: 'TO_START', act: 'START', group: 'DO', filters: ['START'] })
    expect(nowRowOf(facts({ baskets: [basket('b1', { ready: true, departmentId: null })] }))).toMatchObject({ reason: 'READY', act: 'SHIP', group: 'WELL', filters: ['READY'], about: ['b1'] })
    expect(nowRowOf(facts({ baskets: [basket('b1', { given: true })] }))).toMatchObject({ reason: 'GIVEN', act: 'LOOK', group: 'WELL' })
    // Work without a basket (a site that makes none at the print): it waits, and nothing false is said of it.
    expect(nowRowOf(facts({ baskets: [] }))).toMatchObject({ reason: 'WAITS', group: 'WELL', about: [] })
  })

  it('a paused basket has somebody', () => {
    expect(nobodyHas(basket('b1', { state: 'PAUSED' }))).toBe(false)
    expect(nobodyHas(basket('b1'))).toBe(true)
  })
})

describe('the order of the list', () => {
  const row = (key: string, over: Partial<NowPlace> = {}): NowPlace => ({ key, read: { reason: 'NOBODY', group: 'DO' }, late: null, calledAt: null, due: null, ...over })
  it('late first, then stopped, then by day, on hold last; what goes well under them by day', () => {
    const rows = [
      row('well', { read: { reason: 'WORKING', group: 'WELL' }, due: '2026-12-01' }),
      row('hold', { read: { reason: 'HOLD', group: 'DO' }, due: '2026-12-01' }),
      row('noDay'),
      row('soon', { due: '2026-12-23' }),
      row('later', { due: '2027-01-28' }),
      row('call2', { read: { reason: 'CALL', group: 'DO' }, calledAt: '2026-12-22T08:05:00.000Z' }),
      row('call1', { read: { reason: 'CALL', group: 'DO' }, calledAt: '2026-12-22T07:35:00.000Z' }),
      row('late1', { late: { why: 'DAY_OVER', days: 1 } }),
      row('late4', { late: { why: 'DAY_OVER', days: 4 }, read: { reason: 'CALL', group: 'DO' } }),
      row('floor', { late: { why: 'FLOOR_SAYS', days: 5 }, read: { reason: 'FLOOR_SAYS', group: 'DO' }, due: '2026-12-29' }),
    ]
    expect([...rows].sort(compareNow).map((entry) => entry.key)).toEqual(['late4', 'late1', 'call1', 'call2', 'soon', 'floor', 'later', 'noDay', 'hold', 'well'])
  })
})

describe('the departments over the list', () => {
  it('count what stands there; nobody only where a person can have a basket; a ready basket stands nowhere', () => {
    const at = (bundleId: string, over: Partial<NowBasket> = {}, givesToPeople = true) => ({ ...basket(bundleId, over), givesToPeople })
    const counts = nowDepartments([at('b1'), at('b2', { state: 'WORKING' }), at('b3', {}, false), at('b4', { departmentId: 'cut' }), at('b5', { ready: true, departmentId: null })])
    expect(counts.get('sew')).toEqual({ id: 'sew', baskets: 3, nobody: 1 })
    expect(counts.get('cut')).toEqual({ id: 'cut', baskets: 1, nobody: 1 })
    expect(counts.size).toBe(2)
  })
})

describe('how long the waiting work takes, from what was really finished', () => {
  it('says nothing under ten finished baskets, and nothing when nothing waits', () => {
    expect(workLeftOf(9, { finished: PACE_LEAST - 1, days: 10 })).toBeNull()
    expect(workLeftOf(0, { finished: 40, days: 10 })).toBeNull()
    expect(workLeftOf(9, null)).toBeNull()
  })
  it('hours, half a day, days', () => {
    // 20 baskets in 10 days: 2 a day.
    const pace = { finished: 20, days: 10 }
    expect(workLeftOf(1, pace)).toEqual({ unit: 'HALF_DAY', days: 0 })
    expect(workLeftOf(2, pace)).toEqual({ unit: 'DAYS', days: 1 })
    expect(workLeftOf(9, pace)).toEqual({ unit: 'DAYS', days: 5 })
    expect(workLeftOf(1, { finished: 80, days: 10 })).toEqual({ unit: 'HOURS', days: 0 })
  })
  it('the days are the ones on which the site reported work, at most ten of them', () => {
    const finished = Array.from({ length: 12 }, (_, index) => ({ siteId: 's1', departmentId: 'sew', day: `2026-12-${String(index + 1).padStart(2, '0')}`, baskets: 2 }))
    expect(pacesOf(finished).get('sew')).toEqual({ finished: 20, days: 10 })
    // A new factory with three days of work: three days, not ten.
    expect(pacesOf(finished.slice(0, 3)).get('sew')).toEqual({ finished: 6, days: 3 })
    // A day on which only another department finished something is a working day for this one too.
    expect(pacesOf([...finished.slice(0, 3), { siteId: 's1', departmentId: 'cut', day: '2026-12-20', baskets: 5 }]).get('sew')).toEqual({ finished: 6, days: 4 })
  })
})
