import { describe, expect, it } from 'vitest'
import { grown, lackOf } from './growNumbers'

describe('a number is never cut', () => {
  const cell = { left: 100, right: 200 }
  it('what stands in its cell needs nothing', () => { expect(lackOf(cell, { left: 130, right: 200.4 }, 0)).toBe(0); expect(grown(128, 0)).toBe(128) })
  it('what stands out at the left, at the right or behind the dots is counted', () => { expect(lackOf(cell, { left: 80, right: 200 }, 0)).toBe(20); expect(lackOf(cell, { left: 100, right: 231 }, 0)).toBe(31); expect(lackOf(cell, { left: 100, right: 200 }, 12)).toBe(12) })
  it('a column grows, it never gets smaller, and not without an end', () => { expect(grown(128, 20)).toBe(150); expect(grown(400, 300)).toBe(420); expect(grown(500, 10)).toBe(500) })
})
