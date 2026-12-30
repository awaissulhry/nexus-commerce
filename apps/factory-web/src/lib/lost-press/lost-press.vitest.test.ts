import { describe, expect, it } from 'vitest'
import { belongsTo, isPress, STILL_PX, TAP_MS, type Down, type Now } from './lost-press'

const at = (over: Partial<Down<string>> = {}): Down<string> => ({ part: 'give', name: 'Give it to the designer', x: 100, y: 200, at: 1_000, touch: false, only: true, ...over })
const now = (part: string, over: Partial<Now<string>> = {}): Now<string> => ({ part, name: 'Give it to the designer', free: true, ...over })

describe('what is a press', () => {
  it('a still finger, for as long as a tap takes; with a mouse a slow one too', () => {
    expect(isPress(at(), { x: 100, y: 200, at: 1_120 })).toBe(true)
    expect(isPress(at(), { x: 100 + STILL_PX, y: 200, at: 1_120 })).toBe(true)
    expect(isPress(at(), { x: 100, y: 200, at: 1_000 + TAP_MS.mouse })).toBe(true)
  })
  it('not a finger that slid away, and not a long press', () => {
    expect(isPress(at(), { x: 100, y: 200 + STILL_PX + 1, at: 1_120 })).toBe(false)
    expect(isPress(at({ touch: true }), { x: 100, y: 200, at: 1_000 + TAP_MS.touch + 1 })).toBe(false)
  })
})

describe('whose the press is', () => {
  it('the button it went down on, wherever it is now', () => {
    expect(belongsTo(at(), now('give'), [])).toBe('give')
  })
  it('the one button that was built anew in its place', () => {
    expect(belongsTo(at(), null, [now('built anew')])).toBe('built anew')
  })
  it('nobody’s, when other words stand on it, when it is held, or when a window lies over it', () => {
    expect(belongsTo(at(), now('give', { name: 'Take it back' }), [])).toBeNull()
    expect(belongsTo(at(), now('give', { free: false }), [])).toBeNull()
    expect(belongsTo(at(), null, [now('built anew', { free: false })])).toBeNull()
  })
  it('nobody’s, when it is gone and nothing came for it, or when there are twins: before, or now', () => {
    expect(belongsTo(at(), null, [])).toBeNull()
    expect(belongsTo(at(), null, [now('first'), now('second')])).toBeNull()
    expect(belongsTo(at({ only: false }), null, [now('the other row’s')])).toBeNull()
    expect(belongsTo(at({ name: '' }), null, [now('a button without words', { name: '' })])).toBeNull()
  })
})
