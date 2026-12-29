import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AIM_MS, LOOK_MS } from './second-tap'
import { watchSecondTaps } from './watch'

/** The listeners on a page of two parts: what is pressed first, and a button that comes a moment later at the same place. */
class Part {
  readonly tagName = 'BUTTON'
  readonly className = ''
  constructor(readonly textContent: string, readonly left: number, readonly top: number, readonly width: number, readonly height: number) {}
  closest(asked: string): Part | null {
    return asked.startsWith('button') ? this : null
  }
  matches(): boolean {
    return false
  }
  getAttribute(): null {
    return null
  }
  getBoundingClientRect(): { left: number; top: number } {
    return { left: this.left, top: this.top }
  }
  has(x: number, y: number): boolean {
    return x >= this.left && x <= this.left + this.width && y >= this.top && y <= this.top + this.height
  }
}

const FIRST = { x: 294, y: 587 }
const CAME_AFTER = 100

/** The first press, the button that comes after it, and a press on that button `after` the first one. Whether it counts. */
function pressedAfter(after: number, came: Part, cameAfter = CAME_AFTER): boolean {
  const heard = new Map<string, (event: unknown) => void>()
  let lies: Part = new Part('Open', 200, 577, 200, 20)
  const page = {
    document: { elementFromPoint: (x: number, y: number) => (lies.has(x, y) ? lies : null) },
    performance: { now: () => Date.now() },
    setTimeout: (work: () => void, wait: number) => setTimeout(work, wait),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener: (kind: string, hear: (event: unknown) => void) => void heard.set(kind, hear),
    removeEventListener: () => undefined,
  }
  const stop = watchSecondTaps(page as unknown as Window)
  let held = false
  const press = (x: number, y: number): void => heard.get('pointerdown')!({ isPrimary: true, button: 0, clientX: x, clientY: y, target: lies, preventDefault: () => (held = true), stopImmediatePropagation: () => undefined })
  press(FIRST.x, FIRST.y)
  vi.advanceTimersByTime(cameAfter)
  lies = came
  vi.advanceTimersByTime(after - cameAfter)
  press(came.left + came.width / 2, came.top + came.height / 2)
  stop()
  return !held
}

describe('a button that came at the place of the press before', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('Element', Part)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  for (const [where, top] of [['right under the finger', 572], ['a few pixels beside the finger', 550]] as const) {
    const came = () => new Part('Take back', 229, top, 163, 30)
    it(`${where}: it does not count before anybody could read it`, () => {
      expect(pressedAfter(CAME_AFTER + AIM_MS / 2, came())).toBe(false)
    })
    it(`${where}: it counts as soon as it could be read, not only when the whole look is over`, () => {
      // The look comes every 50 ms: so much later than it came is it known at the most.
      for (const after of [CAME_AFTER + AIM_MS + 60, 700, LOOK_MS - 50, LOOK_MS + 100]) expect(pressedAfter(after, came()), `${after} ms`).toBe(true)
    })
    it(`${where}: a window that comes seconds later, on a slow line, is read before it counts too`, () => {
      for (const late of [1_700, 3_000, 4_500]) {
        expect(pressedAfter(late + 280, came(), late), `${late} ms`).toBe(false)
        expect(pressedAfter(late + AIM_MS + 110, came(), late), `${late} ms, read`).toBe(true)
      }
    })
  }
})

describe('the place of a press', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('Element', Part)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  for (const kind of ['pointercancel', 'wheel', 'keydown'] as const)
    it(`is not looked at any more after ${kind}: the next press counts whatever lies there`, () => {
      const heard = new Map<string, (event: unknown) => void>()
      let looks = 0
      const page = {
        document: { elementFromPoint: () => (looks++, null) },
        performance: { now: () => Date.now() },
        setTimeout: (work: () => void, wait: number) => setTimeout(work, wait),
        clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
        addEventListener: (name: string, hear: (event: unknown) => void) => void heard.set(name, hear),
        removeEventListener: () => undefined,
      }
      const stop = watchSecondTaps(page as unknown as Window)
      heard.get('pointerdown')!({ isPrimary: true, button: 0, clientX: FIRST.x, clientY: FIRST.y, target: new Part('Open', 200, 577, 200, 20) })
      const atPress = looks
      vi.advanceTimersByTime(110)
      expect(looks).toBeGreaterThan(atPress)
      heard.get(kind)!({})
      const then = looks
      vi.advanceTimersByTime(LOOK_MS)
      expect(looks).toBe(then)
      stop()
    })
})
