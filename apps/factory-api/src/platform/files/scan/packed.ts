/**
 * A packed file (a zip; every Word and Excel document is one) in a form that the scanner does not read is never called clean (adapters/clamav/clamd.ts):
 *
 *   the long form    sizes and places of 64 bits, made for parts of 4 GB and more
 *   another packer   a part that was packed in a way the scanner does not know
 *
 * Looked for in the whole file, not by its list.
 *
 * Some programs write small files in the long form, too. Such a one is not refused: the scanner gets it in the ordinary form (`ordinaryForm`), with the same
 * packed bytes under short headings, and as it came.
 */

const PART = Buffer.from('PK\u0003\u0004', 'latin1')
const ENTRY = Buffer.from('PK\u0001\u0002', 'latin1')
const LONG_END = Buffer.from('PK\u0006\u0006', 'latin1')
const LONG_WHERE = Buffer.from('PK\u0006\u0007', 'latin1')
const END = Buffer.from('PK\u0005\u0006', 'latin1')
const LONG = 0xffffffff
/** Stored, deflate and bzip2 (tried with ClamAV 1.4), and deflate64 (its own list says so). */
const READS = new Set([0, 8, 9, 12])
/** The other ways that have a number (PKWARE's list), so that chance bytes in a photo are not taken for one. */
const OTHERS = new Set([1, 2, 3, 4, 5, 6, 10, 14, 16, 18, 19, 20, 93, 94, 95, 96, 97, 98, 99])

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

interface Part {
  readonly at: number
  readonly flags: number
  readonly method: number
  readonly crc: number
  readonly packed: number
  readonly whole: number
  readonly name: Buffer
}

const AFTERWARDS = 8
/** What may stand after a part whose sizes are said afterwards: its sum and two sizes, short or long, with or without a mark before them. */
const SAID_AFTER = [12, 16, 20, 24]

/** Packed harder or softer (1, 2), sizes afterwards (3), names in UTF-8 (11), and the lock (0). A part with any other sign is not told. */
const KNOWN_FLAGS = 0b1000_0000_1111
/** What may be said beside a part and is left out: when it was changed and whose it is. */
const SAID_BESIDE = new Map([
  [0x5455, 13],
  [0x7875, 15],
  [0x000a, 32],
])

/**
 * The same packed file in the ordinary form; null when it cannot be told without a doubt. Every byte must have its place and its meaning: part after part
 * from the first byte on, then the list, then the end; and every place that says where the list is, or what a part is, must say the same. So whoever opens
 * the file, from the front or by its list, opens what stands in this form.
 */
export function ordinaryForm(bytes: Uint8Array): Uint8Array | null {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const is = (mark: Buffer, at: number) => at >= 0 && at + 4 <= view.length && view.subarray(at, at + 4).equals(mark)
  try {
    const end = view.length - 22
    if (!is(END, end) || view.readUInt16LE(end + 20) !== 0) return null
    const short = [view.readUInt16LE(end + 8), view.readUInt16LE(end + 10), view.readUInt32LE(end + 12), view.readUInt32LE(end + 16)] as const
    let [, count, size, list]: readonly number[] = short
    let after = end
    if (is(LONG_WHERE, end - 20)) {
      after = end - 76
      if (!is(LONG_END, after) || long(view, end - 12) !== after || long(view, after + 4) !== 44) return null
      const said = [24, 32, 40, 48].map((field) => long(view, after + field))
      // The short end may leave a number to the long one, never say another.
      if (short.some((value, index) => value !== said[index] && value !== (index < 2 ? 0xffff : LONG))) return null
      ;[, count, size, list] = said as [number, number, number, number]
    }
    // One file, not a piece of a set.
    const pieces = [view.readUInt16LE(end + 4), view.readUInt16LE(end + 6)]
    if (pieces.some((piece) => piece !== 0 && (after === end || piece !== 0xffff)) || (after !== end && (view.readUInt32LE(after + 16) !== 0 || view.readUInt32LE(after + 20) !== 0))) return null
    if (short[0] !== short[1]) return null
    if (list + size !== after) return null

    const parts: Part[] = []
    let at = list
    while (at < after) {
      if (!is(ENTRY, at)) return null
      const [nameLength, extraLength, wordsLength] = [view.readUInt16LE(at + 28), view.readUInt16LE(at + 30), view.readUInt16LE(at + 32)]
      const extra = at + 46 + nameLength
      const next = extra + extraLength + wordsLength
      if (next > after || wordsLength !== 0) return null
      const longOnes = longSizes(view.subarray(extra, extra + extraLength))
      const said = (field: number) => (view.readUInt32LE(at + field) === LONG ? longOnes() : view.readUInt32LE(at + field))
      const [whole, packed, place] = [said(24), said(20), said(42)]
      parts.push({ at: place, flags: view.readUInt16LE(at + 8), method: view.readUInt16LE(at + 10), crc: view.readUInt32LE(at + 16), packed, whole, name: view.subarray(at + 46, extra) })
      at = next
    }
    if (parts.length !== count || count > 0xffff - 1) return null
    parts.sort((one, other) => one.at - other.at)

    const heads: Buffer[] = []
    const lines: Buffer[] = []
    let [here, written] = [0, 0]
    for (const [index, part] of parts.entries()) {
      if (part.at !== here || !is(PART, here) || view.readUInt16LE(here + 8) !== part.method || part.whole >= LONG) return null
      // Locked in one place and open in the other, or stored as it is but of two sizes: somebody plays with it.
      const flags = view.readUInt16LE(here + 6)
      if ((flags ^ part.flags) & (1 | AFTERWARDS) || (flags | part.flags) & ~KNOWN_FLAGS || (part.method === 0 && part.packed !== part.whole)) return null
      const name = here + 30
      const extra = name + view.readUInt16LE(here + 26)
      const data = extra + view.readUInt16LE(here + 28)
      const longOnes = longSizes(view.subarray(extra, data))
      const said = (field: number) => (view.readUInt32LE(here + field) === LONG ? longOnes() : view.readUInt32LE(here + field))
      const [whole, packed] = [said(22), said(18)]
      const same = (value: number, listed: number) => value === listed || (value === 0 && (flags & AFTERWARDS) !== 0)
      if (!same(whole, part.whole) || !same(packed, part.packed) || !same(view.readUInt32LE(here + 14), part.crc)) return null
      if (!view.subarray(name, name + view.readUInt16LE(here + 26)).equals(part.name)) return null
      const dataEnd = data + part.packed
      const next = parts[index + 1]?.at ?? list
      const left = next - dataEnd
      if (flags & AFTERWARDS ? !SAID_AFTER.includes(left) || view.readUInt32LE(dataEnd + (left % 8 === 0 ? 4 : 0)) !== part.crc : left !== 0) return null

      const common = Buffer.alloc(26)
      common.writeUInt16LE(20, 0)
      common.writeUInt16LE(part.flags & ~AFTERWARDS, 2)
      common.writeUInt16LE(part.method, 4)
      common.writeUInt32LE(part.crc, 10)
      common.writeUInt32LE(part.packed, 14)
      common.writeUInt32LE(part.whole, 18)
      common.writeUInt16LE(part.name.length, 22)
      const place = Buffer.alloc(14)
      place.writeUInt32LE(written, 10)
      heads.push(PART, common, part.name, view.subarray(data, dataEnd))
      lines.push(ENTRY, Buffer.from([20, 0]), common, place, part.name)
      written += 30 + part.name.length + part.packed
      here = next
    }
    if (here !== list) return null
    const last = Buffer.alloc(18)
    last.writeUInt16LE(parts.length, 4)
    last.writeUInt16LE(parts.length, 6)
    last.writeUInt32LE(lines.reduce((sum, line) => sum + line.length, 0), 8)
    last.writeUInt32LE(written, 12)
    return Buffer.concat([...heads, ...lines, END, last])
  } catch (error) {
    // A number that points outside the file.
    if (error instanceof RangeError) return null
    throw error
  }
}

/** A number of 64 bits; one that no file here can have is refused. */
function long(view: Buffer, at: number): number {
  const value = view.readBigUInt64LE(at)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('too large')
  return Number(value)
}

/** The long sizes beside a part, in the order in which it leaves them out. Whatever else stands there must be known (SAID_BESIDE), else the file is not told. */
function longSizes(extra: Buffer): () => number {
  let [at, until] = [0, 0]
  const seen = new Set<number>()
  for (let here = 0; here < extra.length; ) {
    const [kind, length] = [extra.readUInt16LE(here), extra.readUInt16LE(here + 2)]
    const next = here + 4 + length
    if (next > extra.length || seen.has(kind) || length > (kind === 1 ? 28 : (SAID_BESIDE.get(kind) ?? -1))) throw new RangeError('not known')
    seen.add(kind)
    if (kind === 1) [at, until] = [here + 4, next]
    here = next
  }
  return () => {
    if (at + 8 > until) throw new RangeError('not said')
    at += 8
    return long(extra, at - 8)
  }
}
