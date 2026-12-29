/** What a page showed of a search against the plan of now. Made-up names and numbers. */
import { describe, expect, it } from 'vitest'
import { movedItems, type ShownHarvest } from './shown.js'

const block = (id: string, action = 'negate') => ({ adGroup: { id }, action })
const plan = (over: object = {}) => ({ candidateId: 'IT|p1|rain jacket', ok: true, bidCents: 40, destination: { kind: 'existing' as const, adGroup: { id: 'exact-1' }, status: 'will-create' }, sources: [block('auto-1'), block('phrase-1', 'kept')], funnel: [block('broad-1')], ...over })
const moved = (shown: ShownHarvest | undefined, over: object = {}) => movedItems([{ candidateId: 'IT|p1|rain jacket', shown }], [plan(over)]).length === 1
const SHOWN: ShownHarvest = { bidCents: 40, adGroupId: 'exact-1', blocks: ['auto-1', 'broad-1'] }

describe('a press sends what the page showed', () => {
  it('the same: it goes', () => expect(moved(SHOWN)).toBe(false))
  it('🔴 another bid, or a bid where none stood: it does not go', () => expect([moved({ ...SHOWN, bidCents: 90 }), moved({ ...SHOWN, bidCents: null })]).toEqual([true, true]))
  it('🔴 another place, a new campaign, or a block more', () => {
    expect(moved(SHOWN, { destination: { kind: 'existing', adGroup: { id: 'exact-2' }, status: 'will-create' } })).toBe(true)
    expect(moved(SHOWN, { destination: { kind: 'new' } })).toBe(true)
    expect(moved(SHOWN, { sources: [block('auto-1'), block('phrase-1')] })).toBe(true)
  })
  it('a block less is there already, and one that only stands is no block of this press', () => expect([moved(SHOWN, { funnel: [] }), moved(SHOWN, { sources: [block('auto-1'), block('auto-2', 'standing')] })]).toEqual([false, false]))
  it('a keyword that stands there already keeps its own bid: the bid of the row is not sent', () => expect(moved({ ...SHOWN, bidCents: null }, { destination: { kind: 'existing', adGroup: { id: 'exact-1' }, status: 'already-there' } })).toBe(false))
  it('a paused one is switched on with the bid, so it counts', () => expect(moved({ ...SHOWN, bidCents: 90 }, { destination: { kind: 'existing', adGroup: { id: 'exact-1' }, status: 're-enable' } })).toBe(true))
  it('a page that says nothing, or not the bid because money is hidden, is compared only by what it says', () => expect([moved(undefined), moved({}), moved({ adGroupId: 'exact-1' }), moved({ adGroupId: 'exact-2' })]).toEqual([false, false, false, true]))
  it('a search that cannot go is refused with its own reason, not as a change', () => expect([moved({ ...SHOWN, bidCents: 90 }, { ok: false }), movedItems([{ candidateId: 'IT|p1|other', shown: SHOWN }], [plan()])]).toEqual([false, []]))
})
