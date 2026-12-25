/**
 * A text that ends in dots can always be read whole: the pointer rests on it, and the browser shows it.
 *
 * One rule for the whole app, in place of a `title` on every cell of every list (which is forgotten in the next one). It
 * looks at what the page really shows: only a text that is cut now gets its hint, and it goes when the pointer leaves.
 * What this file knows of the page is one `Piece`, so the rule can be tested without a browser.
 */

/** How many boxes up from the pointer a cut text is looked for: a word, its link, its cell; not the whole card. */
export const BOXES_UP = 5

/** A hint is a hint: a longer text has a place of its own. */
export const MOST_LETTERS = 600

export interface Piece {
  /** Its text ends in dots at this moment. */
  readonly cut: boolean
  /** Everything it says, read only when it is cut. */
  readonly text: () => string
  /** The hint the page gave it, or null. */
  readonly title: string | null
}

/** The box that gets the hint, and the words of it; null: nothing is cut here, or the page says it already. */
export function wholeText(up: readonly Piece[]): { readonly at: number; readonly title: string } | null {
  const cut = up.slice(0, BOXES_UP).findIndex((piece) => piece.cut)
  const piece = up[cut]
  if (!piece) return null
  const text = piece.text().replace(/\s+/g, ' ').trim()
  if (!text) return null
  const whole = text.length > MOST_LETTERS ? `${text.slice(0, MOST_LETTERS).trimEnd()}…` : text
  // A browser shows only the hint nearest to the pointer. So the page's own one stays, under the text, and where it is
  // nearer than the cut box (a small label with a reason, in a cut cell), that nearer box says both.
  const hinted = up.findIndex((box) => box.title?.trim())
  const own = up[hinted]?.title?.trim() ?? ''
  if (own.replace(/\s+/g, ' ').includes(text)) return null
  return { at: own ? Math.min(cut, hinted) : cut, title: own ? `${whole}\n${own}` : whole }
}
