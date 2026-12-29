/**
 * ISR v2 IN-14 — the supplier report (I38) and scorecard (I49) words: one PDF per shipment, € first, nothing made up.
 */
import { describe, expect, it } from 'vitest'
import { arrivedProblems, emptyWords, parseProblemsParams, tabTotalOf } from './problemsModel'
import {
  MAIL_WITHOUT_PDF, NO_ORDER_TO_WRITE, ORDERS_CLOSED, pdfFailedWords, reportOf, reportPick, scorecardRow, scorecardSuppliers, scorecardsOf, scoreWindowOf, supplierMail,
  type ReportShipment,
} from './reportModel'
import { poHref } from '../../replenishment/_orders/ordersParams'

const NOW = Date.parse('2026-12-14T10:00:00Z')

const ship = (over: Partial<ReportShipment> = {}): ReportShipment => ({
  id: 'S1', reference: null, status: 'RECEIVING', type: 'SUPPLIER', version: 1, currencyCode: 'USD', exchangeRate: '0.92',
  arrivedAt: '2026-12-09T08:00:00Z', warehouse: { code: 'IT-MAIN', name: 'Main' },
  purchaseOrder: { poNumber: 'PO-2026-0412', supplier: { id: 'sup1', name: 'Dongguan Riders Gear Co.' } },
  items: [
    { id: 'L1', sku: 'GALE-JKT-BLK-L', quantityExpected: 30, quantityReceived: 28 },
    { id: 'L2', sku: 'GALE-JKT-BLK-XL', quantityExpected: 30, quantityReceived: 28 },
  ],
  discrepancies: [
    { id: 'p1', inboundShipmentItemId: 'L2', reasonCode: 'SHORT_SHIP', expectedValue: '8', actualValue: '6', quantityImpact: 2, costImpactCents: 10000, description: 'Packing list says 8, the carton had 6', status: 'ACKNOWLEDGED', reportedAt: '2026-12-09T10:40:00Z' },
    { id: 'p2', inboundShipmentItemId: 'L1', reasonCode: 'QUALITY_ISSUE', costImpactCents: 5000, description: 'Left sleeve seam open.', status: 'REPORTED', reportedAt: '2026-12-09T10:05:00Z' },
    { id: 'p3', inboundShipmentItemId: null, reasonCode: 'OTHER', costImpactCents: null, description: 'Packing list missing', status: 'RESOLVED', reportedAt: '2026-12-01T10:05:00Z' },
  ],
  ...over,
} as unknown as ReportShipment)

describe('the supplier report (I38)', () => {
  it('names the shipment, what arrived, every problem (open first) and € to claim over the open ones', () => {
    const r = reportOf(ship(), NOW)
    expect(r.name).toBe('Expected from PO-2026-0412')
    expect(r.poLine).toBe('PO-2026-0412 · Expected from PO-2026-0412')
    expect(r.arrived).toBe('Arrived 9 Dec at IT-MAIN: 56 of 60 units received. Problems found:')
    expect(r.rows.map((x) => [x.reason, x.sku, x.status.word])).toEqual([
      ['Quality issue', 'GALE-JKT-BLK-L', 'New'], ['Short', 'GALE-JKT-BLK-XL', 'Acknowledged'], ['Other', 'Whole shipment', 'Resolved'],
    ])
    expect(r.rows[1]).toMatchObject({ what: 'Packing list says 8, the carton had 6', change: 'Expected 8 → Received 6', amount: '€92.00', original: '($100.00)' })
    expect(r.claimCents).toBe(13800)
    expect(r.subtitle).toBe('Dongguan Riders Gear Co. · 2 open problems · €138.00 to claim')
    expect(reportOf(ship({ purchaseOrder: { poNumber: 'P' } } as never), NOW, 'From the list').supplier).toBe('From the list')
    expect(r.pdfPath).toBe('/api/fulfillment/inbound/S1/discrepancies/report.pdf')
  })

  it('no rate: the amount stays in its own currency and nothing is claimed in €', () => {
    const r = reportOf(ship({ exchangeRate: null }), NOW)
    expect(r.claimCents).toBeNull()
    expect(r.rows[0].original).toBe('(no rate to EUR)')
    expect(r.subtitle).toBe('Dongguan Riders Gear Co. · 2 open problems')
  })

  it('one PDF per shipment; a failed PDF says nothing was sent', () => {
    const row = (id: string) => ({ item: { shipment: { id }, supplier: { id: 's', name: 'Dongguan' } } }) as never
    expect(reportPick([row('S1'), row('S1')])).toEqual({ shipmentId: 'S1', supplier: 'Dongguan', held: null })
    expect(reportPick([row('S1'), row('S2')]).held).toMatch(/one PDF per shipment \(2 shipments ticked\)/)
    expect(reportPick([]).held).toMatch(/Tick/)
    expect(pdfFailedWords(500)).toBe('Nexus answered 500 while building the PDF. Nothing was sent. Try again.')
  })
})

describe('the supplier scorecard (I49)', () => {
  it('reads the server numbers as they are; missing ones are a dash', () => {
    const r = scorecardRow({
      supplierId: 'sup1', supplierName: 'Dongguan', windowDays: 90,
      leadTime: { stated: 21, observedAvgDays: 18.24 }, onTime: { arrivedCount: 14, percent: 71.4 }, defectRate: { percent: 2.94 },
      spend: { totalCents: 2418000, currencyCode: 'EUR' },
    }, 4)
    expect(r).toMatchObject({ shipments: '14', lead: '18.2 d', leadSub: 'stated 21 d', onTime: '71 %', defect: '2.9 %', spend: '€24,180.00', spendSub: null, open: 4 })
    const usd = scorecardRow({ supplierId: 'x', supplierName: 'X', windowDays: 90, spend: { totalCents: 100, currencyCode: 'USD' } }, 0)
    expect(usd).toMatchObject({ lead: '—', onTime: '—', defect: '—', spend: '$1.00', spendSub: '(no rate to EUR)' })
    expect(r.fill).toBe('—')
    // IB-7: the server's fill rate and € spend, when it sends them.
    const ib7 = scorecardRow({
      supplierId: 's', supplierName: 'S', windowDays: 90, fillRate: { percent: (28 / 30) * 100, unitsExpected: 30, unitsReceived: 28 },
      spend: { totalCents: 15000, currencyCode: 'USD', eurCents: 9000, unconverted: [{ currencyCode: 'USD', cents: 5000 }] },
    }, 0)
    expect(ib7).toMatchObject({ fill: '93 %', fillSub: '28 of 30 units', spend: '€90.00', spendSub: '(+ $50.00 with no rate to EUR)' })
    expect(scorecardRow({ supplierId: 's', supplierName: 'S', windowDays: 90, fillRate: { percent: null }, spend: { eurCents: 0, unconverted: [{ currencyCode: 'USD', cents: 5000 }] } }, 0))
      .toMatchObject({ fill: '—', spend: '$50.00', spendSub: '(no rate to EUR)' })
    expect(scoreWindowOf('365')).toBe('365')
    expect(scoreWindowOf('7')).toBe('90')
  })

  it('suppliers named by the problems, most open first', () => {
    const r = (id: string, sup: string | null, status = 'REPORTED') => ({ id, status, item: { supplier: sup ? { id: sup, name: sup.toUpperCase() } : null } }) as never
    expect(scorecardSuppliers([r('1', 'b'), r('2', 'b'), r('3', 'a')], [r('4', 'c', 'RESOLVED'), r('5', null)])).toEqual([
      { id: 'b', name: 'B', open: 2 }, { id: 'a', name: 'A', open: 1 }, { id: 'c', name: 'C', open: 0 },
    ])
  })
})

describe('the states (I39)', () => {
  it('filtered-empty names the tab total; a live re-read names the new problems', () => {
    const counts = { open: 4, ack: 2, disputed: 1, closed: 5, all: 12 }
    const open = parseProblemsParams('reason=OVER_SHIP')
    expect(tabTotalOf(open, counts)).toBe(6)
    expect(emptyWords(open, true, 6)).toEqual({ title: 'No problem matches these filters', hint: 'Clear them to see all 6 open problems.' })
    const rows = [{ id: 'a', status: 'REPORTED' }, { id: 'b', status: 'REPORTED' }] as never[]
    expect(arrivedProblems(null, rows)).toEqual([])
    expect(arrivedProblems(new Set(['a']), rows)).toEqual([rows[1]])
  })
})

describe('IB-8 the scorecard list read', () => {
  it('one read gives every supplier\'s answer; a broken body gives none', () => {
    const a = { supplierId: 's1', supplierName: 'Test Alpha', windowDays: 90 }
    expect(scorecardsOf({ windowDays: 90, items: [a, { supplierName: 'no id' }, null] })).toEqual([a])
    expect(scorecardsOf({ items: 'x' })).toEqual([])
    expect(scorecardsOf(null)).toEqual([])
  })
})

describe('Write to the supplier', () => {
  const all = () => true
  it('goes to the messages of the order: Nexus mails a supplier from there', () => {
    expect(supplierMail({ purchaseOrderId: 'po1' }, all)).toEqual({ href: poHref('po1', 'messages'), held: null })
    expect(MAIL_WITHOUT_PDF).toContain('cannot carry the PDF')
  })
  it('🔴 no link to a door that is closed: without an order, or for a person who may not open orders, it says what to do', () => {
    expect(supplierMail({ purchaseOrderId: null }, all)).toEqual({ href: null, held: NO_ORDER_TO_WRITE })
    const asked: string[] = []
    expect(supplierMail({ purchaseOrderId: 'po1' }, (href) => { asked.push(href); return false })).toEqual({ href: null, held: ORDERS_CLOSED })
    expect(asked).toEqual([poHref('po1', 'messages')])
  })
})
