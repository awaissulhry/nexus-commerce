import PDFDocument from 'pdfkit'
// B-W2b-GF2 (G076): embedded fonts, so every European letter prints (the standard fonts printed "?").
import { FONT, oneLine, printableText, useFonts } from './fonts'
import { imageSizeOf } from '@nexus/factory-domain/branding/rules'
import { pageLabel, type ComposedBlock, type ComposedDocument, type ComposedFact } from '@nexus/factory-domain/documents/compose'

/**
 * The shared PDF renderer (plan A1 §3.9; GAP-008): paints a composed document (factory-domain documents/compose.ts:
 * every word and number already decided) on A4 with pdfkit, in one fixed geometry for every type:
 *
 *   ┌───────────────────────────────────────────────────────────┐
 *   │ MITTENTE (CEDENTE)                       Documento di …    │  header: the company and its art. 2250 lines,
 *   │ Pelletteria Fittizia S.r.l.                  Numero: …     │  the title, number and date
 *   │ Sede legale: …  P. IVA …  REA …              Data: …       │
 *   │ [ banner of a sample ]                                     │
 *   │ ┌ Destinatario ┐ ┌ Luogo di destinazione ┐ ┌ Vettore ┐     │  the party and the other places
 *   │ facts, three per row (the DDT's transport, a quote's validity)│
 *   │ Codice | Descrizione                  | Q.tà | U.M. | …    │  the lines; the header repeats on every page
 *   │ Come pagare: banca · IBAN …            Imponibile  € …     │  how to pay beside the totals
 *   │ Note: …   [notice box]   [signature boxes]                 │
 *   │ legal line (art. 2250) · footer text           Pagina 1 di 2│  every page
 *   └───────────────────────────────────────────────────────────┘
 *
 * Fonts (B-W2b-GF2, G076; owr-s3-7): Inter regular and bold, the design system's font, embedded as subsets (./fonts.ts), so
 * Polish, Greek, Czech and every other European letter prints as written; a character the fonts lack (CJK, emoji) prints
 * "?". Every box is measured in the font it prints (heightOfString), so the geometry holds Inter's wider letters. Until G076
 * the PDF standard fonts (WinAnsi) printed "?" for any of them.
 * Metadata comes from the composition only (the creation date is the document's date), so the same document gives the
 * same bytes.
 */

export const PDF_CREATOR = 'Nexus Factory'
const REGULAR = FONT.regular
const BOLD = FONT.bold
const TEXT = '#111111'
const MUTED = '#555555'
const RULE = '#9a9a9a'
const SHADE = '#ececec'
const MARGIN = { top: 40, bottom: 60, left: 42, right: 42 } as const
const FOOTER_TOP = 50
/** The totals' box, at the right edge. */
const TOTALS_WIDTH = 240

/** The PDF of a composed document. */
export async function renderDocumentPdf(document: ComposedDocument): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    compress: true,
    lang: document.language,
    displayTitle: true,
    info: {
      Title: printableText(document.meta.title),
      Author: printableText(document.meta.author),
      Subject: printableText(document.meta.subject),
      Keywords: printableText(document.meta.keywords),
      Creator: PDF_CREATOR,
      Producer: PDF_CREATOR,
      CreationDate: new Date(document.meta.createdAt),
    },
  })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  paint(pdf, document, await logoOf(document))
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}

type Pdf = PDFKit.PDFDocument

/** B-W2b-161: the logo's box above the company's name (points): wide logos keep their width, tall ones their height. */
export const LOGO_BOX = { width: 150, height: 42 } as const

/**
 * B-W2b-161 (PLT-228): the company's logo, when its branding has one (compose's issuer.logo): its bytes, read now (every
 * PDF is painted outside a command's transaction). A logo that cannot be read or drawn is left out: the document is printed
 * with the name alone, never refused for its logo.
 */
async function logoOf(document: ComposedDocument): Promise<Buffer | null> {
  const logo = document.issuer.logo
  if (!logo) return null
  try {
    const bytes = await logo.load()
    return bytes ? Buffer.from(bytes) : null
  } catch {
    return null
  }
}

/** Draws the logo at the top left inside LOGO_BOX, its proportions kept; returns the y under it (or `y` when none was drawn). */
function paintLogo(pdf: Pdf, logo: Buffer | null, x: number, y: number): number {
  if (!logo) return y
  const size = imageSizeOf(logo)
  if (!size) return y
  try {
    const scale = Math.min(LOGO_BOX.width / size.width, LOGO_BOX.height / size.height, 1)
    const height = size.height * scale
    pdf.image(logo, x, y, { width: size.width * scale, height })
    return y + height + 6
  } catch {
    return y
  }
}

function paint(pdf: Pdf, document: ComposedDocument, logo: Buffer | null = null): void {
  const left = MARGIN.left
  const right = pdf.page.width - MARGIN.right
  const width = right - left
  const bottom = (): number => pdf.page.height - MARGIN.bottom
  const text = (value: string, x: number, y: number, options: PDFKit.Mixins.TextOptions & { font?: string; size?: number; color?: string } = {}): number => {
    const { font = REGULAR, size = 9, color = TEXT, ...rest } = options
    pdf.font(font).fontSize(size).fillColor(color).text(printableText(value), x, y, { lineGap: 1, ...rest })
    return pdf.y
  }
  const heightOf = (value: string, w: number, font = REGULAR, size = 9): number => pdf.font(font).fontSize(size).heightOfString(printableText(value), { width: w, lineGap: 1 })

  // Header: the company on the left, the title and identity on the right.
  const companyWidth = Math.round(width * 0.58)
  let y: number = paintLogo(pdf, logo, left, MARGIN.top)
  y = text(document.issuer.heading.toUpperCase(), left, y, { font: BOLD, size: 6.5, color: MUTED, width: companyWidth })
  y = text(document.issuer.name, left, y + 1, { font: BOLD, size: 13, width: companyWidth })
  for (const line of document.issuer.lines) y = text(line, left, y + 0.5, { size: 7.5, color: MUTED, width: companyWidth })
  const identityLeft = left + companyWidth + 12
  const identityWidth = right - identityLeft
  // F1 (end run 1; owr-s3-7's one-line rule, fonts.ts): the title is ONE line. Inter is wider than the face before it, and
  // "Documento di trasporto (DDT)" at 14 pt no longer fits this box — it wrapped before "(DDT)". Condensed to fit when it must
  // be, never wrapped; a title that fits is drawn as before (the next row starts one line + the 1 pt gap lower, as text() gave).
  pdf.font(BOLD).fontSize(14).fillColor(TEXT)
  oneLine(pdf, document.title, identityLeft, MARGIN.top, identityWidth, 'right')
  let identityY = MARGIN.top + pdf.currentLineHeight(true) + 1
  for (const fact of document.identity) identityY = text(`${fact.label}: ${fact.value}`, identityLeft, identityY + 2, { size: 10, width: identityWidth, align: 'right' })
  y = Math.max(y, identityY) + 10

  if (document.banner) {
    const height = heightOf(document.banner, width - 12, BOLD, 11) + 10
    pdf.save().rect(left, y, width, height).fillColor('#fde8e8').fill().restore()
    text(document.banner, left + 6, y + 5, { font: BOLD, size: 11, color: '#a40000', width: width - 12, align: 'center' })
    y += height + 8
  }

  y = paintBlocks(pdf, document.blocks, left, y, width, text, heightOf) + 8
  y = paintFacts(pdf, document.facts, left, y, width, text, heightOf) + 10

  // The lines table: its header repeats on every new page, under a short reminder of the document.
  const columns = document.table.columns.map((column) => ({ ...column, width: (width * column.width) / 1000 }))
  const paintTableHeader = (at: number): number => {
    const height = Math.max(...columns.map((column) => heightOf(column.label, column.width - 6, BOLD, 7.5))) + 6
    pdf.save().rect(left, at, width, height).fillColor(SHADE).fill().restore()
    let x = left
    for (const column of columns) {
      text(column.label, x + 3, at + 3, { font: BOLD, size: 7.5, width: column.width - 6, align: column.align })
      x += column.width
    }
    return at + height
  }
  const newPage = (): number => {
    pdf.addPage()
    const top = text(`${document.issuer.name} · ${document.title} ${document.identity[0]?.value ?? ''} (${document.footer.continued})`, left, MARGIN.top, { size: 8, color: MUTED, width })
    return top + 8
  }
  // B-W2b-422 (PLT-231): a document template's words, line by line as written (the header above the lines, the terms after
  // the totals); the code's layout has none.
  const paragraphs = (value: string, at: number): number => {
    let top = at
    for (const line of value.split('\n')) {
      const shown = line.trim() === '' ? ' ' : line
      if (top + heightOf(shown, width, REGULAR, 8.5) > bottom()) top = newPage()
      top = text(shown, left, top, { size: 8.5, width })
    }
    return top
  }
  if (document.intro) y = paragraphs(document.intro, y) + 8
  y = paintTableHeader(y)
  for (const row of document.table.rows) {
    const height = Math.max(...row.map((cell, index) => heightOf(cell, columns[index]!.width - 6, REGULAR, 8.5))) + 6
    if (y + height > bottom()) y = paintTableHeader(newPage())
    let x = left
    row.forEach((cell, index) => {
      const column = columns[index]!
      text(cell, x + 3, y + 3, { size: 8.5, width: column.width - 6, align: column.align })
      x += column.width
    })
    y += height
    pdf.save().moveTo(left, y).lineTo(right, y).lineWidth(0.4).strokeColor(RULE).stroke().restore()
  }
  y += 8

  // How to pay stands beside the totals (on the left, where the table leaves room); both start on the same line.
  const payWidth = width - TOTALS_WIDTH - 20
  const pay = document.pay ?? null
  const payHeight = pay ? heightOf(pay.heading, payWidth - 10, BOLD, 6.5) + 1 + pay.lines.reduce((sum, line, index) => sum + heightOf(line, payWidth - 10, index === 0 ? BOLD : REGULAR, 8.5), 0) : 0
  if (document.totals.length > 0 || pay) {
    const boxLeft = right - TOTALS_WIDTH
    const needed = Math.max(document.totals.length * 15, payHeight)
    if (y + needed > bottom()) y = newPage()
    if (pay) {
      pdf.save().moveTo(left + 1, y).lineTo(left + 1, y + payHeight).lineWidth(1.5).strokeColor(RULE).stroke().restore()
      let payY = text(pay.heading, left + 10, y, { font: BOLD, size: 6.5, color: MUTED, width: payWidth - 10 }) + 1
      pay.lines.forEach((line, index) => {
        payY = text(line, left + 10, payY, { font: index === 0 ? BOLD : REGULAR, size: 8.5, width: payWidth - 10 })
      })
    }
    let totalsY = y
    for (const total of document.totals) {
      const font = total.strong ? BOLD : REGULAR
      text(total.label, boxLeft, totalsY, { font, size: 9, width: TOTALS_WIDTH - 100 })
      text(total.value, boxLeft + TOTALS_WIDTH - 100, totalsY, { font, size: 9, width: 100, align: 'right' })
      totalsY += 15
      if (total.strong) pdf.save().moveTo(boxLeft, totalsY - 2).lineTo(right, totalsY - 2).lineWidth(0.4).strokeColor(RULE).stroke().restore()
    }
    y = Math.max(totalsY, y + payHeight) + 6
  }
  for (const reason of document.vatReasons ?? []) {
    if (y + heightOf(reason, width, REGULAR, 7.5) > bottom()) y = newPage()
    y = text(reason, left, y, { size: 7.5, color: MUTED, width }) + 4
  }

  if (document.terms) y = paragraphs(document.terms, y) + 8

  if (document.notes) {
    const value = `${document.notes.label}: ${document.notes.value}`
    if (y + heightOf(value, width, REGULAR, 8.5) > bottom()) y = newPage()
    y = text(value, left, y, { size: 8.5, width }) + 8
  }

  for (const notice of document.notices) {
    const height = heightOf(notice, width - 12, BOLD, 8.5) + 10
    if (y + height > bottom()) y = newPage()
    pdf.save().rect(left, y, width, height).lineWidth(0.8).strokeColor(TEXT).stroke().restore()
    text(notice, left + 6, y + 5, { font: BOLD, size: 8.5, width: width - 12 })
    y += height + 8
  }

  if (document.signatures.length > 0) {
    const gap = 12
    const boxWidth = (width - gap * (document.signatures.length - 1)) / document.signatures.length
    if (y + 60 > bottom()) y = newPage()
    document.signatures.forEach((caption, index) => {
      const x = left + index * (boxWidth + gap)
      pdf.save().moveTo(x, y + 40).lineTo(x + boxWidth, y + 40).lineWidth(0.6).strokeColor(TEXT).stroke().restore()
      text(caption, x, y + 44, { size: 7.5, color: MUTED, width: boxWidth, align: 'center' })
    })
    y += 60
  }

  // Every page's footer: the legal line (art. 2250 "on every document"), the company's own text, the page label.
  const range = pdf.bufferedPageRange()
  for (let index = range.start; index < range.start + range.count; index++) {
    pdf.switchToPage(index)
    const savedBottom = pdf.page.margins.bottom
    pdf.page.margins.bottom = 0
    const top = pdf.page.height - FOOTER_TOP
    pdf.save().moveTo(left, top).lineTo(right, top).lineWidth(0.4).strokeColor(RULE).stroke().restore()
    const footerWidth = width - 80
    const after = text(document.footer.legal, left, top + 4, { size: 6.5, color: MUTED, width: footerWidth })
    if (document.footer.text) text(document.footer.text, left, after + 1, { size: 6.5, color: MUTED, width: footerWidth })
    text(pageLabel(document.footer.page, index - range.start + 1, range.count), right - 76, top + 4, { size: 7.5, color: MUTED, width: 76, align: 'right' })
    pdf.page.margins.bottom = savedBottom
  }
}

type Text = (value: string, x: number, y: number, options?: PDFKit.Mixins.TextOptions & { font?: string; size?: number; color?: string }) => number
type HeightOf = (value: string, width: number, font?: string, size?: number) => number

/** The party and the other places side by side, each in a box; returns the y under them. */
function paintBlocks(pdf: Pdf, blocks: readonly ComposedBlock[], left: number, top: number, width: number, text: Text, heightOf: HeightOf): number {
  if (blocks.length === 0) return top
  const gap = 10
  const boxWidth = (width - gap * (blocks.length - 1)) / blocks.length
  const inner = boxWidth - 12
  const heights = blocks.map(
    (block) => heightOf(block.heading.toUpperCase(), inner, BOLD, 6.5) + 2 + block.lines.reduce((sum, line, index) => sum + heightOf(line, inner, index === 0 ? BOLD : REGULAR, 9), 0) + 12,
  )
  const height = Math.max(...heights)
  blocks.forEach((block, index) => {
    const x = left + index * (boxWidth + gap)
    pdf.save().rect(x, top, boxWidth, height).lineWidth(0.6).strokeColor(RULE).stroke().restore()
    let y = text(block.heading.toUpperCase(), x + 6, top + 6, { font: BOLD, size: 6.5, color: MUTED, width: inner }) + 2
    block.lines.forEach((line, lineIndex) => {
      y = text(line, x + 6, y, { font: lineIndex === 0 ? BOLD : REGULAR, size: 9, width: inner })
    })
  })
  return top + height
}

/** Label-and-value facts, three per row in a ruled grid; returns the y under them. */
function paintFacts(pdf: Pdf, facts: readonly ComposedFact[], left: number, top: number, width: number, text: Text, heightOf: HeightOf): number {
  if (facts.length === 0) return top
  const perRow = 3
  const cellWidth = width / perRow
  const inner = cellWidth - 8
  let y = top
  for (let start = 0; start < facts.length; start += perRow) {
    const row = facts.slice(start, start + perRow)
    const height = Math.max(...row.map((fact) => heightOf(fact.label, inner, REGULAR, 6.5) + heightOf(fact.value, inner, BOLD, 9))) + 8
    row.forEach((fact, index) => {
      const x = left + index * cellWidth
      pdf.save().rect(x, y, cellWidth, height).lineWidth(0.4).strokeColor(RULE).stroke().restore()
      const valueTop = text(fact.label, x + 4, y + 3, { size: 6.5, color: MUTED, width: inner })
      text(fact.value, x + 4, valueTop + 1, { font: BOLD, size: 9, width: inner })
    })
    y += height
  }
  return y
}
