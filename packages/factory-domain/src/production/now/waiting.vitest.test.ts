import { describe, expect, it } from 'vitest'
import { compareWaiting, proposeShares, type ShareableBasket } from './waiting'

const basket = (bundleId: string, extra: Partial<ShareableBasket> = {}): ShareableBasket => ({ bundleId, first: false, late: null, due: null, since: null, departmentId: 'sew', teams: [], ...extra })

describe('the baskets that wait, in the order they are handed out', () => {
  it('"Do this first", then late (days over before the floor’s word), then the day, then who waits longest', () => {
    const rows = [
      basket('far', { due: '2027-05-01', since: '2027-03-01T08:00:00.000Z' }),
      basket('soon-new', { due: '2027-03-12', since: '2027-03-09T08:00:00.000Z' }),
      basket('soon-old', { due: '2027-03-12', since: '2027-03-01T08:00:00.000Z' }),
      basket('no-day'),
      basket('floor', { late: { why: 'FLOOR_SAYS', days: 5 } }),
      basket('over-2', { late: { why: 'DAY_OVER', days: 2 } }),
      basket('over-9', { late: { why: 'DAY_OVER', days: 9 } }),
      basket('first', { first: true }),
    ]
    expect([...rows].sort(compareWaiting).map((row) => row.bundleId)).toEqual(['first', 'over-9', 'over-2', 'floor', 'soon-old', 'soon-new', 'far', 'no-day'])
  })
})

describe('the proposal of "Share out"', () => {
  const ann = { workerId: 'ann', departmentIds: ['sew'], teamIds: ['one'] }
  const bea = { workerId: 'bea', departmentIds: ['sew', 'cut'], teamIds: ['two'] }

  it('one basket for each free person, of a department of theirs, never one of another team', () => {
    expect([...proposeShares([ann, bea], [basket('1', { teams: [{ id: 'two' }] }), basket('2'), basket('3', { departmentId: 'pack' })])]).toEqual([['bea', '1'], ['ann', '2']])
    expect(proposeShares([ann], [basket('1', { teams: [{ id: 'two' }] })]).size).toBe(0)
  })

  it('who can take only one kind gets it, so nobody stands with nothing', () => {
    expect([...proposeShares([bea, ann], [basket('1', { first: true }), basket('2', { departmentId: 'cut' })])].sort()).toEqual([['ann', '1'], ['bea', '2']])
    expect(proposeShares([], [basket('1')]).size).toBe(0)
  })
})
