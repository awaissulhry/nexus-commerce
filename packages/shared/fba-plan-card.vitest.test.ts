import { describe, expect, it } from 'vitest'
import { fbaPlanCard, fbaHomeLane, FBA_PHASE_SLA } from './fba-plan-card'
import type { FbaPlanView, FbaShipmentView } from './fba-send'

const NOW = Date.parse('2026-12-14T10:00:00.000Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (ms: number) => new Date(ms).toISOString()

const ship = (over: Partial<FbaShipmentView> = {}): FbaShipmentView => ({
  id: 'S1', amazonShipmentId: 'sh1', shipmentConfirmationId: 'FBA15S1', destinationFc: 'MXP5', status: 'WORKING', units: 10,
  boxes: [], transport: null, tracking: null, shippedAt: null, shippedBy: null, amazonStatus: null, amazonStatusAt: null, amazonShippedSeenAt: null, ...over,
})
const box = (boxId: string) => ({ boxId, kind: 'mixed' as const, lengthCm: 60, widthCm: 40, heightCm: 40, weightKg: 10, items: [] })

const view = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'P', name: 'IT restock', status: 'DRAFT', step: null, source: 'matrix', amazonPlanId: null, market: 'IT', marketplaceId: 'APJ',
  from: { locationId: 'L', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: null, mixedBox: null, skus: 3, units: 48, shippedUnits: 0,
  lines: [], steps: [], options: null, choice: null, shipments: [], problems: [], message: null, nextCheckAt: null,
  createdAt: at(NOW - 2 * DAY), createdBy: null, confirmedAt: null, confirmedBy: null, cancelledAt: null,
  can: { edit: true, send: true, discard: true, choose: false, newOptions: false, retry: false, cancel: false },
  holdEndsAt: null, receiving: null, amazonAhead: null, ...over,
})

describe('fbaPlanCard — lanes and flags', () => {
  it('home lanes per status', () => {
    expect(['DRAFT', 'WAITING_FOR_CHOICE', 'READY_TO_SHIP', 'FAILED'].map(fbaHomeLane)).toEqual(['needs', 'needs', 'needs', 'needs'])
    expect(['QUEUED', 'QUOTING', 'HELD', 'CANCELLING'].map(fbaHomeLane)).toEqual(['working', 'working', 'working', 'working'])
    expect(['SHIPPED', 'AT_AMAZON', 'CLOSED', 'CANCELLED'].map(fbaHomeLane)).toEqual(['way', 'receiving', 'done', 'done'])
  })

  it('a draft: Needs you, phase 0, step age from createdAt, From → To and sizes', () => {
    expect(fbaPlanCard(view(), NOW)).toMatchObject({
      lane: 'needs', homeLane: 'needs', phase: 0, stepSince: at(NOW - 2 * DAY), stepAgeMs: 2 * DAY, from: 'IT-MAIN', to: 'IT',
      units: 48, skus: 3, boxes: 0, fcs: [], trackedBoxes: null, cheapest: null, failure: null, cancelledBy: null, receiving: null,
    })
  })

  it('a SHIPPED plan Amazon shows ahead on another shipment, or with a hold ending: pulled into Needs you, home lane kept', () => {
    const shipped = view({ status: 'SHIPPED', shipments: [ship({ shippedAt: at(NOW - 3 * DAY), boxes: [box('a'), box('b')] })] })
    expect(fbaPlanCard(shipped, NOW)).toMatchObject({ lane: 'way', homeLane: 'way', phase: 4, stepSince: at(NOW - 3 * DAY), trackedBoxes: { tracked: 2, total: 2 } })
    const holdEnding = { ...shipped, holdEndsAt: at(NOW + FBA_PHASE_SLA.hold.warn - HOUR) }
    expect(fbaPlanCard(holdEnding, NOW)).toMatchObject({ lane: 'needs', homeLane: 'way', flags: { holdEnding: true, holdEnded: false } })
    expect(fbaPlanCard({ ...shipped, holdEndsAt: at(NOW - HOUR) }, NOW).flags).toMatchObject({ holdEnding: true, holdEnded: true })
  })

  it('options ending within 24 h flag; an expired option set still shows the cheapest', () => {
    const w = view({
      status: 'WAITING_FOR_CHOICE', options: { readAt: at(NOW), expiresAt: at(NOW + 30 * HOUR), placements: [] },
      costs: { currency: 'EUR', mixedCurrency: false, basis: 'NONE', packing: null, placementFees: null, placementDiscounts: null, carrier: null, total: null, units: 48, perUnit: null, ownCarrier: false, options: [
        { placementOptionId: 'A', shipments: 1, placementFees: 10, placementDiscounts: 0, carrierCheapest: 20, total: 30, perUnit: 0.63, ownCarrierShipments: 0, expiresAt: at(NOW + 30 * HOUR), cheapest: true, fewestShipments: false },
        { placementOptionId: 'B', shipments: 2, placementFees: 10, placementDiscounts: 0, carrierCheapest: 40, total: 50, perUnit: 1.04, ownCarrierShipments: 0, expiresAt: at(NOW + 30 * HOUR), cheapest: false, fewestShipments: false },
      ] },
    })
    expect(fbaPlanCard(w, NOW)).toMatchObject({ lane: 'needs', flags: { optionsEnding: false }, cheapest: { total: 30, perUnit: 0.63, currency: 'EUR', options: 2, expiresAt: at(NOW + 30 * HOUR) } })
    expect(fbaPlanCard({ ...w, options: { ...w.options!, expiresAt: at(NOW + 23 * HOUR) } }, NOW).flags.optionsEnding).toBe(true)
  })

  it('an ERROR at Amazon on an open plan: Needs you with the FC in words', () => {
    const c = fbaPlanCard(view({ status: 'AT_AMAZON', shipments: [ship({ destinationFc: 'FCO1', amazonStatus: 'ERROR' })] }), NOW)
    expect(c).toMatchObject({ lane: 'needs', homeLane: 'receiving', flags: { amazonError: true }, failure: 'Amazon reports an error on FCO1.' })
  })

  it('FAILED: the sentence, else Amazon\'s first problem', () => {
    expect(fbaPlanCard(view({ status: 'FAILED', message: 'Sign-in expired' }), NOW).failure).toBe('Sign-in expired')
    expect(fbaPlanCard(view({ status: 'FAILED', problems: [{ code: 'X', message: 'Bad box', severity: null, details: null }] }), NOW).failure).toBe('Bad box')
  })

  it('a job step: working lane, step since the open step started; HELD stays in working', () => {
    const steps = [
      { step: 'CREATE' as const, call: null, operationId: null, shipmentId: null, startedAt: at(NOW - 2 * HOUR), finishedAt: at(NOW - HOUR), result: 'SUCCESS' as const, problems: [], note: null },
      { step: 'PACK' as const, call: null, operationId: null, shipmentId: null, startedAt: at(NOW - 30 * 60_000), finishedAt: null, result: 'IN_PROGRESS' as const, problems: [], note: null },
    ]
    expect(fbaPlanCard(view({ status: 'PACKING', steps }), NOW)).toMatchObject({ lane: 'working', phase: 1, stepAgeMs: 30 * 60_000 })
    expect(fbaPlanCard(view({ status: 'HELD', steps }), NOW).lane).toBe('working')
  })
})

describe('fbaPlanCard — receiving and done', () => {
  const receiving = { sent: 320, received: 318, missing: 2, extra: 0, final: true, closedShort: true, syncedAt: at(NOW - DAY), lines: [] }

  it('receiving summary without the lines; AT_AMAZON step since the first receipt', () => {
    const c = fbaPlanCard(view({ status: 'AT_AMAZON', receiving: { ...receiving, final: false, closedShort: false }, shipments: [ship({ amazonStatus: 'RECEIVING', amazonStatusAt: at(NOW - 60_000), receivingSince: at(NOW - 9 * DAY), shippedAt: at(NOW - 12 * DAY) })] }), NOW)
    expect(c).toMatchObject({ lane: 'receiving', phase: 5, stepAgeMs: 9 * DAY, receiving: { sent: 320, received: 318, missing: 2, final: false, closedShort: false } })
    expect(c.receiving).not.toHaveProperty('lines')
  })

  it('AT_AMAZON age follows receivingSince, never amazonStatusAt (the poll rewrites that on every read)', () => {
    const plan = (polledAgo: number, since: number | null) => view({ status: 'AT_AMAZON', shipments: [
      ship({ amazonStatus: 'RECEIVING', amazonStatusAt: at(NOW - polledAgo), receivingSince: since === null ? null : at(NOW - since) }),
      ship({ id: 'S2', amazonStatus: 'CHECKED_IN', amazonStatusAt: at(NOW - polledAgo), receivingSince: since === null ? null : at(NOW - since + DAY) }),
    ] })
    // A fresh poll does not move the age.
    expect(fbaPlanCard(plan(60_000, 9 * DAY), NOW).stepAgeMs).toBe(9 * DAY)
    expect(fbaPlanCard(plan(5 * DAY, 9 * DAY), NOW).stepAgeMs).toBe(9 * DAY)
    // The earliest receipt of the shipments counts; another receipt time moves it.
    expect(fbaPlanCard(plan(60_000, 4 * DAY), NOW).stepAgeMs).toBe(4 * DAY)
    // Nothing received yet: the plan's own times (created 2 d ago here), not the poll's minute.
    expect(fbaPlanCard(plan(60_000, null), NOW).stepAgeMs).toBe(2 * DAY)
  })

  it('closed: Done, no hold flag even with an old hold date; closed short carried', () => {
    const c = fbaPlanCard(view({ status: 'CLOSED', holdEndsAt: at(NOW - DAY), receiving }), NOW)
    expect(c).toMatchObject({ lane: 'done', phase: 6, flags: { holdEnding: false, holdEnded: false }, receiving: { closedShort: true } })
  })

  it('cancelled by Amazon (every shipment cancelled / deleted, nobody cancelled) or by you', () => {
    const shipments = [ship({ amazonStatus: 'CANCELLED' }), ship({ id: 'S2', amazonStatus: 'DELETED' })]
    expect(fbaPlanCard(view({ status: 'CANCELLED', shipments }), NOW).cancelledBy).toBe('amazon')
    expect(fbaPlanCard(view({ status: 'CANCELLED', shipments, cancelledAt: at(NOW) }), NOW).cancelledBy).toBe('you')
    expect(fbaPlanCard(view({ status: 'CANCELLED' }), NOW).cancelledBy).toBe('you')
    expect(fbaPlanCard(view({ status: 'CLOSED' }), NOW).cancelledBy).toBeNull()
  })

  it('Amazon ahead: flag, the earliest seen time, tracked boxes count only typed numbers before shipping', () => {
    const c = fbaPlanCard(view({
      status: 'READY_TO_SHIP',
      amazonAhead: { shipmentId: 'S1', shipmentConfirmationId: 'FBA15S1', amazonStatus: 'IN_TRANSIT', since: at(NOW - 2 * DAY) },
      shipments: [
        ship({ boxes: [box('a'), box('b'), box('c')], tracking: { boxes: [{ boxId: 'a', trackingId: '1Z' }], sentAt: null }, amazonShippedSeenAt: at(NOW - 2 * DAY) }),
        ship({ id: 'S2', destinationFc: 'FCO1', boxes: [box('d')], amazonShippedSeenAt: at(NOW - 3 * DAY) }),
      ],
    }), NOW)
    expect(c).toMatchObject({ lane: 'needs', flags: { amazonAhead: true }, amazonShippedSeenAt: at(NOW - 3 * DAY), fcs: ['MXP5', 'FCO1'], boxes: 4, trackedBoxes: { tracked: 1, total: 4 } })
  })
})
