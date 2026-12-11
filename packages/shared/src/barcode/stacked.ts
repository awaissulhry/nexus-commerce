/**
 * The stacked FNSKU label (plan D1, Owner yes 12-11): the barcode across the label's full inner width, the FNSKU, the
 * listing title and the condition under it; the template's rows (and the size box at their right) in a band above, as
 * many as fit, else left out. Small labels (50 × 25, 62 × 29, 70 × 30) then get bars a thermal head can print.
 *
 * Pure geometry in label millimetres from the label's top-left corner: the PDF, the ZPL and the web preview all draw from
 * this one function, so the three agree on where everything goes. The barcode's x and width come from `barcodeSlot`.
 */
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export interface StackedInput {
  widthMm: number
  heightMm: number
  paddingMm?: number
  /** Rows the template shows (show !== false), in order. */
  rowCount: number
  showSizeBox?: boolean
  showListingTitle?: boolean
  /** The item has a listing title (no title, no title lines). */
  hasTitle?: boolean
  listingTitleLines?: number
  /** 'smart' truncation prints one line. */
  titleTruncationMode?: 'lines' | 'smart'
  showCondition?: boolean
  barcodeHeightPct?: number
  valueFontScale?: number
  fnskuTextScale?: number
  listingTitleScale?: number
  conditionScale?: number
}

export interface StackedBox { y: number; h: number }
export interface StackedLayout {
  /** The band above the barcode, or null when no row fits (rows and size box left out). */
  band: (StackedBox & { rows: number; rowFs: number; rowLine: number; sizeBox: { x: number; w: number } | null }) | null
  bars: StackedBox
  fnsku: StackedBox & { fs: number }
  title: (StackedBox & { fs: number; lines: number }) | null
  condition: (StackedBox & { fs: number }) | null
}

/** Line height of the label's text, as a share of its size. */
export const STACKED_LINE = 1.2
/** Space between the parts, in mm. */
export const STACKED_GAP_MM = 0.6
/** Shortest bars the stacked label draws, in mm. */
export const STACKED_MIN_BARS_MM = 5

export function stackedLayout(t: StackedInput): StackedLayout {
  const W = t.widthMm
  const H = t.heightMm
  const pad = num(t.paddingMm, 2)
  const innerW = Math.max(0, W - 2 * pad)
  const innerH = Math.max(0, H - 2 * pad)
  const fnskuFs = clamp(H * 0.09, 1.8, 3.4) * num(t.fnskuTextScale, 1)
  const lines = t.titleTruncationMode === 'smart' ? 1 : clamp(Math.round(num(t.listingTitleLines, 2)), 1, 4)
  const titleOn = t.showListingTitle !== false && t.hasTitle !== false
  const titleFs = clamp(H * 0.07, 1.5, 2.8) * num(t.listingTitleScale, 1)
  const condOn = t.showCondition !== false
  const condFs = clamp(H * 0.07, 1.5, 2.8) * num(t.conditionScale, 1)
  const fnskuH = fnskuFs * STACKED_LINE
  const titleH = titleOn ? titleFs * STACKED_LINE * lines : 0
  const condH = condOn ? condFs * STACKED_LINE : 0
  const infoH = fnskuH + titleH + condH + STACKED_GAP_MM * ((titleOn ? 1 : 0) + (condOn ? 1 : 0))
  const wantBars = Math.max(STACKED_MIN_BARS_MM, H * (Math.min(num(t.barcodeHeightPct, 32), 55) / 100))

  const rowFs = clamp(H * 0.08, 1.8, 3.6) * num(t.valueFontScale, 1)
  const rowLine = rowFs * STACKED_LINE
  const spare = innerH - infoH - wantBars - STACKED_GAP_MM * 2
  const rows = t.rowCount > 0 ? clamp(Math.floor((spare + 1e-9) / rowLine), 0, t.rowCount) : 0
  const bandH = rows > 0 ? rows * rowLine : 0
  const barsH = Math.max(STACKED_MIN_BARS_MM, Math.min(wantBars, innerH - infoH - (bandH > 0 ? bandH + STACKED_GAP_MM : 0) - STACKED_GAP_MM))
  const stackH = (bandH > 0 ? bandH + STACKED_GAP_MM : 0) + barsH + STACKED_GAP_MM + infoH
  let y = pad + Math.max(0, (innerH - stackH) / 2)

  let band: StackedLayout['band'] = null
  if (bandH > 0) {
    const sizeW = t.showSizeBox !== false ? Math.min(innerW * 0.3, 14) : 0
    band = { y, h: bandH, rows, rowFs, rowLine, sizeBox: sizeW > 0 ? { x: pad + innerW - sizeW, w: sizeW } : null }
    y += bandH + STACKED_GAP_MM
  }
  const bars = { y, h: barsH }
  y += barsH + STACKED_GAP_MM
  const fnsku = { y, h: fnskuH, fs: fnskuFs }
  y += fnskuH
  let title: StackedLayout['title'] = null
  if (titleOn) { y += STACKED_GAP_MM; title = { y, h: titleH, fs: titleFs, lines }; y += titleH }
  let condition: StackedLayout['condition'] = null
  if (condOn) { y += STACKED_GAP_MM; condition = { y, h: condH, fs: condFs } }
  return { band, bars, fnsku, title, condition }
}
