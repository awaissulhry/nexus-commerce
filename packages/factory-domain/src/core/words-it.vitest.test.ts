import { describe, expect, it } from 'vitest'
import { italianOf, wordsBoth } from './words-it'

describe('a sentence of a good answer in both languages', () => {
  it('carries its Italian where it is known, and nothing where it is not', () => {
    const { words, wordsIt } = wordsBoth('Lot L-1 is fine.', 'Il lotto L-1 va bene.')
    expect(italianOf(words)).toEqual({ wordsIt })
    expect(italianOf('Nobody said this one.')).toEqual({})
  })
})
