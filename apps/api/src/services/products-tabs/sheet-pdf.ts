/** The pages of `sheet-pages.ts` as a PDF, with the letters of Nexus (Inter) inside the file. A5 is the same page, smaller. */
import { fileURLToPath } from 'node:url'
import PDFDocument from 'pdfkit'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { logger } from '../../utils/logger.js'
import { safeFetch } from '../net/safe-fetch.js'
import type { Mark, Measure, QrOf, SheetPage } from './sheet-pages.js'

// The same way from `src` and from `dist`: apps/api/assets.
const font = (name: string) => fileURLToPath(new URL(`../../../assets/fonts/${name}.ttf`, import.meta.url))
type Doc = InstanceType<typeof PDFDocument>
const letters = (doc: Doc): Doc => { doc.registerFont('R', font('Inter-Regular')); doc.registerFont('B', font('Inter-Bold')); return doc }

let ruler: Doc | null = null
const widths = new Map<string, number>()
/** How wide words are, in points. Kept for size 1: a width grows with the size. */
export const measure: Measure = (text, size, bold) => {
  const key = `${bold ? 'B' : 'R'}${text}`, there = widths.get(key)
  if (there !== undefined) return there * size
  ruler ??= letters(new PDFDocument({ autoFirstPage: false }))
  if (widths.size > 20_000) widths.clear()
  const one = ruler.font(bold ? 'B' : 'R').fontSize(100).widthOfString(text) / 100
  widths.set(key, one)
  return one * size
}
export const qrOf: QrOf = (url) => { const { size, data } = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules; return { n: size, bits: Array.from(data, (b) => (b ? '1' : '0')).join('') } }

const SIDE = 700, MAX = 15 * 1024 * 1024, kept = new Map<string, { until: number; bytes: Promise<Buffer | null> }>()
/** A photo for paper: small enough for a mail, turned as the camera held it. A photo that does not come leaves its place empty. */
export function photoFor(url: string): Promise<Buffer | null> {
  const there = kept.get(url), now = Date.now()
  if (there && there.until > now) return there.bytes
  const bytes = (async () => {
    try { const { buffer } = await safeFetch(url, { maxBytes: MAX, timeoutMs: 8_000, maxRedirects: 3 }); return await sharp(buffer, { limitInputPixels: 80_000_000 }).rotate().resize(SIDE, SIDE, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer() } catch (error) { logger.warn('print sheets: a photo did not come', { host: (() => { try { return new URL(url).host } catch { return 'no address' } })(), error: error instanceof Error ? error.message : String(error) }); return null }
  })()
  if (kept.size > 150) kept.clear()
  kept.set(url, { until: now + 10 * 60_000, bytes })
  void bytes.then((b) => { if (!b) kept.delete(url) })
  return bytes
}

function draw(doc: Doc, m: Mark, photos: ReadonlyMap<string, Buffer | null>) {
  if (m.k === 'box') {
    if (m.r) doc.roundedRect(m.x, m.y, m.w, m.h, Math.min(m.r, m.w / 2, m.h / 2)); else doc.rect(m.x, m.y, m.w, m.h)
    if (m.fill) doc.fill(m.fill); else doc.lineWidth(m.lw ?? 1).stroke(m.line ?? '#000000')
  } else if (m.k === 'text') {
    const w = measure(m.t, m.z, !!m.b), x = m.a === 'end' ? m.x - w : m.a === 'middle' ? m.x - w / 2 : m.x
    doc.font(m.b ? 'B' : 'R').fontSize(m.z).fillColor(m.c).text(m.t, x, m.y, { lineBreak: false, baseline: 'alphabetic' })
  } else if (m.k === 'photo') {
    const bytes = photos.get(m.src); if (!bytes) return
    doc.save(); doc.roundedRect(m.x, m.y, m.w, m.h, m.r).clip(); doc.image(bytes, m.x, m.y, { fit: [m.w, m.h], align: 'center', valign: 'center' }); doc.restore()
  } else {
    const n = m.k === 'bars' ? m.bits.length : m.n, unit = m.w / n
    if (m.k === 'bars') { for (let i = 0; i < m.bits.length; i++) if (m.bits[i] === '1') { let k = 1; while (m.bits[i + k] === '1') k++; doc.rect(m.x + i * unit, m.y, k * unit, m.h); i += k } } else for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m.bits[r * n + c] === '1') { let k = 1; while (c + k < n && m.bits[r * n + c + k] === '1') k++; doc.rect(m.x + c * unit, m.y + r * unit, k * unit, unit * 1.02); c += k }
    doc.fill('#000000')
  }
}
export async function sheetPdf(pages: readonly SheetPage[], about: { title: string; author: string }, load: (url: string) => Promise<Buffer | null> = photoFor): Promise<{ bytes: Buffer; photosMissing: number }> {
  const urls = [...new Set(pages.flatMap((p) => p.marks.flatMap((m) => (m.k === 'photo' ? [m.src] : []))))], photos = new Map<string, Buffer | null>()
  for (let i = 0; i < urls.length; i += 6) await Promise.all(urls.slice(i, i + 6).map(async (url) => photos.set(url, await load(url))))
  const doc = letters(new PDFDocument({ autoFirstPage: false, margin: 0, info: { Title: about.title, Author: about.author } })), parts: Buffer[] = [], done = new Promise<Buffer>((resolve, reject) => { doc.on('data', (b: Buffer) => parts.push(b)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject) })
  for (const p of pages) {
    const page = p.marks[0], scale = page.k === 'box' ? p.w / page.w : 1
    doc.addPage({ size: [p.w, p.h], margin: 0 }); if (scale !== 1) doc.scale(scale)
    for (const m of p.marks) draw(doc, m, photos)
  }
  doc.end()
  return { bytes: await done, photosMissing: urls.filter((u) => !photos.get(u)).length }
}
