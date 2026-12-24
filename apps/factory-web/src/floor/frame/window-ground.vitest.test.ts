import { afterEach, describe, expect, it, vi } from 'vitest'
import { keepPlace } from './keep-place'
import { filledIn, groundDoes, guardGround, restInside } from './window-ground'

describe('the dark ground of a window', () => {
  it('rests after a card was pressed, came or went; then it closes the window, or asks when somebody worked in it', () => {
    expect([groundDoes(5_000, 4_999, false), groundDoes(5_000, 4_999, true), groundDoes(5_000, 5_000, false), groundDoes(5_000, 5_000, true)]).toEqual(['rest', 'rest', 'close', 'ask'])
  })
  it('a form that came filled in counts as worked in; a list of filters does not', () => {
    const page = (fields: { value: string; readOnly?: boolean }[], picked = false) => ({ querySelectorAll: () => fields.map((one) => ({ readOnly: false, ...one })), querySelector: () => (picked ? {} : null) }) as unknown as Element
    expect([filledIn(page([{ value: 'Machine 3' }])), filledIn(page([{ value: ' ' }])), filledIn(page([{ value: 'B-1', readOnly: true }])), filledIn(page([{ value: '' }], true)), filledIn(page([], true))]).toEqual([true, false, false, true, false])
  })
})

describe('what stands in the window keeps its place when a card comes', () => {
  const still = { canScroll: 0, canScrollBack: 0, up: 0, room: 0 }
  it('a long window: its own scrolling takes the card’s height; back when the card goes', () => {
    expect(keepPlace({ ...still, by: 200, canScroll: 500 })).toEqual({ scroll: 200, up: 0, rest: 0 })
    expect(keepPlace({ ...still, by: -200, canScrollBack: 240 })).toMatchObject({ scroll: -200, up: 0, rest: 0 })
  })
  it('a short window in the middle: it grows upwards, and comes down again', () => {
    expect(keepPlace({ ...still, by: 110, room: 180 })).toEqual({ scroll: 0, up: -110, rest: 0 })
    expect(keepPlace({ ...still, by: -110, up: -110 })).toMatchObject({ up: 0, rest: 0 })
  })
  it('both, and what is left moves: a press in that moment takes nothing', () => {
    expect(keepPlace({ ...still, by: 200, canScroll: 50, room: 100 })).toEqual({ scroll: 50, up: -100, rest: 50 })
    expect(keepPlace({ ...still, by: 80, canScroll: 500, room: 60 })).toEqual({ scroll: 20, up: -60, rest: 0 })
    expect(keepPlace({ ...still, by: -150, canScrollBack: 50, up: -100 })).toMatchObject({ scroll: -50, up: 0, rest: 0 })
  })
})

describe('a window whose inside moved a moment ago', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  /** An element that is what `is` says, in an open window. */
  class Fake {
    constructor(private readonly is: string) {}
    matches = () => false
    closest = (what: string) => (what === '[role="dialog"]' || what.split(', ').includes(this.is) ? this : null)
  }
  const pressed = (is: string, byFinger = true): boolean => {
    vi.stubGlobal('Element', Fake)
    const heard = new Map<string, (event: unknown) => void>()
    const end = guardGround(() => undefined, { addEventListener: (type: string, does: (event: unknown) => void) => heard.set(type, does), removeEventListener: () => undefined } as unknown as Window)
    let went = true
    heard.get('click')!({ target: new Fake(is), detail: byFinger ? 1 : 0, preventDefault: () => undefined, stopImmediatePropagation: () => (went = false) })
    end()
    return went
  }
  const WORK = '.a-reason'
  const HELPS = ['[data-hurt-button]', 'a[href^="tel:"]', '[data-to-help]', '[data-help]', '.nds-floor-help']
  it('in the first 100 ms, and at every moment after: the red button for a person hurt, the number to call and Help go; a button that writes work rests', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    restInside()
    for (const after of [0, 50, 50, 300, 199]) {
      vi.advanceTimersByTime(after)
      expect(HELPS.map((is) => pressed(is)), `${after}`).toEqual(HELPS.map(() => true))
      expect(pressed(WORK), `${after}`).toBe(false)
    }
    // By the keyboard, and once the moment is over, everything goes.
    expect(pressed(WORK, false)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(pressed(WORK)).toBe(true)
  })
})
