/**
 * The other doors of a yes: "Pay less in the weak places", the proposal of an AI goal, and a question on eBay. Two people at once, a
 * second press after a lost answer, and a value that moved: one answer, one step. PGlite with the production schema; made-up names.
 */
import cookie from '@fastify/cookie'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, gateMock, inside, OPEN, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('./ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
// The optimizer of a goal: every bid 20% up, from the bid of this moment, as the real one counts from it.
vi.mock('./ads-bid-optimizer.service.js', async (original) => ({ ...(await original<object>()), previewBidOptimization: async () => ({ targetAcos: 0.3, profitMode: false, bayesian: true, held: [], proposals: await inside(async () => [await db().adTarget.findUniqueOrThrow({ where: { id: 't1' } })].map((t: Json) => ({ targetId: t.id, expression: t.id, matchType: 'EXACT', currentBidCents: t.bidCents, proposedBidCents: Math.round(t.bidCents * 1.2), deltaCents: 7, acos: null, spendCents: 0, salesCents: 0, clicks: 0, reason: 'test', targetAcosUsed: 0.3, targetBasis: 'flat', targetSource: 'flat', sources: {}, limits: null }))) }) }))
const ebay = vi.hoisted(() => ({ sent: [] as unknown[], fails: false, slow: 0 }))
vi.mock('../marketing/ebay-ads-write.service.js', async (original) => {
  const send = async (_ctx: unknown, campaignId: string, items: unknown[]) => { if (ebay.slow) await new Promise((d) => setTimeout(d, ebay.slow)); if (ebay.fails) throw new Error('eBay said no'); ebay.sent.push({ campaignId, ...(items[0] as object) }); return { mode: 'live', results: [{ ok: true }] } }
  const promote = async (ctx: unknown, input: { campaignId: string; items: Array<{ listingId: string }> }) => { await send(ctx, input.campaignId, [{ count: input.items.length }]); return { mode: 'live', results: input.items.map((i) => ({ ok: true, key: i.listingId })) } }
  return { ...(await original<object>()), setAdRates: send, updateKeywords: send, promoteListings: promote }
})

type Json = Record<string, any>
let app: FastifyInstance, n = 0
const call = async (url: string, payload: object = {}) => { const r = await app.inject({ method: 'POST', url: `/api${url}`, payload }); return { status: r.statusCode, body: r.json() as Json } }
const person = () => ({ stopWindow: 'person', pressId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` }), wait = (ms: number) => new Promise((d) => setTimeout(d, ms))
const bids = () => inside(async () => (await db().adTarget.findMany({ orderBy: { id: 'asc' } })).map((t: Json) => t.bidCents)), places = () => inside(async () => ((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dynamicBidding as Json)?.placementBidding)
const coming = () => inside(async () => (await db().adMutation.findMany({ where: { field: 'PLACEMENT_TOP', state: 'PENDING' } })).map((m: Json) => Number(m.intendedValue)))

beforeAll(async () => {
  await openWorld()
  app = Fastify(); await app.register(cookie)
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  for (const routes of await Promise.all([import('../../routes/advertising.routes.js'), import('../../routes/advertising-money-pages.routes.js'), import('../../routes/advertising-ai.routes.js'), import('../../routes/advertising-press.routes.js')])) await app.register(routes.default as never, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { await app?.close(); await closeWorld() }, 30_000)
beforeEach(async () => { await resetWorld(); world.gate = () => OPEN; ebay.sent = []; ebay.fails = false; ebay.slow = 0; await weak() })
const weak = () => inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 30 }] } } }))

describe('pay less in the weak places', () => {
  /** The page: middle bid 0.35, best place +30%; "20% less" shows 0.28, +63%. */
  const saw = { middleBidCents: 35, pct: 30 }
  const less = (more: object = { saw }) => call('/advertising/money-pages/pay-less', { ...person(), campaigns: [{ id: 'c', best: 'top', ...more }], lessPct: 20 })
  const line = (r: { body: Json }) => r.body.lines[0]
  it('once: every bid 20% down, the best place up by as much', async () => { expect([line(await less()).ok, await bids(), await coming()]).toEqual([true, [28, 48], [63]]) })
  it('🔴 a second press after a lost answer, inside the 20 seconds: the % waits, so Nexus still holds +30%', async () => {
    await less()
    for (const more of [{ saw }, {}]) expect(line(await less(more))).toMatchObject({ ok: false, error: expect.stringMatching(/^Somebody is just changing/) })
    expect([await bids(), await coming()]).toEqual([[28, 48], [63]])
  })
  it('🔴 two at the same moment: one of them', async () => {
    for (let k = 0; k < 10; k++) {
      await resetWorld(); await weak()
      const r = await Promise.all([less(), wait(k * 6).then(() => less())])
      expect([r.filter((x) => line(x).ok).length, await bids(), await coming()], `round ${k}`).toEqual([1, [28, 48], [63]])
    }
  }, 120_000)
  it('🔴 the numbers moved since the page was read: refused, with what they are now', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 50 } }))
    expect(line(await less())).toMatchObject({ ok: false, changed: { middleBidCents: 50, pct: 30 } })
    expect([await bids(), await coming()]).toEqual([[50, 60], []])
    expect(line(await less({ saw: { middleBidCents: 50, pct: 30 } })).ok).toBe(true)
  })
  it('stopped in time: all as before, and it can be asked again', async () => {
    const r = await less(); expect((await call('/advertising/mutations/stop', { pressId: r.body.pressId })).body.ok).toBe(true)
    expect([await bids(), await coming(), line(await less()).ok]).toEqual([[35, 60], [], true])
  })
  it('the process ended in the middle: the campaign is free again after some minutes', async () => {
    const { takeTurn } = await import('./press-record.js'), { stopLeftPresses } = await import('./left-presses.js')
    expect(await inside(() => takeTurn('pay-less:c', null))).not.toBeNull()
    expect(line(await less()).ok).toBe(false)
    await inside(() => stopLeftPresses(new Date(Date.now() + 4 * 60_000)))
    expect(line(await less()).ok).toBe(true)
  })
})

describe('the proposal of an AI goal', () => {
  const goal = () => inside(async () => {
    await db().autopilotPlan.deleteMany({}); await db().autopilotPlan.create({ data: { id: 'pl', name: 'Test goal', marketplace: 'IT', autonomy: 'SUGGEST', campaignIds: ['c'], guardrails: { maxBidMovePct: 50 } } as never })
    await db().autopilotDecision.create({ data: { id: 'd1', planId: 'pl', cycle: 'fast', module: 'bid', campaignId: 'c', action: 'BID_RAISE', reason: 'test', after: { targetAcosPct: 30 } } as never })
  })
  const now_ = () => now(), now = () => inside(async () => { const d = await db().autopilotDecision.findMany({}); return d.map((x: Json) => x.status) }), yes = () => call('/advertising/ai-decisions/d1/approve', person())
  it('🔴 two people at once: the bid goes up once', async () => {
    for (let k = 0; k < 10; k++) {
      await resetWorld(); await goal()
      const r = await Promise.all([yes(), wait(k * 5).then(yes)])
      expect([r.filter((x) => x.body.ok).length, (await bids())[0], await now()], `round ${k}`).toEqual([1, 42, ['APPLIED']])
    }
  }, 120_000)
  it('🔴 yes against no: one of them, and the bid says the same', async () => {
    for (let k = 0; k < 8; k++) {
      await resetWorld(); await goal()
      await Promise.all([yes(), wait(k * 5).then(() => call('/advertising/ai-decisions/d1/dismiss'))]); const [said] = await now()
      expect([said, (await bids())[0]], `round ${k}`).toEqual(said === 'APPLIED' ? ['APPLIED', 42] : [said, 35]); expect(said).not.toBe('PROPOSED')
    }
  }, 120_000)
  it('🔴 a budget that moved since: 20 → 24 is no yes to a cut from 100, nor to a jump from 5', async () => {
    for (const now of [100, 5]) {
      await resetWorld(); await goal()
      await inside(() => db().autopilotDecision.update({ where: { id: 'd1' }, data: { module: 'budget', action: 'BUDGET_UP', before: { cents: 2000 }, after: { cents: 2400 } } as never })); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dailyBudget: now } }))
      const held = async () => inside(async () => Number((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dailyBudget)), a = (await yes()).body
      expect([a.ok, a.changed, await held()]).toEqual([false, { unit: 'budget', now: now * 100, next: 2400, stamp: '' }, now]); expect(await now_()).toEqual(['PROPOSED'])
      // They looked again, at the budget of now, and still want 24.
      const b = (await call('/advertising/ai-decisions/bulk', { ...person(), ops: [{ id: 'd1', kind: 'approve', shown: { now: now * 100 } }] })).body.results[0]
      expect([b.ok, await held()]).toEqual([true, 24])
    }
  })
  it('stopped in time it waits again, and can be said yes to again', async () => {
    await goal(); const r = await yes(); await call('/advertising/mutations/stop', { pressId: r.body.pressId })
    expect([await now(), (await bids())[0], (await yes()).body.ok]).toEqual([['PROPOSED'], 35, true])
  })
  it('🔴 the process ends after it was taken: it waits again', async () => {
    const { takeDecision, settleLeftCards } = await import('./yes-taken.js'); await goal(); await inside(() => takeDecision('d1'))
    expect([await inside(() => settleLeftCards(new Date(Date.now() + 4 * 60_000))), await now()]).toEqual([{ back: 1, done: 0 }, ['PROPOSED']])
  })
})

describe('a proposal of the Keyword Tracker', () => {
  const make = () => inside(async () => { await db().keywordBidProposal.deleteMany({}); await db().keywordBidProposal.create({ data: { id: 'k1', marketplace: 'IT', term: 'kw t1', requestedBidCents: 50, matchedTargets: 1, matchedCampaigns: 1, actionableTargets: 1, actionableCampaigns: 1, excludedByReason: {}, targetIds: ['t1'], commitmentCents: 50, ceilingVerdict: 'OK', ceilingMessage: '', confirmationText: '' } as never }) })
  const taken = async () => import('./yes-taken.js'), row = () => inside(async () => { const r = await db().keywordBidProposal.findUniqueOrThrow({ where: { id: 'k1' } }); return [r.status, r.executionId] })
  it('🔴 taken once; given back when nothing was written, and after some minutes when the process ended', async () => {
    const { takeProposal, giveProposalBack, settleLeftCards } = await taken(); await make()
    const both = await inside(() => Promise.all([takeProposal('k1'), takeProposal('k1')])), token = both.find(Boolean)!
    expect(both.filter(Boolean)).toHaveLength(1); await inside(() => giveProposalBack('k1', token)); expect(await row()).toEqual(['PROPOSED', null])
    await inside(() => takeProposal('k1')); expect(await inside(() => settleLeftCards())).toMatchObject({ back: 0 })
    expect([await inside(() => settleLeftCards(new Date(Date.now() + 4 * 60_000))), await row()]).toEqual([{ back: 1, done: 0 }, ['PROPOSED', null]])
  })
})

describe('a question on eBay', () => {
  const ask = (kind = 'adjust_ad_rate', action: object = { from: '6%', to: '8%' }) => inside(async () => {
    const d = db(); await d.ebayAdsProposal.deleteMany({}); await d.ebayCampaign.deleteMany({}); await d.channelConnection.deleteMany({})
    await d.channelConnection.create({ data: { id: 'cc', channelType: 'EBAY' } as never })
    await d.ebayCampaign.create({ data: { id: 'ec', channelConnectionId: 'cc', marketplace: 'EBAY_IT', externalCampaignId: 'x', name: 'Test', fundingStrategy: 'COST_PER_SALE', status: 'RUNNING', startDate: new Date('2026-01-01') } as never })
    await d.ebayAdGroup.create({ data: { id: 'eg', campaignId: 'ec', externalAdGroupId: 'xg', name: 'G', status: 'ACTIVE' } as never })
    await d.ebayAd.create({ data: { id: 'ea', campaignId: 'ec', marketplace: 'EBAY_IT', listingId: 'l1', bidPercentage: 6, status: 'ACTIVE' } as never })
    await d.ebayKeyword.create({ data: { id: 'ek', campaignId: 'ec', adGroupId: 'eg', externalKeywordId: 'xk', text: 'lamp', matchType: 'EXACT', bidCents: 50, status: 'ACTIVE' } as never })
    await d.ebayAdsProposal.create({ data: { id: 'p1', kind, entityRef: kind === 'adjust_ad_rate' ? { campaignId: 'ec', listingId: 'l1' } : { campaignId: 'ec', keywordId: 'ek' }, proposedAction: action, proposedKey: 'k', expiresAt: new Date(Date.now() + 86_400_000) } as never })
  })
  const decide = async (decision: 'approve' | 'reject' = 'approve', more: object = {}) => (await inside(async () => (await import('../marketing/ebay-ads-automation.service.js')).decideProposals('u-1', ['p1'], decision, undefined, more)))[0] as Json
  const status = () => inside(async () => (await db().ebayAdsProposal.findUniqueOrThrow({ where: { id: 'p1' } })).status)
  it('🔴 two at once: eBay is asked once', async () => {
    await ask(); ebay.slow = 60; const r = await Promise.all([decide(), wait(15).then(() => decide())])
    expect([r.map((x) => x.ok).sort(), ebay.sent.length, await status()]).toEqual([[false, true], 1, 'APPLIED'])
  })
  it('🔴 a no while the yes is at eBay: the yes stands', async () => {
    await ask(); ebay.slow = 60; const [a, b] = await Promise.all([decide(), wait(15).then(() => decide('reject'))])
    expect([a.ok, b.ok, ebay.sent.length, await status()]).toEqual([true, false, 1, 'APPLIED'])
  })
  it('🔴 the rate moved since the rule asked: nothing is sent, and the answer says what it is', async () => {
    await ask(); await inside(() => db().ebayAd.update({ where: { id: 'ea' }, data: { bidPercentage: 12 } }))
    expect(await decide()).toMatchObject({ ok: false, changed: { now: '12%', next: '8%' }, detail: 'It is 12% now, not 6%, and this yes would set 8%. Nothing was sent. Look again.' })
    expect([ebay.sent, await status()]).toEqual([[], 'PENDING'])
    // They look again, at 12%, and still want 8%.
    expect((await decide('approve', { p1: { now: '12%' } })).ok).toBe(true)
  })
  it('the bid of a keyword the same; as it was asked, it goes', async () => {
    await ask('bid_down_keyword', { from: '€0.50', to: '€0.40' }); expect((await decide()).ok).toBe(true); expect(ebay.sent).toEqual([{ campaignId: 'ec', keywordId: 'ek', bidCents: 40 }])
    await ask('bid_down_keyword', { from: '€0.50', to: '€0.40' }); await inside(() => db().ebayKeyword.update({ where: { id: 'ek' }, data: { bidCents: 30 } })); expect((await decide()).changed).toMatchObject({ now: '€0.30', next: '€0.40' })
  })
  it('🔴 the new value is another one than the page showed, and the old one is the same: a bid and a rate', async () => {
    await ask('bid_down_keyword', { from: '€0.50', to: '€0.20' })
    expect(await decide('approve', { p1: { now: '€0.50', next: '€0.40' } })).toMatchObject({ ok: false, changed: { now: '€0.50', next: '€0.20' }, detail: 'This question asks for something else now: €0.50 → €0.20. Nothing was sent. Look again.' })
    await ask('adjust_ad_rate', { from: '6%', to: '10%' }); expect(await decide('approve', { p1: { now: '6%', next: '8%' } })).toMatchObject({ ok: false, changed: { next: '10%' } })
    expect([[...ebay.sent], (await decide('approve', { p1: { now: '6%', next: '10%' } })).ok]).toEqual([[], true])
  })
  describe('listings without an ad: the guard writes its question anew at each look', () => {
    const listings = (n: number) => inside(async () => { await db().ebayListingIndex.deleteMany({}); for (let k = 0; k < n; k++) await db().ebayListingIndex.create({ data: { itemId: `i${k}`, title: `Item ${k}`, marketplace: 'IT' } as never }) })
    const guard = () => inside(async () => (await import('../marketing/ebay-ads-automation.service.js')).runCoverageGuard())
    const q = () => inside(async () => db().ebayAdsProposal.findFirstOrThrow({ where: { kind: 'enroll_catch_all' } })), say = async (decision: 'approve' | 'reject', shown: object = {}, days?: number) => { const id = (await q()).id; return (await inside(async () => (await import('../marketing/ebay-ads-automation.service.js')).decideProposals('u-1', [id], decision, days, { [id]: shown })))[0] as Json }
    const stamp = async () => (await import('./yes-shown.js')).ebayStamp(await q())
    beforeEach(async () => { await ask(); await inside(async () => { const d = db(); await d.ebayAdsProposal.deleteMany({}); await d.ebayAd.deleteMany({}); await d.ebayCampaign.update({ where: { id: 'ec' }, data: { name: 'catch_all-test', nexusManaged: true, fundingModel: 'COST_PER_SALE' } }) }) })
    it('🔴 a yes to 2 starts no ads for 9: by the stamp, and by the words of the page alone', async () => {
      await listings(2); await guard(); const two = { now: String(((await q()).proposedAction as Json).from), stamp: await stamp() }
      await listings(9); await guard()
      for (const shown of [two, { now: two.now }, { stamp: two.stamp }]) expect(await say('approve', shown)).toMatchObject({ ok: false, changed: { now: '9 unpromoted listing(s)' } })
      expect([ebay.sent.length, (await q()).status]).toEqual([0, 'PENDING'])
      const r = await say('approve', two); expect((await say('approve', r.changed)).ok).toBe(true); expect((ebay.sent[0] as Json).count).toBe(9)
    })
    it('🔴 a no for 30 days, and for ever, stands at the next look; a plain no asks again', async () => {
      for (const [days, after] of [[30, 'REJECTED'], [3650, 'REJECTED'], [undefined, 'PENDING']] as const) {
        await inside(() => db().ebayAdsProposal.deleteMany({})); await listings(2); await guard(); await say('reject', {}, days); await listings(3); await guard()
        expect((await q()).status, String(days)).toBe(after)
      }
      await inside(() => db().ebayAdsProposal.updateMany({ data: { status: 'REJECTED', expiresAt: new Date(Date.now() - 1000) } })); await guard(); expect((await q()).status).toBe('PENDING')
    })
    it('🔴 the guard looks while a yes is at eBay: the question stays answered', async () => {
      await listings(2); await guard(); ebay.slow = 80; const r = await Promise.all([say('approve'), wait(20).then(() => listings(4)).then(guard)])
      expect([r[0].ok, (await q()).status, (ebay.sent[0] as Json).count]).toEqual([true, 'APPLIED', 2])
    })
  })
  it('eBay says no: it waits again, with its day of ending; a process that ended: after some minutes', async () => {
    await ask(); ebay.fails = true; expect([(await decide()).ok, await status()]).toEqual([false, 'PENDING'])
    const { settleLeftCards } = await import('./yes-taken.js')
    await inside(() => db().ebayAdsProposal.update({ where: { id: 'p1' }, data: { status: 'APPLIED', decidedAt: new Date(), appliedResult: { taken: { id: 'x' } } } }))
    expect([await inside(() => settleLeftCards()), await inside(() => settleLeftCards(new Date(Date.now() + 4 * 60_000))), await status()]).toEqual([{ back: 0, done: 0 }, { back: 1, done: 0 }, 'PENDING'])
  })
})
