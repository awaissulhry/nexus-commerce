/**
 * Cash flow counts what is still to pay on open POs (Replenishment, 2026-12-10).
 * Pure functions plus the loader with a mocked client — no database.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  CASH_FLOW_PO_STATUSES,
  loadOpenPosForCashFlow,
  openPoValueCents,
  payableAnchor,
  projectWeeklyCashFlow,
  toOpenPos,
  type CashFlowPoRow,
  type OpenPo,
} from './cash-flow.service.js'

const TODAY = new Date('2026-05-06T00:00:00Z') // Wednesday; week 0 starts Mon 2026-05-04

function row(over: Partial<CashFlowPoRow> = {}): CashFlowPoRow {
  return {
    id: 'po1',
    poNumber: 'PO-001',
    supplierId: 's1',
    currencyCode: 'EUR',
    expectedDeliveryDate: new Date('2026-05-15T00:00:00Z'),
    supplierConfirmedDeliveryDate: null,
    createdAt: new Date('2026-05-01T00:00:00Z'),
    supplier: { name: 'ACME', paymentTerms: 'Net 30' },
    items: [
      { quantityOrdered: 100, quantityReceived: 0, quantityCancelled: 0, unitCostCents: 1000, inboundShipmentItems: [] },
    ],
    ...over,
  }
}

const eurAsIs = async (_ccy: string, cents: number) => cents

function project(openPos: OpenPo[]) {
  return projectWeeklyCashFlow({
    today: TODAY,
    horizonWeeks: 13,
    cashOnHandCents: null,
    dailyRevenueCents: 0,
    openPos,
    speculativeRecs: [],
  })
}

describe('open value of a PO', () => {
  it('a part-received PO counts only its open units', () => {
    expect(
      openPoValueCents([
        { quantityOrdered: 100, quantityReceived: 60, quantityCancelled: 0, unitCostCents: 1000 },
        { quantityOrdered: 10, quantityReceived: 0, quantityCancelled: 0, unitCostCents: 500 },
      ]),
    ).toBe(40 * 1000 + 10 * 500)
  })

  it('cancelled units are not owed, and over-received lines never go negative', () => {
    expect(
      openPoValueCents([
        { quantityOrdered: 100, quantityReceived: 50, quantityCancelled: 30, unitCostCents: 1000 },
        { quantityOrdered: 10, quantityReceived: 12, quantityCancelled: 0, unitCostCents: 999 },
        { quantityOrdered: 5, quantityReceived: 0, quantityCancelled: null, unitCostCents: 100 },
      ]),
    ).toBe(20 * 1000 + 0 + 5 * 100)
  })

  it('a PO with nothing left to pay is left out', async () => {
    const pos = await toOpenPos(
      [
        row({
          items: [
            { quantityOrdered: 10, quantityReceived: 8, quantityCancelled: 2, unitCostCents: 1000, inboundShipmentItems: [] },
          ],
        }),
      ],
      eurAsIs,
    )
    expect(pos).toEqual([])
  })
})

describe('FX', () => {
  it('converts the open value (not the PO total) with the converter, per PO currency', async () => {
    const toEur = vi.fn(async (ccy: string, cents: number) => (ccy === 'USD' ? Math.round(cents / 1.25) : cents))
    const [usd, eur] = await toOpenPos(
      [
        row({
          id: 'usd',
          currencyCode: 'USD',
          items: [
            { quantityOrdered: 100, quantityReceived: 50, quantityCancelled: 0, unitCostCents: 1000, inboundShipmentItems: [] },
          ],
        }),
        row({ id: 'eur' }),
      ],
      toEur,
    )
    expect(toEur).toHaveBeenCalledWith('USD', 50_000)
    expect(usd.totalCentsEur).toBe(40_000)
    expect(eur.totalCentsEur).toBe(100_000)
  })
})

describe('due date', () => {
  const base = { expectedDeliveryDate: new Date('2026-06-01T00:00:00Z'), createdAt: new Date('2026-05-01T00:00:00Z') }

  it('open receipt ETA beats every PO date', () => {
    expect(
      payableAnchor({
        ...base,
        supplierConfirmedDeliveryDate: new Date('2026-06-10T00:00:00Z'),
        openReceiptEta: new Date('2026-06-20T00:00:00Z'),
      }).toISOString(),
    ).toBe('2026-06-20T00:00:00.000Z')
  })

  it('supplier-confirmed date beats the expected date', () => {
    expect(
      payableAnchor({ ...base, supplierConfirmedDeliveryDate: new Date('2026-06-10T00:00:00Z') }).toISOString(),
    ).toBe('2026-06-10T00:00:00.000Z')
  })

  it('expected date, then created date', () => {
    expect(payableAnchor(base).toISOString()).toBe('2026-06-01T00:00:00.000Z')
    expect(payableAnchor({ ...base, expectedDeliveryDate: null }).toISOString()).toBe('2026-05-01T00:00:00.000Z')
  })

  it('the earliest open receipt with units still to come gives the ETA', async () => {
    const [po] = await toOpenPos(
      [
        row({
          items: [
            {
              quantityOrdered: 100,
              quantityReceived: 20,
              quantityCancelled: 0,
              unitCostCents: 1000,
              inboundShipmentItems: [
                // fully received line on an open receipt: no units to come, ignored
                { quantityExpected: 20, quantityReceived: 20, inboundShipment: { expectedAt: new Date('2026-05-10T00:00:00Z') } },
                { quantityExpected: 50, quantityReceived: 0, inboundShipment: { expectedAt: new Date('2026-06-15T00:00:00Z') } },
                { quantityExpected: 30, quantityReceived: 0, inboundShipment: { expectedAt: new Date('2026-06-05T00:00:00Z') } },
              ],
            },
          ],
        }),
      ],
      eurAsIs,
    )
    expect(po.openReceiptEta?.toISOString()).toBe('2026-06-05T00:00:00.000Z')
  })

  it('the projection uses receipt ETA + terms', () => {
    // ETA 2026-06-05 + Net 30 → 2026-07-05 (Sunday) → week of 2026-06-29
    const r = project([
      {
        id: 'po1', poNumber: 'PO-001', supplierId: 's1', supplierName: 'ACME', totalCentsEur: 40_000,
        expectedDeliveryDate: new Date('2026-05-15T00:00:00Z'), createdAt: new Date('2026-05-01T00:00:00Z'),
        paymentTerms: 'Net 30', openReceiptEta: new Date('2026-06-05T00:00:00Z'),
      },
    ])
    const due = r.find((b) => b.weekStart === '2026-06-29')
    expect(due?.outflowCents).toBe(40_000)
    expect(due?.items[0].payableDate).toBe('2026-07-05')
  })

  it('the projection uses the supplier-confirmed date when no receipt is open', () => {
    // confirmed 2026-05-20 + Net 30 → 2026-06-19 (Friday) → week of 2026-06-15
    const r = project([
      {
        id: 'po1', poNumber: 'PO-001', supplierId: 's1', supplierName: 'ACME', totalCentsEur: 1_000,
        expectedDeliveryDate: new Date('2026-05-15T00:00:00Z'), createdAt: new Date('2026-05-01T00:00:00Z'),
        paymentTerms: 'Net 30', supplierConfirmedDeliveryDate: new Date('2026-05-20T00:00:00Z'),
      },
    ])
    expect(r.find((b) => b.weekStart === '2026-06-15')?.outflowCents).toBe(1_000)
  })
})

describe('overdue', () => {
  it('a due date before this week shows in week 0, marked overdue, never dropped', () => {
    // expected 2026-03-01 + Net 30 → 2026-03-31, before week 0 (2026-05-04)
    const r = project([
      {
        id: 'late', poNumber: 'PO-LATE', supplierId: 's1', supplierName: 'ACME', totalCentsEur: 25_000,
        expectedDeliveryDate: new Date('2026-03-01T00:00:00Z'), createdAt: new Date('2026-02-01T00:00:00Z'),
        paymentTerms: 'Net 30',
      },
      {
        id: 'ontime', poNumber: 'PO-OK', supplierId: 's1', supplierName: 'ACME', totalCentsEur: 5_000,
        expectedDeliveryDate: new Date('2026-04-10T00:00:00Z'), createdAt: new Date('2026-04-01T00:00:00Z'),
        paymentTerms: 'Net 30', // → 2026-05-10, a Sunday in week 0, not overdue
      },
    ])
    expect(r[0].weekStart).toBe('2026-05-04')
    expect(r[0].outflowCents).toBe(30_000)
    expect(r[0].overdueCents).toBe(25_000)
    const late = r[0].items.find((i) => i.refId === 'late')!
    expect(late.overdue).toBe(true)
    expect(late.label.startsWith('Overdue · PO-LATE')).toBe(true)
    expect(late.payableDate).toBe('2026-03-31')
    const ok = r[0].items.find((i) => i.refId === 'ontime')!
    expect(ok.overdue).toBeUndefined()
    expect(r.slice(1).every((b) => b.overdueCents === 0)).toBe(true)
  })
})

describe('loadOpenPosForCashFlow', () => {
  it('reads CONFIRMED and PARTIAL, leaves out deleted POs, and returns open value in EUR', async () => {
    const findMany = vi.fn(async () => [
      row({
        id: 'partial',
        items: [
          { quantityOrdered: 100, quantityReceived: 60, quantityCancelled: 0, unitCostCents: 1000, inboundShipmentItems: [] },
        ],
      }),
    ])
    const fxFindFirst = vi.fn()
    const db = { purchaseOrder: { findMany }, fxRate: { findFirst: fxFindFirst } } as any

    const pos = await loadOpenPosForCashFlow(db)

    const where = (findMany.mock.calls[0] as any)[0].where
    expect(where.deletedAt).toBeNull()
    expect(where.status.in).toEqual([...CASH_FLOW_PO_STATUSES])
    expect(where.status.in).toEqual(
      expect.arrayContaining(['DRAFT', 'REVIEW', 'APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL']),
    )
    expect(where.status.in).not.toContain('RECEIVED')
    expect(where.status.in).not.toContain('CANCELLED')
    expect(pos).toHaveLength(1)
    expect(pos[0].id).toBe('partial')
    expect(pos[0].totalCentsEur).toBe(40_000)
    expect(fxFindFirst).not.toHaveBeenCalled() // EUR needs no rate
  })
})
