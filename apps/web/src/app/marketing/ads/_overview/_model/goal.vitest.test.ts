/** One goal for all ads: what the products earn, and the ideas for a goal. Made-up numbers. */
import { describe, expect, it } from 'vitest'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { bidsSaid, leavesOf, GOALS, linesOfGoal, type IdeasAnswer } from './goal'

const off = { withTax: 40, withoutTax: 26.8, held: 'off' as const }
const summary = (leavesPct: number | null, known: number, leavesTax: object | undefined = off) => ({ shop: { sums: [{ currency: 'EUR', grossRevenueCents: 20_000 }], profit: { sums: [{ currency: 'EUR', spendCents: 1_000, leavesPct, leavesTax, costKnownPct: known, costEstimatedPct: 0 }] } } }) as unknown as AdsPlacesSummary
const idea = (over: Partial<IdeasAnswer['recommendations'][number]> = {}): IdeasAnswer['recommendations'][number] => ({ id: 'bid:t1', category: 'bid', title: 'Lower bid on “warm lamp” (EXACT)', currency: 'EUR', change: { nowCents: 80, nextCents: 55 }, metrics: { clicks: 40, spendCents: 1_200, salesCents: 3_000 }, apply: { kind: 'bid', payload: { changes: [{ targetId: 't1', proposedBidCents: 55 }] } }, ...over })

describe('what a sale leaves before ads', () => {
  it('both numbers, and the goals are counted from the lower one, whichever is in force', () => {
    expect(leavesOf(summary(40, 100))).toMatchObject({ first: 40, second: 26.8, safe: 26.8 }); expect(leavesOf(summary(26.8, 100, { ...off, held: null }))).toMatchObject({ first: 26.8, second: 40, safe: 26.8 })
  })
  it('without the tax of the market there is one number, and no goal is counted from it', () => expect(leavesOf({ ...summary(40, 100), shop: { ...summary(40, 100).shop, profit: { sums: [{ currency: 'EUR', spendCents: 1, leavesPct: 40, costKnownPct: 100, costEstimatedPct: 0 }] } } } as unknown as AdsPlacesSummary)).toMatchObject({ first: 40, second: null }))
  it('is not known with too few costs, and a loss is no goal', () => { expect(leavesOf(summary(40, 10))).toBeNull(); expect(leavesOf(summary(null, 100))).toBeNull(); expect(leavesOf(summary(0, 100, { ...off, withTax: 0, withoutTax: 0 }))).toBeNull() })
  it('the goals are parts of it, never more than all of it', () => expect(GOALS.map((g) => g.part)).toEqual([0.7, 0.85, 1]))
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

describe('what happened to each bid', () => {
  const on = [{ id: '1', targetId: 'a' }, { id: '2', targetId: 'b' }, { id: '3', targetId: 'c' }]
  it('each line says its own: went, was it already, refused', () => {
    const r = bidsSaid(on, { applied: 1, stayed: [{ targetId: 'b', why: null }, { targetId: 'c', why: 'writes are off' }] }, 'On its way')
    expect(r['1']).toEqual({ ok: true, words: 'On its way' }); expect(r['2']).toEqual({ ok: false, words: 'It was this bid already' }); expect(r['3']!.ok).toBe(false); expect(r['3']!.words).not.toBe('')
  })
  it('fewer went and nobody says which: no line claims it', () => { for (const x of Object.values(bidsSaid(on, { applied: 2 }, 'On its way'))) expect(x).toEqual({ ok: false, words: 'Only 2 of 3 went. The change log says which' }) })
  it('an older server that says nothing: all went, as it answered yes', () => { expect(Object.values(bidsSaid(on, {}, 'Gone')).every((x) => x.ok)).toBe(true) })
})
