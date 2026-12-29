/**
 * Listings › Not listed yet, "Make ready" and "Ready per market".
 *
 * 🔴 WHAT THIS GUARDS. A family counts once, a draft does not count as listed and an ended listing does; "never on this place"
 * takes a product off the list and Undo brings it back; pieces at Amazon are no stock of another channel; "Save, publish later"
 * writes a draft in Nexus only (no row for a channel) and Undo takes it away; a product that is on sale there is refused; a law
 * paper that ends soon says so 60 days before. PGlite behind the real routes. Every name is invented.
 */
import Fastify from 'fastify'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
vi.mock('../../lib/auth/request-permission.js', async (original) => ({ ...(await original<object>()), assertRequestPermission: async () => undefined }))
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import productsTabsRoutes from '../../routes/products-tabs.routes.js'
import type { MarketsView } from './markets.js'
import type { MissingPage } from './missing.js'
import { isProtective, papersFor } from './papers-need.js'
import { READINESS_RULES_VERSION } from '../pim/readiness-model.js'
import { blocksOf } from './publish-takes.js'
import { factValue, type ReadyView } from './ready.js'

// A database inside the test process: a busy machine needs longer than the usual 10 seconds, never fewer tests.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
// As the workspace hook does for every request: the routes, and what the test itself reads and writes, run in one business.
aroundEach((run) => withWorkspace(business, run))
const app = Fastify()
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const res = await app.inject({ method, url: `/api/products-tabs${url}`, ...(payload ? { payload } : {}) }); return { status: res.statusCode, body: res.json() } }
const page = async (place = 'EBAY:DE') => (await call('GET', `/missing?place=${place}`)).body as MissingPage
const make = (id: string, data: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id, name: id, basePrice: 100, brand: 'Testa', productType: 'PANTS', ean: '4006381333931', ...data } as never })
const list = (productId: string, channel: string, marketplace: string, data: Record<string, unknown> = {}) => prisma.channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: channel === 'AMAZON' ? 'amazon' : 'ebay', listingStatus: 'ACTIVE', externalListingId: `x-${productId}`, ...data } as never })
const TREE = ['aiTextRun', 'productPlaceNo', 'productReadCache', 'outboundSyncQueue', 'readinessIndex', 'channelListing', 'productTranslation', 'productImage', 'stockLevel', 'productCertificate'] as const

beforeAll(async () => { await app.register(productsTabsRoutes, { prefix: '/api' }); await app.ready() }, 60_000)
beforeEach(async () => {
  vi.setSystemTime(new Date(Date.now() + 60_000)) // past every 15-second memory
  for (const table of TREE) await (prisma as any)[table].deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany(); await prisma.marketplace.deleteMany(); await prisma.channelConnection.deleteMany(); await prisma.stockLocation.deleteMany()
  await prisma.channelConnection.createMany({ data: [{ id: 'amazon', channelType: 'AMAZON', isActive: true, isPrimary: true }, { id: 'ebay', channelType: 'EBAY', isActive: true, isPrimary: true }] })
  const market = (channel: string, code: string, language: string, more = {}) => ({ channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language, languages: [language], isActive: true, isParticipating: true, ...more })
  await prisma.marketplace.createMany({ data: [market('AMAZON', 'IT', 'it'), market('AMAZON', 'UK', 'en', { currency: 'GBP' }), market('EBAY', 'DE', 'de'), market('EBAY', 'IT', 'it')] })
  await prisma.stockLocation.createMany({ data: [{ id: 'house', code: 'HOUSE', name: 'House', type: 'WAREHOUSE' }, { id: 'fba', code: 'FBA', name: 'Amazon', type: 'AMAZON_FBA' }] as never })
  await make('fern', { name: 'Pantaloni Fern', isParent: true, variationAxes: ['Colore', 'Taglia'], description: 'Jeans da moto', bulletPoints: ['Uno'], keywords: ['jeans'] })
  for (const z of ['48', '50']) { await make(`fern-${z}`, { name: `Pantaloni Fern Blu ${z}`, parentId: 'fern', categoryAttributes: { variations: { Colore: 'Blu', Taglia: z } } }); await prisma.stockLevel.create({ data: { productId: `fern-${z}`, locationId: 'fba', quantity: 9, available: 9 } as never }) }
  await list('fern', 'AMAZON', 'IT')
})
afterAll(async () => { vi.useRealTimers(); await app.close(); await fixture.database.close() })

describe('what is not listed', () => {
  it('🔴 a family counts once; a draft is not listed, an ended listing is; stock at Amazon is no stock for eBay', async () => {
    const before = await page()
    expect(Object.fromEntries(before.spots.map((s) => [s.key, s.n]))).toEqual({ 'EBAY:DE': 1, 'EBAY:IT': 1, 'AMAZON:UK': 1, 'AMAZON:IT': 0 })
    expect(before.spots.map((s) => s.channel)).toEqual(['EBAY', 'EBAY', 'AMAZON', 'AMAZON'])
    expect(before.rows).toMatchObject([{ id: 'fern', sizes: 2, colours: 'Blu', here: 0, amazon: 18, also: ['IT'], priceCents: 10_000 }])
    expect(before.rows[0].miss.map((m) => m.id)).toEqual(['category', 'text', 'photo', 'stock'])
    await list('fern', 'EBAY', 'DE', { listingStatus: 'DRAFT', externalListingId: null }); await list('fern', 'EBAY', 'IT', { listingStatus: 'ENDED' })
    vi.setSystemTime(new Date(Date.now() + 60_000))
    expect(Object.fromEntries((await page()).spots.map((s) => [s.key, s.n]))).toMatchObject({ 'EBAY:DE': 1, 'EBAY:IT': 0 })
    // In another currency only a price of that place counts.
    expect((await page('AMAZON:UK')).rows[0]).toMatchObject({ priceCents: null, miss: expect.arrayContaining([{ id: 'price', label: 'Price in GBP' }]) })
    await list('fern', 'AMAZON', 'UK', { listingStatus: 'DRAFT', externalListingId: null, price: 89.9 })
    vi.setSystemTime(new Date(Date.now() + 60_000))
    expect((await page('AMAZON:UK')).rows[0]).toMatchObject({ priceCents: 8_990, miss: expect.not.arrayContaining([expect.objectContaining({ id: 'price' })]) })
  })
  it('🔴 "never on this place" takes it off, keeps who said it, and Undo brings it back', async () => {
    expect((await call('POST', '/missing/never', { productIds: [], place: 'EBAY:DE' })).status, 'nothing was named, so nothing is "done"').toBe(400)
    expect((await call('POST', '/missing/never', { productIds: ['fern'], place: 'EBAY:DE' })).status).toBe(200)
    expect(await page()).toMatchObject({ rows: [], never: [{ id: 'fern' }] })
    expect((await page('EBAY:IT')).rows).toMatchObject([{ id: 'fern', also: [] }])
    await call('POST', '/missing/never', { productIds: ['fern'], place: 'EBAY:DE', undo: true })
    expect((await page()).rows).toHaveLength(1)
  })
})

describe('🔴 "ready" is only what Publish would take', () => {
  /** What the judge of Publish wrote about this product on this place. */
  const judged = (productId: string, missing: object[], over: Record<string, unknown> = {}) => prisma.readinessIndex.create({ data: { productId, coordinateKey: `${productId}|EBAY|IT`, channel: 'EBAY', market: 'IT', accountId: 'ebay', language: 'it', label: 'eBay · IT', state: 'absent', standing: 'notListed', requiredFilled: 1, requiredTotal: 2, missing, computedAt: new Date(), rulesVersion: READINESS_RULES_VERSION, ...over } as never })
  const row = async () => { vi.setSystemTime(new Date(Date.now() + 60_000)); return (await page('EBAY:IT')).rows.find((r) => r.id === 'oak')! }
  beforeEach(async () => {
    await make('oak', { name: 'Giacca Oak', description: 'Giacca da moto', images: { create: [{ url: 'https://photos.test/oak.jpg', type: 'MAIN', width: 1600, height: 1600 }] } })
    await prisma.stockLevel.create({ data: { productId: 'oak', locationId: 'house', quantity: 4, reserved: 0, available: 4 } as never })
    await list('oak', 'EBAY', 'IT', { listingStatus: 'DRAFT', externalListingId: null, platformAttributes: { categoryId: '177118' } })
  })
  it('nobody looked yet: it says so, and never "ready"', async () => {
    expect((await row()).miss).toEqual([{ id: 'check', label: 'Checking…' }])
    await judged('oak', [], { rulesVersion: READINESS_RULES_VERSION - 1 })
    expect((await row()).miss).toEqual([{ id: 'check', label: 'Checking…' }])
  })
  it('a condition that is not there, a text that nobody read: named; a warning stops nothing; then it is ready', async () => {
    const { id } = await judged('oak', [{ field: 'conditionId', label: 'Condition', reason: 'Condition is required by eBay · IT', rule: 'required', requiredEmpty: true, blocks: true }, { field: 'name', label: 'Title', reason: 'Review the Italian (it) title before publishing.', rule: 'nexus', blocks: true }, { field: 'color', label: 'Colour', reason: 'Not on the list' }])
    expect((await row()).miss).toEqual([{ id: 'review', label: 'Read the Italian text' }, { id: 'asked', label: 'Condition' }])
    const markets = (await call('GET', '/markets/oak')).body as MarketsView
    expect(markets.rows.find((r) => r.spot === 'EBAY:IT')).toMatchObject({ state: { word: 'Not listed', sub: '2 things are missing' }, text: { t: 'Not read yet', tone: 'warn' }, act: { kind: 'ready' } })
    await prisma.readinessIndex.update({ where: { id }, data: { missing: [{ field: 'color', label: 'Colour', reason: 'Not on the list' }] } })
    expect((await row()).miss).toEqual([])
    expect(((await call('GET', '/markets/oak')).body as MarketsView).rows.find((r) => r.spot === 'EBAY:IT')).toMatchObject({ state: { word: 'Ready' }, act: { kind: 'publish' } })
  })
  it('the photos as Publish gets them: a plan without a photo for all colours is not ready, with the words of Publish', async () => {
    await judged('oak', [])
    expect((await row()).miss).toEqual([])
    // On the photo plan, with nothing in it yet: eBay has no search photo.
    await prisma.productMediaPlan.create({ data: { productId: 'oak', layer: 'SHARED', channel: '', marketplace: '', channelConnectionId: '', aliasKey: '', plan: { version: 1, sets: {} }, revision: 1 } as never })
    expect((await row()).miss).toEqual([{ id: 'photo', label: 'A photo for all colours' }])
    expect(((await call('GET', '/missing/oak?place=EBAY:IT')).body as ReadyView).checks.find((c) => c.id === 'photo')).toMatchObject({ ok: false, words: expect.stringContaining('search photo') })
  })
  it('the same thing of twelve sizes is one thing; without the rules of the channel it says that', () => {
    const at = { channel: 'AMAZON', languages: ['de'] }
    expect(blocksOf(['48', '50', '52'].map(() => ({ field: 'size', label: 'Size', rule: 'required' })), at).map((b) => [b.id, b.label])).toEqual([['asked', 'Size']])
    expect(blocksOf([{ field: 'productType', kind: 'rules-missing', reason: 'x' }, { field: 'bulletPoints_1', rule: 'count' }, { field: 'productType', kind: 'category-unset' }], at).map((b) => [b.id, b.label])).toEqual([['rules', 'Rules of Amazon'], ['text', 'German text'], ['category', 'Category']])
  })
})

describe('🔴 the boxes of Make ready never hold a word of another language', () => {
  const ask = (said: string, language: string, over = {}) => factValue({ key: 'style', options: null, said, language, ...over })
  it('Italian words stay out of a German listing and stand beside the box; the home market takes them', () => {
    expect(ask('Moderno', 'de')).toEqual({ value: '', from: null, other: { words: 'Moderno', language: 'Italian' } })
    expect(ask('Moderno', 'it')).toEqual({ value: 'Moderno', from: 'the product' })
  })
  it('a list takes its own word that is the same; a number and a brand read the same everywhere', () => {
    const options = [{ value: 'Nylon', label: 'Nylon' }, { value: 'Leder', label: 'Leder' }]
    expect(ask('nylon', 'de', { options })).toEqual({ value: 'Nylon', from: 'the product' })
    expect(ask('Pelle', 'de', { options })).toEqual({ value: '', from: null, other: { words: 'Pelle', language: 'Italian' } })
    expect([ask('32', 'de').value, ask('Testa', 'de', { key: 'brand' }).value, factValue({ key: 'conditionId', options: [{ value: 'NEW', label: 'Neu' }], said: '', language: 'de' }).value]).toEqual(['32', 'Testa', 'NEW'])
  })
})

describe('make ready', () => {
  it('🔴 saves a draft in Nexus only, and Undo takes it away', async () => {
    const view = (await call('GET', '/missing/fern?place=EBAY:DE')).body as ReadyView
    expect(view.checks.map((c) => [c.id, c.ok])).toEqual([['category', false], ['text', false], ['photo', false], ['price', true], ['stock', false], ['code', true], ['shipping', true], ['returns', true]])
    expect(view).toMatchObject({ sizes: 2, language: 'de', preview: { translated: false }, checks: expect.arrayContaining([expect.objectContaining({ id: 'stock', locked: '18 at Amazon stay at Amazon' })]) })
    const saved = await call('POST', '/missing/fern', { place: 'EBAY:DE', categoryId: '177118', facts: {} })
    expect(saved.status).toBe(200)
    const drafts = await prisma.channelListing.findMany({ where: { channel: 'EBAY' } })
    expect(drafts.length).toBeGreaterThan(0); expect(drafts.every((d) => d.listingStatus === 'DRAFT' && !d.isPublished && !d.externalListingId)).toBe(true)
    expect(drafts.find((d) => d.productId === 'fern')!.platformAttributes).toMatchObject({ categoryId: '177118' })
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
    expect((await call('POST', '/missing/undo', { undo: saved.body.undo })).status).toBe(200)
    expect(await prisma.channelListing.count({ where: { channel: 'EBAY' } })).toBe(0)
  })
  it('🔴 two savings, both taken back: nothing is left; what somebody changed since stays', async () => {
    const one = await call('POST', '/missing/fern', { place: 'EBAY:DE', categoryId: '177118' }), two = await call('POST', '/missing/fern', { place: 'EBAY:DE', categoryId: '177118' })
    for (const undo of [one.body.undo, two.body.undo]) expect((await call('POST', '/missing/undo', { undo })).status).toBe(200)
    expect(await prisma.channelListing.count({ where: { channel: 'EBAY' } })).toBe(0)
    const first = await call('POST', '/missing/fern', { place: 'EBAY:DE', categoryId: '1' }), second = await call('POST', '/missing/fern', { place: 'EBAY:DE', categoryId: '2' })
    await call('POST', '/missing/undo', { undo: first.body.undo })
    const now = async () => ((await prisma.channelListing.findFirst({ where: { productId: 'fern', channel: 'EBAY', marketplace: 'DE' } }))?.platformAttributes as { categoryId?: string } | null)?.categoryId ?? null
    expect(await now()).toBe('2')
    await call('POST', '/missing/undo', { undo: second.body.undo })
    expect(await now()).toBe('1')
  })
  it('🔴 a product that is on sale there is refused; a draft that stood there keeps its own values after Undo', async () => {
    expect(await call('POST', '/missing/fern', { place: 'AMAZON:IT', categoryId: 'PANTS' })).toMatchObject({ status: 409 })
    await list('fern', 'EBAY', 'DE', { listingStatus: 'DRAFT', externalListingId: null, platformAttributes: { categoryId: '1' } })
    const saved = await call('POST', '/missing/fern', { place: 'EBAY:DE', categoryId: '2' })
    expect(((await prisma.channelListing.findFirstOrThrow({ where: { productId: 'fern', channel: 'EBAY' } })).platformAttributes as { categoryId: string }).categoryId).toBe('2')
    await call('POST', '/missing/undo', { undo: saved.body.undo })
    expect(((await prisma.channelListing.findFirstOrThrow({ where: { productId: 'fern', channel: 'EBAY' } })).platformAttributes as { categoryId: string }).categoryId).toBe('1')
  })
})

describe('one product in all markets', () => {
  it('🔴 one row for each place, with what a person must do; the same answer when a size is asked', async () => {
    await call('POST', '/missing/never', { productIds: ['fern'], place: 'EBAY:IT' })
    const view = (await call('GET', '/markets/fern')).body as MarketsView
    expect(view.rows.map((r) => [r.spot, r.state.word, r.act.kind])).toEqual(expect.arrayContaining([['AMAZON:IT', 'Live', expect.stringMatching(/open|fix/)], ['AMAZON:UK', 'Not listed', 'ready'], ['EBAY:DE', 'Not listed', 'ready'], ['EBAY:IT', 'Not here', 'here']]))
    expect(view.rows.find((r) => r.spot === 'AMAZON:UK')).toMatchObject({ price: { tone: 'bad' }, customs: { tone: 'bad', t: 'Missing' } })
    expect(view.rows.find((r) => r.spot === 'EBAY:DE')).toMatchObject({ customs: { tone: 'off' }, papers: { t: 'none asked' } })
    expect(((await call('GET', '/markets/fern-48')).body as MarketsView).id).toBe('fern')
    expect((await call('GET', '/markets/nobody')).status).toBe(404)
  })
})

describe('law papers', () => {
  const now = new Date('2026-12-24T10:00:00Z'), product = { ppeCategory: 'II', garmentClass: null, impactProtectors: null }
  const paper = (expiresAt: string | null) => [{ id: 'a', certType: 'CE', standard: 'EN 17092', expiresAt: expiresAt ? new Date(expiresAt) : null }]
  it('🔴 60 days before the end it asks, after the end it is red, and the newest paper counts', () => {
    const tone = (certificates: ReturnType<typeof paper>) => papersFor({ product, type: null, certificates, now }).cell.tone
    expect([tone([]), tone(paper(null)), tone(paper('2027-03-01')), tone(paper('2027-02-22')), tone(paper('2026-12-01'))]).toEqual(['bad', 'ok', 'ok', 'warn', 'bad'])
    expect(tone([...paper('2026-12-01'), ...paper('2029-12-01')])).toBe('ok')
    expect(papersFor({ product, type: null, certificates: paper('2027-01-16'), now })).toMatchObject({ cell: { t: 'CE, 23 days' }, lead: { words: 'The CE test paper ends in 23 days' }, open: 1 })
    // "Until 31 December" is good on all of 31 December in Italy, and ended when the new year begins there.
    const on = (moment: string) => papersFor({ product, type: null, certificates: paper('2026-12-31'), now: new Date(moment) }).cell.t
    expect(['2026-12-30T12:00:00Z', '2026-12-31T08:00:00Z', '2026-12-31T22:59:00Z', '2026-12-31T23:00:00Z', '2027-01-01T12:00:00Z'].map(on)).toEqual(['CE, 1 day', 'CE, last day', 'CE, last day', 'CE ended', 'CE ended'])
  })
  it('never guesses from a name: only what the product says about itself', () => {
    expect([isProtective({ product, type: null }), isProtective({ product: { ppeCategory: null, garmentClass: null, impactProtectors: [] }, type: 'PANTS' }), isProtective({ product: { ppeCategory: null, garmentClass: 'AA', impactProtectors: null }, type: null })]).toEqual([true, false, true])
  })
})
