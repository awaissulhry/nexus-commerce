import { describe, expect, it } from 'vitest'
import { slowMoverBucket, slowMoverPlaces, toSlowMoverRow } from './slow-movers.service'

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

  it('keeps nulls: no cost → null unit cost and null capital, never 0; no movement → DORMANT', () => {
    const row = toSlowMoverRow({
      ...base, last_movement_at: null, totalStock: 3, unit_cost_cents: null, days_since_last_movement: null,
      capital_cents: null,
    })
    expect(row).toMatchObject({ unitCostCents: null, capitalTiedUpCents: null, daysSinceLastMovement: null, bucket: 'DORMANT' })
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

describe('slowMoverPlaces (ISR v2 D3 A)', () => {
  const level = (id: string, productId: string, code: string, type: string, quantity: number, bins: [string, number][] = []) => ({
    id, productId, locationId: `loc-${code}`, quantity, reserved: 1, location: { code, type },
    binQuantities: bins.map(([b, n]) => ({ quantity: n, bin: { code: b } })),
  })
  it('keeps own warehouse shelves with units, Amazon apart, other locations out', () => {
    const at = slowMoverPlaces([
      level('l2', 'p1', 'IT-RICCIONE', 'WAREHOUSE', 4), level('l1', 'p1', 'IT-MAIN', 'WAREHOUSE', 9, [['B-01', 2], ['A-03-2', 7]]),
      level('l3', 'p1', 'IT-OVF', 'WAREHOUSE', 0), level('l4', 'p1', 'AMAZON-DE-FBA', 'AMAZON_FBA', 14), level('l5', 'p1', 'SHOP', 'SHOPIFY_LOCATION', 2),
      level('l6', 'p2', 'AMAZON-IT-FBA', 'AMAZON_FBA', 5),
    ])
    expect(at.get('p1')).toEqual({
      fbaUnits: 14,
      shelves: [
        { levelId: 'l1', locationId: 'loc-IT-MAIN', code: 'IT-MAIN', onHand: 9, reserved: 1, bins: [{ code: 'A-03-2', units: 7 }, { code: 'B-01', units: 2 }] },
        { levelId: 'l2', locationId: 'loc-IT-RICCIONE', code: 'IT-RICCIONE', onHand: 4, reserved: 1, bins: [] },
      ],
    })
    expect(at.get('p2')).toEqual({ fbaUnits: 5, shelves: [] })
  })
})
