import { describe, expect, it } from 'vitest'
import { xmlInside, xmlText } from './bytes'

/** A made-up signed envelope, part by part: the certificates and the signature are empty, nobody checks them here. */
const bytes = (...parts: (Uint8Array | number[])[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => [...part]))
const part = (tag: number, ...inside: (Uint8Array | number[])[]): Uint8Array => {
  const content = bytes(...inside)
  const size = content.length
  return bytes([tag], size < 0x80 ? [size] : size < 0x100 ? [0x81, size] : [0x82, size >> 8, size & 0xff], content)
}
/** The same with its length left open. */
const open = (tag: number, ...inside: (Uint8Array | number[])[]): Uint8Array => bytes([tag, 0x80], ...inside, [0, 0])
const SIGNED = part(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02])
const DATA = part(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01])
const envelope = (content: Uint8Array, how = part): Uint8Array => how(0x30, SIGNED, how(0xa0, how(0x30, part(0x02, [1]), part(0x31), how(0x30, DATA, how(0xa0, content)), part(0x31))))
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n<a>Città di prova</a>'

describe('the XML inside a file', () => {
  it('is the file itself, or what was signed: whole, cut in pieces, with lengths left open, signed twice, written as text', () => {
    expect(xmlInside(text(XML))).toEqual({ xml: text(XML), signed: false })
    const whole = part(0x04, text(XML))
    const pieces = open(0x24, part(0x04, text(XML).subarray(0, 20)), part(0x04, text(XML).subarray(20)))
    const asText = (file: Uint8Array): Uint8Array => text(`-----BEGIN PKCS7-----\n${btoa(String.fromCharCode(...file)).replace(/(.{64})/g, '$1\n')}\n-----END PKCS7-----\n`)
    for (const file of [envelope(whole), envelope(whole, open), envelope(pieces, open), envelope(part(0x04, envelope(whole))), asText(envelope(whole))]) {
      const inside = xmlInside(file)
      expect(inside?.signed).toBe(true)
      expect(xmlText(inside!.xml)).toBe(XML)
    }
  })

  it('is not there in a picture, a PDF, a cut envelope or an endless one: said, never a crash', () => {
    const whole = envelope(part(0x04, text(XML)))
    for (const file of [text('%PDF-1.7 …'), text(''), text('hello'), Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), whole.subarray(0, whole.length - 30), Uint8Array.from([0x30, 0x80]), Uint8Array.from([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]), Uint8Array.from(new Array(5000).fill(0x30).flatMap(() => [0x30, 0x80])), envelope(part(0x04, text('not the XML')))]) expect(xmlInside(file)).toBeNull()
  })

  it('is read in the letters it says it is written in', () => {
    const latin = Uint8Array.from('<?xml version="1.0" encoding="windows-1252"?><a>Città €</a>', (letter) => (letter === '€' ? 0x80 : letter.charCodeAt(0)))
    expect(xmlText(latin)).toContain('Città €')
    expect(xmlText(bytes([0xef, 0xbb, 0xbf], text('<a>Città</a>')))).toBe('<a>Città</a>')
    expect(xmlText(text('<?xml version="1.0" encoding="no-such-letters"?><a>Città</a>'))).toContain('Città')
    // It says one thing and is another: what it is counts.
    expect(xmlText(text('<?xml version="1.0" encoding="ISO-8859-1"?><a>Città</a>'))).toContain('Città')
    expect(xmlText(Uint8Array.from('<?xml version="1.0" encoding="UTF-8"?><a>Città</a>', (letter) => letter.charCodeAt(0)))).toContain('Città')
    const two = '<a>Città</a>'
    expect(xmlText(Uint8Array.from([0xff, 0xfe, ...[...two].flatMap((letter) => [letter.charCodeAt(0) & 0xff, letter.charCodeAt(0) >> 8])]))).toBe(two)
  })
})
