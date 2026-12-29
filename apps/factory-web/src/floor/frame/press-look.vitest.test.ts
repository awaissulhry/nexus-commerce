import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { afterLook, pressedAt, watchPresses } from './press-look'

/** A button of the page: what it is, and the marks it carries. */
function button(kind: '' | '[aria-disabled="true"]' | '[data-not-yet]' | '.nds-floor-pin-key' = '') {
  const marks = new Map<string, string>()
  const self = {
    marks,
    closest: () => self,
    matches: (which: string) => kind !== '' && which.includes(kind),
    setAttribute: (name: string, value: string) => void marks.set(name, value),
    removeAttribute: (name: string) => void marks.delete(name),
  }
  return self
}
function page() {
  const heard = new Map<string, (event: Event) => void>()
  return {
    heard,
    on: { addEventListener: (name: string, take: unknown) => void heard.set(name, take as (event: Event) => void), removeEventListener: (name: string) => void heard.delete(name) } as unknown as Document,
    tell: (name: string, target: unknown = null) => heard.get(name)?.({ target } as unknown as Event),
  }
}

describe('the button under a finger answers at once', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('it is marked when the finger comes down, and a quick tap is seen too', () => {
    const { on, tell } = page()
    const start = button()
    watchPresses(on)
    tell('pointerdown', start)
    expect(start.marks.get('data-pressed')).toBe('true')
    vi.advanceTimersByTime(40)
    tell('pointerup')
    vi.advanceTimersByTime(200)
    expect(start.marks.size).toBe(1)
    vi.advanceTimersByTime(80)
    expect(start.marks.size).toBe(0)
  })
  it('a long press lets go with the finger; a finger that scrolls lets go at once; the next button takes the mark over', () => {
    const { on, tell } = page()
    const [one, other] = [button(), button()]
    watchPresses(on)
    tell('pointerdown', one)
    vi.advanceTimersByTime(900)
    expect(one.marks.size).toBe(1)
    tell('pointerup')
    vi.advanceTimersByTime(0)
    expect(one.marks.size).toBe(0)
    tell('pointerdown', one)
    tell('pointercancel')
    expect(one.marks.size).toBe(0)
    tell('pointerdown', one)
    tell('pointerup')
    tell('pointerdown', other)
    expect([one.marks.size, other.marks.size]).toEqual([0, 1])
    // The first one's time is over: the mark of the second stays while its finger does.
    vi.advanceTimersByTime(1000)
    expect(other.marks.size).toBe(1)
  })
  it('a held button, one that rests, a key of a PIN, and what is no button, show nothing', () => {
    for (const kind of ['[aria-disabled="true"]', '[data-not-yet]', '.nds-floor-pin-key'] as const) expect(pressedAt(button(kind) as unknown as EventTarget), kind).toBeNull()
    expect(pressedAt(null)).toBeNull()
    expect(pressedAt({ closest: () => null } as unknown as EventTarget)).toBeNull()
  })
  it('stopped: no mark is left behind and nothing is heard any more', () => {
    const { on, heard, tell } = page()
    const start = button()
    const stop = watchPresses(on)
    tell('pointerdown', start)
    stop()
    expect([start.marks.size, heard.size]).toEqual([0, 0])
  })
  it('the work comes after one picture, once; a page out of sight draws none and works all the same', () => {
    const drawn: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (draw: () => void) => drawn.push(draw))
    const work = vi.fn()
    afterLook('coming', work)
    expect(work).not.toHaveBeenCalled()
    drawn[0]!()
    vi.advanceTimersByTime(1)
    expect(work).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(500)
    expect(work).toHaveBeenCalledTimes(1)
    const hidden = vi.fn()
    afterLook('coming', hidden)
    vi.advanceTimersByTime(100)
    expect(hidden).toHaveBeenCalledTimes(1)
  })
  it('two quick taps at one button are one press; another button has its own', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0)
    const [coming, again, solved] = [vi.fn(), vi.fn(), vi.fn()]
    afterLook('coming', coming)
    vi.advanceTimersByTime(60)
    afterLook('coming', again)
    afterLook('solved', solved)
    vi.advanceTimersByTime(300)
    expect([coming, again, solved].map((work) => work.mock.calls.length)).toEqual([1, 0, 1])
    afterLook('coming', again)
    vi.advanceTimersByTime(100)
    expect(again).toHaveBeenCalledTimes(1)
  })
})
