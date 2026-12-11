/**
 * FNSKU Label ZPL — Zebra Programming Language II encoder.
 *
 * Industry standard for thermal label printers (Zebra, Honeywell, TSC, SATO).
 * Output is plain text; the printer parses it directly. No rasterization,
 * no PDF; the printer's own firmware drives the bars + glyphs. This produces
 * the sharpest, most reliable barcodes for warehouse workflows.
 *
 * Scope:
 *  - 203 / 300 dpi from the template (`dpi`, plan D2; 203 when it names none); ^PW and ^LL from its size and dpi
 *  - Logo URL not supported; falls back to a "LOGO" text placeholder
 *  - One ^XA / ^XZ pair per label; printers feed continuously
 *  - Barcode (plan §3.4): the ONE Code 128 encoder (`@nexus/shared/barcode`, the same modules as the PDF and the preview)
 *    drawn as ^GB boxes at whole-dot positions, n whole dots per module; NOT ^BC (it adds no quiet zone and its ^BY2 ran
 *    off small labels). Every bar and both 10-module quiet zones must fit inside ^PW, else `ZplFitError` (the route: 422).
 *  - Layout 'stacked' (plan D1): the barcode across the full width, from `stackedLayout` like the PDF
 *
 * Layout mirrors the PDF approximately but is not pixel-perfect — thermal
 * printers have their own optical characteristics and the goal is "looks
 * right at 4×3in" not "matches Acrobat byte-for-byte".
 */

import { Code128Error, barcodeSlot, dpiOf, encodeCode128, layoutOf, placeBarcode, stackedLayout } from '@nexus/shared/barcode'
import { smartTruncateTitle } from './fnsku-label-pdf.service.js'

/** A label whose barcode cannot be drawn inside the label: the route answers 422 with the message. */
/** The title as the PDF and the preview print it: in "First + last words" mode, the first N … last M words. */
function zplTitle(title: string, template: any): string {
  return template?.titleTruncationMode === 'smart' ? smartTruncateTitle(title, template.titleFirstWords ?? 5, template.titleLastWords ?? 4) : title
}

export class ZplFitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZplFitError'
  }
}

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
  titleTruncationMode?: 'lines' | 'smart'
  dpi?: 203 | 300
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
}

// Attribute aliases — English primary, Italian fallback (mirrors PDF service).
const ATTR_ALIASES: Record<'color' | 'size' | 'gender', string[]> = {
  color:  ['Color',  'color',  'Colore',  'colore'],
  size:   ['Size',   'size',   'Taglia',  'taglia'],
  gender: ['Gender', 'gender', 'Genere',  'genere'],
}

function pickAttr(attrs: Record<string, string>, kind: 'color' | 'size' | 'gender'): string {
  for (const k of ATTR_ALIASES[kind]) if (attrs[k]) return attrs[k]
  return ''
}

function applyTextTransform(s: string, tx?: string): string {
  if (!s) return s
  if (tx === 'uppercase')  return s.toUpperCase()
  if (tx === 'capitalize') return s.charAt(0).toUpperCase() + s.slice(1)
  return s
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

/** mm → dots at the given dpi. Round-trip safe. */
function dots(mm: number, dpi: number): number {
  return Math.round(mm * (dpi / 25.4))
}

/**
 * ZPL ^FD field-data escape. ZPL parses `^`, `~`, and `_` as command starts;
 * raw occurrences in user data would break the parse. Replace with spaces
 * (lossy but safe — these characters shouldn't appear in product titles).
 */
function fdEscape(s: string): string {
  return s.replace(/[\^~_]/g, ' ')
}

/**
 * The barcode's bars as ^GB boxes on whole dots, with a check that every bar and both quiet zones stay inside ^PW.
 * `y` / `h` in dots.
 */
function barsZpl(fnsku: string, template: TemplateConfig, dpi: number, W: number, y: number, h: number): string[] {
  const enc = encodeCode128(fnsku)
  if (!enc) throw new ZplFitError(new Code128Error(fnsku).message)
  const slot = barcodeSlot({ ...template, widthMm: template.labelSize.widthMm, layout: template.layout })
  const p = placeBarcode({ encoding: enc, slotXmm: slot.xMm, slotMm: slot.widthMm, dpi })
  if (!p.fits || p.startDot < 0 || p.startDot + p.symbolDots > W) {
    throw new ZplFitError(
      `The barcode of ${fnsku} needs ${p.symbolDots} dots with its quiet zones; the label is ${W} dots wide at ${dpi} dpi (${p.slotDots} for the barcode). Use Stacked or a bigger label.`,
    )
  }
  return p.bars.map(([x, w]) => `^FO${x},${y}^GB${w},${h},${w},B,0^FS`)
}

function buildLabelZpl(item: LabelItem, template: TemplateConfig, dpi: number): string {
  if (layoutOf(template.layout) === 'stacked') return buildStackedZpl(item, template, dpi)
  const { widthMm, heightMm } = template.labelSize
  const W   = dots(widthMm, dpi)
  const H   = dots(heightMm, dpi)
  const pad = dots(template.paddingMm ?? 2, dpi)
  const rightPct = Math.max(0.15, Math.min(0.55, (template.columnSplitPct ?? 38) / 100))
  const rightW   = Math.round(W * rightPct)
  const leftW    = W - rightW

  const showDivider = template.showColumnDivider !== false
  const showLogo    = template.showLogo === true
  const showSizeBox = template.showSizeBox === true
  const showTitle   = template.showListingTitle === true
  const showCond    = template.showCondition === true

  const activeRows = (template.rows ?? []).filter(r => r.show)
  const attrs      = item.variationAttributes ?? {}
  const sizeVal    = pickAttr(attrs, 'size')

  const cmds: string[] = []
  cmds.push('^XA')           // start label
  cmds.push('^CI28')         // UTF-8 encoding
  cmds.push(`^PW${W}`)       // print width
  cmds.push(`^LL${H}`)       // label length
  cmds.push('^LH0,0')        // label home
  cmds.push('^LT0')          // label top offset
  cmds.push('^FWN')          // normal field orientation

  // Outer border — thin stroke
  cmds.push(`^FO0,0^GB${W},${H},2^FS`)

  // Column divider
  if (showDivider) {
    cmds.push(`^FO${leftW},${pad}^GB1,${H - 2 * pad},1,B^FS`)
  }

  // ── LEFT COLUMN ──────────────────────────────────────────────
  // Logo placeholder (no image support in v1)
  let leftY = pad
  if (showLogo) {
    const logoH = Math.round(H * 0.12)
    const logoFs = Math.round(logoH * 0.6)
    const logoTextW = Math.max(dots(8, dpi), logoFs * 4)  // "LOGO" ≈ 4 chars
    cmds.push(`^FO${pad},${leftY}^GB${logoTextW + 2 * Math.round(logoH * 0.3)},${logoH},${logoH},B,4^FS`)
    cmds.push(`^FO${pad + Math.round(logoH * 0.3)},${leftY + Math.round((logoH - logoFs) / 2)}^A0N,${logoFs},${logoFs}^FR^FDLOGO^FS`)
    leftY += logoH + pad
  }

  // Field rows — fixed-ratio sizing matches the PDF service constants so a
  // ZPL label looks like the PDF preview within thermal-printer tolerances.
  // Ratios: badge fs = H * 0.07, value fs (first) = H * 0.13, (other) = H * 0.10.
  const badgeFs    = Math.max(10, Math.round(H * 0.07))
  const badgeH     = badgeFs + Math.round(H * 0.04)  // ~ font + 2x padding-V
  const rowGap     = Math.round(H * 0.025)
  const badgeCappedW = Math.min(
    Math.round((leftW - 2 * pad) * 0.45),
    Math.max(Math.round(H * 0.30), Math.round(badgeFs * 4.5)),
  )
  const valueX     = pad + badgeCappedW + Math.round(W * 0.015)
  const valueAvailW = Math.max(dots(4, dpi), leftW - valueX - pad)

  // Compute row heights, centre group vertically in remaining space
  const rowHeights = activeRows.map((_row, i) => {
    const vFs = Math.round(H * (i === 0 ? 0.13 : 0.10))
    return Math.max(badgeH, vFs)
  })
  const rowsAvail   = H - pad - leftY
  const naturalH    = rowHeights.reduce((s, h) => s + h, 0) + Math.max(0, rowHeights.length - 1) * rowGap
  const groupStartY = leftY + Math.max(0, Math.floor((rowsAvail - naturalH) / 2))

  let curY = groupStartY
  activeRows.forEach((row, i) => {
    const rowH = rowHeights[i]
    const vFs  = Math.round(H * (i === 0 ? 0.13 : 0.10))
    const badgeY = curY + Math.round((rowH - badgeH) / 2)
    const valueY = curY + Math.round((rowH - vFs) / 2)

    const badgeText = (row.badgeText || '—').toUpperCase()
    // Badge: black filled rounded box, white reverse text
    cmds.push(`^FO${pad},${badgeY}^GB${badgeCappedW},${badgeH},${badgeH},B,3^FS`)
    const badgeTextX = pad + Math.round(badgeCappedW / 2 - badgeText.length * badgeFs * 0.28)
    cmds.push(`^FO${Math.max(pad + 2, badgeTextX)},${badgeY + Math.round((badgeH - badgeFs) / 2)}^A0N,${badgeFs},${badgeFs}^FR^FD${fdEscape(badgeText)}^FS`)

    // Value text — auto-truncate to fit available width.
    // Char width factor 0.55 is a conservative estimate for Helvetica-like ZPL font A0.
    const tx = row.textTransform ?? 'uppercase'
    const rawValue = getRowValue(row, item)
    let value = applyTextTransform(rawValue || '—', tx)
    const maxChars = Math.max(4, Math.floor(valueAvailW / (vFs * 0.55)))
    if (value.length > maxChars) value = value.slice(0, maxChars - 1) + '…'
    cmds.push(`^FO${valueX},${valueY}^A0N,${vFs},${vFs}^FD${fdEscape(value)}^FS`)

    curY += rowH + (i < activeRows.length - 1 ? rowGap : 0)
  })

  // ── RIGHT COLUMN ──────────────────────────────────────────────
  const rx = leftW + pad
  const innerRightW = rightW - 2 * pad
  let ry = pad

  // Size box
  if (showSizeBox) {
    const sbH      = Math.round(H * 0.30)
    const hdrH     = Math.round(sbH * 0.25)
    const hdrFs    = Math.round(hdrH * 0.7)
    const valBoxH  = sbH - hdrH
    const valFs    = Math.round(valBoxH * 0.7)
    const sizeLabel = (template.sizeBoxLabel || 'SIZE').toUpperCase()

    // Outer border
    cmds.push(`^FO${rx},${ry}^GB${innerRightW},${sbH},2^FS`)
    // Header strip — black with reverse text
    cmds.push(`^FO${rx + 2},${ry + 2}^GB${innerRightW - 4},${hdrH - 2},${hdrH - 2},B,2^FS`)
    cmds.push(`^FO${rx + Math.round(innerRightW / 2 - sizeLabel.length * hdrFs * 0.28)},${ry + Math.round((hdrH - hdrFs) / 2)}^A0N,${hdrFs},${hdrFs}^FR^FD${fdEscape(sizeLabel)}^FS`)
    // Value
    const sv = sizeVal || '—'
    cmds.push(`^FO${rx + Math.round(innerRightW / 2 - sv.length * valFs * 0.3)},${ry + hdrH + Math.round((valBoxH - valFs) / 2)}^A0N,${valFs},${valFs}^FD${fdEscape(sv)}^FS`)

    ry += sbH + Math.round(H * 0.025)
  }

  // Barcode + FNSKU text + title + condition
  const rightRem  = H - pad - ry
  const titleLines = template.listingTitleLines ?? 2
  const titleFs    = Math.round(H * 0.05)
  const titleH     = (showTitle && item.listingTitle) ? titleFs * titleLines + dots(1, dpi) : 0
  const condFs     = Math.round(H * 0.05)
  const condHeight = showCond ? condFs + dots(1, dpi) : 0
  const fnskuFs    = Math.round(H * 0.06)
  const fnskuH     = item.fnsku ? fnskuFs + dots(1, dpi) : 0
  const barcodeH   = Math.max(dots(8, dpi), rightRem - titleH - condHeight - fnskuH - dots(2, dpi))

  if (item.fnsku) {
    cmds.push(...barsZpl(item.fnsku, template, dpi, W, ry, barcodeH))
    ry += barcodeH + dots(0.5, dpi)

    // FNSKU human-readable text centred under bars
    const fnskuTextX = rx + Math.round(innerRightW / 2 - item.fnsku.length * fnskuFs * 0.28)
    cmds.push(`^FO${Math.max(rx, fnskuTextX)},${ry}^A0N,${fnskuFs},${fnskuFs}^FD${fdEscape(item.fnsku)}^FS`)
    ry += fnskuH
  }

  if (showTitle && item.listingTitle) {
    cmds.push(`^FO${rx},${ry}^A0N,${titleFs},${titleFs}^FB${innerRightW},${titleLines},0,C,0^FD${fdEscape(zplTitle(item.listingTitle, template))}^FS`)
    ry += titleH
  }

  if (showCond) {
    const condText = template.condition || 'New'
    const condX = rx + Math.round(innerRightW / 2 - condText.length * condFs * 0.28)
    cmds.push(`^FO${Math.max(rx, condX)},${ry}^A0N,${condFs},${condFs}^FD${fdEscape(condText)}^FS`)
  }

  cmds.push('^XZ')           // end label
  return cmds.join('\n')
}

/** The stacked label (plan D1): geometry from `stackedLayout`, the same as the PDF and the preview. */
function buildStackedZpl(item: LabelItem, template: TemplateConfig, dpi: number): string {
  const { widthMm, heightMm } = template.labelSize
  const W = dots(widthMm, dpi)
  const H = dots(heightMm, dpi)
  const padMm = template.paddingMm ?? 2
  const pad = dots(padMm, dpi)
  const innerW = W - 2 * pad
  const activeRows = (template.rows ?? []).filter(r => r.show)
  const L = stackedLayout({ ...template, widthMm, heightMm, rowCount: activeRows.length, hasTitle: !!item.listingTitle })
  const cmds = ['^XA', '^CI28', `^PW${W}`, `^LL${H}`, '^LH0,0', '^LT0', '^FWN', `^FO0,0^GB${W},${H},2^FS`]
  const centred = (text: string, y: number, fs: number) =>
    `^FO${pad},${y}^A0N,${fs},${fs}^FB${innerW},1,0,C,0^FD${fdEscape(text)}^FS`

  if (L.band) {
    const band = L.band
    const sizeW = band.sizeBox && template.showSizeBox !== false ? dots(band.sizeBox.w, dpi) : 0
    const rowsW = innerW - (sizeW > 0 ? sizeW + dots(1, dpi) : 0)
    activeRows.slice(0, band.rows).forEach((row, i) => {
      const y = dots(band.y + i * band.rowLine, dpi)
      const fs = Math.max(10, dots(band.rowFs * (row.fontScale ?? 1), dpi))
      const badge = (row.badgeText || '—').toUpperCase()
      const bFs = Math.max(8, Math.round(fs * 0.75))
      const bW = Math.min(Math.round(rowsW * 0.4), Math.round(badge.length * bFs * 0.6) + dots(1.2, dpi))
      const bH = Math.round(dots(band.rowLine, dpi) * 0.85)
      cmds.push(`^FO${pad},${y}^GB${bW},${bH},${bH},B,2^FS`)
      cmds.push(`^FO${pad},${y + Math.round((bH - bFs) / 2)}^A0N,${bFs},${bFs}^FB${bW},1,0,C,0^FR^FD${fdEscape(badge)}^FS`)
      let value = applyTextTransform(getRowValue(row, item) || '—', row.textTransform ?? 'uppercase')
      const vw = rowsW - bW - dots(1, dpi)
      const maxChars = Math.max(3, Math.floor(vw / (fs * 0.55)))
      if (value.length > maxChars) value = value.slice(0, maxChars - 1) + '…'
      cmds.push(`^FO${pad + bW + dots(1, dpi)},${y + Math.round((bH - fs) / 2)}^A0N,${fs},${fs}^FD${fdEscape(value)}^FS`)
    })
    if (sizeW > 0 && band.sizeBox) {
      const sx = dots(band.sizeBox.x, dpi)
      const sy = dots(band.y, dpi)
      const sh = dots(band.h, dpi)
      const hdrH = Math.min(Math.round(sh * 0.4), dots(2.6, dpi))
      const label = (template.sizeBoxLabel || 'SIZE').toUpperCase()
      const sv = pickAttr(item.variationAttributes ?? {}, 'size') || '—'
      const hFs = Math.max(8, Math.round(hdrH * 0.8))
      const vFs = Math.max(10, Math.round((sh - hdrH) * 0.8))
      cmds.push(`^FO${sx},${sy}^GB${sizeW},${sh},2^FS`)
      cmds.push(`^FO${sx},${sy}^GB${sizeW},${hdrH},${hdrH},B,0^FS`)
      cmds.push(`^FO${sx},${sy + Math.round((hdrH - hFs) / 2)}^A0N,${hFs},${hFs}^FB${sizeW},1,0,C,0^FR^FD${fdEscape(label)}^FS`)
      cmds.push(`^FO${sx},${sy + hdrH + Math.round((sh - hdrH - vFs) / 2)}^A0N,${vFs},${vFs}^FB${sizeW},1,0,C,0^FD${fdEscape(sv)}^FS`)
    }
  }
  const barsY = dots(L.bars.y, dpi)
  const barsH = dots(L.bars.h, dpi)
  if (item.fnsku) {
    cmds.push(...barsZpl(item.fnsku, template, dpi, W, barsY, barsH))
    cmds.push(centred(item.fnsku, dots(L.fnsku.y, dpi), Math.max(10, dots(L.fnsku.fs, dpi))))
  }
  if (L.title && item.listingTitle) {
    const fs = Math.max(10, dots(L.title.fs, dpi))
    cmds.push(`^FO${pad},${dots(L.title.y, dpi)}^A0N,${fs},${fs}^FB${innerW},${L.title.lines},0,C,0^FD${fdEscape(zplTitle(item.listingTitle, template))}^FS`)
  }
  if (L.condition) cmds.push(centred(template.condition || 'New', dots(L.condition.y, dpi), Math.max(10, dots(L.condition.fs, dpi))))
  cmds.push('^XZ')
  return cmds.join('\n')
}

/**
 * Render a multi-label ZPL stream. Each label is wrapped in ^XA / ^XZ;
 * the printer feeds continuously and slices between labels.
 *
 * @param dpi 203 or 300; default the template's `dpi` (203 when it names none).
 */
export function renderFnskuLabelsZpl(
  items: LabelItem[],
  template: TemplateConfig,
  dpi: 203 | 300 = dpiOf(template?.dpi),
): string {
  return items.map(item => buildLabelZpl(item, template, dpiOf(dpi))).join('\n\n')
}
