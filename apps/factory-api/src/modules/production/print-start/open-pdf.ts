import { type LoadOptions, PDFDocument } from 'pdf-lib'
import decodeStream from 'pdf-lib/cjs/core/streams/DecodeStream.js'

/**
 * The one place where the PDF of a design is opened: one after the other, and as far as a drawing needs. Counted is what must be unpacked to open the
 * file, never its pictures. What is unpacked becomes objects, which weigh many times more than its bytes; an honest heavy drawing needs some 3 MB.
 */
const MOST_UNPACKED = 16 * 1_048_576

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

let turn: Promise<unknown> = Promise.resolve()

/** Opens one PDF after the other: what is left to unpack is counted for the one that is open. `most`: a test's own. */
export function openPdf(bytes: Uint8Array, options: LoadOptions = {}, most = MOST_UNPACKED): Promise<PDFDocument> {
  const mine = turn.then(async () => {
    left = most
    over = false
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ...options })
      // An object that cannot be read is passed over by the reader: then the file is not the one that was sent.
      if (over) throw new PdfTooBig('This PDF unpacks to too much.')
      return pdf
    } finally {
      left = Number.POSITIVE_INFINITY
    }
  })
  turn = mine.catch(() => undefined)
  return mine
}
