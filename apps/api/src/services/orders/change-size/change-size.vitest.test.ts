/**
 * "Send size 43 in place of 42": the stock of both sizes, the line, the parcel, the words of every refusal, Undo, and Shopify's
 * own order edit. Real SQL (PGlite, production schema and policies); Shopify is a script. Invented orders only.
 */
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))

/** Shopify, as a script: the lines of its order, and what goes wrong. */
const shop = vi.hoisted(() => ({
  lines: [] as Array<{ id: string; variant: string; quantity: number; price: number }>, prices: {} as Record<string, number>, calls: [] as string[],
  fail: null as null | { at: string; how: 'silence' | 'silence-but-done' | 'refuse' | 'refuse-but-done' }, draft: null as null | Array<{ id: string; variant: string; quantity: number; price: number }>, next: 900,
}))
vi.mock('../../shopify/admin-client.js', () => ({
  shopifyAdmin: async () => ({
    domain: 'prova.myshopify.com',
    graphql: async (query: string, v: Record<string, any>) => {
      const op = /Nexus\w+/.exec(query)![0]
      shop.calls.push(op)
      const money = (rows: typeof shop.lines) => ({ shopMoney: { amount: (rows.reduce((n, l) => n + l.price * l.quantity, 0)).toFixed(2), currencyCode: 'EUR' } })
      const fail = shop.fail?.at === op ? shop.fail.how : null
      if (fail === 'silence') throw new Error('Shopify request failed (HTTP 502). Retry after checking the account and request status.')
      const no = fail === 'refuse' ? [{ message: 'The order cannot be edited' }] : []
      const orderLines = () => ({ nodes: shop.lines.map((l) => ({ id: `gid://shopify/LineItem/${l.id}`, currentQuantity: l.quantity, variant: { id: l.variant } })) })
      if (op === 'NexusOrderEditBegin') { shop.draft = shop.lines.map((l) => ({ ...l })); return { orderEditBegin: { calculatedOrder: no.length ? null : { id: 'edit-1', totalPriceSet: money(shop.draft), lineItems: { nodes: shop.draft.map((l) => ({ id: `gid://shopify/CalculatedLineItem/${l.id}`, quantity: l.quantity })) } }, userErrors: no } } }
      if (op === 'NexusOrderEditAdd') { shop.draft!.push({ id: String(shop.next++), variant: v.variantId, quantity: v.quantity, price: shop.prices[v.variantId] ?? 100 }); return { orderEditAddVariant: { calculatedOrder: no.length ? null : { id: 'edit-1', totalPriceSet: money(shop.draft!) }, userErrors: no } } }
      if (op === 'NexusOrderEditSet') { const id = String(v.lineItemId).split('/').pop(); for (const l of shop.draft!) if (l.id === id) l.quantity = 0; return { orderEditSetQuantity: { calculatedOrder: { id: 'edit-1', totalPriceSet: money(shop.draft!) }, userErrors: no } } }
      if (op === 'NexusOrderEditCommit') {
        if (no.length) return { orderEditCommit: { order: null, userErrors: no } }
        shop.lines = shop.draft!
        if (fail === 'refuse-but-done') return { orderEditCommit: { order: null, userErrors: [{ message: 'Something went wrong' }] } }
        if (fail === 'silence-but-done') throw new Error('Shopify returned no data.')
        return { orderEditCommit: { order: { id: 'o', lineItems: orderLines() }, userErrors: [] } }
      }
      if (op === 'NexusOrderLines') return { order: { id: 'o', cancelledAt: null, lineItems: orderLines() } }
      if (op === 'NexusVariantOfSku') return { productVariants: { nodes: [] } }
      throw new Error(`not scripted: ${op}`)
    },
  }),
}))
import { claimTry } from '../../order-cancellation/cancel-tries.js'
import { cancelHere } from '../../order-cancellation/cancel-order.service.js'
import { claimLabelAttempt } from '../../fulfillment/label-attempt.js'
import { createShipmentForOrder } from '../../fulfillment/shipment.service.js'
import { consumeOpenOrder, reserveOpenOrder, takeOrderUnitsInTx } from '../../stock-level.service.js'
import { reconcileOpenOrderReservations } from '../../reservation-reconcile.js'
import { orderHistory } from '../order-history.js'
import { changeSize, checkChange, lookAtChange, lookAtOpenChanges, sizeChangeView, undoChange } from './change-size.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const HOUR = 3_600_000
const at = (h: number) => new Date(Date.now() + h * HOUR)
const FREE = { 42: 5, 43: 2, 44: 0 } as const
let count = 0

/** An order of one or more pieces of size 42, kept as its channel keeps it. */
async function order(over: Record<string, unknown> = {}, o: { lines?: Array<Record<string, unknown>>; kept?: 'HELD' | 'TAKEN' | 'NOT'; parcel?: Record<string, unknown> } = {}) {
  const id = `o${++count}`
  const lines = o.lines ?? [{}]
  return inside(async () => {
    await db().order.create({
      data: {
        id, channel: 'AMAZON', fulfillmentMethod: 'FBM', channelOrderId: `N-${id}`, marketplace: 'IT', status: 'PROCESSING', totalPrice: '100', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: 'marco@example.test', purchaseDate: at(-30), shipByDate: at(50), shippingAddress: { name: 'Marco Prova', address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT' },
        items: { create: lines.map((l, i) => ({ id: `${id}-l${i}`, sku: 'SELLER-42', productId: 'boots-42', quantity: 1, price: '100', externalLineItemId: `${count}0${i}`, createdAt: at(-30 + i / 100), ...l })) }, ...over,
      },
    })
    const perProduct = new Map<string, number>()
    for (const l of lines) { const p = (l.productId as string) ?? 'boots-42'; perProduct.set(p, (perProduct.get(p) ?? 0) + ((l.quantity as number) ?? 1)) }
    for (const [productId, quantity] of perProduct) {
      if (o.kept === 'TAKEN') await db().$transaction((tx: any) => takeOrderUnitsInTx(tx, { orderId: id, productId, quantity, actor: 'test' }))
      else if (o.kept !== 'NOT') await reserveOpenOrder({ orderId: id, productId, locationId: 'here', quantity, actor: 'test' })
    }
    if (o.parcel) await db().shipment.create({ data: { id: `${id}-p`, orderId: id, warehouseId: 'wh', carrierCode: 'SENDCLOUD', status: 'READY_TO_PICK', items: { create: lines.map((l, i) => ({ orderItemId: `${id}-l${i}`, productId: (l.productId as string) ?? 'boots-42', sku: 'SELLER-42', quantity: (l.quantity as number) ?? 1 })) }, ...o.parcel } })
    return id
  })
}
const line = (id: string, n = 0) => inside<any>(() => db().orderItem.findUniqueOrThrow({ where: { id: `${id}-l${n}` } }))
/** What stands on our shelves per size: pieces there / free. Amazon's shelf must never move. */
const stock = () => inside(async () => {
  const rows = await db().stockLevel.findMany({ where: { productId: { startsWith: 'boots-' } }, include: { location: true } })
  expect(rows.filter((r: any) => r.locationId === 'fba').every((r: any) => r.quantity === 7 && r.available === 7 && r.reserved === 0), 'an Amazon number moved').toBe(true)
  return Object.fromEntries(rows.filter((r: any) => r.locationId === 'here').map((r: any) => [r.productId.slice(6), `${r.quantity}/${r.available}`]).sort())
})
const kept = (id: string) => inside(async () => (await db().stockReservation.findMany({ where: { orderId: id, releasedAt: null, consumedAt: null }, include: { stockLevel: true } })).map((r: any) => `${r.stockLevel.productId.slice(6)}×${r.quantity}`).sort())
const change = (id: string, to: 42 | 43 | 44 | string, over: Record<string, unknown> = {}) => inside(() => changeSize({ orderId: id, lineId: `${id}-l0`, toProductId: typeof to === 'number' ? `boots-${to}` : to, reason: 'The buyer wrote', ...over }, 'user-1'))
const undo = (id: string, changeId: string) => inside(() => undoChange({ orderId: id, changeId }, 'user-1'))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().userProfile.create({ data: { id: 'user-1', displayName: 'Prova Titolare', email: 'titolare@example.test' } })
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-MAIN', name: 'Magazzino', isDefault: true } })
    for (const [id, code, type] of [['here', 'IT-MAIN', 'WAREHOUSE'], ['fba', 'AMAZON-EU-FBA', 'AMAZON_FBA']]) await db().stockLocation.create({ data: { id, code, name: id, type, isActive: true, ...(type === 'WAREHOUSE' ? { warehouseId: 'wh' } : {}) } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const [size, colour] of [['42', 'Nero'], ['43', 'Nero'], ['44', 'Nero'], ['43r', 'Rosso']]) {
      await db().product.create({ data: { id: `boots-${size}`, sku: `MASTER-${size}`, name: `Stivale ${size}`, basePrice: '1', parentId: 'boots', variantAttributes: { Taglia: size.replace('r', ''), Colore: colour } } })
      if (size !== '43r') for (const locationId of ['here', 'fba']) await db().stockLevel.create({ data: { productId: `boots-${size}`, locationId, quantity: 0, available: 0 } })
    }
    await db().channelConnection.create({ data: { id: 'shop-1', channelType: 'SHOPIFY', displayName: 'Prova Shop', isActive: true, grantedScopes: ['write_orders', 'write_order_edits'] } })
    for (const size of ['42', '43', '44']) await db().channelListing.create({ data: { productId: `boots-${size}`, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: 'shop-1', aliasKey: '', platformAttributes: { variantId: `5${size}` } } })
  })
}, 120_000)
afterAll(async () => { delete process.env.NEXUS_ENABLE_CHANGE_SIZE; await database?.close() })
beforeEach(async () => {
  process.env.NEXUS_ENABLE_CHANGE_SIZE = 'true'
  Object.assign(shop, { lines: [], prices: {}, calls: [], fail: null, draft: null })
  await inside(async () => {
    await db().stockReservation.deleteMany({}); await db().shipment.deleteMany({}); await db().order.deleteMany({})
    for (const [size, n] of Object.entries(FREE)) { await db().stockLevel.updateMany({ where: { productId: `boots-${size}`, locationId: 'here' }, data: { quantity: n, reserved: 0, available: n } }); await db().stockLevel.updateMany({ where: { productId: `boots-${size}`, locationId: 'fba' }, data: { quantity: 7, reserved: 0, available: 7 } }) }
  })
})

describe('only in Nexus: the pieces, the line, the parcel', () => {
  it('🔴 42 goes back, 43 is kept, the parcel says 43, and what the buyer ordered stays', async () => {
    const id = await order({ shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: at(20) }, { parcel: {} })
    expect([await kept(id), await stock()]).toEqual([['42×1'], { 42: '5/4', 43: '2/2', 44: '0/0' }])
    expect(await change(id, 43)).toMatchObject({ ok: true, state: 'DONE', words: 'Size 43 is sent in place of 42.' })
    expect([await kept(id), await stock()]).toEqual([['43×1'], { 42: '5/5', 43: '2/1', 44: '0/0' }])
    expect(await line(id)).toMatchObject({ productId: 'boots-43', sku: 'MASTER-43', orderedSku: 'SELLER-42', orderedProductId: 'boots-42', quantity: 1, externalLineItemId: `${count}00` })
    const now = await inside<any>(() => db().order.findUniqueOrThrow({ where: { id }, include: { shipments: { include: { items: true } } } }))
    expect(now.shipments[0]).toMatchObject({ version: 2, items: [{ productId: 'boots-43', sku: 'MASTER-43', quantity: 1 }] })
    expect(now.shipSnoozeKind, 'the question about the size has its answer').toBeNull()
    const events = await inside(() => orderHistory(id, { chats: false }))
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ words: 'Size 43 is sent in place of 42', detail: 'The buyer wrote', who: 'Prova Titolare' })]))
    // The sale of the day stands under the size that is sent, once.
    expect(await inside<any>(() => db().dailySalesAggregate.findMany({ where: { sku: { in: ['SELLER-42', 'MASTER-43'] } }, select: { sku: true, unitsSold: true } }))).toEqual([{ sku: 'MASTER-43', unitsSold: 1 }])
  })
  it('🔴 the switch is off: nothing changes, and the window says why', async () => {
    const id = await order()
    delete process.env.NEXUS_ENABLE_CHANGE_SIZE
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'SWITCH_OFF', status: 409 })
    expect((await inside(() => sizeChangeView(id)))!.held).toContain('switched off')
    expect([await kept(id), (await line(id)).sku]).toEqual([['42×1'], 'SELLER-42'])
  })
  it.each([
    ['the size is not here', {}, 44, 'NOT_FREE', 'Size 44 is not here: 0 pieces are free.'],
    ['too few pieces', { lines: [{ quantity: 3 }] }, 43, 'NOT_FREE', 'Size 43: only 2 pieces are free, this order needs 3.'],
    ['another colour', {}, 'boots-43r', 'NOT_A_SIZE', 'not another size'],
    ['the same size', {}, 42, 'SAME_SIZE', 'Size 42 is sent already.'],
    ['Amazon ships it', { over: { fulfillmentMethod: 'FBA' } }, 43, 'AMAZON_SHIPS', 'Amazon ships this order'],
    ['it is cancelled', { over: { status: 'CANCELLED' } }, 43, 'CLOSED', 'cancelled'],
    ['it has left', { over: { status: 'SHIPPED' } }, 43, 'HAS_LEFT', 'has left'],
    ['a cancel is open', { over: { cancelOpen: 'ASKED' } }, 43, 'CANCEL_OPEN', 'cancel of this order is asked'],
    ['the label is there', { parcel: { status: 'LABEL_PRINTED', labelUrl: 'https://example.test/1.pdf' } }, 43, 'HAS_LABEL', 'Cancel the label first'],
    ['a label is being bought', { parcel: { labelAttemptId: 'x', labelAttemptAt: new Date() } }, 43, 'LABEL_BUYING', 'being bought'],
    ['somebody changed it before', {}, 43, 'CHANGED', 'in the meantime', { fromProductId: 'boots-44' }],
  ] as Array<[string, any, any, string, string, any?]>)('🔴 refused with words, and nothing moves: %s', async (_name, { over, ...o }, to, code, words, input) => {
    const id = await order(over, o)
    const before = [await kept(id), await stock(), (await line(id)).sku]
    expect(await change(id, to, input)).toMatchObject({ ok: false, code, words: expect.stringContaining(words) })
    expect([await kept(id), await stock(), (await line(id)).sku]).toEqual(before)
    expect(await inside<any>(() => db().orderLineChange.count())).toBe(0)
  })
  it('a parcel in somebody’s hands: only when they say that the old size is out of it', async () => {
    const id = await order({}, { parcel: { status: 'PICKED' } })
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'PICKED', words: expect.stringContaining('picked with size 42') })
    expect(await change(id, 43, { tookOut: true })).toMatchObject({ ok: true })
  })
  it('🔴 a size that sells from the stock of two businesses is refused with words', async () => {
    const id = await order()
    const pool = await import('../../stock-pool/pool-guard.js')
    const spy = vi.spyOn(pool, 'pooledNow').mockResolvedValue(new Set(['boots-43']))
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'SHARED_STOCK', words: expect.stringContaining('share with another business') })
    spy.mockRestore()
    expect(await kept(id)).toEqual(['42×1'])
  })
  it('🔴 a piece that was put aside for this buyer is used, also when no other is free', async () => {
    const id = await order()
    const { reserveStock } = await import('../../stock-level.service.js')
    await inside(async () => {
      await db().buyerThread.create({ data: { id: `t-${id}`, channel: 'AMAZON', threadKey: `t-${id}`, orderId: id, lastAt: new Date() } })
      await reserveStock({ productId: 'boots-43', locationId: 'here', quantity: 1, reason: 'PENDING_ORDER', actor: 'test', reference: { type: 'BuyerThread', id: `t-${id}` } })
    })
    await order({}, { lines: [{ productId: 'boots-43' }] })
    expect(await stock()).toMatchObject({ 43: '2/0' })
    expect(await inside(() => checkChange({ orderId: id, lineId: `${id}-l0`, toProductId: 'boots-43' }))).toMatchObject({ ok: true, free: 1 })
    expect(await change(id, 43)).toMatchObject({ ok: true })
    expect([await kept(id), await stock()]).toEqual([['43×1'], { 42: '5/5', 43: '2/0', 44: '0/0' }])
  })
  it('two lines of one size: only one of them changes, the other keeps its piece', async () => {
    const id = await order({}, { lines: [{}, {}, { productId: 'boots-43', sku: 'SELLER-43' }] })
    expect(await kept(id)).toEqual(['42×2', '43×1'])
    expect(await change(id, 43)).toMatchObject({ ok: true })
    expect([await kept(id), await stock()]).toEqual([['42×1', '43×2'], { 42: '5/4', 43: '2/0', 44: '0/0' }])
  })
  it('an order that never got its piece: the new size is kept, and nothing of the old one is invented', async () => {
    const id = await order({}, { kept: 'NOT' })
    expect(await change(id, 43)).toMatchObject({ ok: true })
    expect([await kept(id), await stock()]).toEqual([['43×1'], { 42: '5/5', 43: '2/1', 44: '0/0' }])
  })
})

describe('Undo, until there is a label', () => {
  it('🔴 the old size is kept again and the line is as it was; a second Undo has nothing to do', async () => {
    const id = await order({}, { parcel: {} })
    const done = await change(id, 43) as { changeId: string }
    expect((await inside(() => sizeChangeView(id)))!.lines[0]).toMatchObject({ size: '43', ordered: { sku: 'SELLER-42', size: '42' }, undo: { id: done.changeId, words: 'Send 42 again', held: null } })
    expect(await undo(id, done.changeId)).toMatchObject({ ok: true, words: 'Taken back: size 42 is sent again.' })
    expect([await kept(id), await stock()]).toEqual([['42×1'], { 42: '5/4', 43: '2/2', 44: '0/0' }])
    expect(await line(id)).toMatchObject({ productId: 'boots-42', sku: 'SELLER-42', orderedSku: null, orderedProductId: null })
    expect(await inside<any>(() => db().shipmentItem.findMany({ select: { sku: true, productId: true } }))).toEqual([{ sku: 'SELLER-42', productId: 'boots-42' }])
    expect(await undo(id, done.changeId)).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
    expect((await inside(() => sizeChangeView(id)))!.lines[0]).toMatchObject({ ordered: null, undo: null })
  })
  it('refused once the old size is gone, or the label is there', async () => {
    const id = await order()
    const done = await change(id, 43) as { changeId: string }
    await order({}, { lines: [{ quantity: 5 }] })
    expect(await undo(id, done.changeId)).toMatchObject({ ok: false, code: 'NOT_FREE', words: 'Size 42 is not here: 0 pieces are free.' })
    await inside<any>(() => db().shipment.create({ data: { orderId: id, warehouseId: 'wh', carrierCode: 'SENDCLOUD', status: 'LABEL_PRINTED', labelUrl: 'https://example.test/2.pdf' } }))
    expect(await undo(id, done.changeId)).toMatchObject({ ok: false, code: 'HAS_LABEL' })
    expect(await kept(id)).toEqual(['43×1'])
  })
})

describe('🔴 no piece is counted twice afterwards', () => {
  it('eBay took the piece at import: it comes back once, and a cancel later gives back nothing more', async () => {
    const id = await order({ channel: 'EBAY', fulfillmentMethod: null }, { kept: 'TAKEN', lines: [{ ebayMetadata: { stockEffect: 'shortfall', legacyItemId: '1' } }] })
    expect(await stock()).toEqual({ 42: '4/4', 43: '2/2', 44: '0/0' })
    expect(await change(id, 43)).toMatchObject({ ok: true })
    expect([await kept(id), await stock()]).toEqual([['43×1'], { 42: '5/5', 43: '2/1', 44: '0/0' }])
    expect((await line(id)).ebayMetadata, 'eBay’s reader must not take the stock of this line again').toMatchObject({ stockEffect: 'held', legacyItemId: '1' })
    expect(await inside(() => cancelHere(id, 'PROCESSING', { reason: 'The buyer asked', channel: 'EBAY', channelAck: null, actor: null } as never))).toMatchObject({ ok: true })
    expect([await kept(id), await stock()]).toEqual([[], { 42: '5/5', 43: '2/2', 44: '0/0' }])
  })
  it('it leaves: one piece of 43 is gone, none of 42; the hourly repair takes nothing more', async () => {
    const id = await order()
    await change(id, 43)
    await inside<any>(() => db().order.update({ where: { id }, data: { status: 'SHIPPED', shippedAt: new Date() } }))
    await inside(() => reconcileOpenOrderReservations())
    await inside(() => reconcileOpenOrderReservations())
    await inside(() => consumeOpenOrder({ orderId: id, actor: 'test' }))
    expect([await kept(id), await stock()]).toEqual([[], { 42: '5/5', 43: '1/1', 44: '0/0' }])
  })
  it('a reader that read the order before the change asks for the old size too late: nothing is held for it', async () => {
    const id = await order()
    await change(id, 43)
    await expect(inside(() => reserveOpenOrder({ orderId: id, productId: 'boots-42', locationId: 'here', quantity: 1, actor: 'late reader' }))).rejects.toMatchObject({ code: 'sent_as_another_size' })
    await inside(() => reserveOpenOrder({ orderId: id, productId: 'boots-43', locationId: 'here', quantity: 1, actor: 'late reader' }))
    expect([await kept(id), await stock()]).toEqual([['43×1'], { 42: '5/5', 43: '2/1', 44: '0/0' }])
  })
  it('a parcel made afterwards carries the new size', async () => {
    const id = await order()
    await change(id, 43)
    await inside(() => createShipmentForOrder({ orderId: id }, console as never))
    expect(await inside<any>(() => db().shipmentItem.findMany({ select: { sku: true, productId: true } }))).toEqual([{ sku: 'MASTER-43', productId: 'boots-43' }])
  })
})

describe('the addresses', () => {
  it('🔴 change, undo and "look again": the words and the code of every answer; nobody without a name', async () => {
    const { default: routes } = await import('../../../routes/orders-desk.routes.js')
    const app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { if (request.headers['x-who']) (request as { authUser?: { id: string } }).authUser = { id: 'user-1' }; withWorkspace(business, done) })
    await app.register(routes, { prefix: '/api' })
    const post = async (url: string, payload: object = {}, who = 'user-1') => { const r = await app.inject({ method: 'POST', url: `/api/orders/${url}`, payload, headers: who ? { 'x-who': who } : {} }); return { status: r.statusCode, body: r.json() } }
    const id = await order()
    expect(await post(`${id}/change-size`, { lineId: `${id}-l0` })).toMatchObject({ status: 400, body: { code: 'BAD_INPUT' } })
    expect((await post(`${id}/change-size`, { lineId: `${id}-l0`, toProductId: 'boots-43' }, '')).status).toBeGreaterThanOrEqual(400)
    expect(await kept(id)).toEqual(['42×1'])
    expect(await post(`${id}/change-size`, { lineId: `${id}-l0`, toProductId: 'boots-44' })).toEqual({ status: 409, body: { error: 'Size 44 is not here: 0 pieces are free.', code: 'NOT_FREE' } })
    const done = await post(`${id}/change-size`, { lineId: `${id}-l0`, toProductId: 'boots-43', fromProductId: 'boots-42' })
    expect(done).toMatchObject({ status: 200, body: { state: 'DONE', words: 'Size 43 is sent in place of 42.' } })
    expect(await post(`${id}/change-size/look`)).toMatchObject({ status: 409, body: { error: 'No change of a size is open in this order.' } })
    expect(await post(`${id}/change-size/${done.body.changeId}/undo`)).toMatchObject({ status: 200, body: { state: 'DONE' } })
    expect(await post('nobody/change-size', { lineId: 'x', toProductId: 'boots-43' })).toMatchObject({ status: 404 })
    await app.close()
  }, 60_000)
})

describe('Shopify: the order itself changes', () => {
  const shopOrder = async (over: Record<string, unknown> = {}, o = {}) => { const id = await order({ channel: 'SHOPIFY', fulfillmentMethod: null, channelConnectionId: 'shop-1', ...over }, o); shop.lines = [{ id: `${count}00`, variant: 'gid://shopify/ProductVariant/542', quantity: 1, price: 100 }]; return id }
  const row = (id: string) => inside<any>(() => db().orderLineChange.findFirst({ where: { orderId: id }, orderBy: { askedAt: 'desc' } }))
  const stops = async (id: string) => (await inside<any>(() => db().order.findUniqueOrThrow({ where: { id } }))).changeOpen

  it('🔴 Shopify says 43 too: the line carries its new number, and no "ordered" stays behind', async () => {
    const id = await shopOrder({}, { parcel: {} })
    expect(await change(id, 43)).toMatchObject({ ok: true, state: 'DONE', words: 'Size 42 is now 43 in the order.' })
    expect(shop.calls).toEqual(['NexusOrderEditBegin', 'NexusOrderEditAdd', 'NexusOrderEditSet', 'NexusOrderEditCommit'])
    expect(await line(id)).toMatchObject({ productId: 'boots-43', sku: 'MASTER-43', orderedSku: null, externalLineItemId: shop.lines[1].id })
    expect([await kept(id), await stock(), await stops(id)]).toEqual([['43×1'], { 42: '5/5', 43: '2/1', 44: '0/0' }, null])
    // Undo asks Shopify again, the other way round.
    const answer = await undo(id, (await row(id)).id)
    expect(answer).toMatchObject({ ok: true, state: 'DONE' })
    expect(shop.lines.map((l) => [l.variant.slice(-3), l.quantity])).toEqual([['542', 0], ['543', 0], ['542', 1]])
    expect([await kept(id), (await line(id)).sku, (await line(id)).externalLineItemId]).toEqual([['42×1'], 'SELLER-42', shop.lines[2].id])
  })
  it('🔴 another price is refused with the difference and the door to Shopify; nothing is committed, nothing stays held', async () => {
    const id = await shopOrder()
    shop.prices['gid://shopify/ProductVariant/543'] = 110
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'PRICE', words: 'With size 43 this order costs €10.00 more. Nexus changes only a size with the same price. Do it in Shopify. Nothing was changed.', link: { words: 'Do it in Shopify' } })
    expect(shop.calls).not.toContain('NexusOrderEditCommit')
    expect([await kept(id), await stock(), await stops(id), (await line(id)).sku]).toEqual([['42×1'], { 42: '5/4', 43: '2/2', 44: '0/0' }, null, 'SELLER-42'])
  })
  it.each([['NexusOrderEditBegin', 'silence'], ['NexusOrderEditAdd', 'refuse'], ['NexusOrderEditCommit', 'refuse']] as const)('surely not changed (%s, %s): the new size is let go', async (where, how) => {
    const id = await shopOrder()
    shop.fail = { at: where, how }
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'SHOP_REFUSED' })
    expect([await kept(id), await stops(id), (await row(id)).state]).toEqual([['42×1'], null, 'REFUSED'])
  })
  it('🔴 an error on the last step that changed the order all the same: the order is read, and Nexus follows it', async () => {
    const id = await shopOrder()
    shop.fail = { at: 'NexusOrderEditCommit', how: 'refuse-but-done' }
    expect(await change(id, 43)).toMatchObject({ ok: true, state: 'DONE' })
    expect([await kept(id), await stops(id), (await line(id)).sku]).toEqual([['43×1'], null, 'MASTER-43'])
    expect(shop.calls.slice(-2)).toEqual(['NexusOrderEditCommit', 'NexusOrderLines'])
  })
  it('🔴 no clear answer: both sizes are kept, no label and no cancel go out, and nobody asks Shopify twice', async () => {
    const id = await shopOrder({}, { parcel: { status: 'PACKED' } })
    shop.fail = { at: 'NexusOrderEditCommit', how: 'silence-but-done' }
    expect(await change(id, 43, { tookOut: true })).toMatchObject({ ok: true, state: 'NOT_SURE', words: expect.stringContaining('Look again') })
    expect([await kept(id), await stops(id)]).toEqual([['42×1', '43×1'], 'NOT_SURE'])
    expect(await inside(() => claimLabelAttempt(`${id}-p`, 'SENDCLOUD'))).toMatchObject({ ok: false, refusal: { code: 'CHANGE_OPEN' } })
    expect(await inside(() => claimTry({ orderId: id, channel: 'SHOPIFY', reason: 'x', channelReason: null, actor: null }))).toMatchObject({ kind: 'NO' })
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'CHANGE_OPEN' })
    expect((await inside(() => sizeChangeView(id)))!.open).toMatchObject({ notSure: true, words: 'Not sure if Shopify changed size 42 to 43.' })
    // A look reads the order: it did change.
    expect(await inside(() => lookAtChange(id, 'user-1'))).toMatchObject({ ok: true, state: 'DONE' })
    expect([await kept(id), await stops(id), (await line(id)).sku]).toEqual([['43×1'], null, 'MASTER-43'])
    expect(shop.calls.filter((c) => c === 'NexusOrderEditCommit')).toHaveLength(1)
  })
  it('a press that died in the middle: the minute job reads the order and settles it', async () => {
    const id = await shopOrder()
    shop.fail = { at: 'NexusOrderEditCommit', how: 'silence' }
    await change(id, 43)
    await inside<any>(() => db().$executeRaw`UPDATE "OrderLineChange" SET state = 'ASKING', "askedAt" = now() - interval '10 minutes', "updatedAt" = now() - interval '10 minutes'`)
    shop.fail = null
    expect(await inside(() => lookAtOpenChanges())).toEqual({ looked: 1, settled: 1, unsure: 0 })
    expect([await kept(id), await stops(id), (await row(id)).state]).toEqual([['42×1'], null, 'REFUSED'])
  })
  it('the shop has not given the right, or does not know the size: said before anything is held', async () => {
    const id = await shopOrder()
    await inside<any>(() => db().channelConnection.update({ where: { id: 'shop-1' }, data: { grantedScopes: ['write_orders'] } }))
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'NO_RIGHT_AT_SHOP' })
    await inside<any>(() => db().channelConnection.update({ where: { id: 'shop-1' }, data: { grantedScopes: ['write_orders', 'write_order_edits'] } }))
    await inside<any>(() => db().channelListing.updateMany({ where: { productId: 'boots-43' }, data: { platformAttributes: {} } }))
    expect(await change(id, 43)).toMatchObject({ ok: false, code: 'NOT_IN_SHOP', link: { url: expect.stringContaining('shopify.com') } })
    await inside<any>(() => db().channelListing.updateMany({ where: { productId: 'boots-43' }, data: { platformAttributes: { variantId: '543' } } }))
    expect([shop.calls.filter((c) => c.startsWith('NexusOrderEdit')), await inside<any>(() => db().orderLineChange.count())]).toEqual([[], 0])
  })
  it('a person changed it in Shopify already: only Nexus follows; no other channel lets a seller change the order', async () => {
    const id = await shopOrder()
    expect(await change(id, 43, { way: 'HERE' })).toMatchObject({ ok: true, state: 'DONE' })
    expect(shop.calls).toEqual([])
    expect(await change(await order(), 43, { way: 'SHOP' })).toMatchObject({ ok: false, code: 'NOT_SHOPIFY', words: 'Amazon does not let a seller change an order.' })
  })
})
