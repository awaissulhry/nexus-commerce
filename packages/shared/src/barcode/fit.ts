/**
 * Barcode size from the printer's dot grid (FNSKU labels plan §3.2): a Code 128 symbol is drawn with every module a
 * WHOLE number of printer dots, never a fraction of the slot the label gives it. A thermal head prints whole dots only, so
 * a module of 1.68 dots prints as 1 or 2 dots and the bar/space ratios drift across the code: the classic scan failure.
 *
 * - `fitBarcode`: the largest whole n ≥ 1 where (modules + 2 × 10 quiet) × n dots fit the slot. The symbol is centred in
 *   the slot, so it can be narrower than the slot, never wider (unless even n = 1 does not fit: `fits` false).
 * - `placeBarcode`: the bars as [x, width] in dots from the label's left edge, every edge on the dot grid. The PDF turns a
 *   dot into 72 / dpi pt; the ZPL draws each bar as a `^GB` box; the preview turns it into device pixels.
 * - `barcodeSlot`: where the barcode may go on the label, the same for the PDF, the ZPL and the preview (two columns: the
 *   right column, or the full width above 100 %; stacked: the full inner width).
 *
 * Our own safe floor (research §5, not Amazon's confirmed rule): a module of at least 0.25 mm, 10 quiet modules a side.
 */
import { CODE128_QUIET_MODULES, code128Bars, type Code128Encoding } from './code128.js'

/** Printer resolutions a template can name (dots per inch). */
export const PRINTER_DPIS = [203, 300] as const
export type PrinterDpi = (typeof PRINTER_DPIS)[number]
export const DEFAULT_DPI: PrinterDpi = 203
/** A template's dpi: 300 when it says so, else 203 (an old template names none). */
export const dpiOf = (value: unknown): PrinterDpi => (value === 300 || value === '300' ? 300 : DEFAULT_DPI)

/** The label's layout: the old designer's two columns, or stacked (barcode across the full width; plan D1). */
export type LabelLayoutKind = 'two-column' | 'stacked'
/** New templates narrower than this start stacked (plan D1); the 4 × 3 in look is unchanged. */
export const STACKED_BELOW_MM = 75
export const layoutFor = (widthMm: number): LabelLayoutKind => (widthMm < STACKED_BELOW_MM ? 'stacked' : 'two-column')
/** A saved template's layout: stacked only when it says so (a template saved before keeps its two columns). */
export const layoutOf = (value: unknown): LabelLayoutKind => (value === 'stacked' ? 'stacked' : 'two-column')

/** Our floor for one module (the narrowest bar). */
export const MIN_MODULE_MM = 0.25
/** Smallest barcode slot the label gives (the PDF's old floor). */
export const MIN_SLOT_MM = 5

const MM_PER_INCH = 25.4
export const mmToDots = (mm: number, dpi: number): number => (mm * dpi) / MM_PER_INCH
export const dotsToMm = (dots: number, dpi: number): number => (dots * MM_PER_INCH) / dpi

export interface BarcodeFit {
  /** Printer dots per module: a whole number ≥ 1. */
  dotsPerModule: number
  /** One module in mm: dotsPerModule × 25.4 / dpi. */
  moduleMm: number
  /** The symbol's width with both quiet zones, in dots and in mm. */
  symbolDots: number
  symbolMm: number
  /** Whole slot in dots (floored). */
  slotDots: number
  /** The symbol with its quiet zones fits the slot. False only when even 1 dot per module is too wide. */
  fits: boolean
  /** Bars too thin to trust: under 2 dots at 203 dpi, or a module under 0.25 mm. */
  warn: boolean
}

export function fitBarcode({ slotMm, modules, dpi }: { slotMm: number; modules: number; dpi: number }): BarcodeFit {
  const slotDots = Math.max(0, Math.floor(mmToDots(slotMm, dpi) + 1e-9))
  const total = modules + 2 * CODE128_QUIET_MODULES
  const best = Math.floor(slotDots / total)
  const n = Math.max(1, best)
  const moduleMm = dotsToMm(n, dpi)
  return {
    dotsPerModule: n,
    moduleMm,
    symbolDots: total * n,
    symbolMm: dotsToMm(total * n, dpi),
    slotDots,
    fits: best >= 1,
    warn: (dpi <= 203 && n < 2) || moduleMm < MIN_MODULE_MM - 1e-9,
  }
}

export interface BarcodePlacement extends BarcodeFit {
  /** The quiet zone's left edge, in whole dots from the label's left edge. */
  startDot: number
  /** The bars as [x, width] in whole dots from the label's left edge (quiet zone included in x). */
  bars: Array<[number, number]>
}

/** The bars on the dot grid, centred in the slot that starts `slotXmm` from the label's left edge. */
export function placeBarcode({ encoding, slotXmm, slotMm, dpi }: {
  encoding: Pick<Code128Encoding, 'widths' | 'modules'>
  slotXmm: number
  slotMm: number
  dpi: number
}): BarcodePlacement {
  const fit = fitBarcode({ slotMm, modules: encoding.modules, dpi })
  const n = fit.dotsPerModule
  const startDot = Math.round(mmToDots(slotXmm, dpi) + (mmToDots(slotMm, dpi) - fit.symbolDots) / 2)
  const bars = code128Bars(encoding).map(([x, w]): [number, number] => [startDot + x * n, w * n])
  return { ...fit, startDot, bars }
}

/** What the slot reads from a template (every key optional, the old designer's defaults). */
export interface BarcodeSlotInput {
  widthMm: number
  paddingMm?: number
  columnSplitPct?: number
  barcodeWidthPct?: number
  layout?: unknown
}

/**
 * Where the barcode may go, from the label's left edge, in mm. Two columns: the right column's inner width × width %,
 * centred in it; above 100 % it grows into the left column, centred on the label (capped at the label's inner width).
 * Stacked: the label's inner width × width % (at most 100 %), centred.
 */
export function barcodeSlot(t: BarcodeSlotInput): { xMm: number; widthMm: number } {
  const W = t.widthMm
  const pad = finite(t.paddingMm, 2)
  const pct = finite(t.barcodeWidthPct, 100) / 100
  const fullInner = Math.max(0, W - 2 * pad)
  if (layoutOf(t.layout) === 'stacked') {
    const w = Math.min(fullInner, Math.max(MIN_SLOT_MM, fullInner * Math.min(1, pct)))
    return { xMm: pad + (fullInner - w) / 2, widthMm: w }
  }
  const rightCol = W * (Math.max(15, Math.min(55, finite(t.columnSplitPct, 38))) / 100)
  const leftCol = W - rightCol
  const innerRight = rightCol - 2 * pad
  const w = Math.min(Math.max(MIN_SLOT_MM, innerRight * pct), fullInner)
  return w > innerRight
    ? { xMm: pad + (fullInner - w) / 2, widthMm: w }
    : { xMm: leftCol + pad + (innerRight - w) / 2, widthMm: w }
}

function finite(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d
}
