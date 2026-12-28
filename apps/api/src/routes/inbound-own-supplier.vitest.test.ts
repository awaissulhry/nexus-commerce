/**
 * A delivery without a purchase order that names its supplier itself.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - New inbound keeps the supplier; it stands on the shipment, in the list, under the supplier filter, on its problems, in Quality check and
 *     on the report for the supplier. A supplier of another business, and one beside our own manufacturing, are refused.
 *   - The search of New inbound shows the products of that supplier first, also by the supplier's own code; the very SKU that was typed is always there.
 *   - It can be put right later with Edit details, never on a shipment with an order; the history says the names.
 *
 * Real SQL in-process (PGlite), the real routes. Run with NEXUS_WORKSPACES_ENABLED=1 too. Every name is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', async () => (await import('../test-support/fake-queue-module.js')).fakeQueueModule())

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const db = () => database.client as any
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
let app: FastifyInstance
let made = ''
const get = async (url: string) => { const a = await app.inject({ method: 'GET', url: `/api/fulfillment/inbound${url}` }); expect(a.statusCode, a.body).toBe(200); return a.json() }
const create = (over: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/api/fulfillment/inbound', payload: { type: 'SUPPLIER', warehouseId: 'os-wh', supplierId: 'os-a', items: [{ productId: 'os-p1', sku: 'OS-JKT-M', quantityExpected: 4 }], ...over } })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'os-wh', code: 'OS-MAIN', name: 'Test main', isDefault: true } })
    await db().supplier.create({ data: { id: 'os-a', name: 'Test Riders', country: 'IT' } })
    await db().supplier.create({ data: { id: 'os-b', name: 'Test Gloves' } })
    for (const [id, sku, name] of [['os-p1', 'OS-JKT-M', 'Test jacket'], ['os-p2', 'OS-GLV', 'Test gloves'], ['os-p3', 'OS-JKT', 'Another jacket'], ['os-p4', 'ZZ-PANTS', 'Riding pants']]) await db().product.create({ data: { id, sku, name, basePrice: 10 } })
    await db().supplierProduct.create({ data: { supplierId: 'os-a', productId: 'os-p1', supplierSku: 'RG-77' } })
    await db().supplierProduct.create({ data: { supplierId: 'os-a', productId: 'os-p4' } })
    await db().purchaseOrder.create({ data: { id: 'os-po', poNumber: 'PO-OS-1', supplierId: 'os-b', status: 'SUBMITTED' } })
    await db().inboundShipment.create({ data: { id: 'os-with-po', type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'os-wh', purchaseOrderId: 'os-po', supplierId: 'os-a', items: { create: [{ sku: 'OS-GLV', quantityExpected: 1 }] } } })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-test' } }); withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

describe('the supplier of a delivery without an order', () => {
  it('🔴 is kept, and stands everywhere the supplier of an order stands', async () => {
    const answer = await create()
    expect(answer.statusCode, answer.body).toBe(200)
    made = answer.json().id
    const shipment = await get(`/${made}`)
    expect([shipment.supplier, shipment.supplierName]).toEqual([{ id: 'os-a', name: 'Test Riders' }, 'Test Riders'])
    const ids = async (query: string) => (await get(`?${query}`)).items.map((s: { id: string }) => s.id)
    expect(await ids('supplierId=os-a')).toEqual([made])
    // With an order the order alone counts, whatever stands beside it.
    expect(await ids('supplierId=os-b')).toEqual(['os-with-po'])
    expect((await get('?supplierId=os-b')).items[0].supplier).toEqual({ id: 'os-b', name: 'Test Gloves' })

    const line = shipment.items[0].id
    await inside(() => db().inboundShipmentItem.update({ where: { id: line }, data: { quantityReceived: 4, quantityHeld: 4, qcStatus: 'HOLD' } }))
    expect((await get('/qc-queue')).items.find((i: { itemId: string }) => i.itemId === line).shipment.supplier).toEqual({ id: 'os-a', name: 'Test Riders' })
    await app.inject({ method: 'POST', url: `/api/fulfillment/inbound/${made}/discrepancies`, payload: { reasonCode: 'DAMAGED', itemId: line, quantityImpact: 1 } })
    expect((await get('/discrepancies?tab=open&supplierId=os-a')).items.map((p: { supplier: { name: string } }) => p.supplier.name)).toEqual(['Test Riders'])
    expect((await get('/discrepancies?tab=open&supplierId=os-b')).items).toEqual([])
    const pdf = await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/${made}/discrepancies/report.pdf` })
    expect([pdf.statusCode, pdf.rawPayload.subarray(0, 5).toString()]).toEqual([200, '%PDF-'])
  })
  it('🔴 is refused when it is not there, and beside our own manufacturing; without one it stays empty', async () => {
    expect((await create({ supplierId: 'os-nobody' })).json()).toMatchObject({ code: 'BAD_INPUT', error: 'This supplier is not there any more. Choose another one.' })
    expect((await create({ type: 'MANUFACTURING' })).json()).toMatchObject({ code: 'BAD_INPUT', error: 'Our own manufacturing has no supplier.' })
    expect((await get(`/${(await create({ supplierId: '' })).json().id}`)).supplierName).toBeNull()
  })
  it('🔴 can be put right later, never beside an order; the history says the names', async () => {
    const edit = (id: string, version: number, supplierId: string | null) => app.inject({ method: 'PATCH', url: `/api/fulfillment/inbound/${id}`, payload: { expectedVersion: version, supplierId } })
    const { version } = await get(`/${made}`)
    expect((await edit(made, version, 'os-b')).json()).toMatchObject({ changed: ['supplier'], version: version + 1 })
    expect((await edit(made, version, 'os-a')).json().code).toBe('VERSION_MOVED')
    const now = await get(`/${made}`)
    expect(now.supplierName).toBe('Test Gloves')
    expect(now.history.find((h: { action: string }) => h.action === 'details')).toMatchObject({ before: { supplier: 'Test Riders' }, after: { supplier: 'Test Gloves' } })
    expect((await edit('os-with-po', 1, 'os-b')).json()).toMatchObject({ code: 'BAD_INPUT', error: expect.stringContaining('the one of its purchase order') })
    expect((await edit(made, version + 1, null)).statusCode).toBe(200)
    expect((await get(`/${made}`)).supplier).toBeNull()
  })
})

describe('the search of New inbound', () => {
  const found = async (q: string, supplierId = 'os-a', limit = 12) => (await get(`/sku-lookup?q=${encodeURIComponent(q)}&supplierId=${supplierId}&limit=${limit}`)).items.map((i: { sku: string; ofSupplier: boolean }) => [i.sku, i.ofSupplier])
  it('🔴 the supplier comes first: with nothing typed only their products, then theirs before the others, also by their own code or our name', async () => {
    expect(await found('')).toEqual([['OS-JKT-M', true], ['ZZ-PANTS', true]])
    expect(await found('OS-JKT')).toEqual([['OS-JKT-M', true], ['OS-JKT', false]])
    expect(await found('rg-77')).toEqual([['OS-JKT-M', true]])
    expect(await found('riding')).toEqual([['ZZ-PANTS', true]])
    // One place only: the SKU that was typed keeps it.
    expect(await found('OS-JKT', 'os-a', 1)).toEqual([['OS-JKT', false]])
    expect(await found('', 'os-b')).toEqual([])
  })
})
