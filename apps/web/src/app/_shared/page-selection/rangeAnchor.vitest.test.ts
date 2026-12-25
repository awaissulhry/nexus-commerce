import { describe, expect, it } from 'vitest'
import { rangeAnchor } from './rangeAnchor'

describe('Shift + click over the pages of a grid', () => {
  it('🔴 a range never comes from another page: the press ticks its own row, and the next range starts there', () => {
    const anchor = rangeAnchor()
    expect(anchor.press(0, false)).toBe(false)
    expect(anchor.press(0, true)).toBe(false)
    expect(anchor.press(1, true)).toBe(true)
    expect(anchor.press(1, true)).toBe(false)
    expect(anchor.press(0, true)).toBe(true)
  })
  it('nor from the rows as they stood before a sort or a filter, nor from nowhere', () => {
    const anchor = rangeAnchor()
    expect(anchor.press(0, true)).toBe(true)
    anchor.press(0, false)
    anchor.forget()
    expect(anchor.press(0, true)).toBe(true)
  })
})
