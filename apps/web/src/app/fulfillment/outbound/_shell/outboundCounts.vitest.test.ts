/** Outbound v2 menu counts (P1 §2c): only a count above 0 shows. */
import { describe, expect, it } from 'vitest'
import { countBadge } from './outboundCounts'

describe('outbound menu counts', () => {
  it('a row shows its count only above 0; an unknown count shows nothing', () => {
    expect(countBadge({ shipQueue: 12 }, 'shipQueue')).toBe(12)
    expect(countBadge({ shipQueue: 0 }, 'shipQueue')).toBeUndefined()
    expect(countBadge({}, 'labelToBuy')).toBeUndefined()
    expect(countBadge({ shipQueue: 3 }, undefined)).toBeUndefined()
  })
})
