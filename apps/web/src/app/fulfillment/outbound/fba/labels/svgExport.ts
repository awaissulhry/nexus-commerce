/**
 * The SVG file (plan §2 Header and outputs, "More › SVG file"): one label per SKU that prints, in label millimetres, as
 * pure vector (no foreignObject, so Illustrator, Inkscape and Affinity read it whole) — for a designer or an outside
 * print shop. The bars are the same whole-dot bars the PDF and the ZPL draw (the shared `placeBarcode`); the text keeps
 * the preview's sizes and order. The PDF stays the file to print from: an SVG app may set the text in another font.
 */
import { type LabelGeometry, type PreviewWords } from './fnskuLabelsModel'

const GAP_MM = 5
const LINE = 1.2

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n = (v: number) => (Math.round(v * 1000) / 1000).toString()
/** Bars keep 5 decimals: a dot is 0.12512 mm at 203 dpi, so 3 would put them off the grid. */
const n5 = (v: number) => (Math.round(v * 100000) / 100000).toString()
const family = (font: string) => (/courier|mono/i.test(font) ? 'Courier, monospace' : /times|serif/i.test(font) ? 'Times, serif' : 'Helvetica, Arial, sans-serif')

function text(x: number, y: number, fs: number, body: string, o: { anchor?: 'start' | 'middle'; weight?: number; fill?: string } = {}): string {
  return `<text x="${n(x)}" y="${n(y)}" font-size="${n(fs)}"${o.anchor === 'middle' ? ' text-anchor="middle"' : ''}${o.weight && o.weight >= 600 ? ' font-weight="bold"' : ''}${o.fill ? ` fill="${o.fill}"` : ''}>${esc(body)}</text>`
}

/** The bars, from the label's left edge, in mm (each dot is 25.4 / dpi mm). */
function bars(g: LabelGeometry, y: number, h: number): string {
  if (!g.bars) return ''
  const dot = 25.4 / g.dpi
  return g.bars.bars.map(([x, w]) => `<rect x="${n5(x * dot)}" y="${n(y)}" width="${n5(w * dot)}" height="${n(h)}"/>`).join('')
}

function titleLines(g: LabelGeometry, x: number, y: number, fs: number, lines: number, anchor: 'start' | 'middle'): string {
  if (!g.title) return ''
  // The preview cuts a long title with an ellipsis; here the words wrap at about the width the line has.
  const words = g.title.text.split(/\s+/)
  const out: string[] = []
  let cur = ''
  const max = Math.max(8, Math.floor(((anchor === 'middle' ? g.widthMm - 2 * g.pad : g.rightCol) / (fs * 0.5))))
  for (const w of words) {
    if ((cur ? `${cur} ${w}` : w).length > max && cur) { out.push(cur); cur = w } else cur = cur ? `${cur} ${w}` : w
  }
  if (cur) out.push(cur)
  const kept = out.slice(0, lines)
  if (out.length > lines && kept.length > 0) kept[kept.length - 1] = `${kept[kept.length - 1]}…`
  return kept.map((l, i) => text(x, y + fs + i * fs * LINE, fs, l, { anchor })).join('')
}

/** One label at (0, top), in mm. */
function label(w: PreviewWords, top: number): string {
  const g = w.geometry
  const parts: string[] = [
    `<rect x="0" y="0" width="${n(g.widthMm)}" height="${n(g.heightMm)}" rx="${n(g.radius)}" fill="#fff" stroke="#000" stroke-width="0.2"/>`,
  ]
  if (g.layout === 'stacked' && g.stacked) {
    const st = g.stacked
    const cx = g.widthMm / 2
    if (st.band) {
      const shown = g.rows.slice(0, st.band.rows)
      shown.forEach((r, i) => {
        const y = st.band!.y + i * st.band!.rowFs * st.band!.rowLine
        parts.push(text(g.pad, y + st.band!.rowFs, st.band!.rowFs, `${r.badge}  ${r.value}`, { weight: r.weight }))
      })
      if (st.band.sizeBox && g.size) {
        const b = st.band.sizeBox
        parts.push(`<rect x="${n(b.x)}" y="${n(st.band.y)}" width="${n(b.w)}" height="${n(st.band.h)}" fill="none" stroke="#000" stroke-width="0.3"/>`)
        parts.push(text(b.x + b.w / 2, st.band.y + st.band.h * 0.75, st.band.h * 0.5, g.size.value, { anchor: 'middle', weight: 700 }))
      }
    }
    parts.push(bars(g, st.bars.y, st.bars.h))
    if (w.fnsku) parts.push(text(cx, st.fnsku.y + st.fnsku.fs, st.fnsku.fs, w.fnsku, { anchor: 'middle' }))
    if (st.title) parts.push(titleLines(g, cx, st.title.y, st.title.fs, st.title.lines, 'middle'))
    if (st.condition && g.condition) parts.push(text(cx, st.condition.y + st.condition.fs, st.condition.fs, g.condition.text, { anchor: 'middle' }))
  } else {
    // Two columns: the rows down the left, the size box, bars, FNSKU, title and condition down the right.
    const rx = g.widthMm - g.rightCol
    const rcx = rx + g.rightCol / 2
    if (g.divider) parts.push(`<line x1="${n(rx)}" y1="${n(g.pad)}" x2="${n(rx)}" y2="${n(g.heightMm - g.pad)}" stroke="#000" stroke-width="0.15"/>`)
    let y = g.pad + (g.logo ? g.logo.height + g.rowGap : 0)
    if (g.logo) parts.push(text(g.pad, g.pad + g.logo.height * 0.8, g.logo.height * 0.8, 'LOGO', { weight: 700 }))
    for (const r of g.rows) {
      parts.push(`<rect x="${n(g.pad)}" y="${n(y)}" width="${n(r.badgeW)}" height="${n(r.badgeH)}" rx="0.6"/>`)
      parts.push(text(g.pad + r.badgeW / 2, y + r.badgeH * 0.75, r.badgeFs, r.badge, { anchor: 'middle', weight: 700, fill: '#fff' }))
      parts.push(text(g.pad + r.badgeW + g.colGap, y + r.badgeH * 0.75, r.valueFs, r.value, { weight: r.weight }))
      y += r.badgeH + g.rowGap
    }
    let ry = g.pad
    if (g.size) {
      const h = g.size.hdrFs * 1.6 + g.size.valFs * 1.1 + 2 * g.size.padV
      parts.push(`<rect x="${n(rx + g.pad)}" y="${n(ry)}" width="${n(g.rightCol - 2 * g.pad)}" height="${n(h)}" fill="none" stroke="#000" stroke-width="0.3"/>`)
      parts.push(text(rcx, ry + g.size.padV + g.size.hdrFs, g.size.hdrFs, g.size.label, { anchor: 'middle', weight: 700 }))
      parts.push(text(rcx, ry + h - g.size.padV, g.size.valFs, g.size.value, { anchor: 'middle', weight: 700 }))
      ry += h + g.rowGap
    }
    parts.push(bars(g, ry, g.barcode.height))
    ry += g.barcode.height
    if (w.fnsku) { parts.push(text(rcx, ry + g.fnskuFs * LINE, g.fnskuFs, w.fnsku, { anchor: 'middle' })); ry += g.fnskuFs * LINE }
    if (g.title) { parts.push(titleLines(g, rcx, ry, g.title.fs, g.title.lines, 'middle')); ry += g.title.fs * LINE * g.title.lines }
    if (g.condition) parts.push(text(rcx, ry + g.condition.fs * LINE, g.condition.fs, g.condition.text, { anchor: 'middle' }))
  }
  return `<g transform="translate(0 ${n(top)})">${parts.join('')}</g>`
}

/** The file: the labels one under another, 5 mm apart, in mm units. */
export function buildLabelsSvg(labels: readonly PreviewWords[]): string {
  const g0 = labels[0]?.geometry
  const W = g0?.widthMm ?? 0
  const H = labels.reduce((sum, w, i) => sum + w.geometry.heightMm + (i > 0 ? GAP_MM : 0), 0)
  let top = 0
  const body = labels.map((w, i) => {
    const out = label(w, top + (i > 0 ? GAP_MM : 0))
    top += w.geometry.heightMm + (i > 0 ? GAP_MM : 0)
    return out
  }).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${n(W)}mm" height="${n(H)}mm" viewBox="0 0 ${n(W)} ${n(H)}" font-family="${g0 ? family(g0.font) : 'Helvetica'}" fill="#000">
${body}
</svg>
`
}
