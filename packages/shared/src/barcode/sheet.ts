/**
 * The ONE A4 sheet formula (FNSKU labels plan §2 A4 sheets): the label PDF lays labels out with it and the web counts
 * "N labels per sheet" and caps the columns with it, so the two never disagree again (the old designer had two models).
 *
 * Auto columns: as many labels of the template's width as fit across 210 mm. A column count set by a person stretches
 * (or narrows) every label to fill the width, capped at `maxSafeCols`: the most columns whose barcode still gets bars
 * of at least 0.25 mm (our floor) on the template's printer dpi.
 */
import { barcodeSlot, fitBarcode, layoutOf } from './fit.js'

export const A4_MM = { width: 210, height: 297 } as const
/** The reference symbol for the safe-column cap: an Amazon FNSKU (X00 + 7, set B) is 145 modules. */
export const FNSKU_MODULES = 145

export interface SheetInput {
  sheetCols?: number
  sheetMarginMm?: number
  sheetGapMm?: number
}

export interface SheetLayout {
  cols: number
  rows: number
  total: number
  marginMm: number
  gapMm: number
  /** mm: the label width on the sheet (the template's, or stretched to fill the columns asked for). */
  effectiveLabelW: number
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export function autoSheetCols(widthMm: number, t: SheetInput): number {
  const margin = num(t.sheetMarginMm, 5)
  const gap = num(t.sheetGapMm, 2)
  return Math.max(1, Math.floor((A4_MM.width - 2 * margin + gap) / (widthMm + gap)))
}

/** The label width when `cols` labels fill the sheet's width. */
export function stretchedWidth(cols: number, t: SheetInput): number {
  const margin = num(t.sheetMarginMm, 5)
  const gap = num(t.sheetGapMm, 2)
  return (A4_MM.width - 2 * margin - (cols - 1) * gap) / cols
}

/**
 * The most columns whose labels still give the barcode bars of at least 0.25 mm at the template's dpi (at least 1).
 * The template's own look (layout, split, padding, width %) decides the slot.
 */
export function maxSafeCols(t: SheetInput & { columnSplitPct?: number; paddingMm?: number; barcodeWidthPct?: number; layout?: unknown; dpi?: number }, modules = FNSKU_MODULES): number {
  let safe = 1
  for (let c = 1; c <= 20; c++) {
    const w = stretchedWidth(c, t)
    if (w <= 0) break
    const slot = barcodeSlot({ ...t, widthMm: w, layout: layoutOf(t.layout) })
    const fit = fitBarcode({ slotMm: slot.widthMm, modules, dpi: t.dpi === 300 ? 300 : 203 })
    if (!fit.fits || fit.moduleMm < 0.25 - 1e-9) break
    safe = c
  }
  return safe
}

export function sheetLayout(widthMm: number, heightMm: number, t: SheetInput): SheetLayout {
  const marginMm = num(t.sheetMarginMm, 5)
  const gapMm = num(t.sheetGapMm, 2)
  let asked = typeof t.sheetCols === 'number' && t.sheetCols > 0 ? Math.floor(t.sheetCols) : 0
  // A column count that leaves a label no width (a big gap) comes down to the most that keep 5 mm each.
  while (asked > 1 && stretchedWidth(asked, t) < 5) asked--
  const cols = asked || autoSheetCols(widthMm, t)
  const effectiveLabelW = asked ? stretchedWidth(cols, t) : widthMm
  const rows = Math.max(1, Math.floor((A4_MM.height - 2 * marginMm + gapMm) / (heightMm + gapMm)))
  return { cols, rows, total: cols * rows, marginMm, gapMm, effectiveLabelW }
}
