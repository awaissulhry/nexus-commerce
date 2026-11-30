#!/usr/bin/env node
/**
 * Writes packages/factory-db/src/seed-font.ts: the Inter that the seed's PDF files embed (owr-s3-7b).
 *
 * The seed's PDF files named plain Helvetica and embedded no font, so a PDF viewer drew them in its own Helvetica or Arial (the
 * portal Documents preview of the seed certificate and test report). Every factory API PDF prints in Inter, the design-system
 * font (apps/factory-api/src/platform/documents/fonts.ts). This makes ONE small Inter for the seed's pages, once, from the API's
 * own file, and writes it into the TypeScript file, so seed-files.ts embeds the same bytes on every machine and reads no file.
 *
 *   run       node packages/factory-db/scripts/seed-font.mjs   (from anywhere; only when the source font changes)
 *   source    apps/factory-api/assets/fonts/Inter-Regular.ttf (Inter 4.1, SIL Open Font License 1.1; its licence beside it)
 *   glyphs    .notdef and U+0020–U+007E: every character seed-files.ts writes on a page (its ascii() turns the rest into "?"),
 *             with the parts of a composite glyph
 *   kept      glyf, loca (long), hmtx, hhea, maxp, head, OS/2, post (format 3: no glyph names), cmap (3,1 format 4 for those
 *             characters), name (the source's copyright, family, version and licence lines; nameID 3 says it is the seed's subset)
 *   dropped   the hinting (fpgm, prep, cvt, gasp and each glyph's instructions) and the layout tables (GDEF, GPOS, GSUB): a
 *             seed page shows two lines of text, no kerning
 *   packed    zlib deflate, level 9: the bytes a PDF FlateDecode stream holds as they are (seed-files.ts compresses nothing)
 *
 * OFL 1.1: the subset is a Modified Version of the Font Software, distributed under the same licence; Inter has no Reserved Font
 * Name, so it keeps the name. Nothing at build, test or seed time runs this script.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SOURCE = join(ROOT, 'apps/factory-api/assets/fonts/Inter-Regular.ttf')
const LICENCE = join(ROOT, 'apps/factory-api/assets/fonts/LICENSE-Inter.txt')
const OUT = join(ROOT, 'packages/factory-db/src/seed-font.ts')
const FIRST = 0x20
const LAST = 0x7e
/** The PDF name of a subset: six capital letters, "+", the PostScript name (ISO 32000-1 § 9.6.4). */
const SUBSET_TAG = 'SEEDIN'

const source = readFileSync(SOURCE)
if (!/SIL Open Font License, Version 1\.1/.test(readFileSync(LICENCE, 'utf8'))) throw new Error(`${LICENCE}: not the OFL 1.1`)

// ---- the source's tables ---------------------------------------------------------------------------------------------------
const table = {}
for (let index = 0, count = source.readUInt16BE(4); index < count; index += 1) {
  const at = 12 + 16 * index
  const offset = source.readUInt32BE(at + 8)
  table[source.toString('latin1', at, at + 4)] = source.subarray(offset, offset + source.readUInt32BE(at + 12))
}
for (const tag of ['cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'OS/2', 'post']) if (!table[tag]) throw new Error(`the source has no ${tag} table`)
const { head, hhea, hmtx, loca, glyf, maxp, cmap } = table
const unitsPerEm = head.readUInt16BE(18)
const longLoca = head.readInt16BE(50) === 1
const sourceGlyphs = maxp.readUInt16BE(4)
const sourceMetrics = hhea.readUInt16BE(34)

/** The source glyph of a character: the (3,1) format 4 cmap. */
function sourceGlyphOf(code) {
  let sub = -1
  for (let index = 0, count = cmap.readUInt16BE(2); index < count; index += 1) {
    const offset = cmap.readUInt32BE(8 + 8 * index)
    if (cmap.readUInt16BE(4 + 8 * index) === 3 && cmap.readUInt16BE(6 + 8 * index) === 1 && cmap.readUInt16BE(offset) === 4) sub = offset
  }
  if (sub < 0) throw new Error('the source has no (3,1) format 4 cmap')
  const segX2 = cmap.readUInt16BE(sub + 6)
  const ends = sub + 14
  const starts = ends + segX2 + 2
  const deltas = starts + segX2
  const ranges = deltas + segX2
  for (let seg = 0; seg < segX2 / 2; seg += 1) {
    if (code > cmap.readUInt16BE(ends + 2 * seg)) continue
    const start = cmap.readUInt16BE(starts + 2 * seg)
    if (code < start) return 0
    const delta = cmap.readUInt16BE(deltas + 2 * seg)
    const range = cmap.readUInt16BE(ranges + 2 * seg)
    if (range === 0) return (code + delta) & 0xffff
    const glyph = cmap.readUInt16BE(ranges + 2 * seg + range + 2 * (code - start))
    return glyph === 0 ? 0 : (glyph + delta) & 0xffff
  }
  return 0
}

const glyphData = (glyph) => {
  const at = longLoca ? loca.readUInt32BE(4 * glyph) : 2 * loca.readUInt16BE(2 * glyph)
  const end = longLoca ? loca.readUInt32BE(4 * glyph + 4) : 2 * loca.readUInt16BE(2 * glyph + 2)
  return glyf.subarray(at, end)
}
const advanceOf = (glyph) => hmtx.readUInt16BE(4 * Math.min(glyph, sourceMetrics - 1))
const lsbOf = (glyph) => (glyph < sourceMetrics ? hmtx.readInt16BE(4 * glyph + 2) : hmtx.readInt16BE(4 * sourceMetrics + 2 * (glyph - sourceMetrics)))

/** Walks a composite glyph's components: calls `each(at, flags)` with the place of each component's flags. */
function components(data, each) {
  let at = 10
  let flags
  do {
    flags = data.readUInt16BE(at)
    each(at, flags)
    at += 4 + (flags & 0x0001 ? 4 : 2)
    if (flags & 0x0008) at += 2
    else if (flags & 0x0040) at += 4
    else if (flags & 0x0080) at += 8
  } while (flags & 0x0020)
  return at
}

// ---- the glyph set: .notdef, the characters in order, then the parts of composites -----------------------------------------
const order = [0]
const newId = new Map([[0, 0]])
const take = (glyph) => {
  if (glyph >= sourceGlyphs) throw new Error(`glyph ${glyph} is not in the source`)
  if (!newId.has(glyph)) {
    newId.set(glyph, order.length)
    order.push(glyph)
  }
  return newId.get(glyph)
}
const charToNew = new Map()
for (let code = FIRST; code <= LAST; code += 1) {
  const glyph = sourceGlyphOf(code)
  if (glyph === 0) throw new Error(`the source has no glyph for U+${code.toString(16).padStart(4, '0')}`)
  charToNew.set(code, take(glyph))
}
for (let index = 0; index < order.length; index += 1) {
  const data = glyphData(order[index])
  if (data.length > 0 && data.readInt16BE(0) < 0) components(data, (at) => take(data.readUInt16BE(at + 2)))
}

/** A glyph without its instructions, its components renumbered. */
function subsetGlyph(glyph) {
  const data = glyphData(glyph)
  if (data.length === 0) return data
  const contours = data.readInt16BE(0)
  if (contours >= 0) {
    const endPoints = 10 + 2 * contours
    return Buffer.concat([data.subarray(0, endPoints), Buffer.alloc(2), data.subarray(endPoints + 2 + data.readUInt16BE(endPoints))])
  }
  const out = Buffer.from(data)
  const end = components(out, (at, flags) => {
    out.writeUInt16BE(flags & ~0x0100, at)
    out.writeUInt16BE(newId.get(out.readUInt16BE(at + 2)), at + 2)
  })
  return out.subarray(0, end)
}

// ---- the new tables --------------------------------------------------------------------------------------------------------
const glyphs = order.map(subsetGlyph)
const pad4 = (data) => (data.length % 4 === 0 ? data : Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]))
const newGlyf = Buffer.concat(glyphs.map(pad4))
const newLoca = Buffer.alloc(4 * (order.length + 1))
let box = null
{
  let at = 0
  glyphs.forEach((data, index) => {
    newLoca.writeUInt32BE(at, 4 * index)
    at += pad4(data).length
    if (data.length > 0) {
      const [xMin, yMin, xMax, yMax] = [2, 4, 6, 8].map((offset) => data.readInt16BE(offset))
      box = box ? [Math.min(box[0], xMin), Math.min(box[1], yMin), Math.max(box[2], xMax), Math.max(box[3], yMax)] : [xMin, yMin, xMax, yMax]
    }
  })
  newLoca.writeUInt32BE(at, 4 * order.length)
}
const newHmtx = Buffer.alloc(4 * order.length)
let minLsb = Infinity
let minRsb = Infinity
let maxExtent = -Infinity
order.forEach((glyph, index) => {
  newHmtx.writeUInt16BE(advanceOf(glyph), 4 * index)
  newHmtx.writeInt16BE(lsbOf(glyph), 4 * index + 2)
  const data = glyphs[index]
  if (data.length > 0) {
    const width = data.readInt16BE(6) - data.readInt16BE(2)
    minLsb = Math.min(minLsb, lsbOf(glyph))
    minRsb = Math.min(minRsb, advanceOf(glyph) - lsbOf(glyph) - width)
    maxExtent = Math.max(maxExtent, lsbOf(glyph) + width)
  }
})

const newHead = Buffer.from(head)
newHead.writeUInt32BE(0, 8) // checkSumAdjustment: set last
box.forEach((value, index) => newHead.writeInt16BE(value, 36 + 2 * index))
newHead.writeInt16BE(1, 50) // long loca

const newHhea = Buffer.from(hhea)
newHhea.writeUInt16BE(Math.max(...order.map(advanceOf)), 10)
newHhea.writeInt16BE(minLsb, 12)
newHhea.writeInt16BE(minRsb, 14)
newHhea.writeInt16BE(maxExtent, 16)
newHhea.writeUInt16BE(order.length, 34)

const newMaxp = Buffer.from(maxp)
newMaxp.writeUInt16BE(order.length, 4)
if (newMaxp.readUInt32BE(0) === 0x00010000) {
  // No hinting left: one zone, no twilight points, storage, functions, instruction definitions, stack or instructions.
  newMaxp.writeUInt16BE(1, 14)
  for (const offset of [16, 18, 20, 22, 24, 26]) newMaxp.writeUInt16BE(0, offset)
}

const newOs2 = Buffer.from(table['OS/2'])
newOs2.writeUInt16BE(FIRST, 64)
newOs2.writeUInt16BE(LAST, 66)

const newPost = Buffer.alloc(32)
table.post.copy(newPost, 0, 0, 16)
newPost.writeUInt32BE(0x00030000, 0)
newPost.fill(0, 16)

// cmap: one (3,1) format 4 subtable; a segment for each run of characters whose glyphs follow each other, then 0xFFFF.
const segments = []
for (let code = FIRST; code <= LAST; code += 1) {
  const last = segments.at(-1)
  if (last && last.end === code - 1 && charToNew.get(code) === charToNew.get(last.end) + 1) last.end = code
  else segments.push({ start: code, end: code, delta: (charToNew.get(code) - code) & 0xffff })
}
segments.push({ start: 0xffff, end: 0xffff, delta: 1 })
const segX2 = 2 * segments.length
const searchRange = 2 * 2 ** Math.floor(Math.log2(segments.length))
const format4 = Buffer.alloc(16 + 4 * segX2)
format4.writeUInt16BE(4, 0)
format4.writeUInt16BE(format4.length, 2)
format4.writeUInt16BE(segX2, 6)
format4.writeUInt16BE(searchRange, 8)
format4.writeUInt16BE(Math.log2(searchRange / 2), 10)
format4.writeUInt16BE(segX2 - searchRange, 12)
segments.forEach((segment, index) => {
  format4.writeUInt16BE(segment.end, 14 + 2 * index)
  format4.writeUInt16BE(segment.start, 16 + segX2 + 2 * index)
  format4.writeUInt16BE(segment.delta, 16 + 2 * segX2 + 2 * index)
  // idRangeOffset stays 0
})
const cmapHeader = Buffer.alloc(12)
cmapHeader.writeUInt16BE(1, 2)
cmapHeader.writeUInt16BE(3, 4)
cmapHeader.writeUInt16BE(1, 6)
cmapHeader.writeUInt32BE(12, 8)
const newCmap = Buffer.concat([cmapHeader, format4])

// name: the source's Windows English lines 0–6, 13, 14 (copyright, family, version, licence), nameID 3 marked as the subset.
const sourceNames = new Map()
{
  const name = table.name
  const strings = name.readUInt16BE(4)
  for (let index = 0, count = name.readUInt16BE(2); index < count; index += 1) {
    const at = 6 + 12 * index
    if (name.readUInt16BE(at) !== 3 || name.readUInt16BE(at + 2) !== 1 || name.readUInt16BE(at + 4) !== 0x0409) continue
    const offset = strings + name.readUInt16BE(at + 10)
    sourceNames.set(name.readUInt16BE(at + 6), Buffer.from(name.subarray(offset, offset + name.readUInt16BE(at + 8))).swap16().toString('utf16le'))
  }
}
for (const id of [0, 1, 2, 3, 5, 6, 13]) if (!sourceNames.has(id)) throw new Error(`the source's name table has no line ${id}`)
const names = new Map([...sourceNames].filter(([id]) => [0, 1, 2, 3, 4, 5, 6, 13, 14].includes(id)))
names.set(3, `${sourceNames.get(3)}; seed subset U+0020-007E`)
const nameRecords = Buffer.alloc(6 + 12 * names.size)
nameRecords.writeUInt16BE(names.size, 2)
nameRecords.writeUInt16BE(nameRecords.length, 4)
const nameStrings = []
let nameOffset = 0
;[...names].sort(([a], [b]) => a - b).forEach(([id, text], index) => {
  const bytes = Buffer.from(text, 'utf16le').swap16()
  const at = 6 + 12 * index
  nameRecords.writeUInt16BE(3, at)
  nameRecords.writeUInt16BE(1, at + 2)
  nameRecords.writeUInt16BE(0x0409, at + 4)
  nameRecords.writeUInt16BE(id, at + 6)
  nameRecords.writeUInt16BE(bytes.length, at + 8)
  nameRecords.writeUInt16BE(nameOffset, at + 10)
  nameStrings.push(bytes)
  nameOffset += bytes.length
})
const newName = Buffer.concat([nameRecords, ...nameStrings])

// ---- the file: a table directory sorted by tag, each table 4-byte aligned, the whole-file checksum in head ------------------
const tables = Object.entries({ 'OS/2': newOs2, cmap: newCmap, glyf: newGlyf, head: newHead, hhea: newHhea, hmtx: newHmtx, loca: newLoca, maxp: newMaxp, name: newName, post: newPost }).sort(([a], [b]) => (a < b ? -1 : 1))
const checksum = (data) => {
  const padded = pad4(data)
  let sum = 0
  for (let at = 0; at < padded.length; at += 4) sum = (sum + padded.readUInt32BE(at)) >>> 0
  return sum
}
const directory = Buffer.alloc(12 + 16 * tables.length)
directory.writeUInt32BE(0x00010000, 0)
directory.writeUInt16BE(tables.length, 4)
const tableRange = 16 * 2 ** Math.floor(Math.log2(tables.length))
directory.writeUInt16BE(tableRange, 6)
directory.writeUInt16BE(Math.log2(tableRange / 16), 8)
directory.writeUInt16BE(16 * tables.length - tableRange, 10)
let offset = directory.length
let headAt = 0
tables.forEach(([tag, data], index) => {
  const at = 12 + 16 * index
  directory.write(tag, at, 'latin1')
  directory.writeUInt32BE(checksum(data), at + 4)
  directory.writeUInt32BE(offset, at + 8)
  directory.writeUInt32BE(data.length, at + 12)
  if (tag === 'head') headAt = offset
  offset += pad4(data).length
})
const ttf = Buffer.concat([directory, ...tables.map(([, data]) => pad4(data))])
ttf.writeUInt32BE((0xb1b0afba - checksum(ttf)) >>> 0, headAt + 8)

// ---- the TypeScript file ---------------------------------------------------------------------------------------------------
const deflated = deflateSync(ttf, { level: 9 })
const per1000 = (value) => Math.round((value * 1000) / unitsPerEm)
const widths = []
for (let code = FIRST; code <= LAST; code += 1) widths.push(per1000(advanceOf(order[charToNew.get(code)])))
const weight = table['OS/2'].readUInt16BE(4)
const facts = {
  baseFont: `${SUBSET_TAG}+${sourceNames.get(6)}`,
  family: sourceNames.get(1),
  firstChar: FIRST,
  lastChar: LAST,
  widths,
  bbox: [Math.floor((box[0] * 1000) / unitsPerEm), Math.floor((box[1] * 1000) / unitsPerEm), Math.ceil((box[2] * 1000) / unitsPerEm), Math.ceil((box[3] * 1000) / unitsPerEm)],
  ascent: per1000(hhea.readInt16BE(4)),
  descent: per1000(hhea.readInt16BE(6)),
  capHeight: per1000(table['OS/2'].readInt16BE(88)),
  // No stem width in a TrueType file: the usual estimate from the weight class (400 → 88).
  stemV: Math.round(50 + (weight / 65) ** 2),
  glyphCount: order.length,
  length1: ttf.length,
  sha256: createHash('sha256').update(ttf).digest('hex'),
}
const sourceSha = createHash('sha256').update(source).digest('hex')
const quoted = (text) => `'${text.replace(/[\\']/g, (c) => `\\${c}`)}'`
const ts = `/**
 * The Inter that the seed's PDF files embed (owr-s3-7b). WRITTEN BY packages/factory-db/scripts/seed-font.mjs from
 * ${relative(ROOT, SOURCE)} (SHA-256 ${sourceSha.slice(0, 16)}…): run it again (node packages/factory-db/scripts/seed-font.mjs)
 * when that file changes, never by hand.
 *
 * Inter: Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter), licensed under the SIL Open Font License,
 * Version 1.1 (the licence: ${relative(ROOT, LICENCE)}).
 * This subset is a Modified Version under that licence: .notdef and the printable ASCII glyphs (U+0020–U+007E, every character
 * seed-files.ts writes on a page), no hinting, no layout tables; its name table keeps the source's copyright and licence lines.
 * Inter has no Reserved Font Name.
 */

export interface SeedFont {
  /** The PDF font name: a subset tag and the PostScript name. */
  readonly baseFont: string
  readonly family: string
  readonly firstChar: number
  readonly lastChar: number
  /** The advance width of each character firstChar … lastChar, in 1/1000 em (the font's /Widths). */
  readonly widths: readonly number[]
  /** The glyphs' box, in 1/1000 em. */
  readonly bbox: readonly [number, number, number, number]
  readonly ascent: number
  readonly descent: number
  readonly capHeight: number
  readonly stemV: number
  /** Glyphs in the subset (.notdef included). */
  readonly glyphCount: number
  /** The TrueType file's length unpacked (the stream's /Length1) and its SHA-256. */
  readonly length1: number
  readonly sha256: string
  /** The TrueType file, zlib deflated (a FlateDecode stream as it is), base64. */
  readonly deflated: string
}

export const SEED_FONT: SeedFont = Object.freeze({
  baseFont: ${quoted(facts.baseFont)},
  family: ${quoted(facts.family)},
  firstChar: ${facts.firstChar},
  lastChar: ${facts.lastChar},
  widths: Object.freeze([${facts.widths.join(', ')}]),
  bbox: Object.freeze([${facts.bbox.join(', ')}]) as readonly [number, number, number, number],
  ascent: ${facts.ascent},
  descent: ${facts.descent},
  capHeight: ${facts.capHeight},
  stemV: ${facts.stemV},
  glyphCount: ${facts.glyphCount},
  length1: ${facts.length1},
  sha256: ${quoted(facts.sha256)},
  deflated: '${deflated.toString('base64')}',
})
`
writeFileSync(OUT, ts)
console.log(`seed-font: ${relative(ROOT, OUT)} — ${facts.glyphCount} glyphs, ${ttf.length} bytes, ${deflated.length} deflated (${relative(ROOT, SOURCE)} ${source.length} bytes)`)
