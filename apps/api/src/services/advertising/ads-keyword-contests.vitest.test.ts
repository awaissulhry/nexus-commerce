/**
 * We against ourselves: two campaigns are rivals only when they show the SAME product in the same search. On the production schema,
 * every name and number made up. A wrong answer here leads a person to stop the ads of another product.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const day = new Date(Date.now() - 5 * 86_400_000)
/** One campaign with one ad group: what it advertises, and its keyword with what that cost and sold. */
const campaign = (id: string, skus: string[], kw: { term: string; clicks: number; spend: number; sales: number }, status = 'ENABLED') => inside(async () => {
  await db().campaign.create({ data: { id, name: `Campaign ${id}`, type: 'SP', marketplace: 'IT', status, startDate: day, dailyBudget: 10, dailyBudgetCurrency: 'EUR', externalCampaignId: `x-${id}` } as never })
  await db().adGroup.create({ data: { id: `g-${id}`, campaignId: id, name: 'Group', externalAdGroupId: `xg-${id}`, defaultBidCents: 40 } as never })
  for (const sku of skus) await db().adProductAd.create({ data: { adGroupId: `g-${id}`, sku, asin: `B0${sku}`, externalAdId: `xa-${id}-${sku}` } as never })
  await db().adTarget.create({ data: { id: `t-${id}-${kw.term}`, adGroupId: `g-${id}`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: kw.term, externalTargetId: `xt-${id}-${kw.term}`, bidCents: 50 } as never })
  await db().amazonAdsDailyPerformance.create({ data: { profileId: 'p', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', currencyCode: 'EUR', date: day, entityType: 'AD_TARGET', entityId: `xt-${id}-${kw.term}`, localEntityId: `t-${id}-${kw.term}`, costMicros: BigInt(kw.spend * 10_000), clicks: kw.clicks, impressions: kw.clicks * 50, sales7dCents: kw.sales, orders7d: kw.sales ? 2 : 0, reportRunId: 'r', reportedAt: day } as never })
})

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    // A lamp in two colours (one product), and a chair.
    for (const [id, sku, parentId] of [['lamp', 'LAMP', null], ['lamp-red', 'LAMP-RED', 'lamp'], ['lamp-blue', 'LAMP-BLUE', 'lamp'], ['chair', 'CHAIR', null]] as const) await db().product.create({ data: { id, sku, name: id, basePrice: 10, parentId } as never })
  })
  await campaign('a', ['LAMP-RED'], { term: 'gift for home', clicks: 40, spend: 800, sales: 8_000 })
  await campaign('b', ['LAMP-BLUE'], { term: 'gift for home', clicks: 30, spend: 600, sales: 0 })
  await campaign('c', ['CHAIR'], { term: 'gift for home', clicks: 50, spend: 900, sales: 1_000 })
  // It sells the lamp AND the chair.
  await campaign('d', ['LAMP-RED', 'CHAIR'], { term: 'home ideas', clicks: 20, spend: 500, sales: 0 })
  await campaign('e', ['LAMP-RED'], { term: 'home ideas', clicks: 20, spend: 200, sales: 4_000 })
  // Only one of the two runs.
  await campaign('f', ['CHAIR'], { term: 'garden chair', clicks: 20, spend: 200, sales: 4_000 }, 'PAUSED')
  await campaign('g', ['CHAIR'], { term: 'garden chair', clicks: 20, spend: 900, sales: 900 })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('rivals sell the same product', () => {
  const board = async () => { const { getAccountKeywordContests } = await import('./ads-keyword-contests.service.js'); return inside(() => getAccountKeywordContests({ marketplace: 'IT' })) }
  it('two colours of one product are rivals; a chair in the same search is not one of them', async () => {
    const found = (await board()).contests.filter((c) => c.term === 'gift for home')
    expect(found.map((c) => [c.productId, c.contenders.map((x) => x.campaignId).sort(), c.championId, c.clear])).toEqual([['lamp', ['a', 'b'], 'a', 'clear']])
  })
  it('a group that also sells another product is never a clear case: a stop there would hide the chair too', async () => {
    const [c] = (await board()).contests.filter((x) => x.term === 'home ideas')
    expect([c!.productId, c!.championId, c!.clear, c!.contenders.find((x) => x.campaignId === 'd')!.alsoSells]).toEqual(['lamp', 'e', 'look', 1])
  })
  it('a campaign that does not run is no rival, and never the one that stays', async () => {
    expect((await board()).contests.filter((c) => c.term === 'garden chair')).toEqual([])
  })
  it('the money of the second one, each keyword once', async () => {
    expect((await board()).totals).toMatchObject({ contested: 2, campaigns: 4, spend30dCents: 2_100, challengerSpend30dCents: 1_100 })
  })
})
