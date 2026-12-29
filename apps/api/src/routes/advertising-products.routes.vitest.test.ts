/** The read of the page Products through the real route on PGlite: each part from its own table, what nobody knows is null, and another business sees none of it. Every name is made up. */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AdsProductBoard, AdsProductFacts } from '@nexus/shared/ads-products'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-products-other' }, OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
let here: keyof typeof businesses = 'own', who = OWNER, app: FastifyInstance
const context = () => ({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }), db = () => database.client as any // eslint-disable-line @typescript-eslint/no-explicit-any
const board = async (): Promise<AdsProductBoard> => JSON.parse((await app.inject({ method: 'GET', url: '/api/advertising/products/board' })).body), one = (b: AdsProductBoard, id: string): AdsProductFacts => b.products.find((p) => p.id === id)!
const DAY = 86_400_000, day = (n: number) => new Date(new Date(Date.now() - n * DAY).toISOString().slice(0, 10))

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [businesses.other])
  await withWorkspace(context(), async () => {
    const c = db(), product = (id: string, o: object = {}) => c.product.create({ data: { id, sku: id.toUpperCase(), name: `Product ${id}`, basePrice: '122.00', status: 'ACTIVE', productType: 'LAMP', ...o } })
    await product('lamp', { isParent: true }); await product('lamp-m', { parentId: 'lamp', costPrice: '40.00', variantAttributes: { Color: 'Black', Size: 'M' } }); await product('lamp-l', { parentId: 'lamp', variantAttributes: { Color: 'Black', Size: 'L' } }); await product('alone', { costPrice: '10.00' })
    await c.marketplace.upsert({ where: { channel_code: { channel: 'AMAZON', code: 'IT' } }, create: { channel: 'AMAZON', code: 'IT', name: 'Italy', region: 'EU', currency: 'EUR', language: 'it', vatRate: '22.00', taxInclusive: true }, update: { vatRate: '22.00', taxInclusive: true } }).catch(async () => { await c.marketplace.deleteMany({ where: { channel: 'AMAZON', code: 'IT' } }); await c.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', region: 'EU', currency: 'EUR', language: 'it', vatRate: '22.00', taxInclusive: true } }) })
    await c.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay Italy', region: 'EU', currency: 'EUR', language: 'it', vatRate: '22.00', taxInclusive: true } })
    const sold = (productId: string, units: number, n: number, o: object = {}) => c.productProfitDaily.create({ data: { productId, marketplace: 'IT', date: day(n), unitsSold: units, grossRevenueCents: 12200 * units, cogsCents: 4000 * units, referralFeesCents: 1230 * units, fbaFulfillmentFeesCents: 600 * units, ...o } })
    await sold('lamp-m', 6, 5); await sold('lamp-m', 2, 200); await sold('lamp-l', 4, 6, { cogsCents: 0 })
    await c.adsStrategy.create({ data: { channel: 'AMAZON', market: 'IT', level: 'PRODUCT', scopeId: 'lamp', label: 'lamp', goal: 'GROW', targetKind: 'ACOS', targetPct: 25, updatedBy: 'test' } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as unknown as { __rbacResolved: object }).__rbacResolved = who; withWorkspace(context(), () => done()) })
  await app.register((await import('./advertising-products.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

it('one line for each family: its stage, one piece after the tax, its sizes, and what comes next', async () => {
  const b = await board(), lamp = one(b, 'lamp'); expect(b.unread).toEqual([]); expect(b.products.map((p) => p.id).sort()).toEqual(['alone', 'lamp'])
  expect(lamp).toMatchObject({ category: 'LAMP', stages: [{ market: 'IT', stage: 'GROW', targetAcosPct: 25 }], costMissing: 1, stars: null, returnsPct: null })
  expect(lamp.piece).toMatchObject({ market: 'IT', from: 'orders', priceCents: 12200, taxCents: 2200, feeCents: 1230, shippingCents: 600, costCents: 4000, leftCents: 4170, ofNetPct: 41.7, todayPct: 52.2, missing: ['returns'] }); expect(lamp.steps.map((s) => s.kind)).toContain('cost')
})
it('without an order: its price and its cost, and what is left is not known', async () => { expect(one(await board(), 'alone').piece).toMatchObject({ from: 'price', market: null, priceCents: 12200, costCents: 1000, leftCents: null }) })
it('who may not see margins gets no cost, no fee and nothing that is left', async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); who = { isOwner: false, permissions: new Set<string>([FEATURES.adsView, FIELDS.financialsAdspendView]) }; const p = one(await board(), 'lamp'); expect(p.piece).toMatchObject({ priceCents: 12200, costCents: null, feeCents: null, leftCents: null, ofNetPct: null, todayPct: null }); expect(p.stages[0]!.targetAcosPct).toBe(25)
  who = { isOwner: false, permissions: new Set<string>([FEATURES.adsView]) }; expect(one(await board(), 'lamp').stages[0]!.targetAcosPct).toBeNull(); who = OWNER; vi.unstubAllEnvs(); expect(permissionForRoute('GET', '/api/advertising/products/board')).toBe(FEATURES.adsView)
})
it('the sizes without a cost, with what a sister costs; who may not see margins gets the sizes only', async () => {
  const costs = async (q = '') => JSON.parse((await app.inject({ method: 'GET', url: `/api/advertising/products/costs${q}` })).body); expect(await costs()).toEqual({ total: 1, lines: [{ id: 'lamp-l', sku: 'LAMP-L', size: 'L', colour: 'Black', product: { id: 'lamp', name: 'Product lamp' }, nearCents: 4000 }] }); expect((await costs('?product=alone')).total).toBe(0)
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); who = { isOwner: false, permissions: new Set<string>([FEATURES.adsView]) }; expect((await costs()).lines[0].nearCents).toBeNull(); who = OWNER; vi.unstubAllEnvs()
})
describe('one product', () => {
  const get = async (path: string) => { const r = await app.inject({ method: 'GET', url: `/api/advertising/products/${path}` }); return { status: r.statusCode, body: JSON.parse(r.body) } }, year = `from=${day(300).toISOString().slice(0, 10)}&to=${day(0).toISOString().slice(0, 10)}`
  beforeAll(() => withWorkspace(context(), async () => {
    const c = db(), campaign = await c.campaign.create({ data: { name: 'Lamp words', type: 'SP', status: 'ENABLED', marketplace: 'IT', dailyBudget: '10.00', startDate: day(30), externalCampaignId: 'C1' } }), group = (name: string, ext: string) => c.adGroup.create({ data: { campaignId: campaign.id, name, defaultBidCents: 40, status: 'ENABLED', externalAdGroupId: ext } }), g1 = await group('only the lamp', 'G1'), g2 = await group('two products', 'G2')
    for (const [adGroupId, productId, asin] of [[g1.id, 'lamp-m', 'B0LAMP0001'], [g2.id, 'lamp-m', 'B0LAMP0001'], [g2.id, 'alone', 'B0ALONE001']]) await c.adProductAd.create({ data: { adGroupId, productId, asin, status: 'ENABLED' } })
    await c.adTarget.create({ data: { adGroupId: g1.id, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'desk lamp', bidCents: 40, status: 'ENABLED' } })
    const term = (query: string, adGroupId: string, orders7d: number) => c.amazonAdsSearchTerm.create({ data: { profileId: 'p', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(3), campaignId: 'C1', adGroupId, query, impressions: 100, clicks: 10, costMicros: 4_000_000n, currencyCode: 'EUR', sales7dCents: 12200 * orders7d, orders7d } })
    await term('desk lamp', 'G1', 2); await term('desk lamp', 'G2', 9)
    await c.searchQueryPerformance.create({ data: { marketplace: 'IT', reportPeriod: 'WEEK', startDate: day(8), searchQuery: 'Desk Lamp', asin: 'B0LAMP0001', searchQueryVolume: 700, impressionsTotal: 1000, impressionsBrand: 90, clicksTotal: 100, clicksBrand: 5 } })
    await c.priceChangeEvent.create({ data: { productId: 'lamp-m', sku: 'LAMP-M', channel: 'AMAZON', marketplace: 'IT', oldPrice: '130.00', newPrice: '122.00', source: 'MANUAL_OVERRIDE', reason: 'by hand', changedAt: day(20) } }); await c.stockoutEvent.create({ data: { productId: 'lamp-l', sku: 'LAMP-L', startedAt: day(40), endedAt: day(30), detectedBy: 'cron', velocityAtStart: '1' } })
    await c.ebayListingIndex.create({ data: { itemId: 'E1', marketplace: 'IT', productIds: ['lamp-m'], title: 'Lamp', quantitySold: 8 } }); await c.ebayListingEconomics.create({ data: { itemId: 'E1', marketplace: 'IT', priceCents: 12200, cogsCents: 4000, ebayFeesCents: 1400, shippingCostCents: 600, dataStatus: 'ESTIMATED' } })
  }))
  it('its plan: the stage, what each stage does, six lights, and how many campaigns Nexus may change', async () => { const p = (await get('plan?id=lamp')).body; expect(p.unread).toEqual([]); expect(p.markets).toMatchObject([{ market: 'IT', stage: 'GROW', targetAcosPct: 25, playbook: false, next: [], ready: null }]); expect(p.markets[0].does).toHaveLength(5); expect(p.lights.map((l: { id: string }) => l.id)).toEqual(['stock', 'buybox', 'cost', 'stars', 'photos', 'page']); expect(p.lights[2]).toMatchObject({ state: 'look', n: 1, of: 2 }); expect(p.allowed).toEqual({ n: 0, of: 1 }) })
  it('its money: one piece on Amazon and on eBay, each the true way and as today', async () => expect((await get('money?id=lamp-m')).body).toMatchObject({ id: 'lamp', costMissing: 1, places: [{ channel: 'AMAZON', market: 'IT', pieces: 10, piece: { leftCents: 4170 }, todayPct: 52.2, withoutTaxPct: 41.7, inForce: 'today', held: 'off' }, { channel: 'EBAY', market: 'IT', pieces: 8, piece: { leftCents: 4000, ofPricePct: 32.8 }, todayPct: 50.8, withoutTaxPct: 32.8, inForce: 'today', held: 'off' }] }))
  it('🔴 an order of eBay names no country: it is no market of Amazon, neither on the list nor in the money of the product', async () => {
    const row = await withWorkspace(context(), () => db().productProfitDaily.create({ data: { productId: 'lamp-m', marketplace: 'EBAY-GLOBAL', date: day(4), unitsSold: 30, grossRevenueCents: 366_000 } }))
    try {
      expect(one(await board(), 'lamp').piece).toMatchObject({ market: 'IT', from: 'orders', priceCents: 12200, todayPct: 52.2 })
      expect((await get('money?id=lamp-m')).body.places.map((p: { channel: string; market: string }) => `${p.channel} ${p.market}`)).toEqual(['AMAZON IT', 'EBAY IT'])
    } finally { await withWorkspace(context(), () => db().productProfitDaily.delete({ where: { id: row.id } })) }
  })
  it('its words: only from the ad group that holds nothing else', async () => { const w = (await get('words?id=lamp&market=it')).body; expect(w).toMatchObject({ market: 'IT', currency: 'EUR', sharedGroups: 1, total: 1, unread: [] }); expect(w.words).toEqual([{ word: 'Desk Lamp', volume: 700, seenPct: 9, clickedPct: 5, boughtPct: null, orders: 2, clicks: 10, spendCents: 400, salesCents: 24400, hasKeyword: true }]) })
  it('its stock, its sizes and its history', async () => { const s = (await get('stock?id=lamp')).body; expect(s.unread).toEqual([]); expect(s.soldOut).toMatchObject([{ sku: 'LAMP-L' }]); expect((await get('sizes?id=lamp')).body).toMatchObject({ unread: [], groups: [{ colour: 'Black', own: 1, shared: 1 }] }); const h = (await get(`history?id=lamp&${year}`)).body; expect(h.unread).toEqual([]); expect(h.lines.map((l: { what: string }) => l.what)).toEqual(expect.arrayContaining(['price', 'sold_out', 'back'])) })
  it('why it sells less: the days, and each thing that was looked at', async () => {
    await withWorkspace(context(), async () => { for (let n = 1; n <= 21; n++) await db().productProfitDaily.create({ data: { productId: 'alone', marketplace: 'IT', date: day(n), unitsSold: n <= 7 ? 1 : 3 } }); await db().campaign.updateMany({ where: { externalCampaignId: 'C1' }, data: { bidsSuppressedAt: day(6) } }) })
    const w = (await get('why?id=alone')).body; expect(w).toMatchObject({ few: false, before: { perDay: 3 }, now: { perDay: 1 } }); expect(Math.round(w.changePct)).toBe(-67); expect(w.days).toHaveLength(21); expect(w.causes).toHaveLength(7)
    expect(w.causes[0]).toMatchObject({ kind: 'bids', role: 'main', n: 1, to: 1, what: 'low' }); expect(w.causes.find((c: { kind: string }) => c.kind === 'stock')).toMatchObject({ role: 'no' }); expect(w.causes.filter((c: { role: string }) => c.role === 'blind').map((c: { kind: string }) => c.kind).sort()).toEqual(['buybox', 'season', 'visits'])
  })
  it('who may not see the money of the ads, or margins, gets none of it; a product that is gone is said', async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); who = { isOwner: false, permissions: new Set<string>([FEATURES.adsView]) }
    expect((await get('plan?id=lamp')).body.markets[0].targetAcosPct).toBeNull(); expect((await get('money?id=lamp')).body.places[0]).toMatchObject({ todayPct: null, piece: { priceCents: 12200, costCents: null, leftCents: null } }); expect((await get('words?id=lamp&market=IT')).body.words[0]).toMatchObject({ orders: 2, spendCents: null, salesCents: null }); who = OWNER; vi.unstubAllEnvs()
    expect((await get('plan?id=nobody')).status).toBe(404); expect((await get('words?id=lamp&market=Italy')).status).toBe(400); here = 'other'; for (const p of ['plan?id=lamp', 'money?id=lamp', 'stock?id=lamp', 'sizes?id=lamp', 'why?id=lamp', 'words?id=lamp&market=IT', `history?id=lamp&${year}`]) expect((await get(p)).status).toBe(404); here = 'own'
  })
})
it('another business sees none of it', async () => { here = 'other'; expect((await board()).products).toEqual([]); expect(JSON.parse((await app.inject({ method: 'GET', url: '/api/advertising/products/costs' })).body)).toEqual({ lines: [], total: 0 }); here = 'own' })
