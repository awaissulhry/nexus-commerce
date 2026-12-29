/** The plain list: pages, counts and the search. */
import { describe, expect, it } from 'vitest'
import { countWords, finds, pageOf } from './plainList'

describe('a plain list', () => {
  it('shows a page, and never an empty one after a search', () => {
    const rows = Array.from({ length: 120 }, (_, i) => i)
    expect(pageOf(rows, 50, 50)).toMatchObject({ offset: 50 })
    expect(pageOf(rows, 100, 50).shown).toHaveLength(20)
    expect(pageOf(rows.slice(0, 7), 100, 50)).toEqual({ offset: 0, shown: rows.slice(0, 7) })
    expect(pageOf([], 0, 50)).toEqual({ offset: 0, shown: [] })
  })
  it('counts in words', () => {
    expect([countWords(1, undefined, ['word', 'words']), countWords(3, 40, ['word', 'words']), countWords(1240, 1240, ['word', 'words'])]).toEqual(['1 word', '3 of 40 words', '1,240 words'])
  })
  it('finds without accents and capitals, every word somewhere', () => {
    expect(finds('perche no', 'Perché', 'NO')).toBe(true)
    expect(finds('perche si', 'Perché', 'NO')).toBe(false)
    expect(finds('  ', null)).toBe(true)
  })
})
