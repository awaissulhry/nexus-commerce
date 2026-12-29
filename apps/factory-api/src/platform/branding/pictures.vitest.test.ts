import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { imageSizeOf } from '@nexus/factory-domain/branding/rules'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { attachLooks } from '@nexus/factory-domain/documents/look/attached'
import { readyDesign, type PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { lookSample } from '@nexus/factory-domain/documents/look/sample'
import { renderDocumentPdf } from '../documents/pdf'
import { cleanPicture, PICTURE_SIDE_KEPT, PICTURE_SIDE_MAX, pictureForPdf, picturesForPdf, printablePicture } from './pictures'

/** A person's picture opened with care (./pictures.ts): a broken or a huge one is refused, and never ends the process that prints. */

const plain = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 20, g: 80, b: 160, alpha: 0.6 } } })
/** Points that do not pack well, so half of the bytes is half of the picture. */
const noise = () => sharp(Buffer.from(Array.from({ length: 200 * 200 * 4 }, (_, index) => (index * 7919) % 251)), { raw: { width: 200, height: 200, channels: 4 } })

describe('a picture at its upload', () => {
  it('is written again, the same picture, eight bits, whatever it was', async () => {
    const png = await cleanPicture(await plain(600, 200).toColourspace('rgb16').png({ progressive: true }).toBuffer())
    if (typeof png === 'string') throw new Error(png)
    expect(png.contentType).toBe('image/png')
    expect(await sharp(png.bytes).metadata()).toMatchObject({ width: 600, height: 200, depth: 'uchar', isProgressive: false, hasAlpha: true })
    // As its camera held it: a turned one stands upright.
    const jpeg = await cleanPicture(await plain(300, 100).flatten().jpeg().withMetadata({ orientation: 6 }).toBuffer())
    if (typeof jpeg === 'string') throw new Error(jpeg)
    expect([jpeg.contentType, imageSizeOf(jpeg.bytes)]).toEqual(['image/jpeg', { width: 100, height: 300 }])
  })

  it('is kept smaller when it has more points than a page shows', async () => {
    const wide = await cleanPicture(await plain(3600, 900).png().toBuffer())
    if (typeof wide === 'string') throw new Error(wide)
    expect(imageSizeOf(wide.bytes)).toEqual({ width: PICTURE_SIDE_KEPT, height: PICTURE_SIDE_KEPT / 4 })
  })

  it('is refused when it does not open, or has too many points', async () => {
    const whole = await noise().png().toBuffer()
    expect(await cleanPicture(whole.subarray(0, whole.length / 2))).toBe('NOT_A_PICTURE')
    expect(await cleanPicture(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('NOT_A_PICTURE')
    expect(await cleanPicture(await plain(PICTURE_SIDE_MAX + 1, 10).png().toBuffer())).toBe('TOO_LARGE')
  })
})

describe('a picture on its way to a paper', () => {
  it('is taken as it is when it opens; a broken one is left out, and the paper is printed', async () => {
    const whole = await noise().png().toBuffer()
    const cut = Buffer.from(whole.subarray(0, whole.length / 2))
    expect((await printablePicture(whole))!.equals(whole)).toBe(true)
    expect(await printablePicture(cut)).toBeNull()
    const clear = readyDesign('CLEAR')
    const design: PaperDesign = { ...clear, foot: [{ id: 'p', cells: [{ at: 0, span: 6, thing: { id: 'pic', kind: 'picture', fileId: '0190f0e2-7171-7000-8000-000000000001', height: 10 } }] }, ...clear.foot] }
    const company = { legalName: 'Pelletteria Fittizia S.r.l.', address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }, vatNumber: 'IT12345670009', fiscalCode: '12345670009', reaOffice: 'MI', reaNumber: '0000001', shareCapital: null, currency: 'EUR' }
    const printed = async (bytes: Buffer, lines: number) => {
      const input = lookSample('INVOICE', 'en', attachLooks({ ...company }, { INVOICE: { id: null, revision: 1, design, colour: null, pictures: async () => bytes } }), '2026-12-22')
      return (await renderDocumentPdf(composeDocument({ ...input, lines: Array.from({ length: lines }, () => input.lines[0]!) }))).toString('latin1')
    }
    expect(await printed(cut, 1)).not.toMatch(/\/Subtype \/Image/)
    // On every page, and in the file once (the picture and its see-through part).
    expect((await printed(whole, 120)).match(/\/Subtype \/Image/g)).toHaveLength(2)
  })

  it('of a photo or a label: what does not open is left out, and a JPEG goes in as it is, large or small', async () => {
    const whole = await noise().png().toBuffer()
    const cut = Buffer.from(whole.subarray(0, whole.length / 2))
    const photo = await plain(PICTURE_SIDE_MAX + 200, 300).flatten().jpeg().toBuffer()
    expect(await pictureForPdf(cut)).toBeNull()
    expect(await pictureForPdf(Buffer.from('not a picture'))).toBeNull()
    expect((await pictureForPdf(photo))!.equals(photo)).toBe(true)
    expect([...(await picturesForPdf(new Map([['a', whole], ['b', cut], ['c', photo]]))).keys()]).toEqual(['a', 'c'])
  })

  it('is written again when its parts do not stand in the plain order, and shows the same', async () => {
    const whole = await plain(23, 17).png().toBuffer()
    const end = whole.length - 12
    const part = Buffer.from([0, 0, 0, 3, 0x74, 0x52, 0x4e, 0x53, 0x30, 0x30, 0x30, 0, 0, 0, 0])
    part.writeUInt32BE(crc32(part.subarray(4, 11)), 11)
    // One part more than it needs, at two places; and one that comes line by line.
    for (const odd of [Buffer.concat([whole.subarray(0, end), part, whole.subarray(end)]), Buffer.concat([whole.subarray(0, 33), part, whole.subarray(33)]), await plain(23, 17).png({ progressive: true }).toBuffer()]) {
      const ready = await pictureForPdf(odd)
      expect(ready).not.toBeNull()
      expect(ready!.equals(odd)).toBe(false)
      expect((await sharp(ready!).ensureAlpha().raw().toBuffer()).equals(await sharp(whole).ensureAlpha().raw().toBuffer())).toBe(true)
      expect(await pictureForPdf(ready!)).toEqual(ready)
    }
  })

  it('unpacks to the size its head says and no further', async () => {
    const small = await plain(8, 8).png({ palette: false }).toBuffer()
    const at = small.indexOf('IDAT') - 4
    // More picture data than eight rows need.
    const packed = deflateSync(Buffer.alloc(8 * 1024 * 1024))
    const chunk = Buffer.alloc(packed.length + 12)
    chunk.writeUInt32BE(packed.length)
    chunk.write('IDAT', 4)
    packed.copy(chunk, 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, packed.length + 8)), packed.length + 8)
    const longer = Buffer.concat([small.subarray(0, at), chunk, small.subarray(at + 12 + small.readUInt32BE(at))])
    expect(longer.length).toBeLessThan(16 * 1024)
    expect((await pictureForPdf(small))!.equals(small)).toBe(true)
    expect(await pictureForPdf(longer)).toBeNull()
  })
})
