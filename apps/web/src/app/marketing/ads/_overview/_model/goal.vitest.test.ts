/** One goal for all ads: what the products earn, and the ideas for a goal. Made-up numbers. */
import { describe, expect, it } from 'vitest'
import type { AdsPlacesSummary, AdsTaxPair } from '@nexus/shared/ads-places'
import { bidsSaid, GOALS, goalTarget, leavesOf, leftOutWords, linesOfGoal, type IdeasAnswer } from './goal'

const summary = (leavesPct: number | null, leavesTax?: AdsTaxPair) => ({ shop: { sums: [], profit: { sums: [{ currency: 'GBP', spendCents: 1, leavesPct: 9, costKnownPct: 100, costEstimatedPct: 0 }, { currency: 'EUR', spendCents: 1_000, leavesPct, ...(leavesTax ? { leavesTax } : {}), costKnownPct: 100, costEstimatedPct: 0 }] } } }) as unknown as AdsPlacesSummary
const idea = (over: Partial<IdeasAnswer['recommendations'][number]> = {}): IdeasAnswer['recommendations'][number] => ({ id: 'bid:t1', category: 'bid', title: 'Lower bid on “warm lamp” (EXACT)', currency: 'EUR', change: { nowCents: 80, nextCents: 55 }, metrics: { clicks: 40, spendCents: 1_200, salesCents: 3_000 }, apply: { kind: 'bid', payload: { changes: [{ targetId: 't1', proposedBidCents: 55 }] } }, ...over })

describe('what a sale leaves before ads', () => {
  it('both numbers of the server, at the money with the highest ads cost; a goal is counted from the lower one', () => { const l = leavesOf(summary(52.3, { withTax: 52.3, withoutTax: 41.8, held: 'off' })); expect(l).toMatchObject({ first: 52.3, second: 41.8, safe: 41.8 }); expect(GOALS.map((g) => goalTarget(l, g.id))).toEqual([20, 29, 41]) })
  it('the goals stay on the lower number when that one is in force; without the tax of the market there is one number, and no goal is counted from it', () => {
    const l = leavesOf(summary(41.8, { withTax: 52.3, withoutTax: 41.8, held: null })); expect(l).toMatchObject({ first: 41.8, second: 52.3, safe: 41.8 }); expect(GOALS.map((g) => goalTarget(l, g.id))).toEqual([20, 29, 41])
    const none = leavesOf(summary(52.3)); expect(none).toMatchObject({ first: 52.3, second: null, safe: null }); expect(goalTarget(none, 'earn')).toBeNull()
  })
  it('is not known with too few costs, and a loss is no goal', () => { expect(leavesOf(summary(null))).toBeNull(); expect(goalTarget(leavesOf(summary(0, { withTax: 0, withoutTax: 0, held: 'off' })), 'grow')).toBeNull(); expect(goalTarget(null, 'earn')).toBeNull(); expect(goalTarget(leavesOf(summary(9, { withTax: 9, withoutTax: 0, held: 'off' })), 'grow')).toBeNull() })
  it('the goals are parts of it, never more than all of it', () => expect(GOALS.map((g) => g.part)).toEqual([0.5, 0.7, 1]))
})
describe('the ideas', () => {
  it('a bid of now and next, the most expensive keyword first', () => {
    const l = linesOfGoal({ recommendations: [idea(), idea({ id: 'bid:t2', title: 'Raise bid on “lamp” (TARGETING)', currency: 'GBP', change: { nowCents: 20, nextCents: 30 }, metrics: { clicks: 9, spendCents: 5_000, salesCents: 0 }, apply: { kind: 'bid', payload: { changes: [{ targetId: 't2', proposedBidCents: 30 }] } } })] })
    expect(l).toMatchObject([{ targetId: 't2', name: 'lamp', match: 'Automatic', currency: 'GBP', nowCents: 20, nextCents: 30, acos: null }, { targetId: 't1', name: 'warm lamp', match: 'Exact', nowCents: 80, nextCents: 55, acos: 40 }])
  })
  it('only bids: another idea, or one without its two bids, is left out and not guessed', () => {
    expect(linesOfGoal({ recommendations: [idea({ category: 'budget' }), idea({ apply: null }), idea({ change: undefined })] })).toEqual([])
  })
})

describe('what is not in the list', () => {
  const words = (total: number, byReason: Record<string, number> = {}) => leftOutWords({ leftOut: { total, byReason }, recommendations: [] })
  it('says what a person can do about it; the rest is counted', () => expect([words(28, { otherAds: 23, atOwnLimit: 1, lately: 2, notEnabled: 2 }), words(1, { leverHeld: 1 }), words(0), leftOutWords({ recommendations: [] })]).toEqual([
    '23 ideas are for Sponsored Brands or Display: change them at Amazon. 1 idea is at a limit of yours already. 2 wait: their bids were changed in the last 3 days. 2 ideas are left out.', '1 idea is left out.', '', '']))
})
describe('what happened to each bid', () => {
  const on = ['a', 'b', 'c'].map((targetId, i) => ({ id: String(i + 1), targetId, currency: 'GBP' }))
  it('each line says its own: went, was it already, refused', () => {
    const r = bidsSaid(on, { applied: 1, stayed: [{ targetId: 'b', why: null }, { targetId: 'c', why: 'writes are off' }] }, 'On its way')
    expect(r['1']).toEqual({ ok: true, words: 'On its way' }); expect(r['2']).toEqual({ ok: false, words: 'It was this bid already' }); expect(r['3']!.ok).toBe(false); expect(r['3']!.words).not.toBe('')
  })
  it('a refusal says an amount in the money of its line', () => expect(bidsSaid(on, { applied: 2, stayed: [{ targetId: 'b', why: 'bid 90¢ exceeds the 70¢ ceiling (Campaign.maxBidCents on c1)' }] }, 'On its way')['2']!.words).toMatch(/£0\.90.*£0\.70/))
  it('fewer went and nobody says which: no line claims it', () => { for (const x of Object.values(bidsSaid(on, { applied: 2 }, 'On its way'))) expect(x).toEqual({ ok: false, words: 'Only 2 of 3 went. The change log says which' }) })
  it('an older server that says nothing: all went, as it answered yes', () => { expect(Object.values(bidsSaid(on, {}, 'Gone')).every((x) => x.ok)).toBe(true) })
})
