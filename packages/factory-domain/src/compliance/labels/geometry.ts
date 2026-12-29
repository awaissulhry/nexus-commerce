import { code128Bars } from '../../labels/code128'
import { dotsOf } from '../../labels/zpl'
import type { LAYOUT_PRESETS } from './rules'
import type { RenderedBlock } from './render'

/**
 * How much room the drawn things of a garment label take, pure: the same for the printer's language, the PDF, the fit check and the preview. All in
 * hundredths of a millimetre. Nothing goes over the side: the care symbols take a second row where one is too narrow, and what cannot be made
 * smaller (the CE mark with its number, the pictogram, the QR, the bars of the number) does not fit, and the label is not printed.
 */

export type LabelPresetSizes = (typeof LAYOUT_PRESETS)[keyof typeof LAYOUT_PRESETS]
type Drawn = Pick<RenderedBlock, 'field' | 'graphic'>

const CARE_GAP = 80
/** Where each care symbol stands, from the block's top left: as many in a row as the width holds, at least one. */
export function careSpots(count: number, inner: number, preset: Pick<LabelPresetSizes, 'care'>): { readonly x: number; readonly y: number }[] {
  const step = preset.care + CARE_GAP
  const inRow = Math.max(1, Math.floor((inner + CARE_GAP) / step))
  return Array.from({ length: count }, (_, at) => ({ x: (at % inRow) * step, y: Math.floor(at / inRow) * step }))
}
/** The height of the care symbols with all their rows; one row, and its height, where there is none. */
export const careHeight = (count: number, inner: number, preset: Pick<LabelPresetSizes, 'care'>): number => (careSpots(count, inner, preset).at(-1)?.y ?? 0) + preset.care

/** The height of a block's drawn element, 0 without one. The QR (field `qr`, B-W2b-253) has no graphic entry. */
export function graphicHeight(block: Drawn, preset: LabelPresetSizes, inner: number): number {
  if (block.field === 'qr') return preset.qr
  if (!block.graphic) return 0
  const { graphic } = block
  return graphic.kind === 'CE' ? preset.ce : graphic.kind === 'PICTOGRAM' ? preset.pictogram : graphic.kind === 'BARCODE' ? preset.barcode : careHeight(graphic.symbols.length, inner, preset)
}

/** The notified body's number stands this far after the CE mark's left edge, at this part of its height. */
export const CE_NUMBER = Object.freeze({ after: 1.5, size: 0.55 })
/** The width of a letter of the CE mark and its number for its height: the bold letters of the PDF are the widest. */
const BOLD_LETTER = 0.7

/** The narrowest bar that is printed: one dot of a 203 dpi head (0.125 mm). A finer one no hand scanner reads for sure. */
export const NARROWEST_BAR = 12.5
/** The widest bar of a PDF, and the most dots of a printer: wider ones read no better. */
const WIDEST_BAR = 25
const MOST_DOTS = 3
/** The white room at each side of the bars, in bars: without it a scanner does not find where they begin. */
const QUIET = 10

const leastDots = (dpi: number): number => Math.ceil((NARROWEST_BAR * dpi) / 2540 - 0.01)
/** The width of the label that a number's bars take at this bar width, with the margin or the quiet room at each side, whichever is more. */
const across = (modules: number, bar: number, margin: number): number => modules * bar + 2 * Math.max(margin, QUIET * bar)

export interface BarsPlace {
  /** The left edge of the first bar, from the label's edge, and the width of the narrowest bar: in the printer's dots, or in hundredths (PDF). */
  readonly x: number
  readonly bar: number
}
/** Where a number's bars stand on a printer: the widest bars that have room, in whole dots; null: no bars that a scanner reads have room. */
export function barsOnPrinter(value: string, width: number, margin: number, dpi: number): BarsPlace | null {
  const { modules } = code128Bars(value)
  const [dots, edge] = [dotsOf(width, dpi), dotsOf(margin, dpi)]
  for (let bar = MOST_DOTS; bar >= leastDots(dpi); bar -= 1) if (across(modules, bar, edge) <= dots) return { x: Math.max(edge, QUIET * bar), bar }
  return null
}
/** The same in the PDF, in hundredths of a millimetre: any width between the narrowest and the widest bar. */
export function barsInPdf(value: string, width: number, margin: number): BarsPlace | null {
  const { modules } = code128Bars(value)
  const byMargin = (width - 2 * margin) / modules
  const bar = Math.min(WIDEST_BAR, QUIET * byMargin <= margin ? byMargin : width / (modules + 2 * QUIET))
  return bar < NARROWEST_BAR ? null : { x: Math.max(margin, QUIET * bar), bar }
}
/** The width between the margins that a number's bars need at the least: on a printer of this resolution, or anywhere (null). */
export function barsNeed(value: string, margin: number, dpi: number | null): number {
  const bar = dpi === null ? NARROWEST_BAR : (leastDots(dpi) * 2540) / dpi
  return Math.ceil(across(code128Bars(value).modules, bar, margin)) - 2 * margin
}

/** How wide the drawn element of a block is at the least, 0 without one. */
export function graphicWidth(block: Drawn, preset: LabelPresetSizes, inner: number): number {
  if (block.field === 'qr') return preset.qr
  const { graphic } = block
  if (!graphic) return 0
  if (graphic.kind === 'PICTOGRAM') return preset.pictogram
  if (graphic.kind === 'BARCODE') return graphic.value === null ? 0 : barsNeed(graphic.value, preset.margin, null)
  if (graphic.kind === 'CARE') return Math.max(0, ...careSpots(graphic.symbols.length, inner, preset).map((spot) => spot.x + preset.care))
  const mark = Math.round(preset.ce * 2 * BOLD_LETTER)
  return graphic.notifiedBodyNumber ? Math.max(mark, Math.round(preset.ce * CE_NUMBER.after) + Math.ceil(graphic.notifiedBodyNumber.length * preset.ce * CE_NUMBER.size * BOLD_LETTER)) : mark
}
