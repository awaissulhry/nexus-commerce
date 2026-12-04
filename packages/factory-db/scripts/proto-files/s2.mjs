#!/usr/bin/env node
/**
 * The data pack's S2 files (owr-s2-pack, plan step 2; design/data-like-prototype-2026-12-02/BUILD-BRIEF.md, plan-input-files.md):
 * the 15 DESIGN PAGES of the 10 orders 0100–0109 (14 PDF A4 across + 1 JPG upright: 0107 line 3) and the 6 MEASUREMENT PAGES of
 * their made-to-measure lines (PDF A4 upright). Made-up test data only: the prototype's own garments, no real logo, no customer name.
 *
 * A design page = the prototype's page (P dl.js:31-41 pageSvg, the `m` key: front and back fitted to the page) with the mockup's band
 * and foot (P ui.js:207-213: the order code, its subject and the line; the three colours, the leather, the sizes, the number). The page
 * names NO customer (the floor sees these pages; P shows the floor only a code). The scan code's usual place stays white: a design
 * page's TOP right, a measurement page's BOTTOM right (factory-domain production/print-start/placement.ts USUAL_PLACE) — checked here.
 *
 * Run once; the output is COMMITTED: `node packages/factory-db/scripts/proto-files/s2.mjs` →
 *   packages/factory-db/seed-proto/files/s2/*  +  packages/factory-db/seed-proto/files/manifest-s2.json
 * The same run makes the same bytes (fixed PDF dates; sharp is deterministic for the same SVG).
 *
 * ROUND 4 (owr-s1-pack4, lane S1, the lead 2026-12-04 from S1's portal re-walk; S2's yes): `node …/s2.mjs --round4` writes ONLY the
 * pages' second versions, WITHOUT the office series — P draws the band's number per viewer (ui.js:208 mockPage: the customer its own
 * number, the office its series, the floor none), a stored file shown to all three names none: the band says the line, the subject under
 * it; a measurement page "Measurements · <line>"; the PDF title "<line> · design page". Output: seed-proto/files/s2-r4/* +
 * files/manifest-s2-r4.json, keys `<old key>:v2` (no copy row: 0107's approval keeps its frozen copy). The round-1 files and
 * manifest-s2.json are NOT written by this run: their bytes stay byte for byte (a stored file never changes; seed:proto-files checks).
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { PAL, garmentSVG } from './s4.mjs' // S4's: the prototype's drawing and palettes, ONE copy (never two)

const HERE = dirname(fileURLToPath(import.meta.url))
const FILES = join(HERE, '..', '..', 'seed-proto', 'files')
const ROUND4 = process.argv.includes('--round4') // owr-s1-pack4: the second versions, without the office series
const OUT = join(FILES, ROUND4 ? 's2-r4' : 's2')

// ---- the orders as P has them (core.js:217-237): only what a page draws ----
const KIND_WORD = { suit: 'Race suit', jacket: 'Jacket', gloves: 'Gloves', hoodie: 'Hoodie', tee: 'T-shirt', part: 'Molded part' } // core.js:201, prod.js:243
const NO_LEATHER = ['hoodie', 'tee', 'part'] // core.js:202
export const ORDERS = [
  { id: '0100', subject: 'Knee sliders 2027', items: [{ kind: 'part', pal: 'slider', qty: 40, leather: null, size: 'One size' }, { kind: 'part', pal: 'slider', qty: 20, leather: null, size: 'One size' }] },
  // The lead's ASK 3 (12-02): P draws ONE line × 2 made to measure; an MTM line is ONE piece (guard), so the pack has two lines.
  {
    id: '0101',
    subject: 'Spring kit 2026',
    items: [
      { kind: 'suit', pal: 'blueWhite', qty: 1, leather: 'Cowhide', size: 'Made to measure' },
      { kind: 'suit', pal: 'blueWhite', qty: 1, leather: 'Cowhide', size: 'Made to measure' },
    ],
  },
  { id: '0102', subject: 'Club jackets', items: [{ kind: 'jacket', pal: 'jacketBlue', qty: 4, leather: 'Cowhide', size: 'M · L · L · XL' }] },
  { id: '0103', subject: 'Track day suits', items: [{ kind: 'suit', pal: 'neon', qty: 1, leather: 'Kangaroo', size: 'Made to measure' }, { kind: 'suit', pal: 'orange', qty: 1, leather: 'Cowhide', size: 'Made to measure' }] },
  { id: '0104', subject: 'Team suit — rider 19', items: [{ kind: 'suit', pal: 'teal', qty: 1, leather: 'Kangaroo', size: 'Made to measure' }] },
  { id: '0105', subject: 'Team wear — hoodies and T-shirts', items: [{ kind: 'hoodie', pal: 'hoodie', qty: 48, leather: null, size: 'S · M · L' }, { kind: 'tee', pal: 'tee', qty: 48, leather: null, size: 'M · L' }] },
  { id: '0106', subject: 'Gloves reorder', items: [{ kind: 'gloves', pal: 'gloves', qty: 12, leather: 'Kangaroo', size: '8 · 9 · 10' }] },
  {
    id: '0107',
    subject: 'Race suits 2027',
    items: [
      { kind: 'suit', pal: 'redBlack', qty: 1, leather: 'Kangaroo', size: 'Made to measure' },
      { kind: 'suit', pal: 'gold', qty: 1, leather: 'Cowhide', size: 'Made to measure' },
      { kind: 'suit', pal: 'blueWhite', qty: 1, leather: null, size: 'Sizes come later', page: 'portrait' },
    ],
  },
  { id: '0108', subject: 'Custom suit — new design', items: [{ kind: 'suit', pal: 'orange', qty: 1, leather: null, size: 'Not decided yet' }] },
  { id: '0109', subject: 'Club jackets — riders 4 and 7', items: [{ kind: 'jacket', pal: 'jacketBlue', qty: 2, leather: 'Cowhide', size: 'M · L' }] },
]
// The lead's A (2026-12-02): the Owner's base seed already has SEED-SO-0101 / 0102, so P's 0101 → SEED-SO-0111 and 0102 → SEED-SO-0112 (the
// keys stay order:0101 / order:0102); the other 8 keep P's numbers.
export const ORDER_NUMBER = Object.freeze({ '0101': 'SEED-SO-0111', '0102': 'SEED-SO-0112' })
const codeOf = (order) => ORDER_NUMBER[order.id] ?? `SEED-SO-${order.id}`
const lineLabel = (item, index) => `${KIND_WORD[item.kind]} ${index + 1}` // rec.js:61
const leatherWord = (item) => item.leather ?? (NO_LEATHER.includes(item.kind) ? KIND_WORD[item.kind] : 'Leather: not decided yet') // core.js:203
const fileSlug = (text) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
const mockName = (order, index) => `${fileSlug(order.subject) || 'order'}-mockup-${index + 1}.${order.items[index].page === 'portrait' ? 'jpg' : 'pdf'}` // ui.js:206
const measureName = (order, index) => `Measurements-${fileSlug(lineLabel(order.items[index], index))}.pdf` // dl.js:20
const FOOT_NOTE = 'Seed Factory A · made-up test data'
// A second file row with the SAME bytes (its own key, so its own StoredFile id): the design 0107 asks Bianca's yes on — the approval's
// copy of line 3's page (the app copies the file onto the ApprovalRequest, apps/factory-api platform/files/files.ts:711-738).
const COPIES = Object.freeze([{ key: 'page:0107:3:approval', of: 'page:0107:3' }])

// The scan code's usual place (placement.ts USUAL_PLACE): its box as a share of the page; the page keeps it white.
const USUAL = { designShare: 0.125, measurementShare: 0.17, sideShare: 0.026, topShare: 0.135, bottomShare: 0.115, boxHeight: 1.17 }
const designBox = (w, h) => {
  const size = w * USUAL.designShare
  return { x0: w - w * USUAL.sideShare - size, y0: h * USUAL.topShare, x1: w - w * USUAL.sideShare, y1: h * USUAL.topShare + size * USUAL.boxHeight }
}

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const T = (x, y, s, t, wt = 400, fill = '#111827') => `<text x="${x}" y="${y}" font-size="${s}" font-weight="${wt}" fill="${fill}" font-family="Inter, Helvetica, Arial, sans-serif">${esc(t)}</text>`
const nest = (svg, x, y, ww, hh) => svg.replace('<svg ', `<svg x="${x}" y="${y}" width="${ww}" height="${hh}" `)

/** The design page of a line (P dl.js:31-41 for the `m` key + ui.js:207-213's band and foot). */
function designPageSvg(order, index) {
  const item = order.items[index]
  const pal = PAL[item.pal]
  const [w, h] = item.page === 'portrait' ? [794, 1123] : [1123, 794]
  const gap = 70
  const gh0 = h - 300
  const gw = Math.min(Math.round(gh0 * 0.75), Math.floor((w - 140 - gap) / 2))
  const gh = Math.round(gw / 0.75)
  const y0 = 150 + Math.round((gh0 - gh) / 2)
  // Front and back as P fits them, the pair moved left just enough to keep the scan code's box (top right) white.
  const box = designBox(w, h)
  const pair = 2 * gw + gap
  const centred = Math.round((w - pair) / 2)
  const x0 = y0 < box.y1 ? Math.min(centred, Math.floor(box.x0 - 24 - pair)) : centred
  const garments = nest(garmentSVG(pal, 'front'), x0, y0, gw, gh) + nest(garmentSVG(pal, 'back'), x0 + gw + gap, y0, gw, gh)
  const labels = T(x0 + gw / 2 - 24, y0 + gh + 30, 15, 'FRONT', 700, '#4b5563') + T(x0 + gw + gap + gw / 2 - 22, y0 + gh + 30, 15, 'BACK', 700, '#4b5563')
  // The band (ui.js:207 mk-top): the order code, the subject and the line — on the left (the right is the scan code's).
  const band = T(70, 82, 26, ROUND4 ? lineLabel(item, index) : `${codeOf(order)} · ${lineLabel(item, index)}`, 700) + T(70, 114, 15, order.subject, 400, '#4b5563') + `<line x1="70" y1="132" x2="${Math.floor(box.x0 - 24)}" y2="132" stroke="#e5e7eb" stroke-width="2"/>`
  // The foot (ui.js:212 mk-foot): the three colours, the leather, the sizes, the number.
  const fy = h - 70
  const swatches = [pal.base, pal.a, pal.b].map((colour, n) => `<rect x="${70 + n * 30}" y="${fy - 17}" width="22" height="22" rx="4" fill="${colour}" stroke="#d1d5db" stroke-width="1"/>`).join('')
  const words = [leatherWord(item), item.size, pal.no ? `No. ${pal.no}` : null].filter(Boolean).join('   ·   ')
  const foot = swatches + T(170, fy, 15, words, 400, '#111827') + T(70, h - 34, 11, FOOT_NOTE, 400, '#9ca3af')
  // The page's font is inherited by P's garment (its number text names no font: librsvg would draw a serif).
  return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="Inter, Helvetica, Arial, sans-serif"><rect width="${w}" height="${h}" fill="#ffffff"/>${band}${garments}${labels}${foot}</svg>` }
}

/** Fail when anything is drawn inside the scan code's box (a 2 % margin around it). */
async function assertClear(png, scale, box, where) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  const pad = 0.02 * info.width
  const [x0, y0, x1, y1] = [box.x0 * scale - pad, box.y0 * scale - pad, box.x1 * scale + pad, box.y1 * scale + pad].map((value) => Math.round(value))
  for (let y = Math.max(0, y0); y < Math.min(info.height, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(info.width, x1); x++) {
      const at = (y * info.width + x) * info.channels
      if (data[at] < 245 || data[at + 1] < 245 || data[at + 2] < 245) throw new Error(`${where}: the scan code's box is not white at ${x},${y}`)
    }
}

const FIXED_DATE = new Date('2026-12-02T12:00:00.000Z')
async function pdfDoc(title) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setAuthor('Seed Factory A (made-up test data)')
  doc.setProducer('owr-s2-pack s2.mjs')
  doc.setCreator('owr-s2-pack s2.mjs')
  doc.setCreationDate(FIXED_DATE)
  doc.setModificationDate(FIXED_DATE)
  return doc
}

/** A measurement page (P ui.js:216-223 sizePage: the typed measurements; the same made-up numbers on every suit, as P). */
async function measurementPdf(order, index) {
  const item = order.items[index]
  const pal = PAL[item.pal]
  const doc = await pdfDoc(`Measurements of ${lineLabel(item, index)}`)
  const page = doc.addPage([595.28, 841.89]) // A4 upright, points
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const ink = rgb(0.07, 0.09, 0.15)
  const quiet = rgb(0.29, 0.33, 0.39)
  const pale = rgb(0.61, 0.64, 0.69)
  page.drawText(ROUND4 ? `Measurements · ${lineLabel(item, index)}` : `${codeOf(order)} · Measurements · ${lineLabel(item, index)}`, { x: 50, y: 780, size: 17, font: bold, color: ink })
  page.drawText(order.subject, { x: 50, y: 758, size: 11, font, color: quiet })
  page.drawLine({ start: { x: 50, y: 745 }, end: { x: 545, y: 745 }, thickness: 1, color: rgb(0.9, 0.91, 0.92) })
  const rows = [['Chest', '104'], ['Waist', '88'], ['Hips', '100'], ['Inside leg', '82'], ['Arm', '64'], ['Height', '178'], ['Shoulder', '46'], ['Thigh', '58']]
  rows.forEach(([name, value], n) => {
    const y = 705 - n * 34
    page.drawText(name, { x: 50, y, size: 12, font, color: quiet })
    page.drawText(`${value} cm`, { x: 210, y, size: 13, font: bold, color: ink })
  })
  page.drawText([leatherWord(item), pal.no ? `No. ${pal.no}` : null].filter(Boolean).join('   ·   '), { x: 50, y: 400, size: 12, font, color: ink })
  page.drawText(FOOT_NOTE, { x: 50, y: 40, size: 8, font, color: pale })
  // The bottom-right box (USUAL_PLACE measurementShare) holds no text: every line above ends left of x = 300 or above it.
  return doc.save({ useObjectStreams: false })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function main() {
  await mkdir(OUT, { recursive: true })
  const rows = []
  const put = async (key, name, originalName, contentType, bytes, extra) => {
    await writeFile(join(OUT, name), bytes)
    rows.push({ key: ROUND4 ? `${key}:v2` : key, path: `${ROUND4 ? 's2-r4' : 's2'}/${name}`, originalName, contentType, sizeBytes: bytes.length, sha256: sha256(bytes), ...extra })
  }
  for (const order of ORDERS) {
    for (let index = 0; index < order.items.length; index++) {
      const item = order.items[index]
      const { w, h, svg } = designPageSvg(order, index)
      const png = await sharp(Buffer.from(svg), { density: 144 }).resize(w * 2, h * 2).flatten({ background: '#ffffff' }).png({ compressionLevel: 9 }).toBuffer()
      await assertClear(png, 2, designBox(w, h), `page:${order.id}:${index + 1}`)
      if (item.page === 'portrait') {
        const jpeg = await sharp(png).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer()
        await put(`page:${order.id}:${index + 1}`, `page-${order.id}-${index + 1}.jpg`, mockName(order, index), 'image/jpeg', jpeg, { px: { width: w * 2, height: h * 2 } })
      } else {
        const doc = await pdfDoc(ROUND4 ? `${lineLabel(item, index)} · design page` : `${codeOf(order)} · ${lineLabel(item, index)} · design page`)
        const image = await doc.embedPng(png)
        const page = doc.addPage([841.89, 595.28]) // A4 across, points
        page.drawImage(image, { x: 0, y: 0, width: 841.89, height: 595.28 })
        const bytes = Buffer.from(await doc.save({ useObjectStreams: false }))
        await put(`page:${order.id}:${index + 1}`, `page-${order.id}-${index + 1}.pdf`, mockName(order, index), 'application/pdf', bytes, { pages: 1 })
      }
      if (item.size === 'Made to measure') {
        const bytes = Buffer.from(await measurementPdf(order, index))
        await put(`meas:${order.id}:${index + 1}`, `meas-${order.id}-${index + 1}.pdf`, measureName(order, index), 'application/pdf', bytes, { pages: 1 })
      }
    }
  }
  for (const copy of ROUND4 ? [] : COPIES) {
    const source = rows.find((row) => row.key === copy.of)
    if (!source) throw new Error(`no ${copy.of} to copy`)
    rows.push({ ...source, key: copy.key })
  }
  await writeFile(join(FILES, ROUND4 ? 'manifest-s2-r4.json' : 'manifest-s2.json'), `${JSON.stringify(rows, null, 2)}\n`)
  const files = rows.filter((row) => !COPIES.some((copy) => copy.key === row.key)) // a copy row shares its source's bytes
  const total = files.reduce((sum, row) => sum + row.sizeBytes, 0)
  const count = (prefix, type) => files.filter((row) => row.key.startsWith(prefix) && row.contentType === type).length
  console.log(`s2${ROUND4 ? ' round 4 (v2, no office series)' : ''}: ${count('page:', 'application/pdf')} design PDF + ${count('page:', 'image/jpeg')} JPG + ${count('meas:', 'application/pdf')} measurement PDF (+ ${ROUND4 ? 0 : COPIES.length} copy row) · ${(total / 1024 / 1024).toFixed(2)} MB`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main()
