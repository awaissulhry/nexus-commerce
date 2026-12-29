/**
 * No invoice number is missing in the list for the accountant (27 December 2026). It held the orders of a marked company only, so a
 * reader saw 00002 and 00006, and nobody said what 00001 or 00003 was. Now every number of the days stands there, with who buys
 * and with a word when the same sale stands in the takings too, so that nobody counts it twice.
 *
 * Every order is 122.00 with 22 % VAT = 100.00 + 22.00. Real PostgreSQL (PGlite), no real names.
 */
import JSZip from 'jszip'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, paperShop, TEST_ISSUER } from '../../test-support/paper-shop.js'
import { taxFile } from '../insights/tab-files.js'
import { taxTab } from '../insights/tabs.js'
import { takingsByDay } from '../insights/takings.js'
import { taxPack } from '../insights/tax-pack.js'
import { periodOf } from './period.js'

const db = () => database.client as any
const { order } = paperShop(db)
const HOME = { fullName: 'Prova Uno', addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '40100', countryCode: 'IT' }
const PRIVATE = { fiscalKind: 'B2C', partitaIva: null }
/** Sold and numbered on 5 October 2026, one number after the other. */
let n = 0
const numbered = async (channel: string, more: object) => {
  const { id } = await order(channel, '122.00', [{ quantity: 1, price: '122.00' }], { marketplace: null, shippingAddress: HOME, purchaseDate: new Date('2026-10-05T10:00:00Z'), ...more })
  n += 1
  await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: n, invoiceNumber: `0000${n}/2026`, issuedAt: new Date(`2026-10-05T11:0${n}:00Z`) } }))
}
const asked = () => ({ period: periodOf({ key: 'custom', first: '2026-10-01', last: '2026-10-31', compare: 'none' }, 'Europe/Rome', new Date('2026-12-10T10:00:00Z')), filter: { channels: [], markets: [], brands: [] }, fresh: true }) as never

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  await numbered('SHOPIFY', PRIVATE)
  await numbered('SHOPIFY', {})
  await numbered('SHOPIFY', NOT_MARKED)
  await numbered('EBAY', { ...PRIVATE, marketplace: 'EBAY-GLOBAL' })
  await numbered('AMAZON', { ...NOT_MARKED, marketplace: 'IT' })
  await numbered('SHOPIFY', { ...NOT_MARKED, partitaIva: 'IT01234567890' })
  await numbered('SHOPIFY', { ...NOT_MARKED, shippingAddress: { ...HOME, company: 'Prova Srl' } })
  await numbered('SHOPIFY', { ...PRIVATE, status: 'CANCELLED' })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

const LIST = [
  ['00001/2026', 'PRIVATE', 'FILE'], ['00002/2026', 'COMPANY', null], ['00003/2026', 'NOT_MARKED', 'FILE'], ['00004/2026', 'PRIVATE', 'EBAY'], ['00005/2026', 'NOT_MARKED', null],
  ['00006/2026', 'COMPANY', null], ['00007/2026', 'COMPANY', null], ['00008/2026', 'PRIVATE', null],
]

describe('the invoices of some days', () => {
  it('🔴 hold every number, who buys, and whether the sale stands in the takings too', async () => {
    const tax = await inside(() => taxTab(asked()))
    expect(tax.invoices.map((i) => [i.number, i.buyer, i.takings]).sort()).toEqual(LIST)
    expect(tax.invoices.every((i) => i.net === 10_000 && i.vat === 2_200)).toBe(true)
    expect(tax.papers.find((p) => p.file === 'invoices')).toMatchObject({ name: 'Invoices', what: '8' })
  })
  it('🔴 "a company" means the same here and in the takings: no sale is a company there and private here, and the marked sales stand in the file', async () => {
    const [day] = (await inside(() => takingsByDay({ firstDay: '2026-10-05', lastDay: '2026-10-05', from: new Date('2026-10-04T22:00:00Z'), to: new Date('2026-10-05T22:00:00Z'), timeZone: 'Europe/Rome' }))).days
    expect([day.file.orders, day.file.outside.find((o) => o.why === 'COMPANY')!.orders.length, day.ebay.withInvoice.orders]).toEqual([2, 3, 1])
  })
  it('🔴 the file for a spreadsheet says it in words', async () => {
    const { body } = await inside(() => taxFile(asked(), 'invoices'))
    expect(body.split('\r\n')[0]).toContain('Number,Day,Buyer,Who buys,Country,VAT number,Currency,Without VAT,VAT,State,In the takings too')
    // A number from before kept no name with it: the list has the name of the order.
    expect(body).toContain('00001/2026,2026-10-05,Test Company,Private,IT,,EUR,100.00,22.00,Not sent,yes: in the file of the day')
    expect(body).toMatch(/00002\/2026,.*,Company,.*,no\r\n/)
    expect(body).toMatch(/00003\/2026,.*,Not marked,.*,yes: in the file of the day\r\n/)
    expect(body).toMatch(/00004\/2026,.*,Private,.*,"?perhaps: eBay, if you added its sums by hand"?\r\n/)
  })
  it('🔴 the ZIP has the paper of every number, and the read-me says it in one line, not one for each', async () => {
    const zip = await JSZip.loadAsync((await inside(() => taxPack(asked()))).content)
    const names = Object.keys(zip.files)
    for (let i = 1; i <= 8; i++) expect(names).toContain(`invoices/0000${i}-2026.html`)
    expect(names).toContain('invoices_2026-10-01_2026-10-31.csv')
    const words = await zip.file('read-me.txt')!.async('string')
    expect(words).toContain('- 5 of the 8 invoices are for private buyers, or for buyers that nobody marked. 3 of these sales can stand in the takings too: the list of invoices names them. Count them once.')
    expect(words.split('\r\n').filter((l) => l.includes('no XML') && l.includes('private person'))).toHaveLength(1)
    expect(words).toMatch(/Invoices 00001\/2026, .*00008\/2026: no XML\./)
  })
})
