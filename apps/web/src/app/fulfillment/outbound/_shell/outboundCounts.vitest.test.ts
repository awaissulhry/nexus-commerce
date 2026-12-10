/** Outbound v2 menu counts (P1 §2c): read from the API answers, a failed read keeps the last value, only > 0 shows. */
import { describe, expect, it } from 'vitest'
import { countBadge, labelToBuyFrom, mergeCounts, shipQueueFrom } from './outboundCounts'

describe('outbound menu counts', () => {
  it('reads the Ship queue from /sidebar/counts and Label to buy from the Shipments tabs', () => {
    expect(shipQueueFrom({ operations: { pendingOrders: 9, shipQueue: 12 } })).toBe(12)
    expect(labelToBuyFrom({ counts: { tabs: { labelToBuy: 4, labelPrinted: 2 } } })).toBe(4)
  })
  it('a missing, negative or broken value is no reading', () => {
    for (const body of [null, {}, { operations: {} }, { operations: { shipQueue: -1 } }, { operations: { shipQueue: 1.5 } }, { operations: { shipQueue: '3' } }]) {
      expect(shipQueueFrom(body)).toBeUndefined()
    }
    expect(labelToBuyFrom({ counts: { tabs: {} } })).toBeUndefined()
  })
  it('a failed read keeps the last value; a new reading replaces it, 0 included', () => {
    expect(mergeCounts({ shipQueue: 5, labelToBuy: 2 }, { shipQueue: undefined, labelToBuy: 0 })).toEqual({ shipQueue: 5, labelToBuy: 0 })
  })
  it('a row shows its count only above 0; an unknown count shows nothing', () => {
    expect(countBadge({ shipQueue: 12 }, 'shipQueue')).toBe(12)
    expect(countBadge({ shipQueue: 0 }, 'shipQueue')).toBeUndefined()
    expect(countBadge({}, 'labelToBuy')).toBeUndefined()
    expect(countBadge({ shipQueue: 3 }, undefined)).toBeUndefined()
  })
})
