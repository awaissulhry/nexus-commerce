import { describe, expect, it } from 'vitest'
import { claimWithVat, creditSettles } from './claims'

describe('a claim of broken goods beside the invoice', () => {
  it('is told with the VAT of its goods; two rates have no average', () => {
    expect(claimWithVat(1_890, ['22.00'])).toBe(2_306)
    expect(claimWithVat(10_000, ['22.00', '22.00'])).toBe(12_200)
    expect(claimWithVat(10_000, ['0.00'])).toBe(10_000)
    expect(claimWithVat(10_000, ['22.00', '4.00'])).toBeNull()
    expect(claimWithVat(10_000, [])).toBeNull()
  })
  it('two sums settle each other within two cents', () => {
    expect([creditSettles(2_306, 2_304), creditSettles(2_306, 2_303)]).toEqual([true, false])
  })
})
