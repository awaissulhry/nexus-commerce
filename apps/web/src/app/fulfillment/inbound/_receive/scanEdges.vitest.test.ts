/**
 * ISR v2 IN-8 — the scan edges (boards I24, I44, I45, I46): several open shipments → pick one, no match, wrong item,
 * carton mode, and Undo of this session's last save.
 */
import { describe, expect, it } from 'vitest'
import type { ReceiveLine, ReceiveShipment, ScanCandidate, SessionRow } from './receiveModel'
import {
  barcodeNoMatchWords, cartonAdd, caseStep, matchWords, cartonApply, cartonBody, cartonDamaged, cartonOverNext, cartonRow, cartonUnits, catalogueWords,
  elsewhereWords, looksLikeBarcode, newCarton, noMatchWords, pickRows, pickTitle, sessionUndo, undoneRow, wrongItemBody, wrongItemHeld,
  UNDO_CARTON_LATER, UNDO_SCRAPPED,
} from './scanEdges'

const NOW = Date.parse('2026-12-14T10:00:00Z')
const EMPTY = { lot: '', expiry: '', supplierLot: '', bin: '', note: '' }

const line = (over: Partial<ReceiveLine> = {}): ReceiveLine => ({
  id: 'L', sku: 'GALE-JKT-BLK-L', quantityExpected: 12, quantityReceived: 4, quantityPassed: 4, quantityHeld: 0, quantityFailed: 0,
  quantityScrapped: 0, product: { title: 'GALE Touring Jacket', variant: 'Black · L' }, receipts: [], ...over,
})
const ship = (over: Partial<ReceiveShipment> = {}): ReceiveShipment => ({
  id: 'S1', status: 'RECEIVING', reference: 'DDT-1', purchaseOrder: { poNumber: 'PO-2026-0412', supplier: { name: 'Dongguan Riders Gear Co.' } },
  warehouse: { code: 'IT-MAIN' }, currencyCode: 'EUR', exchangeRate: null, items: [line()], ...over,
})
const cand = (id: string, over: Partial<ScanCandidate> = {}): ScanCandidate => ({
  itemId: `I-${id}`, sku: 'GALE-JKT-BLK-L', quantityExpected: 12, quantityReceived: 4,
  shipment: { id, reference: `REF-${id}`, status: 'IN_TRANSIT', expectedAt: '2026-12-10T00:00:00Z' }, ...over,
})

describe('I24 several open shipments', () => {
  it('rows keep the server order (oldest first), name the PO and supplier when the desk read it, and say what is to go', () => {
    const rows = pickRows([cand('S1'), cand('S2', { quantityReceived: 10 })], [ship()], NOW)
    expect(rows.map((r) => r.shipmentId)).toEqual(['S1', 'S2'])
    expect(rows[0]).toMatchObject({ itemId: 'I-S1', toGo: 8, oldest: true })
    expect(rows[0].title).toContain('Dongguan Riders Gear Co.')
    expect(rows[1]).toMatchObject({ title: 'REF-S2', toGo: 2, oldest: false })
    expect(rows[1].sub).toContain('10 of 12 in')
    expect(pickTitle('GALE-JKT-BLK-L', 2)).toBe('GALE-JKT-BLK-L is on 2 open shipments')
  })
})

describe('I24 no match', () => {
  it('a barcode is told apart from a SKU; the EAN match is named as coming later', () => {
    expect(looksLikeBarcode('8051234567890')).toBe(true)
    expect(looksLikeBarcode('GALE-JKT-BLK-L')).toBe(false)
    expect(barcodeNoMatchWords('8051234567890')).toBe('8051234567890 was read as a barcode (EAN / UPC): no product with that barcode has an open line. A scan matches the SKU, the EAN or UPC, a PO no., reference, ASN or tracking.')
  })

  it('IB-8: a barcode scan says which code found the line; a SKU scan says nothing more', () => {
    expect(matchWords({ sku: 'GALE-JKT-BLK-L', matchedBy: 'ean' }, ' 8051234567890 ')).toBe('EAN 8051234567890 = GALE-JKT-BLK-L')
    expect(matchWords({ sku: 'GALE-JKT-BLK-L', matchedBy: 'upc' }, '012345678905')).toBe('UPC 012345678905 = GALE-JKT-BLK-L')
    expect(matchWords({ sku: 'GALE-JKT-BLK-L', matchedBy: 'sku' }, 'GALE-JKT-BLK-L')).toBeNull()
    expect(matchWords({ sku: 'GALE-JKT-BLK-L' }, 'GALE-JKT-BLK-L')).toBeNull()
  })

  it('IB-8: "+1 case (12)" adds the product\'s units per case; held with the reason when none is saved', () => {
    expect(caseStep({ unitsPerCase: 12 })).toEqual({ by: 12, label: '+1 case (12)', held: null })
    expect(caseStep({ unitsPerCase: null })).toMatchObject({ by: 0, label: '+1 case', held: expect.stringMatching(/^No case size/) })
    expect(caseStep({})).toMatchObject({ by: 0 })
    expect(cartonAdd(newCarton(1), { id: 'l1', quantityReceived: 0 }, caseStep({ unitsPerCase: 12 }).by).lines.l1.count).toBe(12)
    expect(noMatchWords('XYZ-1')).toContain('XYZ-1')
    expect(elsewhereWords('XYZ-1', ['PO-1'])).toContain('open on PO-1')
    expect(elsewhereWords('XYZ-1', ['PO-1', 'PO-2'])).toContain('2 other open shipments')
  })
})

describe('I44 wrong item', () => {
  it('reports WRONG_ITEM on the line it came instead of, with units, note and photos', () => {
    const body = wrongItemBody({ sku: 'GALE-JKT-GRY-L', lineId: 'L', units: 2, note: ' grey ', photoUrls: ['u1'] }, line())
    expect(body).toEqual({
      itemId: 'L', reasonCode: 'WRONG_ITEM', quantityImpact: 2, expectedValue: 'GALE-JKT-BLK-L', actualValue: 'GALE-JKT-GRY-L',
      description: 'GALE-JKT-GRY-L sent instead of GALE-JKT-BLK-L: 2 units. grey', photoUrls: ['u1'],
    })
    expect(wrongItemHeld({ units: 2, lineId: '' })).toMatch(/Pick the line/)
    expect(wrongItemHeld({ units: 0, lineId: 'L' })).toMatch(/how many/)
    expect(wrongItemHeld({ units: 1, lineId: 'L' })).toBeNull()
    expect(catalogueWords({ title: 'GALE Jacket Grey L' })).toBe('GALE Jacket Grey L · in the catalogue, not on this PO')
    expect(catalogueWords(null)).toBe('Not in the catalogue, not on this PO')
  })
})

describe('I45 carton mode', () => {
  const a = line({ id: 'A', sku: 'A-1', quantityReceived: 4, quantityExpected: 12 })
  const b = line({ id: 'B', sku: 'B-1', quantityReceived: 0, quantityExpected: 2 })

  it('scans add to the carton; minus to zero drops the line; damaged holds one on the last line', () => {
    let c = newCarton(1, NOW)
    c = cartonAdd(cartonAdd(cartonAdd(c, a), a), b)
    expect(cartonUnits(c)).toEqual({ units: 3, lines: 2 })
    expect(c.lastLineId).toBe('B')
    c = cartonDamaged(c)
    expect(c.lines.B).toMatchObject({ count: 1, hold: 1 })
    c = cartonDamaged(c)
    expect(c.lines.B).toMatchObject({ count: 2, hold: 2 })
    c = cartonAdd(c, b, -2)
    expect(c.lines.B).toBeUndefined()
    expect(c.lastLineId).toBeNull()
    expect(cartonDamaged(c)).toBe(c)
  })

  it('one request, one key per line (and per result), each from the total it went in at', () => {
    let c = cartonAdd(cartonAdd(newCarton(1, NOW), a), b)
    c = cartonDamaged(c)
    const body = cartonBody(c, 'K', { ...EMPTY, bin: 'A-02' })
    expect(body.items).toEqual([
      { itemId: 'A', quantityReceived: 5, expectedReceived: 4, qcStatus: 'PASS', idempotencyKey: 'K:A:pass', binCode: 'A-02' },
      { itemId: 'B', quantityReceived: 1, expectedReceived: 0, qcStatus: 'HOLD', idempotencyKey: 'K:B:hold', binCode: 'A-02' },
    ])
  })

  it('over expected asks line by line; put aside trims to what fits, report keeps the count and is collected', () => {
    let c = newCarton(1, NOW)
    for (let i = 0; i < 4; i++) c = cartonAdd(c, b)
    c = cartonAdd(c, a)
    const ask = cartonOverNext(c, [a, b], {})
    expect(ask?.line.id).toBe('B')
    expect(ask?.over).toMatchObject({ over: 2, fits: 2 })
    expect(cartonOverNext(c, [a, b], { B: 'aside' })).toBeNull()
    expect(cartonApply(c, [a, b], { B: 'aside' }).carton.lines.B.count).toBe(2)
    const rep = cartonApply(c, [a, b], { B: 'report' })
    expect(rep.carton.lines.B.count).toBe(4)
    expect(rep.report.map((r) => r.line.id)).toEqual(['B'])
  })

  it('the saved carton is one log row, marked as a carton', () => {
    const c = cartonAdd(cartonAdd(newCarton(3, NOW), a), b)
    const row = cartonRow({ key: 'K', at: NOW, shipmentId: 'S1', carton: c, lines: [a, b], lotBin: EMPTY, who: 'You' })
    expect(row).toMatchObject({ id: 'K', sku: 'Carton 3', units: 2, carton: true, detail: 'A-1 × 1 · B-1 × 1' })
  })
})

describe('I46 undo the last save of this session', () => {
  const row: SessionRow = {
    id: 'T1', at: NOW, shipmentId: 'S1', sku: 'GALE-JKT-BLK-L', title: 'GALE Touring Jacket', results: [{ tone: 'good', words: 'Good 2' }],
    stock: 2, movementId: null, who: 'You', lot: null, bin: null, units: 2, refused: null,
  }
  const receipt = (id: string, key: string, quantity = 2, qcStatus = 'PASS') => ({ id, inboundShipmentItemId: 'L', quantity, qcStatus, receivedAt: '2026-12-14T09:59:00Z', idempotencyKey: key })
  const withReceipts = (receipts: unknown[]) => ship({ items: [line({ quantityReceived: 6, receipts: receipts as ReceiveLine['receipts'] })] })

  it('this session\'s own newest receipt: the same receive route, a lower total, key undo:<receipt>, the seen total', () => {
    const u = sessionUndo(row, withReceipts([receipt('R1', 'T1:pass')]), NOW)
    expect(u?.held).toBeNull()
    expect(u?.body.items[0]).toMatchObject({ itemId: 'L', quantityReceived: 4, expectedReceived: 6, qcStatus: 'PASS', idempotencyKey: 'undo:R1' })
    expect(u?.shipment).toMatchObject({ before: 6, after: 4, expected: 12 })
    const done = undoneRow(row, u!, NOW + 1)
    expect(done).toMatchObject({ id: 'undo:R1', units: -2 })
  })

  it('a save split into good and on hold goes back in one press', () => {
    const split = { ...row, units: 3, results: [{ tone: 'good' as const, words: 'Good 2' }, { tone: 'warn' as const, words: 'Hold 1' }] }
    const s = ship({ items: [line({ quantityReceived: 7, quantityHeld: 1, receipts: [receipt('R1', 'T1:pass'), { ...receipt('R2', 'T1:hold', 1, 'HOLD'), receivedAt: '2026-12-14T09:59:01Z' }] as unknown as ReceiveLine['receipts'] })] })
    const u = sessionUndo(split, s, NOW)
    expect(u?.held).toBeNull()
    expect(u?.shipment).toMatchObject({ before: 7, after: 4 })
    expect(u?.body.items).toMatchObject([{ expectedReceived: 7, quantityReceived: 5, qcStatus: 'PASS' }, { expectedReceived: 5, quantityReceived: 4, qcStatus: 'HOLD' }])
    expect(undoneRow(split, u!, NOW + 1)).toMatchObject({ units: -3 })
  })

  it('held: someone received after it, a carton, a scrapped unit', () => {
    expect(sessionUndo(row, withReceipts([receipt('R2', 'OTHER:pass')]), NOW)?.held).toMatch(/not this save/)
    expect(sessionUndo({ ...row, carton: true }, withReceipts([receipt('R1', 'T1:L:pass')]), NOW)?.held).toBe(UNDO_CARTON_LATER)
    expect(sessionUndo({ ...row, results: [{ tone: 'good', words: 'Good 1' }, { tone: 'bad', words: 'Scrap 1' }] }, withReceipts([receipt('R1', 'T1:pass')]), NOW)?.held).toBe(UNDO_SCRAPPED)
    expect(sessionUndo(row, withReceipts([]), NOW)).toBeNull()
  })
})
