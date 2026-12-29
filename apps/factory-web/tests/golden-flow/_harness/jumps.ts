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
        ;(window as unknown as { __jumped?: (jump: unknown) => void }).__jumped?.({ page: pathname, pressed: name, moved: moved.slice(0, 8), all: moved.length === now.length })
      }, LATER_MS)
    },
    true,
  )
}
