/**
 * The takings of a day are complete, or they say what is missing (25 December 2026). Before, an order of the own shop stood in
 * the file only when somebody had marked its buyer as private: the webhook of the shop never does, so the file was empty and said
 * nothing. The other way round, orders from the bin, from Switzerland (with 22 % VAT) and dollars (as euros) were inside.
 *
 * Every order here is 122.00 with 22 % VAT = 100.00 + 22.00. Real PostgreSQL (PGlite), no real names.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, paperShop, TEST_ISSUER } from '../test-support/paper-shop.js'
import { generateCorrispettiviDaily } from './corrispettivi.service.js'
import { taxFile } from './insights/tab-files.js'
import { takingsByDay } from './insights/takings.js'

const db = () => database.client as any
const { order } = paperShop(db)
const DAY = '2026-11-20'
const PRIVATE = { fiscalKind: 'B2C', partitaIva: null }
const ITALY = { country_code: 'IT', zip: '40100', city: 'Testville' }
const sold = (number: string, more: object = {}, channel = 'SHOPIFY') => order(channel, '122.00', [{ quantity: 1, price: '122.00' }], { channelOrderId: number, marketplace: null, ...NOT_MARKED, shippingAddress: ITALY, purchaseDate: new Date(`${DAY}T10:00:00Z`), ...more })
const period = { firstDay: DAY, lastDay: DAY, from: new Date('2026-11-19T23:00:00Z'), to: new Date('2026-11-20T23:00:00Z'), timeZone: 'Europe/Rome' }

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  await sold('IN-MARKED', PRIVATE)
  await sold('IN-NOBODY-MARKED')
  await sold('IN-TYPED', { ...PRIVATE, shippingAddress: {} }, 'MANUAL') // sold over the counter: a person marked it, and no parcel goes anywhere
  await sold('OUT-VAT-NUMBER', { partitaIva: 'IT01234567890' })
  await sold('OUT-COMPANY-NAME', { shippingAddress: { ...ITALY, company: 'Test Srl' } })
  await sold('OUT-BIN', { ...PRIVATE, deletedAt: new Date() })
  await sold('OUT-SWISS', { ...PRIVATE, shippingAddress: { country_code: 'CH', zip: '8001' } })
  await sold('OUT-DOLLARS', { ...PRIVATE, currencyCode: 'USD' })
  await sold('OUT-LIVIGNO', { shippingAddress: { country_code: 'IT', zip: '23041', city: 'Livigno' } })
  await sold('OUT-NO-COUNTRY', { shippingAddress: {} })
  await sold('OUT-PAID-BACK', { ...PRIVATE, status: 'REFUNDED' })
  await sold('NEVER', { ...PRIVATE, status: 'CANCELLED' })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

const OUTSIDE = { COMPANY: ['OUT-COMPANY-NAME', 'OUT-VAT-NUMBER'], BIN: ['OUT-BIN'], ABROAD: ['OUT-SWISS'], OTHER_MONEY: ['OUT-DOLLARS'], AREA: ['OUT-LIVIGNO'], NO_COUNTRY: ['OUT-NO-COUNTRY'], PAID_BACK: ['OUT-PAID-BACK'] }
const byWhy = (rows: Array<{ why: string; orders: Array<{ number: string }> }>) => Object.fromEntries(rows.map((r) => [r.why, r.orders.map((o) => o.number).sort()]))

describe('the file of a day', () => {
  it('🔴 holds an Italian shop order that nobody marked, and names how many of these there are', async () => {
    const day = await inside(() => generateCorrispettiviDaily(DAY))
    expect(day).toMatchObject({ orderCount: 3, grandTotal: 366, totalImponibile: 300, totalImposta: 66, notMarked: 1 })
    expect(day.xml).toContain('numeroOperazioni="3"')
  })
  it('🔴 leaves out the bin, other countries, other money, companies and Livigno, and names every one with its reason', async () => {
    const day = await inside(() => generateCorrispettiviDaily(DAY))
    expect(byWhy(day.outside)).toEqual(OUTSIDE)
    expect(day.outside.find((o) => o.why === 'OTHER_MONEY')!.orders).toEqual([{ id: expect.any(String), number: 'OUT-DOLLARS', paid: 12200, currency: 'USD' }])
  })
  it('🔴 says on top which rule made it, in Italian and English, and it stays a good XML file', async () => {
    const { xml } = await inside(() => generateCorrispettiviDaily(DAY))
    const words = xml.slice(xml.indexOf('<!--') + 4, xml.indexOf('-->'))
    expect(words).toMatch(/solo la merce/i)
    expect(words).toMatch(/the goods only/i)
    expect(words).toContain('1 in USD')
    // Two hyphens would end the words too early.
    expect(words).not.toContain('--')
    expect(xml.indexOf('<?xml')).toBe(0)
    expect(xml.match(/<!--/g)).toHaveLength(1)
  })
})

describe('the page and the list for the accountant', () => {
  it('🔴 say the same as the file, what stands outside, and what the file said before', async () => {
    const { days } = await inside(() => takingsByDay(period))
    expect(days).toHaveLength(1)
    expect(days[0].file).toMatchObject({ orders: 3, sum: 36600, notMarked: [{ number: 'IN-NOBODY-MARKED' }] })
    expect(byWhy(days[0].file.outside)).toEqual(OUTSIDE)
    // Until 25 December: the marked ones, wherever they went. A person who gave this day away must see the difference.
    expect(days[0].file.before).toEqual({ orders: 5, sum: 61000 })
  })
  it('🔴 a day that did not change says nothing of before', async () => {
    await sold('OTHER-DAY', { ...PRIVATE, purchaseDate: new Date('2026-11-18T10:00:00Z') })
    const { days } = await inside(() => takingsByDay({ ...period, firstDay: '2026-11-18', lastDay: '2026-11-18', from: new Date('2026-11-17T23:00:00Z'), to: new Date('2026-11-18T23:00:00Z') }))
    expect(days[0].file).toMatchObject({ orders: 1, sum: 12200, before: null, outside: [], notMarked: [] })
  })
  it('🔴 the file by day has one line for each order outside, with the reason', async () => {
    const { body } = await inside(() => taxFile({ period, filter: { channels: [], markets: [], brands: [] }, fresh: true } as never, 'takings'))
    expect(body).toContain(`${DAY},In the file of the day,3,22,300.00,66.00,366.00,`)
    expect(body).toContain('1 of them: nobody marked this buyer')
    expect(body).toContain(`${DAY},Not in the file: goes to another country,1,,,,122.00,OUT-SWISS: 122.00 EUR`)
    expect(body).toMatch(/OUT-DOLLARS: 122\.00 USD/)
    expect(body).toContain('by the earlier rule this day said 610.00')
  })
  it('🔴 eBay stands by the same rule: Livigno and a company that nobody marked are in no sum to type', async () => {
    await sold('EBAY-HOME', { marketplace: 'EBAY-GLOBAL' }, 'EBAY')
    await sold('EBAY-LIVIGNO', { marketplace: 'EBAY-GLOBAL', shippingAddress: { countryCode: 'IT', postalCode: '23041', city: 'Livigno' } }, 'EBAY')
    await sold('EBAY-COMPANY', { marketplace: 'EBAY-GLOBAL', partitaIva: 'IT01234567890' }, 'EBAY')
    const { days, apart } = await inside(() => takingsByDay(period))
    expect(days[0].ebay).toMatchObject({ orders: 1, sum: 12200, toCheck: ['EBAY-LIVIGNO'] })
    expect(apart).toEqual({ companies: 1, abroad: 0 })
  })
})
