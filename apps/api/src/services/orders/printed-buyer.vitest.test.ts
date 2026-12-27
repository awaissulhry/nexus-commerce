/**
 * The buyer on the invoice, the credit note and both XML: the real name and the street of the channel's address, never a
 * nickname, never a mail address Nexus made up; a number from before keeps what it said. Real SQL; every name is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})

import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { printedBuyer, REAL_BUYER_SINCE } from './printed-buyer.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const after = new Date(REAL_BUYER_SINCE.getTime() + 60_000), before = new Date(REAL_BUYER_SINCE.getTime() - 60_000)
const env = { NEXUS_ISSUER_NAME: 'Test S.r.l.', NEXUS_ISSUER_ADDRESS: 'Via Emittente 1', NEXUS_ISSUER_POSTAL: '20100', NEXUS_ISSUER_CITY: 'Milano', NEXUS_ISSUER_PROVINCE: 'MI', NEXUS_ISSUER_COUNTRY: 'IT', NEXUS_ISSUER_VAT: '01234567890', NEXUS_ISSUER_CF: '01234567890', NEXUS_ISSUER_REGIME: 'RF01', NEXUS_ISSUER_EMAIL: 'test@example.test', NEXUS_ISSUER_PHONE: '000' }
const was = { ...process.env }

const EBAY = { channel: 'EBAY', customerName: 'fast_rider_77', customerEmail: 'fast_rider_77@buyer.ebay.invalid', shippingAddress: { fullName: 'Prova Uno', addressLine1: 'Via Prova 1', addressLine2: 'Scala B', city: 'Roma', stateOrProvince: 'RM', postalCode: '00100', countryCode: 'IT' } }
const ETSY = { channel: 'ETSY', customerName: 'Prova Uno', customerEmail: 'uno@example.test', shippingAddress: { name: 'Prova Uno', street: 'Via Prova 1', street2: null, city: 'Roma', state: 'RM', postalCode: '00100', country: 'IT' } }
const SHOP = { channel: 'SHOPIFY', customerName: 'guest@example.test', customerEmail: 'guest@example.test', shippingAddress: { name: 'Prova Uno', address1: 'Via Prova 1', city: 'Roma', province_code: 'RM', zip: '00100', country: 'Italy', country_code: 'IT' } }
const AMAZON = { channel: 'AMAZON', customerName: 'Amazon customer', customerEmail: '', shippingAddress: { City: 'Roma', PostalCode: '00100', CountryCode: 'IT' } }

let n = 0
/** An order of 40.00 with its invoice, and a credit note of 10.00, all numbered at `at`. `old`: numbers of before, which keep no words (paper-buyer.ts). */
async function papers(more: object, at: Date, old = false) {
  const { invoiceHtml } = await import('../fiscal-pdf.service.js')
  const { generateFatturaPaXml, generateCreditNoteXml } = await import('../fattura-pa.service.js')
  const { assignInvoiceNumber } = await import('../fiscal-invoice.service.js')
  const { assignCreditNoteNumber } = await import('../credit-note.service.js')
  const { id } = await prisma.order.create({ data: { channelOrderId: `BUYER-${++n}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: 40, fiscalKind: 'B2B', partitaIva: '09876543210', codiceDestinatario: '0000000', purchaseDate: new Date(), items: { create: [{ sku: 'TEST-GLOVE-M', quantity: 1, price: 40 }] }, ...more } as never })
  const ret = await prisma.return.create({ data: { orderId: id, channel: 'EBAY', status: 'REFUNDED', refundStatus: 'REFUNDED' } as never })
  const refund = await prisma.refund.create({ data: { returnId: ret.id, amountCents: 1000, channel: 'EBAY' } as never })
  await assignInvoiceNumber(id, { at })
  await assignCreditNoteNumber(refund.id, { at })
  if (old) { await prisma.fiscalInvoice.updateMany({ where: { orderId: id }, data: { words: Prisma.DbNull } }); await prisma.creditNote.updateMany({ where: { refundId: refund.id }, data: { words: Prisma.DbNull } }) }
  const html = await invoiceHtml(id)
  const buyer = (xml: string) => { const block = xml.slice(xml.indexOf('<CessionarioCommittente>'), xml.indexOf('</CessionarioCommittente>')); return ['Denominazione', 'Indirizzo', 'CAP', 'Comune', 'Provincia', 'Nazione'].map((tag) => block.match(new RegExp(`<${tag}>([^<]*)<`))?.[1]) }
  const page = html.slice(html.indexOf('<h2>Cliente'), html.indexOf('<h2>Dettaglio')).split(/<\/?div>/).map((l) => l.replace(/<[^>]+>/g, '').trim()).filter((l) => l && l !== 'Cliente')
  return { page, invoice: buyer((await generateFatturaPaXml(id)).xml), credit: buyer((await generateCreditNoteXml(refund.id)).xml) }
}

beforeAll(() => { Object.assign(process.env, env); return scoped(async () => { await prisma.order.count() }) }, 120_000)
afterAll(async () => { process.env = was; await state.db?.close?.() }, 60_000)

describe('a paper numbered from now on', () => {
  it.each([['EBAY', EBAY, 'Via Prova 1, Scala B'], ['ETSY', ETSY, 'Via Prova 1'], ['SHOPIFY, a guest', SHOP, 'Via Prova 1']])('%s: the real name, the street, no made-up mail', async (_channel, order, street) => scoped(async () => {
    const { page, invoice, credit } = await papers(order, after)
    expect(page.slice(0, 3)).toEqual(['Prova Uno', street, '00100 Roma (IT)'])
    expect(page.join(' ')).not.toMatch(/fast_rider|\.invalid/)
    expect(invoice).toEqual(['Prova Uno', street, '00100', 'Roma', 'RM', 'IT'])
    expect(credit).toEqual(invoice)
  }))
  it('Amazon gives no name and no street: no number is taken, and the words say what to do', async () => scoped(async () => {
    await expect(papers(AMAZON, after)).rejects.toThrow('Amazon does not give Nexus the name of the buyer')
  }))
  it('a number of the version before, which kept no words: the same real name and street', async () => scoped(async () => {
    const { page, invoice, credit } = await papers(EBAY, after, true)
    expect(page.slice(0, 3)).toEqual(['Prova Uno', 'Via Prova 1, Scala B', '00100 Roma (IT)'])
    expect(invoice).toEqual(['Prova Uno', 'Via Prova 1, Scala B', '00100', 'Roma', 'RM', 'IT'])
    expect(credit).toEqual(invoice)
  }))
})

describe('the limits of the electronic invoice', () => {
  const long = (n: number) => 'Via Prova Lunga '.repeat(10).slice(0, n - 1) + '1'
  const xml = (address: object, more: object = {}) => printedBuyer({ ...EBAY, ...more, shippingAddress: { ...EBAY.shippingAddress, ...address } }, after).xml
  it('street 60: the second line only when both fit; the printed page has both', () => {
    expect(xml({ addressLine1: long(50), addressLine2: 'Scala B' }).street).toBe(`${long(50)}, Scala B`)
    expect(xml({ addressLine1: long(50), addressLine2: 'Scala B, 3rd floor' }).street).toBe(long(50))
    expect(xml({ addressLine1: long(70), addressLine2: 'Scala B' }).street).toHaveLength(60)
    expect(printedBuyer({ ...EBAY, shippingAddress: { ...EBAY.shippingAddress, addressLine1: long(70) } }, after).street).toBe(`${long(70)}, Scala B`)
  })
  it('name 80, town 60', () => {
    expect(xml({ fullName: long(90), city: long(70) })).toMatchObject({ name: long(90).slice(0, 80).trim(), city: long(70).slice(0, 60).trim() })
  })
  it('postcode: 5 digits, or zeros', () => {
    expect(['00100', '100', 'LS1 4AP'].map((postalCode) => xml({ postalCode }).postalCode)).toEqual(['00100', '00000', '00000'])
  })
  it('province: two letters, in Italy only; else the element is left out of the file', async () => scoped(async () => {
    expect([['rm', 'IT'], ['Napoli', 'IT'], ['NW', 'DE']].map(([stateOrProvince, countryCode]) => xml({ stateOrProvince, countryCode }).province)).toEqual(['RM', null, null])
    const { invoice, credit } = await papers({ ...EBAY, shippingAddress: { ...EBAY.shippingAddress, stateOrProvince: 'Napoli' } }, after)
    expect(invoice).toEqual(['Prova Uno', 'Via Prova 1, Scala B', '00100', 'Roma', undefined, 'IT'])
    expect(credit).toEqual(invoice)
  }))
})

describe('a paper numbered before', () => {
  it('prints what it went out with', async () => scoped(async () => {
    const { page, invoice, credit } = await papers(EBAY, before, true)
    expect(page).toEqual(['fast_rider_77', '00100 Roma (IT)', 'P. IVA: 09876543210', 'Codice destinatario: 0000000', 'fast_rider_77@buyer.ebay.invalid'])
    expect(invoice).toEqual(['fast_rider_77', 'N/A', '00100', 'Roma', 'RM', 'IT'])
    expect(credit).toEqual(invoice)
  }))
})

describe('who it is', () => {
  it('who paid stays the name on every channel but eBay; a company comes first on a company invoice', () => {
    const paid = { ...SHOP, customerName: 'Prova Due', shippingAddress: { ...SHOP.shippingAddress, company: 'Prova Moto Srl' } }
    expect(printedBuyer({ ...paid, fiscalKind: 'B2C' }, null).name).toBe('Prova Due')
    expect(printedBuyer({ ...paid, fiscalKind: 'B2B' }, null).name).toBe('Prova Moto Srl')
  })
  it('the nickname stays only when eBay sent no other name', () => {
    expect(printedBuyer({ ...EBAY, shippingAddress: {} }, null)).toMatchObject({ name: 'fast_rider_77', street: '', email: '' })
  })
  it('a mail address lent for a chat is not theirs, a real one is', () => {
    const mail = (customerEmail: string) => printedBuyer({ ...ETSY, customerEmail }, null).email
    expect([mail('abc@marketplace.amazon.it'), mail('abc@members.ebay.com'), mail('uno@example.test')]).toEqual(['', '', 'uno@example.test'])
  })
})
