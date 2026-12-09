/**
 * Replenishment plan R6 (PR A7): a dismissed or ordered suggestion stays decided.
 * decisionStillHolds is pure; the database path is covered end to end in
 * stock-pool/stock-pool-orders.vitest.test.ts (12g).
 */
import { describe, expect, it } from 'vitest'
import { decisionStillHolds, DISMISS_SNOOZE_DAYS, type DecidedRecommendation } from './replenishment-recommendation.service.js'

const now = new Date('2026-12-09T12:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)
const dismissed = (urgency: string, at: Date): DecidedRecommendation => ({
  id: 'r1', productId: 'p1', status: 'DISMISSED', urgency, dismissedAt: at, resultingPoId: null, resultingWorkOrderId: null,
})
const acted = (po: string | null, wo: string | null = null): DecidedRecommendation => ({
  id: 'r1', productId: 'p1', status: 'ACTED', urgency: 'HIGH', dismissedAt: null, resultingPoId: po, resultingWorkOrderId: wo,
})

describe('decisionStillHolds', () => {
  it('dismissed + same urgency → holds, no new row', () => {
    expect(decisionStillHolds(dismissed('HIGH', daysAgo(1)), 'HIGH', now, {})).toBe(true)
  })
  it('dismissed + lower urgency → holds', () => {
    expect(decisionStillHolds(dismissed('HIGH', daysAgo(1)), 'MEDIUM', now, {})).toBe(true)
  })
  it('dismissed + urgency HIGH → CRITICAL → released, new ACTIVE', () => {
    expect(decisionStillHolds(dismissed('HIGH', daysAgo(1)), 'CRITICAL', now, {})).toBe(false)
  })
  it(`dismissed ${DISMISS_SNOOZE_DAYS + 1} days ago → released, new ACTIVE`, () => {
    expect(decisionStillHolds(dismissed('HIGH', daysAgo(DISMISS_SNOOZE_DAYS + 1)), 'HIGH', now, {})).toBe(false)
  })
  it('ACTED with a DRAFT or REVIEW PO → holds, no new row', () => {
    expect(decisionStillHolds(acted('po1'), 'CRITICAL', now, { poStatus: 'DRAFT' })).toBe(true)
    expect(decisionStillHolds(acted('po1'), 'CRITICAL', now, { poStatus: 'REVIEW' })).toBe(true)
  })
  it('ACTED with a CANCELLED, RECEIVED or APPROVED PO → released (approved units count as on order)', () => {
    for (const poStatus of ['CANCELLED', 'RECEIVED', 'APPROVED']) {
      expect(decisionStillHolds(acted('po1'), 'HIGH', now, { poStatus }), poStatus).toBe(false)
    }
  })
  it('ACTED with a deleted or missing PO → released', () => {
    expect(decisionStillHolds(acted('po1'), 'HIGH', now, { poStatus: 'DRAFT', poDeleted: true })).toBe(false)
    expect(decisionStillHolds(acted('po1'), 'HIGH', now, { poStatus: null, poDeleted: true })).toBe(false)
  })
  it('ACTED with an open work order → holds; a completed one → released', () => {
    expect(decisionStillHolds(acted(null, 'wo1'), 'HIGH', now, { workOrderStatus: 'IN_PROGRESS' })).toBe(true)
    expect(decisionStillHolds(acted(null, 'wo1'), 'HIGH', now, { workOrderStatus: 'COMPLETED' })).toBe(false)
  })
})
