/** FBA v3 X09 — the ONE supply ladder on Replenishment › Suggestions: one level everywhere, line 2 = the other pages. */
import { describe, expect, it } from 'vitest'
import type { SupplyLaneStatus, SupplyLevel, SupplyStatus } from '@nexus/shared/supply-status'
import { cellStatus, fallbackLevel, ladderCounts, levelOf, otherPagesStep, worstOf, type SupplyFacts } from './supplyModel'

const lane = (l: 'OWN' | 'FBA', level: SupplyLevel, coverDays: number | null = 5): SupplyLaneStatus =>
  ({ lane: l, level, rule: 'r', basis: 'COVER', units: 5, coverDays, leadTimeDays: 35, speed: 1 })

function status(level: SupplyLevel, over: Partial<SupplyStatus> = {}, pipe: { inbound?: Partial<SupplyStatus['pipeline']['inbound']>; fba?: Partial<SupplyStatus['pipeline']['fba']> } = {}): SupplyStatus {
  return {
    productId: 'p1', sku: 'GALE-JKT-BLK-M', name: null, level, rule: 'r',
    where: { which: 'OWN', own: lane('OWN', level), fba: null }, coverDays: { own: 5, fba: null },
    next: { words: 'Draft PO · 168', page: 'replenishment', href: '/fulfillment/replenishment?sku=GALE-JKT-BLK-M', waits: false, late: false },
    pipeline: {
      po: { onOrderUnits: 0, draftUnits: 0, first: null },
      inbound: { units: 0, first: null, ...pipe.inbound },
      fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null, ...pipe.fba },
    },
    ads: null, ...over,
  }
}
const row = (over: Partial<SupplyFacts> = {}): SupplyFacts => ({ sku: 'A', currentStock: 10, urgency: 'HIGH', daysOfStockLeft: 10, supply: null, ...over })

describe('the level', () => {
  it('is the supply status when there is one, else the suggestion on the same ladder', () => {
    expect(levelOf(row({ supply: status('OVER') }))).toBe('OVER')
    expect(fallbackLevel({ currentStock: 0, urgency: 'CRITICAL' })).toBe('OUT')
    expect(fallbackLevel({ currentStock: 3, urgency: 'CRITICAL' })).toBe('CRITICAL')
    expect(fallbackLevel({ currentStock: 3, urgency: 'MEDIUM' })).toBe('LOW')
    expect(fallbackLevel({ currentStock: 3, urgency: 'LOW' })).toBe('OK')
  })
  it('counts each row once, and the rows also low at Amazon', () => {
    const both = status('OUT', { where: { which: 'BOTH', own: lane('OWN', 'OUT'), fba: lane('FBA', 'CRITICAL') } })
    const c = ladderCounts([row({ supply: both }), row(), row({ urgency: 'CRITICAL' })])
    expect(c.levels).toEqual({ OUT: 1, CRITICAL: 1, LOW: 1, OK: 0, OVER: 0 })
    expect([c.atRisk, c.lowAtAmazon]).toEqual([2, 1])
  })
})

describe('line 2 says what the OTHER pages do', () => {
  it("never repeats this page's own step: the Action column has it", () => {
    expect(otherPagesStep(row({ supply: status('LOW') }))).toEqual({ words: '—', page: null, href: null, late: false })
    expect(cellStatus(row({ supply: status('LOW') }))?.next.href).toBeNull()
  })
  it('keeps a step another page acts on', () => {
    const s = status('CRITICAL', { next: { words: 'Send 40 to Amazon', page: 'outbound', href: '/fulfillment/outbound/fba?sku=X', waits: false, late: false } })
    expect(otherPagesStep(row({ supply: s }))).toMatchObject({ words: 'Send 40 to Amazon', page: 'outbound' })
    const draft = status('CRITICAL', { next: { words: '12 in a draft to Amazon', page: 'outbound', href: '/x', waits: false, late: false } }, { fba: { inDrafts: 12 } })
    expect(otherPagesStep(row({ supply: draft }))).toMatchObject({ words: 'FBA: 12 in a draft', page: 'outbound' })
  })
  it('links an inbound on its way, and says when it is late', () => {
    const first = { shipmentId: 's1', reference: 'IN-1', eta: '2026-12-18T00:00:00Z', late: false, lateDays: 0 }
    expect(otherPagesStep(row({ supply: status('LOW', {}, { inbound: { units: 24, first } }) }))).toEqual({ words: '+24 lands 18 Dec', page: 'inbound', href: '/fulfillment/inbound?shipment=s1', late: false })
    expect(otherPagesStep(row({ supply: status('LOW', {}, { inbound: { units: 24, first: { ...first, late: true, lateDays: 3 } } }) }))).toMatchObject({ words: '+24 · 3 d late', late: true })
  })
  it('says the Amazon send waits for own stock', () => {
    expect(otherPagesStep(row({ supply: status('OUT', {}, { fba: { capReason: 'OWN_STOCK' } }) }))).toMatchObject({ words: 'FBA waits for PO', page: 'outbound' })
  })
  it('an OK row says the event it is here for', () => {
    expect(otherPagesStep(row({ supply: status('OK', { next: { words: 'Nothing to do', page: null, href: null, waits: false, late: false } }), prepEvent: { name: 'Winter sale DE' } })).words).toBe('Plan: Winter sale DE')
    expect(otherPagesStep(row({ supply: status('OUT'), prepEvent: { name: 'Winter sale DE' } })).words).toBe('—')
  })
})

describe('a family shows the size that sets its level', () => {
  it('worst level first, then the shortest cover', () => {
    const l = row({ sku: 'L', urgency: 'CRITICAL', daysOfStockLeft: 9 })
    const m = row({ sku: 'M', urgency: 'CRITICAL', daysOfStockLeft: 3 })
    expect(worstOf([row({ sku: 'XL' }), l, m])?.sku).toBe('M')
    expect(worstOf([])).toBeNull()
  })
})
