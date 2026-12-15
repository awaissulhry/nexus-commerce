import { describe, expect, it } from 'vitest'
import { NO_SUPPLY_BADGES, SUPPLY_BADGES_URL, railBadge, supplyBadgesOf } from './supplyBadgesModel'

const out = (page: string | null) => ({ level: 'OUT', next: { page } })

describe('supply page badges (X14)', () => {
  it('reads the Out rows of the supply list in one call', () => {
    expect(SUPPLY_BADGES_URL).toBe('/api/fulfillment/supply?level=OUT&pageSize=200')
  })

  it('counts per page; red when an Out SKU is inside, amber otherwise; 0 draws nothing', () => {
    const b = supplyBadgesOf({
      countsByPage: { replenishment: 12, inbound: 3, stock: 0, outbound: 2 },
      rows: [out('inbound'), out('replenishment'), out(null)], total: 3,
    })
    expect(b).toEqual({
      pages: { replenishment: { count: 12, tone: 'danger' }, inbound: { count: 3, tone: 'danger' }, outbound: { count: 2, tone: 'warning' } },
      outCut: false,
    })
    expect(railBadge(b!, 'inbound')).toEqual({ badge: 3, badgeTone: 'danger' })
    expect(railBadge(b!, 'stock')).toEqual({})
  })

  it('says when more Out SKUs exist than one read returned', () => {
    expect(supplyBadgesOf({ countsByPage: { inbound: 1 }, rows: [out('inbound')], total: 250 })?.outCut).toBe(true)
  })

  it('a failed or foreign answer is null (the last badges stay)', () => {
    expect(supplyBadgesOf(null)).toBeNull()
    expect(supplyBadgesOf({ ok: false, code: 'FORBIDDEN' })).toBeNull()
    expect(railBadge(NO_SUPPLY_BADGES, 'inbound')).toEqual({})
  })
})
