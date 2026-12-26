/**
 * A window opens in the middle of the screen. Once a person has used it, it keeps its upper edge: what a press adds or
 * takes away changes its foot, and the button that was pressed stays under the pointer. Before this a tab with less in it,
 * or a search that found nothing, pulled the whole window 50 to 150 px up or down (Nexus Advertising, 2026-12-25).
 *
 * - Until it is used (`USES`) nothing is written on the window: it stands where the stylesheet puts it, also while its
 *   content is still being read.
 * - It moves up when there is no more room below it, and comes back when there is.
 * - Another width of the screen (a phone that is turned) puts it in the middle again. Another height does not: that is how
 *   the keyboard of a phone comes and goes while a person types.
 * - A sheet at the foot of a phone, a dialog that stands at a cell of a table, and one that a stylesheet lays at the top have a
 *   place of their own: they are left alone. That is measured at the first press, not read from one property: whatever puts it
 *   there, a window that does not stand in the middle gets nothing written on it. Putting such a one in the middle took the
 *   button away from under the pointer, and the press did nothing.
 */

/** What says that a person uses it: a press, a key, words that are pasted or spoken, and the click of a screen reader. Each
 *  comes before what it changes. */
export const USES = ['pointerdown', 'keydown', 'beforeinput', 'click'] as const

/** The upper edge of a window in the middle: the stylesheet's own place, worked out, so a movement of the window does not count. */
export const middleTop = (height: number, screen: number, edge: number): number => Math.max(edge, (screen - height) / 2)

/** The upper edge of a held window: where it was, or higher when its foot would leave the screen. */
export const heldTop = (held: number, height: number, screen: number, edge: number): number =>
  Math.max(edge, Math.min(held, screen - edge - height))

/** Does it stand in the middle? `top`: where it is laid out in its backdrop, in whole pixels. */
export const inTheMiddle = (top: number, height: number, screen: number, edge: number): boolean => Math.abs(top - middleTop(height, screen, edge)) <= 1

/** The laid-out height with its fraction of a pixel; a transform (an opening movement) does not change it. */
const heightOf = (dialog: HTMLElement): number => {
  const exact = parseFloat(getComputedStyle(dialog).height), whole = dialog.offsetHeight
  return Math.abs(exact - whole) < 1 ? exact : whole
}

/** Where the layout puts it in its backdrop; a transform (an opening movement) and a scroll do not change it. */
const topOf = (dialog: HTMLElement, backdrop: HTMLElement): number => dialog.offsetTop - (dialog.offsetParent === backdrop ? 0 : backdrop.offsetTop)

export function keepTop(dialog: HTMLElement, backdrop: HTMLElement): () => void {
  let held: number | null = null, width = window.innerWidth
  // The room around it; nothing for a dialog with a place of its own (a sheet, or one that stands at a cell of a table).
  const edgeOf = () => {
    const s = getComputedStyle(backdrop)
    return s.alignItems === 'center' && getComputedStyle(dialog).position !== 'fixed' ? parseFloat(s.paddingTop) || 0 : null
  }
  const free = () => { held = null; dialog.style.alignSelf = ''; dialog.style.marginTop = ''; dialog.style.transitionProperty = '' }
  const place = () => {
    if (held === null) return
    const edge = edgeOf()
    if (edge === null) return free()
    // Not one frame somewhere else, or the press that holds it would end beside its button: for a person who switched
    // movements off, a11y.css makes every change of a style a very short transition, and that is a frame.
    dialog.style.transitionProperty = 'none'
    dialog.style.alignSelf = 'flex-start'
    dialog.style.marginTop = `${heldTop(held, heightOf(dialog), backdrop.clientHeight, edge) - edge}px`
  }
  const hold = () => {
    const edge = held === null ? edgeOf() : null
    if (edge === null) return
    const height = heightOf(dialog), screen = backdrop.clientHeight
    if (!inTheMiddle(topOf(dialog, backdrop), height, screen, edge)) return
    held = middleTop(height, screen, edge)
    place()
  }
  const resized = () => { if (window.innerWidth !== width) { width = window.innerWidth; free() } else place() }
  const sizes = new ResizeObserver(place)
  sizes.observe(dialog)
  for (const e of USES) dialog.addEventListener(e, hold, true)
  window.addEventListener('resize', resized)
  return () => {
    sizes.disconnect()
    for (const e of USES) dialog.removeEventListener(e, hold, true)
    window.removeEventListener('resize', resized)
    free()
  }
}
