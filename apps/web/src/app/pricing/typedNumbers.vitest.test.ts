import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { promotionProblem, ruleNumber, ruleProblem } from './typedNumbers'

describe('the numbers a person types on Pricing', () => {
  it('a comma is a decimal point', () => {
    expect(['49,90', '49.90', '1.234,56', '5,5', '-3,5', '20'].map(ruleNumber)).toEqual([49.9, 49.9, 1234.56, 5.5, -3.5, 20])
    expect(ruleNumber(15.5)).toBe(15.5)
  })
  it('a text that is no number, or reads two ways, is said and never sent', () => {
    expect(ruleProblem(['', undefined, '20', '5,5'])).toBeUndefined()
    expect(ruleProblem(['20', '1.200'])).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(ruleProblem(['abc'])).toMatch(/not an amount/)
    expect(promotionProblem('FIXED_PRICE', '1.200')).toMatch(/1200 or 1,2/)
    expect(promotionProblem('PERCENT_OFF', '120')).toBe('Write a percent under 100.')
    expect(promotionProblem('PERCENT_OFF', '0')).toBe('Write a number above 0.')
    expect([promotionProblem('PERCENT_OFF', '5,5'), promotionProblem('FIXED_PRICE', '129,90'), promotionProblem('FIXED_PRICE', '')]).toEqual([undefined, undefined, undefined])
  })
  // In an English browser a number field makes 12990 of "129,90"; `parseFloat("129,90")` is 129.
  it.each(['PricingMatrixClient.tsx', 'promotions/PromotionsClient.tsx', 'rules/CreateRuleModal.tsx', 'rules/EditRuleModal.tsx', 'volume-pricing/VolumePricingClient.tsx'])('%s has no number field with decimals', (file) => {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(code).not.toMatch(/type="number"\s+(inputMode="decimal"|step=)/)
    expect(code).not.toMatch(/parseFloat\(/)
  })
})
