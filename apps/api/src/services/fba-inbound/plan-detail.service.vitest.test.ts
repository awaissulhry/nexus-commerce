/**
 * FBA v3 FB-17c — the plan window's extra facts (GET /api/fba/inbound/plans/:id), on a fake client: `planViews` and
 * `planDetailOf` take the client and the plan row, so no database is needed. What this proves:
 *   lines     dangerousGoods from the product's UN number / hazmat class; barcodeKind from labelOwner (NONE → maker EAN,
 *             SELLER / AMAZON → FNSKU label, not set → null); newOnFba = no FNSKU on the product nor on Amazon's shipment
 *             item; prepCategory null (no source) and named in comingLater.
 *   boxes     a packed box carries its weighed kg next to the plan's box weight of the same number; a planned box nobody
 *             opened comes with planKg and no weighed kg; a packed box the plan has no box for: planKg null.
 *   costs     Amazon's prep / box content / item label charges are null at placement, and booked only once booked.
 *   transport bookedAt / bookedBy / voidableUntil from FB-17's bookingOf (the stored quote), never assumed.
 *   no Amazon the fake client has no Amazon client; the reads are the client's only.
 *   settled   FB-20: the stored settlement flat file lines naming the plan's FBA15… id, next to what Nexus booked; a
 *             carrier charge above the booked quote by more than the tolerance is re-rated up; no line → null with words.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
vi.mock('../../clients/amazon-fba-inbound-v2.client.js', () => ({ inboundWritesEnabled: () => false }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn() } }))
vi.mock('./send.service.js', () => ({ cancelPlan: vi.fn() }))

import { FBA_PLAN_COMING_LATER, barcodeKindOf, planBoxRows, planDetailOf, settlementIdsOf } from './plan-detail.service.js'
import { planViews, type PlanViewRow } from './read.service.js'

const NOW = new Date('2026-12-14T10:00:00Z')

const line = (sku: string, labelOwner: string | null, fnsku: string | null) => ({
  productId: `p-${sku}`, msku: sku, quantity: 24, caseCounts: [], looseUnits: 0, prepOwner: 'SELLER', labelOwner,
  shippedQuantity: 0, reservationId: null, createdAt: NOW, product: { sku, fnsku, weightValue: null, weightUnit: null, costPrice: null },
})

const packing = {
  packingOptionId: 'po1', fees: [], sentAt: null,
  groups: [{
    packingGroupId: 'pg1', items: [],
    boxes: [
      { kind: 'case', packingGroupId: 'pg1', quantity: 2, lengthCm: 60, widthCm: 40, heightCm: 35, weightKg: 14.8, items: [{ productId: 'p-GRY', msku: 'GRY', quantity: 24 }] },
      { kind: 'case', packingGroupId: 'pg1', quantity: 1, lengthCm: 50, widthCm: 40, heightCm: 30, weightKg: 9.6, items: [{ productId: 'p-VEST', msku: 'VEST', quantity: 24 }] },
    ],
  }],
}
const transport = (voidableUntil: string | null) => ({
  transportationOptionId: 't1', shipmentId: 'sh1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL',
  shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: { amount: 231.4, currency: 'EUR' }, expiresAt: null, voidableUntil }, preconditions: [],
})
const options = (voidableUntil: string | null) => ({
  readAt: NOW.toISOString(), expiresAt: null,
  placements: [{ placementOptionId: 'pl1', status: 'ACCEPTED', expiresAt: null, fees: [], discounts: [], shipments: [{ shipmentId: 'sh1', destinationFc: 'MXP5', destinationTown: null, transport: [transport(voidableUntil)], deliveryWindows: [] }] }],
})
const choice = { placementOptionId: 'pl1', shipments: [{ shipmentId: 'sh1', transportationOptionId: 't1' }] }

const plan = (over: Record<string, unknown> = {}) => ({
  id: 'plan-1', name: 'IT restock 12-15', status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', source: 'automation', planId: 'wf1',
  marketplaceId: null, sourceLocationId: null, readyToShipOn: null, mixedBox: null, packing, options: options('2026-12-15T10:12:00Z'),
  choice: null, steps: [], lastError: null, nextCheckAt: null, createdAt: NOW, createdBy: null, confirmedAt: null, confirmedBy: null,
  cancelledAt: null, updatedAt: NOW,
  lines: [line('GRY', 'NONE', 'X00GRY'), line('VEST', 'SELLER', null), line('HELMET', null, null)],
  ...over,
}) as unknown as PlanViewRow

const fakeDb = (packed: unknown[] = [], shipmentItems: Array<{ productId: string; fnsku: string | null }> = [], extra: { shipments?: unknown[]; settlements?: unknown[] } = {}) => {
  const db = {
    stockLocation: { findMany: vi.fn(async () => []) },
    marketplace: { findMany: vi.fn(async () => []) },
    fBAShipment: {
      findMany: vi.fn(async (args: { select: Record<string, unknown> }) => ('planRowId' in args.select ? extra.shipments ?? [] : [{ items: shipmentItems }])),
    },
    settlementReport: { findMany: vi.fn(async () => extra.settlements ?? []) },
    stockReservation: { findMany: vi.fn(async () => []) },
    product: {
      findMany: vi.fn(async (args: { select: Record<string, unknown> }) => ('hazmatClass' in args.select
        ? [
          { id: 'p-GRY', hazmatUnNumber: null, hazmatClass: null },
          { id: 'p-VEST', hazmatUnNumber: ' ', hazmatClass: null },
          { id: 'p-HELMET', hazmatUnNumber: 'UN3481', hazmatClass: null },
        ]
        : [])),
    },
    productImage: { findMany: vi.fn(async () => []) },
    fbaPackedBox: { findMany: vi.fn(async () => packed) },
  }
  return db
}

async function detail(row: PlanViewRow, db = fakeDb()) {
  const [view] = await planViews(db as never, [row], NOW)
  return planDetailOf(db as never, row, view, NOW)
}

describe('FB-17c plan window — lines', () => {
  it('barcode kind: NONE = the maker EAN, SELLER / AMAZON = FNSKU label, not set = null', () => {
    expect(barcodeKindOf('NONE')).toBe('MAKER_EAN')
    expect(barcodeKindOf('SELLER')).toBe('FNSKU_LABEL')
    expect(barcodeKindOf('AMAZON')).toBe('FNSKU_LABEL')
    expect(barcodeKindOf(null)).toBeNull()
  })

  it('dangerous goods, barcode, new on FBA per line; prep category null and named in comingLater', async () => {
    const view = await detail(plan(), fakeDb([], [{ productId: 'p-HELMET', fnsku: 'X00HLM' }]))
    expect(view.lines.map((l) => [l.sku, l.dangerousGoods, l.barcodeKind, l.newOnFba, l.prepCategory])).toEqual([
      ['GRY', false, 'MAKER_EAN', false, null],
      ['VEST', false, 'FNSKU_LABEL', true, null],
      // no FNSKU on the product, but Amazon's shipment item has one: not new
      ['HELMET', true, null, false, null],
    ])
    expect(view.comingLater).toEqual([FBA_PLAN_COMING_LATER.prepCategory, FBA_PLAN_COMING_LATER.serviceCosts, FBA_PLAN_COMING_LATER.lastCheckedAt])
    expect(view.lastCheckedAt).toBeNull()
    // the existing fields stay as they were
    expect(view.lines[0]).toMatchObject({ productId: 'p-GRY', msku: 'GRY', quantity: 24, fnsku: 'X00GRY', labelOwner: 'NONE' })
  })
})

describe('FB-17c plan window — boxes', () => {
  it('a packed box: weighed kg next to the plan kg of its number; an unopened planned box: plan facts only', async () => {
    const packed = [
      { boxNumber: 1, packingGroupId: 'pg1', contents: [{ productId: 'p-GRY', sku: 'GRY', msku: 'GRY', fnsku: null, units: 24 }], lengthCm: '60.0', widthCm: '40.0', heightCm: '35.0', weightKg: '14.90', weightVerified: true, state: 'WEIGHED' },
      { boxNumber: 9, packingGroupId: null, contents: [], lengthCm: null, widthCm: null, heightCm: null, weightKg: null, weightVerified: false, state: 'OPEN' },
    ]
    const view = await detail(plan(), fakeDb(packed))
    expect(view.boxes).toEqual([
      { boxNumber: 1, packingGroupId: 'pg1', contents: [{ productId: 'p-GRY', sku: 'GRY', msku: 'GRY', units: 24 }], units: 24, planKg: 14.8, weighedKg: 14.9, weightVerified: true, lengthCm: 60, widthCm: 40, heightCm: 35, state: 'WEIGHED' },
      { boxNumber: 2, packingGroupId: 'pg1', contents: [{ productId: 'p-GRY', sku: 'GRY', msku: 'GRY', units: 24 }], units: 24, planKg: 14.8, weighedKg: null, weightVerified: false, lengthCm: 60, widthCm: 40, heightCm: 35, state: null },
      { boxNumber: 3, packingGroupId: 'pg1', contents: [{ productId: 'p-VEST', sku: 'VEST', msku: 'VEST', units: 24 }], units: 24, planKg: 9.6, weighedKg: null, weightVerified: false, lengthCm: 50, widthCm: 40, heightCm: 30, state: null },
      { boxNumber: 9, packingGroupId: null, contents: [], units: 0, planKg: null, weighedKg: null, weightVerified: false, lengthCm: null, widthCm: null, heightCm: null, state: 'OPEN' },
    ])
  })

  it('no packing and no packed box: no rows', () => {
    expect(planBoxRows([], [], new Map())).toEqual([])
  })
})

describe('FB-17c plan window — costs and transport', () => {
  it('not booked: service costs unknown at placement, none booked; transport not booked, the quote void deadline only once picked', async () => {
    const view = await detail(plan())
    expect(view.serviceCosts).toEqual({ atPlacement: { prepCents: null, boxContentCents: null, itemLabelCents: null }, booked: null })
    expect(view.transport).toEqual({ booked: false, bookedAt: null, bookedBy: null, bookedByActor: null, voidableUntil: null, carrier: null, amountCents: null, currency: null })
  })

  it('booked by a person: bookedAt from the step log, voidableUntil from the stored quote, € in cents', async () => {
    const steps = [{ step: 'CONFIRM', call: 'confirmTransportationOptions', operationId: 'op1', shipmentId: null, startedAt: '2026-12-14T10:50:00Z', finishedAt: '2026-12-14T10:52:00Z', result: 'SUCCESS', problems: [], note: null }]
    const view = await detail(plan({ status: 'LABELS', choice, steps, confirmedAt: NOW, confirmedBy: 'anna@example.test' }))
    expect(view.transport).toEqual({
      booked: true, bookedAt: '2026-12-14T10:52:00Z', bookedBy: 'PERSON', bookedByActor: 'anna@example.test',
      voidableUntil: '2026-12-15T10:12:00Z', carrier: 'UPS', amountCents: 23140, currency: 'EUR',
    })
    expect(view.serviceCosts?.booked).toEqual({ prepCents: null, boxContentCents: null, itemLabelCents: null })
  })

  it('booked by Auto with no void deadline in the quote: voidableUntil null, never assumed', async () => {
    const steps = [{ step: 'CONFIRM', call: 'confirmTransportationOptions', operationId: 'op1', shipmentId: null, startedAt: '2026-12-14T10:50:00Z', finishedAt: '2026-12-14T10:52:00Z', result: 'SUCCESS', problems: [], note: null }]
    const view = await detail(plan({ status: 'LABELS', choice, steps, options: options(null), confirmedAt: NOW, confirmedBy: 'auto:d1' }))
    expect(view.transport).toMatchObject({ booked: true, bookedBy: 'AUTO', bookedByActor: 'auto:d1', voidableUntil: null, amountCents: 23140 })
  })
})

describe('FB-20 plan window — settled by Amazon', () => {
  const steps = [{ step: 'CONFIRM', call: 'confirmTransportationOptions', operationId: 'op1', shipmentId: null, startedAt: '2026-12-14T10:50:00Z', finishedAt: '2026-12-14T10:52:00Z', result: 'SUCCESS', problems: [], note: null }]
  const shipment = {
    id: 's-row-1', planRowId: 'plan-1', shipmentId: 'FBA15ABC', amazonShipmentId: 'sh1', destinationFc: 'MXP5', status: 'IN_TRANSIT', items: [],
    boxes: [], transport: null, tracking: null, shippedAt: null, shippedBy: null, createdAt: NOW,
    amazonStatus: null, amazonStatusAt: null, receivedSyncedAt: null, amazonShippedSeenAt: null,
  }
  const HEADER = ['settlement-id', 'currency', 'transaction-type', 'order-id', 'shipment-id', 'amount-type', 'amount-description', 'amount', 'posted-date'].join('\t')
  const settlement = (lines: string[][]) => ({
    reportId: 'R1', currencyCode: 'EUR', endDate: new Date('2026-12-21T00:00:00Z'), depositDate: new Date('2026-12-22T00:00:00Z'),
    rawBody: [HEADER, ['S1', 'EUR', '', '', '', '', '', '', ''].join('\t'), ...lines.map((l) => l.join('\t'))].join('\n'),
  })
  const booked = () => plan({ status: 'LABELS', choice, steps, confirmedAt: NOW, confirmedBy: 'anna@example.test', marketplaceId: 'APJ6JRA9NG5V4' })

  it('the ids a line may name: FBA15…, sh… and the plan id wf…', async () => {
    const [view] = await planViews(fakeDb([], [], { shipments: [shipment] }) as never, [booked()], NOW)
    expect([...settlementIdsOf(view)].sort()).toEqual(['FBA15ABC', 'sh1', 'wf1'])
  })

  it('carrier settled €235.50 vs booked €231.40: +€4.10 re-rated up; prep expected €0 (we prep), no line → null', async () => {
    const db = fakeDb([], [], {
      shipments: [shipment],
      settlements: [settlement([
        ['', '', 'other-transaction', '', 'FBA15ABC', 'other-transaction', 'Inbound Transportation Charge', '-235.50', '2026-12-20'],
        ['', '', 'Order', '402-1', 'DxYz', 'ItemPrice', 'Principal', '49.90', '2026-12-20'],
      ])],
    })
    const view = await detail(booked(), db)
    // read only, from the plan's market, since the plan was made
    expect(db.settlementReport.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { rawBody: { not: null }, endDate: { gte: NOW }, marketplaceId: 'APJ6JRA9NG5V4' },
    }))
    const by = Object.fromEntries(view.settled!.kinds.map((k) => [k.kind, k]))
    expect(by.transport).toEqual({
      kind: 'transport', settledCents: 23550, currency: 'EUR', settledAt: '2026-12-20T00:00:00.000Z', lines: 1,
      expectedCents: 23140, expectedBasis: 'BOOKED', diffCents: 410, reRatedUp: true,
    })
    expect(by.placement).toMatchObject({ settledCents: null, expectedCents: 0, expectedBasis: 'BOOKED', diffCents: null })
    expect(by.prep).toMatchObject({ settledCents: null, expectedCents: 0, expectedBasis: 'NO_AMAZON_SERVICE' })
    // HELMET has no label owner: labels expected not known
    expect(by.labels).toMatchObject({ expectedCents: null, expectedBasis: null })
    expect(view.settled).toMatchObject({ totalCents: 23550, currency: 'EUR', reportsRead: 1, reRatedUp: ['transport'], comingLater: [] })
  })

  it('no shipment at Amazon yet: no settlement read, null with words', async () => {
    const db = fakeDb()
    const view = await detail(plan({ planId: null }), db)
    expect(db.settlementReport.findMany).not.toHaveBeenCalled()
    expect(view.settled).toMatchObject({ totalCents: null, reportsRead: 0, reRatedUp: [] })
    expect(view.settled!.comingLater[0]).toMatchObject({ field: 'settled' })
  })
})
