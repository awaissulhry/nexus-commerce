import { describe, expect, it } from 'vitest'
import {
  ageParts, atStakeOf, clampTake, decidedProblem, decidedUrl, doneWords, fromWords, keyOf, lineAnswerWords, noteOf, parseQcParams, passBody,
  pickReason, planCents, planOf, qcHref, qcRowOf, scrapBody, serializeQcParams, splitWords, stockWords, supplierParts, tabRows, tapKeys,
  waitSummary, waitTotals, type QcDetail, type QueueItem,
  decidedWarehouse, queueComplete, type DecidedItem,
} from './qcModel'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-14T10:42:00Z')

const item = (id: string, sku: string, held: number, failed: number, ship = 's412', extra: Partial<QueueItem> = {}): QueueItem => ({
  itemId: id, sku, quantityExpected: 12, quantityReceived: 10, quantityHeld: held, quantityFailed: failed, quantityScrapped: 0,
  qcNotes: 'Zips stiff on 3\n[RELEASED 2 2026-12-10 by sara] ok', photoUrls: ['a.jpg', 'b.jpg'],
  product: { title: 'GALE Touring Jacket', variant: 'Black · L', thumbnailUrl: null },
  shipment: { id: ship, type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: null, supplier: { id: 'sup', name: 'Dongguan Riders Gear' } },
  ...extra,
})
const detail = (id: string, lines: Array<{ id: string; cost: number; since: number; problems?: string[] }>): QcDetail => ({
  id, type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: null, expectedAt: null, updatedAt: '', version: 5,
  currencyCode: 'USD', exchangeRate: '0.921', warehouse: { code: 'IT-MAIN', name: 'Main' }, purchaseOrder: { poNumber: 'PO-2026-0412' },
  items: lines.map((l) => ({
    id: l.id, sku: l.id, quantityExpected: 12, quantityReceived: 10, unitCostCents: l.cost,
    receipts: [{ id: `r${l.id}`, inboundShipmentItemId: l.id, quantity: 3, qcStatus: 'HOLD', receivedAt: new Date(NOW - l.since * DAY).toISOString(), lotNumber: 'L26-1107', binCode: 'A-02-2' }],
    discrepancies: (l.problems ?? []).map((reasonCode) => ({ reasonCode })),
  })),
}) as unknown as QcDetail

describe('Quality check — the address', () => {
  it('own keys only (show, ship, line…), never the window keys shipment / tab', () => {
    const p = parseQcParams(new URLSearchParams('show=failed&ship=s412&line=l3&shipment=s9&tab=lines&pageSize=25'))
    expect([p.tab, p.shipment, p.line, p.pageSize]).toEqual(['failed', 's412', 'l3', 25])
    expect(serializeQcParams(p)).toBe('show=failed&ship=s412&line=l3&pageSize=25')
    expect(parseQcParams(new URLSearchParams('show=nope&days=12')).tab).toBe('hold')
    expect(qcHref({ shipment: 's412' })).toBe('/fulfillment/inbound/qc?ship=s412')
    expect(qcHref({ tab: 'decided' })).toBe('/fulfillment/inbound/qc?show=decided')
    expect(qcHref()).toBe('/fulfillment/inbound/qc')
    expect(decidedUrl({ ...p, tab: 'decided', action: 'scrapped', from: 'FAILED', days: '7', q: 'GALE', page: 2 }))
      .toBe('/api/fulfillment/inbound/qc-decided?action=scrapped&days=7&page=2&pageSize=25&from=FAILED&q=GALE')
  })
})

describe('Quality check — rows, bars, money', () => {
  const d = detail('s412', [{ id: 'm', cost: 4615, since: 5 }, { id: 'l', cost: 4615, since: 12 }])
  const rows = [qcRowOf(item('m', 'GALE-JKT-BLK-M', 3, 0), d), qcRowOf(item('l', 'GALE-JKT-BLK-L', 2, 1), d), qcRowOf(item('x', 'NO-COST', 1, 0, 's9'), null)]

  it('a row: the held count, never the received total; € per unit from the PO currency; the note without log lines', () => {
    const l = rows[1]
    expect([l.held, l.failed, l.good, l.unitEurCents, l.po, l.warehouse, l.lot, l.bin]).toEqual([2, 1, 7, 4250, 'PO-2026-0412', 'IT-MAIN', 'L26-1107', 'A-02-2'])
    expect(l.shipmentTitle).toBe('Expected from PO-2026-0412')
    expect(splitWords(l, 'HELD')).toBe('2 held + 1 failed of 10')
    expect(splitWords(l, 'FAILED')).toBe('1 failed + 2 held of 10')
    expect(atStakeOf(l, 'HELD')).toBe(8500)
    expect(atStakeOf(l, 'FAILED')).toBe(4250)
    expect(noteOf(item('m', 'M', 1, 0).qcNotes)).toBe('Zips stiff on 3')
  })

  it('tabs: lines with units in the bucket, oldest first, one shipment when asked', () => {
    expect(tabRows(rows, { tab: 'hold', shipment: null }).map((r) => r.sku)).toEqual(['GALE-JKT-BLK-L', 'GALE-JKT-BLK-M', 'NO-COST'])
    expect(tabRows(rows, { tab: 'failed', shipment: null }).map((r) => r.sku)).toEqual(['GALE-JKT-BLK-L'])
    expect(tabRows(rows, { tab: 'hold', shipment: 's9' }).map((r) => r.sku)).toEqual(['NO-COST'])
  })

  it('how long they wait, € by supplier, the summary', () => {
    expect(ageParts(rows, 'HELD', NOW).map((p) => [p.label, p.value])).toEqual([['Under 3 d', 1], ['3–7 d', 3], ['Over 7 d', 2]])
    expect(supplierParts(rows, 'HELD').map((p) => [p.label, p.money])).toEqual([['Dongguan Riders Gear', '€212.50']])
    const t = waitTotals(rows, 'HELD', NOW)
    expect(t).toEqual({ lines: 3, units: 6, atStakeCents: 21250, unpriced: 1, over7: 2 })
    expect(waitSummary(t, 'HELD')).toBe('6 units held · €212.50 + 1 line not priced at stake · 2 over 7 d')
  })

  it('a plan: each line at the count seen; part counts; keys kept for Try again, new after a change', () => {
    const plan = planOf(rows.slice(0, 2), 'HELD')
    expect(plan.map((l) => [l.seen, l.take])).toEqual([[3, 3], [2, 2]])
    expect(clampTake('9', 3)).toBe(3)
    expect(clampTake('-1', 3)).toBe(0)
    expect(planCents(plan)).toEqual({ cents: 21250, unpriced: 0 })
    let n = 0
    const mint = () => `k${++n}`
    const a = tapKeys(null, plan, mint)
    const again = tapKeys(a, plan, mint)
    expect([keyOf(again, plan[0]), keyOf(again, plan[1])]).toEqual(['k1', 'k2'])
    const lower = [{ ...plan[0], take: 2 }, plan[1]]
    const b = tapKeys(again, lower, mint)
    expect([keyOf(b, lower[0]), keyOf(b, lower[1])]).toEqual(['k3', 'k2'])
    expect(passBody(lower[0], 'HELD', 'k3')).toEqual({ from: 'HELD', quantity: 2, expectedQuantity: 3, idempotencyKey: 'k3' })
    expect(passBody({ ...lower[0], bin: 'B-01' }, 'HELD', 'k')).toEqual({ from: 'HELD', quantity: 2, expectedQuantity: 3, idempotencyKey: 'k', binCode: 'B-01' })
    expect(scrapBody(plan[1], 'FAILED', 'k', ' Faulty ', true)).toEqual({ from: 'FAILED', quantity: 2, expectedQuantity: 2, idempotencyKey: 'k', reason: 'Faulty', reportToSupplier: true })
  })

  it('reasons, answers and results in words', () => {
    expect(pickReason('', 'Faulty')).toBe('Faulty')
    expect(pickReason('Faulty: seam open', 'Wrong spec')).toBe('Wrong spec: seam open')
    expect(lineAnswerWords('GALE-L', 409, { code: 'COUNT_MOVED', current: 1 })).toBe('GALE-L: someone changed this line meanwhile (now 1). Nothing moved on it. Load the new numbers and look again.')
    expect(lineAnswerWords('GALE-L', null, null)).toContain('Try again')
    expect(lineAnswerWords('GALE-L', 409, { code: 'STOCK_GONE', error: 'GALE-L: only 1 unit(s) are still on the shelf' })).toBe('GALE-L: only 1 unit(s) are still on the shelf')
    expect(doneWords('pass', 8, 0)).toBe('8 units passed into stock.')
    expect(doneWords('scrap', 6, 2)).toBe('6 units scrapped. 2 Quality problems filed for the supplier.')
  })
})

describe('Quality check — Decided', () => {
  it('from, stock and problem words (board I31)', () => {
    expect(fromWords({ from: 'PASSED', action: 'scrapped' })).toBe('Passed · write-off')
    expect(stockWords({ action: 'passed', from: 'HELD', quantity: 2 }, 'IT-MAIN')).toBe('+2 into IT-MAIN')
    expect(stockWords({ action: 'scrapped', from: 'PASSED', quantity: 1 }, 'IT-MAIN')).toBe('Write-off −1 IT-MAIN')
    expect(stockWords({ action: 'scrapped', from: 'FAILED', quantity: 2 }, null)).toBe('No stock moved')
    const d = detail('s', [{ id: 'g', cost: 1, since: 1, problems: ['QUALITY_ISSUE'] }])
    expect(decidedProblem({ action: 'scrapped', line: { id: 'g', sku: 'G' } }, d)).toBe('Quality problem')
    expect(decidedProblem({ action: 'passed', line: { id: 'g', sku: 'G' } }, d)).toBeNull()
  })
})

describe('Quality check — IB-6 rows that carry their own facts', () => {
  it('a queue row with the IB-6 fields needs no shipment read', () => {
    const it6 = item('l3', 'GALE-JKT-BLK-L', 2, 1, 's412', {
      heldSince: '2026-12-09T10:03:00Z', unitCostCents: 5000, lotNumber: 'L26-1107', binCode: 'A-02-3',
      shipment: { id: 's412', type: 'SUPPLIER', status: 'RECEIVING', reference: null, currencyCode: 'USD', exchangeRate: '0.5', warehouseCode: 'IT-MAIN', purchaseOrder: { id: 'po', poNumber: 'PO-2026-0412' } },
    })
    expect(queueComplete(it6)).toBe(true)
    expect(queueComplete(item('x', 'X', 1, 0))).toBe(false)
    expect(qcRowOf(it6, null)).toMatchObject({
      heldSince: Date.parse('2026-12-09T10:03:00Z'), unitEurCents: 2500, lot: 'L26-1107', bin: 'A-02-3', warehouse: 'IT-MAIN',
      po: 'PO-2026-0412', shipmentTitle: 'Expected from PO-2026-0412',
    })
  })

  it('a Decided row names its own problem and warehouse', () => {
    const base = { action: 'scrapped' as const, line: { id: 'g', sku: 'G' } }
    expect(decidedProblem({ ...base, problem: { id: 'p', status: 'REPORTED' } }, null)).toBe('Quality problem')
    expect(decidedProblem({ ...base, problem: null }, detail('s', [{ id: 'g', cost: 1, since: 1, problems: ['QUALITY_ISSUE'] }]))).toBeNull()
    expect(decidedWarehouse({ warehouse: { id: 'w', code: 'IT-OVF' } } as DecidedItem, null)).toBe('IT-OVF')
    expect(decidedWarehouse({ warehouse: null } as DecidedItem, null)).toBeNull()
  })
})
