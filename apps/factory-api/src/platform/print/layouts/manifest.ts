import PDFDocument from 'pdfkit'
import { inSheetOrder, sheetTotals, type ManifestSheet } from '@nexus/factory-domain/shipping/manifest/rules'
import { parseDecimal, ZERO } from '@nexus/factory-domain/tax/decimal'
import { PDF_CREATOR } from '../../documents/pdf'
// B-W2b-GF2 (G076): embedded fonts, so every European letter prints (the standard fonts printed "?").
import { FONT, printableText, useFonts } from '../../documents/fonts'

/**
 * The day's sheet for a carrier laid out (B-W2b-395; LOG-049; design warehouse.shipments "End-of-day manifest PDF": the driver
 * signs the paper): an A4 page (more when the shipments run over) with the company, the site and its address, the carrier and
 * the day; one row per shipment handed over (its number, the consignee and where, parcels, weight, tracking numbers, DDT);
 * the totals; and the boxes the driver signs (name, signature, the time the goods were taken) and the dock signs. Italian and
 * English headings side by side (the driver's and the office's). A preview says PREVIEW across the top and names no closing
 * time; a sheet closed by the system says so. No price, no person of ours. The sheet is composed in factory-domain
 * shipping/manifest/rules.ts; here it becomes a PDF (stored by modules/shipping/manifest, printed on the site's A4 printer).
 */

const MM = 72 / 25.4
const PAGE = { width: 210 * MM, height: 297 * MM, margin: 14 * MM }
const ROW = 15
const HEAD = 9

/** The columns: their headings and width shares of the inner width. */
const COLUMNS = [
  { key: 'n', heading: '#', share: 0.04 },
  { key: 'number', heading: 'Spedizione / Shipment', share: 0.19 },
  { key: 'consignee', heading: 'Destinatario / Consignee', share: 0.25 },
  { key: 'parcels', heading: 'Colli', share: 0.06 },
  { key: 'weight', heading: 'Kg', share: 0.08 },
  { key: 'tracking', heading: 'Tracking', share: 0.24 },
  { key: 'ddt', heading: 'DDT', share: 0.14 },
] as const

/**
 * A text as the lines it needs in a width, at the font set now: broken between words, and in a word (a long number) only when it is wider
 * than the line by itself. The driver signs for what stands here: nothing is cut.
 */
function linesOf(pdf: PDFKit.PDFDocument, text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of printableText(text).split(' ').filter((part) => part !== '')) {
    const longer = line === '' ? word : `${line} ${word}`
    if (pdf.widthOfString(longer) <= width) {
      line = longer
      continue
    }
    if (line !== '') lines.push(line)
    line = ''
    for (const char of word) {
      if (line !== '' && pdf.widthOfString(line + char) > width) {
        lines.push(line)
        line = ''
      }
      line += char
    }
  }
  return line === '' ? lines : [...lines, line]
}

/** The sheet as a PDF (bytes). */
export async function manifestPdf(sheet: ManifestSheet): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    bufferPages: true,
    compress: true,
    lang: 'it',
    info: { Title: printableText(`Distinta ${sheet.carrier.name} ${sheet.day}`), Creator: PDF_CREATOR, Producer: PDF_CREATOR, CreationDate: new Date(0) },
  })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  const inner = PAGE.width - 2 * PAGE.margin
  const left = PAGE.margin
  const text = (value: string, x: number, y: number, size: number, bold = false, colour = '#111111') => {
    pdf.font(bold ? FONT.bold : FONT.regular).fontSize(size).fillColor(colour)
    pdf.text(printableText(value), x, y, { lineBreak: false })
  }
  /** As many lines as it needs, `step` apart; answers the y under them. */
  const block = (value: string, x: number, y: number, width: number, size: number, step: number, bold = false, colour = '#111111'): number => {
    const lines = linesOf(pdf.font(bold ? FONT.bold : FONT.regular).fontSize(size), value, width)
    lines.forEach((line, index) => text(line, x, y + index * step, size, bold, colour))
    return y + Math.max(1, lines.length) * step
  }
  const rows = inSheetOrder(sheet.shipments)
  const totals = sheetTotals(rows)

  const header = (): number => {
    pdf.addPage({ size: 'A4', margin: 0 })
    let y = PAGE.margin
    if (sheet.preview) {
      pdf.rect(left, y, inner, 18).fill('#111111')
      text('ANTEPRIMA - NON CHIUSA / PREVIEW - NOT CLOSED', left + 6, y + 4, 10, true, '#ffffff')
      y += 26
    }
    text('Distinta di consegna al vettore / Carrier manifest', left, y, 15, true)
    y += 22
    let under = block(sheet.companyName, left, y, inner * 0.58, 10, 13, true)
    under = block(`${sheet.site.code} - ${sheet.site.name}`, left, under, inner * 0.58, 9, 12)
    for (const line of sheet.site.address.slice(0, 3)) under = block(line, left, under, inner * 0.58, 8, 11, false, '#555555')
    const right = left + inner * 0.62
    const facts: [string, string][] = [
      ['Vettore / Carrier', `${sheet.carrier.name} (${sheet.carrier.code})`],
      ['Giorno / Day', sheet.day],
      ['Distinta / Sheet', sheet.sheetId ? sheet.sheetId.slice(-12).toUpperCase() : '-'],
      ['Chiusa / Closed', sheet.closedAt ? `${sheet.closedAt}${sheet.closedBySystem ? ' (sistema / system)' : ''}` : '-'],
    ]
    let beside = y
    for (const [label, value] of facts) {
      text(label, right, beside, 8, false, '#555555')
      beside = block(value, right + inner * 0.16, beside, inner * 0.22, 8.5, 11, true) + 2
    }
    y = Math.max(y + 62, under + 4, beside + 4)
    // The table's heading row.
    pdf.rect(left, y, inner, ROW).fill('#ececec')
    let x = left
    for (const column of COLUMNS) {
      text(column.heading, x + 3, y + 4, 7.5, true)
      x += column.share * inner
    }
    return y + ROW
  }

  let head = header()
  let y = head
  const bottom = PAGE.height - PAGE.margin - 8
  /** The rows end here: the totals and the boxes to sign follow them on the last page. */
  const limit = bottom - 150
  if (rows.length === 0) {
    text('Nessuna spedizione consegnata al vettore / Nothing handed over to the carrier.', left + 3, y + 5, 9)
    y += ROW + 6
  }
  rows.forEach((row, index) => {
    const cells: Record<(typeof COLUMNS)[number]['key'], readonly { readonly text: string; readonly muted?: boolean }[]> = {
      n: [{ text: String(index + 1) }],
      number: [{ text: row.number }],
      consignee: [{ text: row.consignee }, { text: `${row.city} (${row.country})`, muted: true }],
      parcels: [{ text: String(row.parcels) }],
      weight: [{ text: (parseDecimal(row.weightKg) ?? ZERO).toFixed(2) }],
      // As many numbers on a line as it holds.
      tracking: [{ text: row.trackingNumbers.length === 0 ? '-' : row.trackingNumbers.join('  ') }],
      ddt: [{ text: row.ddtNumber ?? '-' }],
    }
    const laid = COLUMNS.map((column) => {
      pdf.font(column.key === 'number' ? FONT.bold : FONT.regular).fontSize(8)
      return cells[column.key].flatMap((part) => linesOf(pdf, part.text, column.share * inner - 6).map((line) => ({ line, muted: part.muted === true })))
    })
    // A shipment may have 99 parcels, and the driver signs for each number: a row longer than a page goes on over it, under its own number.
    for (let rest = laid; ; ) {
      const lines = Math.max(...rest.map((column) => column.length))
      const height = HEAD + lines * 10
      // Not on this page, and something stands on it: a new one, unless the row is longer than a page and a good part of it finds room here.
      if (y + height > limit && y > head && (height <= limit - head || y + HEAD + 100 > limit)) y = head = header()
      const fits = Math.min(lines, Math.max(5, Math.floor((limit - y - HEAD) / 10)))
      let x = left
      COLUMNS.forEach((column, at) => {
        rest[at]!.slice(0, fits).forEach(({ line, muted }, place) => text(line, x + 3, y + 3 + place * 10, 8, column.key === 'number' && !muted, muted ? '#555555' : '#111111'))
        x += column.share * inner
      })
      y += Math.max(HEAD + fits * 10, 2 * 10 + 4)
      pdf.moveTo(left, y).lineTo(left + inner, y).lineWidth(0.4).strokeColor('#9a9a9a').stroke()
      if (fits === lines) break
      rest = rest.map((column, at) => (COLUMNS[at]!.key === 'number' ? [{ line: row.number, muted: false }, { line: '(segue / continued)', muted: true }] : column.slice(fits)))
      y = head = header()
    }
  })

  // Totals and the signatures (on the last page, a new one when there is no room).
  if (y > limit) y = header()
  y += 8
  text(`Spedizioni / Shipments: ${totals.shipments}    Colli / Parcels: ${totals.parcels}    Peso / Weight: ${(parseDecimal(totals.weightKg) ?? ZERO).toFixed(2)} kg`, left, y, 10, true)
  y += 30
  const box = (label: string, x: number, width: number) => {
    pdf.rect(x, y, width, 60).lineWidth(0.6).strokeColor('#111111').stroke()
    text(label, x + 5, y + 4, 7.5, false, '#555555')
  }
  const third = (inner - 12) / 3
  box("Autista (nome) / Driver's name", left, third)
  box('Firma autista / Driver signature', left + third + 6, third)
  box('Ora del ritiro / Time collected', left + 2 * (third + 6), third)
  y += 70
  box('Per il mittente / For the sender', left, third)
  y += 70
  text('I colli elencati sono stati consegnati al vettore integri. / The parcels listed were handed over to the carrier intact.', left, y, 8, false, '#555555')
  // Each page says how many there are: the driver sees that none is missing.
  const pages = pdf.bufferedPageRange()
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    pdf.switchToPage(index)
    text(`Pagina / Page ${index - pages.start + 1} di / of ${pages.count}`, left, PAGE.height - PAGE.margin + 2, 7, false, '#555555')
  }
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}
