/**
 * The parcel of a swap is an order of its own for the pick list and the label, but nobody bought it: every page that says how many orders
 * a buyer has, or how many pieces were sold, leaves it out, as Insights does. Real SQL (PGlite, production schema and policies).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, returnsShop, sizedJacket } from '../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
import { linkOrdersWithoutCustomer, refreshCustomerCache } from '../customer-cache.service.js'
import { buyersList } from '../customers/buyers.js'
import { outboundOrderExtras } from '../fulfillment/outbound-order-extras.service.js'
import { salesRollupCte } from '../products/sales-rollup.js'
import { buyerProfile } from './buyer-profile.js'
import { listOrders } from './order-read.service.js'
import { orderWindow } from './order-window.js'

const EMAIL = 'swapper@example.test'
const viewer = { can: () => true, seesMoney: true, userId: 'user-1' } as never
let first: { id: string }
let customerId: string

beforeAll(async () => {
  database = await formulaDatabase()
  const shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 5 })
  first = await shop.order({ channel: 'SHOPIFY', customerEmail: EMAIL, items: { create: [{ id: 'bought', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] } })
  const back = await shop.ret({ id: first.id, channel: 'SHOPIFY' }, {}, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: 'bought' })
  // As the desk makes it (returns/desk/swap.ts, sendSwap).
  await shop.order({ channel: 'MANUAL', channelOrderId: 'SWAP-TEST-L', status: 'PROCESSING', totalPrice: '0', customerEmail: EMAIL, purchaseDate: new Date(), replacesReturnId: back, items: { create: [{ id: 'new-size', sku: 'TEST-JACKET-L', productId: 'jacket-L', quantity: 1, price: '0' }] } })
  await inside(() => linkOrdersWithoutCustomer())
  customerId = (await inside(() => shop.db.order.findUniqueOrThrow({ where: { id: first.id }, select: { customerId: true } }))).customerId!
  await inside(() => refreshCustomerCache(customerId))
}, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

describe('a buyer who swapped a size bought once', () => {
  it('🔴 Orders › Buyers, and the numbers kept on the buyer', async () => {
    const kept = await inside(() => database.client.customer.findUniqueOrThrow({ where: { id: customerId } }))
    expect(kept).toMatchObject({ totalOrders: 1, channelOrderCounts: { SHOPIFY: 1 } })
    const { rows } = await inside(() => buyersList({}, { seesMoney: true }))
    expect(rows.find((r) => r.id === customerId)).toMatchObject({ orders: 1 })
  })
  it('🔴 the order window, the order list and Outbound: it is their first order', async () => {
    expect((await inside(() => orderWindow(first.id, viewer)))!.buyer).toMatchObject({ otherOrders: 0 })
    const { orders } = await inside(() => listOrders({})) as { orders: Array<{ id: string; customerOrderCount: number }> }
    expect(orders.find((o) => o.id === first.id)).toMatchObject({ customerOrderCount: 1 })
    const order = await inside(() => database.client.order.findUniqueOrThrow({ where: { id: first.id }, include: { items: true, shipments: true } }))
    expect((await inside(() => outboundOrderExtras(order as never))).order).toMatchObject({ repeatBuyer: { otherOrders: 0 } })
  })
  it('🔴 what one buyer bought: the parcel at 0 does not halve the average', async () => {
    expect(await inside(() => buyerProfile(EMAIL))).toMatchObject({ orderCount: 1, paidOrders: 1, aov: 100, returnsCount: 1, channels: { SHOPIFY: 1 } })
  })
  it('🔴 Products: the new size is not sold a second time', async () => {
    const [row] = await inside(() => database.client.$queryRaw<Array<{ units: unknown; revenueCents: unknown }>>`WITH ${salesRollupCte(['jacket'], new Date(Date.now() - 40 * 86_400_000), new Date(Date.now() + 60_000))} SELECT * FROM salesq`)
    expect([Number(row.units), Number(row.revenueCents)]).toEqual([1, 10_000])
  })
})
