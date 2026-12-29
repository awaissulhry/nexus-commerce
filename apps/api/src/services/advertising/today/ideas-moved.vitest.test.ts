/** An idea sets a fixed value, so a yes to it is one to the value that stood beside it: another one now, and nothing is sent. Made-up names. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ bid: 35, budget: 20, apply: vi.fn(async (_: unknown) => ({ ok: true, result: { applied: 1 } })), settle: vi.fn(async () => undefined) }))
vi.mock('../../../db.js', () => ({ default: { adTarget: { findUnique: async () => ({ bidCents: h.bid }) }, campaign: { findUnique: async () => ({ dailyBudget: h.budget }) } } }))
vi.mock('../ads-recommendations.service.js', () => ({ applyRecommendation: h.apply }))
vi.mock('../ads-recommendation-mutes.service.js', () => ({ settleRecommendations: h.settle }))
vi.mock('../person-window.js', () => ({ inPersonsWindow: async (_: unknown, work: () => Promise<unknown>) => ({ result: await work(), queued: [] }), stopFields: () => ({}) }))
const { IDEAS_BODY, yesToIdeas } = await import('./ideas.js')

const bid = (now?: number) => ({ id: 'bid:t1', kind: 'bid' as const, payload: { changes: [{ targetId: 't1', proposedBidCents: 42 }] }, ...(now === undefined ? {} : { shown: { now } }) })
const budget = (now: number) => ({ id: 'budget:c', kind: 'budget' as const, payload: { changes: [{ campaignId: 'c', proposedBudgetCents: 2400 }] }, shown: { now } })
beforeEach(() => { vi.clearAllMocks(); h.bid = 35; h.budget = 20 })

describe('a yes to an idea', () => {
  it('goes when the bid and the budget are the ones of the page', async () => { expect((await yesToIdeas([bid(35), budget(2000)], {}, 'user:u')).map((a) => a.ok)).toEqual([true, true]); expect(h.apply).toHaveBeenCalledTimes(2) })
  it('🔴 another one meanwhile: nothing is sent, the idea is not put aside, and the answer has the number of now', async () => {
    h.bid = 150; h.budget = 90
    expect(await yesToIdeas([bid(35), budget(2000)], {}, 'user:u')).toMatchObject([{ ok: false, changed: { unit: 'bid', now: 150, next: 42 } }, { ok: false, changed: { unit: 'budget', now: 9000, next: 2400 } }])
    expect([h.apply.mock.calls.length, h.settle.mock.calls.length]).toEqual([0, 0])
    expect((await yesToIdeas([bid(150)], {}, 'user:u'))[0]!.ok).toBe(true)
  })
  it('it stands there already, or an old page says nothing: as before', async () => { h.bid = 42; expect((await yesToIdeas([bid(35), bid()], {}, 'user:u')).map((a) => a.ok)).toEqual([true, true]) })
  it('the request takes the two numbers and nothing else of it', () => expect(IDEAS_BODY.parse({ ideas: [{ ...bid(35), shown: { now: 35, next: 42, stamp: 'x' } }] }).ideas[0]!.shown).toEqual({ now: 35, next: 42 }))
  it('🔴 counted anew under the same id: the page drew 1.50 → 0.42, and the change that came with the yes was 1.80', async () => {
    h.bid = 150; const anew = { ...bid(150), payload: { changes: [{ targetId: 't1', proposedBidCents: 180 }] }, shown: { now: 150, next: 42 } }
    expect(await yesToIdeas([anew], {}, 'user:u')).toMatchObject([{ ok: false, changed: { now: 150, next: 180 } }]); expect(h.apply).not.toHaveBeenCalled()
    expect((await yesToIdeas([{ ...anew, shown: { now: 150, next: 180 } }], {}, 'user:u'))[0]!.ok).toBe(true)
  })
})
