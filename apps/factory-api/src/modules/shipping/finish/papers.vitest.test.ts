import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { pdfPages } from '../shipment-pack/pdf-merge'
import { pdfFlatText } from '../../../platform/documents/testing/pdf-text'
import { fileAsPdf, givenLabelAsPdf, joinPapers, labelOpens } from './papers'

const picture = () => sharp({ create: { width: 60, height: 90, channels: 4, background: { r: 20, g: 80, b: 160, alpha: 0.6 } } })
/** The file store gives these bytes. */
const from = (read: typeof fileAsPdf) => (contentType: string, bytes: Uint8Array | null) => read({ storage: { read: async () => bytes } } as never, {} as never, { contentType, storeAccountId: 'a', storageKey: 'k' })
const stored = from(fileAsPdf)
const given = from(givenLabelAsPdf)

/** A one page paper; `list`: what its list of objects says. */
function paper(list: string): Buffer {
  let file = '%PDF-1.5\n'
  for (const [index, object] of ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>'].entries()) file += `${index + 1} 0 obj\n${object}\nendobj\n`
  const data = deflateSync(Buffer.alloc(1))
  const start = file.length
  return Buffer.from(`${file}4 0 obj\n<< /Type /XRef /W [0 0 0] /Index [${list}] /Size 5 /Root 1 0 R /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data.toString('latin1')}\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`, 'latin1')
}

describe('a courier’s own label among the papers', () => {
  it('a picture of it is a page; one that does not open is left out, and nothing else stops', async () => {
    const png = await picture().png().toBuffer()
    const jpeg = await picture().flatten().jpeg().toBuffer()
    for (const [type, bytes] of [['image/png', png], ['image/jpeg', jpeg]] as const) {
      const pages = await stored(type, bytes)
      expect(pages, type).toHaveLength(1)
      expect(pdfPages(pages[0]!), type).toBe(1)
    }
    const at = png.indexOf('IDAT')
    const damaged = Buffer.from(png)
    damaged.fill(0, at + 8, at + 24)
    expect(await stored('image/png', damaged)).toEqual([])
    expect(await stored('image/png', png.subarray(0, at + 12))).toEqual([])
    expect(await stored('image/jpeg', jpeg.subarray(0, 24))).toEqual([])
  })

  it('one that cannot be read prints a page that says so, in both languages; a good one prints as it is', async () => {
    const png = await picture().png().toBuffer()
    const [good] = await stored('image/png', png)
    expect(await given('image/png', png)).toHaveLength(1)
    expect((await given('application/pdf', good!))[0]).toBe(good)
    // A picture that does not open; a paper that is none; a file that is gone.
    const small = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64')
    for (const [type, bytes] of [['image/png', small], ['application/pdf', Buffer.from('%PDF-1.4 seed')], ['image/jpeg', null]] as const) {
      const pages = await given(type, bytes)
      expect(pages, type).toHaveLength(1)
      const text = pdfFlatText(Buffer.from(pages[0]!))
      expect(text).toContain('This label cannot be read')
      expect(text).toContain('Questa etichetta non si può leggere')
      expect(pdfPages(joinPapers('t', pages, [good!]).pdf)).toBe(2)
    }
    // A WebP, as a phone or a browser saves it, is a page like the others.
    const webp = await picture().webp({ lossless: true }).toBuffer()
    expect(pdfPages((await stored('image/webp', webp))[0]!)).toBe(1)
    expect(await stored('image/webp', webp.subarray(0, 40))).toEqual([])
    // What only a label printer reads was never a page here.
    expect(await given('application/zpl', Buffer.from('^XA^XZ'))).toEqual([])
  })

  it('prints the points as they are, also where a colour is see-through or a list of colours comes along', async () => {
    // A bar in black beside white, in four ways to write it.
    const made = async (colour: number, row: readonly number[], parts: readonly (readonly [string, readonly number[]])[]) => {
      const chunk = (type: string, data: Buffer) => {
        const out = Buffer.alloc(data.length + 12)
        out.writeUInt32BE(data.length)
        out.write(type, 4, 'latin1')
        data.copy(out, 8)
        out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8)
        return out
      }
      const head = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, colour, 0, 0, 0])
      const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...parts.map(([type, data]) => chunk(type, Buffer.from(data))), chunk('IDAT', deflateSync(Buffer.from([0, ...row]))), chunk('IEND', Buffer.alloc(0))])
      return Buffer.from((await given('image/png', png))[0]!).toString('latin1')
    }
    const list = Array.from({ length: 256 }, (_, index) => [255 - index, 255 - index, 255 - index]).flat()
    const grey = await made(0, [0, 255], [['tRNS', [0, 255]]])
    const listed = await made(3, [255, 0], [['PLTE', list], ['tRNS', [0]]])
    const colours = await made(2, [0, 0, 0, 255, 255, 255], [['PLTE', list]])
    const colour = await made(2, [0, 0, 0, 255, 255, 255], [['tRNS', [0, 255, 0, 255, 0, 255]]])
    for (const [name, pdf] of Object.entries({ grey, listed, colours, colour })) {
      expect(pdf, name).toMatch(/\/Subtype \/Image/)
      // No colour is left out by its number, and no point is read as a place in a list.
      expect(pdf, name).not.toMatch(/\/Mask \[|\/Indexed/)
    }
    // A plain list of colours stays one.
    expect(await made(3, [255, 0], [['PLTE', list]])).toMatch(/\/Indexed/)
  })

  it('a paper of theirs that cannot be read never keeps ours from printing', async () => {
    const [ours] = await stored('image/png', await picture().png().toBuffer())
    const from = performance.now()
    // Its list and its pages do not fit together.
    const theirs = Buffer.from(paper('0 2000000000').toString('latin1').replace('/Kids [3 0 R]', '/Kids [9 0 R]'), 'latin1')
    expect(pdfPages(joinPapers('t', [theirs], [ours!]).pdf)).toBe(1)
    expect(pdfPages(joinPapers('t', [paper('0 2000000000')], [ours!]).pdf)).toBe(2)
    expect(performance.now() - from).toBeLessThan(1_500)
  })

  it('one that just came is asked whether it opens; one that did not come yet, or is confirmed already, is not', async () => {
    const png = await picture().png().toBuffer()
    const [good] = await stored('image/png', png)
    const asked = (contentType: string, bytes: Uint8Array | null, status = 'PENDING_UPLOAD', quarantineReason: string | null = null) =>
      labelOpens({ storage: { read: async () => bytes } } as never, { withClient: async (read: (client: unknown) => unknown) => read({ storedFile: { findUnique: async () => ({ id: 'f', contentType, storeAccountId: 'a', storageKey: 'k', status, quarantineReason }) } }) } as never, 'f')
    expect([await asked('image/png', png), await asked('application/pdf', good!)]).toEqual([true, true])
    expect([await asked('image/png', png.subarray(0, 60)), await asked('application/pdf', Buffer.from('%PDF-1.4 seed')), await asked('image/jpeg', Buffer.from('seed'))]).toEqual([false, false, false])
    expect([await asked('image/png', null), await asked('image/png', png.subarray(0, 60), 'AVAILABLE'), await asked('image/png', null, 'DELETED'), await asked('image/png', null, 'DELETED', 'type_mismatch')]).toEqual([true, true, true, false])
  })
})
