import { describe, expect, it } from 'vitest'
import { goodsVatFor } from '../tax/goods-vat'
import { orderVatStand, orderVatWords, saysVatZero } from './order-vat'

const ZERO = [{ vatRatePct: '0.00', vatNature: 'N3.2' }]
const ITALIAN = [{ vatRatePct: '22.00', vatNature: null }]
const now = (viesValid: boolean) => (goodsVatFor({ taxMode: 'EU_B2B', viesValid }) as { treatment: never }).treatment

describe('whether the VAT an order says still holds', () => {
  it('VAT 0 inside the EU holds only while the number is proven', () => {
    expect(orderVatStand({ order: ZERO, now: now(true), vies: 'VALID' })).toBe('AGREES')
    expect((['UNCHECKED', 'EXPIRED', 'HELD'] as const).map((vies) => orderVatStand({ order: ZERO, now: now(false), vies }))).toEqual(['NOT_CHECKED', 'NOT_CHECKED', 'NOT_CHECKED'])
    expect(orderVatStand({ order: ZERO, now: now(false), vies: 'INVALID' })).toBe('NOT_VALID')
    // They moved to Italy since, or the details say another kind of customer.
    expect(orderVatStand({ order: ZERO, now: now(false), vies: 'NOT_APPLICABLE' })).toBe('CHANGED')
  })
  it('an order with Italian VAT, one whose VAT is not decided and a customer outside the EU are asked nothing', () => {
    expect(orderVatStand({ order: ITALIAN, now: now(false), vies: 'UNCHECKED' })).toBe('AGREES')
    expect(orderVatStand({ order: [{ vatRatePct: null, vatNature: null }], now: now(false), vies: 'UNCHECKED' })).toBe('AGREES')
    expect(orderVatStand({ order: ZERO, now: null, vies: 'UNCHECKED' })).toBe('AGREES')
    const outside = (goodsVatFor({ taxMode: 'EXTRA_EU' }) as { treatment: never }).treatment
    expect(orderVatStand({ order: [{ vatRatePct: '0.00', vatNature: 'N3.1' }], now: outside, vies: 'NOT_APPLICABLE' })).toBe('AGREES')
    expect([saysVatZero(ZERO), saysVatZero(ITALIAN), saysVatZero([])]).toEqual([true, false, false])
  })
  it('the words say what is wrong and both ways on, in two languages', () => {
    for (const stand of ['NOT_CHECKED', 'NOT_VALID', 'CHANGED'] as const) {
      const words = orderVatWords(stand, { party: 'Demo GmbH', number: 'DE136695976' })
      expect(words.en).toMatch(/Demo GmbH/)
      expect(words.en).toContain('invoice with 22 %')
      expect(words.it).toMatch(/Demo GmbH[\s\S]*fattura con il 22 %/)
    }
    expect(orderVatWords('NOT_CHECKED', { party: 'Demo GmbH', number: null }).en).toContain('The VAT number of Demo GmbH is not checked')
  })
})
