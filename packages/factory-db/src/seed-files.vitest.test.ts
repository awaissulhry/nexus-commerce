import { createHash, randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { SEED_FONT } from './seed-font'
import { SEED_PDF_BYTES, seedFile, seedFileBytes, seedFileKey, seedFileKeyProblem, seedFileSha256, type SeedFileFacts } from './seed-files'
import { SEED_PICTURES } from './seed-pictures'

/**
 * The seeded files' bytes and keys (B-W2b-F59), pure: every content type a seed uses gets a small valid file of that type,
 * exactly the row's size, the same bytes every time; a key is checked against the files platform's own rule.
 */

const TENANT = '3e8ca154-711d-8707-a6a0-3b0995460ad4'
const COMPANY = 'e3ad7a90-a8ef-8c7d-a94c-e5abf1e85fb2'
const facts = (contentType: string, sizeBytes: number, originalName = 'Seed file (è made-up).bin'): SeedFileFacts => ({ id: '00000000-0000-8000-8000-000000000001', originalName, contentType, sizeBytes })
const crc32 = (data: Buffer): number => {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}
/** A baseline JPEG's [width, height], from its SOF0 segment. */
const jpegSize = (body: Buffer): [number, number] => {
  let at = 2
  while (body[at + 1] !== 0xc0) at += 2 + body.readUInt16BE(at + 2)
  return [body.readUInt16BE(at + 7), body.readUInt16BE(at + 5)]
}

describe('seedFileBytes: a valid file of the row’s type, exactly its size', () => {
  it('makes a PNG whose chunks are whole, with good CRCs, a 64 × 64 one-colour image and the name in a text chunk', () => {
    const body = seedFileBytes(facts('image/png', 4096, 'Seed brand P1 logo.png'))
    expect(body.length).toBe(4096)
    expect(body.subarray(0, 8).toString('latin1')).toBe('\x89PNG\r\n\x1a\n')
    const chunks: string[] = []
    for (let at = 8; at < body.length; ) {
      const length = body.readUInt32BE(at)
      const type = body.subarray(at + 4, at + 8).toString('latin1')
      expect(body.readUInt32BE(at + 8 + length), type).toBe(crc32(body.subarray(at + 4, at + 8 + length)))
      if (type === 'IHDR') expect([body.readUInt32BE(at + 8), body.readUInt32BE(at + 12)]).toEqual([64, 64])
      if (type === 'IDAT') expect(inflateSync(body.subarray(at + 8, at + 8 + length)).length).toBe(64 * 9)
      if (type === 'tEXt') expect(body.subarray(at + 8, at + 8 + length).toString('latin1')).toMatch(/^Comment\0seed file /)
      chunks.push(type)
      at += 12 + length
    }
    expect(chunks).toEqual(['IHDR', 'PLTE', 'tEXt', 'IDAT', 'IEND'])
  })

  it('makes a baseline JPEG: start marker, the JFIF segment first, COM segments, the picture and its end marker', () => {
    const body = seedFileBytes(facts('image/jpeg', 6144, 'Seed sample jacket front.jpg'))
    expect(body.length).toBe(6144)
    expect([body[0], body[1], body[2], body[3]]).toEqual([0xff, 0xd8, 0xff, 0xe0])
    expect(body.subarray(6, 10).toString('latin1')).toBe('JFIF')
    expect([body.at(-2), body.at(-1)]).toEqual([0xff, 0xd9])
    const markers: number[] = []
    for (let at = 2; body[at + 1] !== 0xda; at += 2 + body.readUInt16BE(at + 2)) markers.push(body[at + 1]!)
    expect(markers[0]).toBe(0xe0)
    expect(markers).toContain(0xfe)
    expect(markers).toContain(0xc0)
    expect(jpegSize(body)).toEqual([160, 160])
  })

  // owb-lead-pics: the portal Home and the order pages show the seed's pictures; the prototype draws coloured garments.
  it('makes a JPEG a garment picked from the name (its kind, then its colour words), the same every time; a small row keeps the grey one', () => {
    const garment = (key: string): Buffer => Buffer.from(SEED_PICTURES.find((picture) => picture.key === key)!.jpeg, 'base64')
    const scanOf = (jpeg: Buffer): Buffer => jpeg.subarray(jpeg.indexOf(Buffer.from([0xff, 0xda])))
    const shows = (name: string, sizeBytes = 4096): string | undefined => {
      const body = seedFileBytes(facts('image/jpeg', sizeBytes, name))
      return SEED_PICTURES.find((picture) => body.subarray(body.length - scanOf(garment(picture.key)).length).equals(scanOf(garment(picture.key))))?.key
    }
    expect(shows('Seed JKT-01 black.jpg')).toBe('jacketRed')
    expect(shows('Seed JKT-02.jpg')).toBe('jacketBlue')
    expect(shows('Seed team rider front.jpg')).toMatch(/^suit/)
    expect(shows('Seed racing gloves.jpg')).toBe('gloves')
    expect(shows('Seed suit, blue.jpg')).toBe('suitBlueWhite')
    expect(shows('Seed bench photo A1.jpg')).toBe(shows('Seed bench photo A1.jpg', 6144))
    // Every garment fits a 4096-byte row with its label (the size the seeds give their pictures).
    for (const picture of SEED_PICTURES) {
      expect(garment(picture.key).length + 4 + 'seed file 00000000-0000-8000-8000-000000000001'.length, picture.key).toBeLessThanOrEqual(4096)
      expect(jpegSize(garment(picture.key)), picture.key).toEqual([160, 160])
    }
    const small = seedFileBytes(facts('image/jpeg', 1024, 'Seed JKT-01 black.jpg'))
    expect(small.length).toBe(1024)
    expect(jpegSize(small)).toEqual([32, 32])
    expect(shows('Seed JKT-01 black.jpg', 1024)).toBeUndefined()
  })

  it('makes a PDF whose cross-reference table points at each object, padded in comments, with the name on its page', () => {
    for (const size of [SEED_PDF_BYTES, 20480, 20 * 1_048_576]) {
      const body = seedFileBytes(facts('application/pdf', size, 'Seed SDS A1:glue:v3.1:it.pdf'))
      expect(body.length).toBe(size)
      const text = body.toString('latin1')
      expect(text.startsWith('%PDF-1.4\n')).toBe(true)
      expect(text.endsWith('%%EOF\n')).toBe(true)
      const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1])
      expect(text.slice(startxref, startxref + 4)).toBe('xref')
      const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]))
      expect(offsets).toHaveLength(8)
      offsets.forEach((offset, index) => expect(text.slice(offset, offset + 8)).toBe(`${index + 1} 0 obj\n`))
      expect(text).toContain('(Seed SDS A1:glue:v3.1:it.pdf) Tj')
    }
  })

  // owr-s3-7b: the page prints in Inter, the design-system font, embedded: a viewer never stands in its own Helvetica or Arial.
  it('embeds Inter: a TrueType subset with a glyph for every printable ASCII character, its widths those of the font, no other font', () => {
    const text = seedFileBytes(facts('application/pdf', SEED_PDF_BYTES, 'Seed SDS A1.pdf')).toString('latin1')
    expect(text).not.toMatch(/Helvetica|Arial|\/Type1/)
    expect(text).toContain('/Font << /F1 4 0 R >>')
    expect(text).toContain('4 0 obj\n<< /Type /Font /Subtype /TrueType /BaseFont /SEEDIN+Inter-Regular /FirstChar 32 /LastChar 126 /Widths [')
    expect(text).toContain('/FontDescriptor 7 0 R /Encoding /WinAnsiEncoding >>')
    expect(text).toMatch(/7 0 obj\n<< \/Type \/FontDescriptor \/FontName \/SEEDIN\+Inter-Regular \/FontFamily \(Inter\) \/Flags 32 .* \/FontFile2 8 0 R >>/)
    // The font file: a FlateDecode stream that inflates to seed-font.ts's TrueType file, exactly (its length and SHA-256).
    const stream = /8 0 obj\n<< \/Length (\d+) \/Length1 (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(text)!
    const start = stream.index + stream[0].length
    expect(text.slice(start + Number(stream[1]), start + Number(stream[1]) + 10)).toBe('\nendstream')
    const ttf = inflateSync(Buffer.from(text.slice(start, start + Number(stream[1])), 'latin1'))
    expect([ttf.length, Number(stream[2])]).toEqual([SEED_FONT.length1, SEED_FONT.length1])
    expect(createHash('sha256').update(ttf).digest('hex')).toBe(SEED_FONT.sha256)
    const tables = new Map<string, Buffer>()
    for (let index = 0; index < ttf.readUInt16BE(4); index += 1) {
      const at = 12 + 16 * index
      tables.set(ttf.subarray(at, at + 4).toString('latin1'), ttf.subarray(ttf.readUInt32BE(at + 8), ttf.readUInt32BE(at + 8) + ttf.readUInt32BE(at + 12)))
    }
    expect(ttf.readUInt32BE(0)).toBe(0x00010000)
    expect([...tables.keys()]).toEqual(['OS/2', 'cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post'])
    expect(tables.get('maxp')!.readUInt16BE(4)).toBe(SEED_FONT.glyphCount)
    // Each character 32 … 126: a glyph of its own in the (3,1) format 4 cmap, and the page's width = its advance in 1/1000 em.
    const cmap = tables.get('cmap')!
    expect([cmap.readUInt16BE(2), cmap.readUInt16BE(4), cmap.readUInt16BE(6), cmap.readUInt16BE(12)]).toEqual([1, 3, 1, 4])
    const sub = cmap.subarray(cmap.readUInt32BE(8))
    const segX2 = sub.readUInt16BE(6)
    const glyphOf = (code: number): number => {
      for (let seg = 0; seg < segX2 / 2; seg += 1) {
        if (code > sub.readUInt16BE(14 + 2 * seg) || code < sub.readUInt16BE(16 + segX2 + 2 * seg)) continue
        expect(sub.readUInt16BE(16 + 3 * segX2 + 2 * seg)).toBe(0)
        return (code + sub.readUInt16BE(16 + 2 * segX2 + 2 * seg)) & 0xffff
      }
      return 0
    }
    const unitsPerEm = tables.get('head')!.readUInt16BE(18)
    const widths = /\/Widths \[([\d ]+)\]/.exec(text)![1]!.split(' ').map(Number)
    expect(widths).toEqual([...SEED_FONT.widths])
    const glyphs = new Set<number>()
    for (let code = 32; code <= 126; code += 1) {
      const glyph = glyphOf(code)
      expect(glyph, String.fromCharCode(code)).toBeGreaterThan(0)
      expect(glyph).toBeLessThan(SEED_FONT.glyphCount)
      glyphs.add(glyph)
      expect(widths[code - 32], String.fromCharCode(code)).toBe(Math.round((tables.get('hmtx')!.readUInt16BE(4 * glyph) * 1000) / unitsPerEm))
    }
    expect(glyphs.size).toBe(95)
    expect(glyphOf(0xe9)).toBe(0)
    // The name table keeps Inter's copyright and its licence line (OFL 1.1).
    const name = tables.get('name')!
    const utf16 = (words: string): Buffer => Buffer.from(words, 'utf16le').swap16()
    expect(name.includes(utf16('The Inter Project Authors'))).toBe(true)
    expect(name.includes(utf16('SIL Open Font License, Version 1.1'))).toBe(true)
  })

  it('makes an MP4 of whole boxes and a WebM whose Segment holds everything after its size', () => {
    const mp4 = seedFileBytes(facts('video/mp4', 4096))
    expect(mp4.length).toBe(4096)
    const boxes: string[] = []
    for (let at = 0; at < mp4.length; at += mp4.readUInt32BE(at)) boxes.push(mp4.subarray(at + 4, at + 8).toString('latin1'))
    expect(boxes).toEqual(['ftyp', 'moov', 'free', 'mdat', 'free'])
    const webm = seedFileBytes(facts('audio/webm', 4096))
    expect(webm.length).toBe(4096)
    expect(webm.readUInt32BE(0)).toBe(0x1a45dfa3)
    const segment = webm.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]))
    expect(Number(webm.readBigUInt64BE(segment + 4) & 0x00ff_ffff_ffff_ffffn)).toBe(webm.length - segment - 12)
  })

  it('makes a ZIP with one stored README.txt (its CRC right), and well-formed text files', () => {
    const zip = seedFileBytes(facts('application/zip', 4096, 'SEED-EP-0002.zip'))
    expect(zip.length).toBe(4096)
    expect(zip.readUInt32LE(0)).toBe(0x04034b50)
    const end = zip.length - 22
    expect(zip.readUInt32LE(end)).toBe(0x06054b50)
    const dataLength = zip.readUInt32LE(18)
    const data = zip.subarray(30 + 10, 30 + 10 + dataLength)
    expect(zip.readUInt32LE(14)).toBe(crc32(data))
    expect(data.toString('latin1')).toMatch(/^SEED-EP-0002\.zip\nMade-up seed file/)
    expect(zip.readUInt32LE(zip.readUInt32LE(end + 16))).toBe(0x02014b50)
    const xml = seedFileBytes(facts('application/xml', 1024, 'IT00000002022_00412.xml')).toString('latin1')
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<!-- Made-up seed file/)
    expect(xml).toContain('<SeedFile name="IT00000002022_00412.xml"')
    expect(seedFileBytes(facts('text/csv', 256, 'Seed widgets.csv')).toString('latin1')).toMatch(/^file;note\r\n"Seed widgets\.csv";"Made-up seed file [^"]*"\r\n$/)
    expect(seedFileBytes(facts('application/dxf', 4096)).toString('latin1')).toMatch(/\n0\nEOF\n$/)
    expect(seedFileBytes(facts('application/octet-stream', 4096)).toString('latin1')).toMatch(/^Seed file \(e made-up\)\.bin\nMade-up seed file/)
  })

  it('gives the same bytes for the same row and other bytes for another row; refuses a size too small for the type', () => {
    const one = facts('application/pdf', SEED_PDF_BYTES)
    expect(seedFileBytes(one).equals(seedFileBytes({ ...one }))).toBe(true)
    expect(seedFileSha256(one)).toBe(createHash('sha256').update(seedFileBytes(one)).digest('hex'))
    expect(seedFileSha256({ ...one, id: randomUUID() })).not.toBe(seedFileSha256(one))
    expect(() => seedFileBytes(facts('application/pdf', 300))).toThrow(/300 bytes cannot hold a valid application\/pdf file; it needs at least \d+/)
    // owr-s3-7b: the embedded Inter does not fit the 1–5 KB the seeds name for their PDFs (seedFile raises those rows).
    expect(() => seedFileBytes(facts('application/pdf', 4096))).toThrow(/4096 bytes cannot hold a valid application\/pdf file; it needs at least \d+/)
  })
})

describe('the seeded files’ keys follow the files platform’s rule', () => {
  const at = new Date('2026-10-28T08:00:00.000Z')
  const random = '25ce6eba-907d-8464-9f5a-0fec78359cde'
  const row = (storageKey: string, kind = 'DOCUMENT', companyId: string | null = COMPANY) => ({ id: random, companyId, kind, storageKey, createdAt: at })
  it('accepts the key an upload makes for the row, under legal/ exactly for the fiscal archive', () => {
    expect(seedFileKey({ tenantId: TENANT, companyId: COMPANY, kind: 'DOCUMENT', at, random })).toBe(`t/${TENANT}/c/${COMPANY}/2026/${random}`)
    expect(seedFileKeyProblem(TENANT, row(`t/${TENANT}/c/${COMPANY}/2026/${random}`))).toBeNull()
    expect(seedFileKeyProblem(TENANT, row(`legal/t/${TENANT}/c/${COMPANY}/2026/${random}`, 'FISCAL_ARCHIVE'))).toBeNull()
    expect(seedFileKeyProblem(TENANT, row(`t/${TENANT}/tenant/2026/${random}`, 'PHOTO', null))).toBeNull()
  })
  it('names a key no upload could make: a stray folder, another year, company or tenant, the legal store for the wrong kind', () => {
    expect(seedFileKeyProblem(TENANT, row(`t/${TENANT}/c/${COMPANY}/health/${random}`))).toMatch(/is not a key the files platform makes/)
    expect(seedFileKeyProblem(TENANT, row(`t/${TENANT}/c/${COMPANY}/2025/${random}`))).toMatch(/is not the key an upload makes for it/)
    expect(seedFileKeyProblem(TENANT, row(`t/${TENANT}/tenant/2026/${random}`))).toMatch(/is not the key an upload makes for it/)
    expect(seedFileKeyProblem(TENANT, row(`t/${COMPANY}/c/${COMPANY}/2026/${random}`))).toMatch(/is not the key an upload makes for it/)
    expect(seedFileKeyProblem(TENANT, row(`legal/t/${TENANT}/c/${COMPANY}/2026/${random}`))).toMatch(/is not the key an upload makes for it/)
    expect(seedFileKeyProblem(TENANT, row(`t/${TENANT}/c/${COMPANY}/2026/${random}`, 'FISCAL_ARCHIVE'))).toMatch(/is not the key an upload makes for it/)
  })
  it('seedFile adds the hash of the bytes, takes the key year from createdAt, and refuses a row whose key breaks the rule otherwise', () => {
    const base = { id: random, companyId: COMPANY, recordType: 'Company', recordId: COMPANY, kind: 'DOCUMENT' as const, originalName: 'Seed cost sheet.pdf', contentType: 'application/pdf', sizeBytes: SEED_PDF_BYTES, storeAccountId: random, createdAt: at }
    expect(seedFile(TENANT, { ...base, storageKey: `t/${TENANT}/c/${COMPANY}/2026/${random}` }).sha256).toBe(seedFileSha256(base))
    expect(() => seedFile(TENANT, { ...base, storageKey: `t/${TENANT}/c/${COMPANY}/safety/${random}` })).toThrow(/is not a key the files platform makes/)
    // A row dated in the seeds' moving future (seedAt) may fall in the next year: the key takes the year of its createdAt.
    const later = seedFile(TENANT, { ...base, createdAt: new Date('2027-01-12T09:00:00.000Z'), storageKey: `t/${TENANT}/c/${COMPANY}/2026/${random}` })
    expect(later.storageKey).toBe(`t/${TENANT}/c/${COMPANY}/2027/${random}`)
    expect(() => seedFile(TENANT, { ...base, storageKey: `t/${TENANT}/tenant/2026/${random}` })).toThrow(/is not the key an upload makes for it/)
    const source = { ...base, id: randomUUID(), originalName: 'Seed certificate.pdf' }
    expect(seedFile(TENANT, { ...base, storageKey: `t/${TENANT}/c/${COMPANY}/2026/${random}` }, { bytesOf: source }).sha256).toBe(seedFileSha256(source))
  })
  // owr-s3-7b: a seed names 1–5 KB for its PDFs; the embedded Inter needs about 9 KB, so seedFile raises such a row.
  it('seedFile raises a PDF row under SEED_PDF_BYTES to it (and the row a copy names); a bigger PDF and every other type keep their size', () => {
    const storageKey = `t/${TENANT}/c/${COMPANY}/2026/${random}`
    const base = { id: random, companyId: COMPANY, recordType: 'Company', recordId: COMPANY, kind: 'DOCUMENT' as const, originalName: 'Seed cost sheet.pdf', contentType: 'application/pdf', storeAccountId: random, storageKey, createdAt: at }
    const small = seedFile(TENANT, { ...base, sizeBytes: 2048 })
    expect(small.sizeBytes).toBe(SEED_PDF_BYTES)
    expect(small.sha256).toBe(seedFileSha256({ ...base, sizeBytes: SEED_PDF_BYTES }))
    expect(seedFileBytes({ ...base, sizeBytes: small.sizeBytes }).length).toBe(SEED_PDF_BYTES)
    expect(seedFile(TENANT, { ...base, contentType: 'application/pdf; charset=binary', sizeBytes: 1024 }).sizeBytes).toBe(SEED_PDF_BYTES)
    expect(seedFile(TENANT, { ...base, sizeBytes: 20480 }).sizeBytes).toBe(20480)
    expect(seedFile(TENANT, { ...base, kind: 'PHOTO', originalName: 'Seed JKT-01 black.jpg', contentType: 'image/jpeg', sizeBytes: 4096 }).sizeBytes).toBe(4096)
    expect(seedFile(TENANT, { ...base, originalName: 'Seed widgets.csv', contentType: 'text/csv', sizeBytes: 256 }).sizeBytes).toBe(256)
    // A copy holds its source's bytes: the source row as a seed wrote it (2 KB) is raised the same way.
    const source = { ...base, id: randomUUID(), originalName: 'Seed certificate.pdf', sizeBytes: 2048 }
    const copy = seedFile(TENANT, { ...base, sizeBytes: 2048 }, { bytesOf: source })
    expect([copy.sizeBytes, copy.sha256]).toEqual([SEED_PDF_BYTES, seedFileSha256({ ...source, sizeBytes: SEED_PDF_BYTES })])
  })
})
