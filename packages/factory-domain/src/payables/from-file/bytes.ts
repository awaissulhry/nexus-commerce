/**
 * What a supplier's e-invoice looks like as a FILE: the plain XML, or the XML inside a signed envelope (.p7m, CAdES), as bytes or written as
 * Base64. Here the envelope is opened and the bytes become text in the letters the file says it is written in. The signature is not checked: the
 * tax office checks it before it hands an invoice over, and the file is kept as it came. Pure: no I/O.
 */

const SEQUENCE = 0x30
const OCTETS = 0x04
/** The parts a string cut in pieces is made of, inside one another: no real file has more. */
const DEEPEST = 32

interface Part {
  readonly tag: number
  /** It holds other parts, not the bytes themselves. */
  readonly holds: boolean
  readonly from: number
  readonly to: number
  /** Where the next one begins. */
  readonly next: number
}

class NotSigned extends Error {}

/** One part of the envelope (DER, or BER with lengths left open, as some programs write). */
function partAt(bytes: Uint8Array, at: number, depth = 0): Part {
  if (depth > DEEPEST || at + 2 > bytes.length) throw new NotSigned()
  const tag = bytes[at]!
  if ((tag & 0x1f) === 0x1f) throw new NotSigned() // a tag of several bytes: none stands in such a file
  const holds = (tag & 0x20) !== 0
  const first = bytes[at + 1]!
  let from = at + 2
  if (first === 0x80) {
    if (!holds) throw new NotSigned()
    let next = from
    while (!(bytes[next] === 0 && bytes[next + 1] === 0)) next = partAt(bytes, next, depth + 1).next
    return { tag, holds, from, to: next, next: next + 2 }
  }
  let length = first
  if (first > 0x80) {
    const size = first - 0x80
    if (size > 4 || from + size > bytes.length) throw new NotSigned()
    length = 0
    for (let index = 0; index < size; index++) length = length * 256 + bytes[from + index]!
    from += size
  }
  if (from + length > bytes.length) throw new NotSigned()
  return { tag, holds, from, to: from + length, next: from + length }
}

function partsOf(bytes: Uint8Array, of: Part): Part[] {
  const parts: Part[] = []
  for (let at = of.from; at < of.to; ) {
    const part = partAt(bytes, at)
    parts.push(part)
    at = part.next
  }
  return parts
}

/** The bytes of a string, also when it was cut in pieces. */
function octetsOf(bytes: Uint8Array, part: Part, into: Uint8Array[], depth = 0): void {
  if (depth > DEEPEST) throw new NotSigned()
  if (!part.holds) into.push(bytes.subarray(part.from, part.to))
  else for (const piece of partsOf(bytes, part)) octetsOf(bytes, piece, into, depth + 1)
}

/** What was signed: SignedData → encapContentInfo → its content. */
function contentOf(bytes: Uint8Array): Uint8Array {
  const envelope = partAt(bytes, 0)
  const signed = envelope.tag === SEQUENCE ? partsOf(bytes, envelope).find((part) => part.tag === 0xa0) : undefined
  const data = signed ? partsOf(bytes, signed)[0] : undefined
  const info = data?.tag === SEQUENCE ? partsOf(bytes, data).find((part) => part.tag === SEQUENCE) : undefined
  const held = info ? partsOf(bytes, info).find((part) => part.tag === 0xa0) : undefined
  const content = held ? partsOf(bytes, held)[0] : undefined
  if (!content || (content.tag & 0x1f) !== OCTETS) throw new NotSigned()
  const pieces: Uint8Array[] = []
  octetsOf(bytes, content, pieces)
  const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0))
  let at = 0
  for (const piece of pieces) {
    whole.set(piece, at)
    at += piece.length
  }
  return whole
}

const BASE64 = /^[A-Za-z0-9+/=\s]+$/

/** An envelope written as text (Base64, with or without its "-----BEGIN" lines), as bytes; null when it is no such text. */
function fromText(bytes: Uint8Array): Uint8Array | null {
  const text = new TextDecoder('latin1').decode(bytes).replace(/-----(BEGIN|END)[^-]*-----/g, '')
  if (!BASE64.test(text)) return null
  try {
    return Uint8Array.from(atob(text.replace(/\s+/g, '')), (letter) => letter.charCodeAt(0))
  } catch {
    return null
  }
}

const startsAsXml = (bytes: Uint8Array): boolean => {
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  for (let at = start; at < Math.min(bytes.length, start + 64); at++) {
    if (bytes[at] === 0x3c) return true
    if (bytes[at] !== 0x20 && bytes[at] !== 0x09 && bytes[at] !== 0x0a && bytes[at] !== 0x0d) break
  }
  // Written in two bytes a letter: the mark that says so stands first.
  return (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
}

/** The XML a file holds, as bytes: the file itself, or what was signed (also signed twice). null: it is neither. */
export function xmlInside(file: Uint8Array): { readonly xml: Uint8Array; readonly signed: boolean } | null {
  let bytes = file
  for (let turn = 0; turn < 4; turn++) {
    if (startsAsXml(bytes)) return { xml: bytes, signed: turn > 0 }
    try {
      bytes = contentOf(bytes[0] === SEQUENCE ? bytes : (fromText(bytes) ?? bytes))
    } catch (error) {
      if (error instanceof NotSigned) return null
      throw error
    }
  }
  return null
}

const SAYS_LETTERS = /^[^>]{0,200}?encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/

/**
 * The XML's text. Most are UTF-8, and one that reads as UTF-8 is (also when its first line says something else: many programs write it wrong, and
 * what the tax office's link hands over was written again as UTF-8). Else in the letters it says it is written in; else as Windows writes them.
 */
export function xmlText(xml: Uint8Array): string {
  if ((xml[0] === 0xff && xml[1] === 0xfe) || (xml[0] === 0xfe && xml[1] === 0xff)) return new TextDecoder(xml[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(xml)
  const says = SAYS_LETTERS.exec(new TextDecoder('latin1').decode(xml.subarray(0, 256)))?.[1]
  for (const letters of ['utf-8', says, 'windows-1252']) {
    try {
      if (letters) return new TextDecoder(letters, { fatal: true }).decode(xml)
    } catch {
      // Not these letters, or letters nobody knows: the next.
    }
  }
  return new TextDecoder('utf-8').decode(xml)
}
