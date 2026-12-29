/**
 * The two papers a supplier gets from us as a PDF: the order, and the problems of a delivery. In their language, without a word of
 * the program, with the right side of the VAT. All names are invented. The words are read as the PDF gets them.
 */
import PDFDocument from 'pdfkit'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderFactoryPoPdf, type FactoryPoInput } from './factory-po-pdf.service.js'
import { renderInboundDiscrepancyPdf, type DiscrepancyPdfInput } from './inbound-discrepancy-pdf.service.js'
import { orderMail, type MailFacts } from './buying/order-words.js'
import { reportPhotos } from './supply/inbound-report-photos.js'

afterEach(() => { vi.restoreAllMocks() })
/** Taken once: a second paper in the same test would else find the stand-in of the first one here, and it would call itself. */
const text = PDFDocument.prototype.text
async function drawn(make: () => Promise<Buffer>): Promise<string> {
  const said: string[] = []
  vi.spyOn(PDFDocument.prototype, 'text').mockImplementation(function (this: PDFKit.PDFDocument, ...args: unknown[]) { said.push(String(args[0])); return (text as (...a: unknown[]) => PDFKit.PDFDocument).apply(this, args) } as never)
  expect((await make()).subarray(0, 5).toString()).toBe('%PDF-')
  return said.join('\n').replace(/\u00a0/g, ' ')
}

const order: FactoryPoInput = {
  poNumber: 'PO-1', status: 'APPROVED', expectedDeliveryDate: new Date('2027-01-20'), notes: null, createdAt: new Date('2026-12-24'),
  brand: { companyName: 'Prova Moto', addressLines: ['Via Inventata 1'], taxId: null, contactEmail: null, contactPhone: null, websiteUrl: null, logoUrl: null, signatureBlockText: null, defaultPoNotes: null, piva: 'IT00000000000' },
  supplier: { id: 's', name: 'Fornitore Prova' }, totalUnits: 1201, currencyCode: 'EUR', totalNetCents: 406_800, totalGrossCents: 406_800, reverseCharge: true, supplierCountry: 'DE',
  groups: [
    { productId: 'p', productName: 'Giacca Prova', productType: 'OUTERWEAR', brand: 'Prova', lines: [{ sku: 'A-M', quantity: 1200, variationAttributes: { Size: 'M', Color: 'Nero' } }, { sku: 'A-L', quantity: 1, variationAttributes: { Size: 'L', Color: 'Nero' } }] },
    { productId: 'q', productName: 'Guanti Prova', lines: [{ sku: 'B', quantity: 3, variationAttributes: { Size: 'M', Color: 'Nero' } }] },
  ],
}

describe('the order as a PDF', () => {
  it('🔴 with the reverse charge the CUSTOMER pays the VAT, and no article of the law stands there until the accountant names it', async () => {
    const en = await drawn(() => renderFactoryPoPdf({ ...order, locale: 'en' }))
    expect(en).toContain('Reverse charge: the customer accounts for the VAT.')
    for (const locale of ['en', 'it', 'zh'] as const) expect(await drawn(() => renderFactoryPoPdf({ ...order, locale }))).not.toMatch(/supplier accounts|633|Art\.|invoice/)
  })
  it('🔴 the Italian one has no English word and writes money and days the Italian way', async () => {
    const it_ = await drawn(() => renderFactoryPoPdf({ ...order, locale: 'it' }))
    expect(it_).not.toMatch(/Signature|Date:|Total\b|Brand|Type|Qty|\bSize\b|\bColou?r\b|no image|OUTERWEAR|2026-12-24/)
    expect(it_).toContain('4.068,00 €')
    expect(it_).toContain('24 dicembre 2026')
    expect(it_).toMatch(/Firma: _+ +Data: _+/)
    expect(it_).toContain('Inversione contabile: l’IVA è a carico del cliente.')
  })
})

describe('the problems of a delivery as a PDF', () => {
  const problem = (reasonCode: string, over: Partial<DiscrepancyPdfInput['discrepancies'][number]> = {}) => ({ reasonCode, status: 'REPORTED', reportedAt: new Date('2026-12-24T09:00:00Z'), reportedBy: null, description: null, expectedValue: '50', actualValue: '35', quantityImpact: -15, costImpactCents: 123_450, sku: 'A-M', productName: 'Giacca Prova', ...over })
  const report = (language: 'en' | 'it', discrepancies = [problem('SHORT_SHIP'), problem('DAMAGED', { quantityImpact: -1, costImpactCents: null })]) => drawn(() => renderInboundDiscrepancyPdf({ language, brand: { name: 'Prova Moto' }, currencyCode: 'EUR', discrepancies, shipment: { id: 'x', reference: 'IN-1', type: 'SUPPLIER', status: 'RECEIVING', expectedAt: null, arrivedAt: new Date('2026-12-23T09:00:00Z'), supplierName: 'Fornitore Prova' } }))
  it('🔴 says what is wrong in words, never in codes, and counts right', async () => {
    const en = await report('en')
    expect(en).toContain('2 problems')
    expect(en).toContain('Too few pieces'); expect(en).toMatch(/ {2}15 pieces/); expect(en).not.toMatch(/[-+]\d+ piece/); expect(en).toContain('€1,234.50'); expect(en).toContain('In all: 16 pieces · €1,234.50')
    expect(await report('en', [problem('LATE_ARRIVAL')])).toContain('1 problem\n')
    for (const text of [en, await report('it'), await report('it', [problem('SOMETHING_NEW')])]) expect(text).not.toMatch(/[A-Z]{3,}_|REPORTED|RECEIVING|SUPPLIER|discrepanc|Impact|undefined|\bnull\b/)
  })
  it('🔴 a claim about several lines names each line with its pieces; photos lie under their problem, and one that did not come is said', async () => {
    const photo = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c00' } }).jpeg().toBuffer()
    const claim = problem('QUALITY_ISSUE', { sku: null, productName: null, expectedValue: null, actualValue: null, quantityImpact: 5, costImpactCents: 3000, lines: [{ sku: 'A-M', productName: 'Giacca Prova', quantity: 3, costImpactCents: 3000 }, { sku: 'B-L', productName: null, quantity: 2, costImpactCents: null }], photos: [photo, null, Buffer.from('no picture'), photo], more: 2 })
    const image = vi.spyOn(PDFDocument.prototype, 'image')
    const en = await report('en', [claim])
    expect(en).toContain('Giacca Prova · Item no. A-M  ·  3 pieces  ·  €30.00'); expect(en).toContain('Item no. B-L  ·  2 pieces')
    expect(en).toContain('Photo 2 could not be read for this paper. Photo 3 could not be read for this paper. 2 more photos: ask us for them.')
    // Two photos stand on the page; the broken one was tried and did not break the paper.
    expect(image.mock.results.filter((r) => r.type === 'return')).toHaveLength(2)
    expect(await report('it', [claim])).toContain('La foto 2 non è leggibile')
  })
  it('a few photos for each problem and not too many in all; the same photo is read once; a reader that breaks is a missing photo', async () => {
    const load = vi.fn(async (url: string) => { if (url === 'bad') throw new Error('gone'); return Buffer.from(url) })
    const many = Array.from({ length: 6 }, (_, i) => `p${i}`)
    const [first, second, third] = await reportPhotos([many, ['bad', 'p0', 'p0'], []], load)
    expect([first.photos.length, first.more, second.photos.map((p) => p?.toString() ?? null), second.more, third]).toEqual([4, 2, [null, 'p0'], 0, { photos: [], more: 0 }])
    expect(load).toHaveBeenCalledTimes(5)
    const all = await reportPhotos(Array.from({ length: 9 }, (_, i) => [`a${i}`, `b${i}`, `c${i}`, `d${i}`]), load)
    expect([all.reduce((n, p) => n + p.photos.length, 0), all.at(-1)]).toEqual([24, { photos: [], more: 4 }])
  })
  it('speaks Italian to an Italian supplier', async () => {
    const it_ = await report('it')
    expect(it_).toMatch(/2 problemi[\s\S]*Pezzi mancanti[\s\S]*aperto[\s\S]*Ordinati: 50 {2}· {2}Ricevuti: 35[\s\S]*1\.234,50 €/)
    expect(it_).not.toMatch(/problems|pieces|Received|Supplier|Date/)
  })
})

describe('the mail to a supplier', () => {
  const facts: MailFacts = { kind: 'ORDER', company: 'Prova Moto', contact: null, number: 'PO-1', pieces: 1, totalCents: 406_800, currency: 'EUR', city: null, by: new Date('2026-12-25'), note: null, reason: null, link: 'https://x.test', linkDays: 30, withPdf: true }
  it('🔴 one piece is one piece, and "by" means the same day in every language', () => {
    expect(orderMail(facts, 'en').text).toContain(': 1 piece, €4,068.00 by 25 December 2026.')
    expect(orderMail(facts, 'it').text.replace(/\u00a0/g, ' ')).toContain(': 1 pezzo, 4.068,00 € entro il 25 dicembre 2026.')
    expect(orderMail({ ...facts, pieces: 22 }, 'it').text).toContain('22 pezzi')
    for (const language of ['en', 'it', 'zh'] as const) expect(orderMail(facts, language).text).not.toMatch(/before|1 pieces|1 pezzi/)
  })
})
