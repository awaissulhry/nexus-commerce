/** The nightly rebuild of what a sale leaves for ads on eBay (PGlite, production schema). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
import { knownCostCents, rebuildEbayListingEconomics } from './ebay-margin.js'

const db = () => database.client as any
const product = (id: string, o: object = {}) => db().product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, ...o } })
const listing = (itemId: string, productId: string | null, o: object = {}) => db().ebayListingIndex.create({ data: { marketplace: 'IT', itemId, title: itemId, price: '122.00', currency: 'EUR', productIds: productId ? [productId] : [], ...o } })
const row = (itemId: string) => db().ebayListingEconomics.findFirst({ where: { itemId } })

beforeAll(async () => { database = await formulaDatabase() }, 60_000)
afterAll(() => database?.close())
beforeEach(async () => { await db().ebayListingEconomics.deleteMany({}); await db().ebayListingIndex.deleteMany({}); await db().product.deleteMany({}) })

describe('the cost of a product', () => {
  it('its cost price, else the average of its stock; 0 is a missing cost', () => {
    expect(knownCostCents({ costPrice: '40.00', weightedAvgCostCents: 3_000 })).toBe(4_000)
    expect(knownCostCents({ costPrice: '0.00', weightedAvgCostCents: 3_000 })).toBe(3_000)
    expect(knownCostCents({ costPrice: null, weightedAvgCostCents: 3_000 })).toBe(3_000)
    for (const p of [null, { costPrice: null, weightedAvgCostCents: null }, { costPrice: '0', weightedAvgCostCents: 0 }]) expect(knownCostCents(p)).toBeNull()
  })
  it('a listing whose product costs 0 has no limit: it does not read as "88 % is left for ads"', async () => {
    await product('free', { costPrice: '0.00' }); await product('stocked', { costPrice: '0.00', weightedAvgCostCents: 4_000 }); await product('known', { costPrice: '40.00' })
    await listing('l-free', 'free'); await listing('l-stocked', 'stocked'); await listing('l-known', 'known')
    await rebuildEbayListingEconomics()
    expect(await row('l-free')).toMatchObject({ dataStatus: 'MISSING_COGS', cogsCents: null, breakEvenAdRatePct: null })
    for (const item of ['l-stocked', 'l-known']) expect(Number((await row(item)).breakEvenAdRatePct)).toBeCloseTo(55.43, 2)
  })
})
