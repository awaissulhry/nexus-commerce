import { describe, expect, it } from 'vitest'
import { saidPromises, type PromiseEvent } from './promise'

/** Which days of an order its customer was ever told: made-up days, one hour between two events. */
const at = (hour: number): Date => new Date(Date.UTC(2027, 0, 10, hour))
const state = (hour: number, status: string): PromiseEvent => ({ at: at(hour), status })
const move = (hour: number, from: string | null, to: string, lineIds: string[] = []): PromiseEvent => ({ at: at(hour), move: { at: at(hour), from, to, lineIds, reason: null } })
const WAIT = 'PENDING_APPROVAL'
const said = (events: PromiseEvent[], current: string | null, firstTyped: string | null = '2027-03-11') => {
  const { first, moves } = saidPromises(events, current, firstTyped)
  return { first, moves: moves.map((entry) => `${entry.from} > ${entry.to}`) }
}

describe('a day is told with our yes, and only then', () => {
  it('written and moved while the order waits: nothing is told; with the yes the day of then, and no change of it', () => {
    const waiting = [state(1, WAIT), move(2, null, '2027-03-11'), move(3, '2027-03-11', '2027-03-18')]
    expect(said(waiting, '2027-03-18')).toEqual({ first: null, moves: [] })
    expect(said([...waiting, state(4, 'CONFIRMED')], '2027-03-18')).toEqual({ first: '2027-03-18', moves: [] })
  })
  it('a new day given together with the yes is the day of the yes, whatever the order of the two rows', () => {
    const before = [state(1, WAIT), move(2, null, '2027-03-11'), move(3, '2027-03-11', '2027-03-18')]
    for (const last of [[move(4, '2027-03-18', '2027-03-25'), state(4, 'CONFIRMED')], [state(4, 'CONFIRMED'), move(4, '2027-03-18', '2027-03-25')]])
      expect(said([...before, ...last], '2027-03-25')).toEqual({ first: '2027-03-25', moves: [] })
  })
  it('a change after the yes is told, from the day they knew', () => {
    expect(said([state(1, WAIT), move(2, '2027-03-11', '2027-03-18'), state(3, 'CONFIRMED'), move(5, '2027-03-18', '2027-04-01')], '2027-04-01')).toEqual({ first: '2027-03-18', moves: ['2027-03-18 > 2027-04-01'] })
  })
  it('a confirmed order that waits again: the day they knew stays the first, and the next yes tells one change', () => {
    const again = [state(1, 'CONFIRMED'), state(2, WAIT), move(3, '2027-03-11', '2027-03-18'), move(4, '2027-03-18', '2027-03-25')]
    expect(said(again, '2027-03-25')).toEqual({ first: null, moves: [] })
    expect(said([...again, state(5, 'CONFIRMED')], '2027-03-25')).toEqual({ first: '2027-03-11', moves: ['2027-03-11 > 2027-03-25'] })
  })
  it('an order that never waited: all of it, as typed; lines moved while it waits are not told, later ones are', () => {
    expect(said([state(1, 'CONFIRMED'), move(2, '2027-03-11', '2027-03-18')], '2027-03-18')).toEqual({ first: '2027-03-11', moves: ['2027-03-11 > 2027-03-18'] })
    expect(said([state(1, WAIT), move(2, '2027-03-11', '2027-03-12', ['line']), state(3, 'CONFIRMED'), move(4, '2027-03-12', '2027-03-20', ['line'])], '2027-03-11')).toEqual({ first: '2027-03-11', moves: ['2027-03-12 > 2027-03-20'] })
  })
  it('confirmed without a day: the first one given is told as the first', () => {
    expect(said([state(1, WAIT), state(2, 'CONFIRMED'), move(3, null, '2027-03-18')], '2027-03-18', '2027-03-18')).toEqual({ first: '2027-03-18', moves: ['null > 2027-03-18'] })
  })
})
