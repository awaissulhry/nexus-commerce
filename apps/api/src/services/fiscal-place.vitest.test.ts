/**
 * Two old faults of the papers, found on 24 December 2026.
 *   1. An eBay order whose buyer nobody marked printed "PRO FORMA" with 0 % VAT, also for a buyer at home: every eBay order is
 *      stored with the market EBAY-GLOBAL, so nothing said "Italy".
 *   2. A line with 0 % VAT stood in the electronic invoice without its reason ("Natura"): the tax office refuses the file.
 * Real PostgreSQL (PGlite), no real names.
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
import { inside, NOT_MARKED, paperShop, TEST_ISSUER, words } from '../test-support/paper-shop.js'
import { assignInvoiceNumber } from './fiscal-invoice.service.js'
import { invoiceVatOf } from './fiscal-place.js'
import { setLineVat } from './orders/line-vat.js'

const { order, refund, htmlOf, xmlOf, creditOf, invoicesOf } = paperShop(() => database.client)
const ebay = (country: string | null, items: Parameters<typeof order>[2] = [{ quantity: 1, price: '122.00' }], more: object = {}) =>
  order('EBAY', '122.00', items, { ...NOT_MARKED, marketplace: 'EBAY-GLOBAL', shippingAddress: country ? { addressLine1: 'Test Street 1', city: 'Testville', postalCode: '10000', countryCode: country } : {}, ...more })

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

describe('an eBay order whose buyer nobody marked', () => {
  it('🔴 at home: 22 % VAT, on the draft and on the invoice', async () => {
    const { id } = await ebay('IT')
    const draft = await htmlOf(id)
    expect(draft).toMatchObject({ title: 'PRO FORMA', total: 122, lines: [{ vat: '22%', net: '100,00\u00a0€' }] })
    // Looking at the draft takes no number.
    expect(await invoicesOf(id)).toEqual([])
    const { invoiceNumber } = await inside(() => assignInvoiceNumber(id))
    expect(await htmlOf(id)).toMatchObject({ title: `Fattura n. ${invoiceNumber}`, total: 122, lines: [{ vat: '22%', net: '100,00\u00a0€' }] })
  })
  it('🔴 to another country, or to nowhere: no VAT is guessed, and no number is taken', async () => {
    for (const [country, said] of [['DE', 'This order goes to Germany'], [null, 'did not say to which country']] as const) {
      const { id } = await ebay(country)
      const draft = await htmlOf(id)
      expect(draft).toMatchObject({ title: 'PRO FORMA', total: 122, lines: [{ vat: '—', net: '—', all: 122 }] })
      expect(draft.html).toContain('IVA non calcolata')
      expect(draft.html).not.toMatch(/>0%</)
      await expect(inside(() => assignInvoiceNumber(id))).rejects.toThrow(said)
      expect(await invoicesOf(id)).toEqual([])
    }
  })
})

describe('who knows the VAT', () => {
  const of = (more: object, home = 'IT', items: Array<{ itVatRatePct?: unknown }> = [{}]) => invoiceVatOf({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', fiscalKind: null, shippingAddress: { countryCode: 'IT', postalCode: '20121' }, items, ...more }, home)
  it('an order of the Italian market, or a marked buyer: as always. Another market than eBay: the draft of before', () => {
    expect(of({ marketplace: 'IT', shippingAddress: {} })).toEqual({ kind: 'FISCAL', why: null })
    expect(of({ fiscalKind: 'B2C', shippingAddress: { countryCode: 'DE' } })).toEqual({ kind: 'FISCAL', why: null })
    expect(of({ channel: 'AMAZON', marketplace: 'DE' })).toEqual({ kind: 'DRAFT', why: null })
  })
  it('🔴 eBay: only the country of the parcel and of the business say it, never a guess', () => {
    expect(of({})).toEqual({ kind: 'EBAY', why: null })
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
    await inside(() => assignInvoiceNumber(o.id))
    expect(await set(o, { rate: 22 })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('never changes') })
    expect(await set(o, { rate: 0, nature: 'N3.1' })).toMatchObject({ ok: true })
    expect(words((await xmlOf(o.id)).xml, 'Natura')).toEqual(['N3.1', 'N3.1'])
    await inside(() => (database.client as any).fiscalInvoice.update({ where: { orderId: o.id }, data: { sdiStatus: 'SENT' } }))
    expect(await set(o, { rate: 0, nature: 'N3.2' })).toMatchObject({ ok: false, status: 409 })
  })
})

describe('a line with 0 % VAT', () => {
  const zero = (nature?: string) => order('MANUAL', '222.00', [{ quantity: 1, price: '100.00', itVatRatePct: '0', ...(nature ? { itVatNature: nature } : {}) }, { quantity: 1, price: '122.00' }])
  it('🔴 without its reason there is no XML, and no number is taken for one', async () => {
    const { id } = await zero()
    await expect(xmlOf(id)).rejects.toThrow('0 % VAT')
    expect(await invoicesOf(id)).toEqual([])
  })
  it('🔴 with its reason the XML holds it on the line and in the sums, at the place the tax office asks for', async () => {
    const { id } = await zero('N3.1')
    const { xml } = await xmlOf(id)
    expect(words(xml, 'Natura')).toEqual(['N3.1', 'N3.1'])
    expect(xml).toMatch(/<AliquotaIVA>0\.00<\/AliquotaIVA>\s*<Natura>N3\.1<\/Natura>\s*<\/DettaglioLinee>/)
    expect(xml).toMatch(/<AliquotaIVA>0\.00<\/AliquotaIVA>\s*<Natura>N3\.1<\/Natura>\s*<ImponibileImporto>100\.00<\/ImponibileImporto>\s*<Imposta>0\.00<\/Imposta>\s*<EsigibilitaIVA>I<\/EsigibilitaIVA>\s*<RiferimentoNormativo>Non imponibile - esportazioni<\/RiferimentoNormativo>/)
    const note = await creditOf((await refund(id, 5000)).id)
    expect(words(note.xml, 'Natura')).toEqual(['N3.1', 'N3.1'])
  })
  it('two different reasons in one order: no XML, the accountant makes it', async () => {
    const { id } = await order('MANUAL', '200.00', [{ quantity: 1, price: '100.00', itVatRatePct: '0', itVatNature: 'N3.1' }, { quantity: 1, price: '100.00', itVatRatePct: '0', itVatNature: 'N7' }])
    await expect(xmlOf(id)).rejects.toThrow('different reasons')
  })
})
