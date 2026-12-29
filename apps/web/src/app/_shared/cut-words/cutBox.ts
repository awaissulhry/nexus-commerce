/**
 * Which words does a box cut with "…", and where does the bubble with all of them stand? Pure: `CutWords.tsx` measures, this decides.
 * The grids of the design system tell their own cells the same way (packages/ui/src/grid/cutCells.ts).
 */
export interface Box {
  scrollWidth: number
  clientWidth: number
  scrollHeight: number
  clientHeight: number
  /** Computed styles of the box. */
  overflowX: string
  overflowY: string
  textOverflow: string
  lineClamp: string
}

/** One pixel is rounding; a line that is clipped by its own line height loses 2 or 3. */
const SIDE = 1
const DOWN = 4

/** Only a box that says "there is more" ("…" at the end of its line, or of its last line). Any other box that hides is a frame. */
export function cutsWords(b: Box): boolean {
  if (b.clientWidth === 0) return false
  const dots = b.overflowX !== 'visible' && b.textOverflow === 'ellipsis' && b.scrollWidth - b.clientWidth > SIDE
  const clamp = b.overflowY !== 'visible' && b.lineClamp !== '' && b.lineClamp !== 'none' && b.scrollHeight - b.clientHeight > DOWN
  return dots || clamp
}

/** More than this is a story, not a name: it belongs into a window. */
export const MOST = 600

/** The words to show, each line once. '' = nothing to tell. */
export function wordsOf(parts: readonly string[]): string {
  const lines = [...new Set(parts.flatMap((part) => part.split('\n')).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean))]
  const words = lines.join('\n')
  return words.length > MOST ? `${words.slice(0, MOST - 1)}…` : words
}

const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
/** Somebody told these words here already (a `title` of the page's own). */
export const toldBy = (title: string | null | undefined, words: string): boolean => !!title && plain(title).includes(plain(words))

export interface Place { left: number; top: number; arrow: number; below: boolean }
/** Over the middle of the words, 8 px inside the window; under them when there is no room above: as the Tooltip of the design system. */
export function placeOf(at: { left: number; width: number; top: number; bottom: number }, tip: { width: number; height: number }, view: { width: number; height: number }): Place {
  const middle = at.left + at.width / 2
  const left = Math.max(8, Math.min(middle - tip.width / 2, view.width - tip.width - 8))
  const below = at.top - tip.height - 8 < 8 && at.bottom + 8 + tip.height <= view.height - 8
  return { left, top: below ? at.bottom + 8 : Math.max(8, at.top - 8 - tip.height), arrow: Math.max(10, Math.min(middle - left, tip.width - 10)), below }
}
