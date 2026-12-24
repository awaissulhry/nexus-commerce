/**
 * What Home says is true (2026-12-24): the alerts of the person who looks, the listings that are live, and the same "to ship"
 * as the Ship queue. Until then the alerts were those of "default-user" (nobody), live listings were counted by a state no
 * listing has, and an order Amazon ships, or one that waits, was "to ship". The real route on PGlite. Invented rows only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const HOUR = 3_600_000
let app: FastifyInstance
let looks = 'u-anna'
const home = async () => (await app.inject({ method: 'GET', url: '/api/dashboard/overview?window=today' })).json()

beforeAll(async () => {
  database = await formulaDatabase()
  const { dashboardRoutes, default: plugin } = await import('./dashboard.routes.js') as unknown as Record<string, never>
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: unknown }).authUser = { id: looks }; withWorkspace(business, done) })
  await app.register((plugin ?? dashboardRoutes) as never, { prefix: '/api' })
  await app.ready()
  await withWorkspace(business, async () => {
    const db = database.client as any
    const order = (id: string, over: Record<string, unknown> = {}) => db.order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: id, marketplace: 'IT', status: 'PROCESSING', totalPrice: '10', currencyCode: 'EUR', customerName: 'Prova', customerEmail: 'x@example.test', shippingAddress: {}, purchaseDate: new Date(Date.now() - 30 * HOUR), shipByDate: new Date(Date.now() + 20 * HOUR), ...over } })
    await order('h-ours')
    await order('h-late', { shipByDate: new Date(Date.now() - 2 * HOUR) })
    await order('h-amazon', { channel: 'AMAZON', fulfillmentMethod: 'FBA', shipByDate: new Date(Date.now() - 2 * HOUR) })
    await order('h-waits', { shipSnoozeKind: 'HOLD', shipSnoozeReason: 'x', shipSnoozedUntil: new Date(Date.now() + 10 * HOUR) })
    await order('h-blocked', { shipSnoozeKind: 'BLOCKED', shipSnoozeReason: 'x', shipByDate: new Date(Date.now() - 2 * HOUR) })
    for (const [userId, title] of [['u-anna', 'For Anna'], ['u-bruno', 'For Bruno']]) await db.notification.create({ data: { userId, type: 'test', severity: 'info', title } })
    const product = await db.product.create({ data: { sku: 'TEST-HOME', name: 'Prova', basePrice: '1' } })
    await db.channelListing.create({ data: { productId: product.id, channel: 'SHOPIFY', region: 'GLOBAL', marketplace: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', listingStatus: 'ACTIVE' } })
  })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })

it('🔴 the alerts are those of the person who looks', async () => {
  expect((await home()).alerts.notifications?.map((n: { title: string }) => n.title) ?? (await home()).notifications.map((n: { title: string }) => n.title)).toEqual(['For Anna'])
  looks = 'u-bruno'
  expect(JSON.stringify(await home())).toContain('For Bruno')
  looks = 'u-anna'
})
it('🔴 "to ship" is what the Ship queue holds: not what Amazon ships, not a parcel that waits, not a blocked buyer; "late" is late now', async () => {
  const { totals } = await home()
  expect([totals.pendingShipments.current, totals.lateShipments.current]).toEqual([2, 1])
})
it('🔴 a live listing counts', async () => {
  expect(JSON.stringify(await home())).toMatch(/"live[A-Za-z]*":1/)
})
