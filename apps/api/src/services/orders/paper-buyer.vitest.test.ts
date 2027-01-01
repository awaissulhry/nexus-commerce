/**
 * Who buys, on every paper for the tax office. Until 24 December 2026 an eBay order said the buyer's nickname as the name, no
 * street and a made-up mail address, and an XML said "N/A" for what it did not know. Real PostgreSQL (PGlite), no real names.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, paperShop, TEST_ISSUER, words, type TestLine } from '../../test-support/paper-shop.js'
import { assignCreditNoteNumber } from '../credit-note.service.js'
import { customsDeclarationHtml } from '../customs-declaration.service.js'
import { saveOrderTaxData } from '../customers/tax-data.js'
import { taxPapers } from '../numbers/tax.js'

const db = () => database.client as any
const { order, refund, htmlOf, xmlOf, creditOf, invoicesOf, make } = paperShop(db)
const LINE: TestLine[] = [{ sku: 'TEST-JACKET-M', quantity: 1, price: '122.00' }]
/** The block "Cliente" of the page, as lines of words. */
const buyerOn = (html: string) => html.slice(html.indexOf('<h2>Cliente'), html.indexOf('<h2>Dettaglio')).split(/<\/?div>/).map((l) => l.replace(/<[^>]+>/g, '').trim()).filter((l) => l && l !== 'Cliente')

type Channel = [name: string, order: { channel: string; customerName: string; customerEmail: string; shippingAddress: object; marketplace?: string; shopifyMetadata?: object; ebayMetadata?: object }]
const CHANNELS: Channel[] = [
  ['eBay: the nickname is no name', { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', customerName: 'fast_rider_77', customerEmail: 'fast_rider_77@buyer.ebay.invalid', ebayMetadata: { buyer: { username: 'fast_rider_77' } }, shippingAddress: { fullName: 'Prova Uno', addressLine1: 'Via Prova 1', city: 'Testville', stateOrProvince: 'TS', postalCode: '10000', countryCode: 'IT' } }],
  ['Etsy', { channel: 'ETSY', customerName: 'Prova Uno', customerEmail: '', shippingAddress: { name: 'Prova Uno', street: 'Via Prova 1', street2: null, city: 'Testville', state: 'TS', postalCode: '10000', country: 'IT' } }],
  ['shop: the billing address, not the parcel\'s', { channel: 'SHOPIFY', customerName: 'guest@example.test', customerEmail: 'guest@example.test', shippingAddress: { name: 'Somebody Else', address1: 'Via Altra 9', city: 'Elsewhere', zip: '20000', country_code: 'IT' }, shopifyMetadata: { billing_address: { first_name: 'Prova', last_name: 'Uno', address1: 'Via Prova 1', city: 'Testville', province_code: 'TS', zip: '10000', country: 'Italy', country_code: 'IT' } } }],
  ['shop: without a billing address the parcel\'s', { channel: 'SHOPIFY', customerName: 'Shopify customer', customerEmail: '', shippingAddress: { name: 'Prova Uno', address1: 'Via Prova 1', city: 'Testville', zip: '10000', country: 'Italy', country_code: 'IT' } }],
  ['typed in', { channel: 'MANUAL', customerName: 'Prova Uno', customerEmail: 'uno@example.test', shippingAddress: { address1: 'Via Prova 1', city: 'Testville', zip: '10000', country_code: 'IT' } }],
  ['Amazon, when it says the name', { channel: 'AMAZON', customerName: 'Prova Uno', customerEmail: 'abc123@marketplace.amazon.it', shippingAddress: { Name: 'Prova Uno', AddressLine1: 'Via Prova 1', City: 'Testville', PostalCode: '10000', CountryCode: 'IT' } }],
]

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

describe('name, street and mail, for every channel', () => {
  it.each(CHANNELS)('🔴 %s', async (_name, more) => {
    const { id } = await order(more.channel, '122.00', LINE, { marketplace: 'IT', fiscalKind: 'B2B', partitaIva: 'IT01234567890', ...more })
    const draft = buyerOn((await htmlOf(id)).html)
    expect(draft.slice(0, 3)).toEqual(['Prova Uno', 'Via Prova 1', '10000 Testville (IT)'])
    await make(id)
    const { html } = await htmlOf(id)
    expect(buyerOn(html)).toEqual(draft)
    expect(html).not.toMatch(/fast_rider|\.invalid|marketplace\.amazon|Somebody Else|Shopify customer/)
    const back = (await refund(id, 6100)).id
    await inside(() => assignCreditNoteNumber(back))
    for (const { xml } of [await xmlOf(id), await creditOf(back)]) {
      const buyer = xml.slice(xml.indexOf('<CessionarioCommittente>'), xml.indexOf('</CessionarioCommittente>'))
      expect([words(buyer, 'Denominazione'), words(buyer, 'Indirizzo'), words(buyer, 'CAP'), words(buyer, 'Comune'), words(buyer, 'Nazione')]).toEqual([['Prova Uno'], ['Via Prova 1'], ['10000'], ['Testville'], ['IT']])
      expect(buyer).not.toMatch(/N\/A|>XX</)
    }
  })
  it('a real mail address is printed', async () => {
    const { id } = await order('MANUAL', '122.00', LINE, { ...NOT_MARKED, customerName: 'Prova Uno', customerEmail: 'uno@example.test' })
    expect(buyerOn((await htmlOf(id)).html)).toContain('uno@example.test')
  })
  it('🔴 a company stands with its own name first', async () => {
    const { id } = await order('SHOPIFY', '122.00', LINE, { customerName: 'Prova Uno', shopifyMetadata: { billing_address: { name: 'Prova Uno', company: 'Prova Moto Srl', address1: 'Via Prova 1', city: 'Testville', zip: '10000', country_code: 'IT' } } })
    expect(buyerOn((await htmlOf(id)).html)[0]).toBe('Prova Moto Srl')
  })
  it('🔴 an address changed for the parcel does not move the invoice', async () => {
    const { id } = await order('EBAY', '122.00', LINE, { ...CHANNELS[0][1], ...NOT_MARKED, shippingAddressOverride: { name: 'Neighbour', addressLine1: 'Via Vicina 2', city: 'Nearby', postalCode: '30000', countryCode: 'IT' } })
    expect(buyerOn((await htmlOf(id)).html).slice(0, 2)).toEqual(['Prova Uno', 'Via Prova 1'])
  })
  it('🔴 letters that the electronic invoice does not know are written with the ones it knows; the page keeps them', async () => {
    const { id } = await order('ETSY', '122.00', LINE, { customerName: 'x', shippingAddress: { name: 'Łukasz Żółć – Moto’s', street: 'Via Città 1', city: 'Forlì', postalCode: '10000', country: 'IT' } })
    await make(id)
    expect(buyerOn((await htmlOf(id)).html)[0]).toBe('Łukasz Żółć – Moto’s')
    const { xml } = await xmlOf(id)
    expect([words(xml, 'Denominazione').at(-1), words(xml, 'Indirizzo').at(-1), words(xml, 'Comune').at(-1)]).toEqual(['Lukasz Zólc - Moto&apos;s', 'Via Città 1', 'Forlì'])
  })
})

describe('when nobody knows the name', () => {
  const nameless: Channel[] = [
    ['Amazon', { channel: 'AMAZON', customerName: 'Amazon customer', customerEmail: '', shippingAddress: { City: 'Testville', PostalCode: '10000', CountryCode: 'IT' } }],
    ['eBay without a full name', { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', customerName: 'fast_rider_77', customerEmail: 'fast_rider_77@buyer.ebay.invalid', ebayMetadata: { buyer: { username: 'fast_rider_77' } }, shippingAddress: { addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '10000', countryCode: 'IT' } }],
    ['a shop guest', { channel: 'SHOPIFY', customerName: 'guest@example.test', customerEmail: 'guest@example.test', shippingAddress: { country_code: 'IT' } }],
  ]
  it.each(nameless)('🔴 %s: no number, the draft says it, and a person can type the buyer', async (_name, more) => {
    const { id } = await order(more.channel, '122.00', LINE, { ...NOT_MARKED, marketplace: 'IT', ...more })
    await expect(make(id)).rejects.toThrow(/name.*No number was taken/)
    expect(await invoicesOf(id)).toEqual([])
    const draft = await htmlOf(id)
    expect(draft.html).toContain('Nome del cliente non noto')
    expect(draft.html).not.toMatch(/fast_rider|Amazon customer|<strong>guest@/)
    const typed = { name: 'Prova Due', street: 'Via Scritta 2', postalCode: '40000', city: 'Typedtown', country: 'IT' }
    expect(await inside(() => saveOrderTaxData(id, { buyer: typed }, 'user-1'))).toMatchObject({ status: 200 })
    await make(id)
    expect(buyerOn((await htmlOf(id)).html).slice(0, 3)).toEqual(['Prova Due', 'Via Scritta 2', '40000 Typedtown (IT)'])
  })
  it('🔴 a company needs its whole address before a number is taken: the electronic invoice cannot be made without', async () => {
    const { id } = await order('MANUAL', '122.00', LINE, { customerName: 'Prova Moto Srl', shippingAddress: { city: 'Testville', country_code: 'IT' } })
    await expect(make(id)).rejects.toThrow(/street and postcode.*No number was taken/)
  })
})

describe('typed by a person', () => {
  const typed = { name: 'Prova Due', street: 'Via Scritta 2', postalCode: '40000', city: 'Typedtown', country: 'IT' }
  const amazon = () => order('AMAZON', '122.00', LINE, { ...NOT_MARKED, customerName: 'Amazon customer', customerEmail: '', shippingAddress: { City: 'Testville', PostalCode: '10000', CountryCode: 'IT' } })
  const save = (id: string, buyer: unknown) => inside(() => saveOrderTaxData(id, { buyer }, 'user-1')) as Promise<{ status: number; body: { field?: string; error?: string } }>
  it('🔴 what is missing is said by its field, and nothing is saved', async () => {
    const { id } = await amazon()
    for (const [field, value] of [['name', ' '], ['street', ''], ['postalCode', '12'], ['city', ''], ['country', 'Italy']] as const) expect(await save(id, { ...typed, [field]: value })).toMatchObject({ status: 400, body: { field } })
    expect((await inside(() => db().order.findUnique({ where: { id }, select: { invoiceBuyer: true } }))).invoiceBuyer).toBeNull()
  })
  it('🔴 only this order takes it; who buys and what they owe in tax stay as they were', async () => {
    const [one, two] = [await amazon(), await amazon()]
    await save(one.id, typed)
    const row = (id: string) => inside(() => db().order.findUnique({ where: { id }, select: { invoiceBuyer: true, fiscalKind: true, partitaIva: true, customerName: true } }))
    expect(await row(one.id)).toEqual({ invoiceBuyer: typed, fiscalKind: null, partitaIva: null, customerName: 'Amazon customer' })
    expect((await row(two.id)).invoiceBuyer).toBeNull()
  })
  it('🔴 a paper with a number keeps its buyer, whatever happens to the order; and nobody can type another one', async () => {
    const { id } = await amazon()
    await save(id, typed)
    await make(id)
    const before = (await htmlOf(id)).html
    expect(await save(id, { ...typed, name: 'Prova Tre' })).toMatchObject({ status: 409 })
    await inside(() => db().order.update({ where: { id }, data: { invoiceBuyer: { ...typed, name: 'Prova Tre' }, customerName: 'Prova Tre', shippingAddress: { Name: 'Prova Tre' } } }))
    expect((await htmlOf(id)).html).toBe(before)
  })
  it('🔴 it is in no answer that does not ask for it, and in no log of changes', async () => {
    const { id } = await amazon()
    await save(id, typed)
    await make(id)
    const whole = await inside(() => db().order.findUnique({ where: { id }, include: { items: true, fiscalInvoice: true } }))
    const list = await inside(() => db().order.findMany({ where: { id } }))
    const audit = await inside(() => db().auditLog.findMany({ where: { entityType: 'Order', entityId: id } }))
    expect(JSON.stringify([whole, list, audit])).not.toMatch(/Prova Due|Via Scritta|Typedtown/)
    expect(audit).toMatchObject([{ action: 'order.invoice-buyer', userId: 'user-1' }])
  })
})

describe('papers with a number from before', () => {
  it('🔴 stay as they were printed: nobody decided yet whether a name may change on them', async () => {
    const { id } = await order('EBAY', '122.00', LINE, { ...CHANNELS[0][1], ...NOT_MARKED, fiscalKind: 'B2C' })
    await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: 950, invoiceNumber: '00950/2026', issuedAt: new Date('2026-12-20T10:00:00Z') } }))
    const { html, lines } = await htmlOf(id)
    expect(buyerOn(html)).toEqual(['fast_rider_77', '10000 Testville (IT)', 'fast_rider_77@buyer.ebay.invalid'])
    expect(lines[0].name).toBe('TEST-JACKET-M')
  })
})

describe('the other papers', () => {
  it('🔴 customs: the name of the person the parcel goes to, never the nickname, never a made-up mail', async () => {
    const abroad = async (shippingAddress: object) => {
      const { id } = await order('EBAY', '122.00', LINE, { ...CHANNELS[0][1], ...NOT_MARKED, shippingAddress: { ...shippingAddress, addressLine1: '1 Test Road', city: 'Testham', postalCode: 'T1 1TT', countryCode: 'GB' } })
      return inside(() => db().shipment.create({ data: { orderId: id, warehouseId: 'paper-wh', carrierCode: 'MANUAL', status: 'PACKED', weightGrams: 500 } })) as Promise<{ id: string }>
    }
    await inside(() => db().warehouse.create({ data: { id: 'paper-wh', code: 'PAPER-WH', name: 'Test' } }))
    const { html } = await inside(async () => customsDeclarationHtml((await abroad({ fullName: 'Prova Uno' })).id))
    expect(html).toContain('Prova Uno')
    expect(html).not.toMatch(/fast_rider|\.invalid/)
    const nobody = await abroad({})
    await expect(inside(() => customsDeclarationHtml(nobody.id))).rejects.toThrow('name of the buyer')
  })
  it('🔴 the list of invoices for the accountant has the name of the paper', async () => {
    const { id } = await order('EBAY', '122.00', LINE, { ...CHANNELS[0][1], fiscalKind: 'B2B', partitaIva: 'IT01234567890' })
    await make(id)
    // The day of the business, not of UTC: between 22:00 or 23:00 and midnight UTC the paper already has the next day.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date())
    const { invoices } = await inside(() => taxPapers({ firstDay: today, lastDay: today }))
    expect(invoices.find((i) => i.orderId === id)!.name).toBe('Prova Uno')
  })
})

describe('what each line is called', () => {
  const product = (id: string, name: string, it?: string) => inside(() => db().product.create({ data: { id, sku: id, name, basePrice: '1', ...(it ? { translations: { create: { language: 'it', name: it } } } : {}) } }))
  it('🔴 the title as the order keeps it, in Italian, beside the SKU; kept with the number', async () => {
    await product('TITLE-1', 'Test jacket', 'Giacca di prova')
    const cases: Array<[string, TestLine, object, string]> = [
      ['EBAY', { sku: 'TITLE-1', quantity: 1, price: '122.00', ebayMetadata: { title: 'Giacca moto prova eBay' } }, {}, 'Giacca moto prova eBay'],
      ['AMAZON', { sku: 'TITLE-1', quantity: 1, price: '122.00', amazonMetadata: { Title: 'Giacca prova Amazon' } }, {}, 'Giacca prova Amazon'],
      ['SHOPIFY', { sku: 'TITLE-1', quantity: 1, price: '122.00', externalLineItemId: 'shop-title' }, { shopifyMetadata: { line_items: [{ id: 'shop-title', title: 'Giacca prova negozio' }] } }, 'Giacca prova negozio'],
      ['ETSY', { sku: 'TITLE-1', quantity: 1, price: '122.00', externalLineItemId: 'etsy-title' }, { etsyMetadata: { lines: { 'etsy-title': { title: 'Giacca prova Etsy' } } } }, 'Giacca prova Etsy'],
      ['MANUAL', { sku: 'TITLE-1', quantity: 1, price: '122.00' }, {}, 'Giacca di prova'],
    ]
    for (const [channel, line, more, title] of cases) {
      const { id, items } = await order(channel, '122.00', [line], { customerName: 'Prova Uno', ...more })
      await inside(() => db().orderItem.update({ where: { id: items[0].id }, data: { productId: 'TITLE-1' } }))
      await make(id)
      await inside(() => db().orderItem.update({ where: { id: items[0].id }, data: { ebayMetadata: {}, amazonMetadata: {} } }))
      expect((await htmlOf(id)).lines[0].name).toBe(title)
      expect(words((await xmlOf(id)).xml, 'Descrizione')).toEqual([`${title} (TITLE-1)`])
    }
  })
  it('🔴 sold on a foreign market: the Italian title of the product, not the foreign one', async () => {
    await product('TITLE-2', 'Test jacket', 'Giacca di prova due')
    const { id, items } = await order('EBAY', '122.00', [{ sku: 'TITLE-2', quantity: 1, price: '122.00', ebayMetadata: { title: 'Testjacke' } }], { customerName: 'x', marketplace: 'EBAY-GLOBAL', shippingAddress: { fullName: 'Prova Uno', addressLine1: 'Teststrasse 1', city: 'Teststadt', postalCode: '10000', countryCode: 'DE' } })
    await inside(() => db().orderItem.update({ where: { id: items[0].id }, data: { productId: 'TITLE-2' } }))
    expect((await htmlOf(id)).lines[0].name).toBe('Giacca di prova due')
  })
})
