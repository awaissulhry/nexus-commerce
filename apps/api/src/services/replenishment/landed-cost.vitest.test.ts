import { describe, expect, it } from 'vitest'
import { landedEuroCents } from './landed-cost.js'

describe('what one piece really costs, in euro', () => {
  it('the real cost of the last order wins over a plan', () => {
    expect(landedEuroCents({ realCents: 3700, unitCostCents: 4000, currency: 'USD', perEuro: 1.25, freightEuroCents: 100 })).toBe(3700)
  })
  it('dollars are turned into euros before the freight is added', () => {
    expect(landedEuroCents({ realCents: null, unitCostCents: 4000, currency: 'USD', perEuro: 1.25, freightEuroCents: 100 })).toBe(3300)
    expect(landedEuroCents({ realCents: null, unitCostCents: 4000, currency: 'EUR', perEuro: null, freightEuroCents: 100 })).toBe(4100)
  })
  it('not known stays not known', () => {
    expect(landedEuroCents({ realCents: null, unitCostCents: 4000, currency: 'CNY', perEuro: null, freightEuroCents: 100 })).toBeNull()
    expect(landedEuroCents({ realCents: null, unitCostCents: 4000, currency: 'EUR', perEuro: null })).toBeNull()
    expect(landedEuroCents({ realCents: 0, unitCostCents: null, currency: 'EUR', perEuro: null, freightEuroCents: 5 })).toBeNull()
  })
})
