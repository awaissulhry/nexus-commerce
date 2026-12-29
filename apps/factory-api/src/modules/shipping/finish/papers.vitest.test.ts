import { deflateSync } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { pdfPages } from '../shipment-pack/pdf-merge'
import { pdfFlatText } from '../../../platform/documents/testing/pdf-text'
import { fileAsPdf, givenLabelAsPdf, joinPapers } from './papers'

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
    // What only a label printer reads was never a page here.
    expect(await given('application/zpl', Buffer.from('^XA^XZ'))).toEqual([])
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
})
