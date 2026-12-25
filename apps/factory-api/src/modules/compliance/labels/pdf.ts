import PDFDocument from 'pdfkit'
import { create as createQr } from 'qrcode'
import type { RenderedLabel } from '@nexus/factory-domain/compliance/labels/render'
import { hundredthsOf, LAYOUT_PRESETS } from '@nexus/factory-domain/compliance/labels/rules'
import { barsInPdf, careSpots, CE_NUMBER, graphicHeight } from '@nexus/factory-domain/compliance/labels/geometry'
import { barHeight, blockPositions } from '@nexus/factory-domain/compliance/labels/zpl'
import { code128Bars } from '@nexus/factory-domain/labels/code128'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
// B-W2b-GF2 (G076): embedded fonts, so every European letter prints (the standard fonts printed "?").
import { FONT, oneLine, printableText, useFonts } from '../../../platform/documents/fonts'

/**
 * The garment label as a PDF page of the label's size (B-W1-19; the browser's fallback and the proof on paper, design 02
 * `lb-sheet`), in the geometry of factory-domain compliance/labels/zpl.ts (hundredths of a millimetre): the CE mark, the
 * pictogram's box with the standard and the class, the care symbols' boxes (stand-ins until the licensed artwork, W2b),
 * the batch number or serial as Code 128 bars (a preview's empty bar row as a box), the QR to the public DoC page (W2b,
 * B-W2b-253), the text lines, and a sample's black SAMPLE band across the middle. the documents platform's embedded fonts (B-W2b-GF2), a fixed creation date:
 * the same label gives the same bytes. Stored nowhere.
 */

/** Hundredths of a millimetre → PDF points (1 inch = 72 points = 2540 hundredths). */
const pt = (hundredths: number): number => (hundredths * 72) / 2540

/** The QR of `value` at (x, y), `size` points wide with its 4-module quiet zone, black on white (B-W2b-253; as the tech pack's). */
function qrCode(pdf: PDFKit.PDFDocument, value: string, x: number, y: number, size: number): void {
  const { modules } = createQr(value, { errorCorrectionLevel: 'M' })
  const count = modules.size
  const unit = size / (count + 8)
  pdf.save().rect(x, y, size, size).fillColor('#ffffff').fill()
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      if (modules.get(row, column)) pdf.rect(x + (column + 4) * unit, y + (row + 4) * unit, unit, unit)
    }
  }
  pdf.fillColor('#000000').fill().restore()
}

const sizeOf = (label: RenderedLabel): { readonly width: number; readonly height: number } => {
  const width = label.fit ? hundredthsOf(label.fit.widthMm) : null
  const height = label.fit ? hundredthsOf(label.fit.heightMm) : null
  if (width === null || height === null) throw new RangeError('The label has no readable size.')
  return { width, height }
}

export const renderGarmentLabelPdf = (label: RenderedLabel): Promise<Buffer> => renderGarmentLabelsPdf([{ label, copies: 1 }])

/** Several labels as ONE file, each copy on a page of its label's own size, in their order (./../../production/serials/garment-pdf.ts). */
export async function renderGarmentLabelsPdf(labels: readonly { readonly label: RenderedLabel; readonly copies: number }[]): Promise<Buffer> {
  const first = labels[0]
  if (!first) throw new RangeError('No label to draw.')
  const pdf = new PDFDocument({
    margin: 0,
    autoFirstPage: false,
    compress: true,
    lang: first.label.languages[0] ?? 'it',
    info: { Title: printableText(`${first.label.template.code} r${first.label.template.revision}${first.label.sample ? ' SAMPLE' : ''}`), Creator: PDF_CREATOR, Producer: PDF_CREATOR, CreationDate: new Date(0) },
  })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve, reject) => {
    pdf.on('end', () => resolve())
    pdf.on('error', reject)
  })

  for (const { label, copies } of labels) for (let copy = 0; copy < copies; copy += 1) drawLabel(pdf, label)
  pdf.end()
  await ended
  return Buffer.concat(chunks)
}

/** One label on a page of its own. */
function drawLabel(pdf: PDFKit.PDFDocument, label: RenderedLabel): void {
  const { width, height } = sizeOf(label)
  const size: [number, number] = [pt(width), pt(height)]
  const preset = LAYOUT_PRESETS[label.preset]
  const inner = pt(width - 2 * preset.margin)
  // Each line is laid out in the label's geometry (render.ts wraps at the printer font's width); a line Inter draws wider
  // than its box is condensed to fit (oneLine), never cut.
  const write = (value: string, x: number, y: number, hundredths: number, options: { bold?: boolean; colour?: string; width?: number } = {}): void => {
    pdf.font(options.bold ? FONT.bold : FONT.regular).fontSize(pt(hundredths)).fillColor(options.colour ?? '#000000')
    oneLine(pdf, value, pt(x), pt(y), options.width ?? inner)
  }

  pdf.addPage({ size, margin: 0 })
  const positions = blockPositions(label)
  label.blocks.forEach((block, index) => {
    const { x, y } = positions[index]!
    const graphic = block.graphic
    if (graphic?.kind === 'CE') {
      write('CE', x, y, preset.ce, { bold: true })
      if (graphic.notifiedBodyNumber) write(graphic.notifiedBodyNumber, x + Math.round(preset.ce * CE_NUMBER.after), y + Math.round(preset.ce * 0.4), Math.round(preset.ce * CE_NUMBER.size), { bold: true })
    } else if (graphic?.kind === 'PICTOGRAM') {
      const side = preset.pictogram
      pdf.lineWidth(pt(20)).rect(pt(x), pt(y), pt(side), pt(side)).stroke('#000000')
      write(graphic.standardCode ?? '', x + 60, y + 60, Math.round(side * 0.16), { width: pt(side - 120) })
      if (graphic.ppeClass) write(graphic.ppeClass, x + 80, y + Math.round(side * 0.42), Math.round(side * 0.45), { bold: true, width: pt(side - 160) })
    } else if (graphic?.kind === 'CARE') {
      const side = preset.care
      const spots = careSpots(graphic.symbols.length, width - 2 * preset.margin, preset)
      graphic.symbols.forEach((symbol, at) => {
        const [left, top] = [x + spots[at]!.x, y + spots[at]!.y]
        pdf.lineWidth(pt(20)).rect(pt(left), pt(top), pt(side), pt(side)).stroke('#000000')
        write(symbol.mark, left + 40, top + Math.round(side * 0.3), Math.round(side * 0.4), { width: pt(side - 60) })
      })
    } else if (graphic?.kind === 'BARCODE') {
      const span = width - 2 * preset.margin
      if (graphic.value === null) pdf.lineWidth(pt(20)).rect(pt(x), pt(y), pt(span), pt(barHeight(preset))).stroke('#000000')
      else {
        const { x: left, bar: module } = barsInPdf(graphic.value, width, preset.margin) ?? { x: preset.margin, bar: span / code128Bars(graphic.value).modules }
        for (const bar of code128Bars(graphic.value).bars) pdf.rect(pt(left + bar.x * module), pt(y), pt(bar.width * module), pt(barHeight(preset))).fill('#000000')
      }
    } else if (block.field === 'qr') {
      // B-W2b-253 (PRD-349): the QR to the public DoC page; a preview's box without an address.
      if (block.value === null) pdf.lineWidth(pt(20)).rect(pt(x), pt(y), pt(preset.qr), pt(preset.qr)).stroke('#000000')
      else qrCode(pdf, block.value, pt(x), pt(y), pt(preset.qr))
    }
    let lineY = y + graphicHeight(block, preset, width - 2 * preset.margin)
    for (const line of block.lines) {
      write(line.text, x, lineY, preset.text)
      lineY += preset.line
    }
  })

  if (label.banner.length > 0) {
    const band = label.banner.length * preset.line + 2 * preset.gap + 100
    const top = Math.max(0, Math.round((height - band) / 2))
    pdf.rect(0, pt(top), pt(width), pt(band)).fill('#000000')
    label.banner.forEach((line, at) => write(line, preset.margin, top + preset.gap + 50 + at * preset.line, preset.text, { bold: true, colour: '#FFFFFF' }))
  }
}
