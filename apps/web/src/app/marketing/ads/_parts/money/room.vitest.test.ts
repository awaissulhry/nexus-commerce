/** Room for words and numbers: a column grows to its longest line, a graph counts in thousands when it must. */
import { describe, expect, it } from 'vitest'
import { headRoom, roomFor, thousands, widthIn } from './room'

describe('room', () => {
  it('a longer number needs more room, points and spaces less than figures', () => { expect(widthIn('€1,234,567.89')).toBeGreaterThan(widthIn('€8,488')); expect(widthIn('1,,,,')).toBeLessThan(widthIn('11111')) })
  it('a column is as wide as its longest line, and never narrower than it was drawn', () => {
    expect(roomFor(196, ['€7', null, undefined])).toBe(196)
    expect(roomFor(196, ['€1,234,567.89 → €1,234,567.89'])).toBeGreaterThan(240)
  })
  it('a column is never narrower than its own head; one without a width stays free', () => {
    // How wide these words are in the letters of a head, measured in the browser; beside them the sides (28), the menu (22) and the arrow of the sort (14).
    const measured: Array<[string, number]> = [['Changes 7 d', 69], ['Mode', 32], ['Stage and goal', 83], ['Sales from ads', 83], ['Profit after ads', 83], ['Budget a day', 73], ['Campaign', 57], ['ACoS', 31], ['Amount', 45], ['Spent so far', 68], ['Ads of the month', 96], ['Comma', 43], ['Our cost', 48], ['Nexus’ idea', 66], ['Last changed', 76], ['Came back', 63], ['Search term', 68]]
    for (const [words, px] of measured) { const { width } = headRoom({ headerName: words, width: 40 }); expect(width, words).toBeGreaterThanOrEqual(px + 64); expect(width, words).toBeLessThanOrEqual(px + 84) }
    expect(headRoom({ headerName: 'Mode', width: 184 }).width).toBe(184)
    expect(headRoom({ headerName: 'Campaign' })).toEqual({ headerName: 'Campaign' })
  })
})
describe('thousands', () => {
  const left = { key: 'spend', axis: 'left' as const, stack: [{ key: 'top' }, { key: 'rest' }] }, right = { key: 'sales', axis: 'right' as const }
  it('small numbers stay as they are', () => expect(thousands([{ d: 'a', top: 5, rest: 6, sales: 99_999 }], [left, right])).toEqual({ per: { left: 1, right: 1 }, rows: [{ d: 'a', top: 5, rest: 6, sales: 99_999 }] }))
  it('only the side that needs it counts in thousands, a stack by its sum, words never', () => expect(thousands([{ d: '2026', top: 60_000, rest: 50_000, sales: 10 }], [left, right])).toEqual({ per: { left: 1000, right: 1 }, rows: [{ d: '2026', top: 60, rest: 50, sales: 10 }] }))
})
