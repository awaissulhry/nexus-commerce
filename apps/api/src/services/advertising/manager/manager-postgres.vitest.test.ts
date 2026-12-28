/**
 * The lists of the Ad Manager on a real PostgreSQL (the throwaway server of scripts/run-real-postgres-tests.mjs: row-level
 * policies on, the app as the restricted runtime login, business profiles ON). Two businesses hold the same campaign ids at the
 * shops, the same SKUs, words, portfolios and days with different numbers:
 *
 *   every level answers with the own lines and the own sums only, through the raw statements, the kept numbers and the names
 *   both asked at the same moment on several connections: no answer mixes, and neither gets the other's kept numbers
 *   ids of the other business in a filter find nothing
 *   a business without anything has empty lists; without a business nothing is answered
 *
 * Values are made up (public repo).
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ADS_MANAGER_LEVELS, type AdsManagerLevel } from '@nexus/shared/ads-manager'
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
vi.mock('../../../lib/queue.js', () => ({ redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))

const { managerLines } = await import('./lines.service.js')
const { managerCompare } = await import('./compare.js')
const { managerChoices, managerTabs } = await import('./tabs.js')

const hex = randomBytes(4).toString('hex')
const [ONE, TWO, EMPTY] = [`manager_one_${hex}`, `manager_two_${hex}`, `manager_empty_${hex}`]
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const WINDOW = { from: '2026-03-11', to: '2026-03-20' }
const day = new Date('2026-03-12T00:00:00Z')
const RIGHTS = { adSpend: true, revenue: true, margins: true }
const ask = (level: AdsManagerLevel, filters = {}) => ({ ...WINDOW, level, page: 1, size: 50, sets: ['settings', 'delivery', 'auto', 'orders', 'new'] as never, filters: { ranges: {}, ...filters } })

/** The same shape in both businesses; every amount is `times` the base, and every name says whose it is. */
async function fill(w: string, times: number) {
  await inside(w, async () => {
    const c = database.client as any
    const who = `of ${times}`
    for (const channel of ['AMAZON', 'EBAY']) await c.marketplace.create({ data: { channel, code: 'IT', name: channel, region: 'EU', currency: 'EUR', language: 'en' } })
    await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', isActive: true, mode: 'sandbox' } })
    const product = await c.product.create({ data: { sku: 'SKU-1', name: `Glove ${who}`, basePrice: '50.00', status: 'ACTIVE' } })
    const campaign = await c.campaign.create({ data: { name: `Words ${who}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', externalCampaignId: 'X-1', dailyBudget: '10.00', startDate: day, portfolioId: 'pf1' } })
    await c.amazonAdsPortfolio.create({ data: { profileId: 'P-IT', externalPortfolioId: 'pf1', name: `Winter ${who}`, state: 'ENABLED' } })
    const group = await c.adGroup.create({ data: { campaignId: campaign.id, externalAdGroupId: 'X-g', name: `Group ${who}` } })
    const ad = await c.adProductAd.create({ data: { adGroupId: group.id, productId: product.id, asin: 'B0TEST0001', sku: 'SKU-1', externalAdId: 'X-a' } })
    const target = await c.adTarget.create({ data: { adGroupId: group.id, externalTargetId: 'X-t', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'warm glove', bidCents: 10 * times } })
    const row = (entityType: string, entityId: string, localEntityId: string) => c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day, entityType, entityId, localEntityId, impressions: 100 * times, clicks: 10 * times, costMicros: BigInt(times) * 1_000_000n, sales7dCents: 1000 * times, orders7d: times, currencyCode: 'EUR', reportedAt: new Date() } })
    await row('CAMPAIGN', 'X-1', campaign.id)
    await row('PRODUCT_AD', 'X-a', ad.id)
    await row('AD_TARGET', 'X-t', target.id)
    await c.amazonAdsSearchTerm.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day, campaignId: 'X-1', adGroupId: 'X-g', matchType: 'EXACT', query: 'warm glove', clicks: 10 * times, impressions: 100 * times, costMicros: BigInt(times) * 1_000_000n, currencyCode: 'EUR', sales7dCents: 1000 * times, orders7d: times } })
    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: `seller-${w}` } })).id
    const rates = await c.ebayCampaign.create({ data: { channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: 'E-1', name: `Rates ${who}`, fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: day } })
    await c.ebayAd.create({ data: { campaignId: rates.id, marketplace: 'EBAY_IT', listingId: '1001', status: 'ACTIVE' } })
    await c.channelListing.create({ data: { productId: product.id, channel: 'EBAY', channelMarket: 'EBAY_IT', region: 'IT', marketplace: 'IT', externalListingId: '1001', channelConnectionId: connection } })
    for (const [entityType, entityId, extra] of [['CAMPAIGN', 'E-1', {}], ['LISTING', '1001', { campaign_id: 'E-1' }]] as const) await c.ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_SALE', entityType, entityId, date: day, impressions: times, clicks: times, adFeesCents: 10 * times, salesCents: 100 * times, soldQty: times, reportedAt: new Date(), extra } })
    await c.dailySalesAggregate.create({ data: { sku: 'SKU-1', channel: 'AMAZON', marketplace: 'IT', day, unitsSold: 1, grossRevenue: String(20 * times), ordersCount: 1 } })
  })
}

/** Every level, the tabs and the choices, as names and cents. */
const answer = (w: string) => inside(w, async () => {
  const levels = await Promise.all(ADS_MANAGER_LEVELS.map(async (level) => {
    const a = await managerLines(ask(level), RIGHTS)
    return [level, a.lines.map((l) => l.name).sort(), a.totals.map((t) => [t.channel, t.lines, t.numbers.spendCents])] as const
  }))
  const [tabs, choices, compare] = await Promise.all([managerTabs(WINDOW), managerChoices({}), managerCompare({ ...ask('campaigns'), keys: [] }, RIGHTS)])
  return { levels, tabs: tabs.tabs, choices: [choices.portfolios, choices.products, choices.campaigns].map((x) => x.map((y) => y.name)), compare: compare.totals.map((t) => t.spendCents.now) }
})
const expected = (times: number) => {
  const who = `of ${times}`
  const [amazon, ebay] = [['AMAZON', 1, 100 * times], ['EBAY', 1, 10 * times]]
  return {
    levels: [
      ['products', [`Glove ${who}`], [amazon, ebay]], ['portfolios', [`Winter ${who}`], [amazon]], ['campaigns', [`Rates ${who}`, `Words ${who}`], [amazon, ebay]], ['groups', [`Group ${who}`], [amazon]],
      ['keywords', ['warm glove'], [amazon]], ['searches', ['warm glove'], [amazon]], ['ads', ['1001', `Glove ${who}`], [amazon, ebay]],
    ],
    tabs: { products: 1, portfolios: 1, campaigns: 2, groups: 1, keywords: 1, searches: 1, ads: 2 },
    choices: [[`Winter ${who}`], [`Glove ${who}`], [`Words ${who}`, `Rates ${who}`]], compare: [],
  }
}

describe.skipIf(!concurrentDatabaseUrl())('the lists of the Ad Manager, by business (real PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    database = await concurrentDatabase({ maxConnections: 12 })
    for (const w of [ONE, TWO, EMPTY]) await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now())', [w])
    await fill(ONE, 1)
    await fill(TWO, 7)
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)

  it('every level reads the own lines and sums, although ids, words and days are the same', async () => {
    expect(await answer(ONE)).toEqual(expected(1))
    expect(await answer(TWO)).toEqual(expected(7))
  })

  it('both at the same moment, many times over: no answer mixes', async () => {
    const asked = Array.from({ length: 8 }, (_, i) => (i % 2 ? TWO : ONE))
    const answers = await Promise.all(asked.map(answer))
    for (const [i, a] of answers.entries()) expect(a).toEqual(expected(asked[i] === ONE ? 1 : 7))
  })

  it('the ids of another business find nothing', async () => {
    const theirs = await inside(ONE, async () => { const c = database.client as any; return { campaign: (await c.campaign.findFirst()).id, product: (await c.product.findFirst()).id, group: (await c.adGroup.findFirst()).id } })
    for (const [level, filters] of [['campaigns', { campaign: [theirs.campaign] }], ['campaigns', { product: [theirs.product] }], ['keywords', { group: [theirs.group] }], ['products', { product: [theirs.product] }]] as const) {
      const a = await inside(TWO, () => managerLines(ask(level, filters), RIGHTS))
      expect([level, a.lines, a.totals]).toEqual([level, [], []])
    }
    const c = await inside(TWO, () => managerCompare({ ...ask('campaigns'), keys: [`amazon:${theirs.campaign}`] }, RIGHTS))
    expect(c.lines).toEqual({})
  })

  it('searches of one ad group, and only the new, used or blocked ones', async () => {
    const [group, other] = await inside(ONE, async () => { const c = database.client as any, g = await c.adGroup.findFirst(); return [g.id, 'no-such-group'] })
    const names = (filters: Parameters<typeof ask>[1]) => inside(ONE, async () => (await managerLines(ask('searches', filters), RIGHTS)).lines.map((l) => l.name))
    expect(await names({ group: [group] })).toEqual(['warm glove'])
    expect(await names({ group: [other] })).toEqual([])
    // "warm glove" is a keyword of this place already, so it is not new.
    expect(await names({ state: ['keyword'] })).toEqual(['warm glove'])
    expect(await names({ state: ['new'] })).toEqual([])
    expect(await names({ state: ['blocked'], group: [group] })).toEqual([])
  })

  it('searches beside the days before: eBay alone gives sums of 30 days, so nothing is compared and nothing breaks', async () => {
    const compare = (channels: string[]) => inside(ONE, () => managerCompare({ ...ask('searches'), channels, markets: ['IT'], keys: ['ebay:x'] }, RIGHTS))
    expect(await compare(['EBAY'])).toMatchObject({ level: 'searches', lines: {}, totals: [] })
    // One market of Amazon: its days are asked for as pairs, and no value is left over in the statement.
    expect((await compare(['AMAZON'])).totals.every((t) => t.channel === 'AMAZON')).toBe(true)
  })

  it('a business without anything has empty lists, and without a business nothing is answered', async () => {
    const a = await inside(EMPTY, () => Promise.all(ADS_MANAGER_LEVELS.map((level) => managerLines(ask(level), RIGHTS))))
    for (const x of a) expect(x).toMatchObject({ lines: [], totals: [], places: [], page: { lines: 0, pages: 1 } })
    for (const level of ADS_MANAGER_LEVELS) await expect(managerLines(ask(level), RIGHTS)).rejects.toMatchObject({ code: 'workspace_required' })
    await expect(managerTabs(WINDOW)).rejects.toMatchObject({ code: 'workspace_required' })
  })
})
