/**
 * A sold piece keeps its cost (25 December 2026), whatever way it left: an eBay order takes its stock at once (ORDER_PLACED);
 * an order of Shopify, Etsy or Amazon that we ship, and a swap, is held first and leaves with RESERVATION_CONSUMED. Both rows
 * hold the cost of that moment. Before, only the first was read: a new cost changed the profit of old sales.
 * Real SQL (PGlite, production schema and policies). Invented orders of October (test-support/numbers-shop.ts).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inShop, numbersShop, oct, SHOP_PLACE } from '../../test-support/numbers-shop.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { ordersMoney } from '../orders/order-money.js'
import { NO_FILTER, readBook, total } from './numbers.js'
import { rangeOfDays } from './period.js'

const db = () => database.client as any
const move = (orderId: string, reason: string, change: number, cogsCents: number | null, productId = 'alfa') =>
  db().stockMovement.create({ data: { productId, locationId: SHOP_PLACE, change, balanceAfter: 9, reason, referenceType: 'Order', referenceId: orderId, orderId, cogsCents, createdAt: oct(12, 13) } })
const shopOrder = (id: string, quantity: number, day: number, more: Record<string, unknown> = {}) => db().order.create({
  data: {
    id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, purchaseDate: oct(day), totalPrice: String(122 * quantity), currencyCode: 'EUR', status: 'SHIPPED', customerName: 'Test Buyer', customerEmail: `${id.toLowerCase()}@example.test`,
    shippingAddress: { countryCode: 'IT' }, fulfillmentMethod: 'MFN', items: { create: [{ id: `${id}-1`, productId: 'alfa', sku: 'TEST-ALFA-M', quantity, price: '122.00' }] }, ...more,
  },
})
const goodsOf = async (id: string) => { const m = (await inShop(() => ordersMoney([id], oct(31, 23)))).get(id)!; return { goods: m.goods, sure: m.goodsSure } }
/** The cost of all goods of these October days, as Insights adds them up. */
const goodsOn = async (day: string) => total(await inShop(() => readBook(rangeOfDays(day, day, 'Europe/Rome'), NO_FILTER, { now: oct(31, 23) }))).goods

beforeAll(async () => {
  database = await formulaDatabase()
  await numbersShop(database)
  await inShop(async () => {
    await shopOrder('H1', 1, 20); await move('H1', 'RESERVATION_CREATED', 0, null); await move('H1', 'RESERVATION_CONSUMED', -1, 3000)
    await shopOrder('H2', 2, 21); await move('H2', 'ORDER_PLACED', -1, 3000); await move('H2', 'RESERVATION_CONSUMED', -1, 5000)
    await shopOrder('H3', 1, 22); await move('H3', 'RESERVATION_CONSUMED', -1, 0)
    // H4: one piece came back into stock, and another size left for it as an order of its own.
    await db().product.create({ data: { id: 'alfa-l', sku: 'TEST-ALFA-L', name: 'Alfa jacket L', basePrice: '122.00', costPrice: '90.00' } })
    await shopOrder('H4', 1, 23); await move('H4', 'RESERVATION_CONSUMED', -1, 3000)
    await db().return.create({ data: { id: 'H4-back', orderId: 'H4', channel: 'SHOPIFY', status: 'RESTOCKED', restockedAt: oct(24), items: { create: [{ id: 'H4-item', sku: 'TEST-ALFA-M', productId: 'alfa', orderItemId: 'H4-1', quantity: 1, conditionGrade: 'NEW', disposition: 'SELLABLE' }] } } })
    await shopOrder('SWAP-1', 1, 24, { channel: 'MANUAL', totalPrice: '0', replacesReturnId: 'H4-back', items: { create: [{ id: 'SWAP-1-1', productId: 'alfa-l', sku: 'TEST-ALFA-L', quantity: 1, price: '0' }] } })
    await move('SWAP-1', 'RESERVATION_CONSUMED', -1, 3500, 'alfa-l')
    await db().returnSwap.create({ data: { returnId: 'H4-back', state: 'SENT', leaves: 'HERE', returnItemId: 'H4-item', fromProductId: 'alfa', fromSku: 'TEST-ALFA-M', toProductId: 'alfa-l', toSku: 'TEST-ALFA-L', quantity: 1, keptUntil: oct(30), sentAt: oct(24), newOrderId: 'SWAP-1' } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the cost of a sold piece', () => {
  it('🔴 an order that was held first keeps the cost of the day it left; a new cost changes nothing', async () => {
    expect(await goodsOf('H1')).toEqual({ goods: 3000, sure: true })
    await inShop(() => db().product.update({ where: { id: 'alfa' }, data: { costPrice: '55.00' } }))
    try {
      expect(await goodsOf('H1')).toEqual({ goods: 3000, sure: true })
      expect(await goodsOn('2026-10-20')).toMatchObject({ eur: 3000, real: 3000, estimate: 0 })
    } finally { await inShop(() => db().product.update({ where: { id: 'alfa' }, data: { costPrice: '40.00' } })) }
  })
  it('🔴 a product that left in both ways on one order: the cost of each piece, added up', async () => {
    expect(await goodsOf('H2')).toEqual({ goods: 8000, sure: true })
  })
  it('a piece that left without a known cost takes the typed cost of today, and says that it is not sure', async () => {
    expect(await goodsOf('H3')).toEqual({ goods: 4000, sure: false })
  })
  it('🔴 a piece that came back gives its own cost back, and the piece of the swap costs what it cost when it left', async () => {
    expect(await goodsOn('2026-10-24')).toMatchObject({ eur: -3000 + 3500 })
    expect(await goodsOf('H4')).toMatchObject({ goods: 3000 - 3000 + 3500 })
  })
  it('🔴 a size that was never received keeps the typed cost of the day it left; one without any cost takes what a person types later', async () => {
    const { applyStockMovement } = await import('../stock-movement.service.js')
    await inShop(async () => {
      for (const [id, costPrice] of [['typed', '25.00'], ['nobody', null]] as const) {
        await db().product.create({ data: { id, sku: `TEST-${id}`, name: id, basePrice: '122.00', costPrice } })
        await db().stockLevel.create({ data: { productId: id, locationId: SHOP_PLACE, quantity: 5, available: 5 } })
        await shopOrder(`SOLD-${id}`, 1, 26, { items: { create: [{ id: `SOLD-${id}-1`, productId: id, sku: `TEST-${id}`, quantity: 1, price: '122.00' }] } })
        await applyStockMovement({ productId: id, locationId: SHOP_PLACE, change: -1, reason: 'ORDER_PLACED', referenceType: 'Order', referenceId: `SOLD-${id}`, orderId: `SOLD-${id}` } as never)
        await db().product.update({ where: { id }, data: { costPrice: '70.00' } })
      }
    })
    expect(await goodsOf('SOLD-typed')).toEqual({ goods: 2500, sure: true })
    expect(await goodsOf('SOLD-nobody')).toEqual({ goods: 7000, sure: false })
  }, 30_000)
  it('🔴 the second sale keeps it too: no piece lies here, so the average of 0 after the first one is no cost', async () => {
    const { applyStockMovement } = await import('../stock-movement.service.js')
    const { receiveLayer } = await import('../cost-layers.service.js')
    const cost = (id: string, costPrice: string) => inShop(() => db().product.update({ where: { id }, data: { costPrice } }))
    const sell = (id: string, order: string) => inShop(async () => {
      await shopOrder(order, 1, 27, { items: { create: [{ id: `${order}-1`, productId: id, sku: `TEST-${id}`, quantity: 1, price: '122.00' }] } })
      await applyStockMovement({ productId: id, locationId: SHOP_PLACE, change: -1, reason: 'ORDER_PLACED', referenceType: 'Order', referenceId: order, orderId: order } as never)
    })
    for (const [id, costingMethod] of [['twice', 'WAC'], ['twice-fifo', 'FIFO'], ['gift', 'WAC']] as const) await inShop(async () => {
      await db().product.create({ data: { id, sku: `TEST-${id}`, name: id, basePrice: '122.00', costPrice: '25.00', costingMethod } })
      await db().stockLevel.create({ data: { productId: id, locationId: SHOP_PLACE, quantity: 5, available: 5 } })
    })
    for (const id of ['twice', 'twice-fifo']) {
      await sell(id, `${id}-1st`)
      await cost(id, '30.00')
      await sell(id, `${id}-2nd`)
      await cost(id, '70.00')
      expect([id, await goodsOf(`${id}-1st`), await goodsOf(`${id}-2nd`)]).toEqual([id, { goods: 2500, sure: true }, { goods: 3000, sure: true }])
    }
    // Pieces that came free of charge lie here: their average of 0 is a real one, and no typed cost takes its place.
    await inShop(() => receiveLayer({ productId: 'gift', unitsReceived: 2, unitCostCents: 0 }))
    await sell('gift', 'gift-1st')
    expect(await inShop(() => db().stockMovement.findFirst({ where: { orderId: 'gift-1st' }, select: { cogsCents: true } }))).toEqual({ cogsCents: 0 })
  }, 30_000)
  it('the sales of eBay and FBA stay as they were', async () => { expect((await goodsOf('A1')).goods).toBe(3800) })
})
