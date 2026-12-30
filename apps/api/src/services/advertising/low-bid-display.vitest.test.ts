/**
 * Display that pays for clicks, at the month limit: its bids go very low, and Amazon refuses one of the old bids when they go back.
 * A person is told once which ad it is, in plain words, and what to do; the others are back. The real stops, queue and worker on
 * PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, gateMock, hoursPass, inside, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

const seen = vi.hoisted(() => ({ refuses: null as string | null, notices: [] as Array<{ type: string; title: string; body?: string; bodyWithoutMoney?: string; href?: string }> }))
vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', async () => ({ ...(await queueMock()), redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', async (original) => ({
  ...(await amazonMock(original as never)),
  sendSbSdUpdate: async (_ctx: unknown, request: unknown) => {
    const said = JSON.stringify(request), id = /"(?:adGroupId|targetId)":"?(\d+)/.exec(said)![1]!, cents = Math.round(Number(/"(?:bid|defaultBid)":"?([\d.]+)/.exec(said)![1]) * 100)
    if (id === seen.refuses && cents > 2) return { ok: false, mode: 'live', rawResponse: null, error: 'HTTP 400 INVALID_ARGUMENT {"message":"Bid 0.70 is over the budget 20.00"}' }
    world.amazon.set(id, cents); return { ok: true, mode: 'live', rawResponse: {}, error: null }
  },
}))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P-TEST', region: 'EU' }) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: (typeof seen.notices)[number]) => { seen.notices.push(n); return 1 }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ halted: false, autonomy: 'AUTO', degraded: false, haltReason: null }) }))

const stops = await import('./ads-bid-suppression.service.js'), { finishGiveBacks } = await import('./ads-low-bid-watch.service.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { managerLines } = await import('./manager/lines.service.js'), { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const LIMIT = { actor: 'automation:budget-manager-cron', allowSbSd: true, reason: 'test' } as const
const drain = () => inside(() => drainAdsSyncOnce(200)), finish = async () => { await inside(() => finishGiveBacks()); await drain() }, there = () => ['902', '903', '904'].map((id) => world.amazon.get(id))
/** At the month limit, and back again on the 1st: Amazon refuses the old bid of d1, at once and hours later. The job looks every quarter of an hour. */
const refusedTwice = async () => {
  await inside(() => stops.suppressCampaignBids('d', LIMIT)); await drain(); expect(there()).toEqual([2, 2, 2])
  seen.refuses = '903'; await inside(() => stops.restoreCampaignBids('d', LIMIT)); await drain(); expect(there()).toEqual([80, 2, 90])
  await finish(); await hoursPass(7); for (let i = 0; i < 4; i++) await finish()
}

/** The targets of the campaign as the Ad Manager lists them: the status, and what it says of a low bid. */
const listed = async (low?: 'yes', adSpend = true) => (await inside(() => managerLines({ from: '2026-03-11', to: '2026-03-20', level: 'keywords', page: 1, size: 50, sets: [], filters: { ranges: {}, ...(low ? { low } : {}) } } as never, { adSpend, revenue: true, margins: true }))).lines.map((l) => { const x = l as unknown as { id: string; bid: object; low: { refused?: string } | null }; return [x.id, x.bid, x.low?.refused ?? (x.low ? 'low' : null)] }).filter(([id]) => String(id).startsWith('d')).sort()

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => {
  await resetWorld(); Object.assign(seen, { refuses: null, notices: [] })
  await inside(async () => {
    await db().marketplace.upsert({ where: { channel_code: { channel: 'AMAZON', code: 'UK' } }, create: { channel: 'AMAZON', code: 'UK', name: 'Amazon', region: 'EU', currency: 'GBP', language: 'en' }, update: {} } as never)
    await db().amazonAdsConnection.deleteMany({}); await db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'UK', isActive: true, mode: 'sandbox' } as never })
    await db().campaign.create({ data: { id: 'd', name: 'Test display', type: 'SD', adProduct: 'SPONSORED_DISPLAY', costType: 'cpc', marketplace: 'UK', dailyBudgetCurrency: 'GBP', status: 'ENABLED', externalCampaignId: '901', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })
    await db().adGroup.create({ data: { id: 'dg', campaignId: 'd', name: 'Test buyers', externalAdGroupId: '902', defaultBidCents: 80 } as never })
    for (const [id, ext, bidCents, scope] of [['d1', '903', 70, 'exactProduct'], ['d2', '904', 90, 'similarProduct']] as const) // as Amazon's own list brings them in: no text, the aim beside it
      await db().adTarget.create({ data: { id, adGroupId: 'dg', kind: 'PRODUCT_AUDIENCE', expressionType: 'UNKNOWN', expressionValue: '', expressionJson: [{ type: 'views', value: [{ type: scope }, { type: 'lookback', value: '30' }] }], externalTargetId: ext, bidCents } as never })
  })
  for (const [ext, cents] of [['902', 80], ['903', 70], ['904', 90]] as const) world.amazon.set(ext, cents)
})

it('🔴 refused twice: told once which ad it is, by campaign, ad group and aim in plain words, in the money of its market, and what to do', async () => {
  await refusedTwice()
  expect(seen.notices.filter((n) => n.type === 'ads_low_bids_refused')).toEqual([expect.objectContaining({
    title: 'Amazon refuses the old bid of 1 Display ad: it stays low', href: '/marketing/ads/campaigns/d?tab=keywords&low=yes',
    body: 'Test display · Test buyers · people who viewed the advertised products in the last 30 days: £0.02 now, £0.70 before. Amazon says: Bid 0.70 is over the budget 20.00\nIt stays low until a person sets a bid that Amazon takes. Nexus cannot change the bid of a Display ad by hand: set it at Amazon.',
    // Everybody in the business gets it; who may not see what the ads cost gets this one.
    bodyWithoutMoney: 'Test display · Test buyers · people who viewed the advertised products in the last 30 days: very low now. Amazon says: Bid … is over the budget …\nIt stays low until a person sets a bid that Amazon takes. Nexus cannot change the bid of a Display ad by hand: set it at Amazon.',
  })])
  expect(there()).toEqual([80, 2, 90])
  // The page that the notice opens lists it, and does not promise that the old bid comes back.
  const D1 = ['d1', { bidCents: 70, lowNowCents: 2 }, 'Bid 0.70 is over the budget 20.00']; expect(await listed('yes')).toEqual([D1]); expect(await listed()).toEqual([D1, ['d2', { bidCents: 90 }, null]])
  expect((await listed('yes', false)).map(([, , why]) => why)).toEqual(['Bid … is over the budget …'])
})
it('the notice is right that nobody can set it on a page: Nexus refuses a person there, and changes nothing', async () => {
  await refusedTwice(); seen.refuses = null
  expect(await inside(() => updateAdTargetWithSync({ adTargetId: 'd1', patch: { bidCents: 55 }, actor: 'user:kim', reason: 'test', applyImmediately: true } as never))).toMatchObject({ ok: false, error: expect.stringMatching(/Sponsored Display/) }); await drain()
  expect(there()).toEqual([80, 2, 90])
})
it('🔴 a campaign with a currency that is no real code: the person is told all the same, in euro', async () => {
  await inside(() => db().campaign.update({ where: { id: 'd' }, data: { dailyBudgetCurrency: 'EURO' } })); await refusedTwice()
  expect(seen.notices.filter((n) => n.type === 'ads_low_bids_refused').map((n) => n.body)).toEqual([expect.stringContaining('€0.02 now, €0.70 before')])
})
