import sharp from 'sharp'

/**
 * Images server (2026-12-24) — a photo as Amazon's ZIP takes it. A good JPEG goes in as it is, byte for byte: making it again
 * made it bigger (quality 100) and never better. Any other photo becomes a JPEG copy: upright, on white, small enough.
 */

/** Amazon: at most 10 MB per photo in Image Manager, at most 10,000 px on the longest side. */
export const AMAZON_JPEG_MAX_BYTES = 10 * 1024 * 1024
const MAX_EDGE = 10_000
/** The longest side of a copy: `SMALL` = good and small (buyers can zoom from 1,000 px), `MAX` = as big as Amazon takes. */
export const JPEG_PROFILES = { SMALL: 2500, MAX: MAX_EDGE } as const
export type JpegProfile = keyof typeof JPEG_PROFILES
const FORMATS = ['jpeg', 'png', 'webp', 'tiff', 'gif', 'heif']

export interface AmazonJpeg { asIs: boolean; buffer: Buffer; width: number; height: number; source: { bytes: number; width: number; height: number } }

export async function toAmazonJpeg(source: Buffer, profile: JpegProfile = 'SMALL'): Promise<AmazonJpeg> {
  const meta = await sharp(source, { limitInputPixels: 200_000_000, failOn: 'warning' }).metadata()
  if (!meta.format || !FORMATS.includes(meta.format) || !meta.width || !meta.height || (meta.pages ?? 1) !== 1) throw new Error('Use a single-frame JPEG, PNG, WebP, TIFF or GIF image.')
  const turned = (meta.orientation ?? 1) >= 5
  const width = turned ? meta.height : meta.width, height = turned ? meta.width : meta.height
  const from = { bytes: source.length, width, height }
  if (meta.format === 'jpeg' && (meta.orientation ?? 1) === 1 && (meta.space === 'srgb' || meta.space === 'b-w') && source.length <= AMAZON_JPEG_MAX_BYTES && Math.max(width, height) <= MAX_EDGE) {
    // Its end is read too: a photo cut off in a transfer must not go to Amazon.
    await sharp(source, { limitInputPixels: 200_000_000, failOn: 'truncated' }).stats()
    return { asIs: true, buffer: source, width, height, source: from }
  }
  for (const [edge, quality] of [[JPEG_PROFILES[profile], 90], [JPEG_PROFILES[profile], 82], [5000, 82], [2500, 82], [2500, 70]] as const) {
    const { data, info } = await sharp(source, { limitInputPixels: 200_000_000, failOn: 'warning' }).rotate()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).toColourspace('srgb')
      .jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer({ resolveWithObject: true })
    if (data.length <= AMAZON_JPEG_MAX_BYTES) return { asIs: false, buffer: data, width: info.width, height: info.height, source: from }
  }
  throw new Error('This photo stays over 10 MB as a JPEG. Use a smaller photo.')
}

/** About how many bytes a photo takes in the ZIP, before it was ever read: from what the library knows of it. */
export function guessZipBytes(photo: { mimeType: string | null; fileSize: number | null; width: number | null; height: number | null }, profile: JpegProfile = 'SMALL'): number {
  const jpeg = photo.mimeType === 'image/jpeg' || photo.mimeType === 'image/jpg'
  if (jpeg && photo.fileSize && photo.fileSize <= AMAZON_JPEG_MAX_BYTES) return photo.fileSize
  const width = photo.width ?? 2000, height = photo.height ?? 2000, scale = Math.min(1, JPEG_PROFILES[profile] / Math.max(width, height))
  // A product photo at quality 90 takes about 0.2 bytes a pixel.
  return Math.min(AMAZON_JPEG_MAX_BYTES, Math.round(width * scale * height * scale * 0.2))
}
