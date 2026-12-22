import { createInflate } from 'node:zlib'
import sharp from 'sharp'
import { imageSizeOf, LOGO_MAX_BYTES, logoTypeOf, type LogoContentType } from '@nexus/factory-domain/branding/rules'

/**
 * A person's picture (a logo, a picture of a look) opened with care. The PDF maker unpacks a PNG in a callback of its own, so a
 * broken one would end the process, not the paper; and a picture of a few kilobytes may hold gigabytes of points.
 *
 *   cleanPicture       at the upload: opened whole once, and written again (turned as its camera held it, eight bits, no strange
 *                      parts, at most PICTURE_SIDE_KEPT points on a side). What does not open, or is wider or higher than
 *                      PICTURE_SIDE_MAX points, is refused.
 *   printablePicture   before a PDF is painted: the bytes, when they open to the last one; else null, and the paper is printed
 *                      without the picture. Pictures from before the upload wrote them again are looked at here for the first time.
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

async function opened(bytes: Uint8Array): Promise<Buffer | null> {
  const size = imageSizeOf(bytes)
  if (!size) return null
  const picture = Buffer.from(bytes)
  if (size.width > PICTURE_SIDE_MAX || size.height > PICTURE_SIDE_MAX) {
    return sharp(picture, { ...OPENING, limitInputPixels: 100_000_000 }).timeout({ seconds: MAX_SECONDS }).resize({ width: PICTURE_SIDE_MAX, height: PICTURE_SIDE_MAX, fit: 'inside' }).png().toBuffer()
  }
  // Made very small: every line of it is read, few are held.
  await sharp(picture, OPENING).timeout({ seconds: MAX_SECONDS }).resize({ width: 16, height: 16, fit: 'inside' }).raw().toBuffer()
  return logoTypeOf(picture) !== 'image/png' || (await unpacks(picture)) ? picture : null
}

/** Whether the packed points of a PNG unpack to their end, as the PDF maker will do it. */
function unpacks(png: Buffer): Promise<boolean> {
  return new Promise((resolve) => {
    const inflate = createInflate()
    inflate.on('data', () => undefined)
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
