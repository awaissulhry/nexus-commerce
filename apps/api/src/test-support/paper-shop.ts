/** An invented shop for the tests of invoices, credit notes and takings: orders to make, and the papers read back as numbers. */
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { assignCreditNoteNumber } from '../services/credit-note.service.js'
import { generateCreditNoteXml, generateFatturaPaXml } from '../services/fattura-pa.service.js'
import { assignInvoiceNumber } from '../services/fiscal-invoice.service.js'
import { invoiceHtml } from '../services/fiscal-pdf.service.js'

export interface TestLine { sku?: string; quantity: number; price: string; itVatRatePct?: string; itVatNature?: string; amazonMetadata?: object; ebayMetadata?: object; externalLineItemId?: string }
export const TEST_ISSUER = { NAME: 'Test Issuer', ADDRESS: 'Test Road 1', POSTAL: '10000', CITY: 'Testville', COUNTRY: 'IT', PROVINCE: 'TS', VAT: 'IT11111111111', CF: '11111111111', REGIME: 'RF01', EMAIL: 'issuer@example.test', PHONE: '000' }
const COMPANY = { fiscalKind: 'B2B', partitaIva: 'IT01234567890', codiceDestinatario: '0000000' }
/** The money of every order here, on every market, unless a test names another. */
const PAID_IN = 'EUR'
/** A private buyer that nobody marked. */
export const NOT_MARKED = { fiscalKind: null, partitaIva: null, codiceDestinatario: null }

export const inside = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const euro = (text: string) => Number(text.replace(/[^\d,-]/g, '').replace(',', '.'))
export const numbers = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g'))].map((m) => Number(m[1]))
export const words = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g'))].map((m) => m[1])

export function paperShop(db: () => any) {
  let n = 0
  const order = (channel: string, totalPrice: string, items: TestLine[], more: object = {}) => inside(() => db().order.create({
    data: {
      channel, marketplace: 'IT', channelOrderId: `TEST-${++n}`, status: 'SHIPPED', totalPrice, currencyCode: PAID_IN, customerName: 'Test Company', customerEmail: 'test@example.test', ...COMPANY,
      shippingAddress: { fullName: 'Test Company', line1: 'Test Street 1', city: 'Testville', postalCode: '10000', countryCode: 'IT' }, purchaseDate: new Date('2026-12-10T10:00:00Z'),
      items: { create: items.map((l, i) => ({ sku: `TEST-SKU-${i + 1}`, externalLineItemId: `${n}-${i + 1}`, createdAt: new Date(Date.UTC(2026, 11, 10, 10, 0, i)), ...l })) }, ...more,
    }, include: { items: { orderBy: { createdAt: 'asc' } } },
  })) as Promise<{ id: string; channelOrderId: string; items: Array<{ id: string }> }>
  const refund = (orderId: string, amountCents: number, back: Array<{ orderItemId: string; sku: string; quantity: number }> = []) => inside(async () => {
    const ret = await db().return.create({ data: { orderId, channel: 'EBAY', status: 'REFUNDED', refundStatus: 'REFUNDED', ...(back.length ? { items: { create: back } } : {}) } })
    return db().refund.create({ data: { returnId: ret.id, amountCents, channel: 'EBAY' } }) as Promise<{ id: string }>
  })
  const htmlOf = async (id: string) => {
    const html = await inside(() => invoiceHtml(id))
    const rows = html.slice(html.indexOf('<h2>Dettaglio'), html.indexOf('</table>', html.indexOf('<h2>Dettaglio'))).split('<tr>').slice(2).map((r) => [...r.matchAll(/<td[^>]*>([^<]*)</g)].map((m) => m[1]))
    const total = html.match(/<tr class="grand"><td>[^<]*<\/td><td class="num">([^<]+)</)
    return { html, title: html.match(/<h1>([^<]*)<\/h1>/)![1], total: euro(total![1]), lines: rows.map((r) => ({ name: r[1], pieces: Number(r[2]), each: euro(r[3]), vat: r[4], net: r[5], all: euro(r[7]) })) }
  }
  const read = (xml: string) => ({ xml, total: numbers(xml, 'ImportoTotaleDocumento')[0], net: numbers(xml, 'ImponibileImporto'), vat: numbers(xml, 'Imposta'), lines: numbers(xml, 'PrezzoTotale'), each: numbers(xml, 'PrezzoUnitario'), pieces: numbers(xml, 'Quantita') })
  const xmlOf = async (id: string) => read((await inside(() => generateFatturaPaXml(id))).xml)
  const creditOf = async (refundId: string) => read((await inside(() => generateCreditNoteXml(refundId))).xml)
  const invoicesOf = (orderId: string) => inside(() => db().fiscalInvoice.findMany({ where: { orderId } })) as Promise<Array<{ invoiceNumber: string; sums: unknown }>>
  /** The same after a person pressed: the invoice, or the credit note, has its number. */
  const make = (id: string) => inside(() => assignInvoiceNumber(id))
  const made = {
    htmlOf: async (id: string) => { await make(id); return htmlOf(id) }, xmlOf: async (id: string) => { await make(id); return xmlOf(id) },
    creditOf: async (refundId: string) => { await inside(() => assignCreditNoteNumber(refundId)); return creditOf(refundId) },
  }
  return { order, refund, htmlOf, xmlOf, creditOf, invoicesOf, make, made }
}
