/**
 * Which name ends in "…" where a person points or stands with the keyboard, and where its bubble goes. The rules are pure
 * (`cutNames.vitest.test.ts`); `CutNames.tsx` listens. The grid does the same for its own cells
 * (`@/design-system/grid`), so a cell that has the focus is left to it, unless the cell draws its name itself: then the page
 * gave it a `title`, or the name stands in a button.
 */

/** One box as the browser measured it. */
export interface CutBox { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; overflow: string; textOverflow: string; lineClamp: string }
/** The box says "…" for a part of its words: one line that is too long, or more lines than it may show. A pixel is a rounding. */
export const endsInDots = (b: CutBox): boolean =>
  b.overflow !== 'visible' && ((b.textOverflow === 'ellipsis' && b.scrollWidth - b.clientWidth > 1) || (b.lineClamp !== 'none' && b.scrollHeight - b.clientHeight > 1))

/** The bubble over the name: in its middle, inside of the window, and under it only when there is no room above. `under`: the other way round, for a field with its label above it. */
export function bubbleAt(name: { left: number; width: number; top: number; bottom: number }, bubble: { width: number; height: number }, view: { width: number; height: number }, under = false) {
  const middle = name.left + name.width / 2, left = Math.max(8, Math.min(middle - bubble.width / 2, view.width - bubble.width - 8))
  const below = (under || name.top - bubble.height - 8 < 8) && name.bottom + 8 + bubble.height <= view.height - 8
  return { left, top: below ? name.bottom + 8 : Math.max(8, name.top - 8 - bubble.height), arrow: Math.max(10, Math.min(middle - left, bubble.width - 10)), below }
}

/**
 * Another bubble that is there says these words already. The root of the app tells every cut text by itself now
 * (`_shared/cut-words`), so on the same focus two bubbles lay over each other; it says all that a control cuts in itself,
 * and only this file knows the line around it.
 */
export const saidIn = (bubbles: readonly string[], words: readonly string[]): boolean => {
  const plain = (t: string) => t.replace(/\s+/g, ' ').trim()
  return words.length > 0 && bubbles.some((b) => words.every((w) => plain(b).includes(plain(w))))
}

const boxOf = (el: HTMLElement): CutBox => {
  const s = getComputedStyle(el)
  return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, overflow: s.overflowX, textOverflow: s.textOverflow, lineClamp: s.webkitLineClamp || 'none' }
}
const wordsOf = (el: HTMLElement) => (el.innerText ?? '').replace(/\s+/g, ' ').trim()
/** Somebody else says it already: a hint of its own, or a grid that has the cell in hand. */
const told = (el: HTMLElement) => !!el.closest('.nds-tooltip') || [el, ...ancestors(el, 4)].some((x) => x.title && x.title.replace(/\s+/g, ' ').includes(wordsOf(el)))
function ancestors(el: HTMLElement, most: number): HTMLElement[] { const out: HTMLElement[] = []; for (let p = el.parentElement; p && out.length < most; p = p.parentElement) out.push(p); return out }

/** A hint that the page wrote itself, not the grid. */
const HINT = '[title]:not([data-nds-cut-title])'
/** What stands around a control and names it: a line of a list, or the save bar, whose button saves the thing it names. */
const LINE = 'li, tr, [role="row"], [role="radio"], [role="option"], .ads-picked-line, .nds-actionbar'

/** The pointer is on `at`: the box there that cuts its words, when nobody says them whole. */
export function cutUnder(at: HTMLElement): HTMLElement | null {
  const el = [at, ...ancestors(at, 2)].find((x) => endsInDots(boxOf(x)))
  return el && !told(el) ? el : null
}
/** `at` has the keyboard: what is cut in it, else around it, else in its line (there a name and the name or number under it). */
export function cutsFor(at: HTMLElement): HTMLElement[] {
  const all = (root: HTMLElement, hint = '.nds-tooltip') => [...root.querySelectorAll<HTMLElement>('*')].filter((x) => endsInDots(boxOf(x)) && !x.closest(hint))
  // The grid says the cut words of its own cells, but not those of a button in a cell, and not of a cell that has a hint already.
  // A name with a hint of its own counts too: that hint opens on the name, and the keyboard stands on the cell.
  if (at.matches('.ag-cell')) { const cuts = all(at, '.tip'); return at.matches(HINT) || at.querySelector(`${HINT}, .nds-tooltip`) ? cuts : cuts.filter((x) => x.closest('button')) }
  const first = cutFor(at), line = first && at.closest<HTMLElement>(LINE)
  return !first ? [] : !line || at.contains(first) || first.contains(at) ? [first] : all(line)
}
/** The first of them, for a control that is no cell of a grid. */
function cutFor(at: HTMLElement): HTMLElement | null {
  if (at.matches('input:not([type="checkbox"], [type="radio"]), textarea, select')) return null
  const line = at.closest<HTMLElement>(LINE)
  const inside = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('*')].find((x) => endsInDots(boxOf(x)) && !x.closest('.nds-tooltip'))
  const cut = [at, ...ancestors(at, 2)].find((x) => endsInDots(boxOf(x))) ?? inside(at) ?? (line ? inside(line) : undefined) ?? null
  // The hint of the button itself says the name ("Remove …"): one bubble is enough.
  return cut && at.closest('.nds-tooltip') && !at.hasAttribute('aria-disabled') && (at.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').includes(wordsOf(cut)) ? null : cut
}
export { wordsOf }
