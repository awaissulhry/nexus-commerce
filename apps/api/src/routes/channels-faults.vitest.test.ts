/**
 * Channels — cancelling a waiting change, and who dealt with an error group or an alert.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - `POST /api/outbound-queue/bulk-cancel` with nothing named cancelled every waiting change of the business, and both cancel
 *     addresses wrote CANCELLED over a row that a worker was sending or that had already gone out: the list then said
 *     "cancelled" about a price that buyers saw.
 *   - Resolve, mute, acknowledge took the person's name from the request (or none): nobody could see who did it, and anybody
 *     could write another person's name.
 *   - The drift panel compared a listing's stock with the counted stock and forgot the reserve, so a listing with a reserve was
 *     "different" for ever.
 *
 * Real PostgreSQL in-process (PGlite); the routes through Fastify; the queue (Redis) is a fake. Every id is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', async () => (await import('../test-support/fake-queue-module.js')).fakeQueueModule())

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let app: FastifyInstance
let listing = ''

const row = (syncStatus: string, data: Record<string, unknown> = {}) => scoped(async () => (await prisma.outboundSyncQueue.create({
  data: { targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', payload: { price: 21 }, syncStatus, channelListingId: listing, ...data } as never })).id)
const statusOf = (id: string) => scoped(async () => (await prisma.outboundSyncQueue.findUniqueOrThrow({ where: { id } })).syncStatus)
const post = async (url: string, payload: Record<string, unknown> = {}) => {
  const res = await app.inject({ method: 'POST', url, payload })
  return { status: res.statusCode, body: res.json() }
}

beforeAll(async () => {
  await scoped(async () => {
    const product = await prisma.product.create({ data: { sku: 'CF-1', name: 'Test jacket', basePrice: 20 } })
    listing = (await prisma.channelListing.create({ data: { productId: product.id, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT' } as never })).id
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    ;(request as unknown as { authUser: { id: string } }).authUser = { id: 'person-1' }
    withWorkspace(A, done)
  })
  await app.register((await import('./outbound-queue.routes.js')).default)
  await app.register((await import('./sync-logs.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./dashboard.routes.js')).default, { prefix: '/api' })
}, 600_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

describe('cancel', () => {
  it('a request that names nothing cancels nothing', async () => {
    const id = await row('PENDING')
    expect((await post('/api/outbound-queue/bulk-cancel')).status).toBe(400)
    expect(await statusOf(id)).toBe('PENDING')
  })

  it('takes only what still waits: a change on its way or arrived keeps its true state', async () => {
    const [waits, going, sent] = [await row('PENDING'), await row('IN_PROGRESS'), await row('SUCCESS')]
    const { status, body } = await post('/api/outbound-queue/bulk-cancel', { ids: [waits, going, sent] })
    expect(status).toBe(200)
    expect(body).toMatchObject({ count: 1, leftOut: { sending: 1, not_waiting: 1 } })
    expect([await statusOf(waits), await statusOf(going), await statusOf(sent)]).toEqual(['CANCELLED', 'IN_PROGRESS', 'SUCCESS'])
  })

  it('🔴 13-21 — the way back: the change waits again; one that got a newer one stays cancelled, and one that a newer price replaced too', async () => {
    const waits = await row('PENDING')
    await post('/api/outbound-queue/bulk-cancel', { ids: [waits] })
    expect((await post('/api/outbound-queue/bulk-uncancel', { ids: [waits] })).body).toMatchObject({ ok: true, count: 1, stays: 0 })
    expect(await statusOf(waits)).toBe('PENDING')
    // Cancelled, then a newer price is saved: the older one stays away.
    await post('/api/outbound-queue/bulk-cancel', { ids: [waits] })
    const newer = await row('PENDING', { payload: { price: 25 } })
    expect((await post('/api/outbound-queue/bulk-uncancel', { ids: [waits] })).body).toMatchObject({ count: 0, stays: 1 })
    expect(await statusOf(waits)).toBe('CANCELLED')
    await scoped(() => prisma.outboundSyncQueue.delete({ where: { id: newer } }))
    expect((await post('/api/outbound-queue/bulk-uncancel', { ids: [waits] })).body).toMatchObject({ count: 1 })
    // A second press, or an id that was never cancelled, brings nothing back.
    expect((await post('/api/outbound-queue/bulk-uncancel', { ids: [waits] })).body).toMatchObject({ count: 0, stays: 1 })
    expect((await post('/api/outbound-queue/bulk-uncancel', {})).status).toBe(400)
  })

  it('one row: a change that already went out answers in words', async () => {
    const sent = await row('SUCCESS')
    const { status, body } = await post(`/api/outbound-queue/${sent}/cancel`)
    expect(status).toBe(409)
    expect(body.error).toMatch(/already/i)
    expect(await statusOf(sent)).toBe('SUCCESS')
  })
})

describe('who did it comes from the sign-in, never from the request', () => {
  it('error groups', async () => {
    const group = await scoped(() => prisma.syncLogErrorGroup.create({ data: { fingerprint: 'f1', channel: 'EBAY', operation: 'reviseItem' } }))
    for (const status of ['RESOLVED', 'MUTED']) {
      const { body } = await post(`/api/sync-logs/error-groups/${group.id}/resolve`, { status, resolvedBy: 'somebody else' })
      expect(body).toMatchObject({ resolutionStatus: status, resolvedBy: 'person-1' })
    }
  })
  it('alerts', async () => {
    const event = await scoped(async () => {
      const rule = await prisma.alertRule.create({ data: { name: 'r', metric: 'errorRate', operator: 'gt', threshold: 1, notificationChannels: ['log'] } })
      return prisma.alertEvent.create({ data: { ruleId: rule.id, value: 2 } })
    })
    expect((await post(`/api/sync-logs/alerts/events/${event.id}/acknowledge`, { acknowledgedBy: 'somebody else' })).body.acknowledgedBy).toBe('person-1')
    expect((await post(`/api/sync-logs/alerts/events/${event.id}/resolve`)).body.resolvedBy).toBe('person-1')
  })
})

describe('the drift of stock', () => {
  it('a listing that keeps a reserve back is not different', async () => {
    await scoped(() => prisma.channelListing.update({ where: { id: listing }, data: { followMasterQuantity: true, masterQuantity: 10, stockBuffer: 2, quantity: 8 } }))
    const read = async () => (await app.inject({ method: 'GET', url: '/api/dashboard/stock-drift' })).json().quantityDrift
    expect(await read()).toMatchObject({ totalCount: 0, rows: [] })
    await scoped(() => prisma.channelListing.update({ where: { id: listing }, data: { quantity: 9 } }))
    expect(await read()).toMatchObject({ totalCount: 1, rows: [{ id: listing, quantityDelta: 1 }] })
  })
})
