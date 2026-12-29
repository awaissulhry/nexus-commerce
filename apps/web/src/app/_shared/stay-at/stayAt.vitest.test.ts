import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOLD_MS, stayAt } from './stayAt'

/** A page that grows: the observer's word is given by hand. */
let grow: () => void
let off = 0
const hands = new Map<string, () => void>()
const part = () => { const scrollIntoView = vi.fn(); return { el: { scrollIntoView, parentElement: {} } as unknown as Element, scrollIntoView } }

beforeEach(() => {
  vi.useFakeTimers()
  off = 0
  hands.clear()
  vi.stubGlobal('ResizeObserver', class { constructor(word: () => void) { grow = word } observe() { grow() } disconnect() { off++; grow = () => {} } })
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: (name: string, run: () => void) => hands.set(name, run), removeEventListener: (name: string) => hands.delete(name) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('stay at a part of a long page', () => {
  it('🔴 goes there again each time the page grows, until it is quiet for good', () => {
    const { el, scrollIntoView } = part()
    stayAt(el, { smooth: true })
    expect(scrollIntoView.mock.calls).toEqual([[{ behavior: 'smooth', block: 'start' }]])
    grow(); grow()
    expect(scrollIntoView.mock.calls.slice(1)).toEqual([[{ behavior: 'auto', block: 'start' }], [{ behavior: 'auto', block: 'start' }]])
    vi.advanceTimersByTime(HOLD_MS)
    grow()
    expect(scrollIntoView).toHaveBeenCalledTimes(3)
    expect([off, hands.size]).toEqual([1, 0])
  })
  it.each(['wheel', 'touchstart', 'pointerdown', 'keydown'])('🔴 the person moves (%s): it lets go at once', (hand) => {
    const { el, scrollIntoView } = part()
    stayAt(el)
    hands.get(hand)!()
    grow()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(hands.size).toBe(0)
  })
  it('ends when the page says so, twice is once', () => {
    const { el } = part()
    const end = stayAt(el)
    end(); end()
    expect(off).toBe(1)
  })
})
