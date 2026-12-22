import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The hold on the hooks alone: one slot each, no page. */
const slots: { current: unknown }[] = []
let at = 0
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (value: unknown) => (slots[at] ??= { current: value }, slots[at++]),
  useEffect: () => undefined,
}))

import { HOLD_MS, HOLD_SLOP_PX, holdsHere, swallowThisPress, useHold, type HoldHandlers } from './use-hold'

const held = vi.fn()
const draw = (): HoldHandlers => {
  at = 0
  return useHold(held)!
}
const at0 = { clientX: 100, clientY: 100, isPrimary: true, target: null }
const press = (over: object = {}) => ({ ...at0, pointerType: 'touch', ...over }) as never
const click = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn() })

beforeEach(() => {
  slots.length = 0
  held.mockClear()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('a finger held on a message', () => {
  it('opens after a moment; the press that ends it is not a tap on what lies under the finger, the next one is', () => {
    draw().onPointerDown(press())
    vi.advanceTimersByTime(HOLD_MS - 1)
    expect(held).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(held).toHaveBeenCalledTimes(1)
    draw().onPointerUp()
    const [first, second] = [click(), click()]
    draw().onClickCapture(first as never)
    draw().onClickCapture(second as never)
    expect(first.preventDefault).toHaveBeenCalled()
    expect(second.preventDefault).not.toHaveBeenCalled()
  })

  it('the finger going up presses nothing of the sheet that opened under it; the next touch presses again', () => {
    // The page's own listeners, before anything on the page hears the press.
    const listens = new Map<string, (event: Event) => void>()
    const page = { addEventListener: (type: string, listener: (event: Event) => void) => void listens.set(type, listener), removeEventListener: (type: string) => void listens.delete(type) } as never
    const touch = (type: 'click' | 'pointerdown') => {
      const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }
      listens.get(type)?.(event as never)
      return event.stopImmediatePropagation.mock.calls.length > 0 ? 'swallowed' : 'pressed'
    }
    swallowThisPress(page)
    expect([touch('click'), touch('click')]).toEqual(['swallowed', 'pressed'])
    // No press came of it (the phone gave none): a new touch ends the wait, so its own press is not lost.
    swallowThisPress(page)
    touch('pointerdown')
    expect(touch('click')).toBe('pressed')
  })

  it('a tap, a scroll, a mouse, a second finger: no hold', () => {
    draw().onPointerDown(press())
    vi.advanceTimersByTime(HOLD_MS / 2)
    draw().onPointerUp()
    draw().onPointerDown(press())
    draw().onPointerMove(press({ clientY: 100 + HOLD_SLOP_PX + 1 }))
    vi.advanceTimersByTime(HOLD_MS)
    draw().onPointerDown(press({ pointerType: 'mouse' }))
    vi.advanceTimersByTime(HOLD_MS)
    draw().onPointerDown(press({ isPrimary: false }))
    vi.advanceTimersByTime(HOLD_MS)
    expect(held).not.toHaveBeenCalled()
    // A finger that trembles still holds.
    draw().onPointerDown(press())
    draw().onPointerMove(press({ clientX: 100 + HOLD_SLOP_PX - 2 }))
    vi.advanceTimersByTime(HOLD_MS)
    expect(held).toHaveBeenCalledTimes(1)
  })

  it('a link, a field and the place in a voice message keep the browser’s own press', () => {
    expect(holdsHere({ closest: () => ({}) })).toBe(false)
    expect(holdsHere({ closest: () => null })).toBe(true)
    expect(holdsHere(null)).toBe(true)
  })

  it('a message that offers nothing has no hold', () => {
    at = 0
    expect(useHold(null)).toBeNull()
  })
})
