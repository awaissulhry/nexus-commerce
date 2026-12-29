/**
 * A packed file (a zip; every Word and Excel document is one) can hold a part that is far larger than itself. The scanner reads the beginning of such a
 * part, up to its own limit, and calls the file clean without a word about the rest. So a file whose own list names a larger part is not clean: it was not
 * read to its end (adapters/clamav/clamd.ts).
 */

/** Less than the scanner's MaxFileSize (infra/factory/server/compose.yml: 210 MB). */
export const MOST_INSIDE = 200 * 1_048_576

const END = 0x06054b50
const ENTRY = 0x02014b50
const END_BYTES = 22
const LONGEST_COMMENT = 0xffff

/** The size of the largest part, by the list at the file's end; null for a file that is not packed, or whose list cannot be read. */
export function largestInside(bytes: Uint8Array): number | null {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = view.length - END_BYTES
  for (const last = Math.max(0, end - LONGEST_COMMENT); end >= last && view.readUInt32LE(end) !== END; end--);
  if (end < 0 || view.length < END_BYTES || view.readUInt32LE(end) !== END) return null
  const count = view.readUInt16LE(end + 10)
  let at = view.readUInt32LE(end + 16)
  let largest = 0
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || view.readUInt32LE(at) !== ENTRY) return null
    // A size of the long form (4 GB and more) stands here as 0xffffffff: too large in any case.
    largest = Math.max(largest, view.readUInt32LE(at + 24))
    at += 46 + view.readUInt16LE(at + 28) + view.readUInt16LE(at + 30) + view.readUInt16LE(at + 32)
  }
  return largest
}
