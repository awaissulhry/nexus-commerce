/** The read of the page Calendar through the real route on PGlite: each source on one line of days, a clash, and none of another business. Every name is made up. */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { AdsCalendar } from '@nexus/shared/ads-calendar'
import { FEATURES } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-calendar-other' }
let here: keyof typeof businesses = 'own', app: FastifyInstance
const context = () => ({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }), db = () => database.client as any // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = 86_400_000, day = (n: number) => new Date(new Date(Date.now() + n * DAY).toISOString().slice(0, 10)), iso = (n: number) => day(n).toISOString().slice(0, 10)
const get = async (from = iso(-5), to = iso(200)) => { const r = await app.inject({ method: 'GET', url: `/api/advertising/calendar?from=${from}&to=${to}` }); return { status: r.statusCode, body: JSON.parse(r.body) as AdsCalendar } }

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [businesses.other])
  await withWorkspace(context(), async () => {
    const c = db(); await c.product.create({ data: { id: 'lamp', sku: 'LAMP', name: 'Lamp', basePrice: '40.00', status: 'ACTIVE', costPrice: '10.00' } })
    const campaign = await c.campaign.create({ data: { id: 'camp', name: 'Lamp words', type: 'SP', marketplace: 'IT', dailyBudget: '10.00', startDate: day(-30), status: 'ENABLED' } }), group = await c.adGroup.create({ data: { campaignId: campaign.id, name: 'g', defaultBidCents: 40, status: 'ENABLED' } }); await c.adProductAd.create({ data: { adGroupId: group.id, productId: 'lamp', status: 'ENABLED' } })
    await c.retailEvent.create({ data: { name: 'Spring sale', startDate: day(20), endDate: day(23), marketplace: 'IT' } }); await c.retailEvent.create({ data: { name: 'Off', startDate: day(30), endDate: day(31), isActive: false } })
    const plan = (name: string, value: number, o: object = {}) => c.budgetSchedule.create({ data: { name, type: 'campaign-budget', campaigns: [{ id: 'camp' }], windows: [{ day: 1, start: '08:00', end: '20:00', adj: value > 0 ? 'incPct' : 'decPct', value: Math.abs(value) }], neverExpire: false, startDate: day(18), endDate: day(25), enabled: true, ...o } })
    await plan('More money', 50); await plan('Less money', -50); await plan('For ever', 50, { neverExpire: true, startDate: null, endDate: null }); await c.productProfitDaily.create({ data: { productId: 'lamp', marketplace: 'IT', date: day(-364), unitsSold: 7 } }); await c.productProfitDaily.create({ data: { productId: 'lamp', marketplace: 'IT', date: day(-1), unitsSold: 1 } })
  })
  app = Fastify(); app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(context(), () => done()) })
  await app.register((await import('./advertising-calendar.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

it('events, plans with a date, and the money that goes up while there is nothing to sell', async () => {
  const { body: c } = await get(); expect(c.unread).toEqual([]); const of = (name: string) => c.dates.find((d) => d.name === name)
  expect(of('Spring sale')).toMatchObject({ kind: 'sale', from: iso(20), to: iso(23), markets: ['IT'], lift: 1, off: false }); expect(of('Off')).toMatchObject({ off: true }); expect(of('More money')).toMatchObject({ kind: 'plan', up: true, n: 1, products: [{ id: 'lamp', name: 'Lamp' }] }); expect(of('Less money')).toMatchObject({ up: false }); expect(of('For ever')).toBeUndefined()
  expect(c.ready.find((r) => c.dates.find((d) => d.id === r.id)?.name === 'Spring sale')!.checks.find((x) => x.id === 'budget')).toMatchObject({ ok: true, n: 2 }); expect(c.demand.reduce((n, d) => n + (d.units ?? 0), 0)).toBe(7)
})
it('no more than 400 days, a read for who may see the ads, and nothing of another business', async () => {
  expect((await get(iso(0), iso(500))).status).toBe(400); expect(permissionForRoute('GET', '/api/advertising/calendar')).toBe(FEATURES.adsView); here = 'other'; const { body: c } = await get(); expect(c.dates.every((d) => d.id.startsWith('known:'))).toBe(true); expect(c.demand.every((d) => d.units === null)).toBe(true); here = 'own'
})
