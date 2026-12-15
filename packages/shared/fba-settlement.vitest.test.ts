import { describe, expect, it } from 'vitest'
import { FBA_SETTLED_TOLERANCE_CENTS, fbaPlanSettled, fbaSettledKindOf, fbaSettlementLinesFor } from './fba-settlement.js'

const HEADER = ['settlement-id', 'settlement-start-date', 'settlement-end-date', 'deposit-date', 'total-amount', 'currency', 'transaction-type',
  'order-id', 'merchant-order-id', 'adjustment-id', 'shipment-id', 'marketplace-name', 'amount-type', 'amount-description', 'amount',
  'fulfillment-id', 'posted-date', 'posted-date-time', 'sku'].join('\t')
const row = (o: Partial<Record<string, string>>) => HEADER.split('\t').map((h) => o[h] ?? '').join('\t')
const body = (...rows: string[]) => [HEADER, row({ 'settlement-id': 'S1', 'total-amount': '1000.00', currency: 'EUR' }), ...rows].join('\n')
const REPORT = { reportId: 'R1', currency: 'EUR', postedAt: '2026-12-22T00:00:00.000Z' }
const IDS = new Set(['FBA15ABC', 'shXYZ', 'wf123'])

describe('FB-20 settlement lines', () => {
  it('kinds from the description', () => {
    expect(fbaSettledKindOf('FBA Inbound Placement Service Fee')).toBe('placement')
    expect(fbaSettledKindOf('Inbound Transportation Charge')).toBe('transport')
    expect(fbaSettledKindOf('FBA inbound pickup service')).toBe('transport')
    expect(fbaSettledKindOf('FBA Label Service Fee')).toBe('labels')
    expect(fbaSettledKindOf('FBA Prep Service Fee: Polybagging')).toBe('prep')
    expect(fbaSettledKindOf('Bubblewrap')).toBe('prep')
    expect(fbaSettledKindOf('FBA Manual Processing Fee')).toBe('other')
  })

  it('only lines an id column names exactly; charges positive; posted date of the line, else the report', () => {
    const lines = fbaSettlementLinesFor(body(
      row({ 'shipment-id': 'FBA15ABC', 'amount-description': 'Inbound Transportation Charge', amount: '-235.50', 'posted-date': '2026-12-20' }),
      row({ 'order-id': 'wf123', 'amount-description': 'FBA Inbound Placement Service Fee', amount: '-12.00' }),
      row({ 'shipment-id': 'FBA15ABCD', 'amount-description': 'Inbound Transportation Charge', amount: '-99.00' }),
      row({ 'order-id': '402-1-1', 'amount-description': 'Principal', amount: '49.90', sku: 'FBA15ABC' }),
      row({ 'adjustment-id': 'shXYZ', 'amount-description': 'Inbound Transportation Charge', amount: '4.10' }),
      row({ 'shipment-id': 'FBA15ABC', 'amount-description': 'Inbound Transportation Charge', amount: '' }),
    ), IDS, REPORT)
    expect(lines).toEqual([
      { kind: 'transport', description: 'Inbound Transportation Charge', cents: 23550, currency: 'EUR', postedAt: '2026-12-20T00:00:00.000Z', matchedId: 'FBA15ABC', reportId: 'R1' },
      { kind: 'placement', description: 'FBA Inbound Placement Service Fee', cents: 1200, currency: 'EUR', postedAt: REPORT.postedAt, matchedId: 'wf123', reportId: 'R1' },
      { kind: 'transport', description: 'Inbound Transportation Charge', cents: -410, currency: 'EUR', postedAt: REPORT.postedAt, matchedId: 'shXYZ', reportId: 'R1' },
    ])
  })

  it('no ids, no body or no amount column: nothing', () => {
    expect(fbaSettlementLinesFor(body(row({ 'shipment-id': 'FBA15ABC', amount: '-1' })), new Set(), REPORT)).toEqual([])
    expect(fbaSettlementLinesFor('', IDS, REPORT)).toEqual([])
    expect(fbaSettlementLinesFor('shipment-id\tx\nFBA15ABC\t1', IDS, REPORT)).toEqual([])
  })
})

describe('FB-20 settled block', () => {
  const line = (kind: 'transport' | 'placement' | 'prep', cents: number, currency = 'EUR', postedAt = '2026-12-22T00:00:00.000Z') =>
    ({ kind, description: kind, cents, currency, postedAt, matchedId: 'FBA15ABC', reportId: 'R1' })

  it('re-rated up: transport settled €235.50 vs booked €231.40 (+€4.10 > €1.00); placement as quoted', () => {
    const s = fbaPlanSettled({
      lines: [line('transport', 23550), line('placement', 0 + 1200, 'EUR', '2026-12-20T00:00:00.000Z')],
      expected: { transport: { cents: 23140, currency: 'EUR', basis: 'BOOKED' }, placement: { cents: 1200, currency: 'EUR', basis: 'BOOKED' }, prep: { cents: 0, currency: null, basis: 'NO_AMAZON_SERVICE' } },
      reportsRead: 1, idsKnown: true,
    })
    const by = Object.fromEntries(s.kinds.map((k) => [k.kind, k]))
    expect(by.transport).toMatchObject({ settledCents: 23550, expectedCents: 23140, diffCents: 410, reRatedUp: true, expectedBasis: 'BOOKED' })
    expect(by.placement).toMatchObject({ settledCents: 1200, diffCents: 0, reRatedUp: false })
    // no prep line: settled null, never €0 made up
    expect(by.prep).toMatchObject({ settledCents: null, expectedCents: 0, diffCents: null, reRatedUp: null })
    expect(by.other).toMatchObject({ settledCents: null, expectedCents: null, expectedBasis: null, diffCents: null })
    expect(s).toMatchObject({ totalCents: 24750, currency: 'EUR', settledAt: '2026-12-22T00:00:00.000Z', reRatedUp: ['transport'], toleranceCents: FBA_SETTLED_TOLERANCE_CENTS, comingLater: [] })
  })

  it('within the tolerance is not re-rated; a refund line nets off', () => {
    const s = fbaPlanSettled({ lines: [line('transport', 23550), line('transport', -410)], expected: { transport: { cents: 23100, currency: 'EUR', basis: 'BOOKED' } }, reportsRead: 1, idsKnown: true })
    expect(s.kinds[1]).toMatchObject({ kind: 'transport', settledCents: 23140, diffCents: 40, reRatedUp: false, lines: 2 })
    expect(s.reRatedUp).toEqual([])
  })

  it('unknown expected: diff null; nothing settled: null with the reason', () => {
    const none = fbaPlanSettled({ lines: [], expected: {}, reportsRead: 3, idsKnown: true })
    expect(none.totalCents).toBeNull()
    expect(none.comingLater[0].field).toBe('settled')
    expect(none.comingLater[0].words).toMatch(/names this plan's shipments yet/)
    expect(fbaPlanSettled({ lines: [], expected: {}, reportsRead: 0, idsKnown: true }).comingLater[0].words).toMatch(/No Amazon settlement report/)
    expect(fbaPlanSettled({ lines: [], expected: {}, reportsRead: 0, idsKnown: false }).comingLater[0].words).toMatch(/no Amazon id yet/)
    const s = fbaPlanSettled({ lines: [line('transport', 500)], expected: {}, reportsRead: 1, idsKnown: true })
    expect(s.kinds[1]).toMatchObject({ settledCents: 500, diffCents: null, reRatedUp: null })
  })

  it('mixed currencies are never added up nor compared', () => {
    const s = fbaPlanSettled({ lines: [line('transport', 500, 'EUR'), line('transport', 500, 'GBP')], expected: { transport: { cents: 100, currency: 'EUR', basis: 'BOOKED' } }, reportsRead: 1, idsKnown: true })
    expect(s.kinds[1]).toMatchObject({ settledCents: null, currency: null, diffCents: null, reRatedUp: null })
    expect(s.totalCents).toBeNull()
    const t = fbaPlanSettled({ lines: [line('transport', 500, 'GBP')], expected: { transport: { cents: 100, currency: 'EUR', basis: 'BOOKED' } }, reportsRead: 1, idsKnown: true })
    expect(t.kinds[1]).toMatchObject({ settledCents: 500, diffCents: null })
    expect(t.comingLater.map((c) => c.field)).toEqual(['settled.transport.diffCents'])
  })
})
