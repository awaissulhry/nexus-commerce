/**
 * SAFE-1 (Bulk Operations, 2026-12-08) — `POST /api/products/bulk-set-field` never writes fulfilment, and a cost or a
 * margin floor needs the cost permission.
 *
 * 🔴 WHAT THIS GUARDS. The route accepted `fulfillmentMethod` (FBA / FBM / null) for up to 200 products with no check,
 * skipping the Matrix's confirmed Set fulfilment… action: clearing it could flip the FBA verdict and send a merchant
 * quantity that turns an FBA offer into FBM. And it wrote `costPrice` / `minMargin` with no permission check at all.
 *
 * Each arm sends the request and reads what was STORED. Real PostgreSQL in-process (PGlite), the real route through
 * Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { outboundSyncQueue: queue, redis: { connection: null }, searchIndexQueue: queue, readCacheQueue: queue, bulkJobQueue: queue, channelSyncQueue: queue, addJobSafely: vi.fn(async () => null) }
})
vi.mock('../services/listing-events.service.js', () => ({ publishListingEvent: vi.fn(), subscribeListingEvents: vi.fn() }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { BULK_FULFILMENT_REFUSAL } from '../lib/amazon-fulfillment.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
/** An editor with every product edit permission but the cost one. */
const EDITOR = ['products.view', 'products.edit', 'products.bulk.run']
const COST = 'pricing.costs.edit'
let app: FastifyInstance

beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const perms = String(request.headers['x-test-perms'] ?? '').split(',').filter(Boolean)
    Object.assign(request, {
      authUser: { id: 'person-bulk-set', email: 'bulk-set@example.test', roleKeys: [], permissionsVersion: 1 },
      __rbacResolved: { isOwner: false, permissions: new Set(perms) },
    })
    withWorkspace(BUSINESS, done)
  })
  await app.register((await import('./products-catalog.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

const seed = (id: string) => scoped(() => prisma.product.create({
  data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, costPrice: 4, minMargin: 0.2, fulfillmentMethod: 'FBA', fulfillmentChannel: 'FBA', brand: 'Old' } as never,
}))
const stored = (id: string) => scoped(() => prisma.product.findUniqueOrThrow({
  where: { id }, select: { fulfillmentMethod: true, fulfillmentChannel: true, costPrice: true, minMargin: true, brand: true, version: true },
}))
const send = (perms: string[], payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/api/products/bulk-set-field', headers: { 'x-test-perms': perms.join(',') }, payload })

describe('fulfilment', () => {
  it('🔴 fulfillmentMethod is refused with 400 and the Matrix sentence; nothing is stored', async () => {
    await seed('bsf-fba-1')
    const before = await stored('bsf-fba-1')
    for (const value of [null, 'FBM']) {
      const res = await send([...EDITOR, COST], { productIds: ['bsf-fba-1'], field: 'fulfillmentMethod', value })
      expect(res.statusCode, res.body).toBe(400)
      expect(res.json()).toEqual({ code: 'FULFILMENT_NOT_BULK', error: BULK_FULFILMENT_REFUSAL })
    }
    expect(await stored('bsf-fba-1')).toEqual(before)
  }, 60_000)

  it('🔴 fulfillmentChannel is refused the same way', async () => {
    await seed('bsf-fba-2')
    const before = await stored('bsf-fba-2')
    const res = await send([...EDITOR, COST], { productIds: ['bsf-fba-2'], field: 'fulfillmentChannel', value: 'FBM' })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json()).toMatchObject({ code: 'FULFILMENT_NOT_BULK' })
    expect(await stored('bsf-fba-2')).toEqual(before)
  }, 60_000)
})

describe('cost permission', () => {
  it('🔴 costPrice and minMargin without pricing.costs.edit: 403, nothing stored', async () => {
    await seed('bsf-cost-1')
    const before = await stored('bsf-cost-1')
    for (const [field, value] of [['costPrice', 9], ['minMargin', 0.5]] as const) {
      const res = await send(EDITOR, { productIds: ['bsf-cost-1'], field, value })
      expect(res.statusCode, res.body).toBe(403)
      expect(res.json()).toMatchObject({ code: 'COST_PERMISSION' })
    }
    expect(await stored('bsf-cost-1')).toEqual(before)
  }, 60_000)

  it('control: with it, costPrice and minMargin are written', async () => {
    await seed('bsf-cost-2')
    expect((await send([...EDITOR, COST], { productIds: ['bsf-cost-2'], field: 'costPrice', value: 9 })).statusCode).toBe(200)
    expect((await send([...EDITOR, COST], { productIds: ['bsf-cost-2'], field: 'minMargin', value: 0.5 })).statusCode).toBe(200)
    const after = await stored('bsf-cost-2')
    expect(Number(after.costPrice)).toBe(9)
    expect(Number(after.minMargin)).toBe(0.5)
  }, 60_000)

  it('control: a plain field needs no cost permission', async () => {
    await seed('bsf-brand')
    const res = await send(EDITOR, { productIds: ['bsf-brand'], field: 'brand', value: 'New' })
    expect(res.statusCode, res.body).toBe(200)
    expect((await stored('bsf-brand')).brand).toBe('New')
  }, 60_000)
})

describe('product type (SAFE-2, C9 never-write list)', () => {
  it('🔴 productType is refused with 400 and its own sentence; nothing is stored', async () => {
    await scoped(() => prisma.product.create({ data: { id: 'bsf-type', sku: 'BSF-TYPE', name: 'bsf-type', basePrice: 10, productType: 'OUTERWEAR' } as never }))
    const res = await send([...EDITOR, COST], { productIds: ['bsf-type'], field: 'productType', value: 'HELMET' })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json()).toEqual({ code: 'PRODUCT_TYPE_NOT_BULK', error: 'A bulk change never sets the product type. Change it in the product\'s studio.' })
    const after = await scoped(() => prisma.product.findUniqueOrThrow({ where: { id: 'bsf-type' }, select: { productType: true, version: true } }))
    expect(after).toEqual({ productType: 'OUTERWEAR', version: 1 })
  }, 60_000)
})
