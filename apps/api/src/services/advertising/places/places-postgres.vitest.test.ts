/**
 * The places of the advertising pages on a real PostgreSQL (the throwaway server of scripts/run-real-postgres-tests.mjs:
 * row-level policies on, the app as the restricted runtime login, business profiles ON). Two businesses hold the same
 * channels, markets, campaign ids, days and listings with different numbers:
 *
 *   each reads its own places and its own sums only, through the grouped reads and the raw ones
 *   both asked at the same moment on several connections: no answer mixes
 *   a business without anything has no place and no number
 *   without a business nothing is answered
 *
 * Values are made up (public repo).
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return {
    default: new Proxy({} as Record<string, unknown>, {
      get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string],
    }),
  }
})

const { adsPlaces, adsPlacesSummary } = await import('./places.service.js')

const hex = randomBytes(4).toString('hex')
const [ONE, TWO, EMPTY] = [`places_one_${hex}`, `places_two_${hex}`, `places_empty_${hex}`]
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const WINDOW = { from: '2026-03-11', to: '2026-03-20' }
const day = new Date('2026-03-12T00:00:00Z')

/** The same shape in both businesses; every amount is `times` the base. */
async function fill(workspaceId: string, times: number, markets: string[]) {
  await inside(workspaceId, async () => {
    const c = database.client as any
    for (const channel of ['AMAZON', 'EBAY']) for (const code of ['IT', 'DE']) await c.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language: 'en' } })
    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: `seller-${workspaceId}` } })).id
    const product = (await c.product.create({ data: { sku: 'SKU-1', name: 'Test glove', basePrice: '50.00' } })).id
    for (const m of markets) {
      await c.amazonAdsConnection.create({ data: { profileId: `P-${m}`, marketplace: m, isActive: true, mode: 'sandbox' } })
      await c.campaign.create({ data: { name: `Test ${m}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: m, externalCampaignId: `EXT-${m}`, dailyBudget: '20.00', startDate: day } })
      await c.amazonAdsDailyPerformance.create({ data: { profileId: `P-${m}`, marketplace: m, adProduct: 'SPONSORED_PRODUCTS', date: day, entityType: 'CAMPAIGN', entityId: `EXT-${m}`, impressions: 100 * times, clicks: 10 * times, costMicros: BigInt(times) * 1_000_000n, sales7dCents: 1000 * times, orders7d: times, currencyCode: 'EUR', reportedAt: new Date() } })
      await c.dailySalesAggregate.create({ data: { sku: 'SKU-1', channel: 'AMAZON', marketplace: m, day, unitsSold: 1, grossRevenue: String(20 * times), ordersCount: 1 } })
      await c.productProfitDaily.create({ data: { productId: product, marketplace: m, date: day, unitsSold: 1, grossRevenueCents: 2000 * times, cogsCents: 500 * times, referralFeesCents: 300 * times, trueProfitCents: 1100 * times } })
      await c.ebayCampaign.create({ data: { channelConnectionId: connection, marketplace: `EBAY_${m}`, externalCampaignId: `E-${m}`, name: m, fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: day } })
      await c.ebayAdsDailyPerformance.create({ data: { marketplace: `EBAY_${m}`, fundingModel: 'COST_PER_SALE', entityType: 'CAMPAIGN', entityId: `E-${m}`, date: day, impressions: times, clicks: times, adFeesCents: 10 * times, salesCents: 100 * times, soldQty: times, reportedAt: new Date() } })
      await c.ebayListingIndex.create({ data: { itemId: `9${m}`, marketplace: m, detailSyncAt: new Date() } })
      await c.order.create({ data: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: `o-${m}`, status: 'SHIPPED', totalPrice: String(times), customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {}, purchaseDate: new Date('2026-03-12T10:00:00Z'), items: { create: [{ sku: 'SKU-1', quantity: 1, price: String(times), externalLineItemId: '1', ebayMetadata: { legacyItemId: `9${m}` } }] } } })
    }
    await c.dailySalesAggregate.create({ data: { sku: 'SKU-1', channel: 'EBAY', marketplace: 'EBAY-GLOBAL', day, unitsSold: 1, grossRevenue: String(times), ordersCount: 1 } })
  })
}

const answer = (workspaceId: string) => inside(workspaceId, async () => {
  const [list, s] = await Promise.all([adsPlaces(WINDOW), adsPlacesSummary({ ...WINDOW, split: 'market' })])
  return {
    places: list.places.map((p) => [p.id, p.numbers.cost[0]?.spendCents]).sort(),
    total: s.total.numbers,
    sales: s.channels.map((c) => [c.channel, c.sales[0]?.salesCents]),
    shop: s.shop.sums.map((x) => [x.grossRevenueCents, x.spendCents]),
    profit: s.shop.profit.sums.map((x) => x.profitAfterAdsCents),
    day: s.days[1]!.numbers.clicks,
  }
})
const ONE_READS = {
  places: [['amazon-IT', 100], ['ebay-IT', 10]], total: { cost: [{ currency: 'EUR', spendCents: 110 }], clicks: 11, views: 101, orders: 2 },
  sales: [['AMAZON', 1000], ['EBAY', 100]], shop: [[2100, 110]], profit: [1100], day: 11,
}
const TWO_READS = {
  places: [['amazon-DE', 700], ['amazon-IT', 700], ['ebay-DE', 70], ['ebay-IT', 70]], total: { cost: [{ currency: 'EUR', spendCents: 1540 }], clicks: 154, views: 1414, orders: 28 },
  sales: [['AMAZON', 14_000], ['EBAY', 1400]], shop: [[29_400, 1540]], profit: [15_400], day: 154,
}

describe.skipIf(!concurrentDatabaseUrl())('the places of the advertising pages, by business (real PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    database = await concurrentDatabase({ maxConnections: 12 })
    for (const w of [ONE, TWO, EMPTY]) await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now())', [w])
    await fill(ONE, 1, ['IT'])
    await fill(TWO, 7, ['IT', 'DE'])
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)

  it('each business reads its own places and numbers, although ids, markets and days are the same', async () => {
    expect(await answer(ONE)).toEqual(ONE_READS)
    expect(await answer(TWO)).toEqual(TWO_READS)
  })

  it('both at the same moment, many times over: no answer mixes', async () => {
    const asked = Array.from({ length: 12 }, (_, i) => (i % 2 ? TWO : ONE))
    const answers = await Promise.all(asked.map(answer))
    for (const [i, a] of answers.entries()) expect(a).toEqual(asked[i] === ONE ? ONE_READS : TWO_READS)
  })

  it('a business without ads and sales has no place, no number and no error', async () => {
    expect(await inside(EMPTY, () => adsPlaces(WINDOW))).toMatchObject({ places: [], channels: [] })
    const s = await inside(EMPTY, () => adsPlacesSummary({ ...WINDOW, at: ['amazon-IT'] }))
    expect(s).toMatchObject({ choice: { places: [], unknown: ['amazon-IT'] }, total: { numbers: { cost: [], clicks: null } }, shop: { sums: [], withoutMarket: [] } })
    expect(s.days).toHaveLength(10)
  })

  it('without a business nothing is answered', async () => {
    await expect(adsPlaces(WINDOW)).rejects.toMatchObject({ code: 'workspace_required' })
    await expect(adsPlacesSummary(WINDOW)).rejects.toMatchObject({ code: 'workspace_required' })
  })
})
