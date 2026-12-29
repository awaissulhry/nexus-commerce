/**
 * The line of the app ("There is a new version of this page") never lies on a bar with buttons at the foot of a page: a phone's menu, the bar with
 * Save, the bar with a page's own act. Those bars float: some at the edge, some a little above it, some of two lines, and one over another. So the line
 * looks at the place where it would stand and goes above what is there: `--fw-words-foot` on <html> is that height in pixels (shell/base.css).
 * (A message after a press stands lower, at the edge itself, and has its own look: lib/undo/foot.ts.)
 */

export interface Box {
  readonly top: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

/** A bar is as wide as a good part of the screen and never as high as a third of it: a panel or a window at the side is none. */
export const isBar = (box: Box, view: { readonly width: number; readonly height: number }): boolean => box.height > 0 && box.width >= view.width * 0.4 && box.height <= view.height / 3

/** Room between a bar and the line (`--nds-space-12`), and how far apart the looks are: no bar is lower than that. */
const GAP = 12
const STEP = 28
const PLACES = [0.25, 0.5, 0.75]
const HELD = /fixed|sticky/

/**
 * How high the bars at the foot are, 0: none. `rest`: how far above the edge the line stands when there is no bar, `line`: its own height; `barAt` finds
 * the bar at one height of the screen.
 */
export function footOf(view: { readonly width: number; readonly height: number }, rest: number, line: number, barAt: (y: number) => Box | null): number {
  let foot = 0
  for (let turn = 0; turn < 4; turn += 1) {
    const end = view.height - Math.max(rest, foot === 0 ? 0 : foot + GAP) - line
    let found = 0
    for (let y = view.height - foot - 2; ; y = Math.max(y - STEP, end)) {
      const bar = barAt(y)
      if (bar && isBar(bar, view)) found = Math.max(found, view.height - bar.top)
      if (y <= end) break
    }
    if (found <= foot) return Math.round(foot)
    foot = found
  }
  return Math.round(foot)
}

/** The bar under one height of the screen: the outermost box there that stays while the page scrolls. The line itself and a message are none. */
function barAt(y: number): Box | null {
  const seen = new Set<Element>()
  for (const place of PLACES) {
    for (const found of document.elementsFromPoint(innerWidth * place, y)) {
      for (let box: Element | null = found; box && box !== document.body; box = box.parentElement) {
        if (seen.has(box) || box.matches('.fw-words-line, .nds-toasts')) break
        seen.add(box)
        if (!HELD.test(getComputedStyle(box).position)) continue
        const rect = box.getBoundingClientRect()
        if (isBar(rect, { width: innerWidth, height: innerHeight })) return rect
      }
    }
  }
  return null
}

/** How long a page may change before the line looks again. */
const SOON_MS = 120

/** While the line is on the screen its place follows the bars: a page shows its Save only when something was changed. Answers the end of it. */
export function followFoot(page: HTMLElement): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const shown = () => page.dataset.words !== undefined && page.dataset.later === undefined && page.dataset.density !== 'floor'
  const place = () => {
    timer = undefined
    const line = shown() ? [...document.querySelectorAll('.fw-words-line-in')].find((part) => part.getClientRects().length > 0) : undefined
    if (!line) return
    // Its own place without a bar is the style's: read it once with no bar said.
    page.style.removeProperty('--fw-words-foot')
    const own = line.getBoundingClientRect()
    const foot = footOf({ width: innerWidth, height: innerHeight }, innerHeight - own.bottom, own.height, barAt)
    if (foot > 0) page.style.setProperty('--fw-words-foot', `${foot}px`)
  }
  const soon = () => {
    timer ??= setTimeout(place, SOON_MS)
  }
  const body = new MutationObserver(soon)
  const follow = () => {
    body.disconnect()
    if (!shown()) return
    body.observe(document.body, { childList: true, subtree: true })
    place()
  }
  const line = new MutationObserver(follow)
  line.observe(page, { attributes: true, attributeFilter: ['data-words', 'data-later'] })
  // A bar that sticks leaves its place at the end of the page. It asks nothing while the line is not there.
  const moved = () => shown() && soon()
  addEventListener('resize', moved)
  addEventListener('scroll', moved, { capture: true, passive: true })
  follow()
  return () => {
    clearTimeout(timer)
    line.disconnect()
    body.disconnect()
    removeEventListener('resize', moved)
    removeEventListener('scroll', moved, { capture: true })
  }
}
