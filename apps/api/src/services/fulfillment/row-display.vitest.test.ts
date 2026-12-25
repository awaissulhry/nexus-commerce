/**
 * Outbound v2 — row-display.ts on real SQL (PGlite, production schema and policies): the fulfilment tag, Business and
 * Prime per order, title · variant · photo per line (a variant without a photo shows its parent's), and the cost: 3
 * queries per page whatever the number of rows. Invented ids and names only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
let queries = 0
vi.mock('../../db.js', () => ({
  default: new Proxy({}, {
    get: (_target, property) => {
      const model = Reflect.get(database.client, property)
      if (!model || typeof model !== 'object') return model
      // Count every model call (findMany, …) so the test can hold the page's query budget.
      return new Proxy(model, { get: (m, method) => { const fn = Reflect.get(m, method); return typeof fn === 'function' ? (...a: unknown[]) => { queries++; return fn.apply(m, a) } : fn } })
    },
  }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const { rowDisplay, orderFlags, gramsOf, productWeightGrams } = await import('./row-display.js')

async function seed() {
  const db = database.client
  await inside(async () => {
    await db.product.create({ data: { id: 'test-parent', sku: 'TEST-PARENT', name: 'Test jacket', basePrice: '10.00', isParent: true } as never })
    await db.productImage.create({ data: { productId: 'test-parent', url: 'https://img.example.test/parent.jpg', type: 'MAIN', isPrimary: true } as never })
    await db.product.create({ data: { id: 'test-child', sku: 'TEST-CHILD', name: 'The name of before', basePrice: '10.00', parentId: 'test-parent', variantAttributes: { Size: 'L', Color: 'Black' }, weightValue: '1.2', weightUnit: 'kg' } as never })
    await db.product.create({ data: { id: 'test-own', sku: 'TEST-OWN', name: 'Test gloves', basePrice: '10.00', variantAttributes: { Color: 'Red' }, weightValue: '300', weightUnit: 'g' } as never })
    await db.productImage.create({ data: { productId: 'test-own', url: 'https://img.example.test/second.jpg', type: 'MAIN', sortOrder: 2 } as never })
    await db.productImage.create({ data: { productId: 'test-own', url: 'https://img.example.test/first.jpg', type: 'MAIN', sortOrder: 1 } as never })
    const order = (id: string, data: Record<string, unknown>) => db.order.create({ data: {
      id, channelOrderId: `TEST-${id}`, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Test buyer',
      customerEmail: `${id}@example.test`, shippingAddress: { countryCode: 'IT' }, ...data,
    } as never })
    await order('t-ebay-mcf', { channel: 'EBAY' })
    await order('t-ebay-cancelled-mcf', { channel: 'EBAY' })
    await db.mCFShipment.create({ data: { orderId: 't-ebay-mcf', amazonFulfillmentOrderId: 'TEST-MCF-1', status: 'PROCESSING' } as never })
    await db.mCFShipment.create({ data: { orderId: 't-ebay-cancelled-mcf', amazonFulfillmentOrderId: 'TEST-MCF-2', status: 'CANCELLED' } as never })
    for (let n = 0; n < 50; n++) await order(`t-many-${n}`, { channel: 'SHOPIFY' })
  })
}

describe('Outbound v2 — row display', () => {
  beforeAll(async () => {
    database = await formulaDatabase()
    await seed()
  }, 180_000)
  afterAll(async () => { await database?.close() })

  it('fulfilment tag: AFN → FBA, MFN → FBM, Amazon without a method → FBA, Shopify → Shopify, eBay → own warehouse', () => {
    expect(orderFlags({ channel: 'AMAZON', fulfillmentMethod: 'AFN' }).fulfilment).toBe('FBA')
    expect(orderFlags({ channel: 'AMAZON', fulfillmentMethod: 'MFN' }).fulfilment).toBe('FBM')
    expect(orderFlags({ channel: 'AMAZON', fulfillmentMethod: null }).fulfilment).toBe('FBA')
    expect(orderFlags({ channel: 'SHOPIFY' }).fulfilment).toBe('Shopify')
    expect(orderFlags({ channel: 'EBAY' }).fulfilment).toBe('Own warehouse')
  })

  it('Business only from Amazon IsBusinessOrder; Prime only when stored true', () => {
    expect(orderFlags({ channel: 'AMAZON', fulfillmentMethod: 'MFN', isPrime: true, amazonMetadata: { IsBusinessOrder: true } })).toEqual({ fulfilment: 'FBM', isBusinessOrder: true, isPrime: true })
    expect(orderFlags({ channel: 'AMAZON', fulfillmentMethod: 'MFN', isPrime: null, amazonMetadata: { IsBusinessOrder: false } })).toEqual({ fulfilment: 'FBM', isBusinessOrder: false, isPrime: false })
    expect(orderFlags({ channel: 'EBAY', amazonMetadata: null }).isBusinessOrder).toBe(false)
  })

  it('a live MCF request makes an eBay order MCF; a cancelled one leaves it own warehouse', async () => {
    const display = await inside(() => rowDisplay({ productIds: [], orderIds: ['t-ebay-mcf', 't-ebay-cancelled-mcf'] }))
    expect(display.flags({ id: 't-ebay-mcf', channel: 'EBAY' }).fulfilment).toBe('MCF')
    expect(display.flags({ id: 't-ebay-cancelled-mcf', channel: 'EBAY' }).fulfilment).toBe('Own warehouse')
  })

  it('lines: title · variant · first photo; a size has the name of its family; a variant without a photo shows its parent\'s; unlinked and unknown → nulls', async () => {
    const display = await inside(() => rowDisplay({ productIds: ['test-child', 'test-own', null], orderIds: [] }))
    expect(display.line('test-child')).toEqual({ title: 'Test jacket', variant: 'Black · L', thumbnailUrl: 'https://img.example.test/parent.jpg' })
    expect(display.line('test-own')).toEqual({ title: 'Test gloves', variant: 'Red', thumbnailUrl: 'https://img.example.test/first.jpg' })
    expect(display.line(null)).toEqual({ title: null, variant: null, thumbnailUrl: null })
    expect(display.line('test-unknown')).toEqual({ title: null, variant: null, thumbnailUrl: null })
  })

  it('costs 3 queries for 3 rows and for 50 rows', async () => {
    for (const n of [3, 50]) {
      const orderIds = Array.from({ length: n }, (_, i) => `t-many-${i}`)
      const productIds = Array.from({ length: n }, (_, i) => ['test-child', 'test-own', 'test-parent'][i % 3])
      queries = 0
      await inside(() => rowDisplay({ productIds, orderIds }))
      expect(queries).toBe(3)
    }
  })

  it('unit weight in grams from kg and g; none or an unknown unit → null', async () => {
    const weights = await inside(() => productWeightGrams(['test-child', 'test-own', 'test-parent']))
    expect(Object.fromEntries(weights)).toEqual({ 'test-child': 1200, 'test-own': 300, 'test-parent': null })
    expect(gramsOf(2, 'lb')).toBe(907)
    expect(gramsOf(2, 'stone')).toBeNull()
  })
})
