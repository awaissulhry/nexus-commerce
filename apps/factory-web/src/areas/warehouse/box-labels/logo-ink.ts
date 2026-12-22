/**
 * A logo as the label prints it: pure black and white, without its empty border (apps/factory-api platform/print/layouts/
 * shipping-marks-logos.ts: the same rule and numbers, so change both together). Its darkest shade is stretched to black, a white logo on
 * a transparent ground prints by its shape. The picture on the page then stands where, and as large as, it does on paper.
 */

/** A shade darker than this is ink. */
const INK_BELOW = 160
/** The most a border's pixel differs from the corner's. */
const TRIM_WITHIN = 10
/** The printer's own raster of a logo: 89.7 × 8.48 mm at 600 dpi. */
const RASTER = { width: 2119, height: 200 }
/** The small copy, this many pixels a side at most, on which the printer looks for a clear ground. */
const GROUND_SIDE = 200

export interface Area {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What is left without the border of the corner's colour; the whole picture when nothing differs from it. */
export function trimmedArea(rgba: Uint8ClampedArray, width: number, height: number): Area {
  const differs = (at: number): boolean => {
    if (rgba[at + 3] === 0 && rgba[3] === 0) return false
    for (let channel = 0; channel < 4; channel++) if (Math.abs(rgba[at + channel]! - rgba[channel]!) > TRIM_WITHIN) return true
    return false
  }
  let left = width
  let right = -1
  let top = height
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!differs((y * width + x) * 4)) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      bottom = y
    }
  }
  return right < 0 ? { x: 0, y: 0, width, height } : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** Whether any of it is see-through. Asked of the whole picture, before the trim: a solid logo has no clear ground left after it. */
export function onClearGround(rgba: Uint8ClampedArray): boolean {
  for (let at = 3; at < rgba.length; at += 4) if (rgba[at]! < 128) return true
  return false
}

/** The trimmed pixels in black (true: ink) and white; `onClear`: `onClearGround` of the whole picture. Null: nothing visible, the label prints no logo. */
export function inkOf(rgba: Uint8ClampedArray, onClear: boolean): boolean[] | null {
  const grey: number[] = []
  let darkest = 255
  let mostOpaque = 0
  for (let at = 0; at < rgba.length; at += 4) {
    const alpha = rgba[at + 3]!
    const light = 0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!
    const shade = Math.round((light * alpha + 255 * (255 - alpha)) / 255)
    grey.push(shade)
    darkest = Math.min(darkest, shade)
    mostOpaque = Math.max(mostOpaque, alpha)
  }
  if (darkest > 245) {
    if (mostOpaque < 128 || !onClear) return null
    return grey.map((_, at) => 255 - rgba[at * 4 + 3]! < INK_BELOW)
  }
  return grey.map((shade) => Math.round(((shade - darkest) * 255) / (255 - darkest)) < INK_BELOW)
}

const canvasOf = (width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('no canvas')
  return [canvas, context]
}

/** The logo's picture as it prints (a `data:` address, which never expires). Null: it prints nothing. Browser only. */
export async function inkPicture(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const [whole, from] = canvasOf(bitmap.width, bitmap.height)
    from.drawImage(bitmap, 0, 0)
    const small = Math.min(1, GROUND_SIDE / bitmap.width, GROUND_SIDE / bitmap.height)
    const [ground, onto] = canvasOf(Math.max(1, Math.round(bitmap.width * small)), Math.max(1, Math.round(bitmap.height * small)))
    onto.drawImage(bitmap, 0, 0, ground.width, ground.height)
    const onClear = onClearGround(onto.getImageData(0, 0, ground.width, ground.height).data)
    const area = trimmedArea(from.getImageData(0, 0, whole.width, whole.height).data, whole.width, whole.height)
    const scale = Math.min(1, RASTER.width / area.width, RASTER.height / area.height)
    const [canvas, to] = canvasOf(Math.max(1, Math.round(area.width * scale)), Math.max(1, Math.round(area.height * scale)))
    to.drawImage(whole, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height)
    const image = to.getImageData(0, 0, canvas.width, canvas.height)
    const ink = inkOf(image.data, onClear)
    if (!ink) return null
    ink.forEach((dark, at) => image.data.set(dark ? [0, 0, 0, 255] : [255, 255, 255, 255], at * 4))
    to.putImageData(image, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    bitmap.close()
  }
}

/** The kept logo behind an address of the browser (`logoAddress`), as it prints; its own address when its bytes cannot be read here (the style sheet then greys it). */
export async function inkPictureAt(address: string): Promise<string | null> {
  try {
    const answer = await fetch(address)
    if (!answer.ok) return address
    return await inkPicture(await answer.blob())
  } catch {
    return address
  }
}
