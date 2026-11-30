import { describe, expect, it } from 'vitest'
import { roughAmount, roughInUse, standardFrom } from './standard'

/** owr-s4-5 step 2: KEPT → ROUGH (own type, then parent) → null. Every name is made up. Written, not run (checks at the end). */
const touring = { id: 'touring', name: 'Touring jacket', roughStandardCost: null }
const jacket = { id: 'jacket', name: 'Jacket', roughStandardCost: 18500 }

describe('the standard a product counts with (owr-s4-5 step 2)', () => {
  it('takes the kept standard first', () => {
    expect(standardFrom({ kept: '172.4', chain: [touring, jacket], currency: 'EUR', productType: 'JACKET' })).toEqual({ from: 'KEPT', amount: '172.4', kind: 'Jacket', fromTypeId: null })
  })

  it('else the rough standard of its kind: its own type, else the parent\'s', () => {
    expect(standardFrom({ kept: null, chain: [touring, jacket], currency: 'EUR', productType: 'JACKET' })).toEqual({ from: 'ROUGH', amount: '185', kind: 'Jacket', fromTypeId: 'jacket' })
    const own = { ...touring, roughStandardCost: 20999 }
    expect(standardFrom({ kept: null, chain: [own, jacket], currency: 'EUR', productType: 'JACKET' })).toEqual({ from: 'ROUGH', amount: '209.99', kind: 'Touring jacket', fromTypeId: 'touring' })
    expect(roughInUse([touring, jacket])?.id).toBe('jacket')
    expect(roughInUse([touring])).toBeNull()
  })

  it('else none; the kind is the product\'s own type, else its product type', () => {
    expect(standardFrom({ kept: null, chain: [touring], currency: 'EUR', productType: 'JACKET' })).toEqual({ from: null, amount: null, kind: 'Touring jacket', fromTypeId: null })
    expect(standardFrom({ kept: null, chain: [], currency: 'EUR', productType: 'GLOVES' })).toEqual({ from: null, amount: null, kind: 'gloves', fromTypeId: null })
  })

  it('reads minor units exactly (no float): 0 is a rough standard too', () => {
    expect(roughAmount(1850, 'EUR')).toBe('18.5')
    expect(roughAmount(1, 'EUR')).toBe('0.01')
    expect(standardFrom({ kept: null, chain: [{ ...touring, roughStandardCost: 0 }], currency: 'EUR', productType: 'JACKET' }).amount).toBe('0')
  })
})
