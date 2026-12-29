/**
 * GET /fulfillment/purchase-orders/:id/factory.pdf — its building moved to `buildFactoryPoPdf` (easy send PR 2), which the
 * supplier's e-mail uses too. The address, the file name, the type and what is drawn stay as they were: the drawing input
 * below was read from the old route code. The real route plugin; the database is fake rows, the drawing is recorded.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const m = vi.hoisted(() => ({ render: vi.fn(async (_input: unknown) => Buffer.from('%PDF-fake')), rows: {} as Record<string, Record<string, unknown>> }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, table: string) => m.rows[table] ?? {} }) }))
vi.mock('../services/factory-po-pdf.service.js', () => ({ renderFactoryPoPdf: m.render }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})

const product = (id: string, over: Record<string, unknown> = {}) => ({ id, sku: id, name: `Name ${id}`, productType: 'OUTERWEAR', brand: 'Test', parentId: null, isParent: false, images: [], ...over })
const item = (sku: string, productId: string | null, quantityOrdered: number, over: Record<string, unknown> = {}) => ({ id: `l-${sku}`, sku, productId, quantityOrdered, unitCostCents: 1000, factoryName: null, factorySize: null, ...over })
const PO = {
  id: 'po-1', poNumber: 'PO-2664', status: 'SUBMITTED', totalCents: 10000, currencyCode: 'EUR', notes: 'Pack flat', expectedDeliveryDate: null, createdAt: new Date('2026-12-22T00:00:00Z'),
  supplier: { id: 's1', name: 'Tessuti Test', contactName: 'Marta', email: 'marta@supplier.test', phone: null, country: 'it' },
  items: [
    item('VAR-M', null, 3), item('VAR-L', null, 2),
    item('CHILD-M', 'child', 4, { factoryName: 'Giacca', factorySize: '50' }),
    item('LOST', null, 1),
  ],
}

let app: FastifyInstance
let seesMoney = true
beforeAll(async () => {
  app = Fastify()
  // As the access hook leaves a request: the owner sees what we pay; a person without that right gets the paper without money.
  app.addHook('preHandler', async (request) => { Object.assign(request, { authUser: { id: 'u-test' }, __rbacResolved: { isOwner: seesMoney, permissions: new Set() } }) })
  const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
  await app.register(fulfillmentRoutes, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close() })

beforeEach(() => {
  m.render.mockClear()
  seesMoney = true
  m.rows.purchaseOrder = { findUnique: async ({ where }: { where: { id: string } }) => (where.id === 'po-1' ? PO : null) }
  m.rows.productVariation = { findMany: async () => ['M', 'L'].map((s) => ({ sku: `VAR-${s}`, productId: 'master', variationAttributes: { Size: s }, product: product('master', { images: [{ url: 'https://img.test/a.jpg' }] }) })) }
  // The first read gives the order's own products, the second their missing parents.
  m.rows.product = { findMany: async ({ where }: { where: { id: { in: string[] } } }) => [product('child', { parentId: 'parent' }), product('parent')].filter((p) => where.id.in.includes(p.id)) }
  m.rows.brandSettings = { findFirst: async () => ({ companyName: 'Test Racing', addressLines: ['Via Prova 1'], piva: 'IT00000000000' }) }
})

const get = (query = '') => app.inject({ method: 'GET', url: `/api/fulfillment/purchase-orders/po-1/factory.pdf${query}` })

describe('factory.pdf', () => {
  it('answers the PDF inline, under the order\'s name', async () => {
    const res = await get()
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['content-disposition']).toBe('inline; filename="factory-po-PO-2664.pdf"')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toBe('%PDF-fake')
  })

  it('draws the same order: a variant family, a child under its parent, a SKU nobody knows, the VAT', async () => {
    await get()
    expect(m.render).toHaveBeenCalledWith(expect.objectContaining({
      poNumber: 'PO-2664', locale: 'it', totalUnits: 10, notes: 'Pack flat', currencyCode: 'EUR',
      totalNetCents: 10000, ivaRateBp: 2200, ivaCents: 2200, totalGrossCents: 12200, reverseCharge: false, supplierCountry: 'IT',
      supplier: { id: 's1', name: 'Tessuti Test', contactName: 'Marta', email: 'marta@supplier.test', phone: null },
      groups: [
        { productId: 'master', productName: 'Name master', productType: 'OUTERWEAR', brand: 'Test', imageUrl: 'https://img.test/a.jpg', factoryName: null, lines: [
          { sku: 'VAR-M', quantity: 3, variationAttributes: { Size: 'M' }, factorySize: null }, { sku: 'VAR-L', quantity: 2, variationAttributes: { Size: 'L' }, factorySize: null },
        ] },
        { productId: 'parent', productName: 'Name parent', productType: 'OUTERWEAR', brand: 'Test', imageUrl: null, factoryName: 'Giacca', lines: [{ sku: 'CHILD-M', quantity: 4, variationAttributes: null, factorySize: '50' }] },
        { productId: '__orphan_LOST', productName: 'Unknown product (SKU: LOST)', productType: null, brand: null, imageUrl: null, factoryName: null, lines: [{ sku: 'LOST', quantity: 1, variationAttributes: null, factorySize: null }] },
      ],
    }))
  })

  it('a person who may not see what we pay gets the paper without a total', async () => {
    seesMoney = false
    await get()
    const [input] = m.render.mock.calls[0] as [Record<string, unknown>]
    expect([input.poNumber, input.totalUnits, input.totalNetCents, input.totalGrossCents]).toEqual(['PO-2664', 10, undefined, undefined])
  })

  it('a language asked for wins; an order that does not exist is a 404', async () => {
    await get('?locale=zh')
    expect(m.render).toHaveBeenCalledWith(expect.objectContaining({ locale: 'zh' }))
    const res = await app.inject({ method: 'GET', url: '/api/fulfillment/purchase-orders/nope/factory.pdf' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'PO not found' })
  })
})
