import sharp from 'sharp'

/**
 * A photo as it may leave the house: written again as a JPEG, turned as the camera held it, at most SIDE points on a side, with nothing in it
 * but the picture (no place, no device, no day, no name). Null: it does not open, so it is not sent.
 */
const SIDE = 2400
const POINTS_AT_MOST = 100_000_000
const MAX_SECONDS = 20

export async function plainPhoto(bytes: Buffer): Promise<Buffer | null> {
  try {
    return await sharp(bytes, { limitInputPixels: POINTS_AT_MOST, failOn: 'error', pages: 1 })
      .timeout({ seconds: MAX_SECONDS })
      .rotate()
      .resize({ width: SIDE, height: SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .jpeg({ quality: 88 })
      .toBuffer()
  } catch {
    return null
  }
}
