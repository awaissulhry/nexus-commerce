import PDFDocument from 'pdfkit'
import type { SheetPaper } from '@nexus/factory-domain/product/sheet/paper'
import { pictureForPdf } from '../../../platform/branding/pictures'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
import { FONT, oneLine, printableText, useFonts } from '../../../platform/documents/fonts'

/**
 * owr-s4-5 step 3 (S4; design prod.js:140-143 `prodSheetSvg`, a 1123 × 794 page): the product sheet painted on ONE A4 landscape page
 * (841.89 × 595.28 points; the design's measures × 0.75) with the documents platform's embedded fonts (every European letter
 * prints). The name (bold), the subtitle, a rule; the front and back pictures, each fitted in its tile with "Front" / "Back" below
 * (none, or not a JPEG / PNG the PDF can embed: the tile says "No picture"); the rows on the right (label in capitals, grey; value
 * below); the foot "… no price on this page". Painted on demand, never kept. Never a price: the paper carries none.
 */

const REGULAR = FONT.regular
const BOLD = FONT.bold
const INK = '#111827'
const SUBTLE = '#4b5563'
const LABEL = '#6b7280'
const FAINT = '#9ca3af'
const LINE = '#e5e7eb'

// The design's 1123 × 794 page in points.
const LEFT = 45
const TILE = { top: 112, width: 248, height: 375, gap: 7.5 } as const
const ROWS = { left: 592, top: 128, step: 46.5, gap: 14, sizes: [12.75, 10, 8] } as const

export interface SheetPictures {
  readonly front: Buffer | null
  readonly back: Buffer | null
}

interface OpenedImage {
  readonly width: number
  readonly height: number
}

/** A picture fitted in its tile, centred; false when the PDF cannot embed it (not a JPEG or PNG it reads). */
function paintPicture(pdf: PDFKit.PDFDocument, body: Buffer | null, x: number, y: number, width: number, height: number): boolean {
  if (!body) return false
  try {
    const image = (pdf as unknown as { openImage(source: Buffer): OpenedImage }).openImage(body)
    const scale = Math.min((width - 12) / image.width, (height - 12) / image.height)
    const w = image.width * scale
    const h = image.height * scale
    pdf.image(body, x + (width - w) / 2, y + (height - h) / 2, { width: w, height: h })
    return true
  } catch {
    return false
  }
}

export async function renderSheet(paper: SheetPaper, given: SheetPictures, createdAt: Date): Promise<Buffer> {
  const pictures: SheetPictures = { front: given.front && (await pictureForPdf(given.front)), back: given.back && (await pictureForPdf(given.back)) }
  const pdf = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    // Every place is set by hand on the one page: no margin may push a line onto a second page.
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    compress: true,
    lang: paper.language,
    displayTitle: true,
    info: { Title: printableText(`${paper.title} · ${paper.kind.toLowerCase()}`), Subject: paper.kind, Creator: PDF_CREATOR, Producer: PDF_CREATOR, CreationDate: createdAt },
  })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })
  const width = pdf.page.width
  const height = pdf.page.height
  const right = width - LEFT

  pdf.rect(0, 0, width, height).fill('#ffffff')
  pdf.font(BOLD).fontSize(21).fillColor(INK)
  oneLine(pdf, paper.title, LEFT, 36, right - LEFT)
  pdf.font(REGULAR).fontSize(10.5).fillColor(SUBTLE)
  oneLine(pdf, paper.subtitle, LEFT, 68, right - LEFT)
  pdf.save().moveTo(LEFT, 91.5).lineTo(right, 91.5).lineWidth(1.5).strokeColor(LINE).stroke().restore()

  const tiles: { readonly caption: string; readonly body: Buffer | null }[] = [
    { caption: paper.front, body: pictures.front },
    { caption: paper.back, body: pictures.back },
  ]
  tiles.forEach((tile, index) => {
    const x = LEFT + 7.5 + index * (TILE.width + TILE.gap)
    pdf.save().roundedRect(x, TILE.top, TILE.width, TILE.height, 6).lineWidth(1).strokeColor(LINE).stroke().restore()
    if (!paintPicture(pdf, tile.body, x, TILE.top, TILE.width, TILE.height)) {
      pdf.font(REGULAR).fontSize(10).fillColor(FAINT)
      oneLine(pdf, paper.noPicture, x, TILE.top + TILE.height / 2 - 6, TILE.width, 'center')
    }
    pdf.font(BOLD).fontSize(11.25).fillColor(INK)
    oneLine(pdf, tile.caption, x, TILE.top + TILE.height + 18, TILE.width, 'center')
  })

  const rowWidth = right - ROWS.left
  // A value longer than its line takes as many as it needs, in the letters that leave room for all of them, and the rows under it move down.
  const heightIn = (value: string, size: number): number => pdf.font(REGULAR).fontSize(size).heightOfString(printableText(value), { width: rowWidth })
  const stepIn = (value: string, size: number): number => Math.max(ROWS.step, 13 + heightIn(value, size) + ROWS.gap)
  const size = ROWS.sizes.find((one) => ROWS.top + paper.rows.reduce((sum, row) => sum + stepIn(row.value, one), 0) <= height - 48) ?? ROWS.sizes.at(-1)!
  const room = height - 48 - ROWS.top
  const rows = [...paper.rows]
  // More names than the page holds in the smallest letters: as many as fit, and how many more there are.
  const longest = rows.reduce((at, row, index) => (heightIn(row.value, size) > heightIn(rows[at]!.value, size) ? index : at), 0)
  const names = rows[longest]?.value.split(' · ') ?? []
  for (let kept = names.length - 1; kept > 0 && rows.reduce((sum, row) => sum + stepIn(row.value, size), 0) > room; kept--) rows[longest] = { ...rows[longest]!, value: `${names.slice(0, kept).join(' · ')} · +${names.length - kept}` }
  let y: number = ROWS.top
  for (const row of rows) {
    pdf.font(BOLD).fontSize(9).fillColor(LABEL)
    oneLine(pdf, row.label.toUpperCase(), ROWS.left, y, rowWidth)
    pdf.font(REGULAR).fontSize(size).fillColor(INK).text(printableText(row.value), ROWS.left, y + 13, { width: rowWidth })
    y += stepIn(row.value, size)
  }

  pdf.font(REGULAR).fontSize(8.25).fillColor(FAINT)
  oneLine(pdf, paper.foot, LEFT, height - 36, right - LEFT)

  pdf.end()
  await ended
  return Buffer.concat(chunks)
}
