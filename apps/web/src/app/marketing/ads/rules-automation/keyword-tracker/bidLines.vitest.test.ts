import { describe, expect, it } from 'vitest'
import { centsOf, heardOf, highest, linesFor, matchWord, perDay, sendingOf, usual } from './bidLines'
import { changed, line } from './fixtures'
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

describe('after the press', () => {
  const AT = Date.parse('2026-12-20T09:20:00.000Z'), own = (id: string, o: Parameters<typeof changed>[1] = {}) => changed(id, { entity: { id: 't1', name: 'race jacket' }, ...o })
  it('bids that went and were taken back are never called "stopped": they were at the shop', () => {
    expect(sendingOf({ waits: true, marked: true, back: null })).toBe('waits')
    expect(sendingOf({ waits: false, marked: false, back: null })).toBe('stopped')
    expect(sendingOf({ waits: false, marked: true, back: null })).toBe('went')
    expect(sendingOf({ waits: false, marked: false, back: 'busy' })).toBe('went')
    expect(sendingOf({ waits: false, marked: false, back: { ok: true } })).toBe('back')
    expect(sendingOf({ waits: false, marked: false, back: { ok: false } })).toBe('went')
  })
  it('a line hears its own change, not the one that was stopped half a minute before', () => {
    const items = [own('b', { at: '2026-12-20T09:20:01.000Z', newValue: '44', delivery: { state: 'APPLIED', lastError: null } }), own('a', { at: '2026-12-20T09:19:30.000Z', newValue: '44', stopped: {}, delivery: { state: 'CANCELLED', lastError: null } }), own('o', { at: '2026-12-20T09:19:20.000Z', newValue: '50', delivery: { state: 'APPLIED', lastError: null } })]
    expect(heardOf(items, 44, AT).get('t1')).toMatchObject({ state: 'live' })
    expect(heardOf(items.slice(1), 44, AT).size).toBe(0)
  })
  it('taken back, refused and too old', () => {
    expect(heardOf([own('u', { at: '2026-12-20T09:21:00.000Z', newValue: '40' }), own('a', { newValue: '44', undo: { eligible: false, reason: 'Already undone.', groupedWith: 1, changeSetId: null } })], 44, AT).get('t1')).toMatchObject({ state: 'undone', undo: null })
    expect(heardOf([own('a', { newValue: '44', delivery: { state: 'FAILED', lastError: 'Too low for this category' } })], 44, AT).get('t1')).toMatchObject({ state: 'failed', why: 'Too low for this category' })
    expect(heardOf([own('a', { at: '2026-12-20T08:00:00.000Z', newValue: '44' })], 44, AT).size).toBe(0)
  })
})
