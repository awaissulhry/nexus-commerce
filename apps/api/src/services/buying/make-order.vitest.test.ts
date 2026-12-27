/**
 * Buying — one way to make an order. Every door fills in the same things, and a double press makes one order.
 * Real SQL (PGlite) and the real routes. Every supplier, product and number is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { romeDayKey } from '../fulfillment/ship-by-urgency.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
let make: typeof import('./make-order.js')
const db = () => database.client
const ids = { supplier: '', jacket: '', gloves: '', list: '', project: '' }
const post = async (url: string, payload: unknown, key?: string): Promise<{ status: number; body: Json }> => {
  const r = await app.inject({ method: 'POST', url: `/api/fulfillment${url}`, payload: payload as never, headers: key ? { 'idempotency-key': key } : {} })
  return { status: r.statusCode, body: r.json() }
}
const read = (id: string) => inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { lineOrder: 'asc' } }, comments: true, warehouse: true } }))
const inDays = (n: number) => romeDayKey(new Date(Date.now() + n * 86_400_000))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { code: 'TST', name: 'Test warehouse', isDefault: true } as never })
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.25, asOf: new Date('2026-12-01'), source: 'manual' } as never })
    ids.supplier = (await db().supplier.create({ data: { name: 'Test factory', defaultCurrency: 'USD', leadTimeDays: 30 } })).id
    ids.jacket = (await db().product.create({ data: { sku: 'TEST-JACKET-M', name: 'Test jacket', basePrice: 100, costPrice: 40 } as never })).id
    ids.gloves = (await db().product.create({ data: { sku: 'TEST-GLOVES', name: 'Test gloves', basePrice: 20, costPrice: 9 } as never })).id
    await db().supplierProduct.create({ data: { supplierId: ids.supplier, productId: ids.jacket, costCents: 3000, currencyCode: 'USD', supplierSku: 'F-77', factoryName: 'Style 77', factorySize: 'M/50', leadTimeDaysOverride: 45 } as never })
    ids.list = (await db().poTemplate.create({ data: { name: 'Every month', supplierId: ids.supplier, currencyCode: 'USD', items: { create: [{ sku: 'TEST-JACKET-M', productId: ids.jacket, quantityOrdered: 5, unitCostCents: 2500 }] } } })).id
    ids.project = (await db().developmentProject.create({ data: { code: 'NEW-1', name: 'New thing' } as never })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-test' }; withWorkspace(BUSINESS, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
  make = await import('./make-order.js')
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

/** What every door must have filled in for a jacket of this supplier. */
async function expectWhole(id: string, source: string, day = inDays(45)) {
  const po = await read(id)
  expect(po).toMatchObject({ status: 'DRAFT', source, supplierId: ids.supplier, currencyCode: 'USD' })
  expect(po.poNumber).toMatch(/^PO-\d{6}-[A-Z0-9]{4}$/)
  expect(po.warehouse?.name).toBe('Test warehouse')
  expect(po.expectedDeliveryDate?.toISOString().slice(0, 10)).toBe(day)
  expect(po.items[0]).toMatchObject({ productId: ids.jacket, sku: 'TEST-JACKET-M', unitCostCents: 3000, supplierSku: 'F-77', factoryName: 'Style 77', factorySize: 'M/50' })
  expect(po.totalCents).toBe(po.items.reduce((n, i) => n + i.quantityOrdered * i.unitCostCents, 0))
  return po
}

describe('every door makes the same whole order', () => {
  it('New purchase order: warehouse, date, price and factory names are filled in', async () => {
    const made = await post('/purchase-orders', { supplierId: ids.supplier, items: [{ sku: 'TEST-JACKET-M', quantityOrdered: 10 }] })
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    expect((await expectWhole(made.body.id, 'HAND')).createdBy).toBe('u-test')
  })
  it('Replenishment, also when its line goes onto the open draft', async () => {
    await inside(() => db().purchaseOrder.updateMany({ data: { status: 'CANCELLED' } }))
    const made = await post('/replenishment/bulk-draft-po', { items: [{ productId: ids.gloves, quantity: 3, supplierId: ids.supplier }] })
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    const id = made.body.createdPos[0].id
    const more = await post('/replenishment/bulk-draft-po', { items: [{ productId: ids.jacket, quantity: 4, supplierId: ids.supplier }] })
    expect(more.body.createdPos[0]).toMatchObject({ id, addedToExisting: true })
    const po = await read(id)
    expect(po).toMatchObject({ source: 'SUGGESTIONS', totalCents: 12_000 }) // gloves have no price in dollars: 0 = "not known", never €9 as $9
    expect(po.items.map((i) => [i.sku, i.unitCostCents, i.factoryName, i.lineOrder])).toEqual([['TEST-GLOVES', 0, null, 0], ['TEST-JACKET-M', 3000, 'Style 77', 1]])
  })
  it('a repeat order, a file, a sample', async () => {
    const list = await post(`/po-templates/${ids.list}/instantiate`, {})
    await expectWhole(list.body.poId, 'REPEAT') // the supplier's price of today, not the one the list was saved with
    const file = await post('/purchase-orders/import', { csv: 'groupKey,sku,quantityOrdered,unitCostCents,supplierName,currencyCode,expectedDeliveryDate\nA,TEST-JACKET-M,2,,Test factory,USD,not-a-day' })
    expect(file.body.failed).toEqual([])
    const imported = await expectWhole(file.body.created[0].id, 'IMPORT')
    expect(imported.notes).toBeNull() // "Imported from CSV" is for us: it stood in the supplier's mail
    expect(imported.comments.map((c) => c.body)).toEqual(['Imported from CSV (group: A)'])
    const sample = await post(`/development/projects/${ids.project}/sample-po`, { supplierId: ids.supplier, unitCostEur: 12 })
    // The person typed €12 and this supplier is paid in dollars: $15 at the stored rate, never €12 as $12.
    expect(await read(sample.body.id)).toMatchObject({ source: 'SAMPLE', poKind: 'SAMPLE', currencyCode: 'USD', totalCents: 1500 })
  })
  it('a merge keeps the factory names, and an order that was sent meanwhile stops it', async () => {
    const one = async () => (await inside(() => make.makeOrder({ source: 'HAND', supplierId: ids.supplier, lines: [{ productId: ids.jacket, quantity: 2 }] }))).order.id
    const [a, b, c] = [await one(), await one(), await one()]
    await inside(() => db().purchaseOrder.update({ where: { id: c }, data: { status: 'SUBMITTED' } }))
    expect((await post('/purchase-orders/bulk-merge', { ids: [a, c] })).status).toBe(409)
    expect((await read(a)).status).toBe('DRAFT')
    const merged = await post('/purchase-orders/bulk-merge', { ids: [a, b] })
    expect((await expectWhole(merged.body.newPoId, 'MERGE')).items[0].quantityOrdered).toBe(4)
    expect([(await read(a)).status, (await read(b)).status]).toEqual(['CANCELLED', 'CANCELLED'])
  })
  it('nobody writes an order past this function', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url))
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'scripts' || e.name === 'node_modules' ? [] : files(join(dir, e.name))) : e.name.endsWith('.ts') && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
    const writers = files(root).filter((f) => /\bpurchaseOrder\.(create|createMany|upsert)\(/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length))
    expect(writers).toEqual(['services/buying/make-order.ts'])
  })
})

describe('a double press', () => {
  it('the same key gives the first order back, for each door', async () => {
    const press = (url: string, body: unknown, id: (b: Json) => string) => async (key: string) => id((await post(url, body, key)).body)
    for (const door of [
      press('/purchase-orders', { supplierId: ids.supplier, items: [{ sku: 'TEST-JACKET-M', quantityOrdered: 1 }] }, (b) => b.id),
      press(`/po-templates/${ids.list}/instantiate`, {}, (b) => b.poId),
      press(`/development/projects/${ids.project}/sample-po`, { supplierId: ids.supplier }, (b) => b.id),
    ]) {
      const first = await door('press-1')
      expect(await door('press-1')).toBe(first)
      expect(await door('press-2')).not.toBe(first)
    }
  })
  it('the same pieces for the same supplier a moment ago are found, a cancelled one is not', async () => {
    const lines = [{ sku: 'TEST-JACKET-M', quantityOrdered: 77 }]
    const { order } = await inside(() => make.makeOrder({ source: 'HAND', supplierId: ids.supplier, lines: [{ productId: ids.jacket, quantity: 77 }] }))
    const { default: prisma } = await import('../../db.js')
    expect(await inside(() => make.sameOrderJustMade(prisma, ids.supplier, lines))).toEqual({ id: order.id, poNumber: order.poNumber })
    expect(await inside(() => make.sameOrderJustMade(prisma, ids.supplier, [{ sku: 'TEST-JACKET-M', quantityOrdered: 78 }]))).toBeNull()
    await inside(() => db().purchaseOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED' } }))
    expect(await inside(() => make.sameOrderJustMade(prisma, ids.supplier, lines))).toBeNull()
  })
  it('one turn of the clock makes one order, also when the clock ticks twice', async () => {
    const due = new Date(Date.now() - 60_000)
    const turn = await inside(() => db().poSchedule.create({ data: { templateId: ids.list, cadence: 'WEEKLY', startsAt: due, nextRunAt: due } }))
    const { runRepeatClock, nextTurn } = await import('./repeat-orders.js')
    const now = new Date()
    expect(await inside(() => runRepeatClock(now))).toBe('due=1 fired=1 failed=0')
    // A server that stopped before it could write the next day: the turn is due again, its order is there already.
    await inside(() => db().poSchedule.update({ where: { id: turn.id }, data: { nextRunAt: due } }))
    await inside(() => runRepeatClock(now))
    expect(await inside(() => db().purchaseOrder.count({ where: { source: 'SCHEDULE' } }))).toBe(1)
    expect((await inside(() => db().poSchedule.findUniqueOrThrow({ where: { id: turn.id } }))).nextRunAt).toEqual(nextTurn(now, 'WEEKLY', 1))
  })
})

describe('what is refused, in words', () => {
  it.each([
    [{ lines: [] }, 'NO_LINES'], [{ lines: [{ sku: 'X', quantity: 0 }] }, 'LINE_QUANTITY'], [{ lines: [{ quantity: 1 }] }, 'LINE_PRODUCT'], [{ lines: [{ sku: 'X', quantity: 1, unitCostCents: 1.5 }] }, 'LINE_COST'],
    [{ supplierId: 'nobody', lines: [{ sku: 'X', quantity: 1 }] }, 'SUPPLIER_NOT_FOUND'],
  ])('%j', async (input, code) => {
    await expect(inside(() => make.makeOrder({ source: 'HAND', supplierId: null, ...input } as never))).rejects.toMatchObject({ code })
  })
  it('a supplier that is switched off gets no order', async () => {
    const off = await inside(() => db().supplier.create({ data: { name: 'Off', isActive: false } }))
    expect(await post('/purchase-orders', { supplierId: off.id, items: [{ sku: 'TEST-GLOVES', quantityOrdered: 1 }] })).toMatchObject({ status: 409, body: { code: 'SUPPLIER_OFF' } })
  })
})
