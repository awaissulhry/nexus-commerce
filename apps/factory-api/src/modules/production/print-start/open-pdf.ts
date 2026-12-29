import { type LoadOptions, PDFDocument } from 'pdf-lib'
import baseParser from 'pdf-lib/cjs/core/parser/BaseParser.js'
import xrefStreamParser from 'pdf-lib/cjs/core/parser/PDFXRefStreamParser.js'
import decodeStream from 'pdf-lib/cjs/core/streams/DecodeStream.js'

/**
 * The one place where the PDF of a design is opened: one after the other, and as far as a drawing needs. Counted is what must be unpacked to open the
 * file, never its pictures. What is unpacked becomes objects, which weigh many times more than its bytes; an honest heavy drawing needs some 3 MB.
 */
const MOST_UNPACKED = 16 * 1_048_576
/** The lines of a file's own list of its objects: a drawing has some thousands. */
const MOST_LISTED = 500_000
/** An honest drawing of 100 MB opens in some seconds. */
const MOST_MS = 10_000

/** It is no drawing of ours to open: it stays closed. */
export class PdfTooBig extends Error {}

// A module of the older kind: its class stands in `default`, whoever loads it.
const { prototype } = (decodeStream as unknown as { readonly default?: typeof decodeStream }).default ?? decodeStream
interface Unpacking {
  readonly buffer: Uint8Array
}
const reader = prototype as unknown as { ensureBuffer(this: Unpacking, requested: number): Uint8Array }
const grow = reader.ensureBuffer
let left = Number.POSITIVE_INFINITY
let over = false
reader.ensureBuffer = function ensureBuffer(requested) {
  const before = this.buffer.byteLength
  if (requested - before > left) {
    over = true
    throw new PdfTooBig('This PDF unpacks to too much.')
  }
  const buffer = grow.call(this, requested)
  left -= buffer.byteLength - before
  return buffer
}

// The list of its objects says how long it is: it is read when it is as long as a drawing's.
interface Listing {
  readonly byteWidths: readonly number[]
  readonly subsections: readonly { readonly length: number }[]
}
const lists = ((xrefStreamParser as unknown as { readonly default?: typeof xrefStreamParser }).default ?? xrefStreamParser).prototype as unknown as { parseEntries(this: Listing): unknown }
const readList = lists.parseEntries
lists.parseEntries = function parseEntries() {
  const width = this.byteWidths.reduce((sum, bytes) => sum + Math.max(0, bytes), 0)
  if (width === 0 || this.subsections.reduce((sum, part) => sum + part.length, 0) > MOST_LISTED) {
    over = true
    throw new PdfTooBig('This PDF lists too many objects.')
  }
  return readList.call(this)
}

// The time it takes to open is looked at on the way.
const LOOKS_APART = 4_096
let until = Number.POSITIVE_INFINITY
let looks = 0
const words = ((baseParser as unknown as { readonly default?: typeof baseParser }).default ?? baseParser).prototype as unknown as { matchKeyword(this: unknown, keyword: readonly number[]): boolean }
const matches = words.matchKeyword
words.matchKeyword = function matchKeyword(keyword) {
  if (++looks % LOOKS_APART === 0 && performance.now() > until) {
    over = true
    throw new PdfTooBig('This PDF takes too long to open.')
  }
  return matches.call(this, keyword)
}

let turn: Promise<unknown> = Promise.resolve()

/** Opens one PDF after the other: what is left to unpack is counted for the one that is open. `most` and `mostMs`: a test's own. */
export function openPdf(bytes: Uint8Array, options: LoadOptions = {}, most = MOST_UNPACKED, mostMs = MOST_MS): Promise<PDFDocument> {
  const mine = turn.then(async () => {
    left = most
    over = false
    until = performance.now() + mostMs
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ...options })
      // An object that cannot be read is passed over by the reader: then the file is not the one that was sent.
      if (over) throw new PdfTooBig('This PDF unpacks to too much.')
      return pdf
    } finally {
      left = Number.POSITIVE_INFINITY
      until = Number.POSITIVE_INFINITY
    }
  })
  turn = mine.catch(() => undefined)
  return mine
}
