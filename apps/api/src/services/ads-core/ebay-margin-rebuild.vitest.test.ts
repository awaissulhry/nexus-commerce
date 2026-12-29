/** The nightly rebuild of what a sale leaves for ads on eBay (PGlite, production schema). */
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** Another run that writes the same row first: what the database says to the second one, `times` in a row. */
const race = vi.hoisted(() => ({ times: 0, code: 'P2002', first: async (_data: object): Promise<void> => {} }))
vi.mock('../../db.js', () => ({
  default: new Proxy({}, {
    get: (_t, p) => (p === 'ebayListingEconomics' && race.times
      ? { upsert: async (a: { create: object }) => { if (race.times) { race.times--; await race.first(a.create); throw Object.assign(new Error('Unique constraint failed'), { code: race.code }) } return (database.client as any).ebayListingEconomics.upsert(a) } }
      : Reflect.get(database.client, p)),
  }),
}))
import { knownCostCents, rebuildEbayListingEconomics } from './ebay-margin.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const product = (id: string, o: object = {}) => db().product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, ...o } })
const listing = (itemId: string, productId: string | null, o: object = {}) => db().ebayListingIndex.create({ data: { marketplace: 'IT', itemId, title: itemId, price: '122.00', currency: 'EUR', productIds: productId ? [productId] : [], ...o } })
const row = (itemId: string) => db().ebayListingEconomics.findFirst({ where: { itemId } })

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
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
    expect(await row('l-free')).toMatchObject({ dataStatus: 'MISSING_COGS', cogsCents: 0, breakEvenAdRatePct: null, breakEvenTodayPct: null, breakEvenWithoutTaxPct: null })
    for (const item of ['l-stocked', 'l-known']) expect(Number((await row(item)).breakEvenAdRatePct)).toBeCloseTo(55.43, 2)
  })
})

describe('two runs at once, for a listing that has no row yet', () => {
  const lamp = async () => { await product('lamp', { costPrice: '40.00' }); await listing('l-lamp', 'lamp') }
  it('🔴 the other one made the row first: this one writes into it, and does not end', async () => {
    await lamp()
    race.times = 1; race.first = async (row) => { await db().ebayListingEconomics.create({ data: { ...row, breakEvenAdRatePct: '1.00' } }) }
    expect(await rebuildEbayListingEconomics()).toMatchObject({ listings: 1, estimated: 1 })
    expect(race.times).toBe(0); expect(Number((await row('l-lamp')).breakEvenAdRatePct)).toBeCloseTo(55.43, 2); expect(await db().ebayListingEconomics.count()).toBe(1)
  })
  it('it tries once more, not for ever; and any other error is told at once', async () => {
    await lamp(); race.first = async () => {}
    for (const [code, left] of [['P2002', 1], ['P2003', 2]] as const) {
      race.times = 3; race.code = code
      try { await expect(rebuildEbayListingEconomics()).rejects.toMatchObject({ code }); expect(race.times).toBe(left) } finally { race.times = 0; race.code = 'P2002' }
    }
  })
})
