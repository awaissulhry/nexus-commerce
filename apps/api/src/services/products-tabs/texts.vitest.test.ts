/**
 * Products › AI texts and Not finished.
 *
 * 🔴 WHAT THIS GUARDS. A text shown only because another language fills in counts as empty; the model writes once for each place
 * and never into the product; a claim that is not in the facts stops "Take over" until a person decides; taking over writes
 * Nexus only (no row for a channel) and Undo puts the listing's texts back as they were; a size with its own words keeps them.
 * PGlite behind the real routes, a made-up model behind the real door of every AI call. Every name is invented.
 */
import Fastify from 'fastify'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any, answer: {} as unknown, prompts: [] as string[], fail: false }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
vi.mock('../ai/model-resolver.service.js', () => ({
  resolveModelForFeature: async () => 'gemini-2.5-flash',
  getProviderForFeature: async () => ({ name: 'gemini', generate: async ({ prompt }: { prompt: string }) => { fixture.prompts.push(prompt); if (fixture.fail) throw new Error('503'); return { text: JSON.stringify(fixture.answer), usage: { inputTokens: 900, outputTokens: 500, costUSD: 0.002 } } } }),
}))
vi.mock('../../lib/auth/request-permission.js', async (original) => ({ ...(await original<object>()), assertRequestPermission: async () => undefined }))
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import productsTabsRoutes from '../../routes/products-tabs.routes.js'
import type { TextsPage } from './texts-read.js'
import { titleOfSize, type DraftView } from './texts-runs.js'

// A database inside the test process: a busy machine needs longer than the usual 10 seconds, never fewer tests.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
// As the workspace hook does for every request: the routes, and what the test itself reads and writes, run in one business.
aroundEach((run) => withWorkspace(business, run))
const app = Fastify()
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const res = await app.inject({ method, url: `/api/products-tabs${url}`, ...(payload ? { payload } : {}) }); return { status: res.statusCode, body: res.json() } }
const make = (id: string, data: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id, name: id, basePrice: 100, brand: 'Testa', productType: 'PANTS', ...data } as never })
const list = (productId: string, channel: string, marketplace: string, data: Record<string, unknown> = {}) => prisma.channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: channel === 'AMAZON' ? 'amazon' : 'ebay', listingStatus: 'ACTIVE', externalListingId: `x-${productId}`, ...data } as never })
const german = (text: string) => ({ title: { text: `Fern Motorradhose Herren ${text}`, english: 'Fern motorcycle trousers men' }, bullets: { text: ['STOFF: fester Denim 14 oz', `WETTER: ${text}`], english: ['FABRIC: strong denim', 'WEATHER'] }, text: { text: 'Eine Hose.', english: 'Trousers.' }, words: { text: 'motorradhose biker', english: 'motorcycle trousers' }, old: { title: 'old in English' }, used: ['material', 'nothing-like-this'] })
let press = 0
const run = async (cells: Array<[string, string]>, more: object = {}) => { const started = await call('POST', '/texts/runs', { requestKey: `press-${++press}`, cells: cells.map(([productId, place]) => ({ productId, place })), kinds: ['title', 'bullets', 'text', 'words'], mode: 'EMPTY', ...more }); return (await call('GET', `/texts/runs/${started.body.id}`)).body as { id: string; drafts: DraftView[] } }
const written = async (id: string) => (await call('POST', `/texts/drafts/${id}/write`)).body as DraftView
const ALL = { title: 'new', bullets: 'new', text: 'new', words: 'new' }
const words = async (productId: string, marketplace: string) => { const l = await prisma.channelListing.findFirstOrThrow({ where: { productId, marketplace }, include: { translations: true } }); return l.translations[0] ?? null }

// The gate has let the Owner in: a price asks for a right, and with several businesses on, a request without a person has none.
app.addHook('onRequest', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set<string>() } }); done() })
beforeAll(async () => { await app.register(productsTabsRoutes, { prefix: '/api' }); await app.ready() }, 60_000)
beforeEach(async () => {
  vi.setSystemTime(new Date(Date.now() + 60_000)) // past every 15-second memory
  fixture.prompts = []; fixture.fail = false; fixture.answer = german('robust')
  for (const table of ['aiTextRun', 'productPlaceNo', 'productReadCache', 'outboundSyncQueue', 'readinessIndex', 'channelListing', 'productTranslation'] as const) await (prisma as any)[table].deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany(); await prisma.marketplace.deleteMany(); await prisma.channelConnection.deleteMany()
  await prisma.channelConnection.createMany({ data: [{ id: 'amazon', channelType: 'AMAZON', isActive: true, isPrimary: true }, { id: 'ebay', channelType: 'EBAY', isActive: true, isPrimary: true }] })
  const market = (channel: string, code: string, language: string, more = {}) => ({ channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language, languages: [language], isActive: true, isParticipating: true, ...more })
  await prisma.marketplace.createMany({ data: [market('AMAZON', 'IT', 'it'), market('AMAZON', 'DE', 'de'), market('EBAY', 'DE', 'de'), market('AMAZON', 'FR', 'fr', { isParticipating: false })] })
  await make('fern', { name: 'Pantaloni Fern', isParent: true, variationAxes: ['Colore', 'Taglia'], description: 'Jeans da moto', bulletPoints: ['Uno'], keywords: ['jeans'], categoryAttributes: { material: ['Denim 14 oz'], model_number: 'X1' } })
  for (const z of ['48', '50']) { await make(`fern-${z}`, { name: `Pantaloni Fern Blu ${z}`, parentId: 'fern', categoryAttributes: { variations: { Colore: 'Blu', Taglia: z } } }); await list(`fern-${z}`, 'AMAZON', 'DE', z === '50' ? { title: 'Eigener Titel 50', followMasterTitle: false } : {}) }
  await list('fern', 'AMAZON', 'DE')
})
afterAll(async () => { vi.useRealTimers(); await app.close(); await fixture.database.close() })

describe('where texts are empty', () => {
  it('🔴 a text of another language does not count; a place where it is not sold has no number', async () => {
    const page = (await call('GET', '/texts')).body as TextsPage
    expect(page.places.map((p) => [p.key, p.kinds.length])).toEqual([['AMAZON:IT:it', 4], ['AMAZON:DE:de', 4], ['EBAY:DE:de', 2]])
    expect(page.rows).toMatchObject([{ id: 'fern', colours: 'Blu', isNew: false, held: null, empty: [null, 4, null] }])
    expect(page.ai).toMatchObject({ problem: null, atOnce: 3 })
    // "Not listed yet" sends it here for eBay: then the place counts.
    expect(((await call('GET', '/texts?products=fern&place=EBAY:DE')).body as TextsPage).rows[0].empty).toEqual([null, 4, 2])
    await prisma.productPlaceNo.create({ data: { productId: 'fern', channel: 'AMAZON', marketplace: 'DE' } })
    expect(((await call('GET', '/texts')).body as TextsPage).rows).toEqual([])
  })
})

describe('write, read, take over', () => {
  it('🔴 one press is one run, one draft is written once; the model gets the facts, and only real facts come back', async () => {
    const body = { requestKey: 'same', cells: [{ productId: 'fern', place: 'AMAZON:DE:de' }], kinds: ['title', 'bullets', 'text', 'words'], mode: 'EMPTY' }
    const [a, b] = [await call('POST', '/texts/runs', body), await call('POST', '/texts/runs', body)]
    expect(a.body.id).toBe(b.body.id)
    const [draft] = (await call('GET', `/texts/runs/${a.body.id}`)).body.drafts as DraftView[]
    const views = await Promise.all([written(draft.id), written(draft.id)])
    expect(fixture.prompts).toHaveLength(1)
    expect(fixture.prompts[0]).toContain('Denim 14 oz'); expect(fixture.prompts[0]).not.toContain('X1')
    const view = views.find((v) => v.state === 'READY')!
    expect(view).toMatchObject({ claims: [], facts: [{ key: 'material', value: 'Denim 14 oz' }], texts: { title: { text: 'Fern Motorradhose Herren robust', english: 'Fern motorcycle trousers men' } } })
    expect((await prisma.aiTextDraft.findFirstOrThrow()).costUsd?.toNumber()).toBe(0.002)
    expect(await prisma.channelListingTranslation.count()).toBe(0)
  })
  it('🔴 takes over in Nexus only: every size gets its colour and size after the title, a size with its own title keeps it; Undo puts all back', async () => {
    const [draft] = (await run([['fern', 'AMAZON:DE:de']])).drafts
    await written(draft.id)
    expect((await call('POST', `/texts/drafts/${draft.id}/take`, { take: ALL, texts: { text: 'Eine gute Hose.' } })).body).toEqual({ taken: 4, kept: 0, pages: 2, ownStay: 1 })
    expect(await words('fern', 'DE')).toMatchObject({ name: 'Fern Motorradhose Herren robust', description: 'Eine gute Hose.', bulletPoints: ['STOFF: fester Denim 14 oz', 'WETTER: robust'], keywords: ['motorradhose', 'biker'] })
    expect((await words('fern-48', 'DE'))?.name).toBe('Fern Motorradhose Herren robust, Blu, 48')
    expect(await words('fern-50', 'DE')).toMatchObject({ name: null, description: 'Eine gute Hose.' })
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
    vi.setSystemTime(new Date(Date.now() + 60_000))
    expect(((await call('GET', '/texts')).body as TextsPage).rows).toEqual([])
    expect((await call('POST', `/texts/drafts/${draft.id}/undo`)).body).toEqual({ stays: 0 })
    expect([await words('fern', 'DE'), await words('fern-48', 'DE')]).toEqual([null, null])
    expect((await call('POST', `/texts/drafts/${draft.id}/undo`)).status).toBe(409)
  })
  it('🔴 a claim without a fact stops it; taken out, or true and added to the product, it goes on', async () => {
    fixture.answer = german('wasserdicht bei leichtem Regen')
    const [draft] = (await run([['fern', 'AMAZON:DE:de']])).drafts
    expect((await written(draft.id)).claims.map((c) => [c.kind, c.word, c.english])).toEqual([['title', 'wasserdicht', 'waterproof'], ['bullets', 'wasserdicht', 'waterproof']])
    const no = await call('POST', `/texts/drafts/${draft.id}/take`, { take: ALL, texts: {} })
    expect([no.status, no.body.error]).toEqual([409, 'First look at the word “wasserdicht”.'])
    expect(await prisma.channelListingTranslation.count()).toBe(0)
    expect((await call('POST', `/texts/drafts/${draft.id}/check`, { texts: { title: 'Fern Hose' } })).body.claims).toEqual([])
    const added = await call('POST', `/texts/drafts/${draft.id}/fact`, { claim: 'waterproof', word: 'wasserdicht' })
    expect(added.body).toEqual({ fact: 'Impermeabile', undo: { productId: 'fern', features: null } })
    expect((await call('POST', `/texts/drafts/${draft.id}/take`, { take: ALL, texts: {} })).body.taken).toBe(4)
  })
  it('a place where it is not listed yet gets a draft of the listing for its text; Undo takes that away too', async () => {
    const [draft] = (await run([['fern', 'EBAY:DE:de']])).drafts
    expect(draft.kinds).toEqual(['title', 'text'])
    await written(draft.id)
    expect((await call('POST', `/texts/drafts/${draft.id}/take`, { take: ALL, texts: {} })).body).toMatchObject({ taken: 2, pages: 1 })
    expect(await prisma.channelListing.findFirstOrThrow({ where: { productId: 'fern', channel: 'EBAY' } })).toMatchObject({ listingStatus: 'DRAFT', isPublished: false })
    await call('POST', `/texts/drafts/${draft.id}/undo`)
    expect(await prisma.channelListing.count({ where: { channel: 'EBAY' } })).toBe(0)
  })
  it('a model that does not answer leaves the draft to try again, with its reason; "Leave all as it is" writes nothing', async () => {
    const [draft] = (await run([['fern', 'AMAZON:DE:de']])).drafts
    fixture.fail = true
    expect(await written(draft.id)).toMatchObject({ state: 'FAILED', problem: 'The AI did not answer. Try again in a minute.' })
    fixture.fail = false
    expect((await written(draft.id)).state).toBe('READY')
    await call('POST', `/texts/drafts/${draft.id}/leave`)
    expect((await call('GET', '/texts')).body.open).toBeNull()
    expect(await prisma.channelListingTranslation.count()).toBe(0)
  })
  it('a size stands after the title only when it fits and is not there already', () => {
    expect([titleOfSize('Hose', { colour: 'Blu', size: '48' }, 200), titleOfSize('Hose Blu', { colour: 'Blu', size: '48' }, 200), titleOfSize('Hose', { colour: 'Blu', size: '48' }, 8)]).toEqual(['Hose, Blu, 48', 'Hose Blu, 48', 'Hose'])
  })
})

describe('Not finished', () => {
  it('🔴 counts a family once, names what is missing, saves one fact for all of it, and Undo empties it again', async () => {
    await make('new', { name: 'Pantaloni Nuovi', status: 'DRAFT', isParent: true, brand: null, productType: null, basePrice: 0, description: null })
    for (const z of ['S', 'M']) await make(`new-${z}`, { name: `Pantaloni Nuovi Nero ${z}`, status: 'DRAFT', parentId: 'new', brand: null, productType: null, basePrice: 0, gtin: z === 'S' ? '4006381333931' : null })
    const row = async () => (await call('GET', '/unfinished')).body.rows[0]
    expect(await row()).toMatchObject({ id: 'new', sizes: 2, miss: ['brand', 'type', 'photo', 'text', 'price', 'code'], percent: 14, noCode: [{ id: 'new-M', label: 'M' }], live: [], suggest: { type: 'PANTS' } })
    const wrong = await call('POST', '/facts', { id: 'new', fact: 'code', codes: { 'new-M': '4006381333932' } })
    expect([wrong.status, wrong.body.rows]).toEqual([409, { 'new-M': 'The last number does not fit. Look at the code again.' }])
    expect((await call('POST', '/facts', { id: 'new', fact: 'code', codes: { 'new-M': '4006381333931' } })).body.rows).toEqual({ 'new-M': 'new-S has this code already.' })
    const brand = await call('POST', '/facts', { id: 'new', fact: 'brand', value: 'Testa' }), price = await call('POST', '/facts', { id: 'new', fact: 'price', priceCents: 4990 })
    expect([brand.body.saved, price.body.saved]).toEqual([3, 3])
    expect((await row()).miss).toEqual(['type', 'photo', 'text', 'code'])
    expect((await call('POST', '/facts/undo', { undo: price.body.undo })).status).toBe(200)
    expect((await row()).miss).toContain('price')
    expect((await prisma.product.findUniqueOrThrow({ where: { id: 'new-M' } })).brand).toBe('Testa')
    // On sale already although it says "Draft": the row says so, and a price that went out cannot be taken back here.
    await list('new-S', 'EBAY', 'DE', { isPublished: true })
    expect((await row()).live).toEqual([{ channel: 'EBAY', market: 'DE' }])
    expect((await call('POST', '/facts', { id: 'new', fact: 'price', priceCents: 4990 })).body).toEqual({ saved: 3, undo: null })
  })
})
