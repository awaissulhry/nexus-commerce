import { crc32, deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { ordinaryForm, unreadForm } from './packed'

type How = { readonly long?: boolean; readonly after?: boolean; readonly gap?: Buffer; readonly nameInside?: string }

/** A packed file of these parts, as programs write it: short, or in the long form; sizes before a part, or after it. */
function zip(parts: Readonly<Record<string, string>>, { long = false, after = false, gap = Buffer.alloc(0), nameInside }: How = {}): Buffer {
  const u16 = (...values: number[]) => Buffer.from(values.flatMap((value) => [value & 255, value >> 8]))
  const u32 = (...values: number[]) => Buffer.concat(values.map((value) => u16(value & 0xffff, value >>> 16)))
  const u64 = (...values: number[]) => u32(...values.flatMap((value) => [value, 0]))
  const mark = (a: number, b: number) => Buffer.from([0x50, 0x4b, a, b])
  const LONG = 0xffffffff
  const flags = after ? 8 : 0
  const version = long ? 45 : 20
  const heads: Buffer[] = []
  const lines: Buffer[] = []
  let at = 0
  for (const [name, text] of Object.entries(parts)) {
    const [data, sum] = [deflateRawSync(text), crc32(text)]
    const sizes = [data.length, text.length] as const
    const inside = Buffer.from(nameInside ?? name)
    const head = [mark(3, 4), u16(version, flags, 8, 0, 0), u32(after ? 0 : sum, ...(long ? [LONG, LONG] : after ? [0, 0] : sizes)), u16(inside.length, long ? 20 : 0), inside, long ? Buffer.concat([u16(1, 16), after ? u64(0, 0) : u64(sizes[1], sizes[0])]) : Buffer.alloc(0)]
    const told = after ? Buffer.concat([mark(7, 8), u32(sum), long ? u64(...sizes) : u32(...sizes)]) : Buffer.alloc(0)
    const one = Buffer.concat([...head, data, told, gap])
    lines.push(mark(1, 2), u16(version, version, flags, 8, 0, 0), u32(sum, ...(long ? [LONG, LONG] : sizes)), u16(name.length, long ? 28 : 0, 0, 0, 0), u32(0, long ? LONG : at), Buffer.from(name), long ? Buffer.concat([u16(1, 24), u64(sizes[1], sizes[0], at)]) : Buffer.alloc(0))
    heads.push(one)
    at += one.length
  }
  const list = Buffer.concat(lines)
  const count = Object.keys(parts).length
  const longEnd = long ? Buffer.concat([mark(6, 6), u64(44), u16(45, 45), u32(0, 0), u64(count, count, list.length, at), mark(6, 7), u32(0), u64(at + list.length), u32(1)]) : Buffer.alloc(0)
  return Buffer.concat([...heads, list, longEnd, mark(5, 6), u16(0, 0, count, count), u32(list.length, at), u16(0)])
}

const SHEET = { '[Content_Types].xml': '<Types/>', 'xl/worksheets/sheet1.xml': '<row>Seed Jacket, 3 pieces</row>'.repeat(20) }

describe('a packed file in the long form, written in the ordinary form for the scanner', () => {
  it('holds the same parts, byte for byte, under short headings', () => {
    for (const after of [false, true]) {
      const file = zip(SHEET, { long: true, after })
      expect(unreadForm(file)).toBe(true)
      expect(Buffer.from(ordinaryForm(file)!)).toEqual(zip(SHEET))
      expect(unreadForm(ordinaryForm(file)!)).toBe(false)
    }
    // Also the ordinary one with its sizes afterwards.
    expect(Buffer.from(ordinaryForm(zip(SHEET, { after: true }))!)).toEqual(zip(SHEET))
  })

  it('is not told when a byte has no place: before it, between two parts, after its end; or when a part has two names', () => {
    const file = zip(SHEET, { long: true })
    const extra = Buffer.from('more')
    for (const odd of [Buffer.concat([extra, file]), Buffer.concat([file, extra]), zip(SHEET, { long: true, gap: extra }), zip(SHEET, { long: true, after: true, gap: extra }), zip(SHEET, { long: true, nameInside: 'other.xml' })]) expect(ordinaryForm(odd)).toBeNull()
  })

  it('is not told when it is cut, or when a number points outside it', () => {
    const file = zip(SHEET, { long: true })
    for (let length = 0; length < file.length; length += 7) expect(ordinaryForm(file.subarray(0, length))).toBeNull()
    // Each byte of the headings, turned: never an error, and never a form that still holds long headings.
    for (let at = 0; at < file.length; at++) {
      const turned = Buffer.from(file)
      turned[at]! ^= 0xff
      const form = ordinaryForm(turned)
      if (form) expect(form.length).toBeLessThan(file.length)
    }
    expect(ordinaryForm(Buffer.from('%PDF-1.7 plain'))).toBeNull()
  })
})
