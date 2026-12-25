/**
 * One new campaign at eBay: half of it, an answer that got lost, a server that ended in the middle, a listing that comes out of
 * another campaign. The real route, its key and its record on PGlite; eBay is a stand-in behind the gateway that keeps what it was
 * asked for, as the real one does: one name once, a listing in one General campaign only. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), p) as unknown }) }
})
interface Camp { id: string; name: string; budget?: unknown; end?: string }
/** What eBay has, and how it answers now. `after`: it does it, and then the answer breaks. */
const shop = vi.hoisted(() => ({ n: 0, camps: [] as Camp[], ads: [] as Array<{ camp: string; id: string; rate?: string }>, calls: [] as string[], how: {} as Partial<Record<'make' | 'ads' | 'back' | 'list' | 'out' | 'identity', 'lost' | '504' | '400' | 'hang' | 'lost-after'>> }))
vi.mock('../services/ebay-auth.service.js', () => ({ EbayAuthService: class { async getValidToken(id: string) { return `token-${id}` } } }))
vi.mock('../services/gateway/ebay.js', async (original) => ({
  ...(await original<object>()),
  ebaySend: async (_c: unknown, url: string, init: { method?: string; body?: string }) => {
    const { pathname } = new URL(url), path = pathname.replace('/sell/marketing/v1', ''), body = init.body ? JSON.parse(init.body) : null, how = shop.how
    shop.calls.push(`${init.method ?? 'GET'} ${path}`)
    const ok = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(b == null ? null : JSON.stringify(b), { status, headers }), no = (status: number, message: string) => ok({ errors: [{ errorId: 1, message }] }, status, { 'retry-after': '0' })
    const breaks = async (mode: string | undefined) => { if (mode === 'lost' || mode === 'lost-after') throw new Error('fetch failed: the connection was reset'); if (mode === 'hang') await new Promise(() => undefined); return mode === '504' ? no(504, 'gateway time-out') : null }
    if (path === '/ad_campaign' && init.method === 'POST') {
      if (how.make === 'lost') return (await breaks('lost'))!
      if (shop.camps.some((c) => c.name === body.campaignName)) return no(409, 'A campaign with this name exists already.')
      const id = `9${String(++shop.n).padStart(3, '0')}`
      shop.camps.push({ id, name: body.campaignName, budget: body.budget })
      return (await breaks(how.make)) ?? ok(null, 201, { location: `https://api.ebay.com/sell/marketing/v1/ad_campaign/${id}` })
    }
    if (path === '/ad_campaign') return (await breaks(how.list)) ?? ok({ campaigns: shop.camps.map((c) => ({ campaignId: c.id, campaignName: c.name, campaignStatus: 'RUNNING', marketplaceId: 'EBAY_IT' })) })
    const [, camp, what] = /^\/ad_campaign\/([^/]+)\/(.+)$/.exec(path) ?? []
    if (what === 'ad') return ok({ ads: shop.ads.filter((a) => a.camp === camp).map((a) => ({ adId: `ad-${a.id}`, listingId: a.id, bidPercentage: a.rate, adStatus: 'ACTIVE' })) })
    if (what === 'bulk_create_ads_by_listing_id') {
      const back = shop.camps.find((c) => c.id === camp)!.name.startsWith('Old'), mode = back ? how.back : how.ads
      if (mode === '400') return no(400, 'internal')
      if (mode === 'lost') return (await breaks('lost'))!
      const responses = body.requests.map((r: { listingId: string; bidPercentage?: string }) => {
        if (shop.ads.some((a) => a.id === r.listingId)) return { listingId: r.listingId, statusCode: 409, errors: [{ errorId: 2, message: 'It has an ad already' }] }
        shop.ads.push({ camp: camp!, id: r.listingId, rate: r.bidPercentage }); return { listingId: r.listingId, statusCode: 201, adId: `ad-${r.listingId}` }
      })
      return (await breaks(mode)) ?? ok({ responses })
    }
    if (what === 'bulk_delete_ads_by_listing_id') {
      if (how.out === '400') return no(400, 'not now')
      const ids = body.requests.map((r: { listingId: string }) => r.listingId); shop.ads = shop.ads.filter((a) => !(a.camp === camp && ids.includes(a.id)))
      return (await breaks(how.out)) ?? ok({ responses: ids.map((listingId: string) => ({ listingId, statusCode: 200 })) })
    }
    if (what === 'update_campaign_identification') return how.identity === '400' ? no(400, 'end date refused') : ok(null, 204)
    if (what === 'ad_group') return ok(null, 201, { location: 'https://api.ebay.com/x/ad_group/77' })
    return ok({ responses: [] })
  },
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, inside = <T>(work: () => Promise<T>) => withWorkspace(business, work), db = () => database.client
let app: FastifyInstance, press = 0
const call = async (method: 'GET' | 'POST', url: string, payload?: object, key = `press-${++press}`) => { const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}), headers: { 'idempotency-key': key } }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null } }
const LAUNCH = '/ebay-ads/builder/launch', FINISH = '/ebay-ads/builder/finish'
const item = (listingId: string, resolution = 'include', ratePct = 5) => ({ listingId, ratePct, resolution }), general = (name: string, more: object = {}) => ({ goal: 'catch_all', name, marketplace: 'EBAY_IT', ratePct: 5, items: [item('111')], ...more })
const records = async (name: string): Promise<Array<{ id: string; state: string; finish: boolean }>> => (await call('GET', '/advertising/makers/starts')).body.items.filter((s: { name: string }) => s.name === name)
const inNexus = () => inside(async () => (await db().ebayCampaign.findMany({ orderBy: { createdAt: 'asc' }, select: { name: true, externalCampaignId: true } })).map((c) => `${c.name} ${c.externalCampaignId}`))
/** As if the server had been away for a while: nothing runs any more, and the record is old. */
const later = () => inside(async () => {
  await db().commandReceipt.deleteMany({})
  for (const r of await db().adBlueprintApplication.findMany({ where: { status: 'STARTING' }, select: { id: true, progress: true } })) await db().adBlueprintApplication.update({ where: { id: r.id }, data: { progress: { ...(r.progress as object), at: new Date(Date.now() - 10 * 60_000).toISOString() } } })
})
const until = async (ready: () => boolean) => { for (let i = 0; i < 500 && !ready(); i++) await new Promise((d) => setTimeout(d, 10)) }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'TEST-EB' } as never })
    await db().marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay IT', region: 'EU', currency: 'EUR', language: 'it', marketplaceId: 'EBAY_IT' } as never })
  })
  const [{ default: makers }, { default: ebay }, { registerCommandIdempotency }] = await Promise.all([import('./advertising-makers.routes.js'), import('./ebay-ads.routes.js'), import('../lib/command-idempotency.js')])
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: object }).authUser = { id: 'u-1' }; withWorkspace(business, done) })
  registerCommandIdempotency(app)
  for (const routes of [makers, ebay]) await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 30_000)
beforeEach(async () => {
  vi.stubEnv('NEXUS_MARKETING_WRITES_EBAY', '1'); vi.stubEnv('NEXUS_EBAY_ADS_QUOTA_MODE', 'off'); Object.assign(shop, { camps: [], ads: [], calls: [], how: {} })
  await inside(async () => { await db().adBlueprintApplication.deleteMany({}); await db().ebayAd.deleteMany({}); await db().ebayCampaign.deleteMany({}); await db().ebayListingEconomics.deleteMany({}) })
})

describe('half of it stands', () => {
  it('the listings are refused as a whole: the campaign is said, and what is missing; the moved one is back at its old rate', async () => {
    await call('POST', LAUNCH, general('Old home', { items: [item('222', 'include', 3)] }))
    shop.how.ads = '400'
    const { status, body } = await call('POST', LAUNCH, general('New home', { items: [item('222', 'move'), item('223')] }))
    expect([status, body.ok]).toEqual([200, true])
    expect(body.promoteResults).toMatchObject([{ key: '222', ok: false }, { key: '223', ok: false }])
    expect(body.moveResults).toEqual([{ listingId: '222', ok: false, now: 'old', error: 'It is back in “Old home” at 3%' }])
    expect(shop.ads).toEqual([{ camp: shop.camps[0]!.id, id: '222', rate: '3.0' }])
    expect(await records('New home')).toMatchObject([{ state: 'part', finish: true }])
  })
  it('"Finish it" puts in what was missing, into the same campaign', async () => {
    shop.how.ads = '400'
    const { body } = await call('POST', LAUNCH, general('Later', { items: [item('1'), item('2')], endDate: '2030-01-01' }))
    shop.how = {}
    const done = await call('POST', FINISH, { startId: body.startId })
    expect(done).toMatchObject({ status: 200, body: { externalCampaignId: body.externalCampaignId, promoteResults: [{ key: '1', ok: true }, { key: '2', ok: true }] } })
    expect([shop.camps.length, shop.ads.map((a) => a.id)]).toEqual([1, ['1', '2']])
    expect(await records('Later')).toMatchObject([{ state: 'arrived', finish: false }])
    expect(await call('POST', FINISH, { startId: body.startId })).toMatchObject({ status: 409, body: { error: 'Nothing is missing here.' } })
  })
  it('the last day is refused: the campaign stands and says it', async () => {
    shop.how.identity = '400'
    const { body } = await call('POST', LAUNCH, general('No end', { endDate: '2030-01-01' }))
    expect(body).toMatchObject({ ok: true, endDateError: expect.stringContaining('end date refused'), promoteResults: [{ ok: true }] })
    expect(await records('No end')).toMatchObject([{ state: 'part', finish: true }])
  })
})

describe('nobody knows whether eBay made it', () => {
  for (const how of ['lost-after', '504'] as const) it(`eBay made it, and its answer is ${how}: Nexus looks, finds it and goes on`, async () => {
    shop.how.make = how
    const { status, body } = await call('POST', LAUNCH, general(`Answer ${how}`))
    expect([status, body.ok, shop.camps.length]).toEqual([200, true, 1])
    expect(shop.ads).toEqual([{ camp: shop.camps[0]!.id, id: '111', rate: '5.0' }])
    expect(await inNexus()).toEqual([`Answer ${how} ${shop.camps[0]!.id}`])
    expect(await records(`Answer ${how}`)).toMatchObject([{ state: 'arrived' }])
  })
  it('no answer and nothing there: not said as "nothing was built", and the next press looks before it asks', async () => {
    shop.how.make = 'lost'
    const first = await call('POST', LAUNCH, general('Perhaps'))
    expect(first).toMatchObject({ status: 502, body: { sure: false, startId: expect.any(String), error: expect.stringContaining('gave no answer') } })
    expect(await records('Perhaps')).toMatchObject([{ state: 'stopped', finish: true }])
    // It came after all, some minutes later.
    shop.camps.push({ id: '9900', name: 'Perhaps' }); shop.how = {}; shop.calls = []
    const next = await call('POST', LAUNCH, general('Perhaps'))
    expect(next).toMatchObject({ status: 200, body: { externalCampaignId: '9900', promoteResults: [{ ok: true }] } })
    expect(shop.calls).not.toContain('POST /ad_campaign')
    expect(await records('Perhaps')).toMatchObject([{ state: 'arrived' }])
  })
  it('the server ends while eBay answers: a minute later "Finish it" goes on with that campaign', async () => {
    shop.how.make = 'hang'; void call('POST', LAUNCH, general('Cut off')); await until(() => shop.camps.length > 0); shop.how = {}
    expect(await call('POST', LAUNCH, general('Cut off'))).toMatchObject({ status: 409, body: { error: expect.stringContaining('being made right now') } })
    await later()
    const [open] = await records('Cut off')
    expect(open).toMatchObject({ state: 'stopped', finish: true })
    expect(await call('POST', FINISH, { startId: open!.id })).toMatchObject({ status: 200, body: { externalCampaignId: shop.camps[0]!.id, promoteResults: [{ ok: true }] } })
    expect([shop.camps.length, await inNexus()]).toEqual([1, [`Cut off ${shop.camps[0]!.id}`]])
  })
  it('the server ends after a listing was taken out: it is not lost, the new campaign gets it', async () => {
    await call('POST', LAUNCH, general('Old one', { items: [item('701')] }))
    shop.how.out = 'hang'; void call('POST', LAUNCH, general('New one', { items: [item('701', 'move')] })); await until(() => !shop.ads.length && shop.camps.length === 2); shop.how = {}
    await later()
    const { body } = await call('POST', FINISH, { startId: (await records('New one'))[0]!.id })
    expect(body.moveResults).toEqual([{ listingId: '701', ok: true }])
    expect(shop.ads).toMatchObject([{ camp: shop.camps[1]!.id, id: '701' }])
  })
  it('eBay cannot be read before the start: nothing is sent and nothing is kept', async () => {
    shop.how.list = '504'
    expect(await call('POST', LAUNCH, general('Not now'))).toMatchObject({ status: 502, body: { sure: true, error: expect.stringContaining('nothing was sent') } })
    expect([shop.camps, await records('Not now')]).toEqual([[], []])
  })
})

describe('one name, one campaign', () => {
  it('the name is taken at eBay: refused before anything is made, and nothing is kept', async () => {
    shop.camps.push({ id: '9500', name: 'Taken' })
    expect(await call('POST', LAUNCH, general('Taken'))).toMatchObject({ status: 409, body: { sure: true, error: expect.stringContaining('already') } })
    expect([shop.camps.length, shop.ads, await records('Taken')]).toEqual([1, [], []])
  })
  it('two windows at once: one campaign, its listing once', async () => {
    const both = await Promise.all([call('POST', LAUNCH, general('Twice')), call('POST', LAUNCH, general('Twice'))])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect([shop.camps.length, shop.ads.length]).toEqual([1, 1])
  })
})

describe('a listing that comes out of another campaign', () => {
  const earns = (itemId: string, breakEvenAdRatePct: string) => inside(() => db().ebayListingEconomics.create({ data: { marketplace: 'IT', itemId, breakEvenAdRatePct, dataStatus: 'OK' } as never }))
  it('over what its sale earns, and no reason: it is never taken out', async () => {
    await earns('601', '4.00')
    await call('POST', LAUNCH, general('Old two', { items: [item('601', 'include', 3)] })); shop.calls = []
    const { body } = await call('POST', LAUNCH, general('New two', { items: [item('601', 'move', 9), item('602')] }))
    expect(body.promoteResults).toMatchObject([{ key: '601', ok: false, blocked: expect.stringContaining('exceeds break-even') }, { key: '602', ok: true }])
    expect(shop.ads).toEqual([{ camp: shop.camps[0]!.id, id: '601', rate: '3.0' }, { camp: shop.camps[1]!.id, id: '602', rate: '5.0' }])
    expect(shop.calls.some((c) => c.includes('bulk_delete'))).toBe(false)
  })
  it('none of them may go in: no empty campaign is made', async () => {
    await earns('601', '4.00')
    expect(await call('POST', LAUNCH, general('Empty', { items: [item('601', 'include', 9)] }))).toMatchObject({ status: 409, body: { sure: true, error: expect.stringContaining('nothing was made') } })
    expect([shop.camps, await records('Empty')]).toEqual([[], []])
  })
  it('the new one does not take it, and the old one does not either: it is said that it has no ad now', async () => {
    await call('POST', LAUNCH, general('Old three', { items: [item('801')] }))
    shop.how.ads = '400'; shop.how.back = '400'
    const { body } = await call('POST', LAUNCH, general('New three', { items: [item('801', 'move')] }))
    expect(body.moveResults).toMatchObject([{ listingId: '801', ok: false, now: 'none', error: expect.stringContaining('It has no ad now') }])
    shop.how = {}
    expect((await call('POST', FINISH, { startId: body.startId })).body.moveResults).toEqual([{ listingId: '801', ok: true }])
    expect(shop.ads).toMatchObject([{ camp: shop.camps[1]!.id, id: '801' }])
  })
  it('its campaign picks its listings by a rule: it cannot come out, and stays', async () => {
    const old = await call('POST', LAUNCH, general('Old rule', { items: [item('901')] }))
    await inside(() => db().ebayCampaign.update({ where: { id: old.body.campaignId }, data: { isRulesBased: true } }))
    const { body } = await call('POST', LAUNCH, general('New rule', { items: [item('901', 'move'), item('902')] }))
    expect(body.promoteResults).toMatchObject([{ key: '901', ok: false, error: expect.stringContaining('picks its listings by itself') }, { key: '902', ok: true }])
    expect(shop.ads.find((a) => a.id === '901')!.camp).toBe(shop.camps[0]!.id)
  })
})
