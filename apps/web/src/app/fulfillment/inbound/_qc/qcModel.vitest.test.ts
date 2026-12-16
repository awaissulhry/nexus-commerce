import { describe, expect, it } from 'vitest'
import {
  ageParts, atStakeOf, clampTake, decidedProblem, decidedUrl, doneWords, fromWords, keyOf, lineAnswerWords, noteOf, parseQcParams, passBody,
  pickReason, planCents, planOf, qcHref, qcRowOf, scrapBody, serializeQcParams, splitWords, stockWords, supplierParts, tabRows, tapKeys,
  waitSummary, waitTotals, type QcDetail, type QueueItem,
  decidedWarehouse, queueComplete,
  QC_ROW_WINDOW, lineDecisions, newLinesWords, passBooksWords, photoAnswer, photoTitle, rowWindowQuery, waitLead, walkIds, type DecidedItem,
} from './qcModel'
import { parseWindowParam, withWindow } from '../../_area/window/windowParam'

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
    // IB-8: the Pass dialog's "Note (optional)" goes with the release; blank → left out.
    expect(passBody(lower[0], 'HELD', 'k', '  checked by hand  ')).toEqual({ from: 'HELD', quantity: 2, expectedQuantity: 3, idempotencyKey: 'k', note: 'checked by hand' })
    expect(passBody(lower[0], 'HELD', 'k', '   ')).toEqual({ from: 'HELD', quantity: 2, expectedQuantity: 3, idempotencyKey: 'k' })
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
      po: 'PO-2026-0412', poId: 'po', shipmentTitle: 'Expected from PO-2026-0412',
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

describe('Quality check — the row window (IN-12)', () => {
  it('opens THE shipment window on the line, keeps the page keys, and drops line with it', () => {
    const q = rowWindowQuery('show=failed&ship=s412', { id: 'l3', shipmentId: 's412' })
    expect(q).toBe('show=failed&ship=s412&shipment=s412&line=l3')
    expect(parseWindowParam(QC_ROW_WINDOW, q)).toMatchObject({ id: 's412', extras: { line: 'l3' }, tab: null })
    expect(rowWindowQuery(q, { id: 'l4', shipmentId: 's9' }, 'receipts')).toBe('show=failed&ship=s412&shipment=s9&line=l4&tab=receipts')
    expect(withWindow(QC_ROW_WINDOW, q, null)).toBe('show=failed&ship=s412')
    // The page's own keys never open it; the window never reads ship / show.
    expect(parseWindowParam(QC_ROW_WINDOW, 'ship=s412&line=l3').id).toBeNull()
    expect(parseQcParams(new URLSearchParams(q))).toMatchObject({ tab: 'failed', shipment: 's412', line: 'l3' })
  })

  it('walks the rows on show; a decided line keeps its place while its window is open', () => {
    expect(walkIds([], ['a', 'b', 'c'], 'b')).toEqual(['a', 'b', 'c'])
    expect(walkIds(['a', 'b', 'c'], ['a', 'c'], 'b')).toEqual(['a', 'b', 'c'])
    expect(walkIds(['a', 'b', 'c'], ['c', 'd'], 'b')).toEqual(['b', 'c', 'd'])
    expect(walkIds(['a', 'b'], ['a'], 'z')).toEqual(['a'])
    expect(walkIds(['a', 'b'], ['a', 'b'], null)).toEqual(['a', 'b'])
  })

  it('says what waits on the line, or that nothing does', () => {
    const since = Date.parse('2026-12-09T10:02:00Z')
    expect(waitLead({ sku: 'GALE-JKT-BLK-L', held: 2, failed: 1, heldSince: since }, 'GALE-JKT-BLK-L', NOW)).toEqual({
      tone: 'warning', title: '3 units of GALE-JKT-BLK-L wait for a decision',
      text: '2 held · 1 failed · held 5 d, since 9 Dec. Close short stays refused until they are decided.',
    })
    expect(waitLead({ sku: 'X', held: 1, failed: 0, heldSince: null }, 'X', NOW).title).toBe('1 unit of X waits for a decision')
    expect(waitLead(null, 'X', NOW)).toMatchObject({ tone: 'success', title: 'Nothing waits on X any more' })
    expect(passBooksWords({ lot: 'L26-1107', bin: 'A-02-3' })).toBe('Pass books lot L26-1107 into bin A-02-3 (the newest held receipt).')
    expect(passBooksWords({ lot: null, bin: null })).toBeNull()
  })

  it('lists the decisions of this line only, the photo title and the upload answers', () => {
    const d = (id: string, lineId: string, action: 'passed' | 'scrapped'): DecidedItem => ({
      id, action, quantity: 2, from: 'HELD', reason: null, decidedAt: '2026-12-10T14:02:00Z', decidedBy: { id: 'u', name: 'Luca B.' },
      stockMovementId: null, line: { id: lineId, sku: 'S' }, shipment: { id: 's', reference: null, type: 'SUPPLIER', status: 'RECEIVED' },
      purchaseOrder: null, supplier: null,
    })
    const words = lineDecisions([d('1', 'l3', 'passed'), d('2', 'other', 'scrapped')], 'l3', NOW)
    expect(words).toHaveLength(1)
    expect(words[0]).toMatch(/^Passed 2 from Held · 10 Dec \d\d:\d\d · Luca B\.$/)
    expect(photoTitle('GALE-JKT-BLK-L', 1, 3)).toBe('GALE-JKT-BLK-L · photo 2 of 3')
    expect(photoAnswer(503, { error: 'Cloudinary not configured' })).toEqual({ off: true, words: 'Photo storage is not set up' })
    expect(photoAnswer(413, null).off).toBe(false)
    expect(photoAnswer(null, null).words).toMatch(/did not answer/)
  })

  it('names lines that came in while the page was open (I33 live)', () => {
    const rows = [qcRowOf(item('a', 'A', 2, 0), null)]
    expect(newLinesWords(rows, rows, 'HELD')).toBeNull()
    const after = [qcRowOf(item('a', 'A', 3, 0), null), qcRowOf(item('b', 'GALE-JKT-BLK-XL', 2, 0), null)]
    expect(newLinesWords(rows, after, 'HELD')).toEqual({
      ids: ['a', 'b'], title: '2 lines have more units put on hold', text: 'A (+1) · GALE-JKT-BLK-XL (2 held). Your ticks and scroll stay.',
    })
    expect(newLinesWords(rows, [rows[0], after[1]], 'HELD')?.title).toBe('1 line was put on hold at receiving')
    // Fewer units (a decision) is not news.
    expect(newLinesWords(after, rows, 'HELD')).toBeNull()
  })
})
