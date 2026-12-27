/**
 * Three old faults of the papers, found on 24 December 2026.
 *   1. An eBay order whose buyer nobody marked printed "PRO FORMA" with 0 % VAT, also for a buyer at home: every eBay order is
 *      stored with the market EBAY-GLOBAL, so nothing said "Italy". Shop, Etsy and typed-in orders without a market: the same.
 *   2. A line with 0 % VAT stood in the electronic invoice without its reason ("Natura"): the tax office refuses the file.
 *   3. Looking at a draft, or saving an XML, took the next invoice number for good. Now only a press takes one.
 * Real PostgreSQL (PGlite), no real names.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, paperShop, TEST_ISSUER, words } from '../test-support/paper-shop.js'
import { assignCreditNoteNumber } from './credit-note.service.js'
import { dispatchToSdi } from './fattura-pa.service.js'
import { assignInvoiceNumber } from './fiscal-invoice.service.js'
import { invoiceVatOf, takesLineVat } from './fiscal-place.js'
import { setLineVat } from './orders/line-vat.js'

const { order, refund, htmlOf, xmlOf, creditOf, invoicesOf } = paperShop(() => database.client)
const ebay = (country: string | null, items: Parameters<typeof order>[2] = [{ quantity: 1, price: '122.00' }], more: object = {}) =>
  order('EBAY', '122.00', items, { ...NOT_MARKED, marketplace: 'EBAY-GLOBAL', shippingAddress: country ? { fullName: 'Test Buyer', addressLine1: 'Test Street 1', city: 'Testville', postalCode: '10000', countryCode: country } : {}, ...more })

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

/** The same order in another channel; none of them says a market. */
const shopLike = (channel: string, country: string | null) => ebay(country, undefined, { channel, marketplace: channel === 'ETSY' ? 'GLOBAL' : null })

describe('looking takes no number', () => {
  it('🔴 the draft of an Italian order says BOZZA and that it is no invoice, however often it is opened; after the press it is the invoice', async () => {
    const { id } = await order('SHOPIFY', '122.00', [{ quantity: 1, price: '122.00' }])
    for (let i = 0; i < 2; i++) {
      const draft = await htmlOf(id)
      expect(draft).toMatchObject({ title: 'BOZZA', total: 122, lines: [{ vat: '22%', net: '100,00\u00a0€' }] })
      expect(draft.html).toContain('non è una fattura')
      expect(draft.html).not.toMatch(/Fattura n\.|Totale fattura/)
    }
    expect(await invoicesOf(id)).toEqual([])
    const { invoiceNumber } = await inside(() => assignInvoiceNumber(id))
    const paper = await htmlOf(id)
    expect(paper.title).toBe(`Fattura n. ${invoiceNumber}`)
    expect(paper.html).not.toMatch(/BOZZA|non è una fattura/)
  })
  it('🔴 the XML of an order without an invoice, and of a refund without a credit note, is refused in words and takes no number', async () => {
    const { id } = await order('SHOPIFY', '122.00', [{ quantity: 1, price: '122.00' }])
    await expect(xmlOf(id)).rejects.toThrow('has no invoice yet')
    await expect(inside(() => dispatchToSdi(id))).rejects.toThrow('has no invoice yet')
    expect(await invoicesOf(id)).toEqual([])
    await inside(() => assignInvoiceNumber(id))
    const back = (await refund(id, 5000)).id
    await expect(creditOf(back)).rejects.toThrow('has no number yet')
    expect(await inside(() => (database.client as any).creditNote.count({ where: { refundId: back } }))).toBe(0)
    await inside(() => assignCreditNoteNumber(back))
    expect((await creditOf(back)).total).toBe(50)
  })
  it('🔴 only these places take a number: the press "Make now", the credit note of a paid refund, its press, and Claude\'s tool after a person\'s yes', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..')
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !/vitest\.test|test-support|services\/(fiscal-invoice|credit-note)\.service\.ts$/.test(f))
    expect(files.filter((f) => /\bassign(Invoice|CreditNote)Number\(/.test(readFileSync(join(root, f), 'utf8').replace(/\/\/.*$/gm, ''))).sort())
      .toEqual(['routes/orders.routes.ts', 'routes/returns.routes.ts', 'services/agents/tools/fiscal.tools.ts', 'services/refunds/settle-refund.service.ts'])
  })
  it('an order of a foreign Amazon market: the draft of before, now with BOZZA on it', async () => {
    // Its sums are not touched: 0 %. No stamp duty: nobody chose a reason (invoice-refusal.vitest.test.ts).
    const { id } = await order('AMAZON', '119.00', [{ quantity: 1, price: '119.00' }], { ...NOT_MARKED, marketplace: 'DE' })
    expect(await htmlOf(id)).toMatchObject({ title: 'BOZZA', total: 119, lines: [{ vat: '0%', all: 119 }] })
  })
})

describe('an order of a channel that names no market, of a buyer nobody marked', () => {
  it('🔴 shop, Etsy and typed-in orders: at home the VAT of home; to another country, or to nowhere, no VAT and no number', async () => {
    for (const channel of ['SHOPIFY', 'ETSY', 'MANUAL']) {
      const home = await shopLike(channel, 'IT')
      expect(await htmlOf(home.id)).toMatchObject({ title: 'BOZZA', lines: [{ vat: '22%' }] })
      const { invoiceNumber } = await inside(() => assignInvoiceNumber(home.id))
      expect(await htmlOf(home.id)).toMatchObject({ title: `Fattura n. ${invoiceNumber}`, lines: [{ vat: '22%' }] })
      for (const country of ['DE', null]) {
        const { id } = await shopLike(channel, country)
        expect(await htmlOf(id)).toMatchObject({ title: 'BOZZA', total: 122, lines: [{ vat: '—', net: '—' }] })
        await expect(inside(() => assignInvoiceNumber(id))).rejects.toThrow('No number was taken')
        expect(await invoicesOf(id)).toEqual([])
      }
    }
  })
  it('🔴 eBay at home: 22 % VAT, on the draft and on the invoice', async () => {
    const { id } = await ebay('IT')
    const draft = await htmlOf(id)
    expect(draft).toMatchObject({ title: 'BOZZA', total: 122, lines: [{ vat: '22%', net: '100,00\u00a0€' }] })
    // Looking at the draft takes no number.
    expect(await invoicesOf(id)).toEqual([])
    const { invoiceNumber } = await inside(() => assignInvoiceNumber(id))
    expect(await htmlOf(id)).toMatchObject({ title: `Fattura n. ${invoiceNumber}`, total: 122, lines: [{ vat: '22%', net: '100,00\u00a0€' }] })
  })
  it('🔴 eBay to another country, or to nowhere: no VAT is guessed, and no number is taken', async () => {
    for (const [country, said] of [['DE', 'This order goes to Germany'], [null, 'did not say to which country']] as const) {
      const { id } = await ebay(country)
      const draft = await htmlOf(id)
      expect(draft).toMatchObject({ title: 'BOZZA', total: 122, lines: [{ vat: '—', net: '—', all: 122 }] })
      expect(draft.html).toContain('IVA non calcolata')
      expect(draft.html).not.toMatch(/>0%</)
      await expect(inside(() => assignInvoiceNumber(id))).rejects.toThrow(said)
      expect(await invoicesOf(id)).toEqual([])
    }
  })
})

describe('who knows the VAT', () => {
  const of = (more: object, home = 'IT', items: Array<{ itVatRatePct?: unknown }> = [{}]) => invoiceVatOf({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', fiscalKind: null, shippingAddress: { countryCode: 'IT', postalCode: '20121' }, items, ...more }, home)
  it('an order of the Italian market, or a marked buyer, at home or with no country known: as always. Another market than eBay: the draft of before', () => {
    expect(of({ marketplace: 'IT', shippingAddress: {} })).toEqual({ kind: 'FISCAL', why: null })
    for (const fiscalKind of ['B2B', 'B2C']) for (const shippingAddress of [{}, { countryCode: 'IT', postalCode: '20121' }])
      expect(of({ fiscalKind, shippingAddress })).toEqual({ kind: 'FISCAL', why: null })
    expect(of({ channel: 'AMAZON', marketplace: 'DE' })).toEqual({ kind: 'DRAFT', why: null })
    // Amazon never goes by the parcel, and an order that names a market has one.
    expect(of({ channel: 'AMAZON', marketplace: null }).kind).toBe('DRAFT')
    expect(of({ channel: 'MANUAL', marketplace: 'DE' }).kind).toBe('DRAFT')
  })
  it('🔴 a mark says who buys, not which VAT: a parcel to another country, or to Livigno, is asked about, on every market', () => {
    const TO_GERMANY = { countryCode: 'DE' }
    for (const more of [{ fiscalKind: 'B2B' }, { fiscalKind: 'B2C' }, { channel: 'AMAZON', marketplace: 'DE', fiscalKind: 'B2B' }, { channel: 'AMAZON', marketplace: 'IT', fiscalKind: 'B2B' }, { channel: 'AMAZON', marketplace: 'IT' }]) {
      const said = of({ ...more, shippingAddress: TO_GERMANY })
      expect(said).toEqual({ kind: 'FISCAL', why: of({ shippingAddress: TO_GERMANY }).why })
      expect(said.why).toContain('goes to Germany')
      // Everybody who is asked can answer.
      expect(takesLineVat({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', fiscalKind: null, ...more })).toBe(true)
      expect(of({ ...more, shippingAddress: TO_GERMANY }, 'IT', [{ itVatRatePct: 0 }])).toEqual({ kind: 'FISCAL', why: null })
    }
    expect(of({ fiscalKind: 'B2C', shippingAddress: { countryCode: 'IT', postalCode: '23041', city: 'Livigno' } }).why).toContain('Livigno')
  })
  it('🔴 only the country of the parcel and of the business say it, never a guess', () => {
    expect(of({})).toEqual({ kind: 'BY_COUNTRY', why: null })
    expect(of({ channel: 'SHOPIFY', marketplace: null })).toEqual({ kind: 'BY_COUNTRY', why: null })
    expect(of({ channel: 'MANUAL', marketplace: null, shippingAddress: {} }).why).toContain('Nobody wrote')
    expect(of({ channel: 'ETSY', marketplace: 'GLOBAL', shippingAddress: {} }).why).toContain('Etsy did not say')
    expect(of({ shippingAddress: { countryCode: 'GB' } }).why).toContain('goes to United Kingdom')
    expect(of({}, 'DE').why).toContain('goes to Italy')
    expect(of({ shippingAddress: { countryCode: 'DE' } }, 'DE').why).toContain('only for Italy')
    expect(of({ shippingAddress: { countryCode: 'IT', postalCode: '23041', city: 'Livigno' } }).why).toContain('Livigno')
  })
  it('a person said the rate of every line: nothing is left to know; of one line only: it is', () => {
    expect(of({ shippingAddress: { countryCode: 'DE' } }, 'IT', [{ itVatRatePct: '22' }, { itVatRatePct: 0 }]).why).toBeNull()
    expect(of({ shippingAddress: { countryCode: 'DE' } }, 'IT', [{ itVatRatePct: '22' }, { itVatRatePct: null }]).why).not.toBeNull()
  })
})

describe('the VAT of a line, set by a person', () => {
  const set = (o: { id: string; items: Array<{ id: string }> }, body: object) => inside(() => setLineVat(o.id, o.items[0].id, body))
  it('🔴 an eBay order takes it too: then its invoice can be made', async () => {
    const o = await ebay('DE')
    expect(await set(o, { rate: 0, nature: 'N7' })).toEqual({ ok: true, line: { id: o.items[0].id, itVatRatePct: 0, itVatNature: 'N7' } })
    const { invoiceNumber } = await inside(() => assignInvoiceNumber(o.id))
    expect(await htmlOf(o.id)).toMatchObject({ title: `Fattura n. ${invoiceNumber}`, lines: [{ vat: '0%', all: 122 }] })
  })
  it('🔴 a company in another country: no number with 22 % that nobody chose, the draft says no VAT, and a person can answer, on a foreign Amazon market too', async () => {
    const seat = { fullName: 'Test GmbH', addressLine1: 'Test Street 1', city: 'Testville', postalCode: '10000', countryCode: 'DE' }
    for (const [channel, marketplace] of [['SHOPIFY', null], ['AMAZON', 'DE'], ['AMAZON', 'IT']]) {
      const o = await order(channel!, '122.00', [{ quantity: 1, price: '122.00' }], { marketplace, partitaIva: 'DE123456789', shippingAddress: seat })
      expect(await htmlOf(o.id)).toMatchObject({ title: 'BOZZA', total: 122, lines: [{ vat: '—', net: '—' }] })
      await expect(inside(() => assignInvoiceNumber(o.id))).rejects.toThrow(/goes to Germany.*No number was taken/)
      expect(await invoicesOf(o.id)).toEqual([])
      expect(await set(o, { rate: 0, nature: 'N3.2' })).toMatchObject({ ok: true })
      const { invoiceNumber } = await inside(() => assignInvoiceNumber(o.id))
      expect(await htmlOf(o.id)).toMatchObject({ title: `Fattura n. ${invoiceNumber}`, lines: [{ vat: '0%', all: 122 }] })
    }
  })
  it('🔴 a paper that has its number already stays as it was printed: 22 %, with the number', async () => {
    const o = await order('SHOPIFY', '122.00', [{ quantity: 1, price: '122.00' }], { marketplace: null, partitaIva: 'DE123456789', shippingAddress: { fullName: 'Test GmbH', addressLine1: 'Test Street 1', city: 'Testville', postalCode: '10000', countryCode: 'DE' } })
    const { invoiceNumber } = await numberFromBefore(o.id) as { invoiceNumber: string }
    expect(await htmlOf(o.id)).toMatchObject({ title: `Fattura n. ${invoiceNumber}`, total: 122, lines: [{ vat: '22%', net: '100,00\u00a0€' }] })
  })
  it('a reason belongs to 0 % alone, and only one that Nexus knows', async () => {
    const o = await ebay('IT')
    expect(await set(o, { rate: 22, nature: 'N3.1' })).toMatchObject({ ok: false, status: 400 })
    expect(await set(o, { rate: 0, nature: 'N9' })).toMatchObject({ ok: false, status: 400 })
    await set(o, { rate: 0, nature: 'N3.1' })
    expect(await set(o, { rate: 10 })).toMatchObject({ ok: true, line: { itVatRatePct: 10, itVatNature: null } })
    const amazon = await order('AMAZON', '10.00', [{ quantity: 1, price: '10.00' }], { ...NOT_MARKED, marketplace: 'DE' })
    expect(await set(amazon, { rate: 10 })).toMatchObject({ ok: false, status: 400 })
  })
  it('🔴 with an invoice the rate stands; the reason can still be said until the electronic invoice is sent', async () => {
    const o = await order('MANUAL', '100.00', [{ quantity: 1, price: '100.00', itVatRatePct: '0' }])
    await numberFromBefore(o.id)
    expect(await set(o, { rate: 22 })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('never changes') })
    expect(await set(o, { rate: 0, nature: 'N3.1' })).toMatchObject({ ok: true })
    expect(words((await xmlOf(o.id)).xml, 'Natura')).toEqual(['N3.1', 'N3.1'])
    await inside(() => (database.client as any).fiscalInvoice.update({ where: { orderId: o.id }, data: { sdiStatus: 'SENT' } }))
    expect(await set(o, { rate: 0, nature: 'N3.2' })).toMatchObject({ ok: false, status: 409 })
  })
})

/** A new number needs the reason first (invoice-refusal.ts); one from before can lack it. */
let before = 900
function numberFromBefore(orderId: string) {
  before += 1
  return inside(() => (database.client as any).fiscalInvoice.create({ data: { orderId, fiscalYear: 2026, sequenceNumber: before, invoiceNumber: `00${before}/2026`, issuedAt: new Date('2026-12-24T18:00:00Z') } }))
}

describe('a line with 0 % VAT', () => {
  const zero = (nature?: string) => order('MANUAL', '222.00', [{ quantity: 1, price: '100.00', itVatRatePct: '0', ...(nature ? { itVatNature: nature } : {}) }, { quantity: 1, price: '122.00' }])
  it('🔴 without its reason there is no XML', async () => {
    const { id } = await zero()
    await numberFromBefore(id)
    await expect(xmlOf(id)).rejects.toThrow('0 % VAT')
  })
  it('🔴 with its reason the XML holds it on the line and in the sums, at the place the tax office asks for', async () => {
    const { id } = await zero('N3.1')
    await inside(() => assignInvoiceNumber(id))
    const { xml } = await xmlOf(id)
    expect(words(xml, 'Natura')).toEqual(['N3.1', 'N3.1'])
    expect(xml).toMatch(/<AliquotaIVA>0\.00<\/AliquotaIVA>\s*<Natura>N3\.1<\/Natura>\s*<\/DettaglioLinee>/)
    expect(xml).toMatch(/<AliquotaIVA>0\.00<\/AliquotaIVA>\s*<Natura>N3\.1<\/Natura>\s*<ImponibileImporto>100\.00<\/ImponibileImporto>\s*<Imposta>0\.00<\/Imposta>\s*<EsigibilitaIVA>I<\/EsigibilitaIVA>\s*<RiferimentoNormativo>Non imponibile - esportazioni \(art\. 8 DPR 633\/72\)<\/RiferimentoNormativo>/)
    const back = (await refund(id, 5000)).id
    await inside(() => assignCreditNoteNumber(back))
    const note = await creditOf(back)
    expect(words(note.xml, 'Natura')).toEqual(['N3.1', 'N3.1'])
  })
  it('two different reasons in one order: no XML, the accountant makes it', async () => {
    const { id } = await order('MANUAL', '200.00', [{ quantity: 1, price: '100.00', itVatRatePct: '0', itVatNature: 'N3.1' }, { quantity: 1, price: '100.00', itVatRatePct: '0', itVatNature: 'N7' }])
    await inside(() => assignInvoiceNumber(id))
    await expect(xmlOf(id)).rejects.toThrow('different reasons')
  })
})
