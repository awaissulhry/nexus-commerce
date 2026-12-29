import sharp from 'sharp'
import { imageSizeOf, logoTypeOf } from '@nexus/factory-domain/branding/rules'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { DOES_NOT_OPEN_PATH, doesNotOpenWords } from '@nexus/factory-domain/files/opens'

/**
 * Whether a file that arrived is what it says it is, asked once, before it is confirmed (./files.ts completeUpload: every door of an upload).
 * It says no only where nobody could use the file:
 *
 *   a picture   its first bytes are those of a JPEG, a PNG, a WebP or a HEIC, whichever of them it says; a JPEG has a head that says how large
 *               it is (one that was cut still shows what is there, on a page and on a paper); a PNG or a WebP opens to its end, for one that
 *               does not is missing on every paper. A larger one than MOST_POINTS is judged by its first bytes.
 *   a PDF       it begins as one. Whether a program can read all of it is not asked: a certificate with a password is a certificate.
 *
 * A HEIC is what an iPhone makes: whatever name it comes under, it is somebody's photo and can be opened where it was made, so it is kept.
 */

/** Points of a PNG or a WebP that are opened: as many as a paper takes (../branding/pictures.ts). */
const MOST_POINTS = 16_000_000
const MAX_SECONDS = 10
/** How far into a PDF its first words may stand (what readers allow), and how far into a JPEG or a HEIC its head is looked for. */
const PDF_HEAD = 1_024
const PICTURE_HEAD = 1_048_576

const HEIC_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']

type Picture = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic'

function pictureTypeOf(bytes: Uint8Array): Picture | null {
  const known = logoTypeOf(bytes)
  if (known) return known
  const head = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'image/webp'
  return head.slice(4, 8) === 'ftyp' && HEIC_BRANDS.includes(head.slice(8, 12)) ? 'image/heic' : null
}

/** How much of a file of this type is read to say it; null: it is not looked at. */
export function bytesToLookAt(contentType: string, sizeBytes: number): number | null {
  if (!doesNotOpenWords(contentType)) return null
  if (contentType === 'application/pdf') return Math.min(sizeBytes, PDF_HEAD)
  return contentType === 'image/png' || contentType === 'image/webp' ? sizeBytes : Math.min(sizeBytes, PICTURE_HEAD)
}

/** `bytes`: the first of the file, as many as bytesToLookAt says, or all of it. */
export async function fileOpens(contentType: string, bytes: Buffer, sizeBytes: number = bytes.length): Promise<boolean> {
  if (!doesNotOpenWords(contentType)) return true
  if (contentType === 'application/pdf') return bytes.subarray(0, PDF_HEAD).includes('%PDF-')
  const type = pictureTypeOf(bytes)
  if (!type) return false
  if (type === 'image/heic') return true
  const whole = bytes.length >= sizeBytes
  // Its head may stand behind a long list of the camera's own words.
  if (type === 'image/jpeg') return imageSizeOf(bytes) !== null || !whole || hasSize(bytes)
  return whole ? opensToItsEnd(bytes) : true
}

/** A camera may leave a few letters of its own between the parts of a JPEG: programs pass over them. */
async function hasSize(bytes: Buffer): Promise<boolean> {
  const said = await sharp(bytes, { limitInputPixels: false, failOn: 'none' }).metadata().catch(() => null)
  return Boolean(said?.width && said.height)
}

async function opensToItsEnd(bytes: Buffer): Promise<boolean> {
  try {
    const { width, height } = await sharp(bytes, { limitInputPixels: false, pages: 1 }).metadata()
    if (!width || !height) return false
    if (width * height > MOST_POINTS) return true
    // Made very small: every line of it is read, few are held.
    await sharp(bytes, { limitInputPixels: MOST_POINTS, failOn: 'error', pages: 1 }).timeout({ seconds: MAX_SECONDS }).resize({ width: 16, height: 16, fit: 'inside' }).raw().toBuffer()
    return true
  } catch (error) {
    // Too slow is no answer.
    return error instanceof Error && /timeout/i.test(error.message)
  }
}

/** The no, in words: for the page, and for whoever reads the answer. */
export function doesNotOpen(contentType: string): ValidationError {
  const words = doesNotOpenWords(contentType)!
  return new ValidationError(words.en, [{ path: DOES_NOT_OPEN_PATH, message: words.en, words }])
}
