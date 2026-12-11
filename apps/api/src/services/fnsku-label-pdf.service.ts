import { WorkspaceCache } from '../lib/workspace-cache.js'
/**
 * FNSKU Label PDF — pdfkit renderer.
 *
 * All layout constants are IDENTICAL to LabelPreview.tsx so the PDF matches
 * the screen preview pixel-for-pixel. Vertical centering of rows and the
 * barcode stack mirrors CSS flexbox justifyContent:'center'.
 *
 * Two modes:
 *   'label' — one label per page, page = label dimensions (thermal printers)
 *   'a4'    — labels tiled on A4 with configurable margin/gap/columns
 *
 * Barcodes (FNSKU labels plan §3): the ONE encoder (`@nexus/shared/barcode`, the same as the preview and the ZPL); every
 * bar edge on the printer's dot grid (x and width whole multiples of n × 72 / dpi pt, n whole dots per module, dpi from
 * the template: 203 or 300); the 10-module quiet zones always clear. Layout 'stacked' (plan D1) draws the barcode across
 * the full width (`stackedLayout`); 'two-column' is the old designer's look, unchanged.
 */

import PDFDocument from 'pdfkit'
import { Code128Error, barcodeSlot, dpiOf, encodeCode128, layoutOf, placeBarcode, stackedLayout } from '@nexus/shared/barcode'
import { PassThrough } from 'node:stream'

// ── Types (mirrors frontend types.ts) ────────────────────────────────────────

interface TemplateRow {
  id: string
  badgeText: string
  valueSource: string
  customValue: string
  show: boolean
  fontScale?: number
  textTransform?: string
  boldValue?: boolean
}

interface TemplateConfig {
  labelSize: { widthMm: number; heightMm: number }
  columnSplitPct?: number
  paddingMm?: number
  showColumnDivider?: boolean
  logoUrl?: string
  showLogo?: boolean
  showSizeBox?: boolean
  sizeBoxLabel?: string
  barcodeHeightPct?: number
  barcodeWidthPct?: number
  showListingTitle?: boolean
  listingTitleLines?: number
  showCondition?: boolean
  condition?: string
  fontFamily?: string
  badgeFontScale?: number
  valueFontScale?: number
  labelRadiusMm?: number
  sizeValueScale?: number
  sizeHeaderScale?: number
  fnskuTextScale?: number
  listingTitleScale?: number
  conditionScale?: number
  logoHeightPct?: number
  titleTruncationMode?: 'lines' | 'smart'
  titleFirstWords?: number
  titleLastWords?: number
  sheetCols?: number
  sheetMarginMm?: number
  sheetGapMm?: number
  showCropMarks?: boolean
  /** Printer resolution the bars are drawn for (plan D2). Default 203. */
  dpi?: 203 | 300
  /** 'stacked' (plan D1) or the old 'two-column' (default). */
  layout?: 'two-column' | 'stacked'
  rows: TemplateRow[]
}

interface LabelItem {
  sku: string
  fnsku?: string | null
  asin?: string | null
  productName?: string | null
  listingTitle?: string | null
  variationAttributes?: Record<string, string>
  imageUrl?: string | null
}

// ── Layout constants — MUST match LabelPreview.tsx exactly ───────────────────
// These are ratios of label height H (or width W where noted).

const L = {
  LOGO_H:         0.22,   // logo area height / H
  LOGO_GAP:       0.025,  // gap after logo / H  (= padPx in preview marginBottom)
  BADGE_FS:       0.07,   // badge font size / H
  BADGE_PAD_V:    0.02,   // badge vertical padding / H
  BADGE_PAD_H:    0.03,   // badge horizontal padding / H
  BADGE_MIN_W:    0.45,   // badge min width / H
  VAL_FS_1:       0.13,   // first-row value font / H
  VAL_FS_N:       0.10,   // other-row value font / H
  ROW_GAP:        0.025,  // gap between rows / H
  COL_GAP_W:      0.015,  // badge-to-value gap / W (label WIDTH)
  SIZE_BOX_PAD:   0.01,   // size-box inner v-padding / H
  SIZE_HDR_FS:    0.06,   // size header font / H
  SIZE_HDR_PAD:   0.005,  // size header inner v-padding / H
  SIZE_VAL_FS:    0.19,   // size value font / H
  SIZE_VAL_MT:    0.01,   // size value margin-top / H
  SIZE_MB:        0.025,  // size box margin-bottom (= padPx) / H
  BARCODE_FS:     0.063,  // FNSKU text max font / H
  BARCODE_MT:     0.004,  // FNSKU text margin-top / H (≈ 2px at 288px)
  TITLE_FS:       0.052,  // listing title font / H
  TITLE_MT:       0.010,  // listing title margin-top / H (≈ 3px at 288px)
  TITLE_LH:       1.25,   // listing title line height
  COND_FS:        0.052,  // condition font / H
  COND_MT:        0.007,  // condition margin-top / H (≈ 2px at 288px)
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const MM_TO_PT = 72 / 25.4
function mm(n: number) { return n * MM_TO_PT }

/**
 * Why these items cannot print as barcodes with this template, else null: an FNSKU Code 128 cannot carry (never a `?`
 * printed in its place), or a barcode that does not fit its slot even at 1 dot per module. The route answers 422 with it.
 */
export function barcodeProblem(items: ReadonlyArray<{ fnsku?: string | null }>, template: TemplateConfig, mode: 'label' | 'a4' = 'label'): string | null {
  const dpi = dpiOf(template.dpi)
  const slot = barcodeSlot({ ...template, widthMm: labelWidthMm(template, mode), layout: template.layout })
  for (const v of new Set(items.map((i) => i.fnsku ?? '').filter(Boolean))) {
    const enc = encodeCode128(v)
    if (!enc) return new Code128Error(v).message
    const p = placeBarcode({ encoding: enc, slotXmm: slot.xMm, slotMm: slot.widthMm, dpi })
    if (!p.fits) {
      return `The barcode of ${v} needs ${p.symbolDots} dots with its quiet zones; the label gives it ${p.slotDots} at ${dpi} dpi. Use Stacked or a bigger label.`
    }
  }
  return null
}

/** The label width the bars are drawn in: an A4 sheet with a column count set stretches the label (computeSheetLayout). */
function labelWidthMm(template: TemplateConfig, mode: 'label' | 'a4'): number {
  const { widthMm, heightMm } = template.labelSize
  return mode === 'a4' ? computeSheetLayout(widthMm, heightMm, template).effectiveLabelW : widthMm
}

/**
 * Draws the barcode's bars on the dot grid. `xPt` / `yPt` is the label's top-left on the page; the label's left edge is
 * snapped to a whole dot first, so every bar edge is a whole dot from the page's edge too.
 */
function drawBars(doc: InstanceType<typeof PDFDocument>, fnsku: string, xPt: number, wPt: number, yBarPt: number, hBarPt: number, template: TemplateConfig) {
  const enc = encodeCode128(fnsku)
  if (!enc) return
  const dpi = dpiOf(template.dpi)
  const dotPt = 72 / dpi
  const slot = barcodeSlot({ ...template, widthMm: wPt / MM_TO_PT, layout: template.layout })
  const p = placeBarcode({ encoding: enc, slotXmm: slot.xMm, slotMm: slot.widthMm, dpi })
  const originDot = Math.round(xPt / dotPt)
  // The quiet zones are paper: clear them first (white), then the bars in black.
  doc.rect((originDot + p.startDot) * dotPt, yBarPt, p.symbolDots * dotPt, hBarPt).fill('#ffffff')
  for (const [x, w] of p.bars) doc.rect((originDot + x) * dotPt, yBarPt, w * dotPt, hBarPt).fill('#000000')
}

function applyTextTransform(s: string, tx?: string): string {
  if (!s) return s
  if (tx === 'uppercase')  return s.toUpperCase()
  if (tx === 'capitalize') return s.charAt(0).toUpperCase() + s.slice(1)
  return s
}

function smartTruncateTitle(title: string, firstN: number, lastN: number): string {
  const words = title.trim().split(/\s+/)
  if (words.length <= firstN + lastN) return title
  return words.slice(0, firstN).join(' ') + ' ...' + words.slice(-lastN).join(' ')
}

// Attribute aliases — English primary, Italian fallback.
// Mirror of LabelPreview.tsx ATTR_ALIASES.
const ATTR_ALIASES: Record<'color' | 'size' | 'gender', string[]> = {
  color:  ['Color',  'color',  'Colore',  'colore'],
  size:   ['Size',   'size',   'Taglia',  'taglia'],
  gender: ['Gender', 'gender', 'Genere',  'genere'],
}

function pickAttr(attrs: Record<string, string>, kind: 'color' | 'size' | 'gender'): string {
  for (const k of ATTR_ALIASES[kind]) {
    if (attrs[k]) return attrs[k]
  }
  return ''
}

function getRowValue(row: TemplateRow, item: LabelItem): string {
  const attrs = item.variationAttributes ?? {}
  switch (row.valueSource) {
    case 'productName': return item.productName ?? ''
    case 'color':  return pickAttr(attrs, 'color')
    case 'size':   return pickAttr(attrs, 'size')
    case 'gender': return pickAttr(attrs, 'gender')
    case 'sku':    return item.sku
    case 'asin':   return item.asin ?? ''
    case 'custom': return row.customValue
    default: return ''
  }
}

function resolveFont(family?: string, bold = false): string {
  const f = (family ?? 'Arial').toLowerCase()
  if (f.includes('mono') || f.includes('courier')) return bold ? 'Courier-Bold'  : 'Courier'
  if (f.includes('georgia') || f.includes('times')) return bold ? 'Times-Bold'   : 'Times-Roman'
  return bold ? 'Helvetica-Bold' : 'Helvetica'
}

/** Auto-shrink font size so text fits within maxWidth (using actual font metrics). */
function fitTextSize(
  doc: InstanceType<typeof PDFDocument>,
  text: string,
  font: string,
  startSize: number,
  maxWidth: number,
  minSize = mm(2),
): number {
  let fs = Math.max(minSize, startSize)
  doc.font(font).fontSize(fs)
  while (fs > minSize && doc.widthOfString(text) > maxWidth) {
    fs = Math.max(minSize, fs - 0.4)
    doc.font(font).fontSize(fs)
  }
  return fs
}

// Cache successful fetches for 5 min; never cache failures so retries work
const imageCache = new WorkspaceCache<string, { buf: Buffer; expiresAt: number }>()
async function fetchImageBuffer(url: string): Promise<Buffer | null> {
  const cached = imageCache.get(url)
  if (cached && cached.expiresAt > Date.now()) return cached.buf
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    imageCache.set(url, { buf, expiresAt: Date.now() + 5 * 60 * 1000 })
    return buf
  } catch {
    return null  // don't cache failures — next render will retry
  }
}

// ── Label renderer ────────────────────────────────────────────────────────────

async function drawLabel(
  doc: InstanceType<typeof PDFDocument>,
  xPt: number,
  yPt: number,
  wPt: number,
  hPt: number,
  item: LabelItem,
  template: TemplateConfig,
) {
  if (layoutOf(template.layout) === 'stacked') return drawStackedLabel(doc, xPt, yPt, wPt, hPt, item, template)
  // Derived dimensions
  const rightPct   = Math.max(15, Math.min(55, template.columnSplitPct ?? 38)) / 100
  const rightW     = wPt * rightPct
  const leftW      = wPt - rightW
  const padPt      = mm(template.paddingMm ?? 2)
  const badgeScale = template.badgeFontScale ?? 1
  const valueScale = template.valueFontScale ?? 1
  const fontBase   = resolveFont(template.fontFamily)
  const fontBold   = resolveFont(template.fontFamily, true)
  const activeRows = (template.rows ?? []).filter(r => r.show)
  const attrs      = item.variationAttributes ?? {}
  const sizeVal    = pickAttr(attrs, 'size')

  // Rounded corner radius (matches preview borderRadius)
  const labelR = mm(template.labelRadiusMm ?? 5)

  // ── Clip everything to label boundary (rounded) ───────────────────────────
  doc.save()
  doc.roundedRect(xPt, yPt, wPt, hPt, labelR).clip()

  // Label border (matches preview borderRadius + '1px solid #999')
  doc.lineWidth(0.5).roundedRect(xPt, yPt, wPt, hPt, labelR).stroke('#999999')

  // ═══════════════════════════════════════════════════════════════════
  // LEFT COLUMN
  // ═══════════════════════════════════════════════════════════════════
  const lx = xPt + padPt
  const leftInnerW = leftW - padPt * 2

  // Fine-grained scale factors (new optional controls, all default 1.0)
  const sizeValueScale    = template.sizeValueScale    ?? 1
  const sizeHeaderScale   = template.sizeHeaderScale   ?? 1
  const fnskuTextScale    = template.fnskuTextScale    ?? 1
  const listingTitleScale = template.listingTitleScale ?? 1
  const conditionScale    = template.conditionScale    ?? 1

  // ── Logo ─────────────────────────────────────────────────────────
  // Matches preview: showLogo shows logo area (with or without URL)
  let logoAreaH = 0
  if (template.showLogo) {
    logoAreaH = hPt * ((template.logoHeightPct ?? 22) / 100)

    if (template.logoUrl) {
      const buf = await fetchImageBuffer(template.logoUrl)
      if (buf) {
        try { doc.image(buf, lx, yPt + padPt, { fit: [leftInnerW, logoAreaH] }) }
        catch { /* unsupported format */ }
      }
    } else {
      // Placeholder — intrinsic-sized "LOGO" badge that matches preview pixel-by-pixel.
      // Preview uses fontSize=hPx*0.1, padding hPx*0.01 (V) × hPx*0.025 (H), borderRadius 4.
      const logoFs    = hPt * 0.1
      const logoPadV  = hPt * 0.01
      const logoPadH  = hPt * 0.025
      doc.font(fontBold).fontSize(logoFs)
      const textW     = doc.widthOfString('LOGO')
      const placeH    = logoFs + 2 * logoPadV
      const placeW    = Math.min(textW + 2 * logoPadH, leftInnerW)
      const placeX    = lx
      const placeY    = yPt + padPt + (logoAreaH - placeH) / 2
      doc.roundedRect(placeX, placeY, placeW, placeH, 4).fill('#000000')
      doc.font(fontBold).fontSize(logoFs).fillColor('#ffffff')
         .text('LOGO', placeX, placeY + logoPadV, { width: placeW, align: 'center', lineBreak: false })
    }
  }

  // ── Field rows — pre-compute badge cap + value fit + uniform overflow shrink ───
  // Mirrors LabelPreview.tsx so the on-screen preview matches the PDF.
  const logoGapPt   = logoAreaH > 0 ? padPt : 0
  const rowsTopY    = yPt + padPt + logoAreaH + logoGapPt
  const rowsAvailH  = yPt + hPt - padPt - rowsTopY

  const badgePadV = hPt * L.BADGE_PAD_V
  const badgePadH = hPt * L.BADGE_PAD_H
  const badgeMinW = hPt * L.BADGE_MIN_W * badgeScale
  const badgeMaxW = leftInnerW * 0.45   // badge can never eat more than 45% of left col
  const badgeFsBase = hPt * L.BADGE_FS * badgeScale
  const colGap    = wPt * L.COL_GAP_W
  const rowGap    = hPt * L.ROW_GAP

  type ComputedRow = {
    badgeLabel: string; value: string; vFont: string
    badgeFs: number; badgeW: number; badgeH: number
    valueFs: number; valueX: number
    rowH: number
  }

  const computed: ComputedRow[] = activeRows.map((row, i) => {
    const badgeLabel = (row.badgeText || '—').toUpperCase()
    // Shrink badge font to fit inside badgeMaxW - 2*padH; then compute width.
    const badgeFs    = fitTextSize(doc, badgeLabel, fontBold, badgeFsBase, badgeMaxW - 2 * badgePadH)
    doc.font(fontBold).fontSize(badgeFs)
    const measuredW  = doc.widthOfString(badgeLabel) + 2 * badgePadH
    const badgeW     = Math.min(badgeMaxW, Math.max(badgeMinW, measuredW))
    const badgeH     = badgeFs + 2 * badgePadV

    const tx         = row.textTransform ?? 'uppercase'
    const rawValue   = getRowValue(row, item)
    const value      = applyTextTransform(rawValue, tx) || '—'
    const vFont      = row.boldValue !== false ? fontBold : fontBase
    const desiredVFs = hPt * (i === 0 ? L.VAL_FS_1 : L.VAL_FS_N) * valueScale * (row.fontScale ?? 1)
    const valueX     = lx + badgeW + colGap
    const valueW     = Math.max(mm(4), leftInnerW - badgeW - colGap)
    const valueFs    = fitTextSize(doc, value, vFont, desiredVFs, valueW)

    const rowH = Math.max(badgeH, valueFs * 1.1)
    return { badgeLabel, value, vFont, badgeFs, badgeW, badgeH, valueFs, valueX, rowH }
  })

  const N           = computed.length
  const naturalGroupH = computed.reduce((s, r) => s + r.rowH, 0) + (N > 1 ? (N - 1) * rowGap : 0)
  // Uniform shrink if natural stack overflows vertical space — guarantees no
  // content clipped by the rounded label boundary.
  const shrink      = naturalGroupH > rowsAvailH && rowsAvailH > 0 ? rowsAvailH / naturalGroupH : 1
  const finalRowGap = rowGap * shrink
  const finalGroupH = naturalGroupH * shrink
  const groupStartY = rowsTopY + Math.max(0, (rowsAvailH - finalGroupH) / 2)

  let curRowY = groupStartY
  computed.forEach((c, i) => {
    const rowH    = c.rowH * shrink
    const rowMidY = curRowY + rowH / 2

    const badgeFs = c.badgeFs * shrink
    const badgeH  = c.badgeH  * shrink
    const badgeW  = c.badgeW  * shrink
    const badgeY  = rowMidY - badgeH / 2

    doc.roundedRect(lx, badgeY, badgeW, badgeH, mm(0.8)).fill('#111111')
    doc.font(fontBold).fontSize(badgeFs).fillColor('#ffffff')
       .text(c.badgeLabel, lx, badgeY + (badgeH - badgeFs) / 2, { width: badgeW, align: 'center', lineBreak: false })

    const valueFs = c.valueFs * shrink
    const valueX  = lx + badgeW + colGap * shrink
    const valueY  = rowMidY - valueFs / 2
    // fitTextSize has already shrunk valueFs so the text fits the column
    // width. We pass NO `width` option here because pdfkit's `lineBreak: false`
    // still wraps when a width constraint is set — that bug caused "ITEM TWO"
    // and any 2-word value to wrap at the space and bleed into the next row.
    doc.font(c.vFont).fontSize(valueFs).fillColor('#000000')
       .text(c.value, valueX, valueY, { lineBreak: false })

    curRowY += rowH + (i < N - 1 ? finalRowGap : 0)
  })

  // Divider line
  if (template.showColumnDivider !== false) {
    doc.lineWidth(0.5)
       .moveTo(xPt + leftW, yPt + padPt)
       .lineTo(xPt + leftW, yPt + hPt - padPt)
       .stroke('#dddddd')
  }

  // ═══════════════════════════════════════════════════════════════════
  // RIGHT COLUMN
  // Pre-calculate all heights before drawing, then centre barcode stack
  // ═══════════════════════════════════════════════════════════════════
  const rx          = xPt + leftW + padPt
  const innerRightW = rightW - padPt * 2

  // ── Size box ─────────────────────────────────────────────────────
  // Dimensions mirror CSS: border + inner padding + header + marginTop + value.
  // If aggressive scaling would make the box exceed 60% of right-col height,
  // shrink all variable parts uniformly so the barcode always has room.
  let sizeBoxTotalH = 0
  let sizeHdrH      = 0
  let sizeValFsBase = 0
  let sizeBoxPadV   = 0      // top + bottom internal padding (each)
  let sizeValMt     = 0
  let sizeHdrPadV   = 0      // header strip top+bottom (each)

  if (template.showSizeBox) {
    sizeBoxPadV   = hPt * L.SIZE_BOX_PAD
    sizeHdrPadV   = hPt * L.SIZE_HDR_PAD
    sizeValMt     = hPt * L.SIZE_VAL_MT
    sizeHdrH      = hPt * L.SIZE_HDR_FS * sizeHeaderScale + 2 * sizeHdrPadV
    sizeValFsBase = hPt * L.SIZE_VAL_FS * sizeValueScale
    sizeBoxTotalH = 2 * sizeBoxPadV + sizeHdrH + sizeValMt + sizeValFsBase

    const sizeBoxCap = (hPt - 2 * padPt) * 0.6
    if (sizeBoxTotalH > sizeBoxCap) {
      const f = sizeBoxCap / sizeBoxTotalH
      sizeBoxPadV   *= f
      sizeHdrPadV   *= f
      sizeValMt     *= f
      sizeHdrH      *= f
      sizeValFsBase *= f
      sizeBoxTotalH = 2 * sizeBoxPadV + sizeHdrH + sizeValMt + sizeValFsBase
    }
  }
  const sizeBoxMB = template.showSizeBox ? hPt * L.SIZE_MB : 0

  // ── Barcode + info stack dimensions ──────────────────────────────
  // Barcode width: allow > 100% to extend into left col; cap at full label inner width
  const effBarcodeW = mm(barcodeSlot({ ...template, widthMm: wPt / MM_TO_PT, layout: 'two-column' }).widthMm)

  const isMono = /mono|courier/i.test(template.fontFamily ?? '')
  const charWR = isMono ? 0.62 : 0.58

  // Smart title truncation (matches LabelPreview.tsx logic)
  const truncMode   = template.titleTruncationMode ?? 'lines'
  const rawTitle    = item.listingTitle ?? null
  const displayTitle = rawTitle && truncMode === 'smart'
    ? smartTruncateTitle(rawTitle, template.titleFirstWords ?? 5, template.titleLastWords ?? 4)
    : rawTitle

  // Remaining right-col height after size box
  const rightUsedBySize = sizeBoxTotalH + sizeBoxMB
  const rightRemaining  = hPt - 2 * padPt - rightUsedBySize

  // Font sizes for info stack (same ratios as preview, with scale factors applied)
  const fnskuFsRaw   = item.fnsku
    ? Math.min(hPt * L.BARCODE_FS, effBarcodeW / (item.fnsku.length * charWR + 2)) * fnskuTextScale
    : 0
  const maxTitleLines = template.listingTitleLines ?? 2
  const titleFsRaw   = (template.showListingTitle && displayTitle) ? hPt * L.TITLE_FS * listingTitleScale : 0
  const condFsRaw    = template.showCondition ? hPt * L.COND_FS * conditionScale : 0

  // Info stack height (everything below the barcode bars)
  const fnskuH = fnskuFsRaw > 0 ? fnskuFsRaw + hPt * L.BARCODE_MT : 0
  const titleH = titleFsRaw > 0 ? titleFsRaw * L.TITLE_LH * maxTitleLines + hPt * L.TITLE_MT : 0
  const condH  = condFsRaw  > 0 ? condFsRaw + hPt * L.COND_MT : 0
  const infoH  = fnskuH + titleH + condH

  // Cap barcode height so the info stack always has room — prevents FNSKU text being clipped
  const barcodeHPct = Math.min(template.barcodeHeightPct ?? 32, 55)
  const barcodeHPt  = Math.max(mm(5), Math.min(
    hPt * barcodeHPct / 100,
    rightRemaining - infoH - mm(1),
  ))

  const stackH      = barcodeHPt + mm(1) + infoH
  const stackOffsetY = Math.max(0, (rightRemaining - stackH) / 2)

  // ── Draw right column ─────────────────────────────────────────────
  let ry = yPt + padPt

  // Size box
  if (template.showSizeBox && sizeBoxTotalH > 0) {
    const boxW     = innerRightW
    const sizeLabel = (template.sizeBoxLabel || 'SIZE').toUpperCase()
    const border   = 1.5  // pt, matches CSS 2px

    // Size box outer border — rounded corners match preview borderRadius:4
    doc.lineWidth(border).roundedRect(rx, ry, boxW, sizeBoxTotalH, mm(1)).stroke('#111111')

    // Header strip — slightly inset from border, with rounded corners matching preview borderRadius:2
    const hdrY     = ry + sizeBoxPadV
    const hdrFsBase = sizeHdrH - 2 * sizeHdrPadV    // post-shrink header font size
    const hdrFs    = fitTextSize(doc, sizeLabel, fontBold, hdrFsBase, boxW - mm(2))
    const bi       = border / 2
    doc.roundedRect(rx + bi, hdrY, boxW - 2 * bi, sizeHdrH, mm(0.5)).fill('#111111')
    doc.font(fontBold).fontSize(hdrFs).fillColor('#ffffff')
       .text(sizeLabel, rx, hdrY + sizeHdrPadV, { width: boxW, align: 'center', lineBreak: false })

    // Size value
    const valY  = hdrY + sizeHdrH + sizeValMt
    const valFs = fitTextSize(doc, sizeVal || '—', fontBold, sizeValFsBase, boxW - mm(2))
    doc.font(fontBold).fontSize(valFs).fillColor('#000000')
       .text(sizeVal || '—', rx, valY, { width: boxW, align: 'center', lineBreak: false })

    ry += sizeBoxTotalH + sizeBoxMB
  }

  // Barcode stack — centred in remaining space
  ry += stackOffsetY

  if (item.fnsku) {
    // Bars on the printer's dot grid, centred in the slot (never wider than it), quiet zones clear.
    drawBars(doc, item.fnsku, xPt, wPt, ry, barcodeHPt, template)
    ry += barcodeHPt + mm(1)

    // FNSKU text (centred under barcode)
    if (fnskuFsRaw > 0) {
      const fnskuFs = fitTextSize(doc, item.fnsku, fontBase, fnskuFsRaw, effBarcodeW)
      doc.font(fontBase).fontSize(fnskuFs).fillColor('#111111')
         .text(item.fnsku, rx, ry, { width: innerRightW, align: 'center', lineBreak: false })
      ry += fnskuH
    }

    // Listing title — shrink font until wrapped text fits within the line
    // budget. Never clips mid-word: prefers a smaller readable size over loss.
    if (titleFsRaw > 0 && displayTitle) {
      ry += hPt * L.TITLE_MT
      if (truncMode === 'smart') {
        // Smart mode: single line, fit-shrink to inner width.
        const tFs = fitTextSize(doc, displayTitle, fontBase, titleFsRaw, innerRightW - mm(1))
        doc.font(fontBase).fontSize(tFs).fillColor('#333333')
           .text(displayTitle, rx, ry, { width: innerRightW, align: 'center', lineBreak: false })
        ry += tFs * L.TITLE_LH
      } else {
        // Lines mode: shrink font until heightOfString fits within budget.
        // If shrink hits the floor and text still overflows, fall back to a
        // hard height clip so the overflow can't bleed into the condition row.
        let tFs = titleFsRaw
        const minTFs = mm(2)
        while (tFs > minTFs) {
          doc.font(fontBase).fontSize(tFs)
          const measured = doc.heightOfString(displayTitle, { width: innerRightW })
          if (measured <= tFs * L.TITLE_LH * maxTitleLines) break
          tFs = Math.max(minTFs, tFs - 0.4)
        }
        const clipH = tFs * L.TITLE_LH * maxTitleLines + tFs * 0.25
        doc.font(fontBase).fontSize(tFs).fillColor('#333333')
           .text(displayTitle, rx, ry, {
             width: innerRightW, align: 'center',
             lineBreak: true,
             height: clipH,
           })
        // Advance by the shrunk budget so subsequent elements pack tightly.
        ry += tFs * L.TITLE_LH * maxTitleLines
      }
    }

    // Condition
    if (condFsRaw > 0) {
      ry += hPt * L.COND_MT
      const condText = template.condition || 'New'
      const condFs   = fitTextSize(doc, condText, fontBase, condFsRaw, innerRightW - mm(1))
      doc.font(fontBase).fontSize(condFs).fillColor('#333333')
         .text(condText, rx, ry, { width: innerRightW, align: 'center', lineBreak: false })
    }

  } else {
    // No FNSKU placeholder — rounded corners match preview borderRadius:4
    const placeH = barcodeHPt
    doc.lineWidth(0.5).roundedRect(rx, ry, innerRightW, placeH, mm(1))
       .dash(3, { space: 3 }).stroke('#cccccc').undash()
    const noFs = fitTextSize(doc, 'No FNSKU', fontBase, mm(4), innerRightW - mm(2))
    doc.font(fontBase).fontSize(noFs).fillColor('#bbbbbb')
       .text('No FNSKU', rx, ry + placeH / 2 - noFs / 2, { width: innerRightW, align: 'center', lineBreak: false })
  }

  // Remove clip
  doc.restore()
}

/**
 * The stacked label (plan D1): rows (and the size box) in a band at the top when they fit, the barcode across the full
 * inner width, then the FNSKU, the listing title and the condition, all centred. Geometry from `stackedLayout`, the same
 * function the preview and the ZPL use.
 */
function drawStackedLabel(
  doc: InstanceType<typeof PDFDocument>,
  xPt: number,
  yPt: number,
  wPt: number,
  hPt: number,
  item: LabelItem,
  template: TemplateConfig,
) {
  const W = wPt / MM_TO_PT
  const H = hPt / MM_TO_PT
  const pad = template.paddingMm ?? 2
  const fontBase = resolveFont(template.fontFamily)
  const fontBold = resolveFont(template.fontFamily, true)
  const activeRows = (template.rows ?? []).filter((r) => r.show)
  const truncMode = template.titleTruncationMode ?? 'lines'
  const rawTitle = item.listingTitle ?? null
  const title = rawTitle && truncMode === 'smart'
    ? smartTruncateTitle(rawTitle, template.titleFirstWords ?? 5, template.titleLastWords ?? 4)
    : rawTitle
  const L = stackedLayout({ ...template, widthMm: W, heightMm: H, rowCount: activeRows.length, hasTitle: !!title })
  const innerW = mm(W - 2 * pad)
  const lx = xPt + mm(pad)

  doc.save()
  doc.roundedRect(xPt, yPt, wPt, hPt, mm(template.labelRadiusMm ?? 5)).clip()
  doc.lineWidth(0.5).roundedRect(xPt, yPt, wPt, hPt, mm(template.labelRadiusMm ?? 5)).stroke('#999999')

  if (L.band) {
    const band = L.band
    const sizeW = band.sizeBox ? mm(band.sizeBox.w) : 0
    const rowsW = innerW - (sizeW > 0 ? sizeW + mm(1) : 0)
    activeRows.slice(0, band.rows).forEach((row, i) => {
      const ry = yPt + mm(band.y + i * band.rowLine)
      const fs = mm(band.rowFs) * (row.fontScale ?? 1)
      const badge = (row.badgeText || '—').toUpperCase()
      const badgeFs = fs * 0.75 * (template.badgeFontScale ?? 1)
      doc.font(fontBold).fontSize(badgeFs)
      const badgeW = Math.min(rowsW * 0.4, doc.widthOfString(badge) + mm(1.2))
      const badgeH = mm(band.rowLine) * 0.85
      doc.roundedRect(lx, ry, badgeW, badgeH, mm(0.5)).fill('#111111')
      doc.font(fontBold).fontSize(badgeFs).fillColor('#ffffff')
        .text(badge, lx, ry + (badgeH - badgeFs) / 2, { width: badgeW, align: 'center', lineBreak: false })
      const value = applyTextTransform(getRowValue(row, item), row.textTransform ?? 'uppercase') || '—'
      const vFont = row.boldValue !== false ? fontBold : fontBase
      const vx = lx + badgeW + mm(1)
      const vFs = fitTextSize(doc, value, vFont, fs, Math.max(mm(4), rowsW - badgeW - mm(1)), mm(1.2))
      doc.font(vFont).fontSize(vFs).fillColor('#000000').text(value, vx, ry + (badgeH - vFs) / 2, { lineBreak: false })
    })
    if (band.sizeBox && template.showSizeBox !== false) {
      const sx = xPt + mm(band.sizeBox.x)
      const sy = yPt + mm(band.y)
      const sh = mm(band.h)
      const label = (template.sizeBoxLabel || 'SIZE').toUpperCase()
      const sizeVal = pickAttr(item.variationAttributes ?? {}, 'size') || '—'
      doc.lineWidth(1).roundedRect(sx, sy, sizeW, sh, mm(0.6)).stroke('#111111')
      const hdrH = Math.min(sh * 0.4, mm(2.6))
      doc.roundedRect(sx, sy, sizeW, hdrH, mm(0.4)).fill('#111111')
      const hdrFs = fitTextSize(doc, label, fontBold, hdrH * 0.8 * (template.sizeHeaderScale ?? 1), sizeW - mm(1), mm(1))
      doc.font(fontBold).fontSize(hdrFs).fillColor('#ffffff').text(label, sx, sy + (hdrH - hdrFs) / 2, { width: sizeW, align: 'center', lineBreak: false })
      const valFs = fitTextSize(doc, sizeVal, fontBold, (sh - hdrH) * 0.85 * (template.sizeValueScale ?? 1), sizeW - mm(1), mm(1))
      doc.font(fontBold).fontSize(valFs).fillColor('#000000').text(sizeVal, sx, sy + hdrH + (sh - hdrH - valFs) / 2, { width: sizeW, align: 'center', lineBreak: false })
    }
  }

  const barsY = yPt + mm(L.bars.y)
  if (item.fnsku) {
    drawBars(doc, item.fnsku, xPt, wPt, barsY, mm(L.bars.h), template)
    const fnskuFs = fitTextSize(doc, item.fnsku, fontBase, mm(L.fnsku.fs), innerW, mm(1.2))
    doc.font(fontBase).fontSize(fnskuFs).fillColor('#111111')
      .text(item.fnsku, lx, yPt + mm(L.fnsku.y), { width: innerW, align: 'center', lineBreak: false })
  } else {
    doc.lineWidth(0.5).roundedRect(lx, barsY, innerW, mm(L.bars.h), mm(1)).dash(3, { space: 3 }).stroke('#cccccc').undash()
    doc.font(fontBase).fontSize(mm(2.4)).fillColor('#bbbbbb')
      .text('No FNSKU', lx, barsY + mm(L.bars.h) / 2 - mm(1.2), { width: innerW, align: 'center', lineBreak: false })
  }
  if (L.title && title) {
    let tFs = mm(L.title.fs)
    const budget = mm(L.title.h)
    if (L.title.lines === 1) tFs = fitTextSize(doc, title, fontBase, tFs, innerW, mm(1.2))
    else {
      while (tFs > mm(1.2)) {
        doc.font(fontBase).fontSize(tFs)
        if (doc.heightOfString(title, { width: innerW }) <= budget) break
        tFs = Math.max(mm(1.2), tFs - 0.3)
      }
    }
    doc.font(fontBase).fontSize(tFs).fillColor('#333333')
      .text(title, lx, yPt + mm(L.title.y), { width: innerW, align: 'center', lineBreak: L.title.lines > 1, height: budget + tFs * 0.25 })
  }
  if (L.condition) {
    const cond = template.condition || 'New'
    const cFs = fitTextSize(doc, cond, fontBase, mm(L.condition.fs), innerW, mm(1.2))
    doc.font(fontBase).fontSize(cFs).fillColor('#333333')
      .text(cond, lx, yPt + mm(L.condition.y), { width: innerW, align: 'center', lineBreak: false })
  }
  doc.restore()
}

/**
 * Draw 4 corner registration ticks just outside the label boundary so an
 * operator can align a guillotine cut. Ticks are 4mm long, 0.2pt line weight,
 * neutral grey — visible enough to align but won't bleed onto the label.
 */
function drawCropMarks(doc: InstanceType<typeof PDFDocument>, xPt: number, yPt: number, wPt: number, hPt: number): void {
  const len  = mm(4)
  const gap  = mm(0.5)  // small offset from label edge so ticks don't print on the label
  const grey = '#999999'
  doc.save()
  doc.lineWidth(0.2).strokeColor(grey)
  // Top-left
  doc.moveTo(xPt - gap, yPt - gap).lineTo(xPt - gap - len, yPt - gap).stroke()
  doc.moveTo(xPt - gap, yPt - gap).lineTo(xPt - gap, yPt - gap - len).stroke()
  // Top-right
  doc.moveTo(xPt + wPt + gap, yPt - gap).lineTo(xPt + wPt + gap + len, yPt - gap).stroke()
  doc.moveTo(xPt + wPt + gap, yPt - gap).lineTo(xPt + wPt + gap, yPt - gap - len).stroke()
  // Bottom-left
  doc.moveTo(xPt - gap, yPt + hPt + gap).lineTo(xPt - gap - len, yPt + hPt + gap).stroke()
  doc.moveTo(xPt - gap, yPt + hPt + gap).lineTo(xPt - gap, yPt + hPt + gap + len).stroke()
  // Bottom-right
  doc.moveTo(xPt + wPt + gap, yPt + hPt + gap).lineTo(xPt + wPt + gap + len, yPt + hPt + gap).stroke()
  doc.moveTo(xPt + wPt + gap, yPt + hPt + gap).lineTo(xPt + wPt + gap, yPt + hPt + gap + len).stroke()
  doc.restore()
}

// ── Sheet layout helpers ──────────────────────────────────────────────────────

export interface SheetLayout {
  cols: number
  rows: number
  total: number
  marginMm: number
  gapMm: number
  effectiveLabelW: number  // mm (may differ from configured if cols override applied)
}

export function computeSheetLayout(widthMm: number, heightMm: number, template: TemplateConfig): SheetLayout {
  const marginMm = template.sheetMarginMm ?? 5
  const gapMm    = template.sheetGapMm    ?? 2
  const userCols = template.sheetCols

  // Auto-calculate or use override
  const autoCols = Math.max(1, Math.floor((210 - 2 * marginMm + gapMm) / (widthMm + gapMm)))
  const cols     = userCols && userCols > 0 ? userCols : autoCols

  // When user specifies cols, compute the effective label width to fill that many columns
  const effectiveLabelW = userCols && userCols > 0
    ? (210 - 2 * marginMm - (cols - 1) * gapMm) / cols
    : widthMm

  const rows = Math.max(1, Math.floor((297 - 2 * marginMm + gapMm) / (heightMm + gapMm)))

  return { cols, rows, total: cols * rows, marginMm, gapMm, effectiveLabelW }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Stream variant — pipes a PDFDocument through a PassThrough as labels are
 * drawn. The returned `stream` can be piped to an HTTP response so memory
 * stays flat regardless of label count. `done` resolves when all pages have
 * been written and the document end-signal has fired.
 *
 * Errors that occur mid-render are surfaced via `done.catch(...)`; callers
 * MUST attach a handler or destroy(err) the stream to propagate to the client.
 */
export function streamFnskuLabelPdf(
  items: LabelItem[],
  template: TemplateConfig,
  mode: 'label' | 'a4' = 'label',
): { stream: PassThrough; done: Promise<void> } {
  const { widthMm, heightMm } = template.labelSize
  const wPt = mm(widthMm)
  const hPt = mm(heightMm)

  const stream = new PassThrough()
  const doc = new PDFDocument({
    size: mode === 'label' ? [wPt, hPt] : 'A4',
    margin: 0,
    autoFirstPage: false,
  })
  doc.pipe(stream)

  const done = (async () => {
    try {
      if (mode === 'label') {
        for (const item of items) {
          doc.addPage({ size: [wPt, hPt], margin: 0 })
          await drawLabel(doc, 0, 0, wPt, hPt, item, template)
        }
      } else {
        const { cols, rows, marginMm, gapMm, effectiveLabelW } = computeSheetLayout(widthMm, heightMm, template)
        const marginPt = mm(marginMm)
        const gapPt    = mm(gapMm)
        const effWPt   = mm(effectiveLabelW)
        let col = 0, row = 0, pageOpen = false
        const cropMarks = template.showCropMarks === true
        for (const item of items) {
          if (!pageOpen) { doc.addPage({ size: 'A4', margin: 0 }); pageOpen = true }
          const xPt = marginPt + col * (effWPt + gapPt)
          const yPt = marginPt + row * (hPt    + gapPt)
          await drawLabel(doc, xPt, yPt, effWPt, hPt, item, template)
          if (cropMarks) drawCropMarks(doc, xPt, yPt, effWPt, hPt)
          col++
          if (col >= cols) { col = 0; row++ }
          if (row >= rows) { col = 0; row = 0; pageOpen = false }
        }
      }
      doc.end()
    } catch (err) {
      doc.end()
      throw err
    }
  })()

  return { stream, done }
}

/**
 * Buffer variant — kept for callers that need the bytes in memory (tests,
 * the rare CLI path). For the HTTP route, prefer streamFnskuLabelPdf so the
 * full PDF never holds in RAM.
 */
export async function renderFnskuLabelPdf(
  items: LabelItem[],
  template: TemplateConfig,
  mode: 'label' | 'a4' = 'label',
): Promise<Buffer> {
  const { stream, done } = streamFnskuLabelPdf(items, template, mode)
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  await done
  return Buffer.concat(chunks)
}
