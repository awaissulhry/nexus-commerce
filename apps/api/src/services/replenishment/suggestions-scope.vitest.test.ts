/**
 * The suggestions of some products are those of the whole read, field by field (computeReplenishmentSuggestions `only`). The
 * supply statuses of a window, of the rows on the screen and of every recheck after a stock change rest on it.
 *
 * Real SQL (PGlite with the production schema).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client as object, property) }) }))

const { CANONICAL_SUGGESTION_PARAMS, computeReplenishmentSuggestions } = await import('./suggestions.service.js')
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const read = (only?: Parameters<typeof computeReplenishmentSuggestions>[1], params: Parameters<typeof computeReplenishmentSuggestions>[0] = CANONICAL_SUGGESTION_PARAMS) => inside(() => computeReplenishmentSuggestions({ ...params }, only))
type Suggestion = Awaited<ReturnType<typeof read>>['suggestions'][number]

const DAY = 86_400_000
const day = (n: number) => new Date(new Date(Date.now() + n * DAY).toISOString().slice(0, 10))
const id: Record<string, string> = {}
const SIZES = ['M', 'L', 'XL', 'SINGLE', 'AMAZON', 'STANDIN', 'QUIET']
/** The freight share needs everything the supplier sends: the one thing a part does not have. */
const withoutFreight = (s: Suggestion) => { const { freightCostPerUnitCents: _f, landedCostPerUnitCents: _l, ...rest } = s as Suggestion & { freightCostPerUnitCents?: unknown; landedCostPerUnitCents?: unknown }; return rest }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const product = async (key: string, data: object = {}) => { id[key] = (await db.product.create({ data: { sku: `SCOPE-${key}`, name: `Scope ${key}`, basePrice: '50', costPrice: '20', dimLength: 40, dimWidth: 30, dimHeight: 10, dimUnit: 'cm', weightValue: 1, weightUnit: 'kg', ...data } as never })).id }
    await product('FAMILY', { isParent: true })
    for (const size of ['M', 'L', 'XL']) await product(size, { parentId: id.FAMILY, productType: 'JACKET' })
    for (const key of ['SINGLE', 'STANDIN', 'QUIET']) await product(key)
    await product('AMAZON', { fulfillmentChannel: 'FBA' })

    const place = async (type: string, code: string) => (await db.stockLocation.create({ data: { type, code, name: code, servesMarketplaces: ['IT'] } as never })).id
    const own = await place('WAREHOUSE', 'IT-MAIN'), fba = await place('AMAZON_FBA', 'AMAZON-EU-FBA')
    const stock = (key: string, locationId: string, quantity: number, reserved = 0) => db.stockLevel.create({ data: { productId: id[key]!, locationId, quantity, reserved, available: quantity - reserved } as never })
    await stock('M', own, 4, 2); await stock('L', own, 60); await stock('XL', own, 0); await stock('SINGLE', own, 9); await stock('AMAZON', own, 30); await stock('AMAZON', fba, 3); await stock('STANDIN', own, 15); await stock('QUIET', own, 3)

    const supplier = async (name: string, leadTimeDays: number) => (await db.supplier.create({ data: { name, leadTimeDays } as never })).id
    const euro = await supplier('Scope Euro', 21), dollar = await supplier('Scope Dollar', 45)
    await db.fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: '1.10', asOf: day(-1) } as never })
    for (const key of ['M', 'L', 'XL', 'SINGLE']) {
      await db.replenishmentRule.create({ data: { productId: id[key]!, preferredSupplierId: euro, ...(key === 'L' ? { reorderPoint: 70 } : {}) } as never })
      await db.supplierProduct.create({ data: { supplierId: euro, productId: id[key]!, costCents: 1_900, moq: 12, casePack: 6 } as never })
    }
    await db.replenishmentRule.create({ data: { productId: id.STANDIN!, preferredSupplierId: dollar } as never })
    await db.supplierProduct.create({ data: { supplierId: dollar, productId: id.STANDIN!, costCents: 2_500, currencyCode: 'USD', leadTimeDaysOverride: 60 } as never })
    await db.supplierShippingProfile.create({ data: { supplierId: euro, mode: 'SEA_LCL', costPerCbmCents: 9_000 } as never })

    const sold = async (key: string, channel: string, marketplace: string, units: (d: number) => number) => {
      for (let d = 1; d <= 29; d++) { const n = units(d); if (n) await db.dailySalesAggregate.create({ data: { sku: `SCOPE-${key}`, channel, marketplace, day: day(-d), unitsSold: n } as never }) }
    }
    await sold('M', 'AMAZON', 'IT', (d) => d % 3); await sold('M', 'EBAY', 'DE', (d) => (d % 5 ? 0 : 2)); await sold('L', 'EBAY', 'IT', () => 1); await sold('XL', 'SHOPIFY', 'GLOBAL', (d) => (d > 10 ? 1 : 0))
    await sold('SINGLE', 'AMAZON', 'IT', (d) => d % 2); await sold('AMAZON', 'AMAZON', 'IT', () => 2); await sold('STANDIN', 'EBAY', 'IT', (d) => (d < 12 ? 3 : 1))
    // Black M was out for a week; its stand-in sold in its place.
    await db.productSubstitution.create({ data: { primaryProductId: id.M!, substituteProductId: id.STANDIN!, substitutionFraction: '0.5' } as never })
    await db.stockoutEvent.create({ data: { productId: id.M!, sku: 'SCOPE-M', startedAt: day(-11), endedAt: day(-4), detectedBy: 'movement', velocityAtStart: '1' } as never })
    for (let d = 0; d < 40; d++) await db.replenishmentForecast.create({ data: { sku: 'SCOPE-L', channel: 'EBAY', marketplace: 'IT', horizonDay: day(d), forecastUnits: '1.5', lower80: '1', upper80: '2', model: 'HOLT_WINTERS_V1' } as never })
    await db.retailEvent.create({ data: { name: 'Scope sale', startDate: day(15), endDate: day(18), expectedLift: '2', productType: 'JACKET', prepLeadTimeDays: 5 } as never })
    await db.inboundShipment.create({ data: { type: 'SUPPLIER', status: 'IN_TRANSIT', expectedAt: day(5), items: { create: [{ productId: id.XL, sku: 'SCOPE-XL', quantityExpected: 10 }] } } as never })
    await db.purchaseOrder.create({ data: { poNumber: 'SCOPE-PO', status: 'SUBMITTED', supplierId: euro, expectedDeliveryDate: day(12), items: { create: [{ productId: id.SINGLE, sku: 'SCOPE-SINGLE', quantityOrdered: 24, unitCostCents: 1_900 }] } } as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('the suggestions of some products are those of the whole read', () => {
  let all: Suggestion[]
  beforeAll(async () => { all = (await read()).suggestions })
  const of = (keys: string[]) => all.filter((s) => keys.some((k) => s.productId === id[k])).map(withoutFreight)
  const bySku = <T extends { sku: string }>(rows: T[]) => [...rows].sort((a, b) => a.sku.localeCompare(b.sku))

  it('the shop of this test has what a suggestion can depend on', () => {
    expect(all).toHaveLength(SIZES.length)
    const s = Object.fromEntries(all.map((x) => [x.sku.slice(6), x])) as Record<string, any>
    expect(s.STANDIN.substitutionAdjustedDelta).not.toBe(0)
    expect(s.M.substitutionAdjustedDelta).not.toBe(0)
    expect(s.STANDIN.fxRateUsed).toBe(1.1)
    expect(s.M.freightCostPerUnitCents).toBeGreaterThan(0)
    expect(s.XL.totalOpenInbound).toBe(10)
    expect(s.SINGLE.totalOnOrder).toBe(24)
    expect(all.some((x) => x.needsReorder)).toBe(true)
    expect(s.L.forecastSource).not.toBe(s.SINGLE.forecastSource)
  })

  it.each(SIZES)('%s alone', async (key) => {
    expect((await read({ productIds: [id[key]!] })).suggestions.map(withoutFreight)).toEqual(of([key]))
  }, 30_000)

  it('several, a family with one more, and all of them by name', async () => {
    expect(bySku((await read({ productIds: [id.L!, id.AMAZON!, id.QUIET!] })).suggestions.map(withoutFreight))).toEqual(bySku(of(['L', 'AMAZON', 'QUIET'])))
    expect(bySku((await read({ parentIds: [id.FAMILY!], productIds: [id.SINGLE!] })).suggestions.map(withoutFreight))).toEqual(bySku(of(['M', 'L', 'XL', 'SINGLE'])))
    expect((await read({ productIds: SIZES.map((k) => id[k]!) })).suggestions.map(withoutFreight)).toEqual(all.map(withoutFreight))
  }, 30_000)

  it('also by the sales of the days alone, with more asked for', async () => {
    const what = { window: 14, recBasis: 'period' as const, upliftPct: 25, channelFilter: 'AMAZON', marketplaceFilter: 'IT' }
    const whole = (await read(null, what)).suggestions
    for (const key of SIZES) expect((await read({ productIds: [id[key]!] }, what)).suggestions.map(withoutFreight)).toEqual(whole.filter((s) => s.productId === id[key]).map(withoutFreight))
  }, 60_000)

  it('a part is never stored, and nobody asked for is nobody answered', async () => {
    const part = await read({ productIds: [id.M!] })
    expect(part.recommendationInputs).toEqual([])
    expect(part.containerFill).toEqual([])
    expect((await read({ productIds: [] })).suggestions).toEqual([])
    expect((await read({ productIds: ['nobody', id.FAMILY!] })).suggestions).toEqual([])
  })
})
