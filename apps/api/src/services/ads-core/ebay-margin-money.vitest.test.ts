/** What a sale leaves for ads on eBay where a listing has other money than the cost of its product (PGlite, production schema, made-up numbers). */
import { afterAll, aroundAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
import { rateGuardrail } from '../marketing/ebay-ads-write.service.js'
import { rebuildEbayListingEconomics } from './ebay-margin.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const listing = (marketplace: string, currency: string | null, price: string) => db().ebayListingIndex.create({ data: { marketplace, itemId: `lamp-${marketplace}`, title: 'lamp', price, currency, productIds: ['lamp'] } })
const row = (marketplace: string) => db().ebayListingEconomics.findFirst({ where: { itemId: `lamp-${marketplace}` } })
const limit = async (marketplace: string) => { const v = (await row(marketplace)).breakEvenAdRatePct; return v === null ? null : Number(v) }

beforeAll(async () => {
  database = await formulaDatabase()
  for (const [code, currency] of [['IT', 'EUR'], ['UK', 'GBP'], ['PL', 'PLN'], ['CZ', 'CZK']]) await db().marketplace.create({ data: { channel: 'EBAY', code, name: code, region: 'EU', currency, language: 'en' } })
  for (const [toCurrency, rate] of [['GBP', '0.85'], ['PLN', '4.3']]) await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency, rate, asOf: new Date('2026-01-01T00:00:00Z') } })
  await db().product.create({ data: { id: 'lamp', sku: 'LAMP', name: 'lamp', basePrice: 122, costPrice: '40.00' } })
}, 180_000)
afterAll(() => database?.close())
beforeEach(async () => { await db().ebayListingEconomics.deleteMany({}); await db().ebayListingIndex.deleteMany({}) })

it('🔴 the cost, and the fixed part of the fee, come off in the money of the listing', async () => {
  await listing('IT', 'EUR', '122.00'); await listing('UK', 'GBP', '100.00'); await listing('PL', 'PLN', '520.00'); await rebuildEbayListingEconomics()
  // Italy as always: 122 less 40 and 14.38. Poland: 520 zł less 172 zł and 61.31 zł. The euro amount taken as it is gave 80.74 there.
  expect([await limit('IT'), await limit('UK'), await limit('PL')]).toEqual([55.43, 54.2, 55.13])
  expect(await row('PL')).toMatchObject({ currency: 'PLN', priceCents: 52_000, cogsCents: 17_200, ebayFeesCents: 6_131, contributionMarginCents: 28_669, dataStatus: 'ESTIMATED' })
})
it('🔴 other money and the tax together: both numbers stand in the money of the listing, and the switch takes the lower one', async () => {
  for (const [code, vatRate] of [['UK', '20.00'], ['PL', '23.00']]) await db().marketplace.updateMany({ where: { code }, data: { vatRate, taxInclusive: true } })
  await listing('UK', 'GBP', '100.00'); await listing('PL', 'PLN', '520.00'); await listing('CZ', 'CZK', '3000.00')
  const both = async (marketplace: string) => { const r = await row(marketplace); return [r.breakEvenAdRatePct, r.breakEvenTodayPct, r.breakEvenWithoutTaxPct].map((x: unknown) => (x === null ? null : Number(x))) }
  try {
    // £100 with £16.67 of tax inside, less £34 and £11.80; 520 zł with 97.24 zł inside, less 172 zł and 61.31 zł.
    await rebuildEbayListingEconomics(); expect([await both('UK'), await both('PL'), await both('CZ')]).toEqual([[54.2, 54.2, 37.53], [55.13, 55.13, 36.43], [null, null, null]])
    await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'OFF', taxOutAt: new Date(), taxOutBy: 'user:test', taxOutMarkets: ['UK', 'PL', 'CZ'], taxOutRates: { UK: { pct: 20 }, PL: { pct: 23 } } } })
    await rebuildEbayListingEconomics(); expect([await both('UK'), await both('PL'), await both('CZ')]).toEqual([[37.53, 54.2, 37.53], [36.43, 55.13, 36.43], [null, null, null]])
    expect(await row('PL')).toMatchObject({ currency: 'PLN', cogsCents: 17_200, contributionMarginCents: 18_945, dataStatus: 'ESTIMATED' }); expect(await row('CZ')).toMatchObject({ dataStatus: 'MISSING_RATE' })
  } finally { await db().marketingAutomationState.deleteMany({}); await db().marketplace.updateMany({ data: { vatRate: null } }) }
})
it('a listing that does not say its money has the one of its market', async () => {
  await listing('PL', null, '520.00'); await listing('IT', null, '122.00'); await rebuildEbayListingEconomics()
  expect([await limit('PL'), await limit('IT'), (await row('PL')).currency]).toEqual([55.13, 55.43, 'PLN'])
})
it('🔴 a money without any rate: no limit, never 1:1, and the guard says why', async () => {
  await listing('CZ', 'CZK', '3000.00'); expect(await rebuildEbayListingEconomics()).toMatchObject({ listings: 1, missingRate: 1, missingCogs: 0 })
  expect(await row('CZ')).toMatchObject({ dataStatus: 'MISSING_RATE', cogsCents: null, ebayFeesCents: null, breakEvenAdRatePct: null })
  expect(rateGuardrail(12, null, 'MISSING_RATE').warning).toBe('break-even unknown (no exchange rate for the money of this listing) — margin not verified')
})
