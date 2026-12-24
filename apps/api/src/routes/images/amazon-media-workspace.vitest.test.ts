import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import JSZip from 'jszip'
import sharp from 'sharp'

const fixture = vi.hoisted(() => {
  const state = { products: [] as any[], listings: [] as any[], aliases: [] as any[], assets: [] as any[], runs: [] as any[], seq: 0,
    // Images rebuild P2e — whether the family is on the media plan, its plan revision, and the Amazon layout the plan gives.
    // `market`: an Amazon market's own layout (2026-09-29), which the mock offers to every caller; `calls`: what was asked.
    plan: { on: false, revision: 1, layout: null as any, market: null as any, calls: [] as any[] } }
  const match = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([key, value]: [string, any]) => {
    if (key === 'OR') return value.some((v: any) => match(row, v))
    if (key === 'AND') return value.every((v: any) => match(row, v))
    if (key === 'product') return match(state.products.find(p => p.id === row.productId), value)
    if (value instanceof Date) return row[key] instanceof Date && row[key].getTime() === value.getTime()
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('in' in value) return value.in.includes(row[key])
      if ('lt' in value) return row[key] < value.lt
      if ('gt' in value) return row[key] > value.gt
    }
    return row?.[key] === value
  })
  const attach = (row: any) => row ? structuredClone({ ...row, product: state.products.find(p => p.id === row.productId) }) : null
  const market = (code: string) => ({ id: code, code, channel: 'AMAZON', name: `Amazon ${code}`, marketplaceId: `${code}-ID`, region: 'EU', language: code.toLowerCase(), currency: 'EUR', isActive: true })
  const markets = [market('IT'), market('DE')]
  const db: any = {
    product: { findFirst: async ({ where }: any) => structuredClone(state.products.find(p => match(p, where)) ?? null), findUnique: async ({ where }: any) => structuredClone(state.products.find(p => match(p, where)) ?? null) },
    channelListing: {
      findUnique: async ({ where }: any) => attach(state.listings.find(l => match(l, where))),
      findUniqueOrThrow: async ({ where }: any) => { const row = state.listings.find(l => match(l, where)); if (!row) throw new Error('Missing listing'); return attach(row) },
      findFirst: async ({ where }: any) => attach(state.listings.find(l => match(l, where))),
      findMany: async ({ where, take }: any) => state.listings.filter(l => match(l, where)).slice(0, take).map(attach),
      updateMany: async ({ where, data }: any) => { const rows = state.listings.filter(l => match(l, where)); for (const row of rows) Object.assign(row, data, { version: row.version + data.version.increment }); return { count: rows.length } },
    },
    productImage: { findMany: async ({ where }: any) => structuredClone(state.assets.filter(a => match(a, where))) },
    productListingAlias: {
      findMany: async ({ where }: any) => structuredClone(state.aliases.filter(a => match(a, where))),
      findFirst: async ({ where }: any) => structuredClone(state.aliases.find(a => match(a, where)) ?? null),
    },
    marketplace: { findFirst: async ({ where }: any) => markets.find(m => match(m, where)), findMany: async () => markets },
    // "Publish photos" as a job (2026-12-24): none is open in this file.
    mediaPublishLine: { count: async () => 0 },
    amazonMediaRun: {
      create: async ({ data }: any) => { const row = { id: `run-${++state.seq}`, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(data) }; state.runs.push(row); return structuredClone(row) },
      findFirst: async ({ where }: any) => structuredClone(state.runs.find(r => match(r, where)) ?? null),
      findUnique: async ({ where }: any) => structuredClone(state.runs.find(r => match(r, where)) ?? null),
      findMany: async ({ where, take }: any) => structuredClone(state.runs.filter(r => match(r, where)).slice(0, take)),
      update: async ({ where, data }: any) => { const row = state.runs.find(r => match(r, where)); Object.assign(row, structuredClone(data), { updatedAt: new Date() }); return structuredClone(row) },
      updateMany: async ({ where, data }: any) => { const rows = state.runs.filter(r => match(r, where)); for (const row of rows) Object.assign(row, structuredClone(data), { updatedAt: new Date() }); return { count: rows.length } },
    },
  }
  db.$transaction = async (fn: any) => {
    const before = structuredClone(state)
    try { return await fn(db) } catch (e) { Object.assign(state, before); throw e }
  }
  return { state, db, observe: vi.fn(), patch: vi.fn(), client: vi.fn(), download: vi.fn(), ensure: vi.fn(), match }
})

it.skipIf(process.env.NEXUS_AMAZON_MEDIA_BROWSER !== '1')('serves an isolated Amazon Media browser fixture', async () => {
  const server = Fastify()
  const origin = 'http://localhost:3118'
  fixture.state.assets = Array.from({ length: 24 }, (_, i) => ({ id: `image-${i}`, productId: 'p', url: `${origin}/api/fixture/photo/${i}.svg`, alt: i === 1 ? 'Size chart · Italiano' : i === 2 ? 'Size chart · Deutsch' : `Bottle photo ${i + 1}`, width: 1600, height: 1600, mediaType: 'IMAGE', sortOrder: i }))
  const stored = (language: string) => ({ version: 1, draft: { common: { PT01: { assetId: language === 'de' ? 'product:image-2' : 'product:image-1', language }, PS01: { assetId: language === 'de' ? 'product:image-2' : 'product:image-1', language }, PS02: { assetId: 'product:image-3', language: 'zxx' } }, items: {
    [`${language}-blue`]: { MAIN: { assetId: 'product:image-3', language: 'zxx' } }, [`${language}-red`]: { MAIN: { assetId: 'product:image-4', language: 'zxx' } },
  } }, assets: [] })
  fixture.state.listings.find(l => l.id === 'it-p').platformAttributes._amazonMediaWorkspace = stored('it')
  fixture.state.listings.find(l => l.id === 'de-p').platformAttributes._amazonMediaWorkspace = stored('de')
  fixture.state.products[0].id = 'p'
  Object.assign(fixture.state.products[0], { version: 1, brand: 'Studio', description: 'Isolated Amazon image fixture', categoryAttributes: {}, variantsCount: 2, amazonAsin: 'ASIN-p' })
  server.get('/api/auth/me', async () => ({ user: { id: 'editor', displayName: 'Amazon Media fixture', email: 'fixture@example.test', roleKeys: ['owner'] }, isOwner: true, permissions: ['products.view', 'products.images.edit'] }))
  server.get('/api/products/:id', async (request: any) => fixture.state.products.find(p => p.id === request.params.id))
  server.get('/api/products/:id/children', async () => ({ children: fixture.state.products.filter(p => p.parentId === 'p') }))
  server.get('/api/marketplaces/grouped', async () => ({ AMAZON: ['IT', 'DE'].map(code => ({ id: code, code, channel: 'AMAZON', name: `Amazon ${code}`, language: code.toLowerCase(), currency: 'EUR' })) }))
  server.get('/api/connections', async () => ({ connections: [{ id: 'account-a', channel: 'AMAZON', name: 'Media test seller', accountLabel: 'Media test seller', isActive: true, isPrimary: true }] }))
  server.get('/api/products/:id/studio/destination', async (request: any) => amazonMediaDestination({ productId: request.params.id, market: request.query.market, listingId: request.query.listingId, accountId: request.query.accountId ?? 'account-a' }))
  server.get('/api/products/:id/studio/sheet', async () => ({ scope: { kind: 'channel', channel: 'AMAZON', marketplace: 'IT' }, family: fixture.state.products[0], columns: [], rows: [], aliases: [], meta: { schemaMissing: [], schemaAge: [], droppedKeys: [], tookMs: 0 } }))
  server.get('/api/products/:id/studio/readiness', async () => ({ states: [], marketplaces: [] }))
  server.get('/api/fixture/evidence', async () => ({ listings: fixture.state.listings, runs: fixture.state.runs, calls: fixture.patch.mock.calls }))
  server.get('/api/fixture/photo/:id.svg', async (request: any, reply) => {
    const colours = ['#d9e1d5', '#c6d2c4', '#e5e8df', '#91adca', '#d39b91', '#c3c9c5']
    const number = Number(request.params.id)
    const chart = number === 1 || number === 2
    return reply.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600"><rect width="1600" height="1600" fill="#f5f4f0"/>${chart ? `<text x="800" y="370" text-anchor="middle" fill="#24362a" font-family="sans-serif" font-size="80">${number === 1 ? 'GUIDA ALLE MISURE' : 'GRÖSSENTABELLE'}</text><path d="M250 600 H1350 M250 830 H1350 M250 1060 H1350 M800 550 V1250" stroke="#aeb9ae" stroke-width="4"/><text x="500" y="760" text-anchor="middle" fill="#24362a" font-family="sans-serif" font-size="90">500 ml</text><text x="1060" y="760" text-anchor="middle" fill="#24362a" font-family="sans-serif" font-size="90">24 cm</text>` : `<ellipse cx="800" cy="1375" rx="330" ry="42" fill="#dadbd6"/><rect x="530" y="340" width="540" height="990" rx="135" fill="${colours[number % colours.length]}" stroke="#5d6b60" stroke-width="8"/><rect x="605" y="235" width="390" height="175" rx="32" fill="#36433d"/><path d="M650 445 L650 1145" stroke="#fff" stroke-opacity=".45" stroke-width="30" stroke-linecap="round"/><text x="800" y="840" text-anchor="middle" fill="#24362a" font-family="sans-serif" font-size="64">STUDIO</text>`}</svg>`)
  })
  await server.register((await import('@fastify/multipart')).default)
  server.post('/api/products/:id/images', async (request: any) => { const file = await request.file(); await file.toBuffer(); const asset = { ...fixture.state.assets[0], id: `upload-${++fixture.state.seq}`, alt: file.filename }; fixture.state.assets.push(asset); return asset })
  await server.register(amazonMediaWorkspaceRoutes, { prefix: '/api' })
  server.setNotFoundHandler(async request => ({ fixture: true, path: request.url, data: [], items: [], profiles: [], connections: [], alerts: [], notifications: [], count: 0, total: 0 }))
  await server.listen({ host: '127.0.0.1', port: 4118 })
  console.log('Isolated Amazon Media fixture listening on 4118')
  await new Promise(resolve => setTimeout(resolve, 3_600_000))
  await server.close()
}, 3_650_000)
vi.mock('../../db.js', () => ({ default: fixture.db }))
// Images rebuild P2b — these families are not on the media plan (its own guard is tested in media-plan-switch.vitest.test.ts).
vi.mock('../../services/images/media-plan-switch.js', async original => ({ ...await original<object>(), isOnMediaPlan: async () => fixture.state.plan.on,
  mediaPlanProducts: async () => new Set(), mediaPlanRevision: async () => fixture.state.plan.on ? `SHARED:@${fixture.state.plan.revision}` : null }))
vi.mock('../../services/images/media-plan.service.js', () => ({ mediaLayoutFor: async (input: unknown) => { fixture.state.plan.calls.push(input); return fixture.state.plan.on
  ? { layout: fixture.state.plan.layout, marketLayout: fixture.state.plan.market, url: (id: string) => `https://cdn.example/${id}.jpg` } : null } }))
vi.mock('../../services/connection-resolver.service.js', () => ({ resolveChannelConnectionId: async (_channel: string, id: string) => { if (!['account-a', 'account-b'].includes(id)) throw new Error('Invalid account'); return id } }))
vi.mock('../../services/images/amazon-media-client.js', async original => ({ ...await original<object>(), amazonMediaClient: fixture.client }))
vi.mock('../../services/pim/catalog-source-fetch.js', () => ({ fetchCatalogSource: fixture.download }))
// The draft creator's own rules run on PostgreSQL (draft-listing.service tests); here it starts the family's rows.
vi.mock('../../services/pim/draft-listing.service.js', async original => ({ ...await original<object>(), ensureDraftListings: fixture.ensure }))
vi.mock('../../lib/auth/session.js', () => ({ validateSession: vi.fn(), truncateIp: () => 'fixture' }))
vi.mock('../../lib/auth/audit.js', () => ({ writeAuthAudit: vi.fn() }))
vi.mock('../../lib/auth/rbac.js', () => ({ resolvePermissions: async (user: any) => ({ permissions: new Set(user.id === 'editor' ? ['products.view', 'products.images.edit'] : ['products.view']) }), hasPermission: (resolved: any, permission: string) => resolved.permissions.has(permission) }))
import { rbacHook } from '../../lib/auth/rbac-hook.js'
import { amazonMediaWorkspaceRoutes } from './amazon-media-workspace.routes'
import { amazonMediaDestination, readAmazonMedia, saveAmazonMedia, refreshAmazonMedia, copyAmazonMarketGallery } from '../../services/images/amazon-media-workspace.service'
import { approveAmazonMediaRun, createAmazonMediaReview, processAmazonMediaRun, readAmazonMediaRun, processPendingAmazonMediaRuns } from '../../services/images/amazon-media-publish.service'
import { exportAmazonSafetyImages } from '../../services/images/amazon-media-safety-export.service'
import { AMAZON_ALIAS_PHOTOS, AMAZON_ALIAS_PUBLISH } from '@nexus/shared/product-media'

const headers = { authorization: 'editor' }
const base = '/api/products/p/images-workspace/amazon'
const url = `${base}?market=IT&accountId=account-a&listingId=it-p`
let app: FastifyInstance
beforeAll(async () => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  app = Fastify()
  app.addHook('onRequest', async request => { request.__sessionLoaded = true; if (request.headers.authorization) request.authUser = { id: request.headers.authorization, permissionsVersion: 1, roleKeys: [] } as any })
  app.addHook('preHandler', rbacHook)
  await app.register(amazonMediaWorkspaceRoutes, { prefix: '/api' }); await app.ready()
})
afterAll(async () => { await app.close(); vi.unstubAllEnvs() })
beforeEach(() => {
  vi.clearAllMocks()
  // P0.1 — these model production: Amazon publish mode `live`.
  vi.stubEnv('NEXUS_ENABLE_AMAZON_PUBLISH', 'true'); vi.stubEnv('AMAZON_PUBLISH_MODE', 'live')
  fixture.state.seq = 0; fixture.state.runs = []; fixture.state.plan = { on: false, revision: 1, layout: null, market: null, calls: [] }
  fixture.state.products = [
    { id: 'p', sku: 'BOTTLE', name: 'Studio bottle', parentId: null, isParent: true, deletedAt: null, productType: 'BOTTLE', variantAttributes: {} },
    ...['blue', 'red'].map(id => ({ id, sku: `BOTTLE-${id.toUpperCase()}`, name: `Bottle · ${id}`, parentId: 'p', isParent: false, deletedAt: null, productType: 'BOTTLE', variantAttributes: { color: id, capacity: '500 ml' } })),
  ]
  fixture.state.assets = ['photo', 'chart-it', 'chart-de', 'detail'].map((id, index) => ({ id, productId: 'p', url: `https://cdn.example/${id}.jpg`, alt: id, width: 1600, height: 1600, mediaType: 'IMAGE', sortOrder: index }))
  fixture.state.aliases = [{ id: 'summer', productId: 'p', channel: 'AMAZON', marketplace: 'IT', channelConnectionId: 'account-a', status: 'ACTIVE', label: 'Summer collection', position: 0 }]
  fixture.state.listings = ['IT', 'DE'].flatMap(market => fixture.state.products.map(p => ({
    id: `${market.toLowerCase()}-${p.id}`, productId: p.id, channel: 'AMAZON', marketplace: market, channelConnectionId: 'account-a', aliasKey: '', version: 1,
    externalListingId: `ASIN-${p.id}`, platformProductId: null, platformAttributes: { untouched: true, attributes: { variation_theme: [{ name: 'COLOR/CAPACITY' }], color: [{ value: p.id }], capacity: [{ value: '500 ml' }] } }, variationTheme: 'COLOR/CAPACITY', flatFileSnapshot: null,
  })))
  fixture.state.listings.push({ ...structuredClone(fixture.state.listings[0]), id: 'summer-p', aliasKey: 'summer', platformAttributes: { sellerSku: 'SUMMER-P', untouched: true } })
  fixture.state.listings.push({ ...structuredClone(fixture.state.listings[1]), id: 'summer-blue', aliasKey: 'summer', platformAttributes: { sellerSku: 'SUMMER-BLUE', untouched: true } })
  fixture.state.listings.push({ ...structuredClone(fixture.state.listings[0]), id: 'other-account', channelConnectionId: 'account-b' })
  fixture.observe.mockImplementation(async (item: any) => ({ checkedAt: new Date().toISOString(), error: null, asin: item.asin, productType: 'BOTTLE', theme: 'COLOR/CAPACITY', attributes: { color: item.productId, capacity: '500 ml' },
    slots: { MAIN: 'https://cdn.example/old.jpg', PT01: 'https://cdn.example/extra.jpg' }, catalog: [], catalogError: null, supported: ['MAIN', 'PT01', 'PT02', 'SWCH'], issues: [] }))
  fixture.patch.mockImplementation(async (_sku, _type, _patches, preview) => ({ status: preview ? 'VALID' : 'ACCEPTED', submissionId: 'submission-1', issues: [] }))
  fixture.client.mockResolvedValue({ observe: fixture.observe, patch: fixture.patch, marketplaceId: 'IT-ID', sellerId: 'seller-a' })
})
const destination = (market = 'IT', listingId = `${market.toLowerCase()}-p`, accountId = 'account-a') => amazonMediaDestination({ productId: 'p', market, listingId, accountId })
describe('PS images and Seller Central export', () => {
  async function safetyDraft() {
    fixture.state.listings.find(l => l.id === 'it-blue').externalListingId = 'B000000001'
    fixture.state.listings.find(l => l.id === 'it-red').externalListingId = 'B000000002'
    const d = await destination(); const w = await readAmazonMedia(d)
    const saved = await saveAmazonMedia(d, w.revision, { common: { PS01: { assetId: 'product:chart-it', language: 'it' } }, items: { 'it-blue': { PS06: { assetId: 'product:detail', language: 'zxx' } } } })
    fixture.download.mockResolvedValue({ buffer: await sharp({ create: { width: 120, height: 180, channels: 3, background: '#fff' } }).png().toBuffer() })
    return { d, w: saved }
  }
  const exportUrl = `${base}/safety-export?market=IT&accountId=account-a&listingId=it-p`
  it('persists safety slots in the exact market and excludes them from API review', async () => {
    const { d, w } = await safetyDraft()
    expect(w.draft.common.PS01?.language).toBe('it')
    expect((await readAmazonMedia(await destination('DE'))).draft.common).toEqual({})
    const complete = await saveAmazonMedia(d, w.revision, { ...w.draft, common: { ...w.draft.common, MAIN: { assetId: 'product:photo', language: 'zxx' } } })
    const run = await createAmazonMediaReview(d, complete.revision, ['it-blue'], 'editor'); await processAmazonMediaRun(run.id)
    const reviewed = await readAmazonMediaRun(d, run.id)
    expect(reviewed.items[0].issues).toEqual([])
    expect(Object.keys(reviewed.items[0].desired)).toEqual(['MAIN'])
    expect(JSON.stringify(fixture.patch.mock.calls)).not.toContain('PS01')
    expect((await readAmazonMedia(d)).draft.common.PS01).toEqual(w.draft.common.PS01)
  })
  it('copies PS images between markets with renewed language review', async () => {
    const { w } = await safetyDraft(); const target = await destination('DE'); const initial = await readAmazonMedia(target)
    const main = { assetId: 'product:photo', language: 'zxx' }
    const current = await saveAmazonMedia(target, initial.revision, { common: {}, items: { 'de-blue': { MAIN: main } } })
    const copied = await copyAmazonMarketGallery(target, current.revision, { sourceMarket: 'IT', sourceListingId: 'it-p', sourceGalleryId: 'it-blue', sourceRevision: w.revision, targetGalleryId: 'de-blue', section: 'safety' })
    expect(copied.draft.items['de-blue'].PS01?.language).toBe('und')
    expect(copied.draft.items['de-blue'].PS06?.language).toBe('zxx')
    expect(copied.draft.items['de-blue'].MAIN).toEqual(main)
  })
  it('still blocks unknown saved image roles instead of treating them as PS export slots', async () => {
    const { d } = await safetyDraft()
    const row = fixture.state.listings.find(l => l.id === 'it-p')
    row.platformAttributes._amazonMediaWorkspace.draft.common.PS07 = { assetId: 'product:detail', language: 'zxx' }
    const w = await readAmazonMedia(d)
    const run = await createAmazonMediaReview(d, w.revision, ['it-blue'], 'editor'); await processAmazonMediaRun(run.id)
    expect((await readAmazonMediaRun(d, run.id)).items[0].issues.join()).toContain('Unsupported gallery slot: PS07')
    expect(fixture.patch).not.toHaveBeenCalled()
  })
  it('exports exact ASIN/slot filenames without a main or an Amazon write', async () => {
    const { w } = await safetyDraft()
    const response = await app.inject({ method: 'POST', url: exportUrl, headers, payload: { expectedRevision: w.revision, listingIds: ['it-blue', 'it-red'] } })
    expect(response.statusCode, response.body.slice(0, 200)).toBe(200)
    expect(response.headers['content-type']).toContain('application/zip')
    const zip = await JSZip.loadAsync(response.rawPayload)
    expect(Object.keys(zip.files)).toEqual(['B000000001.PS01.jpg', 'B000000001.PS06.jpg', 'B000000002.PS01.jpg'])
    const metadata = await sharp(await zip.file('B000000001.PS01.jpg')!.async('nodebuffer')).metadata()
    expect([metadata.format, metadata.width, metadata.height]).toEqual(['jpeg', 120, 180])
    expect(fixture.download).toHaveBeenCalledTimes(2)
    expect(fixture.client).not.toHaveBeenCalled(); expect(fixture.state.runs).toEqual([])
  })
  it('blocks stale revisions and foreign targets before downloading any source', async () => {
    const { w } = await safetyDraft()
    const send = (revision: string, ids: string[]) => app.inject({ method: 'POST', url: exportUrl, headers, payload: { expectedRevision: revision, listingIds: ids } })
    expect((await send('0'.repeat(64), ['it-blue'])).statusCode).toBe(409)
    expect((await send(w.revision, ['de-blue'])).statusCode).toBe(422)
    expect(fixture.download).not.toHaveBeenCalled()
  })
  it('fails the whole archive when an image is unavailable or not a supported image', async () => {
    const { w } = await safetyDraft()
    const send = () => app.inject({ method: 'POST', url: exportUrl, headers, payload: { expectedRevision: w.revision, listingIds: ['it-blue'] } })
    fixture.download.mockRejectedValue(new Error('Source returned HTTP 404'))
    const failed = await send(); expect(failed.statusCode).toBe(422); expect(failed.json().error).toContain('No archive was generated')
    fixture.download.mockResolvedValue({ buffer: Buffer.from('<html>Login required</html>') })
    expect((await send()).statusCode).toBe(422)
  })
  it('refuses an archive if images change during download', async () => {
    const { w } = await safetyDraft()
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).png().toBuffer()
    fixture.download.mockImplementation(async () => { fixture.state.listings.find(l => l.id === 'it-p').version++; return { buffer: png } })
    const response = await app.inject({ method: 'POST', url: exportUrl, headers, payload: { expectedRevision: w.revision, listingIds: ['it-blue'] } })
    expect(response.statusCode).toBe(409); expect(response.json().error).toContain('changed during export')
  })
})
async function saved() {
  const d = await destination(); const w = await readAmazonMedia(d)
  return { d, w: await saveAmazonMedia(d, w.revision, { common: { MAIN: { assetId: 'product:photo', language: 'zxx' } }, items: {} }) }
}
async function reviewed(ids = ['it-blue', 'it-red']) {
  const { d, w } = await saved(); const run = await createAmazonMediaReview(d, w.revision, ids, 'editor')
  await processAmazonMediaRun(run.id)
  return { d, w, run: await readAmazonMediaRun(d, run.id) }
}
describe('Amazon Media destination and persistence', () => {
  it('offers active aliases even when the market has no primary listing', async () => {
    fixture.state.listings = fixture.state.listings.filter(l => l.id !== 'it-p')
    const response = await app.inject({ url: `${base}/destinations?market=IT&accountId=account-a`, headers })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().listings).toEqual([{ id: 'summer-p', label: 'Summer collection' }])
  })
  it('prevents legacy image feeds from bypassing a market-managed media draft', async () => {
    await saved()
    const { submitAmazonImageFeed } = await import('../../services/images/amazon-image-feed.service')
    await expect(submitAmazonImageFeed({ productId: 'p', marketplace: 'IT', dryRun: true })).rejects.toThrow('account-scoped Amazon Images')
    await expect(submitAmazonImageFeed({ productId: 'blue', marketplace: 'IT', dryRun: true })).rejects.toThrow('account-scoped Amazon Images')
  })
  it('permits viewer reads but blocks anonymous reads and all viewer effects', async () => {
    expect((await app.inject(url)).statusCode).toBe(401)
    const read = await app.inject({ url, headers: { authorization: 'viewer' } }); expect(read.statusCode, read.body).toBe(200)
    for (const suffix of ['', '/refresh', '/review', '/copy-market', '/safety-export', '/runs/anything/publish']) expect((await app.inject({ method: suffix ? 'POST' : 'PUT', url: `${base}${suffix}?market=IT&accountId=account-a&listingId=it-p`, headers: { authorization: 'viewer' }, payload: { expectedRevision: read.json().revision } })).statusCode).toBe(403)
    expect(fixture.client).not.toHaveBeenCalled()
  })
  it('refuses mismatched account, market and listing before source reads', async () => {
    expect((await app.inject({ url: url.replace('account-a', 'account-b'), headers })).statusCode).toBe(409)
    expect((await app.inject({ url: url.replace('market=IT', 'market=DE'), headers })).statusCode).toBe(409)
  })
  it('isolates market common images, aliases, accounts and explicit SKU empty slots', async () => {
    const { d, w } = await saved()
    const next = await saveAmazonMedia(d, w.revision, { ...w.draft, items: { 'it-blue': { PT01: null } } })
    expect(next.draft.items['it-blue'].PT01).toBeNull()
    for (const target of [await destination('DE'), await destination('IT', 'other-account', 'account-b')]) expect((await readAmazonMedia(target)).draft.common).toEqual({})
    // Owner 2026-10-05 — an alias is no longer isolated: it shows the main listing's photos (one photo set per product).
    expect((await readAmazonMedia(await destination('IT', 'summer-p'))).draft.common).toEqual(next.draft.common)
    expect(fixture.state.listings[0].platformAttributes.untouched).toBe(true)
    expect(fixture.state.assets).toHaveLength(4)
  })
  it('rejects stale saves, foreign assets, foreign SKUs and unsupported slots', async () => {
    const { d, w } = await saved()
    await saveAmazonMedia(d, w.revision, w.draft)
    await expect(saveAmazonMedia(d, w.revision, w.draft)).rejects.toThrow('changed')
    const current = await readAmazonMedia(d)
    for (const draft of [{ common: { MAIN: { assetId: 'foreign', language: 'zxx' } }, items: {} }, { common: {}, items: { 'de-blue': {} } }, { common: { PS07: null }, items: {} }]) await expect(saveAmazonMedia(d, current.revision, draft)).rejects.toThrow()
  })
  it('preserves malformed stored drafts and rejects deactivated aliases', async () => {
    fixture.state.listings[0].platformAttributes._amazonMediaWorkspace = { version: 8 }
    await expect(readAmazonMedia(await destination())).rejects.toThrow('preserved')
    fixture.state.aliases[0].status = 'ARCHIVED'
    await expect(destination('IT', 'summer-p')).rejects.toThrow('unavailable')
  })
  it('requires an alias seller SKU instead of borrowing the master SKU', async () => {
    delete fixture.state.listings.find(l => l.id === 'summer-p').platformAttributes.sellerSku
    const w = await readAmazonMedia(await destination('IT', 'summer-p'))
    expect(w.items.find(i => i.id === 'summer-p')?.sku).toBe('')
    expect(w.items.find(i => i.id === 'summer-blue')?.sku).toBe('SUMMER-BLUE')
  })
  it('copies only the chosen market gallery and resets localized language approval', async () => {
    const { d, w } = await saved()
    const source = await saveAmazonMedia(d, w.revision, { ...w.draft, common: { ...w.draft.common, PT01: { assetId: 'product:chart-it', language: 'it' } } })
    const target = await destination('DE'); const before = await readAmazonMedia(target)
    const result = await copyAmazonMarketGallery(target, before.revision, { sourceMarket: 'IT', sourceListingId: 'it-p', sourceGalleryId: 'common', sourceRevision: source.revision, targetGalleryId: 'common' })
    expect(result.draft.common.MAIN?.language).toBe('zxx')
    expect(result.draft.common.PT01?.language).toBe('und')
    expect((await readAmazonMedia(d)).draft.common.PT01?.language).toBe('it')
    expect(result.draft.items).toEqual({})
    expect(new Set(result.assets.map(a => a.url)).size).toBe(result.assets.length)
  })
  it('stores per-SKU failures without treating missing Amazon evidence as an empty gallery', async () => {
    const { d, w } = await saved(); fixture.observe.mockRejectedValueOnce(new Error('Amazon unavailable'))
    const refreshed = await refreshAmazonMedia(d, w.revision)
    expect(refreshed.observations['it-p'].error).toBe('Amazon unavailable')
    expect(refreshed.draft).toEqual(w.draft)
    expect(refreshed.observations['it-blue'].slots.MAIN).toContain('old.jpg')
    expect(refreshed.assets.some(a => a.url.endsWith('old.jpg'))).toBe(true)
  })
  it('does not invalidate an unchanged gallery review just because a check timestamp advances', async () => {
    const { d, w } = await saved()
    const first = await refreshAmazonMedia(d, w.revision)
    const second = await refreshAmazonMedia(d, first.revision)
    expect(second.revision).toBe(first.revision)
  })
})
describe('an alias shows the main listing\'s photos, read-only (Owner 2026-10-05: Amazon keeps one photo set per product)', () => {
  const alias = () => destination('IT', 'summer-p')
  it('reading the alias: the main listing\'s draft, each SKU\'s photos on the alias row of the same product, and the reason', async () => {
    const { d, w } = await saved()
    const main = await saveAmazonMedia(d, w.revision, { ...w.draft, items: { 'it-blue': { PT01: { assetId: 'product:detail', language: 'zxx' } } } })
    const read = await readAmazonMedia(await alias())
    expect(read.destination).toMatchObject({ listingId: 'summer-p', aliasKey: 'summer' })
    expect(read.draft).toEqual({ common: main.draft.common, items: { 'summer-blue': main.draft.items['it-blue'] } })
    expect(read.warnings[0]).toBe(AMAZON_ALIAS_PHOTOS)
    // An older per-alias draft (saved before 2026-10-05) is kept on its row, never shown.
    expect(fixture.state.listings.find(l => l.id === 'summer-p').platformAttributes._amazonMediaWorkspace).toBeUndefined()
  })
  it('an older per-alias draft is not shown: the main listing\'s photos are', async () => {
    const { w } = await saved()
    fixture.state.listings.find(l => l.id === 'summer-p').platformAttributes._amazonMediaWorkspace = { version: 1, draft: { common: { MAIN: { assetId: 'product:detail', language: 'zxx' } }, items: {} }, assets: [] }
    expect((await readAmazonMedia(await alias())).draft.common).toEqual(w.draft.common)
  })
  it('a change on the main listing moves the alias\'s revision (a review bound to it is refused)', async () => {
    const { d, w } = await saved()
    const before = (await readAmazonMedia(await alias())).revision
    await saveAmazonMedia(d, w.revision, { ...w.draft, common: { MAIN: { assetId: 'product:detail', language: 'zxx' } } })
    const after = (await readAmazonMedia(await alias())).revision
    expect(after).not.toBe(before)
    // The Main rows' stored photos it reads count too, not only their versions.
    fixture.state.listings.find(l => l.id === 'it-blue').platformAttributes.attributes.main_product_image_locator = [{ media_location: 'https://cdn.example/new.jpg', marketplace_id: 'IT-ID' }]
    expect((await readAmazonMedia(await alias())).revision).not.toBe(after)
  })
  it('no draft on the main listing: the main listing\'s Amazon photos, not the alias\'s', async () => {
    fixture.state.listings.find(l => l.id === 'it-blue').platformAttributes.attributes.main_product_image_locator = [{ media_location: 'https://cdn.example/main-blue.jpg', marketplace_id: 'IT-ID' }]
    fixture.state.listings.find(l => l.id === 'summer-blue').platformAttributes.attributes = { main_product_image_locator: [{ media_location: 'https://cdn.example/alias-blue.jpg', marketplace_id: 'IT-ID' }] }
    const read = await readAmazonMedia(await alias())
    const shown = read.assets.find(a => a.id === read.draft.items['summer-blue']?.MAIN?.assetId)
    expect(shown?.url).toBe('https://cdn.example/main-blue.jpg')
  })
  it('a save or a market copy onto the alias is refused with the reason (422); nothing is written', async () => {
    await saved()
    const read = await readAmazonMedia(await alias())
    const untouched = structuredClone(fixture.state.listings.find(l => l.id === 'summer-p'))
    await expect(saveAmazonMedia(await alias(), read.revision, { common: { MAIN: { assetId: 'product:detail', language: 'zxx' } }, items: {} }))
      .rejects.toMatchObject({ statusCode: 422, message: AMAZON_ALIAS_PHOTOS })
    const response = await app.inject({ method: 'PUT', url: `${base}?market=IT&accountId=account-a&listingId=summer-p`, headers, payload: { expectedRevision: read.revision, draft: read.draft } })
    expect(response.statusCode).toBe(422)
    expect(response.json().error).toBe(AMAZON_ALIAS_PHOTOS)
    const de = await readAmazonMedia(await destination('DE'))
    await expect(copyAmazonMarketGallery(await alias(), read.revision, { sourceMarket: 'DE', sourceListingId: 'de-p', sourceGalleryId: 'common', sourceRevision: de.revision, targetGalleryId: 'common' }))
      .rejects.toMatchObject({ statusCode: 422, message: AMAZON_ALIAS_PHOTOS })
    expect(fixture.state.listings.find(l => l.id === 'summer-p')).toEqual(untouched)
  })
  it('a review or a publish from the alias is refused: its photos are published from the Main listing', async () => {
    await saved()
    const read = await readAmazonMedia(await alias())
    expect(read.readOnly).toBe(AMAZON_ALIAS_PHOTOS)
    await expect(createAmazonMediaReview(await alias(), read.revision, ['summer-blue'], 'editor')).rejects.toMatchObject({ statusCode: 422, message: AMAZON_ALIAS_PUBLISH })
    await expect(approveAmazonMediaRun(await alias(), 'run-1', read.revision)).rejects.toMatchObject({ statusCode: 422, message: AMAZON_ALIAS_PUBLISH })
    const response = await app.inject({ method: 'POST', url: `${base}/review?market=IT&accountId=account-a&listingId=summer-p`, headers, payload: { expectedRevision: read.revision, listingIds: ['summer-blue'] } })
    expect([response.statusCode, response.json().error]).toEqual([422, AMAZON_ALIAS_PUBLISH])
    expect(fixture.state.runs).toEqual([])
  })
  it('an alias on its own ASIN (another product page) keeps its own draft, and saves and reviews it as before', async () => {
    await saved()
    for (const id of ['summer-p', 'summer-blue']) fixture.state.listings.find(l => l.id === id).externalListingId = `ASIN-OWN-${id}`
    const read = await readAmazonMedia(await alias())
    expect(read.readOnly).toBeUndefined()
    expect(read.draft.common).toEqual({})
    expect(read.warnings).not.toContain(AMAZON_ALIAS_PHOTOS)
    const own = await saveAmazonMedia(await alias(), read.revision, { common: { MAIN: { assetId: 'product:detail', language: 'zxx' } }, items: {} })
    expect(own.draft.common.MAIN?.assetId).toBe('product:detail')
    expect(fixture.state.listings.find(l => l.id === 'summer-p').platformAttributes._amazonMediaWorkspace.draft.common.MAIN.assetId).toBe('product:detail')
    expect((await createAmazonMediaReview(await alias(), own.revision, ['summer-blue'], 'editor')).status).toBe('REVIEW_QUEUED')
  })
  it('the tab follows the Main listing iff the alias ROOT row does (mixed ASINs on its rows)', async () => {
    await saved()
    const asin = (id: string, value: string) => { fixture.state.listings.find(l => l.id === id).externalListingId = value }
    asin('summer-p', 'ASIN-OWN-root')
    expect((await readAmazonMedia(await alias())).readOnly).toBeUndefined()
    asin('summer-p', 'ASIN-p'); asin('summer-blue', 'ASIN-OWN-blue')
    expect((await readAmazonMedia(await alias())).readOnly).toBe(AMAZON_ALIAS_PHOTOS)
  })
  it('NEGATIVE CONTROL: the main listing still saves its own draft', async () => {
    const { w } = await saved()
    expect(w.draft.common.MAIN).toEqual({ assetId: 'product:photo', language: 'zxx' })
    expect(w.warnings).not.toContain(AMAZON_ALIAS_PHOTOS)
  })
})
describe('a market with no Amazon listing yet (product-sheet create path, step 5)', () => {
  const unlisted = `${base}?market=DE&accountId=account-a`
  beforeEach(() => {
    fixture.state.listings = fixture.state.listings.filter(l => l.marketplace !== 'DE')
    fixture.ensure.mockImplementation(async (_tx: unknown, input: any) => ['p', 'blue', 'red'].map(productId => {
      const row = { id: `draft-de-${productId}`, productId, channel: 'AMAZON', marketplace: input.market, channelConnectionId: input.accountId, aliasKey: '', version: 1,
        externalListingId: null, platformProductId: null, platformAttributes: null, variationTheme: null, flatFileSnapshot: null, listingStatus: 'DRAFT', isPublished: false, syncPaused: true }
      fixture.state.listings.push(row)
      return { id: row.id, productId, version: 1, created: true }
    }))
  })
  it('opens the gallery empty instead of refusing, and starts the draft on the first save', async () => {
    const opened = await app.inject({ url: unlisted, headers })
    expect(opened.statusCode, opened.body).toBe(200)
    expect(opened.json()).toMatchObject({ items: [], draft: { common: {}, items: {} }, destination: { marketplace: 'DE', listingId: null, label: 'Primary listing' } })
    expect(fixture.ensure).not.toHaveBeenCalled()
    const draft = { common: { MAIN: { assetId: 'product:photo', language: 'zxx' } }, items: {} }
    const saved = await app.inject({ method: 'PUT', url: unlisted, headers, payload: { expectedRevision: opened.json().revision, draft } })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(fixture.ensure).toHaveBeenCalledWith(expect.anything(), { channel: 'AMAZON', market: 'DE', accountId: 'account-a', productIds: ['p'], family: true })
    expect(saved.json().destination).toMatchObject({ listingId: 'draft-de-p', aliasKey: '' })
    expect(saved.json().items.map((item: any) => item.id).sort()).toEqual(['draft-de-blue', 'draft-de-p', 'draft-de-red'])
    expect(fixture.state.listings.find(l => l.id === 'draft-de-p')).toMatchObject({ version: 2, platformAttributes: { _amazonMediaWorkspace: { draft } } })
    // The Italian listing is untouched.
    expect(fixture.state.listings.find(l => l.id === 'it-p').platformAttributes._amazonMediaWorkspace).toBeUndefined()
  })
  it('checking Amazon, reviewing or reading a run has nothing to act on and starts nothing', async () => {
    const opened = (await app.inject({ url: unlisted, headers })).json()
    const refresh = await app.inject({ method: 'POST', url: `${base}/refresh?market=DE&accountId=account-a`, headers, payload: { expectedRevision: opened.revision } })
    expect(refresh.statusCode).toBe(422)
    expect(refresh.json().error).toBe('There is no Amazon listing on DE to check yet. Save the gallery to start its draft.')
    const review = await app.inject({ method: 'POST', url: `${base}/review?market=DE&accountId=account-a`, headers, payload: { expectedRevision: opened.revision, listingIds: ['de-p'] } })
    expect(review.statusCode).toBe(422)
    expect((await app.inject({ url: `${base}/runs/run-1?market=DE&accountId=account-a`, headers })).statusCode).toBe(404)
    expect(fixture.ensure).not.toHaveBeenCalled()
    expect(fixture.state.listings.some(l => l.marketplace === 'DE')).toBe(false)
  })
})

describe('Amazon Media immutable review and publication', () => {
  it('blocks different desired galleries for offers sharing one ASIN in the same market', async () => {
    fixture.state.listings.find(l => l.id === 'it-red').externalListingId = 'ASIN-blue'
    const { d, w } = await saved()
    const changed = await saveAmazonMedia(d, w.revision, { ...w.draft, items: { 'it-red': { MAIN: { assetId: 'product:detail', language: 'zxx' } } } })
    const run = await createAmazonMediaReview(d, changed.revision, ['it-blue', 'it-red'], null); await processAmazonMediaRun(run.id)
    const result = await readAmazonMediaRun(d, run.id)
    expect(result.items.every(i => i.issues.some(issue => issue.includes('share this ASIN')))).toBe(true)
    await expect(approveAmazonMediaRun(d, result.id, changed.revision)).rejects.toThrow('blocking issue')
  })
  it('previews exact replacements and removals without submitting live changes', async () => {
    const { run } = await reviewed()
    expect(run.status).toBe('REVIEW'); expect(run.items).toHaveLength(2)
    expect(run.items[0].changes.map(c => [c.slot, c.after])).toEqual([['MAIN', 'https://cdn.example/photo.jpg'], ['PT01', null]])
    expect(fixture.patch.mock.calls.every(call => call[3] === true)).toBe(true)
  })
  it('blocks the whole review when one SKU fails preflight', async () => {
    fixture.patch.mockResolvedValue({ status: 'INVALID', issues: [{ severity: 'ERROR', code: 'BAD', message: 'Invalid image' }] })
    const { d, w, run } = await reviewed()
    await expect(approveAmazonMediaRun(d, run.id, w.revision)).rejects.toThrow('blocking issue')
    expect(fixture.patch.mock.calls.every(call => call[3] === true)).toBe(true)
  })
  it('persists per-SKU acceptance without claiming publication or touching other markets', async () => {
    const { d, w, run } = await reviewed()
    await approveAmazonMediaRun(d, run.id, w.revision)
    await expect(saveAmazonMedia(d, (await readAmazonMedia(d)).revision, w.draft)).rejects.toThrow('running')
    await processAmazonMediaRun(run.id)
    const receipt = await readAmazonMediaRun(d, run.id)
    expect(receipt.status).toBe('COMPLETE'); expect(receipt.receipts.map(r => r.status)).toEqual(['ACCEPTED', 'ACCEPTED'])
    expect(fixture.patch.mock.calls.filter(c => !c[3]).map(c => c[0])).toEqual(['BOTTLE-BLUE', 'BOTTLE-RED'])
    expect((await readAmazonMedia(await destination('DE'))).draft.common).toEqual({})
    await processAmazonMediaRun(run.id)
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(2)
  })
  it.each(['dry-run', 'sandbox'])('P0.1 — %s mode refuses approval, so nothing is queued or sent', async mode => {
    const { d, w, run } = await reviewed()
    vi.stubEnv('AMAZON_PUBLISH_MODE', mode)
    await expect(approveAmazonMediaRun(d, run.id, w.revision)).rejects.toThrow(`Amazon publishing is in ${mode} mode. Nothing was sent to Amazon.`)
    expect((await readAmazonMediaRun(d, run.id)).status).toBe('REVIEW')
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(0)
  })
  it('P0.1 — a run approved in live mode sends nothing once the mode leaves live, and records NOT_SENT (never UNKNOWN)', async () => {
    const { d, w, run } = await reviewed()
    await approveAmazonMediaRun(d, run.id, w.revision)
    vi.stubEnv('AMAZON_PUBLISH_MODE', 'dry-run')
    await processAmazonMediaRun(run.id)
    const result = await readAmazonMediaRun(d, run.id)
    expect(result.receipts.map(r => r.status)).toEqual(['NOT_SENT', 'NOT_SENT'])
    expect(result.receipts[0].message).toContain('Nothing was sent to Amazon')
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(0)
  })
  it('refuses double approval and stale local revisions', async () => {
    const { d, w, run } = await reviewed()
    await saveAmazonMedia(d, w.revision, w.draft)
    await expect(approveAmazonMediaRun(d, run.id, w.revision)).rejects.toThrow('changed')
    const fresh = await createAmazonMediaReview(d, (await readAmazonMedia(d)).revision, ['it-blue'], null); await processAmazonMediaRun(fresh.id)
    await approveAmazonMediaRun(d, fresh.id, (await readAmazonMedia(d)).revision)
    await expect(approveAmazonMediaRun(d, fresh.id, fresh.revision)).rejects.toThrow('already')
  })
  it('does not overwrite Amazon images changed since review', async () => {
    const { d, w, run } = await reviewed()
    await approveAmazonMediaRun(d, run.id, w.revision)
    fixture.observe.mockImplementation(async (item: any) => ({ asin: item.asin, productType: 'BOTTLE', slots: { MAIN: 'https://cdn.example/changed-externally.jpg' }, supported: ['MAIN', 'PT01'] }))
    await processAmazonMediaRun(run.id)
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(0)
    expect((await readAmazonMediaRun(d, run.id)).receipts[0].message).toContain('changed since')
  })
  it('one SKU that Amazon refuses, or that changed there, does not hold back the others (2026-12-24)', async () => {
    const { d, w, run } = await reviewed()
    await approveAmazonMediaRun(d, run.id, w.revision)
    fixture.patch.mockImplementation(async (sku: string) => sku === 'BOTTLE-BLUE' ? { status: 'INVALID', issues: [{ severity: 'ERROR', code: '20000', message: 'We could not open the image for slot PT04.' }] } : { status: 'ACCEPTED', submissionId: 's-2' })
    await processAmazonMediaRun(run.id)
    const result = await readAmazonMediaRun(d, run.id)
    expect(result.receipts.map(r => r.status)).toEqual(['REJECTED', 'ACCEPTED'])
    expect(result.receipts[0].message).toContain('We could not open the image for slot PT04.')
    expect(result.status).toBe('COMPLETE')
  })
  it('marks lost write responses unknown and stops the remaining SKUs', async () => {
    const { d, w, run } = await reviewed()
    await approveAmazonMediaRun(d, run.id, w.revision)
    fixture.patch.mockRejectedValue(new Error('Connection lost'))
    await processAmazonMediaRun(run.id)
    const result = await readAmazonMediaRun(d, run.id)
    expect(result.status).toBe('UNKNOWN'); expect(result.receipts.map(r => r.status)).toEqual(['UNKNOWN', 'NOT_SENT'])
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(1)
    await processAmazonMediaRun(run.id)
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(1)
  })
  it('recovers stale SENDING receipts as unknown without replaying PATCH', async () => {
    const { d, w, run } = await reviewed()
    await approveAmazonMediaRun(d, run.id, w.revision)
    const row = fixture.state.runs.find(r => r.id === run.id)
    row.status = 'SUBMITTING'; row.updatedAt = new Date(Date.now() - 20 * 60_000); row.receipts[0].status = 'SENDING'
    await processPendingAmazonMediaRuns()
    expect((await readAmazonMediaRun(d, run.id)).receipts[0].status).toBe('UNKNOWN')
    expect(fixture.patch.mock.calls.filter(c => !c[3])).toHaveLength(0)
  })
  it('refuses receipts belonging to a different account or market', async () => {
    const { run } = await reviewed()
    await expect(readAmazonMediaRun(await destination('DE'), run.id)).rejects.toThrow('does not belong')
    await expect(readAmazonMediaRun(await destination('IT', 'other-account', 'account-b'), run.id)).rejects.toThrow('does not belong')
  })
})

describe('a family on the media plan (images rebuild P2e)', () => {
  const layout = (checks: any[] = []) => ({ channel: 'AMAZON', revisions: [], parent: { productId: 'p', sku: 'Parent', slots: { MAIN: 'photo' }, cut: [] }, safety: [], checks,
    items: [{ productId: 'blue', sku: 'BOTTLE-BLUE', slots: { MAIN: 'photo', PT01: 'detail' }, cut: [] }, { productId: 'red', sku: 'BOTTLE-RED', slots: { MAIN: 'chart-it' }, cut: [] }] })
  beforeEach(() => { fixture.state.plan = { on: true, revision: 1, layout: layout(), market: null, calls: [] } })
  it('reviews each SKU against the plan\'s Amazon slots, not the older market draft', async () => {
    const d = await destination(); const w = await readAmazonMedia(d)
    const run = await createAmazonMediaReview(d, w.revision, ['it-blue', 'it-red'], 'editor')
    await processAmazonMediaRun(run.id)
    const reviewed = await readAmazonMediaRun(d, run.id)
    expect(reviewed.items.map(i => [i.sku, i.desired, i.issues])).toEqual([
      ['BOTTLE-BLUE', { MAIN: 'https://cdn.example/photo.jpg', PT01: 'https://cdn.example/detail.jpg' }, []],
      ['BOTTLE-RED', { MAIN: 'https://cdn.example/chart-it.jpg' }, []]])
  })
  it('sends All Amazon markets only: an Amazon market\'s own photos (its Seller Central ZIP\'s) are never asked for nor sent', async () => {
    // Amazon DE's own photos (a row DE changed on the Media page) would give every SKU another MAIN.
    fixture.state.plan.market = { ...layout(), parent: { productId: 'p', sku: 'Parent', slots: { MAIN: 'chart-de' }, cut: [] },
      items: ['blue', 'red'].map(id => ({ productId: id, sku: `BOTTLE-${id.toUpperCase()}`, slots: { MAIN: 'chart-de' }, cut: [] })) }
    const d = await destination('DE'); const w = await readAmazonMedia(d)
    const run = await createAmazonMediaReview(d, w.revision, ['de-blue', 'de-red'], 'editor')
    await processAmazonMediaRun(run.id)
    expect((await readAmazonMediaRun(d, run.id)).items.map(i => [i.sku, i.desired])).toEqual([
      ['BOTTLE-BLUE', { MAIN: 'https://cdn.example/photo.jpg', PT01: 'https://cdn.example/detail.jpg' }],
      ['BOTTLE-RED', { MAIN: 'https://cdn.example/chart-it.jpg' }]])
    expect(fixture.state.plan.calls.length).toBeGreaterThan(0)
    expect(fixture.state.plan.calls.every((input: any) => input.channel === 'AMAZON' && !('amazonMarket' in input))).toBe(true)
  })
  it('refuses to start a review while the plan has a blocking problem, with the reason', async () => {
    fixture.state.plan.layout = layout([{ severity: 'error', code: 'no-main', message: 'BOTTLE-RED has no MAIN photo.' }])
    const d = await destination(); const w = await readAmazonMedia(d)
    await expect(createAmazonMediaReview(d, w.revision, ['it-blue'], 'editor')).rejects.toMatchObject({ statusCode: 422, message: 'BOTTLE-RED has no MAIN photo.' })
    expect(fixture.client).not.toHaveBeenCalled()
  })
  it('the older "Export PS images" refuses it and names the Media page\'s ZIP (P4d): that store is not its photos', async () => {
    const d = await destination(); const w = await readAmazonMedia(d)
    await expect(exportAmazonSafetyImages(d, w.revision, ['it-blue'])).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Export ZIP for Seller Central/) })
    expect(fixture.download).not.toHaveBeenCalled()
  })
  it('a plan edit after the review invalidates it: approval is refused', async () => {
    const d = await destination(); const w = await readAmazonMedia(d)
    const run = await createAmazonMediaReview(d, w.revision, ['it-blue', 'it-red'], 'editor')
    await processAmazonMediaRun(run.id)
    fixture.state.plan.revision = 2
    await expect(approveAmazonMediaRun(d, run.id, w.revision)).rejects.toThrow()
    expect(fixture.patch.mock.calls.filter(call => !call[3])).toEqual([])
  })
})
