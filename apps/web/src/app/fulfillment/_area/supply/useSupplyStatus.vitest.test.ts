/**
 * FW-2 — the one-SKU read answers { status, … } (GET /api/fulfillment/supply/:productId): the card shows its status, and
 * only for the SKU the window shows now. (The first build read the answer itself as the status: the card stayed loading.)
 */
import { describe, expect, it } from 'vitest'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { fbaUnreadOf, isNotJudged, statusOf } from './useSupplyStatus'

const status = { productId: 'p1', sku: 'GALE-JKT-BLK-M', level: 'OUT' } as unknown as SupplyStatus

describe('statusOf', () => {
  it('unwraps the answer for the SKU asked for', () => {
    expect(statusOf({ status, fbaRead: null, warnings: [], generatedAt: 'x' }, 'p1')).toBe(status)
  })
  it('another SKU\'s answer (the window moved on) or no answer → null', () => {
    expect(statusOf({ status }, 'p2')).toBeNull()
    expect(statusOf(null, 'p1')).toBeNull()
    expect(statusOf(undefined, 'p1')).toBeNull()
  })
})

describe('fbaUnreadOf', () => {
  it('only a failed Amazon read counts; other warnings do not', () => {
    expect(fbaUnreadOf({ warnings: [{ source: 'dismissals' }, { source: 'fba' }] })).toBe(true)
    expect(fbaUnreadOf({ warnings: [{ source: 'fba-pools' }] })).toBe(false)
    expect(fbaUnreadOf({})).toBe(false)
    expect(fbaUnreadOf(null)).toBe(false)
  })
})

describe('isNotJudged', () => {
  it('a 404 is "not judged", other failures are errors', () => {
    expect(isNotJudged('HTTP 404')).toBe(true)
    expect(isNotJudged('HTTP 503')).toBe(false)
    expect(isNotJudged(null)).toBe(false)
  })
})
