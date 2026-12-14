import { describe, expect, it } from 'vitest'
import { slowMoverBucket, toSlowMoverRow } from './slow-movers.service'

const base = {
  id: 'p1', sku: 'SKU-1', name: 'One', abcClass: 'C', last_movement_at: new Date('2026-06-01T00:00:00Z'),
}

describe('toSlowMoverRow', () => {
  it('turns every BIGINT column into a number, so the reply serializes (was a 500)', () => {
    const row = toSlowMoverRow({
      ...base, totalStock: 12n, unit_cost_cents: 450n, days_since_last_movement: 196n, capital_cents: 5400n,
    })
    expect(row).toMatchObject({
      totalStock: 12, unitCostCents: 450, daysSinceLastMovement: 196, capitalTiedUpCents: 5400, bucket: 'DORMANT',
    })
    expect(() => JSON.stringify(row)).not.toThrow()
  })

  it('keeps nulls: no cost → null unit cost and 0 capital; no movement → DORMANT', () => {
    const row = toSlowMoverRow({
      ...base, last_movement_at: null, totalStock: 3, unit_cost_cents: null, days_since_last_movement: null,
      capital_cents: null,
    })
    expect(row).toMatchObject({ unitCostCents: null, capitalTiedUpCents: 0, daysSinceLastMovement: null, bucket: 'DORMANT' })
  })
})

describe('slowMoverBucket', () => {
  it('> 180 DORMANT, > 90 SLOW, else OK', () => {
    expect(slowMoverBucket(181)).toBe('DORMANT')
    expect(slowMoverBucket(180)).toBe('SLOW')
    expect(slowMoverBucket(91)).toBe('SLOW')
    expect(slowMoverBucket(90)).toBe('OK')
    expect(slowMoverBucket(0)).toBe('OK')
  })
})
