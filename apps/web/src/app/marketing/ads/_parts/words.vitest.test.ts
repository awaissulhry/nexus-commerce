import { describe, expect, it } from 'vitest'
import { listOf, many, sideBySide } from './words'

describe('words', () => {
  it('how many', () => expect([many(1, 'campaign'), many(1204, 'campaign'), many(0, 'search', 'searches')]).toEqual(['1 campaign', '1,204 campaigns', '0 searches']))
  it('a list of names', () => expect([listOf([]), listOf(['A']), listOf(['A', 'B']), listOf(['A', 'B', 'C'])]).toEqual(['', 'A', 'A and B', 'A, B and C']))
  it('two currencies are never one amount', () => expect(sideBySide(['€140', '£12'])).toBe('€140 + £12'))
  it('two hidden amounts are one dash, and a hidden one beside a known one keeps its place', () => expect([sideBySide(['–', '–']), sideBySide(['€140', '–']), sideBySide(['9%', '8%'], ' · '), sideBySide([])]).toEqual(['–', '€140 + –', '9% · 8%', '']))
})
