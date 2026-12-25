import { describe, expect, it } from 'vitest'
import { centsOf, highest, linesFor, matchWord, perDay, usual } from './bidLines'
import { line } from './fixtures'
import type { BidLook, LeftOut } from './rankTypes'

const look = (lines: Array<[string, LeftOut | null]>): BidLook => ({ requestedBidCents: 50, floorCents: 5, canPropose: true, ceiling: { verdict: 'OK', message: '', capCents: null, remainingCents: null }, committed: { pendingCount: 0, pendingCents: 0 }, highestUniformAllowedCents: null, lines: lines.map(([id, why]) => ({ id, why })) })

describe('one number for all lines of a search', () => {
  it('a line that cannot take it is left out with its reason; the others are not touched', () => {
    const lines = [line('a'), line('b', { maxCents: 45 }), line('c', { open: false }), line('d', { state: 'sleeps', bidCents: 2 }), line('e'), line('f', { bidCents: 50 }), line('g', { minCents: 60 })]
    const out = linesFor(lines, look([['a', null], ['b', 'over_campaign_ceiling'], ['c', 'not_write_enabled'], ['d', 'suppressed_flag'], ['f', 'no_change'], ['g', 'below_floor']]), 'IT')
    expect(out.map((l) => l.why?.words ?? null)).toEqual([null, 'Your highest bid here is €0.45', 'Nexus may not change this campaign', 'It sleeps, and stays asleep', 'It is new since you opened this window. Open it again', 'It has this bid already', 'The lowest bid is €0.60'])
  })
  it('what the server would refuse only while it sends is said before: a campaign that is held low, locked bids, an archived line', () => {
    const out = linesFor([line('a', { state: 'heldLow', bidCents: 2 }), line('b', { open: false }), line('c', { state: 'archived' })], look([['a', null], ['b', null], ['c', null]]), 'IT')
    expect(out.map((l) => l.why?.words)).toEqual(['Its campaign is held low now. When that ends, the old bid comes back, over yours', 'Somebody locked the bids of this campaign', 'It is archived'])
  })
  it('the money of a day moves with the bid; lines that are left out cost nothing more', () => {
    expect(perDay(linesFor([line('a'), line('b', { bidCents: 50 })], look([['a', null], ['b', 'no_change']]), 'IT'), 50)).toBeCloseTo(25, 5)
    expect(perDay(linesFor([line('a', { spendCents: undefined })], null, 'IT'), 50)).toBeNull()
  })
  it('the number every open campaign takes, and the bid in the middle of the lines that run', () => {
    expect([highest([line('a'), line('b', { maxCents: 80 }), line('c', { maxCents: 10, open: false }), line('d', { maxCents: null })]), highest([line('a', { maxCents: null })])]).toEqual([80, null])
    expect(usual([line('a'), line('b', { normalCents: 90 }), line('c', { normalCents: 60 }), line('d', { state: 'sleeps', normalCents: 2 })])).toBe(60)
  })
  it('a price as a person types it', () => { expect(['0.45', '0,45', '1', '.5', '0.456', 'x', ''].map(centsOf)).toEqual([45, 45, 100, null, null, null, null]) })
  it('the match in words', () => { expect(['EXACT', 'phrase', 'CLOSE_MATCH'].map(matchWord)).toEqual(['Exact', 'Phrase', 'Close match']) })
})
