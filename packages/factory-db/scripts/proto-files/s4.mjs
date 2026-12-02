/**
 * The data pack's product pictures (design/data-like-prototype-2026-12-02 BUILD-BRIEF step 2, S4) — the prototype's own garment drawings,
 * rendered ONCE to PNG and committed: 11 palettes × FRONT / BACK = 22 pictures of 900 × 1200 (3:4), on the prototype's picture background
 * (--pic-bg #e9edf2), the garment at 86 % of the height, and a small "Made-up test data" line at the foot (BUILD-BRIEF rule 8).
 *
 *   node packages/factory-db/scripts/proto-files/s4.mjs      writes seed-proto/files/s4/<palette>-<front|back>.png + seed-proto/files/manifest-s4.json
 *
 * The drawing and the palettes are the prototype's WORD FOR WORD (design/order-workflow-2026-11-25/prototype/js/core.js:132-176 `garmentSVG`,
 * :186-200 `PAL`), copied by a script, with two changes only: both are exported (S2's design pages import them: one drawing, never two),
 * and each call's clipPath id is unique (an optional `idSuffix` too), so two garments on one page never share a clip.
 * Importing this module writes nothing: the run is behind the "run directly" check at the end. sharp: the copy in the root node_modules.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// ---- the prototype's drawing (core.js:132-176), word for word but `export` and the unique id ----------------------------------------
let PIC_SEQ = 0;
const SUIT_D = 'M51 9Q60 13 69 9L85 16Q93 19 96 27L108 78Q109 84 104 85L98 86Q94 86 93 81L85 46L83 82Q88 100 85 150Q85 154 81 154L68 154Q64 154 64 150L60 104L56 150Q56 154 52 154L39 154Q35 154 35 150Q32 100 37 82L35 46L27 81Q26 86 22 86L16 85Q11 84 12 78L24 27Q27 19 35 16Z';
const JACKET_D = 'M47 22Q60 28 73 22L93 31Q102 35 105 45L115 110Q116 116 110 117L102 118Q97 118 96 112L89 68L89 132Q89 138 83 138L37 138Q31 138 31 132L31 68L24 112Q23 118 18 118L10 117Q4 116 5 110L15 45Q18 35 27 31Z';
const TEE_D = 'M44 26Q60 36 76 26L101 36L115 62L99 72L90 60L90 138L30 138L30 60L21 72L5 62L19 36Z';
const GLOVE_D = 'M14 96L14 58Q6 50 8 40L11 24Q12 18 17 19Q21 20 21 26L21 14Q21 8 26 8Q31 8 31 14L31 10Q31 4 36 4Q41 4 41 10L41 14Q41 9 46 9Q51 9 51 15L51 30Q52 24 56 25Q60 26 59 32L55 60Q54 68 46 72L46 96Z';
export function garmentSVG(pal, view = 'front', idSuffix){
  const id = 'gp' + (++PIC_SEQ) + (idSuffix ? '-' + idSuffix : ''), k = pal.kind || 'suit', B = pal.base, A = pal.a, C = pal.b, ink = 'rgba(8,12,20,.55)', dark = '#1b222c';
  const no = pal.no ? String(pal.no) : '';
  const wrap = (d, inner, vb = '0 0 120 160') => `<svg viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${pal.alt || 'Picture of the design'}"><defs><clipPath id="${id}"><path d="${d}"/></clipPath></defs><path d="${d}" fill="${B}"/><g clip-path="url(#${id})">${inner}</g><path d="${d}" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  if (k === 'text') return `<svg viewBox="0 0 120 160" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="An order as text"><rect x="22" y="24" width="76" height="104" rx="7" fill="#fff" stroke="${ink}" stroke-width="1.6"/><path d="M35 48h50M35 62h50M35 76h50M35 90h30" stroke="#94a3b8" stroke-width="4.5" stroke-linecap="round"/><circle cx="90" cy="120" r="17" fill="#1d4ed8"/><path d="M82 120h15M90 113l7 7-7 7" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  if (k === 'suit'){
    const front = `<polygon points="35,14 47,10 32,58 22,86 10,82 22,40" fill="${A}"/><polygon points="85,14 73,10 88,58 98,86 110,82 98,40" fill="${A}"/>
      <polygon points="48,10 72,10 67,44 60,54 53,44" fill="${C}"/><rect x="34" y="78" width="52" height="6" fill="${dark}"/>
      <polygon points="33,96 42,96 41,154 33,154" fill="${A}"/><polygon points="87,96 78,96 79,154 87,154" fill="${A}"/>
      <rect x="40" y="114" width="13" height="17" rx="4" fill="${dark}"/><rect x="67" y="114" width="13" height="17" rx="4" fill="${dark}"/>
      <rect x="43" y="117" width="7" height="11" rx="2.5" fill="#8b95a3"/><rect x="70" y="117" width="7" height="11" rx="2.5" fill="#8b95a3"/>
      <path d="M60 13V78" stroke="${dark}" stroke-width="1.4"/><polygon points="51,9 60,13 69,9 67,15 60,18 53,15" fill="${dark}"/>
      ${no ? `<text x="60" y="71" text-anchor="middle" font-weight="800" font-size="13" fill="${pal.ink || '#fff'}">${no}</text>` : ''}`;
    const back = `<polygon points="35,14 47,10 32,58 22,86 10,82 22,40" fill="${A}"/><polygon points="85,14 73,10 88,58 98,86 110,82 98,40" fill="${A}"/>
      <ellipse cx="60" cy="30" rx="9" ry="15" fill="${dark}"/><rect x="40" y="48" width="40" height="9" rx="2" fill="${C}"/>
      <rect x="34" y="78" width="52" height="6" fill="${dark}"/><polygon points="33,96 42,96 41,154 33,154" fill="${A}"/><polygon points="87,96 78,96 79,154 87,154" fill="${A}"/>
      ${no ? `<text x="60" y="74" text-anchor="middle" font-weight="800" font-size="15" fill="${pal.ink || '#fff'}">${no}</text>` : ''}`;
    return wrap(SUIT_D, view === 'back' ? back : front);
  }
  if (k === 'jacket' || k === 'hoodie'){
    const hood = k === 'hoodie' ? `<path d="M44 24Q60 2 76 24Q60 34 44 24Z" fill="${A}" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/>` : '';
    const inner = `<polygon points="27,31 47,22 40,52 18,62" fill="${A}"/><polygon points="93,31 73,22 80,52 102,62" fill="${A}"/>
      <rect x="31" y="76" width="58" height="11" fill="${C}"/><rect x="31" y="130" width="58" height="8" fill="${dark}"/>
      <rect x="3" y="108" width="24" height="10" fill="${dark}"/><rect x="93" y="108" width="24" height="10" fill="${dark}"/>
      ${k === 'hoodie' ? `<path d="M45 104h30l5 22H40z" fill="${A}" opacity=".85"/><path d="M55 30v20M65 30v20" stroke="${dark}" stroke-width="1.4"/>` : `<path d="M60 26V132" stroke="${dark}" stroke-width="1.4"/><polygon points="47,22 60,28 73,22 71,29 60,34 49,29" fill="${dark}"/>`}
      ${no ? `<text x="60" y="68" text-anchor="middle" font-weight="800" font-size="13" fill="${pal.ink || '#fff'}">${no}</text>` : ''}`;
    const svg = wrap(JACKET_D, inner);
    return hood ? svg.replace('<defs>', hood + '<defs>') : svg;
  }
  if (k === 'tee'){
    return wrap(TEE_D, `<polygon points="19,36 44,26 40,44 12,60" fill="${A}"/><polygon points="101,36 76,26 80,44 108,60" fill="${A}"/><rect x="30" y="74" width="60" height="14" fill="${C}"/><path d="M44 26Q60 36 76 26Q60 44 44 26Z" fill="${dark}"/>`);
  }
  if (k === 'part'){          /* a molded part (a knee slider): the wear face on the front, the hook-and-loop face on the back */
    const D = 'M30 38Q60 20 90 38Q106 80 93 122Q60 142 27 122Q14 80 30 38Z';
    return wrap(D, view === 'back' ? `<rect x="36" y="50" width="48" height="62" rx="9" fill="${C}"/><path d="M42 62h36M42 74h36M42 86h36M42 98h36" stroke="${dark}" stroke-width="2.4" stroke-linecap="round" opacity=".55"/>` : `<path d="M20 92Q60 112 100 92L102 112Q60 134 18 112Z" fill="${A}"/><path d="M40 52Q60 44 80 52" stroke="${C}" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="60" cy="74" r="9" fill="${C}"/>`);
  }
  /* gloves: a pair */
  const one = (tx, flip) => `<g transform="translate(${tx} 26) ${flip ? 'translate(60 0) scale(-1 1)' : ''}"><path d="${GLOVE_D}" fill="${B}"/><rect x="18" y="30" width="34" height="13" rx="5" fill="${A}"/><rect x="14" y="78" width="32" height="18" fill="${C}"/><path d="${GLOVE_D}" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linejoin="round"/></g>`;
  return `<svg viewBox="0 0 120 160" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${pal.alt || 'Picture of the design'}">${one(-2, false)}${one(62, true)}</svg>`;
}

// ---- the prototype's palettes (core.js:186-200), word for word but `export` -------------------------------------------------------
export const PAL = {
  redBlack:  { kind:'suit', base:'#15181d', a:'#d92d20', b:'#f4f5f7', no:27, ink:'#15181d' },
  blueWhite: { kind:'suit', base:'#f4f5f7', a:'#1d4ed8', b:'#0f1b33', no:8,  ink:'#fff' },
  neon:      { kind:'suit', base:'#101418', a:'#b7e628', b:'#3b4350', no:46, ink:'#fff' },
  orange:    { kind:'suit', base:'#f97316', a:'#101418', b:'#fff7ed', no:5,  ink:'#101418' },
  teal:      { kind:'suit', base:'#0f766e', a:'#f4f5f7', b:'#042f2e', no:19, ink:'#fff' },
  gold:      { kind:'suit', base:'#1f2937', a:'#eab308', b:'#f9fafb', no:3,  ink:'#1f2937' },
  jacketRed: { kind:'jacket', base:'#1b222c', a:'#be123c', b:'#e5e7eb' },
  jacketBlue:{ kind:'jacket', base:'#e5e7eb', a:'#1e40af', b:'#111827' },
  gloves:    { kind:'gloves', base:'#15181d', a:'#d92d20', b:'#4b5563' },
  hoodie:    { kind:'hoodie', base:'#334155', a:'#f59e0b', b:'#1e293b' },
  tee:       { kind:'tee', base:'#f8fafc', a:'#0ea5e9', b:'#0f172a' },
  slider:    { kind:'part', base:'#15181d', a:'#d92d20', b:'#e5e7eb', alt:'Picture of the molded part' },
  text:      { kind:'text', base:'#ffffff', a:'#94a3b8', b:'#e2e8f0', alt:'An order as text' },          /* an order that came as text: no picture yet */
};

// ---- the pack's pictures ------------------------------------------------------------------------------------------------------------

/** The 11 palettes the pack's products wear (the range, the customers' race suits, the molded knee slider). */
export const S4_PALETTES = Object.freeze(['jacketBlue', 'gloves', 'hoodie', 'tee', 'slider', 'redBlack', 'blueWhite', 'neon', 'orange', 'teal', 'gold'])
/** The two sides (StyleImage.view) and the drawing's own word for each. */
export const S4_SIDES = Object.freeze([{ view: 'FRONT', side: 'front' }, { view: 'BACK', side: 'back' }])
export const S4_PX = Object.freeze({ width: 900, height: 1200 })
const BACKGROUND = '#e9edf2'
const GARMENT_SHARE = 0.86

/**
 * The pack's products and the palette each wears (seed-proto/20-products.ts writes them): one StoredFile per product and side, so the
 * manifest has ONE row per product and side — `file:<product>:<FRONT|BACK>` (ctx.putFile's key = the manifest key = the file row's key)
 * — and products of one palette point at the same PNG (the range's touring and rain jackets, the two gloves, Apex's and Volta's
 * orange suits).
 */
export const S4_PRODUCTS = Object.freeze([
  ['suit-blueWhite', 'blueWhite'], ['suit-teal', 'teal'], ['suit-redBlack', 'redBlack'], ['suit-gold', 'gold'], ['suit-neon', 'neon'], ['suit-orange', 'orange'], ['suit-orange-volta', 'orange'],
  ['jacket-jacketBlue', 'jacketBlue'], ['jacket-rain', 'jacketBlue'], ['gloves', 'gloves'], ['gloves-2024', 'gloves'], ['hoodie', 'hoodie'], ['tee', 'tee'], ['slider', 'slider'],
])
/** The manifest key of a product's picture: `file:<product>:<FRONT|BACK>`. */
export const s4PictureKey = (product, view) => `file:${product}:${view}`
/** Its file name in seed-proto/files/s4/ and the name the picture carries. */
export const s4FileName = (palette, view) => `${palette}-${view.toLowerCase()}.png`

/** One picture as an SVG page of 900 × 1200: the background, the garment centred at 86 % of the height, the made-up line at the foot. */
export function s4PictureSvg(palette, view) {
  const pal = PAL[palette]
  if (!pal) throw new Error(`no palette ${palette}`)
  const side = view === 'BACK' ? 'back' : 'front'
  const { width, height } = S4_PX
  const h = Math.round(height * GARMENT_SHARE)
  const w = Math.round((h * 120) / 160)
  const garment = garmentSVG(pal, side, `${palette}-${side}`).replace('<svg ', `<svg x="${Math.round((width - w) / 2)}" y="${Math.round((height - h) / 2) - 20}" width="${w}" height="${h}" `)
  const foot = `<text x="${width / 2}" y="${height - 28}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="22" fill="#64748b">Made-up test data · ${view === 'BACK' ? 'Back' : 'Front'}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${BACKGROUND}"/>${garment}${foot}</svg>`
}

async function run() {
  const { default: sharp } = await import('sharp')
  const here = dirname(fileURLToPath(import.meta.url))
  const root = join(here, '..', '..', 'seed-proto', 'files')
  const out = join(root, 's4')
  mkdirSync(out, { recursive: true })
  const made = new Map()
  for (const palette of S4_PALETTES) {
    for (const { view } of S4_SIDES) {
      const png = await sharp(Buffer.from(s4PictureSvg(palette, view))).png({ compressionLevel: 9, palette: false }).toBuffer()
      const meta = await sharp(png).metadata()
      if (meta.width !== S4_PX.width || meta.height !== S4_PX.height) throw new Error(`${palette} ${view}: ${meta.width} × ${meta.height}`)
      const name = s4FileName(palette, view)
      const path = join(out, name)
      writeFileSync(path, png)
      made.set(`${palette}:${view}`, { path: relative(root, path), sizeBytes: png.length, sha256: createHash('sha256').update(png).digest('hex') })
      console.log(`${name.padEnd(22)} ${png.length} bytes`)
    }
  }
  const rows = S4_PRODUCTS.flatMap(([product, palette]) =>
    S4_SIDES.map(({ view }) => {
      const png = made.get(`${palette}:${view}`)
      if (!png) throw new Error(`${product}: no picture of palette ${palette}`)
      return { key: s4PictureKey(product, view), path: png.path, originalName: `${product}-${view.toLowerCase()}.png`, contentType: 'image/png', sizeBytes: png.sizeBytes, sha256: png.sha256, px: { width: S4_PX.width, height: S4_PX.height } }
    }),
  )
  writeFileSync(join(root, 'manifest-s4.json'), `${JSON.stringify(rows, null, 2)}\n`)
  console.log(`${made.size} PNG · ${rows.length} manifest rows (one per product and side) · manifest-s4.json`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run()
