import sharp from 'sharp'

/**
 * Images server (2026-12-24) — what a file given as a photo is, in words for a person. The file's own bytes decide, never
 * its name or the type the browser says. A refusal stops the file; a note goes with a photo that is kept (too small for a
 * channel: the photo may still be wanted in the library).
 */

export const PHOTO_MAX_BYTES = 50 * 1024 * 1024
/** Amazon and eBay refuse a photo under this longest side; under the second one a buyer cannot zoom. */
export const PHOTO_MIN_EDGE = 500
export const PHOTO_ZOOM_EDGE = 1000
const MB = 1024 * 1024

/** A file refused, said to a person. `statusCode` as the HTTP answer: 400 wrong file, 413 too big. */
export class PhotoFileError extends Error {
  constructor(message: string, readonly statusCode: number, readonly code: string) { super(message); this.name = 'PhotoFileError' }
}

export interface PhotoFacts { format: string; mimeType: string; width: number; height: number; bytes: number; notes: string[] }

const MIME: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', tiff: 'image/tiff', avif: 'image/avif' }
export const sizeWords = (bytes: number) => bytes >= MB ? `${(bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const pixels = (n: number) => n.toLocaleString('en-US')

/** What a file is when it is not a photo Nexus can read, by its first bytes. */
function otherKind(buffer: Buffer): string {
  const head = buffer.subarray(0, 512).toString('latin1')
  const brand = head.slice(4, 8) === 'ftyp' ? head.slice(8, 12) : ''
  if (/^(heic|heix|hevc|mif1|msf1|heim|heis)$/.test(brand)) return 'This is an iPhone photo (HEIC). No channel takes it. Save it as JPG, then add it.'
  if (brand || /^\x1aE\xdf\xa3/.test(head)) return 'This is a video. Add it under Videos.'
  if (head.startsWith('%PDF')) return 'This is a PDF, not a photo. Save the page as JPG or PNG, then add it.'
  if (/<svg[\s>]/i.test(head)) return 'This is a drawing (SVG). No channel takes it. Save it as PNG, then add it.'
  if (head.startsWith('PK')) return 'This is a ZIP or an Office file, not a photo. Open it, then add the photos in it.'
  return 'This file is not a photo Nexus can read. Use JPG, PNG or WebP.'
}

/** Notes for a photo that is kept: what a channel will say about its size. */
export function photoSizeNotes(width: number, height: number): string[] {
  const edge = Math.max(width, height)
  if (edge < PHOTO_MIN_EDGE) return [`${pixels(edge)} px. Too small: Amazon and eBay want ${PHOTO_MIN_EDGE} px or more.`]
  if (edge < PHOTO_ZOOM_EDGE) return [`${pixels(edge)} px. Amazon wants ${pixels(PHOTO_ZOOM_EDGE)} px or more, so buyers can zoom.`]
  return []
}

export async function inspectPhotoFile(buffer: Buffer): Promise<PhotoFacts> {
  if (!buffer.length) throw new PhotoFileError('This file is empty.', 400, 'EMPTY')
  if (buffer.length > PHOTO_MAX_BYTES) throw new PhotoFileError(`This file is ${sizeWords(buffer.length)}. Nexus takes photos up to ${PHOTO_MAX_BYTES / MB} MB.`, 413, 'TOO_BIG')
  if (/<svg[\s>]/i.test(buffer.subarray(0, 512).toString('latin1'))) throw new PhotoFileError(otherKind(buffer), 400, 'WRONG_KIND')
  let meta: sharp.Metadata
  try { meta = await sharp(buffer, { limitInputPixels: false }).metadata() } catch { throw new PhotoFileError(otherKind(buffer), 400, 'WRONG_KIND') }
  // sharp names AVIF "heif" with its own compression; a real HEIC cannot be decoded here.
  const format = meta.format === 'heif' ? (meta.compression === 'av1' ? 'avif' : 'heic') : String(meta.format)
  if (!MIME[format] || !meta.width || !meta.height) throw new PhotoFileError(otherKind(buffer), 400, 'WRONG_KIND')
  // A photo turned by its camera mark (EXIF) is shown turned: its width and height as people see it.
  const turned = (meta.orientation ?? 1) >= 5
  const width = turned ? meta.height : meta.width, height = turned ? meta.width : meta.height
  return { format, mimeType: MIME[format], width, height, bytes: buffer.length, notes: photoSizeNotes(width, height) }
}

export interface PhotoChange {
  /** In the pixels a person sees (after the camera's own turn). */
  crop?: { x: number; y: number; width: number; height: number }
  /** Degrees, clockwise; 90, 180 or 270 keep every pixel. */
  rotate?: number
  flipH?: boolean
  flipV?: boolean
  /** White on the short sides until the photo is square. */
  square?: boolean
}
export const changesPhoto = (change: PhotoChange) => !!change.crop || (typeof change.rotate === 'number' && change.rotate % 360 !== 0) || !!change.flipH || !!change.flipV || !!change.square

/** A changed copy of a photo, in the photo's own format, best quality. The order is crop, turn, mirror, square. */
export async function changePhoto(buffer: Buffer, change: PhotoChange): Promise<{ buffer: Buffer; extension: string }> {
  const facts = await inspectPhotoFile(buffer)
  const keep = facts.format === 'png' ? 'png' : facts.format === 'webp' ? 'webp' : 'jpeg'
  // Every step works on real pixels: sharp runs one crop and one turn per pipeline, in its own order.
  let raw = await sharp(buffer).rotate().png({ compressionLevel: 0 }).toBuffer()
  if (change.crop) {
    const left = Math.max(0, Math.min(facts.width - 1, Math.round(change.crop.x))), top = Math.max(0, Math.min(facts.height - 1, Math.round(change.crop.y)))
    const width = Math.max(1, Math.min(facts.width - left, Math.round(change.crop.width))), height = Math.max(1, Math.min(facts.height - top, Math.round(change.crop.height)))
    raw = await sharp(raw).extract({ left, top, width, height }).png({ compressionLevel: 0 }).toBuffer()
  }
  if (change.rotate && change.rotate % 360 !== 0) raw = await sharp(raw).rotate(((Math.round(change.rotate) % 360) + 360) % 360, { background: '#ffffff' }).png({ compressionLevel: 0 }).toBuffer()
  if (change.flipH || change.flipV) {
    let image = sharp(raw)
    if (change.flipH) image = image.flop()
    if (change.flipV) image = image.flip()
    raw = await image.png({ compressionLevel: 0 }).toBuffer()
  }
  let last = sharp(raw)
  if (change.square) {
    const { width = 0, height = 0 } = await sharp(raw).metadata()
    const side = Math.max(width, height), x = side - width, y = side - height
    last = last.extend({ left: Math.floor(x / 2), right: Math.ceil(x / 2), top: Math.floor(y / 2), bottom: Math.ceil(y / 2), background: '#ffffff' })
  }
  const out = keep === 'png' ? last.png() : keep === 'webp' ? last.webp({ quality: 92 }) : last.flatten({ background: '#ffffff' }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
  return { buffer: await out.toBuffer(), extension: keep === 'jpeg' ? 'jpg' : keep }
}
