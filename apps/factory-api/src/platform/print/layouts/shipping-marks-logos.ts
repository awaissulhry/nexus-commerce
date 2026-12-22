import sharp from 'sharp'

/**
 * The logos of a box label in black and white (box labels, 2026-12-22): a label printer has no grey and no colour. Each
 * picture is decoded ONCE per shipment, trimmed of its empty border, laid on white, its darkest shade stretched to black (a
 * pale logo still prints) and kept as a small grey raster; the ZPL cuts it to the printer's dots, the PDF embeds the PNG.
 *
 * The bytes are an upload: PNG and JPEG only (no SVG, which can name other files), a bounded byte and pixel count, a time
 * limit, one picture of the file. What cannot be decoded, or holds nothing visible, is left off the label: never an error.
 */

/** A logo's box on the label, in hundredths of a millimetre: across the label, 8.5 mm high (the approved picture). */
export const LOGO_BOX = Object.freeze({ width: 8970, height: 848 })
const RASTER_DPI = 600
const MAX_BYTES = 10 * 1024 * 1024
const MAX_PIXELS = 40_000_000
const MAX_SECONDS = 5
/** A shade darker than this is ink. */
const INK_BELOW = 160

export interface LogoArt {
  readonly width: number
  readonly height: number
  /** One byte a pixel, 0 black to 255 white. */
  readonly grey: Uint8Array
  /** The same in pure black and white. */
  readonly png: Buffer
}
/** By file id; a logo that is not here is not printed. */
export type MarkLogoArt = ReadonlyMap<string, LogoArt>

const rasterDots = (hundredths: number): number => Math.round((hundredths * RASTER_DPI) / 2540)

/**
 * The picture's shades on white; a white logo on a transparent ground prints by its shape. Null: nothing visible. `onClear`: the
 * whole picture has a transparent ground (a solid logo has none left once it is trimmed).
 */
function shadesOf(rgba: Uint8Array, onClear: boolean): Uint8Array | null {
  const grey = new Uint8Array(rgba.length / 4)
  let darkest = 255
  let mostOpaque = 0
  for (let at = 0; at < grey.length; at++) {
    const alpha = rgba[at * 4 + 3]!
    const light = 0.299 * rgba[at * 4]! + 0.587 * rgba[at * 4 + 1]! + 0.114 * rgba[at * 4 + 2]!
    grey[at] = Math.round((light * alpha + 255 * (255 - alpha)) / 255)
    darkest = Math.min(darkest, grey[at]!)
    mostOpaque = Math.max(mostOpaque, alpha)
  }
  if (darkest > 245) {
    if (mostOpaque < 128 || !onClear) return null
    for (let at = 0; at < grey.length; at++) grey[at] = 255 - rgba[at * 4 + 3]!
    return grey
  }
  if (darkest > 0) for (let at = 0; at < grey.length; at++) grey[at] = Math.round(((grey[at]! - darkest) * 255) / (255 - darkest))
  return grey
}

/** Whether the picture, as it was uploaded, has a transparent ground: read on a small copy, before anything is trimmed. */
async function onClearGround(bytes: Buffer, options: sharp.SharpOptions): Promise<boolean> {
  const { data } = await sharp(bytes, options).timeout({ seconds: MAX_SECONDS }).resize({ width: 200, height: 200, fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let at = 3; at < data.length; at += 4) if (data[at]! < 128) return true
  return false
}

async function logoArt(bytes: Buffer): Promise<LogoArt | null> {
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return null
  const options = { limitInputPixels: MAX_PIXELS, failOn: 'error', pages: 1 } as const
  const { format, width = 0, height = 0, hasAlpha } = await sharp(bytes, options).metadata()
  if ((format !== 'png' && format !== 'jpeg') || width * height === 0 || width * height > MAX_PIXELS) return null
  const { data, info } = await sharp(bytes, options)
    .timeout({ seconds: MAX_SECONDS })
    .rotate()
    .trim()
    .resize({ width: rasterDots(LOGO_BOX.width), height: rasterDots(LOGO_BOX.height), fit: 'inside' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.channels !== 4) return null
  const grey = shadesOf(data, hasAlpha === true && (await onClearGround(bytes, options)))
  if (!grey) return null
  const ink = Buffer.from(grey.map((shade) => (shade < INK_BELOW ? 0 : 255)))
  const png = await sharp(ink, { raw: { width: info.width, height: info.height, channels: 1 } }).toColourspace('b-w').png().toBuffer()
  return { width: info.width, height: info.height, grey, png }
}

/** The logos decoded for the layout, by file id; a missing or undecodable one is simply not in the answer. */
export async function markLogoArt(bytesByFileId: ReadonlyMap<string, Buffer>): Promise<MarkLogoArt> {
  const art = new Map<string, LogoArt>()
  // One after the other: a big picture's pixels are held one at a time.
  for (const [fileId, bytes] of bytesByFileId) {
    const logo = await logoArt(bytes).catch(() => null)
    if (logo) art.set(fileId, logo)
  }
  return art
}

/** The logo as ^GFA data `width` × `height` dots: each dot the mean of the raster under it, ink or paper. */
export function logoGraphic(logo: LogoArt, width: number, height: number): string {
  const bytesPerRow = Math.ceil(width / 8)
  const rows: string[] = []
  for (let y = 0; y < height; y++) {
    const top = Math.floor((y * logo.height) / height)
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * logo.height) / height))
    const row = new Uint8Array(bytesPerRow)
    for (let x = 0; x < width; x++) {
      const left = Math.floor((x * logo.width) / width)
      const right = Math.max(left + 1, Math.floor(((x + 1) * logo.width) / width))
      let sum = 0
      for (let sy = top; sy < bottom; sy++) for (let sx = left; sx < right; sx++) sum += logo.grey[sy * logo.width + sx]!
      if (sum / ((bottom - top) * (right - left)) < INK_BELOW) row[x >> 3]! |= 0x80 >> (x & 7)
    }
    rows.push(Buffer.from(row).toString('hex').toUpperCase())
  }
  const total = bytesPerRow * height
  // ZPL's own short forms: ":" repeats the row above, "," fills the rest of a row with paper.
  const data = rows.map((row, at) => (at > 0 && row === rows[at - 1] ? ':' : row.replace(/(00)+$/, ','))).join('')
  return `^GFA,${total},${total},${bytesPerRow},${data}`
}
