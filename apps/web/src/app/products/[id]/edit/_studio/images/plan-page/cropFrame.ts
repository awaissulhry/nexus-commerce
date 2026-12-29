/** The crop frame of the photo window (2026-12-24): moved as a whole, pulled at its corners, held to a shape. Fractions of the
 *  picture (0–1), so the size on screen does not count. Pure: tested without a browser. */
export interface CropFrame { x: number; y: number; w: number; h: number }
export type Corner = 'nw' | 'ne' | 'sw' | 'se'
const MIN = 0.05
const inside = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

/** The shape in fractions: a square crop (1) of a 3:2 photo is 0.67 wide where it is 1 high. */
const sides = (shape: number, picture: number) => shape / picture

/** The biggest frame of a shape, in the middle; without a shape, or when the photo has that shape already, most of the photo. */
export function startFrame(shape: number | null, picture: number): CropFrame {
  if (!shape) return { x: 0.09, y: 0.09, w: 0.82, h: 0.82 }
  const ratio = sides(shape, picture), w = Math.min(1, ratio), h = Math.min(1, 1 / ratio)
  if (w > 0.99 && h > 0.99) return startFrame(null, picture)
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h }
}
export const moveFrame = (f: CropFrame, dx: number, dy: number): CropFrame => ({ ...f, x: inside(f.x + dx, 0, 1 - f.w), y: inside(f.y + dy, 0, 1 - f.h) })

/** One corner to a point; the other corner stays where it is. */
export function pullFrame(f: CropFrame, corner: Corner, to: { x: number; y: number }, shape: number | null, picture: number): CropFrame {
  const left = corner.endsWith('w'), top = corner.startsWith('n'), fixed = { x: left ? f.x + f.w : f.x, y: top ? f.y + f.h : f.y }
  const room = { w: left ? fixed.x : 1 - fixed.x, h: top ? fixed.y : 1 - fixed.y }
  let w = inside(left ? fixed.x - to.x : to.x - fixed.x, MIN, room.w), h = inside(top ? fixed.y - to.y : to.y - fixed.y, MIN, room.h)
  if (shape) {
    const ratio = sides(shape, picture)
    w = Math.max(w, h * ratio); h = w / ratio
    const fit = Math.min(1, room.w / w, room.h / h); w *= fit; h *= fit
  }
  return { x: left ? fixed.x - w : fixed.x, y: top ? fixed.y - h : fixed.y, w, h }
}
/** In the pixels of the photo itself, never outside it. */
export function framePixels(f: CropFrame, width: number, height: number) {
  const x = Math.min(width - 1, Math.round(f.x * width)), y = Math.min(height - 1, Math.round(f.y * height))
  return { x, y, width: Math.max(1, Math.min(width - x, Math.round(f.w * width))), height: Math.max(1, Math.min(height - y, Math.round(f.h * height))) }
}
export const wholeFrame = (f: CropFrame) => f.x < 0.002 && f.y < 0.002 && f.w > 0.996 && f.h > 0.996
