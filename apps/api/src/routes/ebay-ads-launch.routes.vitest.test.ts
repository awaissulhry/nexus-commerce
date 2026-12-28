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
interface Camp { id: string; name: string; budget?: unknown; end?: string; /** What else eBay says of it: its state, its market, its kind. */ more?: Record<string, unknown> }
/** What eBay has, and how it answers now. `after`: it does it, and then the answer breaks. */
const shop = vi.hoisted(() => ({ n: 0, camps: [] as Camp[], ads: [] as Array<{ camp: string; id: string; rate?: string }>, calls: [] as string[], how: {} as Partial<Record<'make' | 'ads' | 'back' | 'list' | 'out' | 'identity' | 'ad', string>> }))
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
    if (path === '/ad_campaign') return (await breaks(how.list)) ?? ok({ campaigns: shop.camps.map((c) => ({ campaignId: c.id, campaignName: c.name, campaignStatus: 'RUNNING', marketplaceId: 'EBAY_IT' , ...c.more })) })
    const [, camp, what] = /^\/ad_campaign\/([^/]+)\/(.+)$/.exec(path) ?? []
    if (what === 'ad') {
      const ads = shop.ads.filter((a) => a.camp === camp).map((a) => ({ adId: `ad-${a.id}`, listingId: a.id, bidPercentage: a.rate, adStatus: 'ACTIVE' })), odd = shop.how.ad
      return ok(odd === 'empty, no list' && !ads.length ? { total: 0 } : odd === 'empty, errors' && !ads.length ? { total: 0, errors: [{ message: 'try later' }] } : odd === 'no list' ? {} : odd === 'errors' ? { errors: [{ message: 'try later' }] } : odd === 'half' ? { total: ads.length, ads: ads.slice(1) } : odd === 'more pages' ? { next: 'https://api.ebay.com/x?offset=1', ads: ads.slice(1) } : odd === 'no numbers' ? { total: ads.length, ads: ads.map((a, i) => (i ? a : { adId: a.adId, adStatus: a.adStatus })) } : { total: ads.length, ads })
    }
    if (what === 'bulk_create_ads_by_listing_id') {
      if (shop.camps.find((c) => c.id === camp)?.more?.campaignStatus === 'ENDED') return no(400, 'The campaign has ended.')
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
  // The owner asks, as the sign-in says it: with business profiles on, a request without a person sees no money.
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(business, done) })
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
  it('"finish the one that is there" is only said when one is there, and still runs', async () => {
    shop.camps.push({ id: '9501', name: 'Nobody' }); expect((await call('POST', LAUNCH, general('Nobody'))).body.error).not.toContain('Started before')
    shop.how.ads = '400'; await call('POST', LAUNCH, general('Half')); shop.how = {}; expect((await call('POST', LAUNCH, general('Half'))).body.error).toContain('finish the one that is there under “Started before”')
    await inside(() => db().ebayCampaign.updateMany({ where: { name: 'Half' }, data: { status: 'ENDED' } })); expect((await call('POST', LAUNCH, general('Half'))).body.error).not.toContain('Started before')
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

describe('after a start that broke off', () => {
  /** A listing comes out of its old campaign, and the server ends before the new one has it. */
  const cutOff = async (name: string, items: object[]) => { shop.how.out = 'hang'; const n = shop.ads.length; void call('POST', LAUNCH, general(name, { items })); await until(() => shop.ads.length < n); shop.how = {}; await later() }
  const parts = async (name: string) => (await call('GET', `/advertising/makers/starts/${(await records(name))[0]!.id}`)).body.parts as Array<{ part: string; state: string; why: string | null }>

  it('the same name again without that listing: it goes back where it was, at its old rate', async () => {
    await call('POST', LAUNCH, general('Old A', { items: [item('801', 'include', 3)] })); await cutOff('Broken', [item('801', 'move'), item('802')])
    const { status, body } = await call('POST', LAUNCH, general('Broken', { items: [item('802')] }))
    expect([status, body.moveResults]).toEqual([200, [{ listingId: '801', ok: false, now: 'old', error: 'It is back in “Old A” at 3%' }]]); expect(shop.ads.map((a) => [a.camp, a.id, a.rate])).toEqual([[shop.camps[1]!.id, '802', '5.0'], [shop.camps[0]!.id, '801', '3.0']]); expect(await records('Broken')).toMatchObject([{ state: 'arrived', finish: false }])
  })
  it('eBay does not take it back: the record says so and offers "Finish it", which asks again; no word about a try that was none', async () => {
    await call('POST', LAUNCH, general('Old B', { items: [item('811', 'include', 3)] })); await cutOff('Broken B', [item('811', 'move')]); shop.how.back = '400'
    const { body } = await call('POST', LAUNCH, general('Broken B', { items: [item('812')] }))
    expect(shop.calls.filter((c) => c === `POST /ad_campaign/${shop.camps[0]!.id}/bulk_create_ads_by_listing_id`).length).toBeGreaterThan(1); expect(body.moveResults).toMatchObject([{ listingId: '811', now: 'none', error: expect.stringContaining('could not go back into “Old B”') }])
    const [open] = await records('Broken B'); expect(open).toMatchObject({ state: 'part', finish: true }); expect(await parts('Broken B')).toContainEqual({ part: 'Listing 811', state: 'refused', why: expect.stringContaining('It has no ad now') })
    shop.how = {}; expect((await call('POST', FINISH, { startId: open!.id })).body.moveResults).toMatchObject([{ listingId: '811', now: 'old' }]); expect(shop.ads.find((a) => a.id === '811')).toMatchObject({ camp: shop.camps[0]!.id, rate: '3.0' }); expect(await records('Broken B')).toMatchObject([{ state: 'arrived', finish: false }])
  })
  for (const odd of ['no list', 'errors', 'half', 'more pages', 'no numbers']) it(`eBay's list of ads is not whole (${odd}): no row goes, nobody says "it has no ad now", and "Finish it" works once it is`, async () => {
    const name = `Odd ${odd}`; await call('POST', LAUNCH, general('Old O', { items: [item('851', 'include', 3), item('852', 'include', 3)] })); const old = shop.camps[0]!.id, rows = () => inside(async () => (await db().ebayAd.findMany({ where: { campaign: { externalCampaignId: old } }, select: { listingId: true }, orderBy: { listingId: 'asc' } })).map((a) => a.listingId))
    // The server ends before eBay is asked to take 851 out: it still stands there, and runs.
    shop.how.make = 'hang'; void call('POST', LAUNCH, general(name, { items: [item('851', 'move')] })); await until(() => shop.camps.length === 2); shop.how = {}; await later(); shop.how = { ad: odd, out: '400' }
    const { body } = await call('POST', FINISH, { startId: (await records(name))[0]!.id }); expect(await rows()).toEqual(['851', '852']); expect(JSON.stringify(body)).not.toContain('no ad now'); expect(JSON.stringify(await parts(name))).not.toContain('no ad now'); expect(shop.ads.filter((a) => a.camp === old).map((a) => a.id)).toEqual(['851', '852'])
    shop.how = {}; const [open] = await records(name); expect(open).toMatchObject({ state: 'part', finish: true }); expect((await call('POST', FINISH, { startId: open!.id })).body.moveResults).toEqual([{ listingId: '851', ok: true }]); expect(shop.ads.map((a) => `${a.camp === old} ${a.id}`)).toEqual(['true 852', 'false 851'])
  })
  it('eBay leaves the list out for a campaign with nothing in it: that is "none", and "Finish it" ends; with an error beside it nobody knows', async () => {
    await call('POST', LAUNCH, general('Old E', { items: [item('871')] })); await cutOff('Broken E', [item('871', 'move')]); const id = (await records('Broken E'))[0]!.id
    // It is out already, so eBay refuses to take it out once more, and its old campaign holds nothing.
    shop.how = { ad: 'empty, errors', out: '400' }; expect((await call('POST', FINISH, { startId: id })).body.moveResults).not.toEqual([{ listingId: '871', ok: true }]); expect(await records('Broken E')).toMatchObject([{ state: 'part', finish: true }])
    shop.how = { ad: 'empty, no list', out: '400' }; expect((await call('POST', FINISH, { startId: id })).body.moveResults).toEqual([{ listingId: '871', ok: true }]); expect(shop.ads.map((a) => [a.camp === shop.camps[1]!.id, a.id])).toEqual([[true, '871']]); expect(await records('Broken E')).toMatchObject([{ state: 'arrived', finish: false }])
  })
  it('while it is cut off the record says which listing is out, and what stands', async () => {
    await call('POST', LAUNCH, general('Old C', { items: [item('821')] })); await cutOff('Broken C', [item('821', 'move')])
    expect(await records('Broken C')).toMatchObject([{ state: 'stopped', finish: true }]); expect(await parts('Broken C')).toEqual([{ part: 'The campaign', state: 'made', why: null }, { part: 'Listing 821', state: 'waiting', why: expect.stringContaining('out of “Old C”') }])
  })
  it('another campaign with this name, made by hand in another market or of another kind, is never taken for ours', async () => {
    for (const more of [{ marketplaceId: 'EBAY_DE' }, { fundingStrategy: { fundingModel: 'COST_PER_CLICK' }, budget: { daily: { amount: { value: '50.00', currency: 'EUR' } } } }]) {
      const name = `Hand ${Object.keys(more)[0]}`; shop.how.make = 'lost'; await call('POST', LAUNCH, general(name)); shop.how = {}; const id = `7${shop.camps.length}00`; shop.camps.push({ id, name, more })
      expect(await call('POST', FINISH, { startId: (await records(name))[0]!.id })).toMatchObject({ status: 409, body: { error: expect.stringContaining('already') } }); expect(shop.ads.filter((a) => a.camp === id)).toEqual([]); expect((await inNexus()).some((c) => c.endsWith(id))).toBe(false)
    }
  })
  it('ours, but a person changed its money at eBay meanwhile: Nexus writes down what eBay says', async () => {
    const click = (name: string) => ({ goal: 'hero', name, marketplace: 'EBAY_IT', dailyBudgetCents: 500, items: [], adGroups: [{ name: 'Default', keywords: [] }] }); shop.how.make = 'lost'; await call('POST', LAUNCH, click('Money')); shop.how = {}
    shop.camps.push({ id: '7300', name: 'Money', more: { campaignStatus: 'PAUSED', campaignTargetingType: 'MANUAL', fundingStrategy: { fundingModel: 'COST_PER_CLICK' }, budget: { daily: { amount: { value: '50.00', currency: 'EUR' } } } } })
    const taken = await call('POST', FINISH, { startId: (await records('Money'))[0]!.id }); expect(taken).toMatchObject({ status: 200, body: { keeps: 'It keeps its €50 a day at eBay, not the €5 you typed' } }); expect((await parts('Money'))[0]).toMatchObject({ part: 'The campaign', state: 'made', why: expect.stringContaining('€50 a day') }); expect(await inside(() => db().ebayCampaign.findFirst({ where: { externalCampaignId: '7300' }, select: { status: true, dailyBudget: true } }))).toMatchObject({ status: 'PAUSED', dailyBudget: expect.objectContaining({}) }); expect(Number((await inside(() => db().ebayCampaign.findFirst({ where: { externalCampaignId: '7300' } })))!.dailyBudget)).toBe(50)
  })
  for (const known of [false, true]) it(`the person ended it at eBay (${known ? 'Nexus knew it' : 'its answer was lost'}): that is said, no button is left, and a listing that came out goes home`, async () => {
    const name = `Ends ${known}`; await call('POST', LAUNCH, general('Old D', { items: [item('831', 'include', 3)] }))
    if (known) await cutOff(name, [item('831', 'move')]); else { shop.how.make = 'lost'; await call('POST', LAUNCH, general(name, { items: [item('832')] })); shop.how = {}; shop.camps.push({ id: '7400', name }) }
    shop.camps.at(-1)!.more = { campaignStatus: 'ENDED' }
    const done = await call('POST', FINISH, { startId: (await records(name))[0]!.id }); expect(done).toMatchObject({ status: 409, body: { error: expect.stringContaining(`You ended “${name}” at eBay`) } })
    expect(await records(name)).toMatchObject([{ state: 'part', finish: false }]); expect(await inside(() => db().ebayCampaign.findFirst({ where: { externalCampaignId: shop.camps.at(-1)!.id }, select: { status: true } }))).toEqual({ status: 'ENDED' }); expect(shop.ads).toEqual([{ camp: shop.camps[0]!.id, id: '831', rate: '3.0' }])
  })
})
