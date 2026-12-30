/**
 * What a discount code does to the prices of the shop (discount-prices.ts), on real SQL (PGlite) and through the page's own read of the prices:
 * which products count, a sale that runs or starts while the code works, and what falls under its floor or its cost. The clock is set.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, key) => Reflect.get(database.client, key) }) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
import { codeOnPrices, type PriceAsk } from './discount-prices.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client as any
const NOW = new Date('2026-12-28T10:00:00Z')
const gid = (n: number) => `gid://shopify/Product/${n}`
const TEN: PriceAsk = { percent: 10, amountOff: null, onEachPiece: false, freeShipping: false, minimumSum: null, minimumPieces: null, firstDay: null, lastDay: '2027-01-15' }
const on = (gids: string[] | null, over: Partial<PriceAsk> = {}) => inside(() => codeOnPrices({ accountId: 'store', currency: 'EUR', timezone: 'Europe/Rome' }, gids, { ...TEN, ...over }, NOW))

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  database = await formulaDatabase()
  await inside(async () => {
    await db().accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
    await db().marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', currency: 'EUR', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
    for (const id of ['store', 'other']) await db().channelConnection.create({ data: { id, channelType: 'SHOPIFY', accountLabel: id, externalAccountId: id, isActive: true, isPrimary: id === 'store' } })
    const product = (id: string, over: object = {}) => db().product.create({ data: { id, sku: id.toUpperCase(), name: `Test ${id}`, basePrice: '100.00', costPrice: '20.00', ...over } })
    const listed = (productId: string, shopifyId: number | null, price = '100.00', over: object = {}) => db().channelListing.create({ data: {
      productId, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: 'store', listingStatus: 'ACTIVE', isPublished: true, externalListingId: shopifyId ? String(shopifyId) : null, price, priceOverride: price, followMasterPrice: false, ...over,
    } })
    // Gloves: each colour is a product of its own in the store.
    await product('gloves', { isParent: true })
    for (const [id, colour, n] of [['gloves-red', 'Red', 41], ['gloves-blue', 'Blue', 42]] as const) { await product(id, { parentId: 'gloves', name: 'Test gloves', variantAttributes: { Color: colour, Size: 'M' } }); await listed(id, n) }
    // A helmet whose sale starts on 5 January: 100 → 70, with a typed floor of 65.
    await product('helmet', { minPrice: '65.00' })
    const helmet = await listed('helmet', 51)
    await db().priceSale.create({ data: { name: 'January', how: 'PERCENT', value: '30', firstDay: new Date('2027-01-05'), lastDay: new Date('2027-01-10'), lines: { create: [{ channelListingId: helmet.id, productId: 'helmet', sku: 'HELMET', channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: '100.00', salePrice: '70.00', state: 'PLANNED' }] } } })
    // A coat in a sale that runs until 3 January: 100 → 60.
    await product('coat')
    const coat = await listed('coat', 101, '60.00')
    await db().priceSale.create({ data: { name: 'Winter', how: 'PERCENT', value: '40', firstDay: new Date('2026-12-20'), lastDay: new Date('2027-01-03'), lines: { create: [{ channelListingId: coat.id, productId: 'coat', sku: 'COAT', channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: '100.00', salePrice: '60.00', state: 'ON' }] } } })
    // Costs nearly what it brings; under its floor today already; not for sale; in another store.
    await product('radio', { costPrice: '72.00' }); await listed('radio', 61)
    await product('visor', { minPrice: '110.00' }); await listed('visor', 71)
    await product('old', {}); await listed('old', 81, '100.00', { listingStatus: 'ENDED' })
    await product('theirs', {}); await listed('theirs', 91, '100.00', { channelConnectionId: 'other' })
  })
}, 240_000)
afterAll(async () => { vi.useRealTimers(); await database?.close() })

describe('which products a code is on', () => {
  it('everything that this store sells: not an ended listing, not the other store', async () => {
    const all = await on(null)
    expect(all.products).toBe(6)
    expect(all.examples.map((e) => e.product).join()).not.toMatch(/old|theirs/)
  })
  it('one colour that is a product of its own is only that colour; what Nexus does not know gives nothing', async () => {
    const red = await on([gid(41)])
    expect(red).toMatchObject({ products: 1, examples: [{ product: 'Test gloves, Red', sku: 'GLOVES-RED', priceCents: 10000, withCodeCents: 9000, sale: null }] })
    expect(await on([gid(999)])).toEqual({ products: 0, examples: [], free: [], underFloor: [], atALoss: 0, withoutCost: 0 })
  })
})

describe('🔴 the lowest price that the code can meet', () => {
  it('a sale that starts while the code works counts, one that starts after it does not', async () => {
    expect(await on([gid(51)])).toMatchObject({ examples: [{ priceCents: 10000, sale: { priceCents: 7000, from: '2027-01-05', until: '2027-01-10', runs: false }, withCodeCents: 6300 }], underFloor: [{ withCodeCents: 6300, floorCents: 6500, already: false }] })
    expect(await on([gid(51)], { lastDay: '2027-01-04' })).toMatchObject({ examples: [{ sale: null, withCodeCents: 9000 }], underFloor: [] })
  })
  it('🔴 a sale that is over before the first day of the code does not count; between two sales the price is the full one', async () => {
    expect(await on([gid(51)], { firstDay: '2027-01-11', lastDay: '2027-01-31' })).toMatchObject({ examples: [{ priceCents: 10000, sale: null, withCodeCents: 9000 }], underFloor: [] })
    // Runs now until 3 January; the code starts on the 4th.
    expect(await on([gid(101)], { firstDay: '2027-01-04', lastDay: '2027-01-31' })).toMatchObject({ examples: [{ priceCents: 10000, sale: null, withCodeCents: 9000 }] })
    expect(await on([gid(101)])).toMatchObject({ examples: [{ priceCents: 10000, sale: { priceCents: 6000, runs: true }, withCodeCents: 5400 }] })
  })
  it('counts what loses money with it, and says what stands under its floor without the code too', async () => {
    expect(await on([gid(61)])).toMatchObject({ atALoss: 1 })
    expect((await on([gid(71)])).underFloor).toMatchObject([{ product: 'Test visor', already: true }])
  })
  it('free shipping lowers no price, and an amount as high as the price is named', async () => {
    expect(await on(null, { percent: null, freeShipping: true })).toMatchObject({ underFloor: [], free: [], atALoss: 0 })
    expect((await on([gid(41)], { percent: null, amountOff: 100 })).free).toEqual([{ product: 'Test gloves, Red', priceCents: 10000 }])
  })
})
