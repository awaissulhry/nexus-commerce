/**
 * A packed file (a zip; every Word and Excel document is one) in a form that the scanner does not read is never called clean (adapters/clamav/clamd.ts):
 *
 *   the long form    sizes and places of 64 bits, made for parts of 4 GB and more
 *   another packer   a part that was packed in a way the scanner does not know
 *
 * Looked for in the whole file, not by its list.
 */

const PART = Buffer.from('PK\u0003\u0004', 'latin1')
const ENTRY = Buffer.from('PK\u0001\u0002', 'latin1')
const LONG_END = Buffer.from('PK\u0006\u0006', 'latin1')
const LONG = 0xffffffff
/** Stored, deflate and bzip2 (tried with ClamAV 1.4), and deflate64 (its own list says so). */
const READS = new Set([0, 8, 9, 12])
/** The other ways that have a number (PKWARE's list), so that chance bytes in a photo are not taken for one. */
const OTHERS = new Set([1, 2, 3, 4, 5, 6, 10, 14, 16, 18, 19, 20, 93, 94, 95, 96, 97, 98])

export function unreadForm(bytes: Uint8Array): boolean {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const some = (mark: Buffer, length: number, says: (at: number) => boolean): boolean => {
    for (let at = view.indexOf(mark); at >= 0 && at + length <= view.length; at = view.indexOf(mark, at + 1)) if (says(at)) return true
    return false
  }
  // The version a reader needs is at most 6.3: with the packer's number it tells a part from chance bytes.
  const packedOtherwise = (version: number, method: number) => version <= 63 && !READS.has(method) && OTHERS.has(method)
  return (
    some(PART, 30, (at) => view.readUInt32LE(at + 18) === LONG || view.readUInt32LE(at + 22) === LONG || packedOtherwise(view.readUInt16LE(at + 4), view.readUInt16LE(at + 8))) ||
    some(ENTRY, 46, (at) => [20, 24, 42].some((field) => view.readUInt32LE(at + field) === LONG) || packedOtherwise(view.readUInt16LE(at + 6), view.readUInt16LE(at + 10))) ||
    some(LONG_END, 56, (at) => view.readUInt32LE(at + 8) === 0 && view.readUInt32LE(at + 4) >= 44)
  )
}
