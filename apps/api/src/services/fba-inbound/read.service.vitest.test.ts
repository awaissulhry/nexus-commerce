/**
 * The plan views' weight and cost (FbaPlanView.totalWeightKg / weightMissingLines / totalCostPrice / costMissingLines),
 * on a fake client: `planViews` takes the client and the plan rows, so no database is needed. What this proves: the
 * line quantity × the product's weight in kg (g and lb converted), quantity × costPrice, the lines without one are
 * counted and left out, and a plan whose lines all lack a weight or a cost answers null, not 0.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

import { PLAN_VIEW_SELECT, planViews, shipmentReceivingFields, type PlanViewRow } from './read.service.js'

const NOW = new Date('2026-12-10T10:00:00Z')

type Product = { sku: string; fnsku?: string | null; weightValue: unknown; weightUnit: string | null; costPrice: unknown }
const line = (quantity: number, product: Product) => ({
  productId: `p-${product.sku}`, msku: product.sku, quantity, caseCounts: [], looseUnits: quantity, prepOwner: null, labelOwner: null,
  shippedQuantity: 0, reservationId: null, createdAt: NOW, product,
})
const plan = (id: string, lines: ReturnType<typeof line>[]) => ({
  id, name: id, status: 'DRAFT', currentStep: null, source: 'matrix', planId: null, marketplaceId: null, sourceLocationId: null,
  readyToShipOn: null, mixedBox: null, packing: null, options: null, choice: null, steps: [], lastError: null, nextCheckAt: null,
  createdAt: NOW, createdBy: null, confirmedAt: null, confirmedBy: null, cancelledAt: null, updatedAt: NOW, lines,
}) as unknown as PlanViewRow

const fakeDb = () => ({
  stockLocation: { findMany: vi.fn(async () => []) },
  marketplace: { findMany: vi.fn(async () => []) },
  fBAShipment: { findMany: vi.fn(async () => []) },
  stockReservation: { findMany: vi.fn(async () => []) },
  product: { findMany: vi.fn(async () => []) },
  productImage: { findMany: vi.fn(async () => []) },
})
// A Prisma Decimal stands in as an object whose String() is the number.
const decimal = (value: string) => ({ toString: () => value })

describe('planViews — weight and cost of a plan', () => {
  it('the line select reads the product weight, unit and costPrice', () => {
    expect(PLAN_VIEW_SELECT.lines.select.product).toEqual({ select: { sku: true, fnsku: true, weightValue: true, weightUnit: true, costPrice: true } })
  })

  it('mixed units (kg, g, lb): Σ quantity × kg to 3 decimals; Σ quantity × costPrice to 2; a line without either is counted', async () => {
    const [view] = await planViews(fakeDb() as never, [plan('mixed', [
      line(3, { sku: 'VEST', weightValue: decimal('450'), weightUnit: 'g', costPrice: decimal('12.35') }),
      line(2, { sku: 'HELMET', weightValue: decimal('3.1'), weightUnit: 'lb', costPrice: decimal('80.10') }),
      line(4, { sku: 'GLOVES', weightValue: decimal('0.25'), weightUnit: 'kg', costPrice: null }),
      line(5, { sku: 'NOWEIGHT', weightValue: null, weightUnit: null, costPrice: decimal('1.1111') }),
    ])], NOW)
    // 3 × 0.45 + 2 × 3.1 × 0.45359237 + 4 × 0.25 = 1.35 + 2.812272694 + 1 = 5.162272694 → 5.162
    expect(view.totalWeightKg).toBe(5.162)
    expect(view.weightMissingLines).toBe(1)
    // 3 × 12.35 + 2 × 80.10 + 5 × 1.1111 = 37.05 + 160.2 + 5.5555 = 202.8055 → 202.81 (2 decimals)
    expect(view.totalCostPrice).toBe(202.81)
    expect(view.costMissingLines).toBe(1)
    expect(view.units).toBe(14)
  })

  it('every line without a weight or a cost (or with an unknown unit): null, not 0, and every line counted', async () => {
    const [view] = await planViews(fakeDb() as never, [plan('none', [
      line(2, { sku: 'A', weightValue: null, weightUnit: 'kg', costPrice: null }),
      line(1, { sku: 'B', weightValue: decimal('2'), weightUnit: 'stone', costPrice: null }),
    ])], NOW)
    expect(view.totalWeightKg).toBeNull()
    expect(view.weightMissingLines).toBe(2)
    expect(view.totalCostPrice).toBeNull()
    expect(view.costMissingLines).toBe(2)
  })

  it('a plan with no lines: nulls and zero missing', async () => {
    const [view] = await planViews(fakeDb() as never, [plan('empty', [])], NOW)
    expect(view).toMatchObject({ totalWeightKg: null, weightMissingLines: 0, totalCostPrice: null, costMissingLines: 0 })
  })
})

describe('readPlanList — Outbound v2 visual pass (B2): raw status counts and needsYou', () => {
  it('all 18 statuses (0 when none), Σ person statuses = needsYou; the view counts unchanged; an old wizard word is left out', async () => {
    const { default: prisma } = await import('../../db.js')
    const groups = [
      { status: 'DRAFT', _count: { _all: 2 } }, { status: 'WAITING_FOR_CHOICE', _count: { _all: 1 } }, { status: 'FAILED', _count: { _all: 1 } },
      { status: 'PLACING', _count: { _all: 3 } }, { status: 'CLOSED', _count: { _all: 5 } }, { status: 'working', _count: { _all: 9 } },
    ]
    Object.assign(prisma as object, {
      ...fakeDb(),
      fbaInboundPlanV2: { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => groups) },
    })
    const { readPlanList } = await import('./read.service.js')
    const { FBA_PLAN_STATUSES } = await import('@nexus/shared/fba-send')
    const answer = await readPlanList({} as never)
    expect(Object.keys(answer.statusCounts!)).toEqual([...FBA_PLAN_STATUSES])
    expect(answer.statusCounts).toMatchObject({ DRAFT: 2, WAITING_FOR_CHOICE: 1, FAILED: 1, PLACING: 3, CLOSED: 5, READY_TO_SHIP: 0, CANCELLED: 0 })
    expect(Object.values(answer.statusCounts!).reduce((a, b) => a + b, 0)).toBe(12)
    expect(answer.needsYou).toBe(4)
    expect(Object.values(answer.counts).reduce((a, b) => a + b, 0)).toBe(12)
  })
})

describe('planViews — ov2 B4: costs, hold end, FNSKU and photo', () => {
  const eur = (amount: number) => ({ amount, currency: 'EUR' })
  const placement = {
    placementOptionId: 'PO1', status: 'OFFERED', expiresAt: '2026-12-11T10:00:00.000Z',
    fees: [{ type: 'FEE', target: null, description: null, value: eur(12) }], discounts: [],
    shipments: [{ shipmentId: 'sh1', destinationFc: 'MXP5', destinationTown: null, deliveryWindows: [], transport: [
      { transportationOptionId: 't1', shipmentId: 'sh1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: eur(18), expiresAt: null, voidableUntil: null }, preconditions: [] },
    ] }],
  }

  it('costs from packing + options + the confirmed shipment; holdEndsAt = the earliest standing hold; fnsku + image per line', async () => {
    const db = fakeDb()
    db.fBAShipment.findMany.mockResolvedValue([{
      id: 'S1', planRowId: 'P', amazonShipmentId: 'sh1', shipmentId: 'FBA15X', destinationFC: 'MXP5', status: 'WORKING', boxes: [],
      transport: { transportationOptionId: 't1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: eur(17.5) },
      tracking: null, shippedAt: null, shippedBy: null, createdAt: NOW, items: [],
      amazonStatus: null, amazonStatusAt: null, receivedSyncedAt: null, amazonShippedSeenAt: null,
    }] as never)
    db.stockReservation.findMany.mockResolvedValue([
      { id: 'r1', expiresAt: new Date('2027-01-20T10:00:00Z') }, { id: 'r2', expiresAt: new Date('2027-01-10T10:00:00Z') },
    ] as never)
    db.product.findMany.mockResolvedValue([{ id: 'p-VEST', name: 'Vest', parentId: 'parent', variantAttributes: null }, { id: 'p-HELMET', name: 'Helmet', parentId: null, variantAttributes: null }] as never)
    db.productImage.findMany.mockResolvedValue([{ productId: 'parent', url: 'https://img/parent.jpg' }] as never)
    const row = {
      ...plan('P', [
        { ...line(60, { sku: 'VEST', fnsku: 'X00VEST', weightValue: null, weightUnit: null, costPrice: null }), reservationId: 'r1' },
        { ...line(40, { sku: 'HELMET', fnsku: null, weightValue: null, weightUnit: null, costPrice: null }), reservationId: 'r2' },
        { ...line(0, { sku: 'GONE', weightValue: null, weightUnit: null, costPrice: null }), reservationId: 'r-released' },
      ]),
      status: 'READY_TO_SHIP', confirmedAt: NOW,
      packing: { packingOptionId: 'pk', fees: [{ type: 'FEE', target: null, description: null, value: eur(5) }], groups: [], sentAt: null },
      options: { readAt: NOW.toISOString(), expiresAt: null, placements: [placement] },
      choice: { placementOptionId: 'PO1', shipments: [{ shipmentId: 'sh1', transportationOptionId: 't1', deliveryWindowOptionId: null }] },
    } as unknown as PlanViewRow
    const [view] = await planViews(db as never, [row], NOW)

    expect(db.stockReservation.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2', 'r-released'] }, releasedAt: null, consumedAt: null }, select: { id: true, expiresAt: true },
    })
    // 5 packing + 12 placement + 17.50 confirmed carrier = 34.50 over 100 units
    expect(view.costs).toMatchObject({ basis: 'CONFIRMED', currency: 'EUR', packing: 5, placementFees: 12, carrier: 17.5, total: 34.5, perUnit: 0.35 })
    expect(view.costs?.options[0]).toMatchObject({ placementOptionId: 'PO1', carrierCheapest: 18, total: 35, perUnit: 0.35 })
    expect(view.holdEndsAt).toBe('2027-01-10T10:00:00.000Z')
    expect(view.lines.map((l) => [l.sku, l.fnsku, l.imageUrl])).toEqual([
      ['VEST', 'X00VEST', 'https://img/parent.jpg'], ['HELMET', null, null], ['GONE', null, null],
    ])
  })

  it('a draft: no holds read, holdEndsAt null, costs NONE with nulls', async () => {
    const db = fakeDb()
    const [view] = await planViews(db as never, [plan('D', [line(3, { sku: 'A', weightValue: null, weightUnit: null, costPrice: null })])], NOW)
    expect(db.stockReservation.findMany).not.toHaveBeenCalled()
    expect(view.holdEndsAt).toBeNull()
    expect(view.costs).toMatchObject({ basis: 'NONE', total: null, packing: null, options: [] })
  })
})

describe('planViews — ov2v board card: every card fact from one batched read', () => {
  const eur = (amount: number) => ({ amount, currency: 'EUR' })
  const shipment = (id: string, planRowId: string, over: Record<string, unknown> = {}) => ({
    id, planRowId, amazonShipmentId: `sh-${id}`, shipmentId: `FBA15${id}`, destinationFC: 'MXP5', status: 'WORKING',
    boxes: [{ boxId: `${id}-1` }, { boxId: `${id}-2` }], transport: null, tracking: null, shippedAt: null, shippedBy: null, createdAt: NOW,
    items: [{ productId: 'p-A', msku: 'A', fnsku: null, quantitySent: 10, quantityReceived: 0, quantityShippedAmazon: null, product: { sku: 'A' } }],
    amazonStatus: null, amazonStatusAt: null, receivedSyncedAt: null, amazonShippedSeenAt: null, ...over,
  })

  it('60 plans in every lane: the same 4 queries (+ photos) as one plan, no read per plan; each view carries its card', async () => {
    const db = fakeDb()
    const statuses = ['DRAFT', 'WAITING_FOR_CHOICE', 'READY_TO_SHIP', 'SHIPPED', 'AT_AMAZON', 'CLOSED']
    const rows = Array.from({ length: 60 }, (_, i) => ({
      ...plan(`P${i}`, [{ ...line(10, { sku: 'A', weightValue: null, weightUnit: null, costPrice: null }), reservationId: `r${i}` }]),
      status: statuses[i % statuses.length], marketplaceId: 'APJ6JRA9NG5V4', sourceLocationId: 'L1',
    })) as unknown as PlanViewRow[]
    db.stockLocation.findMany.mockResolvedValue([{ id: 'L1', code: 'IT-MAIN', name: 'Main' }] as never)
    db.marketplace.findMany.mockResolvedValue([{ code: 'IT', marketplaceId: 'APJ6JRA9NG5V4' }] as never)
    db.fBAShipment.findMany.mockResolvedValue(rows.map((row) => shipment(`S-${row.id}`, row.id)) as never)
    const views = await planViews(db as never, rows, NOW)

    expect(views).toHaveLength(60)
    for (const fn of [db.stockLocation.findMany, db.marketplace.findMany, db.fBAShipment.findMany, db.stockReservation.findMany]) expect(fn).toHaveBeenCalledTimes(1)
    expect(db.product.findMany.mock.calls.length).toBeLessThanOrEqual(1)
    expect(db.productImage.findMany.mock.calls.length).toBeLessThanOrEqual(1)
    expect(views.every((view) => view.card && view.card.from === 'IT-MAIN' && view.card.to === 'IT' && view.card.units === 10 && view.card.skus === 1)).toBe(true)
    // Each plan got its own shipment, not its neighbours'.
    expect(views.every((view) => view.shipments.length === 1 && view.shipments[0].id === `S-${view.id}` && view.card!.boxes === 2)).toBe(true)
    expect(views.slice(0, 6).map((view) => view.card!.lane)).toEqual(['needs', 'needs', 'needs', 'way', 'receiving', 'done'])
  })

  it('WAITING_FOR_CHOICE: cheapest total, € a unit, options and expiry; READY_TO_SHIP: hold end, tracked boxes, Amazon ahead', async () => {
    const db = fakeDb()
    const option = (id: string, fee: number) => ({
      placementOptionId: id, status: 'OFFERED', expiresAt: '2026-12-11T08:00:00.000Z', fees: [{ type: 'FEE', target: null, description: null, value: eur(fee) }], discounts: [],
      shipments: [{ shipmentId: 'sh1', destinationFc: 'MXP5', destinationTown: null, deliveryWindows: [], transport: [] }],
    })
    db.fBAShipment.findMany.mockResolvedValue([
      shipment('S2', 'SHIP', { tracking: { boxes: [{ boxId: 'S2-1', trackingId: '1Z' }], sentAt: null }, amazonStatus: 'IN_TRANSIT', amazonShippedSeenAt: new Date('2026-12-09T07:00:00Z') }),
    ] as never)
    db.stockReservation.findMany.mockResolvedValue([{ id: 'r9', expiresAt: new Date('2026-12-14T10:00:00Z') }] as never)
    const pick = {
      ...plan('PICK', [line(100, { sku: 'A', weightValue: null, weightUnit: null, costPrice: null })]), status: 'WAITING_FOR_CHOICE',
      steps: [{ step: 'QUOTE', call: null, operationId: null, shipmentId: null, startedAt: '2026-12-10T05:00:00.000Z', finishedAt: '2026-12-10T06:00:00.000Z', result: 'SUCCESS', problems: [], note: null }],
      options: { readAt: NOW.toISOString(), expiresAt: '2026-12-11T08:00:00.000Z', placements: [option('A', 30), option('B', 20)] },
    } as unknown as PlanViewRow
    const ship = { ...plan('SHIP', [{ ...line(20, { sku: 'A', weightValue: null, weightUnit: null, costPrice: null }), reservationId: 'r9' }]), status: 'READY_TO_SHIP', confirmedAt: NOW } as unknown as PlanViewRow
    const [p, s] = await planViews(db as never, [pick, ship], NOW)

    expect(p.card).toMatchObject({
      lane: 'needs', phase: 2, stepSince: '2026-12-10T06:00:00.000Z', stepAgeMs: 4 * 3_600_000, flags: { optionsEnding: true },
      cheapest: { total: 20, perUnit: 0.2, currency: 'EUR', options: 2, expiresAt: '2026-12-11T08:00:00.000Z' },
    })
    expect(s.card).toMatchObject({
      lane: 'needs', homeLane: 'needs', phase: 3, holdEndsAt: '2026-12-14T10:00:00.000Z', fcs: ['MXP5'],
      trackedBoxes: { tracked: 1, total: 2 }, amazonShippedSeenAt: '2026-12-09T07:00:00.000Z',
      flags: { amazonAhead: true, holdEnding: true, holdEnded: false }, cheapest: null,
    })
    expect(s.card!.amazonAhead).toMatchObject({ shipmentId: 'S2', amazonStatus: 'IN_TRANSIT' })
  })
})

describe('shipmentReceivingFields — receivingSince is the first receipt, not the poll time', () => {
  const item = (quantityReceived: number, receivedAt: Date | null) => ({
    productId: 'p', msku: 'M', fnsku: null, quantitySent: 10, quantityReceived, quantityShippedAmazon: null, receivedAt, product: { sku: 'M' },
  })
  const shipment = (items: ReturnType<typeof item>[]) => ({
    id: 's', shipmentId: 'FBA1', destinationFC: 'MXP5', status: 'RECEIVING', shippedAt: null,
    amazonStatus: 'RECEIVING', amazonStatusAt: NOW, receivedSyncedAt: NOW, amazonShippedSeenAt: null, items,
  }) as unknown as Parameters<typeof shipmentReceivingFields>[0]

  it('the earliest receivedAt of the items with a received quantity; amazonStatusAt is not used', () => {
    const f = shipmentReceivingFields(shipment([
      item(5, new Date('2026-12-05T08:00:00Z')),
      item(3, new Date('2026-12-03T08:00:00Z')),
      item(0, new Date('2026-12-01T08:00:00Z')), // nothing received on this line: its time does not count
    ]))
    expect(f.receivingSince).toBe('2026-12-03T08:00:00.000Z')
    expect(f.amazonStatusAt).toBe(NOW.toISOString())
  })

  it('nothing received yet: null', () => {
    expect(shipmentReceivingFields(shipment([item(0, null), item(0, NOW)])).receivingSince).toBeNull()
  })
})
