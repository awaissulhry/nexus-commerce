#!/usr/bin/env node
/**
 * Writes packages/factory-db/src/seed-pictures.ts: the small garment pictures the seed's JPEG files show (owb-lead-pics).
 *
 * The order workflow's prototype draws every product as a flat garment (design/order-workflow-2026-11-25 prototype/js/core.js,
 * garmentSVG with its PAL palettes). The seed's JPEG files were a flat 32 × 32 grey square, so the portal Home cards and the
 * order pictures on a test server showed grey tiles. This draws the same garments (front view, the same shapes and colours)
 * on the prototype's picture background (--pic-bg #e9edf2), at 86 % of a square's height as the prototype's `.pic` box shows
 * them, and renders each ONCE to a small baseline JPEG with `sharp`.
 *
 *   run       node packages/factory-db/scripts/seed-pictures.mjs   (from the repository root; only when a picture changes)
 *   sharp     the copy in the root node_modules (a dependency of apps/api); nothing at build, test or seed time needs it:
 *             the pictures are written into the TypeScript file as base64, so the seed and the bundled factory API never read
 *             an image file from disk
 *   bytes     SOI, a JFIF APP0 (libvips writes none; seed-files.ts puts its COM segment after it), then only DQT, SOF0
 *             (baseline), DHT, DRI, SOS with its scan and EOI of sharp's output; each picture has to fit
 *             a 4096-byte seed row with the label seed-files.ts writes in a COM segment, so the quality is the highest of
 *             90 … 50 that keeps the picture at or under BUDGET bytes
 */
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'seed-pictures.ts')
/** The square's side in pixels. */
const SIDE = 160
/** The most bytes one picture may take: a 4096-byte row less its COM segment (4 bytes and a 46-character label), with room. */
const BUDGET = 3900
const BACKGROUND = '#e9edf2'

// ---- the prototype's drawing (core.js garmentSVG, front view), kept shape for shape --------------------------------------
const SUIT_D = 'M51 9Q60 13 69 9L85 16Q93 19 96 27L108 78Q109 84 104 85L98 86Q94 86 93 81L85 46L83 82Q88 100 85 150Q85 154 81 154L68 154Q64 154 64 150L60 104L56 150Q56 154 52 154L39 154Q35 154 35 150Q32 100 37 82L35 46L27 81Q26 86 22 86L16 85Q11 84 12 78L24 27Q27 19 35 16Z'
const JACKET_D = 'M47 22Q60 28 73 22L93 31Q102 35 105 45L115 110Q116 116 110 117L102 118Q97 118 96 112L89 68L89 132Q89 138 83 138L37 138Q31 138 31 132L31 68L24 112Q23 118 18 118L10 117Q4 116 5 110L15 45Q18 35 27 31Z'
const GLOVE_D = 'M14 96L14 58Q6 50 8 40L11 24Q12 18 17 19Q21 20 21 26L21 14Q21 8 26 8Q31 8 31 14L31 10Q31 4 36 4Q41 4 41 10L41 14Q41 9 46 9Q51 9 51 15L51 30Q52 24 56 25Q60 26 59 32L55 60Q54 68 46 72L46 96Z'
const INK = 'rgba(8,12,20,.55)'
const DARK = '#1b222c'

/** The garment's own 120 × 160 drawing (the prototype's viewBox). */
function garment(pal) {
  const { kind, base: B, a: A, b: C } = pal
  const no = pal.no ? String(pal.no) : ''
  const number = (y) => (no ? `<text x="60" y="${y}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="13" fill="${pal.ink || '#fff'}">${no}</text>` : '')
  const wrap = (d, inner) => `<defs><clipPath id="g"><path d="${d}"/></clipPath></defs><path d="${d}" fill="${B}"/><g clip-path="url(#g)">${inner}</g><path d="${d}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`
  if (kind === 'suit') {
    return wrap(
      SUIT_D,
      `<polygon points="35,14 47,10 32,58 22,86 10,82 22,40" fill="${A}"/><polygon points="85,14 73,10 88,58 98,86 110,82 98,40" fill="${A}"/>` +
        `<polygon points="48,10 72,10 67,44 60,54 53,44" fill="${C}"/><rect x="34" y="78" width="52" height="6" fill="${DARK}"/>` +
        `<polygon points="33,96 42,96 41,154 33,154" fill="${A}"/><polygon points="87,96 78,96 79,154 87,154" fill="${A}"/>` +
        `<rect x="40" y="114" width="13" height="17" rx="4" fill="${DARK}"/><rect x="67" y="114" width="13" height="17" rx="4" fill="${DARK}"/>` +
        `<rect x="43" y="117" width="7" height="11" rx="2.5" fill="#8b95a3"/><rect x="70" y="117" width="7" height="11" rx="2.5" fill="#8b95a3"/>` +
        `<path d="M60 13V78" stroke="${DARK}" stroke-width="1.4"/><polygon points="51,9 60,13 69,9 67,15 60,18 53,15" fill="${DARK}"/>${number(71)}`,
    )
  }
  if (kind === 'jacket' || kind === 'hoodie') {
    const hood = kind === 'hoodie' ? `<path d="M44 24Q60 2 76 24Q60 34 44 24Z" fill="${A}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>` : ''
    const inner =
      `<polygon points="27,31 47,22 40,52 18,62" fill="${A}"/><polygon points="93,31 73,22 80,52 102,62" fill="${A}"/>` +
      `<rect x="31" y="76" width="58" height="11" fill="${C}"/><rect x="31" y="130" width="58" height="8" fill="${DARK}"/>` +
      `<rect x="3" y="108" width="24" height="10" fill="${DARK}"/><rect x="93" y="108" width="24" height="10" fill="${DARK}"/>` +
      (kind === 'hoodie'
        ? `<path d="M45 104h30l5 22H40z" fill="${A}" opacity=".85"/><path d="M55 30v20M65 30v20" stroke="${DARK}" stroke-width="1.4"/>`
        : `<path d="M60 26V132" stroke="${DARK}" stroke-width="1.4"/><polygon points="47,22 60,28 73,22 71,29 60,34 49,29" fill="${DARK}"/>`) +
      number(68)
    return hood + wrap(JACKET_D, inner)
  }
  // gloves: a pair
  const one = (tx, flip) =>
    `<g transform="translate(${tx} 26) ${flip ? 'translate(60 0) scale(-1 1)' : ''}"><path d="${GLOVE_D}" fill="${B}"/><rect x="18" y="30" width="34" height="13" rx="5" fill="${A}"/><rect x="14" y="78" width="32" height="18" fill="${C}"/><path d="${GLOVE_D}" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/></g>`
  return one(-2, false) + one(62, true)
}

/** The prototype's `.pic` box: the 120 × 160 drawing at 86 % of the box, centred, on --pic-bg. */
function square(pal) {
  const height = SIDE * 0.86
  const width = (height * 120) / 160
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIDE}" height="${SIDE}" viewBox="0 0 ${SIDE} ${SIDE}">` +
    `<rect width="${SIDE}" height="${SIDE}" fill="${BACKGROUND}"/>` +
    `<svg x="${(SIDE - width) / 2}" y="${(SIDE - height) / 2}" width="${width}" height="${height}" viewBox="0 0 120 160">${garment(pal)}</svg></svg>`
  )
}

// ---- which garments: the prototype's palettes (PAL), the colour words a file name may carry --------------------------------
// The order matters only where a name has no colour word (seed-files.ts then picks by the name's hash within the kind): it is
// chosen so the seed's two styles, 'Seed JKT-01 black.jpg' and 'Seed JKT-02.jpg', show two different jackets.
const PICTURES = [
  { key: 'suitRedBlack', colours: ['red', 'black'], pal: { kind: 'suit', base: '#15181d', a: '#d92d20', b: '#f4f5f7', no: 27, ink: '#15181d' } },
  { key: 'suitBlueWhite', colours: ['blue', 'white'], pal: { kind: 'suit', base: '#f4f5f7', a: '#1d4ed8', b: '#0f1b33', no: 8, ink: '#fff' } },
  { key: 'suitOrange', colours: ['orange'], pal: { kind: 'suit', base: '#f97316', a: '#101418', b: '#fff7ed', no: 5, ink: '#101418' } },
  { key: 'suitTeal', colours: ['teal', 'green'], pal: { kind: 'suit', base: '#0f766e', a: '#f4f5f7', b: '#042f2e', no: 19, ink: '#fff' } },
  { key: 'jacketBlue', colours: ['blue', 'white', 'grey'], pal: { kind: 'jacket', base: '#e5e7eb', a: '#1e40af', b: '#111827' } },
  { key: 'jacketRed', colours: ['red', 'black'], pal: { kind: 'jacket', base: '#1b222c', a: '#be123c', b: '#e5e7eb' } },
  { key: 'gloves', colours: ['black', 'red'], pal: { kind: 'gloves', base: '#15181d', a: '#d92d20', b: '#4b5563' } },
  { key: 'hoodie', colours: ['grey', 'orange', 'yellow'], pal: { kind: 'hoodie', base: '#334155', a: '#f59e0b', b: '#1e293b' } },
]

/** JFIF 1.02, no units, a 1:1 pixel aspect, no thumbnail. */
const JFIF = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])

/** The start marker, a JFIF APP0, then only the segments a baseline picture needs (no EXIF, ICC or comment); refuses anything else. */
function bare(jpeg, key) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error(`${key}: no start marker`)
  const kept = [jpeg.subarray(0, 2), JFIF]
  let at = 2
  for (;;) {
    if (jpeg[at] !== 0xff) throw new Error(`${key}: no marker at ${at}`)
    const marker = jpeg[at + 1]
    const length = jpeg.readUInt16BE(at + 2)
    if (marker === 0xc2 || marker === 0xc1) throw new Error(`${key}: not a baseline picture`)
    if (marker === 0xda) {
      kept.push(jpeg.subarray(at))
      break
    }
    if (marker === 0xdb || marker === 0xc0 || marker === 0xc4 || marker === 0xdd) kept.push(jpeg.subarray(at, at + 2 + length))
    at += 2 + length
  }
  const out = Buffer.concat(kept)
  if (out[out.length - 2] !== 0xff || out[out.length - 1] !== 0xd9) throw new Error(`${key}: no end marker`)
  return out
}

const rows = []
for (const picture of PICTURES) {
  const svg = Buffer.from(square(picture.pal))
  let made = null
  for (let quality = 90; quality >= 50 && !made; quality -= 2) {
    const jpeg = bare(await sharp(svg).flatten({ background: BACKGROUND }).jpeg({ quality, chromaSubsampling: '4:4:4', optimiseCoding: true, progressive: false, mozjpeg: false }).toBuffer(), picture.key)
    if (jpeg.length <= BUDGET) made = { jpeg, quality }
  }
  if (!made) throw new Error(`${picture.key}: no quality from 90 to 50 keeps it under ${BUDGET} bytes`)
  console.log(`${picture.key.padEnd(14)} ${SIDE} × ${SIDE}  quality ${made.quality}  ${made.jpeg.length} bytes`)
  rows.push({ ...picture, quality: made.quality, base64: made.jpeg.toString('base64') })
}

const ts = `/**
 * The small garment pictures the seed's JPEG files show (owb-lead-pics). WRITTEN BY packages/factory-db/scripts/seed-pictures.mjs:
 * change a picture there and run it again (node packages/factory-db/scripts/seed-pictures.mjs), never by hand.
 *
 * Each is a ${SIDE} × ${SIDE} baseline JPEG (JFIF, no EXIF, no comment) of a garment as the order workflow's prototype draws it
 * (prototype/js/core.js garmentSVG, front view, its PAL palettes) on the prototype's picture background, small enough
 * (at most ${BUDGET} bytes) for a 4096-byte seed row. seed-files.ts picks one per file from the file's name.
 */

export type SeedPictureKind = 'suit' | 'jacket' | 'gloves' | 'hoodie'

export interface SeedPicture {
  readonly key: string
  readonly kind: SeedPictureKind
  /** The colour words of a file name that pick this picture (lower case, English). */
  readonly colours: readonly string[]
  /** The JPEG, base64. */
  readonly jpeg: string
}

export const SEED_PICTURES: readonly SeedPicture[] = Object.freeze([
${rows.map((row) => `  { key: '${row.key}', kind: '${row.pal.kind}', colours: [${row.colours.map((c) => `'${c}'`).join(', ')}], jpeg: '${row.base64}' },`).join('\n')}
])
`
writeFileSync(OUT, ts)
console.log(`wrote ${OUT}`)
