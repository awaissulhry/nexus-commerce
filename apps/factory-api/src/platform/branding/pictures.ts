import { createInflate } from 'node:zlib'
import sharp from 'sharp'
import { imageSizeOf, LOGO_MAX_BYTES, logoTypeOf, type LogoContentType } from '@nexus/factory-domain/branding/rules'
import { pngRowsLength } from '../files/thumbs/codec/png'

/**
 * A person's picture (a logo, a picture of a look) opened with care. The PDF maker unpacks a PNG in a callback of its own, so a
 * broken one would end the process, not the paper; and a picture of a few kilobytes may hold gigabytes of points.
 *
 *   cleanPicture       at the upload: opened whole once, and written again (turned as its camera held it, eight bits, no strange
 *                      parts, at most PICTURE_SIDE_KEPT points on a side). What does not open, or is wider or higher than
 *                      PICTURE_SIDE_MAX points, is refused.
 *   printablePicture   before a PDF is painted: the bytes, when they open to the last one; else null, and the paper is printed
 *                      without the picture. Pictures from before the upload wrote them again are looked at here for the first time.
 *   pictureForPdf      the same for a photo or a label: a JPEG goes in as it is, for the PDF maker takes it over packed.
 */

/** Points on the longer side of what a person may send. */
export const PICTURE_SIDE_MAX = 4000
/** … and of what is kept: a picture as wide as the page is still sharp in print. */
export const PICTURE_SIDE_KEPT = 2400
const OPENING = { limitInputPixels: PICTURE_SIDE_MAX * PICTURE_SIDE_MAX, failOn: 'error', pages: 1 } as const
const MAX_SECONDS = 10

export type PictureRefusal = 'NOT_A_PICTURE' | 'TOO_LARGE'

export async function cleanPicture(bytes: Buffer): Promise<{ readonly bytes: Buffer; readonly contentType: LogoContentType } | PictureRefusal> {
  const contentType = logoTypeOf(bytes)
  const size = imageSizeOf(bytes)
  if (!contentType || !size) return 'NOT_A_PICTURE'
  if (size.width > PICTURE_SIDE_MAX || size.height > PICTURE_SIDE_MAX) return 'TOO_LARGE'
  try {
    // A picture of few colours stays one: written with all of them it would weigh many times more.
    const palette = (await sharp(bytes, OPENING).metadata()).isPalette
    for (const side of [PICTURE_SIDE_KEPT, 1600, 1000]) {
      const picture = sharp(bytes, OPENING).timeout({ seconds: MAX_SECONDS }).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).toColourspace('srgb')
      const written = contentType === 'image/png' ? await picture.png({ compressionLevel: 9, palette }).toBuffer() : await picture.jpeg({ quality: 92 }).toBuffer()
      if (written.length <= LOGO_MAX_BYTES) return { bytes: written, contentType }
    }
    return 'TOO_LARGE'
  } catch {
    return 'NOT_A_PICTURE'
  }
}

const looked = new WeakMap<Uint8Array, Promise<Buffer | null>>()

/** Looked at once for each picture a process keeps (./logo.ts keeps them by file). */
export function printablePicture(bytes: Uint8Array): Promise<Buffer | null> {
  const known = looked.get(bytes)
  if (known) return known
  const answer = opened(bytes).catch(() => null)
  looked.set(bytes, answer)
  return answer
}

const isWebp = (bytes: Uint8Array): boolean => {
  const head = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  return head.startsWith('RIFF') && head.endsWith('WEBP')
}

/** A photo, a drawing or a label from outside, before it is painted into a PDF; null: it does not open, and the paper says so or leaves it out. */
export async function pictureForPdf(bytes: Uint8Array): Promise<Buffer | null> {
  if (logoTypeOf(bytes) === 'image/jpeg' && imageSizeOf(bytes)) return Buffer.from(bytes)
  // The PDF maker does not know a WebP: it is written again, the same points.
  if (isWebp(bytes)) return sharp(Buffer.from(bytes), OPENING).timeout({ seconds: MAX_SECONDS }).toColourspace('srgb').png().toBuffer().catch(() => null)
  return printablePicture(bytes)
}

/** The pictures of a paper by their file: only those that open. */
export async function picturesForPdf(pictures: ReadonlyMap<string, Buffer>): Promise<Map<string, Buffer>> {
  const ready = new Map<string, Buffer>()
  for (const [id, bytes] of pictures) {
    const picture = await pictureForPdf(bytes)
    if (picture) ready.set(id, picture)
  }
  return ready
}

async function opened(bytes: Uint8Array): Promise<Buffer | null> {
  const size = imageSizeOf(bytes)
  if (!size) return null
  const picture = Buffer.from(bytes)
  if (size.width > PICTURE_SIDE_MAX || size.height > PICTURE_SIDE_MAX) {
    return sharp(picture, { ...OPENING, limitInputPixels: 100_000_000 }).timeout({ seconds: MAX_SECONDS }).resize({ width: PICTURE_SIDE_MAX, height: PICTURE_SIDE_MAX, fit: 'inside' }).png().toBuffer()
  }
  // Made very small: every line of it is read, few are held.
  await sharp(picture, OPENING).timeout({ seconds: MAX_SECONDS }).resize({ width: 16, height: 16, fit: 'inside' }).raw().toBuffer()
  if (logoTypeOf(picture) !== 'image/png') return picture
  if (!plainlyLaidOut(picture)) return sharp(picture, OPENING).timeout({ seconds: MAX_SECONDS }).toColourspace('srgb').png().toBuffer()
  return (await unpacks(picture, pngRowsLength(picture) ?? 0)) ? picture : null
}

/** The longest words in a PNG that the PDF maker reads. */
const WORDS_AT_MOST = 10_000

/**
 * Whether the parts of a PNG stand in the plain order that the PDF maker knows. Any other PNG that opens is written again, the same picture.
 */
function plainlyLaidOut(png: Buffer): boolean {
  const listOfColours = png[25] === 3
  if (png.toString('latin1', 12, 16) !== 'IHDR' || png.readUInt32BE(8) !== 13 || png[28] !== 0) return false
  let colours = false
  let points = false
  for (let at = 33; at + 12 <= png.length; ) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    if (at + 12 + length > png.length) return false
    if (type === 'IEND') return points && colours === listOfColours
    // One colour, or some of a list, that is see-through: written again, each point says it for itself.
    if (type === 'IHDR' || type === 'tRNS' || (type === 'tEXt' && length > WORDS_AT_MOST)) return false
    if (type === 'PLTE') {
      if (colours || points || !listOfColours || length === 0 || length % 3 !== 0 || length > 768) return false
      colours = true
    }
    if (type === 'IDAT') points = true
    at += 12 + length
  }
  return false
}

/** Whether the packed points of a PNG unpack to their end, as the PDF maker will do it, and to no more than its head says. */
function unpacks(png: Buffer, most: number): Promise<boolean> {
  return new Promise((resolve) => {
    const inflate = createInflate()
    let length = 0
    inflate.on('data', (part: Buffer) => {
      length += part.length
      if (length > most) {
        inflate.destroy()
        resolve(false)
      }
    })
    inflate.on('end', () => resolve(true))
    inflate.on('error', () => resolve(false))
    for (let at = 8; at + 12 <= png.length; ) {
      const length = png.readUInt32BE(at)
      if (png.toString('latin1', at + 4, at + 8) === 'IDAT') inflate.write(png.subarray(at + 8, at + 8 + length))
      at += 12 + length
    }
    inflate.end()
  })
}
