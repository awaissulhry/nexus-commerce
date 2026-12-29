/**
 * One line of an order is worth the same for every reader of Nexus (24 December 2026: an eBay price is the price of the
 * whole line, and most readers multiplied it again). Real PostgreSQL (PGlite): the SQL says what the function says.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { computeOrderRevenue } from '../revenue/compute.js'
import { refreshSalesAggregates } from '../sales-aggregate.service.js'
import { customsDeclarationHtml } from '../customs-declaration.service.js'
import { salesRollupCte } from '../products/sales-rollup.js'
import { linePrices, lineValueSql, MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, paidOf, valuesOf, worthOfPieces } from './line-money.js'
import { orderDetail } from './order-read.service.js'

const inside = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
type Line = { quantity: number; price: string; productId?: string; amazonMetadata?: object; ebayMetadata?: object; externalLineItemId?: string }
let n = 0
const order = (channel: string, totalPrice: string, items: Line[], more: object = {}) => inside(() => (database.client as any).order.create({
  data: {
    channel, marketplace: 'IT', channelOrderId: `TEST-${++n}`, status: 'SHIPPED', totalPrice, currencyCode: 'EUR', customerName: 'Test Buyer', customerEmail: 'test@example.test', shippingAddress: { countryCode: 'IT' }, purchaseDate: new Date('2026-12-10T10:00:00Z'),
    items: { create: items.map((l, i) => ({ sku: `TEST-SKU-${n}-${i + 1}`, externalLineItemId: `${n}-${i + 1}`, createdAt: new Date(Date.UTC(2026, 11, 10, 10, 0, i)), ...l })) }, ...more,
  }, include: { items: { orderBy: { createdAt: 'asc' } } },
})) as Promise<any>

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(() => (database.client as any).product.create({ data: { id: 'test-product', sku: 'TEST-PRODUCT', name: 'Test jacket', basePrice: '50.00' } }))
})
afterAll(() => database?.close())

describe('the SQL says what the function says', () => {
  it('for every channel, one to three pieces, two lines, shipping, a promotion, old rows', async () => {
    const amazon = (sum: string) => ({ amazonMetadata: { ItemPrice: { Amount: sum } } })
    for (const channel of ['EBAY', 'AMAZON', 'SHOPIFY', 'ETSY'] as const) for (const pieces of [1, 2, 3]) {
      const price = channel === 'EBAY' ? pieces * 50 : 50
      for (const total of [0, pieces * 50, pieces * 50 + 5.9, pieces * 50 - 20, pieces * 50 + 30]) await order(channel, total.toFixed(2), [{ quantity: pieces, price: price.toFixed(2) }])
      await order(channel, (pieces * 50 + 30).toFixed(2), [{ quantity: pieces, price: price.toFixed(2) }, { quantity: 1, price: '30.00' }])
    }
    await order('EBAY', '18.00', [{ quantity: 2, price: '10.00' }]) // much shipping on a cheap line
    await order('EBAY', '100.00', [{ quantity: 2, price: '50.00' }]) // a price an old repair divided
    await order('AMAZON', '100.00', [{ quantity: 2, price: '100.00' }]) // an old row with the whole line
    await order('AMAZON', '100.00', [{ quantity: 3, price: '33.33', ...amazon('100.00') }])
    await order('AMAZON', '40.00', [{ quantity: 2, price: '50.00', ...amazon('100.00') }])
    await order('AMAZON', '0.00', [{ quantity: 0, price: '0.00', ...amazon('') }])
    const rows = await inside(() => prisma.$queryRaw<Array<{ id: string; value: Prisma.Decimal }>>(Prisma.sql`SELECT i.id, ${lineValueSql('o', 'i')} AS value FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"`))
    const inSql = new Map(rows.map((r) => [r.id, Math.round(Number(r.value) * 100)]))
    const orders = await inside(() => prisma.order.findMany({ select: { ...MONEY_ORDER_SELECT, items: { select: { id: true, ...MONEY_ITEM_SELECT } } } }))
    expect(rows.length).toBeGreaterThan(70)
    for (const o of orders) expect({ channel: o.channel, total: String(o.totalPrice), lines: o.items.map((i) => inSql.get(i.id)) }).toEqual({ channel: o.channel, total: String(o.totalPrice), lines: valuesOf(o) })
  })
})

describe('what the channels say about discounts and shipping', () => {
  it('Shopify: the discount of the line and the shipping that was paid', () => {
    const shopify = { line_items: [{ id: 11, discount_allocations: [{ amount: '4.00' }, { amount: '1.00' }] }, { id: 12, discount_allocations: [] }], shipping_lines: [{ price: '9.90', discounted_price: '5.00' }] }
    const paid = paidOf({ channel: 'SHOPIFY', totalPrice: '130.00', shopifyMetadata: shopify, items: [{ quantity: 2, price: '50.00', externalLineItemId: '11' }, { quantity: 1, price: '30.00', externalLineItemId: '12' }] })
    expect(paid).toMatchObject({ lines: [{ value: 10000, discount: 500, paid: 9500 }, { paid: 3000 }], shipping: 500, other: 0, total: 13000, notes: [] })
  })
  it('Amazon: promotion and shipping of each line', () => {
    const line = (price: string, more: object) => ({ quantity: 2, price, amazonMetadata: { ItemPrice: { Amount: '100.00' }, ...more } })
    expect(paidOf({ channel: 'AMAZON', totalPrice: 95, items: [line('50.00', { PromotionDiscount: { Amount: '10.00' }, ShippingPrice: { Amount: '7.00' }, ShippingDiscount: { Amount: '2.00' } })] })).toMatchObject({ lines: [{ paid: 9000 }], shipping: 500, total: 9500, notes: [] })
  })
  it('Etsy: the shipping of the receipt; its discount has no line', () => {
    expect(paidOf({ channel: 'ETSY', totalPrice: '95.00', etsyMetadata: { money: { total_shipping_cost: { amount: 500, divisor: 100, currency: 'EUR' } } }, items: [{ quantity: 2, price: '50.00' }] })).toMatchObject({ lines: [{ paid: 9000 }], shipping: 500, total: 9500 })
  })
})

describe('🔴 every reader: an eBay line of 2 pieces for €100 is worth €100', () => {
  let ebay: any
  beforeAll(async () => { ebay = await order('EBAY', '105.90', [{ quantity: 2, price: '100.00', productId: 'test-product' }, { quantity: 1, price: '5.00' }], { purchaseDate: new Date('2026-11-02T10:00:00Z') }) })

  it('the order page and the lists: one piece, and the line', async () => {
    expect(linePrices(ebay)).toEqual([{ price: 50, lineTotal: 100 }, { price: 5, lineTotal: 5 }])
    expect((await inside(() => orderDetail(ebay.id)))!.items.map((i: any) => [i.price, i.lineTotal])).toEqual([[50, 100], [5, 5]])
  })
  it('one of the two pieces in a parcel', () => {
    expect(worthOfPieces(ebay, [{ id: ebay.items[0].id, quantity: 1 }])).toEqual([{ each: 50, all: 50 }])
    expect(worthOfPieces({ ...ebay, totalPrice: '100.00', items: [{ ...ebay.items[0], ebayMetadata: { discountAmount: 0 } }] }, [{ id: ebay.items[0].id, quantity: 2 }])).toEqual([{ each: 50, all: 100 }])
  })
  it('the customs form', async () => {
    vi.stubEnv('NEXUS_ISSUER_NAME', 'Test Issuer'); vi.stubEnv('NEXUS_ISSUER_ADDRESS', 'Test Road 1'); vi.stubEnv('NEXUS_ISSUER_CITY', 'Testville'); vi.stubEnv('NEXUS_ISSUER_POSTAL', '10000'); vi.stubEnv('NEXUS_ISSUER_COUNTRY', 'IT'); vi.stubEnv('NEXUS_ISSUER_VAT', 'IT11111111111'); vi.stubEnv('NEXUS_ISSUER_CF', '11111111111')
    const abroad = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }], { shippingAddress: { fullName: 'Test Buyer', countryCode: 'CH', city: 'Testville', line1: 'Test Street 1', postalCode: '1000' } })
    const parcel = await inside(() => (database.client as any).shipment.create({ data: { orderId: abroad.id, status: 'DRAFT', carrierCode: 'SENDCLOUD', weightGrams: 900 } })) as { id: string }
    const form = await inside(() => customsDeclarationHtml(parcel.id))
    expect(form.html).toContain('100.00')
    expect(form.html).not.toContain('200.00')
    vi.unstubAllEnvs()
  })
  it('the product list', async () => {
    const [row] = await inside(() => prisma.$queryRaw<Array<{ revenueCents: unknown; units: unknown }>>`WITH ${salesRollupCte(['test-product'], new Date('2026-11-01'), new Date('2026-11-30'))} SELECT * FROM salesq`)
    expect([Number(row.revenueCents), Number(row.units)]).toEqual([10000, 2])
  })
  it('the day sums, when the total was not read', async () => {
    const lost = await order('EBAY', '0.00', [{ quantity: 2, price: '100.00' }], { purchaseDate: new Date('2026-11-05T10:00:00Z') })
    await inside(() => refreshSalesAggregates({ from: new Date('2026-11-04T00:00:00Z'), to: new Date('2026-11-06T00:00:00Z') } as never))
    expect(await inside(() => (database.client as any).dailySalesAggregate.findFirst({ where: { sku: lost.items[0].sku } }))).toMatchObject({ unitsSold: 2, grossRevenue: new Prisma.Decimal('100') })
  })
  it('the revenue of an order without a total', () => {
    const items = [{ quantity: 2, price: '100.00' }]
    expect(computeOrderRevenue({ totalPrice: 0, channel: 'EBAY', items }).cents).toBe(10000)
    expect(computeOrderRevenue({ totalPrice: 0, channel: 'AMAZON', items }).cents).toBe(20000)
  })
})
