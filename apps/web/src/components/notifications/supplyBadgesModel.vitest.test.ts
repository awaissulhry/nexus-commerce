import { describe, expect, it } from 'vitest'
import { NO_SUPPLY_BADGES, SUPPLY_BADGES_URL, railBadge, supplyBadgesOf } from './supplyBadgesModel'

describe('supply page badges (X14)', () => {
  it('reads the page totals of the supply list in one call, one row', () => {
    expect(SUPPLY_BADGES_URL).toBe('/api/fulfillment/supply?pageSize=1')
  })

  it('counts per page; red when an Out SKU is inside (outByPage), amber otherwise; 0 draws nothing', () => {
    const b = supplyBadgesOf({
      countsByPage: { replenishment: 12, inbound: 3, stock: 0, outbound: 2 },
      outByPage: { replenishment: 4, inbound: 1, stock: 0, outbound: 0 },
      rows: [], total: 300,
    })
    expect(b).toEqual({
      pages: { replenishment: { count: 12, tone: 'danger' }, inbound: { count: 3, tone: 'danger' }, outbound: { count: 2, tone: 'warning' } },
    })
    expect(railBadge(b!, 'inbound')).toEqual({ badge: 3, badgeTone: 'danger' })
    expect(railBadge(b!, 'stock')).toEqual({})
  })

  it('a failed or foreign answer is null (the last badges stay)', () => {
    expect(supplyBadgesOf(null)).toBeNull()
    expect(supplyBadgesOf({ ok: false, code: 'FORBIDDEN' })).toBeNull()
    expect(supplyBadgesOf({ countsByPage: { inbound: 1 } })).toBeNull()
    expect(railBadge(NO_SUPPLY_BADGES, 'inbound')).toEqual({})
  })
})
