/**
 * eBay ad rates over what a sale leaves for ads (PGlite, production schema; eBay's Marketing API is a recorder, nothing leaves the
 * test). A rate that goes down always goes through, also while it is still over the limit; one that goes up over it does not.
 */
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const bulkUpdateAdsBidApi = vi.hoisted(() => vi.fn(async (_token: string, _campaign: string, items: Array<{ listingId: string; bidPercentage: string }>) => items.map((i) => ({ key: i.listingId, ok: true }))))
vi.mock('./ebay-ads-api.service.js', async (original) => ({ ...await original<object>(), getEbayAdsAuthFor: vi.fn(async () => ({ token: 'test' })), bulkUpdateAdsBidApi }))
const gate = vi.hoisted(() => ({ mode: 'live' as 'live' | 'sandbox' }))
vi.mock('./marketing-write-gate.js', async (original) => ({ ...await original<object>(), checkMarketingWriteGate: vi.fn(() => ({ allowed: true, mode: gate.mode })) }))

import { setAdRates } from './ebay-ads-write.service.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const ctx = { actorUserId: 'user:test' }
const rateOf = async (item: string) => Number((await db().ebayAd.findFirst({ where: { listingId: item } })).bidPercentage)

beforeAll(async () => {
  database = await formulaDatabase()
  const account = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, accountLabel: 'Test', externalAccountId: 'TEST' } })
  await db().ebayCampaign.create({ data: { id: 'c', channelConnectionId: account.id, marketplace: 'EBAY_IT', externalCampaignId: 'E1', name: 'c', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', bidPercentage: '30.0', startDate: new Date() } })
}, 60_000)
afterAll(() => database?.close())
beforeEach(async () => {
  bulkUpdateAdsBidApi.mockClear()
  await db().ebayAd.deleteMany({}); await db().ebayListingEconomics.deleteMany({})
  // `own`: a rate of its own, 30 %; `follows`: the campaign's, 30 % too. Both leave 15.5 % for ads.
  for (const [item, rate] of [['own', '30.0'], ['follows', null]] as const) {
    await db().ebayAd.create({ data: { campaignId: 'c', marketplace: 'EBAY_IT', listingId: item, status: 'ACTIVE', bidPercentage: rate } })
    await db().ebayListingEconomics.create({ data: { marketplace: 'IT', itemId: item, priceCents: 10_000, cogsCents: 7_000, ebayFeesCents: 1_450, breakEvenAdRatePct: '15.50', dataStatus: 'ESTIMATED' } })
  }
})

describe('a rate over the limit', () => {
  it('goes down: eBay gets it, and the answer says that it is still over', async () => {
    for (const listingId of ['own', 'follows']) {
      const { results } = await setAdRates(ctx, 'c', [{ listingId, ratePct: 22.5 }])
      expect(results).toEqual([{ key: listingId, ok: true, mode: 'live', warning: 'rate 22.5% is still over break-even 15.5%, but lower than the 30% it has now' }])
      expect(await rateOf(listingId)).toBe(22.5)
    }
    expect(bulkUpdateAdsBidApi).toHaveBeenCalledTimes(2)
  })
  it('goes up, or stays: refused without a reason, and nothing is sent', async () => {
    for (const ratePct of [30, 35]) expect((await setAdRates(ctx, 'c', [{ listingId: 'own', ratePct }])).results[0]).toMatchObject({ ok: false, blocked: expect.stringContaining('exceeds break-even 15.5%') })
    expect(bulkUpdateAdsBidApi).not.toHaveBeenCalled()
    expect(await rateOf('own')).toBe(30)
  })
})
