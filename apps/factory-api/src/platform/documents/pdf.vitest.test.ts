import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { attachDocumentLogo, type CompanyLegal, type DocumentInput } from '@nexus/factory-domain/documents/model'
import { attachLooks } from '@nexus/factory-domain/documents/look/attached'
import { BEFORE_DESIGN, READY_LOOKS, readyDesign, type PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { PAPERS, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { lookSample } from '@nexus/factory-domain/documents/look/sample'
import { composeLabel } from '@nexus/factory-domain/labels/model'
import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { renderLabelPdf } from './label-pdf'
import { printableText } from './fonts'
import { footIsFull, renderDocumentPdf } from './pdf'
import { pdfPageCount, pdfStreams, pdfText, pdfTextRuns } from './testing/pdf-text'

// The renderer on its own: what a printed document says, read back from the PDF bytes. Every company, tax number and
// address is FAKE (as in the FatturaPA fixtures: office code 000 has no tax office).

const COMPANY: CompanyLegal = {
  legalName: 'Pelletteria Fittizia S.r.l.',
  address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' },
  vatNumber: 'IT12345670009',
  fiscalCode: '12345670009',
  reaOffice: 'MI',
  reaNumber: '0000001',
  shareCapital: '10000.00',
  currency: 'EUR',
  documentFooter: 'Made up for tests',
}

const ddt = (lines = 2): DocumentInput => ({
  type: 'DDT',
  language: 'it',
  number: '2026/000143',
  date: '2026-10-28',
  currency: 'EUR',
  company: COMPANY,
  party: { name: 'Motoabbigliamento Immaginario S.p.A.', address: { line1: 'Viale delle Prove 42', postalCode: '40121', city: 'Bologna', province: 'BO', country: 'IT' } },
  lines: Array.from({ length: lines }, (_, index) => ({ code: `JKT-${index}`, description: `Giacca in pelle bovina nera, taglia ${46 + index}`, quantity: '2', uom: 'PCS' })),
  transport: { reason: 'SALE', transportBy: 'CARRIER', carrier: { name: 'Trasporti Esempio S.r.l.' }, startAt: '2026-10-28T13:30:00Z', appearance: 'Scatole', packages: 3, grossWeightKg: '12.5' },
})
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

describe('renderDocumentPdf', () => {
  it('prints the c.c. art. 2250 block and the DPR 472/1996 fields of a DDT, readable back from the PDF', async () => {
    const pdf = await renderDocumentPdf(composeDocument(ddt()))
    expect(pdf.subarray(0, 8).toString('latin1')).toMatch(/^%PDF-1\.\d/)
    const text = pdfText(pdf)
    for (const expected of [
      'Pelletteria Fittizia S.r.l.',
      'Sede legale: Via dei Conciatori Finti 1, 20121 Milano (MI)',
      'P. IVA IT12345670009 · C.F. 12345670009',
      'Registro Imprese di MI n. 12345670009 · REA MI-0000001',
      'Capitale sociale versato € 10.000,00',
      'Documento di trasporto (DDT)',
      'Numero: 2026/000143',
      'Causale del trasporto',
      'Vendita',
      'Trasporto a cura del',
      'Trasporti Esempio S.r.l.',
      'Inizio trasporto (data e ora)',
      '28/10/2026 14:30',
      'Aspetto esteriore dei beni',
      'Numero colli',
      'Peso lordo (kg)',
      'Descrizione dei beni (natura e qualità)',
      'Giacca in pelle bovina nera, taglia 46',
      'Firma del destinatario',
      'Pagina 1 di 1',
    ]) {
      expect(text, expected).toContain(expected)
    }
    expect(text).not.toMatch(/Importo|€ 0/)
  })

  it('gives the same bytes for the same document (fixed metadata, no clock)', async () => {
    const first = await renderDocumentPdf(composeDocument(ddt()))
    const second = await renderDocumentPdf(composeDocument(ddt()))
    expect(sha256(second)).toBe(sha256(first))
    // The info dictionary: the producer and the creation date (the document's date in Rome), never the clock.
    expect(first.toString('latin1')).toContain('(Nexus Factory)')
    expect(first.toString('latin1')).toContain('(D:20261027230000Z)')
  })

  it('repeats the table header, the legal footer and the page count on every page of a long document', async () => {
    const pdf = await renderDocumentPdf(composeDocument(ddt(100)))
    expect(pdfPageCount(pdf)).toBe(3)
    const text = pdfText(pdf)
    expect(text.match(/REA MI-0000001 · Capitale sociale/g)).toHaveLength(3)
    expect(text).toContain('Pagina 3 di 3')
    expect(text.match(/Descrizione dei beni \(natura e qualità\)/g)).toHaveLength(3)
    expect(text).toContain('Documento di trasporto (DDT) 2026/000143 (segue)')
  })

  it('says on an invoice copy that it is a courtesy copy, in English too', async () => {
    const invoice: DocumentInput = {
      ...ddt(),
      type: 'INVOICE_COPY',
      language: 'en',
      transport: null,
      lines: [{ description: 'Leather jacket', quantity: '1', uom: 'PCS', unitPrice: '250', amountMinor: 25000, vatRate: '22' }],
      totals: { netMinor: 25000, vat: [{ rate: '22', taxableMinor: 25000, vatMinor: 5500 }], grossMinor: 30500 },
    }
    const text = pdfText(await renderDocumentPdf(composeDocument(invoice)))
    expect(text).toContain('Invoice - courtesy copy')
    expect(text).toContain('Courtesy copy with no fiscal value.')
    expect(text).toContain('€305.00')
  })

  it('prints how to pay beside the totals, and why no VAT applies', async () => {
    const invoice: DocumentInput = {
      ...ddt(),
      type: 'INVOICE_COPY',
      language: 'en',
      transport: null,
      lines: [{ description: 'Leather jacket', quantity: '1', uom: 'PCS', unitPrice: '250', amountMinor: 25000, vatRate: '0', vatNature: 'N3.2' }],
      totals: { netMinor: 25000, vat: [{ rate: '0', nature: 'N3.2', taxableMinor: 25000, vatMinor: 0, reason: 'Made-up law 41' }], grossMinor: 25000 },
      payment: { method: 'MP05', bank: { iban: 'IT00X0000000000000000000000', bankName: 'Banca Finta', accountHolder: 'Pelletteria Fittizia S.r.l.' } },
    }
    const text = pdfText(await renderDocumentPdf(composeDocument(invoice)))
    for (const expected of ['How to pay', 'Banca Finta · IT00 X000 0000 0000 0000 0000 000', 'Please write: 2026/000143', 'N3.2: Made-up law 41']) expect(text, expected).toContain(expected)
  })

  it('a bank number is never broken at the end of a line, and is copied with plain spaces', async () => {
    const number = 'IT00 X000 0000 0000 0000 0000 000'
    // One that fits beside its bank, and longer and longer ones that do not: the line ends before the number, never in it.
    for (const bankName of ['Banca Finta', 'Banca Finta di Seedville', 'Banca Finta di Seedville e Provincia', 'Banca Finta di Seedville, Provincia e Dintorni, agenzia di Seedstadt']) {
      const invoice: DocumentInput = {
        ...ddt(),
        type: 'INVOICE_COPY',
        language: 'en',
        transport: null,
        lines: [{ description: 'Leather jacket', quantity: '1', uom: 'PCS', unitPrice: '250', amountMinor: 25000, vatRate: '22' }],
        totals: { netMinor: 25000, vat: [{ rate: '22', taxableMinor: 25000, vatMinor: 5500 }], grossMinor: 30500 },
        payment: { method: 'MP05', bank: { iban: number, bankName, accountHolder: 'Pelletteria Fittizia S.r.l.' } },
      }
      const lines = pdfText(await renderDocumentPdf(composeDocument(invoice))).split('\n')
      expect(lines.filter((line) => line.includes('IT00')), bankName).toEqual([expect.stringMatching(new RegExp(`(^|· )${number}$`))])
      expect(lines.join('\n'), bankName).not.toContain('\u00a0')
    }
  })

  // B-W2b-GF2 (G076): the fonts are embedded, so every European letter prints as written.
  it('prints Polish, Greek, Czech and Cyrillic as written (embedded fonts); only what the fonts lack becomes "?"', async () => {
    expect(printableText('Società € “x” — Łódź\n')).toBe('Società € “x” — Łódź ')
    expect(printableText('Ελληνικά · Žluťoučký kůň · Ștefănescu · Москва')).toBe('Ελληνικά · Žluťoučký kůň · Ștefănescu · Москва')
    expect(printableText('東京 🙂\tok')).toBe('?? ??ok')
    const foreign: DocumentInput = {
      ...ddt(1),
      party: { name: 'Łódzka Odzież Sp. z o.o.', address: { line1: 'ul. Piotrkowska 1', postalCode: '90-001', city: 'Łódź', province: null, country: 'PL' } },
      lines: [{ code: 'JKT-0', description: 'Μπουφάν δερμάτινο · kožená bunda · Żółta', quantity: '1', uom: 'PCS' }],
    }
    const pdf = await renderDocumentPdf(composeDocument(foreign))
    const text = pdfText(pdf)
    for (const expected of ['Łódzka Odzież Sp. z o.o.', 'Łódź', 'Μπουφάν δερμάτινο · kožená bunda · Żółta', 'Pelletteria Fittizia S.r.l.']) expect(text, expected).toContain(expected)
    expect(text).not.toContain('?ód?')
    // The fonts travel inside the PDF (subsets), and the same document still gives the same bytes.
    expect(pdf.toString('latin1')).toMatch(/\/FontFile2/)
    // owr-s3-7 (pin moved): Inter, the design system's font, no longer Liberation Sans (Arial's metrics).
    expect(pdf.toString('latin1')).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter-Regular/)
    expect(sha256(await renderDocumentPdf(composeDocument(foreign)))).toBe(sha256(pdf))
  })
})

describe('renderDocumentPdf without a look', () => {
  // What the painter drew for each paper before there were looks (every text, box and line of its pages, hashed): not a point moved.
  // Pins moved once: a unit is said in words (PCS → pz, PAIR → paia). With the code put back in that one cell, each drawing equals its old pin.
  const DRAWN: Readonly<Record<Paper, string>> = {
    INVOICE: 'bb1a258c3a90f0a0',
    CREDIT_NOTE: '435798f350ae6382',
    PROFORMA: '7c8ba2a23882ca87',
    QUOTE: '21ad43eb871bcd4a',
    ORDER_CONFIRMATION: 'e9acef66f592aaca',
    DDT: '59550b4619f8f9a5',
    PACKING_LIST: 'e43c85eaaaa1881c',
    COMMERCIAL_INVOICE: '5616999b5a5bea96',
    PURCHASE_ORDER: '865f5e5a807d74ed',
  }
  const drawn = (pdf: Buffer): string => createHash('sha256').update(pdfStreams(pdf).filter((stream) => / Tm\b/.test(stream) || /\bBT\b/.test(stream)).join('\n')).digest('hex').slice(0, 16)
  it.each(PAPERS)('%s is drawn as it always was', async (paper) => {
    expect(drawn(await renderDocumentPdf(composeDocument({ ...lookSample(paper, 'it', { ...COMPANY }, '2026-12-22'), payment: null, notes: 'Una nota' })))).toBe(DRAWN[paper])
  })
})

describe('renderDocumentPdf with a look', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const dressed = (design: PaperDesign, paper: Paper, logo: (() => Promise<Uint8Array | null>) | null = null) => {
    const company = attachLooks(attachDocumentLogo({ ...COMPANY }, logo ? { fileId: 'x', load: logo } : null), { [paper]: { id: null, revision: 1, design, colour: null } })
    return lookSample(paper, 'en', company, '2026-12-22')
  }

  it.each(READY_LOOKS)('%s prints every word of every paper on its page, and the same bytes twice', async (style) => {
    for (const paper of PAPERS) {
      const document = composeDocument(dressed(readyDesign(style), paper))
      const pdf = await renderDocumentPdf(document)
      const text = pdfText(pdf).replace(/\s+/g, ' ')
      for (const expected of [document.title, document.identity[0]!.value, ...document.totals.map((row) => row.value), ...document.facts.map((fact) => fact.value), ...document.signatures, 'Page 1 of 1']) expect(text, `${paper}: ${expected}`).toContain(expected)
      expect(pdfPageCount(pdf), paper).toBe(1)
      expect(sha256(await renderDocumentPdf(composeDocument(dressed(readyDesign(style), paper))))).toBe(sha256(pdf))
    }
  })

  it('begun from the paper as it was, what a person adds is printed: words in the foot, a line, another edge', async () => {
    const words = (id: string, en: string) => ({ id, kind: 'text' as const, words: { it: '', en }, size: 8, bold: false, italic: false, ink: 'TEXT' as const })
    const design: PaperDesign = { ...BEFORE_DESIGN, edge: 'WIDE', top: [...BEFORE_DESIGN.top, { id: 'mine', cells: [{ at: 0, span: 12, thing: words('hello', 'Hello from the top') }] }], foot: [{ id: 'more', cells: [{ at: 0, span: 12, thing: words('bye', 'Goodbye from the foot') }] }, ...BEFORE_DESIGN.foot] }
    const text = pdfText(await renderDocumentPdf(composeDocument(dressed(design, 'INVOICE')))).replace(/\s+/g, ' ')
    for (const expected of ['Hello from the top', 'Goodbye from the foot', 'Page 1 of 1', '€2,488.80']) expect(text).toContain(expected)
  })

  /** Each text with the place it is drawn at (points from the page's left and bottom), in drawing order. */
  const drawnAt = (pdf: Buffer): { text: string; x: number; y: number }[] => {
    const places = pdfStreams(pdf).flatMap((stream) => [...stream.matchAll(/([-\d.]+) ([-\d.]+) Tm\b/g)])
    const runs = pdfTextRuns(pdf)
    expect(places).toHaveLength(runs.length)
    return runs.map((text, index) => ({ text, x: Number.parseFloat(places[index]![1]!), y: Number.parseFloat(places[index]![2]!) }))
  }

  it.each(READY_LOOKS)('%s prints a deposit, a reason for no tax and a big sum each on its own line, every amount whole', async (style) => {
    const totals = { netMinor: 2_074_000_000, vat: [{ rate: '0', nature: 'N3.1', taxableMinor: 2_074_000_000, vatMinor: 0, reason: 'Made-up reason' }], grossMinor: 2_074_000_000, depositMinor: 300_000 }
    for (const narrow of [false, true]) {
      const ready = readyDesign(style)
      const after = [{ id: 'sum', cells: [{ at: 0, span: 5, thing: { id: 'totals', kind: 'totals' as const } }, { at: 6, span: 6, thing: { id: 'pay', kind: 'pay' as const } }] }, ...ready.papers.INVOICE.after.slice(1)]
      const design: PaperDesign = narrow ? { ...ready, edge: 'WIDE', papers: { ...ready.papers, INVOICE: { ...ready.papers.INVOICE, after } } } : ready
      const drawn = drawnAt(await renderDocumentPdf(composeDocument({ ...dressed(design, 'INVOICE'), currency: 'PKR', totals })))
      const total = drawn.findIndex((run) => run.text === 'Net amount')
      const rows = ['Net amount', 'No VAT (N3.1)', 'Total', 'Deposit already invoiced', 'N3.1: Made-up reason'].map((label) => drawn.slice(total).find((run) => run.text.trim() === label)!)
      expect(rows.every(Boolean), `${style} ${narrow}`).toBe(true)
      // Each stands under the one before, by its letters at least.
      for (const [index, row] of rows.entries()) if (index > 0) expect(rows[index - 1]!.y - row.y, row.text).toBeGreaterThan(8)
      for (const [index, amount] of ['PKR 20,740,000.00', 'PKR 0.00', 'PKR 20,740,000.00', '-PKR 3,000.00'].entries()) {
        const beside = drawn.find((run) => run.y === rows[index]!.y && run.text === amount)
        expect(beside, `${rows[index]!.text}: ${amount}`).toBeDefined()
        expect(beside!.x).toBeGreaterThan(rows[index]!.x)
      }
    }
  })

  it('prints the legal line and the page number on every page, however many words stand at the foot: what finds no room stands under the lines', async () => {
    const words = Array.from({ length: 60 }, (_, index) => `Condition ${index + 1}`).join('\n')
    const long = { id: 'long', kind: 'text' as const, words: { it: '', en: words }, size: 8, bold: false, italic: false, ink: 'TEXT' as const }
    const clear = readyDesign('CLEAR')
    for (const foot of [[{ id: 'l', cells: [{ at: 0, span: 12, thing: long }] }, ...clear.foot], [{ id: 'l', cells: [{ at: 0, span: 6, thing: { id: 'legal', kind: 'legal' as const } }, { at: 6, span: 4, thing: long }, { at: 10, span: 2, thing: { id: 'page', kind: 'page' as const } }] }]]) {
      const document = composeDocument(dressed({ ...clear, foot }, 'INVOICE'))
      expect(await footIsFull(document)).toBe(true)
      const pdf = await renderDocumentPdf(document)
      const pages = pdfPageCount(pdf)
      const text = pdfText(pdf)
      expect(pages).toBe(2)
      expect(text.match(/Pelletteria Fittizia S\.r\.l\. · Registered office/g)).toHaveLength(pages)
      expect(text.match(/Page \d of 2/g)).toEqual(['Page 1 of 2', 'Page 2 of 2'])
      expect(text.match(/Condition 60/g)).toHaveLength(1)
    }
    expect(await footIsFull(composeDocument(dressed(clear, 'INVOICE')))).toBe(false)
  })

  it('goes over as many pages as 200 lines with long words need: the head on each, the totals and the notice once, at the end', async () => {
    const input = dressed(readyDesign('CLEAR'), 'INVOICE')
    const lines = Array.from({ length: 200 }, (_, index) => ({ ...input.lines[index % 4]!, description: `Line ${index + 1} ${'with many long words '.repeat(index % 6)}` }))
    const pdf = await renderDocumentPdf(composeDocument({ ...input, lines }))
    const pages = pdfPageCount(pdf)
    expect(pages).toBeGreaterThan(5)
    const text = pdfText(pdf)
    expect(text.match(/\bWhat\b/g)).toHaveLength(pages)
    expect(text).toContain(`Page ${pages} of ${pages}`)
    expect(text.match(/€2,488\.80/g)).toHaveLength(1)
    expect(text.match(/Courtesy copy/g)).toHaveLength(1)
    for (const line of [1, 77, 200]) expect(text).toContain(`Line ${line}`)
  })

  it('is never refused for a picture: a logo that is not there or cannot be read is left out', async () => {
    for (const load of [async () => null, async () => Buffer.from('not a picture'), async () => Promise.reject(new Error('the store does not answer'))]) {
      const pdf = await renderDocumentPdf(composeDocument(dressed(readyDesign('BAND'), 'INVOICE', load)))
      expect(pdfText(pdf)).toContain('Pelletteria Fittizia S.r.l.')
    }
    expect((await renderDocumentPdf(composeDocument(dressed(readyDesign('BAND'), 'INVOICE', async () => PNG)))).toString('latin1')).toMatch(/\/Subtype \/Image/)
  })

  it('reads a picture of the look from the company’s files', async () => {
    const clear = readyDesign('CLEAR')
    const fileId = '0199f0a0-0000-7000-8000-000000000009'
    const design: PaperDesign = { ...clear, foot: [{ id: 'pic', cells: [{ at: 0, span: 3, thing: { id: 'stamp', kind: 'picture', fileId, height: 10 } }] }, ...clear.foot] }
    const asked: string[] = []
    const pictures = async (id: string) => {
      asked.push(id)
      return PNG
    }
    const company = attachLooks({ ...COMPANY }, { QUOTE: { id: null, revision: 1, design, colour: null, pictures } })
    await renderDocumentPdf(composeDocument(lookSample('QUOTE', 'en', company, '2026-12-22')))
    expect(asked).toEqual([fileId])
  })
})

describe('renderLabelPdf', () => {
  it('draws a label per copy on the stock size, with the scannable id as text and as Code 128 bars', async () => {
    const scanId = formatScanId({ type: 'BUNDLE', tenantTag: tenantTag('0199f0a0-0000-7000-8000-000000000001'), ref: 70000 })
    const label = composeLabel({ kind: 'BUNDLE', language: 'en', scanId, maker: 'Seed A', title: 'Style JKT-01', fields: { size: '50', pieces: '12' } })
    const pdf = await renderLabelPdf(label, { widthMm: 100, heightMm: 50 }, 2)
    expect(pdfPageCount(pdf)).toBe(2)
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox \[0 0 283\.46\d* 141\.73\d*\]/)
    const text = pdfText(pdf)
    expect(text.match(new RegExp(scanId, 'g'))).toHaveLength(2)
    expect(text).toContain('Bundle · Seed A')
    // (start + 14 symbols + check) × 3 bars + the stop's 4 bars, per copy, drawn as filled rectangles.
    const rectangles = pdfStreams(pdf).join('\n').match(/ re\n/g) ?? []
    expect(rectangles.length).toBe(2 * (16 * 3 + 4))
    await expect(renderLabelPdf(label, { widthMm: 100, heightMm: 50 }, 0)).rejects.toThrow(RangeError)
  })
})
