/**
 * "Take it over": the older lowest and highest bid of a market goes into the ads strategy. What the page says before the save is held against
 * the write gate itself: its own answer for each ad group before, and after the change was really made. On the production schema (PGlite),
 * business profiles ON. Names and numbers are made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work), c = () => database.client as any
const { olderLimitLook, dropOlderLimit, putBackOlderLimit } = await import('./older-limit.js'), { effectiveBidBounds } = await import('../ads-write-gate.js')

/** Each campaign stands for one kind of own limit. */
const CAMPAIGNS = [
  { id: 'plain', name: 'Plain' }, { id: 'low', name: 'Own low', minBidCents: 5 }, { id: 'high', name: 'Own high', maxBidCents: 200 }, { id: 'tight', name: 'Own tight', maxBidCents: 40 },
  { id: 'folder', name: 'In a portfolio', portfolioId: 'pf' }, { id: 'boots', name: 'Boots line', product: 'boot-m' }, { id: 'lamps', name: 'Lamps', product: 'lamp' }, { id: 'gone', name: 'Old one', status: 'ARCHIVED', minBidCents: 7 },
]
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await c().product.create({ data: { id: 'boot', sku: 'BOOT', name: 'Test boot', basePrice: 20 } }); await c().product.create({ data: { id: 'boot-m', sku: 'BOOT-M', name: 'Test boot M', parentId: 'boot', basePrice: 20 } }); await c().product.create({ data: { id: 'lamp', sku: 'LAMP', name: 'Test lamp', basePrice: 20 } })
    for (const { product, ...x } of CAMPAIGNS) {
      await c().campaign.create({ data: { type: 'SP', marketplace: 'IT', status: 'ENABLED', startDate: new Date(), dailyBudget: 10, ...x } })
      await c().adGroup.create({ data: { id: `g-${x.id}`, campaignId: x.id, name: 'group', defaultBidCents: 50 } })
      if (product) await c().adProductAd.create({ data: { adGroupId: `g-${x.id}`, productId: product, asin: product, status: 'ENABLED' } })
    }
    await c().campaign.create({ data: { id: 'german', name: 'German', type: 'SP', marketplace: 'DE', status: 'ENABLED', startDate: new Date(), dailyBudget: 10, minBidCents: 5 } }); await c().adGroup.create({ data: { id: 'g-german', campaignId: 'german', name: 'group', defaultBidCents: 50 } })
  })
}, 180_000)
afterAll(async () => { await database?.close() })
/** The older limit of Italy: 0.30 to 0.90. A portfolio and a product line have older limits of their own, and the lamp a number in the strategy. */
beforeEach(async () => inside(async () => {
  await c().adBidPolicy.deleteMany({}); await c().adsStrategy.deleteMany({})
  await c().adBidPolicy.createMany({ data: [{ grain: 'MARKET', scopeId: 'IT', label: 'Italy', minBidCents: 30, maxBidCents: 90 }, { grain: 'PORTFOLIO', scopeId: 'pf', label: 'Test folder', maxBidCents: 150 }, { grain: 'LINE', scopeId: 'boot', label: 'Test boots', minBidCents: 10 }] })
  await c().adsStrategy.create({ data: { market: 'IT', level: 'PRODUCT', scopeId: 'lamp', label: 'Test lamp (IT)', maxBidCents: 250, updatedBy: 'user:u1' } })
}))

const put = (values: { minBidCents: number | null; maxBidCents: number | null }) => c().adsStrategy.create({ data: { market: 'IT', level: 'MARKET', scopeId: '*', label: 'IT market', updatedBy: 'user:u1', ...values } })
const bounds = async () => new Map(await Promise.all(CAMPAIGNS.filter((x) => x.status !== 'ARCHIVED').map(async (x) => { const campaign = await c().campaign.findUniqueOrThrow({ where: { id: x.id } }), b = await effectiveBidBounds({ campaignId: x.id, campaign, adGroupId: `g-${x.id}` }); return [x.id, { min: b.min?.value ?? null, max: b.max?.value ?? null }] as const })))
/** What the gate itself says moved, in the words of the look. */
async function reallyMoved(next: { min: number | null; max: number | null }) {
  const before = await bounds(); await put({ minBidCents: next.min, maxBidCents: next.max }); await c().adBidPolicy.deleteMany({ where: { grain: 'MARKET' } }); const after = await bounds()
  return [...before].flatMap(([id, b]) => (['min', 'max'] as const).flatMap((side) => (b[side] === after.get(id)![side] ? [] : [`${id} ${side} ${b[side]}>${after.get(id)![side]}`]))).sort()
}
const said = (look: Awaited<ReturnType<typeof olderLimitLook>>) => look!.moves.map((m) => `${m.campaignId} ${m.side} ${m.fromCents}>${m.toCents}`).sort()

describe('the older limit of a market, taken over', () => {
  it('🔴 with the same numbers: nothing moves for an ad without a limit of its own, and each other one is named, as the gate has it', () => inside(async () => {
    const look = await olderLimitLook('IT', { min: 30, max: 90 })
    expect(look!.plain).toEqual([{ side: 'min', fromCents: 30, toCents: 30, up: false }, { side: 'max', fromCents: 90, toCents: 90, up: false }])
    expect(look!.moves.map((m) => [m.campaign, m.side, m.fromCents, m.toCents, m.up, m.by, m.name])).toEqual([
      ['Boots line', 'min', 10, 30, true, 'line', 'Test boots'], ['Lamps', 'max', 90, 250, true, 'product', 'Test lamp'], ['Own low', 'min', 5, 30, true, 'campaign', null],
      ['In a portfolio', 'max', 150, 90, false, 'portfolio', 'Test folder'], ['Own high', 'max', 200, 90, false, 'campaign', null],
    ])
    expect([look!.total, look!.up]).toEqual([5, 3]); expect(said(look)).toEqual(await reallyMoved({ min: 30, max: 90 }))
  }))
  it('🔴 with a higher number: the limit that HOLDS now is the older one, so 0.90 to 2.00 is more, for every ad', () => inside(async () => {
    const look = await olderLimitLook('IT', { min: 30, max: 200 }); expect(look!.plain[1]).toEqual({ side: 'max', fromCents: 90, toCents: 200, up: true })
    const moved = await reallyMoved({ min: 30, max: 200 }), plain = ['plain max 90>200', 'low max 90>200', 'boots max 90>200']
    expect([...said(look), ...plain].sort()).toEqual(moved)
  }))
  it('🔴 with an empty number: no limit is left', () => inside(async () => {
    const look = await olderLimitLook('IT', { min: null, max: null })
    expect(look!.plain).toEqual([{ side: 'min', fromCents: 30, toCents: null, up: false }, { side: 'max', fromCents: 90, toCents: null, up: true }])
    expect(look!.moves.find((m) => m.campaignId === 'lamps' && m.side === 'max')).toMatchObject({ toCents: 250, up: true })
  }))
  it('beside a stricter number in the new place it held nothing on that side', () => inside(async () => {
    await put({ minBidCents: 35, maxBidCents: 80 }); const look = await olderLimitLook('IT', { min: 35, max: 80 })
    expect(look!.plain.every((p) => p.fromCents === p.toCents && !p.up)).toBe(true); expect(look!.moves.map((m) => m.campaignId)).toEqual(['lamps'])
  }))
  it('no older limit, or one that is switched off: there is nothing to take over', () => inside(async () => { expect(await olderLimitLook('DE', { min: 1, max: 2 })).toBeNull(); await c().adBidPolicy.updateMany({ data: { enabled: false } }); expect(await olderLimitLook('IT', { min: 1, max: 2 })).toBeNull() }))
})

describe('the older limit goes away', () => {
  const there = () => c().adBidPolicy.count({ where: { grain: 'MARKET', scopeId: 'IT' } }), drop = (o: { understood: boolean; mayRaise: boolean }) => dropOlderLimit('IT', o, 'user:u1')
  it('🔴 only for who may let bids go higher, and only after a look at it; until then it holds', () => inside(async () => {
    await put({ minBidCents: 30, maxBidCents: 200 })
    expect(await drop({ understood: true, mayRaise: false })).toMatchObject({ status: 403 }); expect(await drop({ understood: false, mayRaise: true })).toMatchObject({ status: 409 }); expect(await there()).toBe(1)
    expect(await drop({ understood: true, mayRaise: true })).toEqual({ status: 200, ok: true, went: true }); expect(await there()).toBe(0)
  }))
  it('nothing goes higher: it needs neither the right nor the tick, and a second press finds it gone', () => inside(async () => {
    await c().adBidPolicy.deleteMany({ where: { grain: { not: 'MARKET' } } }); await c().adsStrategy.deleteMany({}); await c().campaign.updateMany({ where: { id: 'low' }, data: { minBidCents: null } })
    await put({ minBidCents: 30, maxBidCents: 90 }); expect(await drop({ understood: false, mayRaise: false })).toEqual({ status: 200, ok: true, went: true }); expect(await drop({ understood: false, mayRaise: false })).toEqual({ status: 200, ok: true, went: false })
    await c().campaign.updateMany({ where: { id: 'low' }, data: { minBidCents: 5 } })
  }))
})

describe('the way back', () => {
  const stands = async () => { const p = await c().adBidPolicy.findFirst({ where: { grain: 'MARKET', scopeId: 'IT' } }); return p && [p.minBidCents, p.maxBidCents, p.enabled, p.label, p.note] }, back = () => putBackOlderLimit('IT', 'user:u1')
  beforeEach(() => inside(async () => { await c().advertisingActionLog.deleteMany({}); await c().adBidPolicy.updateMany({ where: { grain: 'MARKET' }, data: { note: 'careful' } }) }))
  it('🔴 writes the very limit that stood there, from the log of Nexus: nobody can hand it another number', () => inside(async () => {
    await put({ minBidCents: 30, maxBidCents: 90 }); await dropOlderLimit('IT', { understood: true, mayRaise: true }, 'user:u1'); expect(await stands()).toBeNull()
    expect(await back()).toEqual({ status: 200, ok: true }); expect(await stands()).toEqual([30, 90, true, 'Italy', 'careful'])
    // A second press, or one whose answer was lost: it stands there already.
    expect(await back()).toEqual({ status: 200, ok: true }); expect(await c().adBidPolicy.count({ where: { grain: 'MARKET' } })).toBe(1)
  }))
  it('🔴 somebody wrote another one meanwhile: that one stays, also when it is stricter', () => inside(async () => {
    await put({ minBidCents: 30, maxBidCents: 90 }); await dropOlderLimit('IT', { understood: true, mayRaise: true }, 'user:u1'); await c().adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', maxBidCents: 50 } })
    expect(await back()).toMatchObject({ status: 409 }); expect((await stands())![1]).toBe(50)
  }))
  it('🔴 it was never taken away (refused, or the request got lost): it stands there, so there is nothing to put back', () => inside(async () => { expect(await back()).toEqual({ status: 200, ok: true }); expect(await stands()).toEqual([30, 90, true, 'Italy', 'careful']) }))
  it('no record of the last day: it says so and writes nothing; another market is not taken for it', () => inside(async () => {
    await c().adBidPolicy.deleteMany({}); await c().advertisingActionLog.create({ data: { actionType: 'delete_bid_policy', entityType: 'BID_POLICY', entityId: 'x', payloadBefore: { grain: 'MARKET', scopeId: 'DE', label: 'Germany', maxBidCents: 900 }, payloadAfter: {}, amazonResponseStatus: 'SUCCESS' } })
    await c().advertisingActionLog.create({ data: { createdAt: new Date(Date.now() - 3 * 86_400_000), actionType: 'delete_bid_policy', entityType: 'BID_POLICY', entityId: 'y', payloadBefore: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', maxBidCents: 700 }, payloadAfter: {}, amazonResponseStatus: 'SUCCESS' } })
    expect(await back()).toMatchObject({ status: 404 }); expect(await stands()).toBeNull()
  }))
})

describe('over HTTP', () => {
  const P = { none: ['ads.view', 'ads.automation.manage'], money: ['ads.view', 'ads.automation.manage', 'financials.adspend.view'], all: ['ads.view', 'ads.automation.manage', 'financials.adspend.view', 'settings.security.manage'] } as const
  const ask = async (who: keyof typeof P, method: 'GET' | 'POST', path: string, body?: object) => {
    const [{ default: Fastify }, { default: routes }] = await Promise.all([import('fastify'), import('../../../routes/advertising-settings.routes.js')]); vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); const app = Fastify()
    app.addHook('onRequest', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u1' }, __rbacResolved: { isOwner: false, permissions: new Set(P[who]) } }); void inside(async () => done()) })
    try { await app.register(routes, { prefix: '/api' }); const r = await app.inject({ method, url: `/api/advertising/ads-settings/older-limit${path}`, ...(body ? { payload: body } : {}) }); return { status: r.statusCode, body: r.json() as any } } finally { vi.unstubAllEnvs(); await app.close() }
  }
  it('says what moves and whether this person may let it; without the right to money there is no number', async () => {
    const all = await ask('all', 'GET', '?market=IT&min=30&max=200'), less = await ask('money', 'GET', '?market=IT&min=30&max=200'), none = await ask('none', 'GET', '?market=IT&min=30&max=200')
    expect([all.status, all.body.mayRaise, less.body.mayRaise, all.body.look.plain[1]]).toEqual([200, true, false, { side: 'max', fromCents: 90, toCents: 200, up: true }]); expect(JSON.stringify(none.body)).not.toMatch(/Cents|\b(?:30|90|200)\b/); expect(none.body.look.total).toBe(all.body.look.total)
    expect((await ask('all', 'GET', '?market=IT&max=1.5')).status).toBe(400)
  })
  it('🔴 a person who may change the automation, and not the security settings, cannot lift the limit this way', async () => {
    await inside(() => put({ minBidCents: 30, maxBidCents: 200 }))
    expect([(await ask('money', 'POST', '/drop', { market: 'IT', understood: true })).status, (await ask('none', 'POST', '/drop', { market: 'IT', understood: true })).status, (await ask('all', 'POST', '/drop', { market: 'IT' })).status]).toEqual([403, 403, 409])
    expect((await ask('all', 'POST', '/drop', { market: 'IT', understood: true })).body).toEqual({ ok: true, went: true })
    // The way back takes no number: one that is sent along is not looked at.
    expect((await ask('none', 'POST', '/back', { market: 'IT' })).status).toBe(403); expect((await ask('money', 'POST', '/back', { market: 'IT', maxBidCents: 900 })).body).toEqual({ ok: true }); expect((await inside(() => c().adBidPolicy.findFirst({ where: { grain: 'MARKET', scopeId: 'IT' } })))!.maxBidCents).toBe(90)
  })
})
