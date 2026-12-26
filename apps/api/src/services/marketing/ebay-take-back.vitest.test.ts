/**
 * "Take back" of a yes to a question on eBay: it undoes what the yes did, and nothing else. What stood there at the yes comes back, not
 * what stood there when the rule asked; and what somebody changed after the yes stays. The write service is the real one in its test
 * mode: it writes the rows of Nexus and its own record, and asks no shop. PGlite with the production schema; made-up names.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, inside, openWorld, queueMock, resetWorld } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())

type Json = Record<string, any>
let app: FastifyInstance, adSpend = true
const auto = () => import('./ebay-ads-automation.service.js'), writes = () => import('./ebay-ads-write.service.js')

beforeAll(async () => {
  await openWorld()
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: adSpend, permissions: new Set() } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register((await import('../../routes/ebay-ads.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { await app?.close(); await closeWorld() }, 30_000)

/** One campaign with two ads (l1 at 6%, l2 at 5%) and a keyword at €0.50. */
beforeEach(async () => {
  adSpend = true; await resetWorld()
  await inside(async () => {
    const d = db()
    await d.ebayAdsProposal.deleteMany({}); await d.campaignAction.deleteMany({}); await d.ebayListingIndex.deleteMany({}); await d.ebayCampaign.deleteMany({}); await d.channelConnection.deleteMany({}); await d.userProfile.deleteMany({ where: { id: { in: ['u-1', 'u-2'] } } })
    for (const [id, displayName] of [['u-1', 'Robin'], ['u-2', 'Kim']]) await d.userProfile.create({ data: { id, displayName, email: `${id}@example.test` } as never })
    await d.channelConnection.create({ data: { id: 'cc', channelType: 'EBAY' } as never })
    await d.ebayCampaign.create({ data: { id: 'ec', channelConnectionId: 'cc', marketplace: 'EBAY_IT', externalCampaignId: 'x', name: 'catch_all-test', nexusManaged: true, fundingStrategy: 'COST_PER_SALE', fundingModel: 'COST_PER_SALE', bidPercentage: 7, status: 'RUNNING', startDate: new Date('2026-01-01') } as never })
    await d.ebayAdGroup.create({ data: { id: 'eg', campaignId: 'ec', externalAdGroupId: 'xg', name: 'G', status: 'ACTIVE' } as never })
    for (const [listingId, bidPercentage] of [['l1', 6], ['l2', 5]] as const) await d.ebayAd.create({ data: { id: `ad-${listingId}`, campaignId: 'ec', marketplace: 'EBAY_IT', listingId, bidPercentage, status: 'ACTIVE' } as never })
    await d.ebayKeyword.create({ data: { id: 'ek', campaignId: 'ec', adGroupId: 'eg', externalKeywordId: 'xk', text: 'lamp', matchType: 'EXACT', bidCents: 50, status: 'ACTIVE' } as never })
  })
})
const RATE = { from: '6%', to: '8%', inverse: { type: 'set_rate', listingId: 'l1', ratePct: 6 } }, BID = { from: '€0.50', to: '€0.40', inverse: { type: 'keyword_bid', keywordId: 'ek', bidCents: 50 } }
const l1 = { campaignId: 'ec', listingId: 'l1' }, ek = { campaignId: 'ec', keywordId: 'ek' }
const ask = (id: string, kind: string, entityRef: object, proposedAction: object) => inside(async () => { await db().ebayAdsProposal.create({ data: { id, kind, entityRef, proposedAction, proposedKey: id, expiresAt: new Date(Date.now() + 86_400_000) } as never }) })
const yes = (ids: string | string[], shown: object = {}) => inside(async () => (await auto()).decideProposals('u-1', [ids].flat(), 'approve', undefined, shown as never))
const back = async (id = 'p') => { const r = await app.inject({ method: 'POST', url: `/api/ebay-ads/automation/proposals/${id}/rollback`, payload: {} }); return { status: r.statusCode, body: r.json() as Json } }
const setRate = (listingId: string, ratePct: number, who = 'u-2') => inside(async () => { await (await writes()).setAdRates({ actorUserId: who } as never, 'ec', [{ listingId, ratePct }]) })
const setBid = (bidCents: number, who = 'u-2') => inside(async () => { await (await writes()).updateKeywords({ actorUserId: who } as never, 'ec', [{ keywordId: 'ek', bidCents }]) })
const rates = () => inside(async () => Object.fromEntries((await db().ebayAd.findMany({ orderBy: { listingId: 'asc' } })).map((a: Json) => [a.listingId, Number(a.bidPercentage)])))
const word = () => inside(async () => { const k = await db().ebayKeyword.findUniqueOrThrow({ where: { id: 'ek' } }); return [k.bidCents, k.status] })
const status = (id = 'p') => inside(async () => (await db().ebayAdsProposal.findUniqueOrThrow({ where: { id } })).status)
/** How often the write service was asked, by its own record. */
const asked = () => inside(async () => db().campaignAction.count())
const SINCE = (now: string) => `Changed since: now ${now}. Undo would overwrite that newer change, so nothing was put back.`

describe('what stood there at the yes comes back', () => {
  it('🔴 a rate: asked at 6%, somebody sets 12%, they look and say yes to 8%: back to 12%', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await setRate('l1', 12)
    expect((await yes('p', { p: { now: '12%', next: '8%' } }))[0]!.ok).toBe(true); expect((await rates()).l1).toBe(8)
    expect((await back()).status).toBe(200); expect([(await rates()).l1, await status()]).toEqual([12, 'ROLLED_BACK'])
  })
  it('🔴 a bid of a keyword the same: back to €0.80, not €0.50', async () => {
    await ask('p', 'bid_down_keyword', ek, BID); await setBid(80)
    expect((await yes('p', { p: { now: '€0.80', next: '€0.40' } }))[0]!.ok).toBe(true); expect((await word())[0]).toBe(40)
    expect((await back()).status).toBe(200); expect((await word())[0]).toBe(80)
  })
  it('🔴 many in one press: each its own value, and one that is taken back leaves the others', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await ask('q', 'adjust_ad_rate', { campaignId: 'ec', listingId: 'l2' }, { from: '5%', to: '4%', inverse: { type: 'set_rate', listingId: 'l2', ratePct: 5 } }); await ask('r', 'bid_down_keyword', ek, BID)
    await setRate('l1', 12); await setRate('l2', 9); await setBid(80)
    expect((await yes(['p', 'q', 'r'], { p: { now: '12%' }, q: { now: '9%' }, r: { now: '€0.80' } })).map((x) => x.ok)).toEqual([true, true, true])
    await back('q'); expect([await rates(), (await word())[0]]).toEqual([{ l1: 8, l2: 9 }, 40])
    await back('r'); await back('p'); expect([await rates(), (await word())[0]]).toEqual([{ l1: 12, l2: 9 }, 80])
  })
  it('🔴 one step for all ads of a campaign: each to its own rate of the yes', async () => {
    await inside(() => db().ebayRateDiscoveryPlan.create({ data: { campaignId: 'ec', floorPct: 2, capPct: 20, stepPct: 1, dwellDays: 7, currentPct: 9, status: 'ACTIVE' } as never }))
    await ask('p', 'rate_discovery_step', { campaignId: 'ec' }, { from: '9%', to: '10% (all ads)', targetPct: 10, inverse: { type: 'discovery_rates', rates: { l1: 6, l2: 5 } } }); await setRate('l1', 12)
    expect((await yes('p'))[0]!.ok).toBe(true); expect(await rates()).toEqual({ l1: 10, l2: 10 }); await setRate('l2', 15)
    const r = await back(); expect([r.status, await rates()]).toEqual([200, { l1: 12, l2: 15 }]); expect(r.body.detail).toContain('1 changed since and was not put back')
  })
  it('🔴 an ad without a rate of its own: it has the one of its campaign, 7%, and goes back to it; in one step for all ads too', async () => {
    const none = () => inside(() => db().ebayAd.updateMany({ data: { bidPercentage: null } })); await none()
    await ask('p', 'adjust_ad_rate', l1, { from: '7%', to: '8%', inverse: { type: 'set_rate', listingId: 'l1', ratePct: 7 } }); await yes('p'); expect((await rates()).l1).toBe(8)
    expect([(await back()).status, (await rates()).l1]).toEqual([200, 7]); await none()
    await ask('q', 'rate_discovery_step', { campaignId: 'ec' }, { from: 'launch rates', to: '10% (all ads)', targetPct: 10, inverse: { type: 'discovery_rates', rates: { l1: null, l2: null } } }); await yes('q')
    expect([(await back('q')).status, await rates()]).toEqual([200, { l1: 7, l2: 7 }])
  })
  it('🔴 and a yes says that the rate of its campaign moved: 7% to 12%, before "8%" is sent', async () => {
    await inside(async () => { await db().ebayAd.updateMany({ data: { bidPercentage: null } }); await db().ebayCampaign.update({ where: { id: 'ec' }, data: { bidPercentage: 12 } }) })
    await ask('p', 'adjust_ad_rate', l1, { from: '7%', to: '8%', inverse: { type: 'set_rate', listingId: 'l1', ratePct: 7 } })
    expect((await yes('p', { p: { now: '7%', next: '8%' } }))[0]).toMatchObject({ ok: false, changed: { now: '12%', next: '8%' } })
  })
  it('🔴 what stood there is not known: it says so, and not that nothing changed', async () => {
    await inside(async () => { await db().ebayAd.updateMany({ data: { bidPercentage: null } }); await db().ebayCampaign.update({ where: { id: 'ec' }, data: { bidPercentage: null } }) })
    await ask('p', 'adjust_ad_rate', l1, RATE); await yes('p'); const r = await back()
    expect([r.status, r.body.error, (await rates()).l1]).toEqual([409, 'Nexus does not know what stood there before this yes, so it cannot put it back. Set it by hand.', 8])
  })
  it('🔴 the lists say the number that the button sends', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await setRate('l1', 12); await yes('p', { p: { now: '12%' } }); await ask('r', 'bid_down_keyword', ek, BID); await setBid(80); await yes('r', { r: { now: '€0.80' } })
    const list = (await app.inject({ method: 'GET', url: '/api/ebay-ads/automation/proposals?status=APPLIED' })).json() as Json, of = (id: string) => list.proposals.find((x: Json) => x.id === id)
    expect([of('p').proposedAction.from, of('r').proposedAction.from, of('p').appliedResult]).toEqual(['12%', '€0.80', { detail: 'rate → 8% (sandbox)' }])
    const h = await inside(async () => (await import('../advertising/one/history.js')).historyOf({ campaign: 'ec', from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 60_000), limit: 50 }, { adSpend: true, revenue: true, margins: true }))
    expect(['p', 'r'].map((id) => { const c = h!.changes.find((x) => x.id === `p:${id}`)!; return [c.before, c.after] })).toEqual([['12%', '8%'], ['€0.80', '€0.40']])
  })
  it('🔴 "Done by you" too, also for one step for all ads', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await setRate('l1', 12); await yes('p', { p: { now: '12%' } }); await ask('q', 'rate_discovery_step', { campaignId: 'ec' }, { from: 'launch rates', to: '10% (all ads)', targetPct: 10, inverse: { type: 'discovery_rates', rates: {} } }); await yes('q')
    const done = await inside(async () => (await import('../advertising/today/asks.js')).asksOf({ from: 'ebay', view: 'you' }, null)), of = (id: string) => done.items.find((x) => x.ref === id)!.done!.from
    expect([of('p'), of('q')]).toEqual([{ unit: 'percent', v: 12 }, { unit: 'word', v: '5% to 8%' }])
  })
  it('a question that is asked again after a "Take back" says its own number', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await setRate('l1', 12); await yes('p', { p: { now: '12%' } }); await back()
    await inside(() => db().ebayAdsProposal.update({ where: { id: 'p' }, data: { status: 'PENDING', proposedAction: { ...RATE, from: '9%' } } }))
    expect(((await app.inject({ method: 'GET', url: '/api/ebay-ads/automation/proposals' })).json() as Json).proposals[0].proposedAction.from).toBe('9%')
  })
  it('a yes of before this was kept goes back as it did: to the value of the question', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await yes('p'); await ask('r', 'bid_down_keyword', ek, BID); await yes('r')
    await inside(() => db().ebayAdsProposal.updateMany({ data: { appliedResult: { detail: 'older' } } }))
    expect([(await back()).status, (await back('r')).status, (await rates()).l1, (await word())[0]]).toEqual([200, 200, 6, 50])
  })
})

describe('what somebody changed after the yes stays', () => {
  it('🔴 a rate, 8% → 15%: nothing is sent, and the answer says what it is and who set it', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await yes('p'); await setRate('l1', 15); const n = await asked()
    expect(await back()).toEqual({ status: 409, body: { ok: false, changedSince: true, error: SINCE('ad rate 15%, set by Kim') } })
    expect([(await rates()).l1, await asked(), await status()]).toEqual([15, n, 'APPLIED'])
  })
  it('🔴 a bid the same; and by a rule', async () => {
    await ask('p', 'bid_down_keyword', ek, BID); await yes('p'); await setBid(70, 'automation:ebay-ads'); const n = await asked()
    expect((await back()).body.error).toBe(SINCE('bid €0.70, set by a rule')); expect([(await word())[0], await asked()]).toEqual([70, n])
  })
  it('changed at eBay itself: what it is, and nobody is named', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await yes('p'); await setRate('l1', 15); await inside(() => db().ebayAd.update({ where: { id: 'ad-l1' }, data: { bidPercentage: 11 } }))
    expect((await back()).body.error).toBe(SINCE('ad rate 11%'))
  })
  it('moved away and back again: it stands, so it goes back', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await yes('p'); await setRate('l1', 15); await setRate('l1', 8)
    expect([(await back()).status, (await rates()).l1]).toEqual([200, 6])
  })
  it('🔴 an older yes too', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await yes('p'); await inside(() => db().ebayAdsProposal.updateMany({ data: { appliedResult: { detail: 'older' } } })); await setRate('l1', 15)
    expect([(await back()).status, (await rates()).l1]).toEqual([409, 15])
  })
  it('🔴 who may not see money hears that it changed, and no bid and no rate', async () => {
    await ask('p', 'bid_down_keyword', ek, BID); await yes('p'); await setBid(70); await ask('q', 'adjust_ad_rate', l1, RATE); await yes('q'); await setRate('l1', 15); adSpend = false; vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
    try {
      for (const id of ['p', 'q']) expect((await back(id)).body.error).toBe('Changed since. Undo would overwrite that newer change, so nothing was put back.')
      await setRate('l1', 8); expect((await back('q')).body).toEqual({ detail: 'rate restored' })
    } finally { vi.unstubAllEnvs() }
  })
  it('🔴 a yes that is just at eBay is not taken back at the same moment', async () => {
    await ask('p', 'adjust_ad_rate', l1, RATE); await inside(() => db().ebayAdsProposal.updateMany({ data: { status: 'APPLIED', decidedAt: new Date(), appliedResult: { taken: { id: 'k' } } } }))
    expect([(await back()).status, await asked()]).toEqual([409, 0])
  })
})

describe('the way back undoes what the yes did, and not what was there before', () => {
  const listings = (ids: string[]) => ({ campaignId: 'ec', listingIds: ids }), START = (ids: string[]) => ({ from: `${ids.length} unpromoted listing(s)`, to: 'enroll into "catch_all-test"', inverse: { type: 'remove_ads', listingIds: ids } })
  it('🔴 start ads for l1, n1 and n2, and l1 has one already: only the two new ones go away', async () => {
    await ask('p', 'enroll_catch_all', listings(['l1', 'n1', 'n2']), START(['l1', 'n1', 'n2'])); await yes('p'); expect(await rates()).toEqual({ l1: 6, l2: 5, n1: 7, n2: 7 })
    const r = await back(); expect([r.status, await rates()]).toEqual([200, { l1: 6, l2: 5 }]); expect(r.body.detail).toMatch(/^2\/2 /)
  })
  it('🔴 an ad of these that somebody gave another rate since stays', async () => {
    await ask('p', 'enroll_catch_all', listings(['n1', 'n2']), START(['n1', 'n2'])); await yes('p'); await setRate('n1', 15)
    const r = await back(); expect([r.status, await rates()]).toEqual([200, { l1: 6, l2: 5, n1: 15 }]); expect(r.body.detail).toContain('1 changed since and was not put back')
  })
  it('🔴 an older yes of that kind started nothing either: an ad that came back by itself stays', async () => {
    await ask('p', 'reactivate_ad', l1, { from: 'STALE', to: 're-promoted', inverse: { type: 'remove_ad', listingId: 'l1' } }); await inside(() => db().ebayAdsProposal.updateMany({ data: { status: 'APPLIED', decidedAt: new Date(), appliedResult: { detail: 're-promoted (live)' } } }))
    expect([(await back()).status, (await rates()).l1]).toEqual([409, 6])
  })
  it('🔴 ads that eBay gives a rate by itself: the first one that is read is no change of somebody', async () => {
    await inside(() => db().ebayCampaign.update({ where: { id: 'ec' }, data: { adRateStrategy: 'DYNAMIC', bidPercentage: null } })); await ask('p', 'enroll_catch_all', listings(['n1']), START(['n1'])); await yes('p')
    await inside(() => db().ebayAd.updateMany({ where: { listingId: 'n1' }, data: { bidPercentage: 5 } }))
    expect([(await back()).status, await rates()]).toEqual([200, { l1: 6, l2: 5 }])
  })
  it('🔴 an ad that was taken out comes back with the rate of the yes; one that somebody started again stays as it is', async () => {
    const OUT = { from: 'ACTIVE', to: 'removed from campaign', inverse: { type: 'promote', listingId: 'l1', ratePct: 6 } }
    await ask('p', 'pause_ad', l1, OUT); await setRate('l1', 12); await yes('p'); expect(await rates()).toEqual({ l2: 5 })
    await back(); expect(await rates()).toEqual({ l1: 12, l2: 5 })
    await ask('q', 'pause_ad', l1, OUT); await yes('q'); await inside(async () => { await (await writes()).promoteListings({ actorUserId: 'u-2' } as never, { campaignId: 'ec', items: [{ listingId: 'l1', ratePct: 9 }] }) })
    expect([(await back('q')).body.error, await rates()]).toEqual([SINCE('an ad with rate 9%, set by Kim'), { l1: 9, l2: 5 }])
  })
  it('🔴 a keyword that was paused before the yes does not start', async () => {
    const OFF = { from: 'ACTIVE', to: 'PAUSED', inverse: { type: 'keyword_status', keywordId: 'ek', status: 'ACTIVE' } }
    await ask('p', 'pause_keyword', ek, OFF); await inside(() => db().ebayKeyword.update({ where: { id: 'ek' }, data: { status: 'PAUSED' } })); await yes('p')
    expect([(await back()).status, (await word())[1]]).toEqual([409, 'PAUSED'])
    await inside(() => db().ebayKeyword.update({ where: { id: 'ek' }, data: { status: 'ACTIVE' } })); await ask('q', 'pause_keyword', ek, OFF); await yes('q'); expect((await word())[1]).toBe('PAUSED')
    expect([(await back('q')).status, (await word())[1]]).toEqual([200, 'ACTIVE'])
  })
})

describe('a yes that started nothing says so', () => {
  const AGAIN = { from: 'STALE', to: 're-promoted', inverse: { type: 'remove_ad', listingId: 'l1' } }, ENDED = 'Not started. This listing still has its ended ad in this campaign, and Nexus cannot start that one again yet. eBay was not asked.'
  const end = (listingId: string) => inside(() => db().ebayAd.update({ where: { id: `ad-${listingId}` }, data: { status: 'STALE' } }))
  it('🔴 "start this ad again" for an ended ad: not started, and the question waits again', async () => {
    await end('l1'); await ask('p', 'reactivate_ad', l1, AGAIN)
    expect([(await yes('p'))[0], await status()]).toEqual([{ id: 'p', ok: false, detail: ENDED }, 'PENDING'])
  })
  it('one without any ad here is started, and goes away again', async () => {
    await inside(() => db().ebayAd.delete({ where: { id: 'ad-l1' } })); await ask('p', 'reactivate_ad', l1, AGAIN)
    expect((await yes('p'))[0]).toMatchObject({ ok: true, detail: 're-promoted (sandbox)' }); expect((await rates()).l1).toBe(7); await back(); expect((await rates()).l1).toBeUndefined()
  })
  it('🔴 start ads for three, one has an ended ad: it says how many, and why not the other', async () => {
    const start = (ids: string[]) => [{ campaignId: 'ec', listingIds: ids }, { from: `${ids.length} unpromoted listing(s)`, to: 'enroll', inverse: { type: 'remove_ads', listingIds: ids } }] as const
    await end('l1'); await ask('p', 'enroll_catch_all', ...start(['l1', 'n1', 'n2']))
    expect((await yes('p'))[0]).toMatchObject({ ok: true, detail: 'enrolled 2/3 listing(s) (sandbox). 1 not started: it still has its ended ad in this campaign' })
    await end('l2'); await ask('q', 'enroll_catch_all', ...start(['l1', 'l2']))
    expect((await yes('q'))[0]).toEqual({ id: 'q', ok: false, detail: 'Not started. These 2 listings still have their ended ads in this campaign, and Nexus cannot start those again yet. eBay was not asked.' })
  })
  it('🔴 the rule on Auto: it does not count an ad that was not started', async () => {
    await end('l1'); const run = await inside(async () => {
      const d = db(); await d.marketingAutomationState.deleteMany({}); await d.marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTOPILOT' } as never }); await d.ebayAdsRule.deleteMany({})
      await d.ebayListingIndex.create({ data: { itemId: 'l1', title: 'Lamp', marketplace: 'IT', quantity: 5 } as never })
      const rule = await d.ebayAdsRule.create({ data: { name: 'Again', enabled: true, mode: 'AUTOPILOT', trigger: { scope: 'CPS_AD', all: [{ metric: 'clicks', windowDays: 7, op: 'gte', threshold: 0 }] }, action: { type: 'reactivate_ad' } } as never })
      return (await auto()).evaluateEbayAdsRules(rule.id)
    })
    expect(run).toMatchObject({ matched: 1, applied: 0, errors: [] }); const p = await inside(() => db().ebayAdsProposal.findFirstOrThrow({ where: { kind: 'reactivate_ad' } })); expect([p.status, (p.appliedResult as Json).detail]).toEqual(['REJECTED', ENDED])
  })
})
