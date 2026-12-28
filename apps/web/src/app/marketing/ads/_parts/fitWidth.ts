/** How wide a column has to be so that no number and no state in it is cut: measured on the words that stand in it now. */
let pen: CanvasRenderingContext2D | null | undefined
function measure(text: string, font: string): number {
  if (pen === undefined) { try { pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d') } catch { pen = null } }
  if (!pen) return text.length * 7.4
  pen.font = font
  return pen.measureText(text).width
}
const face = (): string => (typeof document === 'undefined' ? '' : getComputedStyle(document.body).fontFamily)
/** `more`: the room at both sides, and what stands beside the words (a tag's edge, a small picture). The longest 400 words decide. */
export function fitWidth(texts: Iterable<string | null | undefined>, { min, max = 420, more = 30, px = 13, weight = 600 }: { min: number; max?: number; more?: number; px?: number; weight?: number }): number {
  const font = `${weight} ${px}px ${face()}`, longest = [...new Set([...texts].filter((t): t is string => !!t))].sort((a, b) => b.length - a.length).slice(0, 400)
  return Math.min(max, Math.max(min, ...longest.map((t) => Math.ceil(measure(t, font)) + more)))
}
/** How wide a tile above a list has to be, so that its number stands in it: with big money fewer tiles stand on one line. */
export const tileWidth = (tiles: ReadonlyArray<{ value?: unknown }>): number => fitWidth(tiles.map((t) => (typeof t.value === 'string' || typeof t.value === 'number' ? String(t.value) : null)), { min: 150, more: 36, px: 22, weight: 800 })
