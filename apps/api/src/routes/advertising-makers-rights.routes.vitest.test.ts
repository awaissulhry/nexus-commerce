/**
 * What a person without the right to see money gets from "New campaign", its makers and Excel, at Amazon and at eBay: real requests to
 * their routes on PGlite (production schema), business profiles ON, with the same filter as the server.
 *
 *   money    an owner's answer has one of the amounts below; the other person's answer has none, under whatever name, nor in a sentence
 *   closed   a file of bids and budgets: no answer at all without the right, and words that say why
 *   people   who may see ad spend sees the bids and budgets, but not what is left of a sale
 *
 * Amounts that nothing else in this business has. Every name and number is made up.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import { RESTRICTED_FIELDS } from '../lib/auth/financial-fields.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { MAKERS_MONEY, withoutAmounts } from '../services/advertising/makers/money.js'
import { countsFrom } from '../test-support/counts-from.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
const sold = vi.hoisted(() => ({ leftCents: 30761 }))
vi.mock('../services/advertising/ads-target-acos.service.js', async (original) => {
  const real = await original<typeof import('../services/advertising/ads-target-acos.service.js')>()
  return {
    ...real,
    breakevenByProduct: async () => {
      const tax = await (await import('../services/ads-core/market-tax.js')).openTax('AMAZON'), c = { grossRevenueCents: 82_713, cogsCents: 82_713 - sold.leftCents, referralFeesCents: 0, fbaFulfillmentFeesCents: 0, fbaStorageFeesCents: 0, returnsRefundsCents: 0, otherFeesCents: 0 }
      return new Map([['jacket', { breakevenAcos: 0.3719, grossRevenueCents: 82_713, limit: real.limitOfProfit(c, tax, 'IT')!, sold: real.soldOf('jacket', c, tax, 'IT') }]])
    },
  }
})

/** A budget of 83.17, a bid of 7.13, a bid of 6.37, a budget of eBay of 61.93, a rate of 12.7 %, what a sale carries: 14.9 %. */
const AMOUNTS = /(?<![\w.])(8317|83[.,]17|713|7[.,]13|637|6[.,]37|6193|61[.,]93|12[.,]70?|14[.,]90?|0?[.,]3719|37[.,]19|82713|827[.,]13)(?!\w|[.,]\d)/
const OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
const may = (...fields: string[]): ResolvedPermissions => ({ isOwner: false, permissions: new Set<string>([FEATURES.adsView, FEATURES.adsExport, FEATURES.adsCampaignsManage, ...fields]) })
const NOBODY = may(), SPEND = may(FIELDS.financialsAdspendView)
const db = () => database.client, inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
let who = OWNER, app: FastifyInstance
const ask = async (as: ResolvedPermissions, method: 'GET' | 'POST', url: string, payload?: object) => { who = as; const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body, json: (() => { try { return JSON.parse(r.body) } catch { return null } })() } }
const BLUEPRINT = { source: { campaignIds: ['alfa'] }, sourceProductToken: 'Alfa', productToken: 'Beta', asins: ['B0TESTRIGH'], marketplace: 'IT' }
const GOAL = { name: 'Goal', aiTarget: 'SALES', budgetMode: 'SHARED', totalBudgetCents: 8317, bidMinCents: 637, bidMaxCents: 713, marketplace: 'IT', products: [{ productId: 'jacket', sku: 'TEST-R-1', asin: 'B0TESTRIGH', name: 'Test jacket', budgetCents: 8317 }], seedKeywords: ['test jacket'] }
const CSV = 'kind,campaign_id,listing_id,rate\n'

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await inside(async () => {
    const c = db() as any, soon = new Date()
    await c.product.create({ data: { id: 'jacket', sku: 'TEST-R-1', name: 'Test jacket', basePrice: '99.00', amazonAsin: 'B0TESTRIGH' } })
    for (const [channel, code] of [['AMAZON', 'IT'], ['EBAY', 'IT']]) await c.marketplace.create({ data: { channel, code, name: `${channel} IT`, region: 'EU', currency: 'EUR', language: 'it' } })
    await c.campaign.create({ data: { id: 'alfa', name: 'Alfa - SP - Exact', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', dailyBudget: '83.17', startDate: soon, externalCampaignId: 'EXT-1', biddingStrategy: 'LEGACY_FOR_SALES', status: 'ENABLED' } })
    await c.adGroup.create({ data: { id: 'alfa-g', campaignId: 'alfa', name: 'Alfa group', defaultBidCents: 713, externalAdGroupId: 'EXT-G1', status: 'ENABLED' } })
    await c.adTarget.create({ data: { id: 'alfa-t', adGroupId: 'alfa-g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'test jacket', bidCents: 637, suppressedFromBidCents: 713, externalTargetId: 'EXT-T1', status: 'ENABLED' } })
    await c.adBlueprintApplication.create({ data: { id: 'start', productToken: 'Alfa', marketplace: 'IT', status: 'PARTIAL', startedAt: soon, appliedAt: soon, plan: {}, launchMode: 'floor', actor: 'user:u1', options: { source: 'maker', maker: 'single', channel: 'amazon', startAt: 'low' }, progress: { done: 2, total: 2 }, createdCampaignIds: ['alfa'], errors: ['A daily budget of €83.17 is above Nexus\'s limit'] } })
    await c.adBlueprint.create({ data: { id: 'set', name: 'Alfa set', marketplace: 'IT', productToken: 'Alfa', doc: { version: 1, campaigns: [{ name: 'Alfa - SP - Exact', dailyBudget: 83.17, adGroups: [{ name: 'g', defaultBidCents: 713, targets: [{ value: 'x', bidCents: 637 }], negatives: [], products: [] }] }] } } }).catch(() => undefined)
    await c.adProductGoal.create({ data: { id: 'goal', ...GOAL } })
    const job = await c.importJob.create({ data: { id: 'file', jobName: 'x', source: 'upload', filename: 'test.xlsx', fileKind: 'xlsx', targetEntity: 'adsBulksheet', status: 'FAILED_PARTIAL', onError: 'skip', totalRows: 1, successRows: 1, createdBy: 'user:u1', planSummary: { counts: { update: 1 }, blastRadius: { dailyBudget: { currentEur: 83.17, nextEur: 61.93 }, bidDeltaEur: 7.13 }, warnings: ['This lowers total daily budget by €61.93'] } } })
    await c.importJobRow.create({ data: { jobId: job.id, rowIndex: 2, status: 'SUCCESS', targetId: 'alfa', beforeState: { 'Daily budget': '83.17' }, afterState: { 'Daily budget': '61.93' }, parsedValues: { entity: 'Campaign', operation: 'Update', rowKey: '', baseline: '', values: { 'Campaign ID': 'EXT-1', 'Daily budget': '61.93' } } } })
    const seller = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } })).id
    await c.ebayCampaign.create({ data: { id: 'eb', channelConnectionId: seller, marketplace: 'EBAY_IT', status: 'RUNNING', startDate: soon, externalCampaignId: 'E-1', name: 'Rates', fundingStrategy: 'COST_PER_SALE', fundingModel: 'COST_PER_SALE', bidPercentage: '12.70', dailyBudget: '61.93' } })
    await c.ebayListingIndex.create({ data: { marketplace: 'IT', itemId: '1001', title: 'Test jacket', price: '99.00', currency: 'EUR', productIds: ['jacket'] } }); await c.ebayListingEconomics.create({ data: { marketplace: 'IT', itemId: '1001', dataStatus: 'OK', breakEvenAdRatePct: '14.90' } })
    await c.ebayAd.create({ data: { campaignId: 'eb', marketplace: 'EBAY_IT', listingId: '1001', status: 'ACTIVE', bidPercentage: '12.70' } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { const r = request as unknown as { __rbacResolved: object; authUser: object }; r.__rbacResolved = who; r.authUser = { id: 'u1' }; withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, () => done()) })
  app.addHook('preSerialization', financialFilterHook)
  for (const f of ['advertising', 'advertising-ai', 'advertising-makers', 'ebay-ads']) await app.register((await import(/* @vite-ignore */ `./${f}.routes.js`) as { default: Parameters<FastifyInstance['register']>[0] }).default, { prefix: '/api' })
  await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

const MONEY: ReadonlyArray<readonly ['GET' | 'POST', string, object?]> = [
  ['GET', '/advertising/makers/earns?market=IT&products=jacket'], ['GET', '/advertising/makers/starts'], ['GET', '/advertising/makers/starts/start'],
  ['POST', '/advertising/blueprints/plan-preview', BLUEPRINT], ['GET', '/advertising/ai-goals'], ['GET', '/advertising/ai-goals/goal'], ['POST', '/advertising/ai-goals/preview', GOAL],
  ['GET', '/advertising/bulk/imports'],
  ['POST', '/ebay-ads/builder/listings', { marketplace: 'EBAY_IT', listingIds: ['1001'], strategy: 'CPS' }],
]
const CLOSED: ReadonlyArray<readonly ['GET' | 'POST', string, object?]> = [
  ['GET', '/advertising/bulk/export'], ['POST', '/advertising/bulk/upload', {}], ['POST', '/advertising/bulk/import/file/preview', {}], ['POST', '/advertising/bulk/import/file/apply', { planToken: 'x' }], ['GET', '/advertising/bulk/import/file/annotated'], ['GET', '/advertising/bulk/import/file'],
  ['GET', '/ebay-ads/export.csv'], ['POST', '/ebay-ads/import', { csv: CSV, dryRun: true }],
]
describe('without the right to see money', () => {
  it.each(MONEY)('%s %s: an owner sees an amount, this person sees none', async (method, url, body) => {
    const o = await ask(OWNER, method, url, body), n = await ask(NOBODY, method, url, body), seen = AMOUNTS.exec(n.body)
    expect(o.status, o.body.slice(0, 300)).toBe(200); expect(n.status).toBe(200)
    expect(AMOUNTS.test(o.body), `an owner sees no amount here, so this line proves nothing: ${o.body.slice(0, 600)}`).toBe(true)
    expect(seen && n.body.slice(Math.max(0, seen.index - 25), seen.index + 8)).toBeNull()
  })
  it.each(CLOSED)('%s %s: a file of bids and budgets is closed, and says why', async (method, url, body) => {
    const n = await ask(NOBODY, method, url, body)
    expect(n).toMatchObject({ status: 403, json: { message: expect.stringContaining('the right to see the money of the ads') } }); expect(AMOUNTS.test(n.body)).toBe(false)
    expect((await ask(OWNER, method, url, body)).status).not.toBe(403)
  })
  it('what is not money stays: the name, how it stands, and that something was refused', async () => {
    const s = (await ask(NOBODY, 'GET', '/advertising/makers/starts/start')).json
    expect(s).toMatchObject({ name: 'Alfa', state: 'part', problems: ['A daily budget of (hidden) is above Nexus\'s limit'], campaigns: [{ name: 'Alfa - SP - Exact' }] })
    expect((await ask(NOBODY, 'GET', '/advertising/bulk/imports')).json.items[0]).toMatchObject({ filename: 'test.xlsx', successRows: 1 })
  })
})
it('who may see ad spend sees bids and budgets, and the files, but not what is left of a sale', async () => {
  expect((await ask(SPEND, 'GET', '/advertising/makers/starts/start')).json).toMatchObject({ dailyBudgetCents: 8317, campaigns: [{ dailyBudgetCents: 8317, bidNowCents: expect.any(Number) }] })
  expect((await ask(SPEND, 'GET', '/advertising/bulk/import/file')).status).toBe(200)
  expect((await ask(SPEND, 'GET', '/advertising/makers/earns?market=IT&products=jacket')).json).toEqual({ items: { jacket: {} }, all: {} })
})
it('🔴 with margins and without the sales of the shop: nobody can count what was sold, and a product that loses money keeps its name only', async () => {
  const italy = (data: object) => inside(() => db().marketplace.updateMany({ where: { channel: 'AMAZON', code: 'IT' }, data })), path = '/advertising/makers/earns?market=IT&products=jacket', left = sold.leftCents
  await italy({ vatRate: '22.00', taxInclusive: true })
  try {
    for (const loss of [false, true]) {
      if (loss) sold.leftCents = -12_345
      const o = (await ask(OWNER, 'GET', path)).json, m = (await ask(may(FIELDS.financialsMarginsView), 'GET', path)).json; expect(o.all).toMatchObject({ soldCents: expect.any(Number), earns: expect.any(Number) }); expect(o.all.losing).toHaveLength(loss ? 1 : 0)
      expect(countsFrom(m, [o.all.soldCents], [0.22])).toEqual([]); expect(m).toEqual({ items: { jacket: {} }, all: { losing: loss ? [{ id: 'jacket' }] : [] } })
    }
  } finally { sold.leftCents = left; await italy({ vatRate: null, taxInclusive: false }) }
})
it('an amount goes out of a sentence, a number of things stays', () => {
  expect(withoutAmounts('rate 9% exceeds break-even 4.00%')).toBe('rate (hidden) exceeds break-even (hidden)')
  expect(withoutAmounts('3 of 20 campaigns: a bid of €0.01 is below 2,50 kr. Listing 1002: not a fixed price')).toBe('3 of 20 campaigns: a bid of (hidden) is below (hidden). Listing 1002: not a fixed price')
})
it('every key of money in the shared types of a start is one that is taken out', () => {
  const types = readFileSync(fileURLToPath(new URL('../../../../packages/shared/ads-makers.ts', import.meta.url)), 'utf8'), keys = [...new Set([...types.matchAll(/\b(\w+(?:Cents|Micros)|earns\w*|\w*[aA]cosPct)\??:/g)].map((m) => m[1]!))]
  expect(keys.length).toBeGreaterThan(2); expect(keys.filter((k) => !(k in RESTRICTED_FIELDS) && !(k in MAKERS_MONEY))).toEqual([])
})
