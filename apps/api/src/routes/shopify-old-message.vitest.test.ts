/**
 * A message of Shopify that comes late, or a second time: Shopify sends it again when nobody answered (a release), and the ledger tries a
 * failed one again. What the buyer did in between must stand. Real SQL (PGlite, production schema); no channel is called. Invented orders.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../services/shopify/marketing-consent.service.js', async (original) => ({ ...(await original<object>()), captureBuyerConsentQuietly: async () => undefined }))
import { handleOrderCreate, handleOrderUpdate } from './shopify-webhooks.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const at = (time: string) => `2026-12-22T${time}:00Z`
const message = (time: string, over: Record<string, unknown> = {}) => ({
  id: 7001, financial_status: 'paid', fulfillment_status: null, created_at: at('08:00'), updated_at: at(time), total_price: '100.00', currency: 'EUR', email: 'buyer@example.test',
  shipping_address: { address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT' }, line_items: [{ id: 501, sku: 'GLOVE', quantity: 1, price: '100.00' }], ...over,
}) as never
const shop = { connectionId: 'acc-shop' }
const create = (time: string, over = {}) => inside(() => handleOrderCreate(message(time, over), shop))
const update = (time: string, over = {}) => inside(() => handleOrderUpdate(message(time, over), shop))
const row = () => inside<any>(() => db().order.findFirstOrThrow({ where: { channelOrderId: '7001' }, include: { items: true } }))
const held = () => inside(() => db().stockReservation.count({ where: { releasedAt: null, consumedAt: null } }))
const cancelled = { financial_status: 'refunded', cancelled_at: at('09:00') }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-MAIN', name: 'Test', isDefault: true } })
    await db().stockLocation.create({ data: { id: 'here', code: 'IT-MAIN', name: 'Test', type: 'WAREHOUSE', isActive: true, warehouseId: 'wh' } })
    await db().product.create({ data: { id: 'glove', sku: 'GLOVE', name: 'Test glove', basePrice: '1' } })
    await db().stockLevel.create({ data: { productId: 'glove', locationId: 'here', quantity: 5, available: 5 } })
    await db().channelConnection.create({ data: { id: 'acc-shop', channelType: 'SHOPIFY', displayName: 'Test shop', isActive: true } })
  })
}, 180_000)
afterAll(async () => { await database?.close() })
beforeEach(async () => {
  await inside(async () => {
    await db().stockReservation.deleteMany({}); await db().stockMovement.deleteMany({}); await db().order.deleteMany({})
    await db().stockLevel.updateMany({ data: { quantity: 5, reserved: 0, available: 5 } })
  })
})

describe('an old message of Shopify', { timeout: 60_000 }, () => {
  it('🔴 a cancelled order stays cancelled when its first message comes again, and no piece is held for it', async () => {
    await create('08:00')
    expect([(await row()).status, await held()]).toEqual(['PROCESSING', 1])
    await update('09:00', cancelled)
    await vi.waitFor(async () => expect(await held()).toBe(0), { timeout: 20_000, interval: 100 })
    await create('08:00')
    expect([(await row()).status, await held()]).toEqual(['CANCELLED', 0])
  })

  it('🔴 an address of 09:30 never goes over the one of 10:00; a newer one does', async () => {
    const lives = (street: string) => ({ shipping_address: { address1: street, city: 'Torino', zip: '10100', country_code: 'IT' } })
    await create('08:00')
    await update('10:00', lives('Via Nuova 2'))
    await update('09:30', lives('Via Vecchia 1'))
    await create('08:00')
    expect((await row()).shippingAddress.address1).toBe('Via Nuova 2')
    await update('11:00', lives('Via Ultima 3'))
    expect((await row()).shippingAddress.address1).toBe('Via Ultima 3')
  })

  it('an order whose first message stopped half way still gets its lines and its hold, with what was changed in between', async () => {
    await create('08:00')
    await inside(async () => { await db().stockReservation.deleteMany({}); await db().orderItem.deleteMany({}); await db().stockLevel.updateMany({ data: { quantity: 5, reserved: 0, available: 5 } }) })
    await update('08:30', { total_price: '90.00' })
    await create('08:00')
    const order = await row()
    expect([order.items.map((i: { sku: string }) => i.sku), Number(order.totalPrice), order.status, await held()]).toEqual([['GLOVE'], 90, 'PROCESSING', 1])
  })

  it('🔴 an order that left us stays "shipped" until Shopify knows the parcel; a parcel taken back at Shopify opens it again', async () => {
    await create('08:00')
    await inside(() => db().order.updateMany({ data: { status: 'SHIPPED', shippedAt: new Date(at('12:00')) } }))
    await update('12:05', { note: 'Ring twice' })
    expect((await row()).status).toBe('SHIPPED')
    await update('13:00', { fulfillments: [{ id: 1, status: 'cancelled' }] })
    expect((await row()).status).toBe('PROCESSING')
  })
})
