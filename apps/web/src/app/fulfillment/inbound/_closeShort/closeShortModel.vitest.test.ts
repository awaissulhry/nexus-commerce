import { describe, expect, it } from 'vitest'
import {
  closeBody, closeButtonWords, closePlanOf, closeRefusalOf, closeSubtitle, closeTitle, closedWords, qcWaitWords, totalWords, whatHappens,
} from './closeShortModel'
import type { WindowLine, WindowShipment } from '../_window/windowModel'

const line = (id: string, sku: string, expected: number, received: number, extra: Record<string, unknown> = {}): WindowLine =>
  ({ id, sku, quantityExpected: expected, quantityReceived: received, unitCostCents: 4615, product: { title: 'GALE Touring Jacket', variant: `Black · ${sku.slice(-1)}`, thumbnailUrl: null }, ...extra }) as unknown as WindowLine

// PO-2026-0412 after Quality check decided: 56 of 60, L and XL 2 short each, XL already has its Short shipped problem.
const ship = (over: Record<string, unknown> = {}): WindowShipment => ({
  id: 'sh1', type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: null, expectedAt: null, updatedAt: '2026-12-14T10:41:00Z', version: 7,
  currencyCode: 'USD', exchangeRate: '0.921', purchaseOrder: { poNumber: 'PO-2026-0412' },
  items: [
    line('s', 'GALE-JKT-BLK-S', 8, 8), line('m', 'GALE-JKT-BLK-M', 12, 12), line('l', 'GALE-JKT-BLK-L', 12, 10),
    line('x', 'GALE-JKT-BLK-XL', 8, 6, { discrepancies: [{ reasonCode: 'SHORT_SHIP' }] }),
    line('g', 'XAVIA-GLV-RED-L', 10, 10), line('h', 'AIREON-HLM-WHT-58', 10, 10),
  ],
  ...over,
}) as unknown as WindowShipment

describe('Close short (I25) — before the tap', () => {
  it('says the short lines, units and € at stake (exact conversion), euro first', () => {
    const p = closePlanOf(ship())
    expect(p.refusal).toBeNull()
    expect(closeTitle(p)).toBe('Close PO-2026-0412 short?')
    expect(closeSubtitle(p)).toBe('56 of 60 units came in. 4 units on 2 lines will not come.')
    expect(p.lines.map((l) => [l.sku, l.received, l.expected, l.short, l.unit.main, l.unit.original, l.atStakeCents, l.hasProblem])).toEqual([
      ['GALE-JKT-BLK-L', 10, 12, 2, '€42.50', '($46.15)', 8501, false],
      ['GALE-JKT-BLK-XL', 8 - 2, 8, 2, '€42.50', '($46.15)', 8501, true],
    ])
    expect(totalWords(p)).toBe('€170.02')
    expect(closeButtonWords(p)).toBe('Close short · 4 units')
  })

  it('what happens: problems filed (one kept, not doubled), PO lines closed, the version check', () => {
    expect(whatHappens(closePlanOf(ship()))).toEqual([
      'One Short shipped problem per short line (1), with the money at stake, in Problems. The GALE-JKT-BLK-XL line already has one: it is kept, not doubled.',
      'The PO lines close the missing 4 units, so Replenishment stops waiting for them.',
      'The shipment closes. Checked against the version you see: if someone changed it meanwhile, nothing happens and you are told.',
    ])
  })

  it('all in: a plain close, nothing short', () => {
    const p = closePlanOf(ship({ status: 'RECEIVED', items: [line('s', 'A', 8, 8)] }))
    expect(closeTitle(p)).toBe('Close PO-2026-0412?')
    expect(closeSubtitle(p)).toBe('8 of 8 units came in. Nothing is short.')
    expect(closeButtonWords(p)).toBe('Close the shipment')
    expect(whatHappens(p)).toHaveLength(1)
  })

  it('a line without a cost is "not priced" and left out of the total', () => {
    const p = closePlanOf(ship({ currencyCode: 'EUR', exchangeRate: null, items: [line('l', 'L', 12, 10, { unitCostCents: null }), line('x', 'XL', 8, 6, { unitCostCents: 4250 })] }))
    expect(p.lines.map((l) => l.atStakeCents)).toEqual([null, 8500])
    expect(totalWords(p)).toBe('€85.00 + 1 line not priced')
  })

  it('refused before the tap, as the route would: units in Quality check, nothing received, finished', () => {
    const qc = closePlanOf(ship({ items: [line('m', 'GALE-JKT-BLK-M', 12, 12, { quantityHeld: 3 }), line('l', 'GALE-JKT-BLK-L', 12, 10, { quantityHeld: 2, quantityFailed: 1 })] }))
    expect(qc.refusal).toEqual({
      code: 'QC_OPEN', title: 'It cannot close yet',
      text: 'Decide the units in Quality check first: GALE-JKT-BLK-M (3 on hold), GALE-JKT-BLK-L (2 on hold, 1 failed).',
      more: 'The 6 units in Quality check (5 on hold, 1 failed) must be passed or scrapped first, then Close short works. Nothing was changed.',
      lines: [{ sku: 'GALE-JKT-BLK-M', held: 3, failed: 0 }, { sku: 'GALE-JKT-BLK-L', held: 2, failed: 1 }],
    })
    expect(closeSubtitle(qc)).toBe('Checked before anything moves.')
    expect(closePlanOf(ship({ status: 'ARRIVED', items: [line('a', 'A', 5, 0)] })).refusal?.code).toBe('NOTHING_RECEIVED')
    expect(closePlanOf(ship({ status: 'CLOSED' })).refusal?.text).toBe('It is closed already.')
    expect(closePlanOf(ship({ deletedAt: 'x' })).refusal?.text).toBe('In Trash. Restore it first.')
    expect(qcWaitWords([{ sku: 'A', held: 0, failed: 2 }])).toBe('A (2 failed)')
  })
})

describe('Close short — the tap and its answer', () => {
  it('sends the version this read showed and the reason with the note', () => {
    expect(closeBody(7, 'Supplier sent less', ' Rest back-ordered, no date ')).toEqual({ expectedVersion: 7, reason: 'Supplier sent less — Rest back-ordered, no date' })
    expect(closeBody(7, 'Other', '')).toEqual({ expectedVersion: 7, reason: 'Other' })
    expect(closeBody(1, 'x', 'y'.repeat(600)).reason).toHaveLength(500)
  })

  it('the route refusals in words (I25 refused)', () => {
    expect(closeRefusalOf({ code: 'QC_OPEN', error: 'Decide…', lines: [{ itemId: 'l', sku: 'L', held: 2, failed: 1 }] }, 409)).toMatchObject({ code: 'QC_OPEN', text: 'Decide the units in Quality check first: L (2 on hold, 1 failed).' })
    expect(closeRefusalOf({ code: 'NOTHING_RECEIVED', error: 'x' }, 409).text).toBe('Nothing was received on this shipment. Cancel it instead.')
    expect(closeRefusalOf({ code: 'VERSION_MOVED', error: 'x', version: 8 }, 409).text).toBe('The shipment changed since you opened it. Load the new numbers and look again; nothing was closed.')
    expect(closeRefusalOf({ error: 'Cannot transition inbound shipment from CLOSED to CLOSED' }, 409)).toMatchObject({ code: 'NOT_CLOSABLE', text: 'Cannot transition inbound shipment from CLOSED to CLOSED' })
    expect(closeRefusalOf(null, 403).text).toContain('"Manage inbound"')
    expect(closeRefusalOf(null, 500).text).toBe('Nexus answered 500. Nothing was closed.')
  })

  it('after the close: what was closed short', () => {
    expect(closedWords({ status: 'CLOSED', short: [{ sku: 'L', short: 2 }, { sku: 'XL', short: 2 }] })).toBe('Closed short: 4 units on 2 lines. Each short line has its Short shipped problem in Problems.')
    expect(closedWords({ status: 'CLOSED', short: [] })).toBe('Closed. Nothing was short.')
  })
})
