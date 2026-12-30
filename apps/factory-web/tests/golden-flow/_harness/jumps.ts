/**
 * What moves under a finger. A person presses the next button where it stood a moment ago; when something comes or goes IN FRONT of it, they press another
 * one. A stage that presses by names never notices. So after every press of the whole walk the page itself compares where the pressed button's neighbours
 * stand 0.6 seconds later, and each move of more than 6 pixels is one line in `jumps.jsonl`. It is a list to read; it makes no stage red.
 */
export interface Jump {
  readonly page: string
  readonly pressed: string
  /** The neighbours that moved, with how far (right, down). */
  readonly moved: ReadonlyArray<{ readonly name: string; readonly right: number; readonly down: number }>
  /** All of them moved, the pressed one too: the whole part of the page slipped. */
  readonly all: boolean
  /** What came, went, grew or shrank in front of it, with how many pixels: the reason. */
  readonly because: readonly string[]
  /** The press was lost: the finger went down on this button and came up, and no click came of it. `because` names the part that was built anew, or what lay under the finger at the end. */
  readonly lost?: true
}

/** Runs in the page, before its own scripts. `window.__jumped` is the walk's own door. */
export function watchJumps(): void {
  const PRESS = 'button, a[href], [role="button"], [role="tab"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], input, select, textarea, summary'
  const LATER_MS = 600
  const LEAST_PX = 6
  const nameOf = (one: Element): string => ((one.getAttribute('aria-label') ?? '') || (one as HTMLElement).innerText || one.getAttribute('placeholder') || one.tagName).trim().replace(/\s+/g, ' ').slice(0, 60)
  const boxOf = (one: Element): DOMRect | null => {
    const box = one.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && one.checkVisibility() ? box : null
  }
  const scrolled = (one: Element): number => {
    let sum = window.scrollX + window.scrollY
    for (let up: Element | null = one; up; up = up.parentElement) sum += up.scrollTop + up.scrollLeft
    return sum
  }
  /** Everything that stands in front of a part, from its own neighbours up to the page, with its size. */
  const inFront = (one: Element): Map<Element, { readonly high: number; readonly wide: number }> => {
    const found = new Map<Element, { readonly high: number; readonly wide: number }>()
    for (let up: Element | null = one; up && up !== document.body; up = up.parentElement)
      for (let before = up.previousElementSibling; before; before = before.previousElementSibling) {
        const box = before.getBoundingClientRect()
        if (box.width > 0 && box.height > 0) found.set(before, { high: Math.round(box.height), wide: Math.round(box.width) })
      }
    return found
  }
  const since = (was: ReturnType<typeof inFront>, is: ReturnType<typeof inFront>): string[] => {
    const words = (one: Element) => `“${((one as HTMLElement).innerText || String(one.className) || one.tagName).trim().replace(/\s+/g, ' ').slice(0, 70)}”`
    const reasons: string[] = []
    for (const [one, size] of is) {
      const old = was.get(one)
      if (!old) reasons.push(`came: ${words(one)} (${size.wide} × ${size.high})`)
      else if (Math.abs(old.high - size.high) > LEAST_PX || Math.abs(old.wide - size.wide) > LEAST_PX) reasons.push(`grew ${size.wide - old.wide} × ${size.high - old.high}: ${words(one)}`)
    }
    for (const [one, size] of was) if (!is.has(one)) reasons.push(`went: ${one.isConnected ? words(one) : String(one.className).slice(0, 60)} (${size.wide} × ${size.high})`)
    return reasons.slice(0, 5)
  }
  // A press is a finger down and up on ONE button. When the page builds that button anew in between, or moves it away, the browser makes no click of it, and nobody is told.
  let down: { readonly button: Element; readonly name: string; readonly line: readonly Element[]; clicked: boolean } | null = null
  window.addEventListener(
    'pointerdown',
    (event) => {
      const button = event.isTrusted && event.target instanceof Element ? event.target.closest('button, a[href], [role="button"]') : null
      const line: Element[] = []
      for (let up: Element | null = button; up; up = up.parentElement) line.push(up)
      down = button && { button, name: nameOf(button), line, clicked: false }
    },
    true,
  )
  window.addEventListener('click', (event) => down && event.isTrusted && event.target instanceof Element && down.button.contains(event.target) && (down.clicked = true), true)
  window.addEventListener(
    'pointerup',
    (event) => {
      const press = down
      if (!event.isTrusted || !press) return
      const { pathname } = location
      const up = event.target instanceof Element ? event.target : undefined
      setTimeout(() => {
        if (press.clicked) return
        const its = (one: Element | undefined) => (one ? `${one.tagName.toLowerCase()}.${String(one.getAttribute('class') ?? '').trim().replace(/\s+/g, '.').slice(0, 80)}` : 'the page')
        const gone = press.line.filter((one) => !one.isConnected).at(-1)
        const why = gone ? `built anew: ${its(gone)} in ${its(press.line[press.line.indexOf(gone) + 1])}` : `went away from under the finger: it came up on ${its(up)}`
        ;(window as unknown as { __jumped?: (jump: unknown) => void }).__jumped?.({ page: pathname, pressed: press.name, moved: [], all: false, because: [why], lost: true })
      }, 30)
    },
    true,
  )
  window.addEventListener(
    'pointerdown',
    (event) => {
      const pressed = event.isTrusted && event.target instanceof Element ? event.target.closest(PRESS) : null
      if (!pressed) return
      let part = pressed.parentElement
      for (let up = 0; part && up < 4 && part.querySelectorAll(PRESS).length < 2; up++) part = part.parentElement
      if (!part) return
      const kin = [...part.querySelectorAll(PRESS)].slice(0, 80).flatMap((one) => {
        const box = boxOf(one)
        return box ? [{ one, box, name: nameOf(one) }] : []
      })
      const front = inFront(part)
      const { pathname } = location
      const before = scrolled(part)
      const name = nameOf(pressed)
      const around = part
      setTimeout(() => {
        if (location.pathname !== pathname || !around.isConnected || scrolled(around) !== before) return
        const now = kin.flatMap(({ one, box, name: its }) => {
          const next = one.isConnected ? boxOf(one) : null
          return next ? [{ name: its, right: Math.round(next.x - box.x), down: Math.round(next.y - box.y) }] : []
        })
        const moved = now.filter((one) => Math.abs(one.right) > LEAST_PX || Math.abs(one.down) > LEAST_PX)
        if (moved.length === 0) return
        ;(window as unknown as { __jumped?: (jump: unknown) => void }).__jumped?.({ page: pathname, pressed: name, moved: moved.slice(0, 8), all: moved.length === now.length, because: since(front, inFront(around)) })
      }, LATER_MS)
    },
    true,
  )
}
