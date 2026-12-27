/** ISR v2 RE-1 — the buying-flow strip model (board R00): parse, nodes, money words, menu counts, end. */
import { describe, expect, it } from 'vitest'
import { STALE_AFTER_MS } from '../../_area/strip/stripModel'
import { countsFromFlow, currentNode, euros, flowEnd, flowSegments, replFlowFrom, type ReplFlowBody } from './replFlow'

const BODY: ReplFlowBody = {
  toDecide: { count: 47, critical: 12, suppliers: 5 },
  drafts: { count: 6, eurCents: 1_824_000, foreignCount: 0, notSent: 2 },
  sent: { count: 9, eurCents: 6_130_000, foreignCount: 0, late: 2, notOpened: 1 },
  onTheWay: { count: 4, nextExpectedAt: '2026-12-18T09:00:00.000Z', late: 3 },
  received7d: { count: 3, pieces: 330 },
  workOrders: { count: 2 },
  dismissed14d: { count: 11 },
  readAt: '2026-12-14T09:42:00.000Z',
}

describe('replFlowFrom', () => {
  it('takes a whole answer', () => expect(replFlowFrom(BODY)).toBe(BODY))
  it('a broken answer is a failed read, never zeros', () => {
    expect(replFlowFrom(null)).toBeNull()
    expect(replFlowFrom({ ...BODY, sent: { ...BODY.sent, late: -1 } })).toBeNull()
    expect(replFlowFrom({ ...BODY, onTheWay: { count: 1, nextExpectedAt: 5 } })).toBeNull()
    expect(replFlowFrom({ ...BODY, dismissed14d: undefined })).toBeNull()
  })
})

describe('the strip as R00 draws it', () => {
  it('nodes, words and links', () => {
    const s = flowSegments(BODY)
    expect(s.map(x => [x.label, x.value, x.sub ?? null, x.late ?? null, !!x.branch])).toEqual([
      ['To decide', 47, '12 out or critical', null, false],
      ['Draft POs', 6, '2 could not be sent', null, false],
      ['Sent', 9, '1 not opened', null, false],
      ['On the way', 4, 'next Fri 18 Dec', 3, false],
      ['Received · 7 d', 3, '330 pieces', null, false],
      ['Work orders', 2, null, null, true],
      ['Dismissed', 11, '14 d', null, true],
    ])
    expect(s.map(x => x.tone ?? null)).toEqual(['bad', 'bad', null, null, null, null, null])
    expect(s.map(x => x.href ?? null)).toEqual([
      '/fulfillment/replenishment?filter=NEEDS_REORDER', '/fulfillment/replenishment/purchase-orders?view=to-send', '/fulfillment/replenishment/purchase-orders?view=with-supplier',
      '/fulfillment/replenishment/purchase-orders?view=on-the-way', '/fulfillment/replenishment/purchase-orders?view=received', '/fulfillment/replenishment/suppliers?view=made', '/fulfillment/replenishment?filter=DISMISSED',
    ])
  })

  it('no reading: every count is null (the strip says … or —)', () => {
    expect(flowSegments(null).every(x => x.value === null && !x.sub && !x.late)).toBe(true)
  })

  it('no critical: no red, no sub', () => {
    const s = flowSegments({ ...BODY, toDecide: { count: 3, critical: 0, suppliers: 1 } })[0]
    expect([s.tone, s.sub]).toEqual([undefined, undefined])
  })

  it('Suggestions is the To decide node; other pages none', () => {
    expect(currentNode('/fulfillment/replenishment?filter=CRITICAL')).toBe('toDecide')
    expect(currentNode('/fulfillment/replenishment/plan')).toBeNull()
  })

  it('M9: a node of Purchase orders is the view with the same orders, and is outlined there', () => {
    for (const s of flowSegments(BODY).filter(x => x.href?.includes('/purchase-orders'))) expect(currentNode(s.href!)).toBe(s.id)
    expect(currentNode('/fulfillment/replenishment/purchase-orders')).toBe('drafts')
    expect(currentNode('/fulfillment/replenishment/purchase-orders?view=all')).toBeNull()
  })

  it('a stale reading says its age; a failed first read says so', () => {
    const readAt = Date.parse(BODY.readAt)
    expect(flowEnd(BODY, { failed: true, readAt, now: readAt + STALE_AFTER_MS + 1 })?.kind).toBe('stale')
    expect(flowEnd(null, { failed: true, readAt: null, now: readAt })).toEqual({ kind: 'failed' })
    expect(flowEnd(BODY, { failed: false, readAt, now: readAt })).toBeNull()
  })
})

describe('money words', () => {
  it('full euros, never 10× off', () => {
    expect(euros(14_892_000)).toBe('€148,920')
    expect(euros(41_260_000)).toBe('€412,600')
  })
})

describe('menu counts from the same read', () => {
  it('Suggestions = To decide, Purchase orders = to send, Suppliers = suppliers', () => {
    expect(countsFromFlow(BODY)).toEqual({ toDecide: 47, toSend: 6, suppliers: 5 })
    expect(countsFromFlow(null)).toEqual({})
  })

  it('Work orders leads to By supplier › Made in house and is current there', () => {
    const wo = flowSegments(null).find(x => x.id === 'workOrders')
    expect(wo?.href).toBe('/fulfillment/replenishment/suppliers?view=made')
    expect(currentNode('/fulfillment/replenishment/suppliers?view=made')).toBe('workOrders')
    expect(currentNode('/fulfillment/replenishment/suppliers')).toBeNull()
  })
})
