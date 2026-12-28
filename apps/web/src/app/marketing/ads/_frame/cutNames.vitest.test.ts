import { describe, expect, it } from 'vitest'
import { bubbleAt, endsInDots, saidIn, type CutBox } from './cutNames'

const box = (over: Partial<CutBox> = {}): CutBox => ({ scrollWidth: 300, clientWidth: 120, scrollHeight: 20, clientHeight: 20, overflow: 'hidden', textOverflow: 'ellipsis', lineClamp: 'none', ...over })

describe('a name that ends in "…"', () => {
  it('one line too long, or more lines than it may show', () => {
    expect(endsInDots(box())).toBe(true)
    expect(endsInDots(box({ scrollWidth: 120, scrollHeight: 60, clientHeight: 40, textOverflow: 'clip', lineClamp: '2' }))).toBe(true)
  })
  it('is not one that fits, that scrolls, or that shows over its edge', () => {
    expect(endsInDots(box({ scrollWidth: 121 }))).toBe(false)
    expect(endsInDots(box({ textOverflow: 'clip' }))).toBe(false)
    expect(endsInDots(box({ overflow: 'visible' }))).toBe(false)
  })
})

describe('its bubble', () => {
  const view = { width: 400, height: 600 }, bubble = { width: 200, height: 40 }
  it('of a field stands under it, so that its label can be read; over it only when there is no room below', () => {
    expect(bubbleAt({ left: 100, width: 100, top: 300, bottom: 320 }, bubble, view, true)).toMatchObject({ top: 328, below: true })
    expect(bubbleAt({ left: 100, width: 100, top: view.height - 40, bottom: view.height - 10 }, bubble, view, true)).toMatchObject({ below: false })
  })
  it('stands over the middle of the name', () => { expect(bubbleAt({ left: 100, width: 100, top: 300, bottom: 320 }, bubble, view)).toEqual({ left: 50, top: 252, arrow: 100, below: false }) })
  it('stays in the window at its edges, and goes under the name when there is no room above', () => {
    expect(bubbleAt({ left: 380, width: 20, top: 300, bottom: 320 }, bubble, view)).toMatchObject({ left: 192, arrow: 190 })
    expect(bubbleAt({ left: 0, width: 30, top: 10, bottom: 30 }, bubble, view)).toMatchObject({ left: 8, top: 38, below: true })
  })
})

describe('two bubbles for the same focus', () => {
  it('this one keeps still when another one says all of its words', () => {
    expect(saidIn(['Winter jacket\n  for men, black'], ['Winter jacket for men, black'])).toBe(true)
    expect(saidIn(['Winter jacket\nWinter in Italy'], ['Winter in Italy'])).toBe(true)
  })
  it('and speaks when there is none, or when the other one says something else or less', () => {
    expect(saidIn([], ['Winter jacket'])).toBe(false)
    expect(saidIn(['Nothing is changed yet'], ['Winter jacket'])).toBe(false)
    expect(saidIn(['Winter jacket'], ['Winter jacket', 'B0TEST0001'])).toBe(false)
  })
})
