/**
 * H.17 — the report of the problems of one delivery, as a PDF for the supplier: what came short, damaged, wrong or late, how many
 * pieces, how much money. A person downloads it and sends it. In Italian for an Italian supplier, else in English (the letters of the
 * PDF have no Chinese). No code of ours stands on it: every reason and state has words. A claim about several lines names each of them,
 * and a few photos stand under their problem (supply/inbound-report-photos.ts); one that did not come is named, the paper is whole without it.
 */

import PDFDocument from 'pdfkit'
import { dayWords, moneyWords } from './buying/order-words.js'
import { room } from './pdf-table.js'

const PAGE_MARGIN = 50
const LINE_GAP = 4
const HEADER_DARK = '#0f172a'
const TEXT_GREY = '#475569'
const RULE_GREY = '#cbd5e1'
const REASON_TONE: Record<string, string> = {
  SHORT_SHIP: '#b91c1c',
  OVER_SHIP: '#92400e',
  WRONG_ITEM: '#b91c1c',
  DAMAGED: '#b91c1c',
  QUALITY_ISSUE: '#b91c1c',
  LATE_ARRIVAL: '#9a3412',
  COST_VARIANCE: '#854d0e',
  OTHER: '#475569',
}

type ReportLanguage = 'en' | 'it'
/** The pieces stand without a sign: Nexus keeps 2 missing pieces as +2, and "Too few pieces, +2" told the supplier the opposite. The reason says which way. */
const WORDS = {
  en: {
    title: 'Delivery problems', shipment: 'Delivery', issued: 'Date of this report', supplier: 'Supplier', expected: 'Expected on', arrived: 'Arrived on', none: 'No problem is noted for this delivery.',
    count: (n: number) => `${n} ${n === 1 ? 'problem' : 'problems'}`, pieces: (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? 'piece' : 'pieces'}`, code: 'Item no.', wanted: 'Ordered', got: 'Received', money: 'Amount', note: 'Note', all: 'In all', sign: 'Confirmed by the supplier', date: 'Date',
    noPhoto: (n: number) => `Photo ${n} could not be read for this paper.`, morePhotos: (n: number) => `${n} more ${n === 1 ? 'photo' : 'photos'}: ask us for ${n === 1 ? 'it' : 'them'}.`,
    reasons: { SHORT_SHIP: 'Too few pieces', OVER_SHIP: 'Too many pieces', WRONG_ITEM: 'Wrong item', DAMAGED: 'Damaged', QUALITY_ISSUE: 'Quality fault', LATE_ARRIVAL: 'Arrived late', COST_VARIANCE: 'Other price than ordered', OTHER: 'Other problem' } as Record<string, string>,
    states: { REPORTED: 'open', OPEN: 'open', ACKNOWLEDGED: 'seen by the supplier', DISPUTED: 'not agreed', RESOLVED: 'solved', WAIVED: 'closed without a claim' } as Record<string, string>,
  },
  it: {
    title: 'Problemi della consegna', shipment: 'Consegna', issued: 'Data del rapporto', supplier: 'Fornitore', expected: 'Prevista il', arrived: 'Arrivata il', none: 'Nessun problema registrato per questa consegna.',
    count: (n: number) => `${n} ${n === 1 ? 'problema' : 'problemi'}`, pieces: (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? 'pezzo' : 'pezzi'}`, code: 'Codice', wanted: 'Ordinati', got: 'Ricevuti', money: 'Importo', note: 'Nota', all: 'In totale', sign: 'Confermato dal fornitore', date: 'Data',
    noPhoto: (n: number) => `La foto ${n} non è leggibile per questo documento.`, morePhotos: (n: number) => (n === 1 ? 'C’è un’altra foto: chiedetela a noi.' : `Ci sono altre ${n} foto: chiedetele a noi.`),
    reasons: { SHORT_SHIP: 'Pezzi mancanti', OVER_SHIP: 'Pezzi in più', WRONG_ITEM: 'Articolo sbagliato', DAMAGED: 'Danneggiato', QUALITY_ISSUE: 'Difetto di qualità', LATE_ARRIVAL: 'Arrivo in ritardo', COST_VARIANCE: 'Prezzo diverso dall’ordine', OTHER: 'Altro problema' } as Record<string, string>,
    states: { REPORTED: 'aperto', OPEN: 'aperto', ACKNOWLEDGED: 'visto dal fornitore', DISPUTED: 'contestato', RESOLVED: 'risolto', WAIVED: 'chiuso senza richiesta' } as Record<string, string>,
  },
} as const

export interface DiscrepancyPdfInput {
  /** The language of the supplier (buying/order-words.ts). */
  language?: ReportLanguage
  brand: {
    name: string
    addressLines?: string[]
    logoUrl?: string | null
  }
  shipment: {
    id: string
    reference: string | null
    type: string
    status: string
    expectedAt: Date | null
    arrivedAt: Date | null
    supplierName?: string | null
  }
  discrepancies: Array<{
    reasonCode: string
    status: string
    reportedAt: Date
    reportedBy: string | null
    description: string | null
    expectedValue: string | null
    actualValue: string | null
    quantityImpact: number | null
    costImpactCents: number | null
    sku: string | null
    productName: string | null
    /** A claim about several lines: each one with its pieces. */
    lines?: Array<{ sku: string; productName: string | null; quantity: number; costImpactCents: number | null }>
    /** Small JPEGs; null = this one could not be read. `more` = how many there are beside these. */
    photos?: Array<Buffer | null>
    more?: number
  }>
  currencyCode: string
}

/** Render the report to a PDF buffer. */
export async function renderInboundDiscrepancyPdf(input: DiscrepancyPdfInput): Promise<Buffer> {
  const language = input.language ?? 'en', w = WORDS[language]
  const day = (at: Date | null) => (at ? dayWords(at, language) : '—'), cash = (cents: number) => moneyWords(cents, input.currencyCode, language)
  const name = input.shipment.reference?.trim() || '—'
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN, right: PAGE_MARGIN },
    info: {
      Title: `${w.title} · ${name}`,
      Creator: 'Nexus Commerce',
      Producer: 'Nexus Commerce',
    },
  })

  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })

  // ── Letterhead ────────────────────────────────────────────────
  doc
    .fontSize(14)
    .fillColor(HEADER_DARK)
    .font('Helvetica-Bold')
    .text(input.brand.name)
  if (input.brand.addressLines && input.brand.addressLines.length > 0) {
    for (const line of input.brand.addressLines) {
      doc
        .fontSize(9)
        .fillColor(TEXT_GREY)
        .font('Helvetica')
        .text(line)
    }
  }
  doc.moveDown(1.5)

  // ── Title + meta ──────────────────────────────────────────────
  doc
    .fontSize(16)
    .fillColor(HEADER_DARK)
    .font('Helvetica-Bold')
    .text(w.title)
  doc.moveDown(0.5)

  drawMetaRow(doc, [[w.shipment, name], [w.issued, day(new Date())]])
  drawMetaRow(doc, [[w.supplier, input.shipment.supplierName?.trim() || '—'], input.shipment.arrivedAt ? [w.arrived, day(input.shipment.arrivedAt)] : [w.expected, day(input.shipment.expectedAt)]])

  doc.moveDown(0.8)
  drawHorizontalRule(doc)
  doc.moveDown(0.6)

  // ── Discrepancy count ─────────────────────────────────────────
  if (input.discrepancies.length === 0) {
    doc
      .fontSize(11)
      .fillColor(TEXT_GREY)
      .font('Helvetica-Oblique')
      .text(w.none)
  } else {
    doc
      .fontSize(11)
      .fillColor(HEADER_DARK)
      .font('Helvetica-Bold')
      .text(w.count(input.discrepancies.length))
    doc.moveDown(0.6)

    // ── Items ────────────────────────────────────────────────
    let totalQtyImpact = 0
    let totalCostImpactCents = 0
    input.discrepancies.forEach((d, i) => {
      if (d.quantityImpact != null) totalQtyImpact += Math.abs(d.quantityImpact)
      if (d.costImpactCents != null) totalCostImpactCents += d.costImpactCents

      const tone = REASON_TONE[d.reasonCode] ?? TEXT_GREY
      // The title of a problem stays with its piece and its numbers; a long note may go on on the next page.
      const piece = d.sku ? `${d.productName ? `${d.productName} · ` : ''}${w.code} ${d.sku}` : ''
      room(doc, 16 + (piece ? doc.fontSize(10).font('Helvetica').heightOfString(piece, { indent: 10 }) : 0) + 14)
      doc
        .fontSize(11)
        .fillColor(tone)
        .font('Helvetica-Bold')
        .text(`${i + 1}. ${w.reasons[d.reasonCode] ?? w.reasons.OTHER}`, { continued: true })
      doc
        .fillColor(TEXT_GREY)
        .font('Helvetica')
        .text(`   ·   ${[day(d.reportedAt), w.states[d.status]].filter(Boolean).join('   ·   ')}`, { continued: false })

      if (d.sku) {
        doc
          .fontSize(10)
          .fillColor(HEADER_DARK)
          .font('Helvetica')
          .text(piece, { indent: 10 })
      }

      const detailParts: string[] = []
      if (d.expectedValue != null) detailParts.push(`${w.wanted}: ${d.expectedValue}`)
      if (d.actualValue != null) detailParts.push(`${w.got}: ${d.actualValue}`)
      if (d.quantityImpact) detailParts.push(w.pieces(d.quantityImpact))
      if (d.costImpactCents != null) detailParts.push(`${w.money}: ${cash(d.costImpactCents)}`)
      if (detailParts.length > 0) {
        doc
          .fontSize(10)
          .fillColor(TEXT_GREY)
          .font('Helvetica')
          .text(detailParts.join('  ·  '), { indent: 10 })
      }
      if (d.description && d.description.trim()) {
        doc
          .fontSize(10)
          .fillColor(TEXT_GREY)
          .font('Helvetica-Oblique')
          .text(`${w.note}: ${d.description.trim()}`, { indent: 10, lineGap: LINE_GAP })
      }
      for (const l of d.lines ?? []) {
        const words = [`${l.productName ? `${l.productName} · ` : ''}${w.code} ${l.sku}`, w.pieces(l.quantity), l.costImpactCents === null ? null : cash(l.costImpactCents)].filter(Boolean).join('  ·  ')
        room(doc, doc.fontSize(10).font('Helvetica').heightOfString(words, { indent: 20 }))
        doc.fontSize(10).fillColor(HEADER_DARK).font('Helvetica').text(words, { indent: 20 })
      }
      drawPhotos(doc, d.photos ?? [], d.more ?? 0, w)
      doc.moveDown(0.6)
    })

    // ── Totals ────────────────────────────────────────────────
    room(doc, 30)
    drawHorizontalRule(doc)
    doc.moveDown(0.4)
    const totalParts: string[] = []
    if (totalQtyImpact !== 0) totalParts.push(w.pieces(totalQtyImpact))
    if (totalCostImpactCents !== 0) totalParts.push(cash(totalCostImpactCents))
    if (totalParts.length > 0) {
      doc
        .fontSize(11)
        .fillColor(HEADER_DARK)
        .font('Helvetica-Bold')
        .text(`${w.all}: ${totalParts.join(' · ')}`)
    }
  }

  // ── Signature block ───────────────────────────────────────────
  room(doc, 70)
  doc.moveDown(2)
  drawHorizontalRule(doc)
  doc.moveDown(0.8)
  doc
    .fontSize(10)
    .fillColor(TEXT_GREY)
    .font('Helvetica')
    .text(`${w.sign}: ___________________________     ${w.date}: __________`)

  doc.end()
  return finished
}

const PHOTO = 112, PHOTO_GAP = 10
/** The photos of one problem side by side; what could not be read, and what is not here, in words under them. */
function drawPhotos(doc: PDFKit.PDFDocument, photos: ReadonlyArray<Buffer | null>, more: number, w: { noPhoto: (n: number) => string; morePhotos: (n: number) => string }): void {
  const missing: number[] = []
  if (photos.some(Boolean)) {
    room(doc, PHOTO + 12)
    const top = doc.y + 6
    let x = PAGE_MARGIN + 10
    photos.forEach((bytes, i) => {
      if (!bytes) { missing.push(i + 1); return }
      try { doc.image(bytes, x, top, { fit: [PHOTO, PHOTO] }); x += PHOTO + PHOTO_GAP } catch { missing.push(i + 1) }
    })
    doc.x = PAGE_MARGIN
    doc.y = top + PHOTO + 6
  } else photos.forEach((_, i) => missing.push(i + 1))
  const words = [...missing.map(w.noPhoto), ...(more ? [w.morePhotos(more)] : [])]
  if (words.length) doc.fontSize(9).fillColor(TEXT_GREY).font('Helvetica').text(words.join(' '), { indent: 10 })
}

function drawMetaRow(doc: PDFKit.PDFDocument, pairs: Array<[string, string]>): void {
  const colWidth = (doc.page.width - PAGE_MARGIN * 2) / pairs.length, inner = colWidth - 12
  // The row is as high as its longest value: a name of three lines pushes the next row down.
  const height = Math.max(...pairs.map(([, value]) => doc.fontSize(11).font('Helvetica-Bold').heightOfString(value, { width: inner })))
  room(doc, height + 18)
  const startY = doc.y
  pairs.forEach(([label, value], i) => {
    const x = PAGE_MARGIN + colWidth * i
    doc
      .fontSize(8)
      .fillColor(TEXT_GREY)
      .font('Helvetica')
      .text(label, x, startY, { width: inner, continued: false })
    doc
      .fontSize(11)
      .fillColor(HEADER_DARK)
      .font('Helvetica-Bold')
      .text(value, x, startY + 10, { width: inner })
  })
  doc.y = startY + height + 18
  doc.x = PAGE_MARGIN
}

function drawHorizontalRule(doc: PDFKit.PDFDocument): void {
  const y = doc.y
  doc
    .strokeColor(RULE_GREY)
    .lineWidth(0.5)
    .moveTo(PAGE_MARGIN, y)
    .lineTo(doc.page.width - PAGE_MARGIN, y)
    .stroke()
}
