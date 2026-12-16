/**
 * FB-3c fix: the kpis "· n urgent" counts on the strip's own late set (on the way only), never on the list's wider
 * eta=late bucket (which also holds shipments being received) — so it can never be more than the "n late" tile.
 */
import { describe, expect, it } from 'vitest'
import { stripLateWhere } from './inbound-strip.js'
import { dayStart } from './inbound-arrivals-tiles.js'

describe('stripLateWhere', () => {
  it('is on the way only (Draft, Expected, In transit), ETA before today, not deleted', () => {
    const now = new Date('2026-12-15T09:00:00Z')
    const where = stripLateWhere(now)
    expect(where.status.in).toEqual(['DRAFT', 'SUBMITTED', 'IN_TRANSIT'])
    expect(where.status.in).not.toContain('PARTIALLY_RECEIVED')
    expect(where.status.in).not.toContain('RECEIVING')
    expect(where.expectedAt.lt).toEqual(dayStart(now))
    expect(where.deletedAt).toBeNull()
  })
})
