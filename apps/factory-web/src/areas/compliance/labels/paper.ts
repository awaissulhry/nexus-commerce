import { LAYOUT_PRESETS } from '@nexus/factory-domain/compliance/labels/rules'
import { barsInPdf, careSpots, CE_NUMBER, graphicHeight, graphicWidth } from '@nexus/factory-domain/compliance/labels/geometry'
import { barHeight, blockPositions } from '@nexus/factory-domain/compliance/labels/zpl'
import { code128Bars } from '@nexus/factory-domain/labels/code128'
import type { Rendered } from './api'

/**
 * The rendered label as it is drawn on screen, pure: the same places, heights and text sizes as the PDF and the printer's language (factory-domain
 * compliance/labels/zpl), in hundredths of a millimetre of the label. So a label that prints whole stands there whole, and one that is too long
 * stands there whole as well, longer than its paper, with the line where the paper ends. The CE mark, the pictogram and the care symbols are
 * STAND-INS (words in a dashed box, never the artwork).
 */

export interface StandIn {
  /** 'qr': the batch's QR, a box here and never a made-up code. */
  readonly kind: 'ce' | 'pictogram' | 'care' | 'qr'
  /** The care symbol's stand-in letters ("W40"), the pictogram's standard and class. */
  readonly text: string
  /** The words a screen reader reads (the care symbol's meaning; the stand-in words for the rest). */
  readonly words: string
}
export interface PaperMark extends StandIn {
  readonly x: number
  readonly y: number
  readonly side: number
}
export interface PaperLine {
  readonly x: number
  /** The top of the line. */
  readonly y: number
  readonly size: number
  readonly text: string
  readonly bold: boolean
}
export interface PaperBar {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
export interface LabelPaper {
  readonly width: number
  /** The width of what is drawn: the label's own, or more when something is wider than its room. */
  readonly wide: number
  /** The right end of the room of the paper, when something is wider; null: all of it has room. */
  readonly side: number | null
  /** The label's own height, and the height of what is drawn: the same, or more when the text is too long. */
  readonly height: number
  readonly drawn: number
  /** The width a line may take; a wider one is pressed together, as in the PDF, never cut. */
  readonly inner: number
  readonly textSize: number
  /** Above the first thing that has no room on the paper any more; null: all of it has room. */
  readonly end: number | null
  readonly marks: readonly PaperMark[]
  readonly lines: readonly PaperLine[]
  readonly codes: readonly { readonly value: string; readonly bars: readonly PaperBar[] }[]
}

export interface PaperWords {
  readonly ce: string
  readonly pictogram: (standard: string, ppeClass: string) => string
  readonly care: (symbolWords: string) => string
  /** The QR's box: with its address, or without one yet (null). */
  readonly qr: (address: string | null) => string
}

export function paperOf(label: Rendered, widthMm: number, heightMm: number, words: PaperWords): LabelPaper {
  const preset = LAYOUT_PRESETS[label.preset]
  const width = Math.round(widthMm * 100)
  const height = Math.round(heightMm * 100)
  const x0 = preset.margin
  const inner = width - 2 * x0
  const marks: PaperMark[] = []
  const lines: PaperLine[] = []
  const codes: { value: string; bars: PaperBar[] }[] = []
  const positions = blockPositions(label)
  let bottom: number = preset.margin
  let right = 0
  label.blocks.forEach((block, index) => {
    const { x, y } = positions[index]!
    const graphic = block.graphic
    if (graphic?.kind === 'CE') {
      marks.push({ kind: 'ce', x, y, side: preset.ce, text: '', words: words.ce })
      if (graphic.notifiedBodyNumber) lines.push({ x: x + Math.round(preset.ce * CE_NUMBER.after), y: y + Math.round(preset.ce * 0.4), size: Math.round(preset.ce * CE_NUMBER.size), text: graphic.notifiedBodyNumber, bold: true })
    } else if (graphic?.kind === 'PICTOGRAM') {
      marks.push({ kind: 'pictogram', x, y, side: preset.pictogram, text: [graphic.standardCode, graphic.ppeClass].filter(Boolean).join(' '), words: words.pictogram(graphic.standardCode ?? '', graphic.ppeClass ?? '') })
    } else if (graphic?.kind === 'CARE') {
      const spots = careSpots(graphic.symbols.length, inner, preset)
      graphic.symbols.forEach((symbol, at) => marks.push({ kind: 'care', x: x + spots[at]!.x, y: y + spots[at]!.y, side: preset.care, text: symbol.mark, words: words.care(symbol.words) }))
    } else if (graphic?.kind === 'BARCODE' && graphic.value) {
      const symbol = code128Bars(graphic.value)
      const place = barsInPdf(graphic.value, width, preset.margin) ?? { x, bar: inner / symbol.modules }
      codes.push({ value: graphic.value, bars: symbol.bars.map((bar) => ({ x: place.x + bar.x * place.bar, y, width: bar.width * place.bar, height: barHeight(preset) })) })
    } else if (block.field === 'qr') {
      marks.push({ kind: 'qr', x, y, side: preset.qr, text: 'QR', words: words.qr(block.value) })
    }
    const top = y + graphicHeight(block, preset, inner)
    block.lines.forEach((line, at) => lines.push({ x, y: top + at * preset.line, size: preset.text, text: line.text, bold: block.field === 'model' || block.field === 'size' }))
    bottom = top + block.lines.length * preset.line
    right = Math.max(right, x + graphicWidth(block, preset, inner))
  })
  const room = height - preset.margin
  // Each thing with the height at which a line above it goes between it and what stands before it.
  const things = [...marks.map((mark) => ({ bottom: mark.y + mark.side, above: mark.y - 30 })), ...lines.map((line) => ({ bottom: line.y + preset.line, above: line.y + 14 })), ...codes.flatMap((code) => code.bars.map((bar) => ({ bottom: bar.y + bar.height, above: bar.y - 30 })))]
  const outside = things.filter((thing) => thing.bottom > room).map((thing) => thing.above)
  return { width, wide: Math.max(width, right + preset.margin), side: right > x0 + inner ? x0 + inner : null, height, drawn: Math.max(height, bottom + preset.margin), inner, textSize: preset.text, end: outside.length > 0 ? Math.min(...outside) : null, marks, lines, codes }
}

/** Pixels a millimetre: the label's small print can be read (11 px and more), where there is room for it. */
export const paperScale = (paper: Pick<LabelPaper, 'textSize'>): number => Math.max(4, 1150 / paper.textSize)
