import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { doesNotOpenWords } from '@nexus/factory-domain/files/opens'
import { bytesToLookAt, doesNotOpen, fileOpens, turns } from './opens'

/** What is asked of a file before its upload is confirmed: no only where nobody could use it. */

const picture = (width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background: '#a83' } })
const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic', 'latin1'), Buffer.alloc(200)])
const words = Buffer.from('<html>made-up: a page saved under another name</html>')

/** As the server asks: only the first bytes that it reads of a file of this type. */
const asked = (contentType: string, file: Buffer) => fileOpens(contentType, file.subarray(0, bytesToLookAt(contentType, file.length) ?? 0), file.length)

describe('a file that arrived is what it says', () => {
  it('a picture that opens is taken, under whichever name of a picture it came', async () => {
    const [jpeg, progressive, png, webp] = [await picture().jpeg().toBuffer(), await picture().jpeg({ progressive: true }).toBuffer(), await picture().png().toBuffer(), await picture().webp().toBuffer()]
    for (const file of [jpeg, progressive, png, webp]) for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/heic']) expect(await asked(type, file), type).toBe(true)
  })

  it('an iPhone’s HEIC is taken under every name of a picture: a photo that somebody took is never lost to its name', async () => {
    // One that says it is a HEIC may begin with any name of the family.
    for (const brand of ['heif', 'MiHE', 'avif']) expect(await asked('image/heic', Buffer.concat([heic.subarray(0, 8), Buffer.from(brand, 'latin1'), heic.subarray(12)])), brand).toBe(true)
    for (const brand of ['heic', 'heix', 'hevc', 'mif1', 'msf1']) {
      const photo = Buffer.concat([heic.subarray(0, 8), Buffer.from(brand, 'latin1'), heic.subarray(12)])
      for (const type of ['image/heic', 'image/jpeg', 'image/png', 'image/webp']) expect(await asked(type, photo), `${brand} as ${type}`).toBe(true)
    }
  })

  it('what a tablet’s bad camera gives is taken: a photo all black, one of a single point, one of a dark hall', async () => {
    const black = await sharp({ create: { width: 1280, height: 960, channels: 3, background: '#000' } }).jpeg({ quality: 60 }).toBuffer()
    const point = await picture(1, 1).jpeg().toBuffer()
    const dark = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 4, sigma: 3 } } }).jpeg({ quality: 30 }).toBuffer()
    for (const photo of [black, point, dark]) expect(await asked('image/jpeg', photo)).toBe(true)
  })

  it('a photo with the words of a camera before, between and behind its parts is taken, and one that was cut: it still shows what is there', async () => {
    const jpeg = await picture(800, 600).jpeg().toBuffer()
    const long = Buffer.concat([Buffer.from([0xff, 0xe2, 0xff, 0xff]), Buffer.alloc(65_533, 1)])
    const withWords = Buffer.concat([jpeg.subarray(0, 2), ...Array.from({ length: 20 }, () => long), jpeg.subarray(2)])
    expect(withWords.length).toBeGreaterThan(1_048_576)
    expect(await asked('image/jpeg', withWords)).toBe(true)
    expect(await asked('image/jpeg', Buffer.concat([jpeg, Buffer.alloc(5_000, 7)]))).toBe(true)
    expect(await asked('image/jpeg', jpeg.subarray(0, jpeg.length - 2))).toBe(true)
    expect(await asked('image/jpeg', jpeg.subarray(0, Math.floor(jpeg.length * 0.8)))).toBe(true)
  })

  it('a picture that nobody sees is not: another kind of file, a head alone, a PNG or a WebP that was cut', async () => {
    const noise = sharp({ create: { width: 300, height: 200, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
    const [png, webp] = [await noise.clone().png().toBuffer(), await noise.clone().webp().toBuffer()]
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      expect(await asked(type, words), type).toBe(false)
      expect(await asked(type, Buffer.from('%PDF-1.4')), type).toBe(false)
    }
    expect(await asked('image/heic', words)).toBe(false)
    expect(await asked('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).toBe(false)
    expect(await asked('image/png', png.subarray(0, png.length >> 1))).toBe(false)
    expect(await asked('image/webp', webp.subarray(0, webp.length >> 1))).toBe(false)
    // A page of drawing commands is no photo, whatever a program could make of it.
    expect(await asked('image/png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).toBe(false)
  })

  it('a very large picture is judged by its first bytes, in no time', async () => {
    const png = await picture(5_000, 4_000).png().toBuffer()
    const cut = png.subarray(0, png.length - 200)
    expect(await asked('image/png', cut)).toBe(true)
  })

  it('one that is held whole while it is opened is judged so from a smaller size on, and many at once are opened one after the other', async () => {
    const noise = sharp({ create: { width: 2_100, height: 2_000, channels: 3, background: '#000' } })
    const cut = (png: Buffer) => png.subarray(0, png.length >> 1)
    expect(await asked('image/png', cut(await noise.clone().png({ progressive: true }).toBuffer()))).toBe(true)
    expect(await asked('image/png', cut(await noise.clone().toColourspace('rgb16').png().toBuffer()))).toBe(true)
    expect(await asked('image/png', cut(await noise.clone().png().toBuffer()))).toBe(false)
    const small = await picture().png().toBuffer()
    // A broken one in between stops nobody behind it.
    expect(await Promise.all([small, cut(small), small, small].map((png) => asked('image/png', png)))).toEqual([true, false, true, true])
  })

  it('a row of work goes one after the other, and one that fails stops nobody behind it', async () => {
    const inRow = turns()
    let [now, most] = [0, 0]
    const work = (answer: number) => async () => {
      most = Math.max(most, ++now)
      await new Promise((resolve) => setTimeout(resolve, 2))
      now--
      if (answer === 2) throw new Error('made-up')
      return answer
    }
    expect((await Promise.allSettled([1, 2, 3, 4].map((answer) => inRow(work(answer))))).map((done) => (done.status === 'fulfilled' ? done.value : 'failed'))).toEqual([1, 'failed', 3, 4])
    expect(most).toBe(1)
  })

  it('a PDF begins like one, near its start; one with a password is a PDF', async () => {
    expect(await asked('application/pdf', Buffer.from('%PDF-1.7\nanything'))).toBe(true)
    expect(await asked('application/pdf', Buffer.concat([Buffer.alloc(500, 0x20), Buffer.from('%PDF-1.4')]))).toBe(true)
    expect(await asked('application/pdf', words)).toBe(false)
    expect(await asked('application/pdf', Buffer.concat([Buffer.alloc(5_000, 0x20), Buffer.from('%PDF-1.4')]))).toBe(false)
  })

  it('any other file is not looked at', async () => {
    for (const type of ['text/csv', 'application/zip', 'audio/webm', 'video/mp4', 'application/xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']) {
      expect(bytesToLookAt(type, 100)).toBeNull()
      expect(doesNotOpenWords(type)).toBeNull()
      expect(await fileOpens(type, words)).toBe(true)
    }
  })

  it('the no is said in both languages, and says what to do', () => {
    for (const type of ['image/heic', 'application/pdf']) {
      const [issue] = doesNotOpen(type).issues ?? []
      expect(issue).toMatchObject({ path: 'refusal/FILE_DOES_NOT_OPEN', message: doesNotOpen(type).message, words: { en: doesNotOpen(type).message } })
      expect(issue!.words!.it).toMatch(/inviare quell/)
    }
  })
})
