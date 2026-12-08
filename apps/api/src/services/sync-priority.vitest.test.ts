/**
 * SAFE-3b (Bulk Operations) — every outbound job carries a priority, and a sale's stock push is the first of all.
 *
 * 🔴 WHAT THIS GUARDS. BullMQ 5 takes a job with NO priority before any prioritized job. The order lane gave a sale's
 * stock push 1 and every other job none, so the sale went behind them all. Now: 1 a sale's stock push, 2 any other
 * stock push, 5 everything else, 10 price and text. `NEXUS_OUTBOUND_PRIORITY=0` turns the whole table off.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OUTBOUND_JOB_PRIORITY, outboundJobPriority, withOutboundPriority } from './sync-priority.js'

afterEach(() => { vi.unstubAllEnvs() })

describe('SAFE-3b — the outbound job priority table', () => {
  it('a sale\'s stock push 1, another stock push 2, everything else 5, price and text 10', () => {
    expect(OUTBOUND_JOB_PRIORITY).toEqual({ saleStock: 1, stock: 2, other: 5, priceOrText: 10 })
    for (const reason of ['ORDER_PLACED', 'ORDER_CANCELLED', 'ORDER_REFUNDED', 'RETURN_RESTOCKED']) expect(outboundJobPriority('QUANTITY_UPDATE', reason)).toBe(1)
    for (const reason of ['MANUAL_ADJUSTMENT', 'SYNC_RECONCILIATION', 'RETURN_RECEIVED', undefined, null]) expect(outboundJobPriority('QUANTITY_UPDATE', reason)).toBe(2)
    expect(outboundJobPriority('PRICE_UPDATE')).toBe(10)
    expect(outboundJobPriority('CONTENT_UPDATE')).toBe(10)
    for (const type of ['LISTING_SYNC', 'ATTRIBUTE_UPDATE', 'FULL_SYNC', 'UNPUBLISH_LISTING', 'STATUS_UPDATE', null, undefined]) expect(outboundJobPriority(type)).toBe(5)
    // A sale's reason never raises a push that is not a stock push.
    expect(outboundJobPriority('PRICE_UPDATE', 'ORDER_PLACED')).toBe(10)
  })

  it('withOutboundPriority adds it to the job options and keeps the rest', () => {
    expect(withOutboundPriority({ delay: 30_000, jobId: 'q1' }, 'QUANTITY_UPDATE', 'ORDER_PLACED')).toEqual({ delay: 30_000, jobId: 'q1', priority: 1 })
    expect(withOutboundPriority({ jobId: 'q2' }, 'PRICE_UPDATE')).toEqual({ jobId: 'q2', priority: 10 })
  })

  it('NEXUS_OUTBOUND_PRIORITY=0 turns the whole table off: first in, first out', () => {
    vi.stubEnv('NEXUS_OUTBOUND_PRIORITY', '0')
    for (const [type, reason] of [['QUANTITY_UPDATE', 'ORDER_PLACED'], ['QUANTITY_UPDATE', undefined], ['PRICE_UPDATE', undefined], ['LISTING_SYNC', undefined]] as const) {
      expect(outboundJobPriority(type, reason)).toBeUndefined()
    }
    const opts = withOutboundPriority({ jobId: 'q3' }, 'PRICE_UPDATE')
    expect(opts).toStrictEqual({ jobId: 'q3' })
  })
})
