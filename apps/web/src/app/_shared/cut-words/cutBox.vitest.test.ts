import { describe, expect, it } from 'vitest'
import { cutsWords, MOST, placeOf, toldBy, wordsOf, type Box } from './cutBox'

const box = (over: Partial<Box>): Box => ({ scrollWidth: 100, clientWidth: 100, scrollHeight: 20, clientHeight: 20, overflowX: 'hidden', overflowY: 'hidden', textOverflow: 'ellipsis', lineClamp: 'none', ...over })

describe('a text that is cut with "…" tells all of it', () => {
  it('🔴 one line with dots, or the last of some lines; never a frame that only hides', () => {
    expect(cutsWords(box({ scrollWidth: 180 }))).toBe(true)
    expect(cutsWords(box({ scrollWidth: 101 }))).toBe(false)
    expect(cutsWords(box({ scrollWidth: 180, textOverflow: 'clip' }))).toBe(false)
    expect(cutsWords(box({ scrollWidth: 180, overflowX: 'visible' }))).toBe(false)
    expect(cutsWords(box({ scrollHeight: 60, clientHeight: 40, lineClamp: '2', textOverflow: 'clip' }))).toBe(true)
    // Letters that hang under their line are no cut.
    expect(cutsWords(box({ scrollHeight: 23, lineClamp: '1' }))).toBe(false)
    expect(cutsWords(box({ scrollWidth: 180, clientWidth: 0 }))).toBe(false)
  })
  it('each line once, blanks away, a story is cut', () => {
    expect(wordsOf(['  Test   jacket\n\nTest jacket', 'Black / L'])).toBe('Test jacket\nBlack / L')
    expect(wordsOf(['x'.repeat(MOST + 50)])).toHaveLength(MOST)
    expect(wordsOf(['  '])).toBe('')
  })
  it('a page that tells it already keeps its own words', () => {
    expect(toldBy('Test jacket, black', 'Test  Jacket')).toBe(true)
    expect(toldBy('Open', 'Test jacket')).toBe(false)
    expect(toldBy(null, 'Test jacket')).toBe(false)
  })
  it('the bubble stays inside the window', () => {
    const view = { width: 390, height: 800 }, tip = { width: 260, height: 60 }
    expect(placeOf({ left: 340, width: 40, top: 300, bottom: 320 }, tip, view)).toMatchObject({ left: 122, top: 232, below: false })
    expect(placeOf({ left: 0, width: 40, top: 20, bottom: 40 }, tip, view)).toMatchObject({ left: 8, top: 48, below: true, arrow: 12 })
  })
})
