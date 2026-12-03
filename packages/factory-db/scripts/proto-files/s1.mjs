#!/usr/bin/env node
/**
 * proto-files/s1.mjs — the CHAT's made-up files of the data pack (design/data-like-prototype-2026-12-02 BUILD-BRIEF § 1, step 2, S1).
 * Run ONCE and COMMIT the output; never by hand:
 *
 *   node packages/factory-db/scripts/proto-files/s1.mjs
 *
 * Writes packages/factory-db/seed-proto/files/s1/* and packages/factory-db/seed-proto/files/manifest-s1.json — one row per file:
 * { key, path, originalName, contentType, sizeBytes, sha256, px | pages | durationSeconds }. The pack's file rows take sha256 and size
 * from the manifest; `seed:proto-files` refuses bytes that do not match.
 *
 * The prototype (design/order-workflow-2026-11-25/prototype/js/core.js:294-320) and what each file is:
 *   voice:0104-petra   9 s  Petra's floor voice note on 0104 (S5's 40-floor writes its row on the work order)
 *   voice:t2-dina     11 s  Dina's voice message in the group "Leather samples for 2027"
 *   voice:tf-stan      6 s  Stan's voice message in "Floor · everybody" — UNUSED while the floor chat is off (law)
 *   xlsx:0107-sizes        Sizes-race-suits-2027.xlsx, "48 KB" (Bianca, 0107)
 *   pdf:t2-leather         Leather-samples-2027.pdf, "1.2 MB" (Sam, the leather group)
 *   pdf:t5-airbag          Airbag-suit-spec.pdf, "640 KB" (Sam, the airbag group)
 *   photo:0107-dina        the design of suit 3 (blueWhite suit, front)
 *   photo:0104-sam         "The print is done" (teal suit, front)
 *   photo:t5-bianca        "Our first idea for the colours" (blueWhite suit, front)
 * The sizes the prototype's bubbles say are met exactly as the app words them (1024 steps, one decimal): a file is padded until it is.
 * Voice: macOS `say` (made-up words) → ffmpeg libopus WebM, padded to the whole length; durationSeconds = that length (1–120, the DB
 * CHECK). Every file says "made-up test data" (rule 8). Tools: say, ffmpeg, ffprobe, sharp, pdf-lib, exceljs.
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import ExcelJS from 'exceljs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'seed-proto', 'files', 's1')
const MANIFEST = join(ROOT, 'seed-proto', 'files', 'manifest-s1.json')
const MADE_UP = 'Made-up test data — no real company, person or order.'
mkdirSync(OUT, { recursive: true })

// ---- the prototype's suit, front view (core.js:133 SUIT_D, :141-150 the suit's front, :186-200 PAL) — kept shape for shape -----
const SUIT_D = 'M51 9Q60 13 69 9L85 16Q93 19 96 27L108 78Q109 84 104 85L98 86Q94 86 93 81L85 46L83 82Q88 100 85 150Q85 154 81 154L68 154Q64 154 64 150L60 104L56 150Q56 154 52 154L39 154Q35 154 35 150Q32 100 37 82L35 46L27 81Q26 86 22 86L16 85Q11 84 12 78L24 27Q27 19 35 16Z'
const PAL = {
  blueWhite: { base: '#f4f5f7', a: '#1d4ed8', b: '#0f1b33', no: 8, ink: '#fff' },
  teal: { base: '#0f766e', a: '#f4f5f7', b: '#042f2e', no: 19, ink: '#fff' },
}
const BACKGROUND = '#e9edf2' // the seed's picture ground (scripts/seed-pictures.mjs:30)
function suitFront(pal, id) {
  const B = pal.base, A = pal.a, C = pal.b, ink = 'rgba(8,12,20,.55)', dark = '#1b222c'
  const front = `<polygon points="35,14 47,10 32,58 22,86 10,82 22,40" fill="${A}"/><polygon points="85,14 73,10 88,58 98,86 110,82 98,40" fill="${A}"/>
      <polygon points="48,10 72,10 67,44 60,54 53,44" fill="${C}"/><rect x="34" y="78" width="52" height="6" fill="${dark}"/>
      <polygon points="33,96 42,96 41,154 33,154" fill="${A}"/><polygon points="87,96 78,96 79,154 87,154" fill="${A}"/>
      <rect x="40" y="114" width="13" height="17" rx="4" fill="${dark}"/><rect x="67" y="114" width="13" height="17" rx="4" fill="${dark}"/>
      <rect x="43" y="117" width="7" height="11" rx="2.5" fill="#8b95a3"/><rect x="70" y="117" width="7" height="11" rx="2.5" fill="#8b95a3"/>
      <path d="M60 13V78" stroke="${dark}" stroke-width="1.4"/><polygon points="51,9 60,13 69,9 67,15 60,18 53,15" fill="${dark}"/>
      <text x="60" y="71" text-anchor="middle" font-weight="800" font-size="13" font-family="Helvetica, Arial, sans-serif" fill="${pal.ink}">${pal.no}</text>`
  return `<clipPath id="${id}"><path d="${SUIT_D}"/></clipPath><path d="${SUIT_D}" fill="${B}"/><g clip-path="url(#${id})">${front}</g><path d="${SUIT_D}" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/>`
}

/** A chat photo: the suit's front on the prototype's ground, 900 × 1200 (3:4), the made-up line at the foot. */
async function photo(pal, caption) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200"><rect width="900" height="1200" fill="${BACKGROUND}"/>
    <g transform="translate(150 120) scale(5)">${suitFront(pal, 'suit')}</g>
    <text x="450" y="1150" text-anchor="middle" font-size="26" font-family="Helvetica, Arial, sans-serif" fill="#5b6675">${caption} · ${MADE_UP}</text></svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 86, chromaSubsampling: '4:4:4' }).toBuffer()
}

/** A texture the PDFs carry (pixels that do not pack small, so a page reaches the prototype's size). */
async function texture(seed, width, height) {
  const data = Buffer.alloc(width * height * 3)
  let h = seed >>> 0
  for (let i = 0; i < data.length; i += 3) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5
    const n = (h >>> 0) % 48
    data[i] = 92 + n; data[i + 1] = 58 + (n >> 1); data[i + 2] = 34 + (n >> 2) // a leather brown with grain
  }
  return sharp(data, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer()
}

// ---- the size the app says (FileViewer sizeWords / the bubble: 1024 steps, one decimal) -------------------------------------
const wordsOf = (bytes) => {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes, unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1 }
  return `${new Intl.NumberFormat('en-GB', { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`
}
/** Makes `build(pad)` grow by `pad` until its size says `want` (P's words); the smallest pad that does. */
async function sized(want, build) {
  let low = 0, high = 4_000_000
  const at0 = await build(0)
  if (wordsOf(at0.length) === want) return at0
  while (low < high) {
    const mid = (low + high) >> 1
    const made = await build(mid)
    const words = wordsOf(made.length)
    if (words === want) return made
    // The size grows with the pad: too small → more pad.
    if (made.length < targetBytes(want)) low = mid + 1
    else high = mid
  }
  const made = await build(low)
  if (wordsOf(made.length) !== want) throw new Error(`no pad gives "${want}" (got "${wordsOf(made.length)}")`)
  return made
}
const targetBytes = (want) => {
  const [n, unit] = want.split(' ')
  return Number(n) * (unit === 'MB' ? 1024 * 1024 : unit === 'KB' ? 1024 : 1)
}
const padText = (n, seed = 0) => {
  let h = (2166136261 ^ Math.imul(seed + 1, 16777619)) | 1, out = ''
  for (let i = 0; i < n; i++) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; out += 'abcdefghijklmnopqrstuvwxyz0123456789'[(h >>> 0) % 36] }
  return out
}

// ---- the files ----------------------------------------------------------------------------------------------------------
async function sizesXlsx(pad) {
  const book = new ExcelJS.Workbook()
  book.creator = 'Seed Racing (made-up)'
  book.created = new Date('2026-11-24T09:00:00Z')
  book.modified = new Date('2026-11-24T09:00:00Z')
  const sheet = book.addWorksheet('Sizes')
  sheet.addRow(['Race suits 2027 — sizes per rider', MADE_UP])
  sheet.addRow([])
  sheet.addRow(['Rider', 'Suit', 'Size', 'Chest cm', 'Waist cm', 'Hip cm', 'Inside leg cm', 'Arm cm', 'Height cm'])
  const rows = [[1, 'Suit 1', 50, 98, 84, 98, 82, 63, 178], [2, 'Suit 2', 52, 102, 88, 101, 84, 64, 182], [3, 'Suit 3', 'made to measure', '', '', '', '', '', ''], [4, 'Suit 4', 48, 94, 80, 95, 80, 61, 172], [5, 'Suit 5', 54, 106, 92, 104, 85, 65, 185], [6, 'Suit 6', 50, 99, 85, 99, 81, 63, 177], [7, 'Suit 7', 52, 101, 87, 100, 83, 64, 180], [8, 'Suit 8', 50, 97, 83, 97, 82, 62, 176]]
  for (const row of rows) sheet.addRow(row)
  sheet.getRow(3).font = { bold: true }
  sheet.columns.forEach((column) => { column.width = 14 })
  if (pad > 0) {
    const notes = book.addWorksheet('Notes')
    notes.addRow([MADE_UP])
    // Each row its own text: the same text twice is kept once (the shared strings), so the file would not grow.
    for (let i = 0; i * 32_000 < pad; i++) notes.addRow([padText(Math.min(32_000, pad - i * 32_000), i)])
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}

async function pdf(title, lines, art, pad) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setAuthor('Seed Factory A (made-up)')
  doc.setSubject(MADE_UP)
  doc.setCreationDate(new Date('2026-11-24T09:00:00Z'))
  doc.setModificationDate(new Date('2026-11-24T09:00:00Z'))
  doc.setProducer('proto-files/s1.mjs')
  doc.setCreator('proto-files/s1.mjs')
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const page = doc.addPage([595.28, 841.89]) // A4 upright
  page.drawText(title, { x: 48, y: 780, size: 22, font: bold, color: rgb(0.06, 0.09, 0.14) })
  page.drawText(MADE_UP, { x: 48, y: 756, size: 10, font, color: rgb(0.36, 0.4, 0.46) })
  let y = 720
  for (const line of lines) {
    page.drawText(line, { x: 48, y, size: 12, font, color: rgb(0.12, 0.16, 0.22) })
    y -= 20
  }
  const image = await doc.embedPng(art)
  const width = 499, height = (image.height / image.width) * width
  page.drawImage(image, { x: 48, y: Math.max(48, y - 20 - height), width, height: Math.min(height, y - 68) })
  if (pad > 0) doc.setKeywords([padText(pad)])
  return Buffer.from(await doc.save({ useObjectStreams: false }))
}

function voice(words, seconds) {
  const dir = mkdtempSync(join(tmpdir(), 'proto-voice-'))
  try {
    const aiff = join(dir, 'v.aiff'), webm = join(dir, 'v.webm')
    const said = spawnSync('say', ['-r', '165', '-o', aiff, words])
    if (said.status !== 0) throw new Error(`say: ${said.stderr}`)
    const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', aiff, '-af', `apad=whole_dur=${seconds}`, '-t', String(seconds), '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '24k', '-map_metadata', '-1', '-fflags', '+bitexact', webm])
    if (made.status !== 0) throw new Error(`ffmpeg: ${made.stderr}`)
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', webm])
    const length = Number(String(probe.stdout).trim())
    if (!Number.isFinite(length) || Math.round(length) !== seconds) throw new Error(`voice ${seconds} s: ffprobe says ${length}`)
    return { bytes: readFileSync(webm), durationSeconds: seconds }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---- make, write, list ---------------------------------------------------------------------------------------------------
const rows = []
const put = (key, originalName, contentType, bytes, extra) => {
  writeFileSync(join(OUT, originalName), bytes)
  rows.push({ key, path: `s1/${originalName}`, originalName, contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...extra })
  console.log(`${key.padEnd(18)} ${originalName.padEnd(30)} ${wordsOf(bytes.length).padStart(8)}`)
}

for (const [key, name, words, seconds] of [
  ['voice:0104-petra', 'Voice-0104-petra.webm', 'Test voice note. Basket B four zero five. The logo is not on the chest yet.', 9],
  ['voice:t2-dina', 'Voice-leather-dina.webm', 'Test voice note. The two kangaroo samples are ready. I send the photos of the colours this afternoon.', 11],
  ['voice:tf-stan', 'Voice-floor-stan.webm', 'Test voice note. Stitching is late today.', 6],
]) {
  const made = voice(words, seconds)
  put(key, name, 'audio/webm', made.bytes, { durationSeconds: made.durationSeconds })
}

put('xlsx:0107-sizes', 'Sizes-race-suits-2027.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', await sized('48 KB', sizesXlsx), {})

const leather = await texture(20271, 900, 520)
put('pdf:t2-leather', 'Leather-samples-2027.pdf', 'application/pdf', await sized('1.2 MB', (pad) => pdf('Leather samples 2027', ['Two kangaroo samples for next season, cut 30 × 40 cm.', 'Colours: black, ice white. Thickness 1.1–1.3 mm.', 'Leave on Friday with the Milan box.'], leather, pad)), { pages: 1 })

const airbag = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="${BACKGROUND}"/><g transform="translate(60 40) scale(4)">${suitFront(PAL.blueWhite, 'airbag')}</g></svg>`)).png().toBuffer()
put('pdf:t5-airbag', 'Airbag-suit-spec.pdf', 'application/pdf', await sized('640 KB', (pad) => pdf('Airbag suit 2028 — first spec', ['New model 2028: a one-piece suit with an airbag in the back hump.', 'First sample to test in January.', 'Leather 1.2 mm; stretch panels at the knees and the back.'], airbag, pad)), { pages: 1 })

put('photo:0107-dina', 'Suit-3-design.jpg', 'image/jpeg', await photo(PAL.blueWhite, 'Suit 3 — the design'), { px: { width: 900, height: 1200 } })
put('photo:0104-sam', 'Print-done-0104.jpg', 'image/jpeg', await photo(PAL.teal, 'The print is done'), { px: { width: 900, height: 1200 } })
put('photo:t5-bianca', 'Airbag-colours-idea.jpg', 'image/jpeg', await photo(PAL.blueWhite, 'Our first idea for the colours'), { px: { width: 900, height: 1200 } })

writeFileSync(MANIFEST, `${JSON.stringify(rows, null, 2)}\n`)
console.log(`manifest-s1.json: ${rows.length} files, ${wordsOf(rows.reduce((sum, row) => sum + row.sizeBytes, 0))} in all`)
