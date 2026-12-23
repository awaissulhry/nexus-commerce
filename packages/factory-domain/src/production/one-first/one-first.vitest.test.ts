import { describe, expect, it } from 'vitest'
import { nowRowOf, type NowFacts } from '../now/rows'
import { FIRST_REFUSALS, firstRefusal, firstStepOf } from './rules'

const facts = { status: 'CONFIRMED', startable: ['CONFIRMED', 'IN_PRODUCTION'], printed: false, live: false, open: 12, openHere: 4 }

describe('one piece first', () => {
  it('of a confirmed order that is not started, one at a time, of a piece that is still to make', () => {
    expect(firstRefusal(facts)).toBeNull()
    expect(firstRefusal({ ...facts, live: true })).toBe('ONE_ALREADY')
    expect(firstRefusal({ ...facts, printed: true })).toBe('STARTED')
    expect(firstRefusal({ ...facts, status: 'DRAFT' })).toBe('NOT_CONFIRMED')
    expect(firstRefusal({ ...facts, openHere: 0 })).toBe('NOTHING_OPEN')
    expect(firstRefusal({ ...facts, open: 1, openHere: 1 })).toBe('ONLY_ONE')
    for (const words of Object.values(FIRST_REFUSALS)) expect(words.en !== words.it && words.en.length > 0 && words.it.length > 0).toBe(true)
  })

  it('where it stands: on the floor, waiting for the answer, answered; gone when the rest is started or it was taken back', () => {
    const piece = { state: 'MAKING' as const, ready: false, restStarted: false }
    expect(firstStepOf(piece)).toBe('MAKING')
    expect(firstStepOf({ ...piece, ready: true })).toBe('WAITS')
    expect(firstStepOf({ ...piece, state: 'SAID_YES' })).toBe('YES')
    expect(firstStepOf({ ...piece, state: 'CHANGE', ready: true })).toBe('CHANGE')
    expect(firstStepOf({ ...piece, state: 'SAID_YES', restStarted: true })).toBeNull()
    expect(firstStepOf({ ...piece, state: 'TAKEN_BACK' })).toBeNull()
    expect(firstStepOf(null)).toBeNull()
  })

  it('Production › Now: a call goes first, then the answer; one ready piece is never an order that is ready', () => {
    const basket = { bundleId: 'b1', departmentId: null, ready: true, state: 'WAITING' as const, given: false, held: false, since: null }
    const row: NowFacts = { calls: [], floorDays: null, late: null, started: true, noTeam: false, givesToPeople: true, baskets: [basket] }
    expect(nowRowOf(row).reason).toBe('READY')
    expect(nowRowOf({ ...row, first: 'WAITS' })).toMatchObject({ reason: 'FIRST_WAITS', act: 'FIRST', group: 'DO' })
    expect(nowRowOf({ ...row, first: 'WAITS' }).filters).not.toContain('READY')
    expect(nowRowOf({ ...row, first: 'YES' })).toMatchObject({ reason: 'FIRST_YES', act: 'REST', group: 'DO' })
    expect(nowRowOf({ ...row, first: 'YES' }).filters).toContain('START')
    expect(nowRowOf({ ...row, first: 'CHANGE', calls: ['2027-01-01T08:00:00.000Z'] }).reason).toBe('CALL')
    expect(nowRowOf({ ...row, first: 'MAKING', baskets: [{ ...basket, ready: false, departmentId: 'cut' }] }).reason).toBe('NOBODY')
  })
})
