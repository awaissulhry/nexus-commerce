/**
 * ISR v2 IN-7 — the Receive desk's model (boards I20–I23, I43; P2-web §6 "receive model"): the payload, one key per
 * tap, the sums of the Quality check split, the 409 handling, the over-receipt question and the done summary.
 */
import { describe, expect, it } from 'vitest'
import { parseReceiveParams, receiveHref } from '../_lib/inboundParams'
import {
  NO_ANSWER, NO_SPLIT, afterSaveWords, applyOverChoice, deskOrderWords, deskRows, dockUnits, doneSummary, inOfExpected, fillAllBody, keysBooked, lastReceiptValues,
  lineForCode, lineTags, lineTitle, movedDetail, movedTitle, movementOf, newTapKey, overChoices, overReceipt, overShipmentBody, partKeys,
  qcLeader, receiveAnswer, receiveBody, releaseBody, releaseWords, saveHeld, saveLine, saveWords, scrapBody, shipmentTotals, splitForCount, splitSum,
  totalsWords, unitCostWords,
  type ReceiveLine, type ReceiveShipment,
} from './receiveModel'

const line = (over: Partial<ReceiveLine> = {}): ReceiveLine => ({
  id: 'L', sku: 'GALE-JKT-BLK-L', quantityExpected: 12, quantityReceived: 10, quantityPassed: 7, quantityHeld: 2, quantityFailed: 1,
  quantityScrapped: 0, product: { title: 'GALE Touring Jacket', variant: 'Black · L' }, receipts: [], ...over,
})

const ship = (over: Partial<ReceiveShipment> = {}): ReceiveShipment => ({
  id: 'S1', status: 'RECEIVING', reference: 'DDT-1', purchaseOrder: { poNumber: 'PO-2026-0412', supplier: { name: 'Dongguan Riders Gear Co.' } },
  warehouse: { code: 'IT-MAIN' }, currencyCode: 'USD', exchangeRate: '0.921', items: [line()], ...over,
})

describe('the address', () => {
  it('shipment and line; a line without its shipment is dropped; junk is not an id', () => {
    expect(parseReceiveParams('shipment=abc&line=L1')).toEqual({ shipment: 'abc', line: 'L1' })
    expect(parseReceiveParams('line=L1')).toEqual({ shipment: null, line: null })
    expect(parseReceiveParams('shipment=a%20b')).toEqual({ shipment: null, line: null })
    expect(receiveHref()).toBe('/fulfillment/inbound/receive')
    expect(receiveHref({ shipment: 'abc', line: 'L1' })).toBe('/fulfillment/inbound/receive?shipment=abc&line=L1')
    expect(receiveHref({ line: 'L1' })).toBe('/fulfillment/inbound/receive')
  })
})

describe('one key per tap', () => {
  it('a new tap gets a new key; the parts of one save share its key with their own suffix', () => {
    let i = 0
    const rnd = () => `k${++i}`
    const a = newTapKey(rnd)
    const b = newTapKey(rnd)
    expect(a).not.toBe(b)
    expect(partKeys(a, { pass: 2, hold: 1, fail: 1, scrap: 2 }).map((p) => [p.part, p.key, p.units])).toEqual([
      ['pass', `${a}:pass`, 2], ['hold', `${a}:hold`, 1], ['fail', `${a}:fail`, 3],
    ])
    expect(partKeys(a, NO_SPLIT)).toEqual([])
  })

  it('the real key is a uuid-like string', () => {
    expect(newTapKey()).toMatch(/^rcv-[\w-]{8,}$/)
  })

  it('a retry of the same tap sends the same body (same keys, same seen totals)', () => {
    const split = { pass: 2, hold: 0, fail: 0, scrap: 0 }
    expect(receiveBody(line(), 10, split, 'rcv-1')).toEqual(receiveBody(line(), 10, split, 'rcv-1'))
  })
})

describe('the payload: running totals from the total the screen saw', () => {
  it('Good, Hold, Failed + Scrap = up to three receipts, each on top of the one before', () => {
    const body = receiveBody(line(), 10, { pass: 2, hold: 1, fail: 1, scrap: 1 }, 'rcv-9', { lot: ' L26-1107 ', expiry: '2027-01-31', supplierLot: '', bin: 'A-02-3', note: '' })
    expect(body.items).toEqual([
      { itemId: 'L', quantityReceived: 12, expectedReceived: 10, qcStatus: 'PASS', idempotencyKey: 'rcv-9:pass', lotNumber: 'L26-1107', expiresAt: '2027-01-31', binCode: 'A-02-3' },
      { itemId: 'L', quantityReceived: 13, expectedReceived: 12, qcStatus: 'HOLD', idempotencyKey: 'rcv-9:hold', lotNumber: 'L26-1107', expiresAt: '2027-01-31', binCode: 'A-02-3' },
      { itemId: 'L', quantityReceived: 15, expectedReceived: 13, qcStatus: 'FAIL', idempotencyKey: 'rcv-9:fail', lotNumber: 'L26-1107', expiresAt: '2027-01-31', binCode: 'A-02-3' },
    ])
  })

  it('an expiry without a lot is not sent; empty fields are left out', () => {
    const [item] = receiveBody(line(), 10, { pass: 1, hold: 0, fail: 0, scrap: 0 }, 'k', { lot: '', expiry: '2027-01-31', supplierLot: '', bin: ' ', note: '' }).items
    expect(item).toEqual({ itemId: 'L', quantityReceived: 11, expectedReceived: 10, qcStatus: 'PASS', idempotencyKey: 'k:pass' })
  })

  it('Scrap: received as failed, then scrapped from the failed bucket at the count the screen expects', () => {
    expect(scrapBody('k', { pass: 0, hold: 0, fail: 1, scrap: 2 }, 1, '  ')).toEqual({
      from: 'FAILED', quantity: 2, expectedQuantity: 4, idempotencyKey: 'k:scrap', reason: 'Scrapped at receiving',
    })
  })

  it('Fill all expected: the rest of each line as good, one key per line, finished lines left out', () => {
    const body = fillAllBody([line(), line({ id: 'M', quantityReceived: 12 }), line({ id: 'X', quantityExpected: 8, quantityReceived: 6 })], 'f')
    expect(body.items).toEqual([
      { itemId: 'L', quantityReceived: 12, expectedReceived: 10, qcStatus: 'PASS', idempotencyKey: 'f:L' },
      { itemId: 'X', quantityReceived: 8, expectedReceived: 6, qcStatus: 'PASS', idempotencyKey: 'f:X' },
    ])
  })
})

describe('release on the phone (I26)', () => {
  it('every held unit, from HELD, at the held count the screen saw, one key per tap', () => {
    expect(releaseBody('rcv-7', { quantityHeld: 3 })).toEqual({ from: 'HELD', quantity: 3, expectedQuantity: 3, idempotencyKey: 'rcv-7:release' })
    expect(releaseWords({ quantityHeld: 3 })).toBe('Release 3')
    expect(releaseWords({ quantityHeld: 0 })).toBeNull()
    expect(releaseWords({})).toBeNull()
  })
})

describe('the Quality check split sums', () => {
  it('Good is the rest of the count; Hold, Failed and Scrap keep what fits', () => {
    expect(splitForCount(NO_SPLIT, 2)).toEqual({ pass: 2, hold: 0, fail: 0, scrap: 0 })
    expect(splitForCount({ pass: 1, hold: 1, fail: 1, scrap: 1 }, 6)).toEqual({ pass: 3, hold: 1, fail: 1, scrap: 1 })
    expect(splitForCount({ pass: 0, hold: 2, fail: 2, scrap: 2 }, 3)).toEqual({ pass: 0, hold: 2, fail: 1, scrap: 0 })
    expect(splitSum(splitForCount({ pass: 9, hold: 3, fail: 0, scrap: 0 }, 5))).toBe(5)
  })

  it('changing Hold moves units out of Good; a split that does not add up makes Save wait', () => {
    const from = { pass: 2, hold: 0, fail: 0, scrap: 0 }
    expect(splitForCount({ pass: 2, hold: 1, fail: 0, scrap: 0 }, 2)).toEqual({ pass: 1, hold: 1, fail: 0, scrap: 0 })
    expect(saveHeld(2, { pass: 1, hold: 0, fail: 0, scrap: 0 })).toBe('1 left to place in Quality check')
    expect(saveHeld(2, { pass: 2, hold: 1, fail: 0, scrap: 0 })).toBe('1 more placed than counted')
    expect(saveHeld(0, NO_SPLIT)).toBe('Count at least one unit first')
    expect(saveHeld(2, from)).toBeNull()
  })

  it('the Save words and the footer line', () => {
    expect(saveWords({ pass: 2, hold: 0, fail: 0, scrap: 0 })).toBe('Save · 2 good')
    expect(saveWords({ pass: 1, hold: 1, fail: 0, scrap: 1 })).toBe('Save · 1 good · 1 on hold · 1 scrap')
    expect(saveLine({ pass: 2, hold: 0, fail: 0, scrap: 0 }, 'A-02-3', 0)).toBe('Saves 2 good · bin A-02-3')
    expect(saveLine({ pass: 5, hold: 0, fail: 0, scrap: 0 }, 'A-02-3', 3)).toBe('Saves 5 good · 3 over expected')
  })
})

describe('the answer (409 and the rest)', () => {
  it('200 = booked; no answer = unknown (retry with the same key), never "refused"', () => {
    expect(receiveAnswer(200, {})).toEqual({ kind: 'booked' })
    expect(receiveAnswer(null, null)).toEqual({ kind: 'unknown', sentence: NO_ANSWER })
    expect(receiveAnswer(502, null).kind).toBe('unknown')
  })

  it('409 with conflicts = the line moved: the server sentence and the line it now stands at', () => {
    const body = { error: 'Changed meanwhile: GALE-JKT-BLK-L now shows 11 received. Nothing was booked for it; check the total and enter it again.', conflicts: [{ itemId: 'L', sku: 'GALE-JKT-BLK-L', quantityReceived: 11 }] }
    const a = receiveAnswer(409, body)
    expect(a).toEqual({ kind: 'moved', sentence: body.error, conflicts: body.conflicts })
    expect(movedTitle(body.conflicts[0])).toBe('GALE-JKT-BLK-L changed meanwhile: it now shows 11 received.')
    expect(movedDetail(2, true)).toBe('Nothing was booked for it. Your count of 2 is still here. The other lines of this save were booked. Load the new numbers, then enter it again.')
  })

  it('409 with a code = refused with the server words (bin, QC, not receivable); 403 = not allowed; 404 = gone', () => {
    expect(receiveAnswer(409, { error: 'Bin Z-9 does not exist in this warehouse.', code: 'BIN_UNKNOWN' })).toEqual({ kind: 'refused', sentence: 'Bin Z-9 does not exist in this warehouse.', code: 'BIN_UNKNOWN' })
    expect(receiveAnswer(403, {}).kind).toBe('denied')
    expect(receiveAnswer(404, { error: 'InboundShipment not found: x' })).toEqual({ kind: 'gone', sentence: 'InboundShipment not found: x' })
  })

  it('a 409 after a lost answer: the receipts carry our keys → booked once, not "changed meanwhile"', () => {
    const split = { pass: 2, hold: 1, fail: 0, scrap: 0 }
    const r = (key: string) => ({ id: key, quantity: 1, idempotencyKey: key })
    expect(keysBooked(line({ receipts: [r('k:pass'), r('k:hold')] }), 'k', split)).toBe('all')
    expect(keysBooked(line({ receipts: [r('k:pass')] }), 'k', split)).toBe('some')
    expect(keysBooked(line({ receipts: [r('other:pass')] }), 'k', split)).toBe('none')
    expect(keysBooked(null, 'k', split)).toBe('none')
    expect(movementOf(line({ receipts: [{ id: 'r', quantity: 2, idempotencyKey: 'k:pass', stockMovementId: 'SM-88190' }] }), 'k')).toBe('SM-88190')
  })
})

describe('over-receipt (I22)', () => {
  it('10 of 12 in, 5 counted = 3 over; asked every time, nothing booked before a choice', () => {
    const o = overReceipt(line(), 10, 5)!
    expect(o).toEqual({ expected: 12, before: 10, counted: 5, over: 3, fits: 2 })
    expect(overReceipt(line(), 10, 2)).toBeNull()
    expect(overChoices(o).map((c) => c.button)).toEqual(['Receive 5 · report 3 over', 'Receive 2 · put 3 aside', 'Receive 5'])
  })

  it('put aside ends the line at expected (the extra leave Good first); report books all and reports the over', () => {
    const o = overReceipt(line(), 10, 5)!
    expect(applyOverChoice('aside', o, { pass: 4, hold: 1, fail: 0, scrap: 0 })).toEqual({ count: 2, split: { pass: 1, hold: 1, fail: 0, scrap: 0 }, report: null })
    expect(applyOverChoice('report', o, { pass: 5, hold: 0, fail: 0, scrap: 0 })).toEqual({ count: 5, split: { pass: 5, hold: 0, fail: 0, scrap: 0 }, report: 3 })
    expect(applyOverChoice('keep', o, { pass: 5, hold: 0, fail: 0, scrap: 0 }).report).toBeNull()
  })

  it('the over-shipment problem follows the schema sign (−3 = 3 over)', () => {
    expect(overShipmentBody(line(), overReceipt(line(), 10, 5)!)).toMatchObject({ itemId: 'L', reasonCode: 'OVER_SHIP', quantityImpact: -3, expectedValue: '12', actualValue: '15' })
  })

  it('after-save words: complete, to go, over', () => {
    expect(afterSaveWords(line(), 10, 2)).toEqual({ total: 12, words: 'line complete', over: 0 })
    expect(afterSaveWords(line(), 10, 1)).toEqual({ total: 11, words: '1 to go', over: 0 })
    expect(afterSaveWords(line(), 11, 2)).toEqual({ total: 13, words: '1 over', over: 1 })
  })
})

describe('words of the lines and the shipment', () => {
  it('line title, tags, totals, cost € first', () => {
    expect(lineTitle(line())).toBe('GALE Touring Jacket · Black · L')
    expect(lineTitle(line({ product: null }))).toBe('GALE-JKT-BLK-L')
    expect(lineTags(line()).map((t) => t.words)).toEqual(['2 on hold', '1 failed', '2 to go'])
    expect(lineTags(line({ quantityReceived: 12, quantityHeld: 0, quantityFailed: 0 })).map((t) => t.words)).toEqual(['All in'])
    const t = shipmentTotals(ship({ items: [line(), line({ id: 'M', quantityExpected: 8, quantityReceived: 8, quantityHeld: 0, quantityFailed: 0, quantityPassed: 8 })] }))
    expect([t.lines, t.linesIn, t.received, t.expected, t.toGo]).toEqual([2, 1, 18, 20, 2])
    expect(totalsWords(t)).toBe('18 of 20 units · 2 on hold · 1 failed · 2 to go')
    expect(unitCostWords({ unitCostCents: 4615, purchaseOrderItemId: 'p' }, { currencyCode: 'USD', exchangeRate: '0.921' })).toBe('€42.50 ($46.15) a unit, from the PO line')
    expect(unitCostWords({ unitCostCents: 4250 }, { currencyCode: 'EUR' })).toBe('€42.50 a unit')
    expect(unitCostWords({ unitCostCents: null }, { currencyCode: 'EUR' })).toBeNull()
  })

  it('the line card starts with the newest receipt\'s bin and lot', () => {
    const v = lastReceiptValues({ receipts: [
      { id: 'a', quantity: 3, receivedAt: '2026-12-10T10:00:00Z', binCode: 'A-02-1', lotNumber: 'L1' },
      { id: 'b', quantity: 1, receivedAt: '2026-12-13T10:43:00Z', binCode: 'A-02-3', lotNumber: 'L26-1107', expiresAt: '2027-05-01T00:00:00.000Z' },
      { id: 'c', quantity: -1, receivedAt: '2026-12-13T11:00:00Z', binCode: 'Z' },
    ] })
    expect(v).toEqual({ bin: 'A-02-3', lot: 'L26-1107', expiry: '2027-05-01', supplierLot: null })
  })

  it('a scan finds its line by SKU, any letter case', () => {
    expect(lineForCode([line()], ' gale-jkt-blk-l ')?.id).toBe('L')
    expect(lineForCode([line()], 'NOPE')).toBeNull()
  })
})

describe('the desk (I20)', () => {
  const now = Date.parse('2026-12-14T10:42:00Z')
  const list: ReceiveShipment[] = [
    ship({ id: 'A', status: 'RECEIVING', expectedAt: '2026-12-09T00:00:00Z', items: [line({ quantityExpected: 60, quantityReceived: 56 })] }),
    ship({ id: 'B', status: 'ARRIVED', expectedAt: '2026-12-14T00:00:00Z', arrivedAt: '2026-12-14T08:15:00Z', items: [line({ quantityExpected: 150, quantityReceived: 0, quantityHeld: 0, quantityFailed: 0 })] }),
    ship({ id: 'C', status: 'IN_TRANSIT', expectedAt: '2026-12-17T00:00:00Z', items: [line({ quantityExpected: 240, quantityReceived: 0, quantityHeld: 0, quantityFailed: 0 })] }),
    ship({ id: 'F', status: 'IN_TRANSIT', type: 'FBA', items: [line({ quantityExpected: 5, quantityReceived: 0 })] }),
  ]

  it('here now, then on the way, oldest ETA first; old FBA sends left out; units still to come summed', () => {
    const rows = deskRows(list, now)
    expect(rows.here.map((r) => r.shipment.id)).toEqual(['A', 'B'])
    expect(rows.onTheWay.map((r) => r.shipment.id)).toEqual(['C'])
    expect(dockUnits(rows)).toEqual({ here: 154, onTheWay: 240 })
    expect(rows.here[0].sub).toBe('Receiving · 5 d late · DDT-1 · 1 line · 2 on hold · 1 failed')
    expect(rows.here[1].sub).toMatch(/^Arrived today \d\d:\d\d · not started · DDT-1 · 1 line$/)
    expect(qcLeader(rows)).toEqual({ name: 'PO-2026-0412', units: 3 })
  })
})

describe('the desk, urgent first (X07)', () => {
  const now = Date.parse('2026-12-14T10:42:00Z')
  const out = { out: 1, critical: 0, skus: [{ productId: 'p1', sku: 'GALE-JKT-BLK-L', level: 'OUT' as const }] }
  const crit = { out: 0, critical: 2, skus: [] }
  const list: ReceiveShipment[] = [
    ship({ id: 'A', status: 'RECEIVING', expectedAt: '2026-12-09T00:00:00Z', items: [line({ quantityExpected: 60, quantityReceived: 56 })] }),
    ship({ id: 'B', status: 'ARRIVED', expectedAt: '2026-12-14T00:00:00Z', urgentSkus: crit, items: [line({ quantityExpected: 150, quantityReceived: 0 })] }),
    ship({ id: 'D', status: 'ARRIVED', expectedAt: '2026-12-15T00:00:00Z', urgentSkus: out, items: [line({ quantityExpected: 10, quantityReceived: 0 })] }),
    ship({ id: 'C', status: 'IN_TRANSIT', expectedAt: '2026-12-17T00:00:00Z', items: [line({ quantityExpected: 240, quantityReceived: 0 })] }),
    ship({ id: 'E', status: 'IN_TRANSIT', expectedAt: '2026-12-20T00:00:00Z', urgentSkus: crit, items: [line({ quantityExpected: 5, quantityReceived: 0 })] }),
  ]

  it('each group sorts Out, then Critical, then oldest ETA; the order words say so', () => {
    const rows = deskRows(list, now)
    expect(rows.here.map((r) => r.shipment.id)).toEqual(['D', 'B', 'A'])
    expect(rows.onTheWay.map((r) => r.shipment.id)).toEqual(['E', 'C'])
    expect(rows.here[0].urgent).toEqual(out)
    expect(deskOrderWords(rows)).toBe('Urgent first, then oldest expected')
    expect(deskOrderWords(deskRows(list.map((s) => ({ ...s, urgentSkus: null })), now))).toBe('Oldest expected first')
  })
})

describe('too many of one size, none of another', () => {
  const mixed = () => ship({ items: [
    line({ id: 'D', quantityExpected: 10, quantityReceived: 20, quantityPassed: 20, quantityHeld: 0, quantityFailed: 0 }),
    line({ id: 'E', quantityExpected: 10, quantityReceived: 0, quantityPassed: 0, quantityHeld: 0, quantityFailed: 0 }),
  ] })
  it('the bar and the words say 10 of 20 are in, 10 too many and 10 still to go', () => {
    const t = shipmentTotals(mixed())
    expect([t.received, t.over, t.toGo, inOfExpected(t)]).toEqual([20, 10, 10, 10])
    expect(totalsWords(t)).toBe('10 of 20 units · 10 too many · 10 to go')
    const d = doneSummary(mixed())
    expect([d.received, d.expected, d.receivedWords, d.intoStock, d.toGoWords]).toEqual([10, 20, '50 % · 10 too many', 20, '1 line'])
  })
})

describe('done (I43)', () => {
  it('received, into stock, in QC, still to come; close short waits while units sit in QC', () => {
    const d = doneSummary(ship({ items: [line(), line({ id: 'S', quantityExpected: 8, quantityReceived: 8, quantityPassed: 8, quantityHeld: 0, quantityFailed: 0 })] }))
    expect([d.name, d.received, d.expected, d.percent, d.intoStock, d.stockWords, d.qc, d.qcWords, d.toGo, d.toGoWords])
      .toEqual(['PO-2026-0412', 18, 20, 90, 15, '+15 at IT-MAIN', 3, '2 on hold · 1 failed', 2, '1 line'])
    expect(d.lines.map((l) => l.left.words)).toEqual(['2 to go', 'All in'])
    expect(d.closeShortWait).toBe('Close short waits: pass or scrap the 3 units in Quality check first.')
  })
})
