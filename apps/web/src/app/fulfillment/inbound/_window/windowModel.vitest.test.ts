import { describe, expect, it } from 'vitest'
import {
  arrivalWords, canReceive, conflictWords, costOf, headerOf, heroOf, lineNext, liveReceiptWords, loadStateOf, lotOf,
  NO_NOTES, expectedEditCloses, milestonesOf, notesOn, receiptCount, receiptRows, receivingSheetHtml, refusalWords, undoBody, undoOf,
  unitsOf, windowTab, type WindowLine, type WindowReceipt, type WindowShipment,
} from './windowModel'

// 14 Dec 2026, 10:45 in Rome.
const NOW = Date.parse('2026-12-14T09:45:00.000Z')

const rc = (id: string, item: string, quantity: number, qcStatus: string, at: string, more: Partial<WindowReceipt> = {}): WindowReceipt => ({
  id, inboundShipmentItemId: item, quantity, qcStatus, receivedAt: at, receivedBy: 'Luca Bianchi', lotNumber: 'L26-1107', binCode: 'A-02-1', ...more,
})

const line = (id: string, sku: string, expected: number, received: number, split: [number, number, number, number], receipts: WindowReceipt[], more: Partial<WindowLine> = {}): WindowLine => ({
  id, sku, quantityExpected: expected, quantityReceived: received,
  quantityPassed: split[0], quantityHeld: split[1], quantityFailed: split[2], quantityScrapped: split[3],
  unitCostCents: 4615, lotNumber: 'L26-1107', expiryDate: null,
  product: { title: 'GALE Touring Jacket', variant: `Black · ${sku.split('-').pop()}`, thumbnailUrl: null },
  receipts, ...more,
})

/** PO-2026-0412 as the isr2 seed reads it (6 lines, 9 receipts, 56 of 60). */
function po0412(): WindowShipment {
  return {
    id: 'ship_0412', type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: 'Expected from PO-2026-0412', version: 5,
    expectedAt: '2026-12-04T23:00:00.000Z', arrivedAt: '2026-12-09T08:31:00.000Z', closedAt: null,
    carrierCode: 'DHL', trackingNumber: 'JD014600005972', trackingUrl: null, currencyCode: 'USD', exchangeRate: '0.921',
    createdAt: '2026-11-21T09:00:00.000Z', updatedAt: '2026-12-14T09:41:00.000Z', deletedAt: null,
    warehouse: { code: 'IT-MAIN', name: 'Main' }, purchaseOrderId: 'po_0412',
    purchaseOrder: { id: 'po_0412', poNumber: 'PO-2026-0412', supplierId: 'sup_d', submittedAt: '2026-11-21T09:00:00.000Z', supplierConfirmedDeliveryDate: null },
    history: [
      { id: 'h5', action: 'status', before: { status: 'ARRIVED' }, after: { status: 'PARTIALLY_RECEIVED' }, at: '2026-12-09T08:31:00.000Z' },
      { id: 'h4', action: 'status', before: { status: 'SUBMITTED' }, after: { status: 'ARRIVED' }, at: '2026-12-09T08:31:00.000Z' },
      { id: 'h1', action: 'status', before: { status: 'DRAFT' }, after: { status: 'SUBMITTED' }, at: '2026-11-21T09:00:00.000Z' },
    ],
    items: [
      line('l1', 'GALE-JKT-BLK-S', 8, 8, [8, 0, 0, 0], [rc('r1', 'l1', 8, 'PASS', '2026-12-09T08:31:00.000Z')]),
      line('l2', 'GALE-JKT-BLK-M', 12, 12, [9, 3, 0, 0], [rc('r3', 'l2', 3, 'HOLD', '2026-12-09T08:45:00.000Z', { qcNotes: 'zips stiff' }), rc('r2', 'l2', 9, 'PASS', '2026-12-09T08:44:00.000Z')]),
      line('l3', 'GALE-JKT-BLK-L', 12, 10, [7, 2, 1, 0], [
        rc('r5', 'l3', 2, 'HOLD', '2026-12-09T09:03:00.000Z'), rc('r6', 'l3', 1, 'FAIL', '2026-12-09T09:03:00.000Z'), rc('r4', 'l3', 7, 'PASS', '2026-12-09T09:02:00.000Z'),
      ]),
      line('l4', 'GALE-JKT-BLK-XL', 8, 6, [6, 0, 0, 0], [rc('r7', 'l4', 6, 'PASS', '2026-12-14T09:41:00.000Z', { binCode: 'A-02-4', stockMovementId: 'mov_88190' })]),
      line('l5', 'XAVIA-GLV-RED-L', 10, 10, [10, 0, 0, 0], [rc('r8', 'l5', 10, 'PASS', '2026-12-09T09:20:00.000Z', { receivedBy: 'Sara Conti' })], { unitCostCents: 1216, lotNumber: 'L26-0988' }),
      line('l6', 'AIREON-HLM-WHT-58', 10, 10, [10, 0, 0, 0], [rc('r9', 'l6', 10, 'PASS', '2026-12-09T09:31:00.000Z', { receivedBy: 'Sara Conti' })], { unitCostCents: 7383, lotNumber: 'AH-5812', expiryDate: '2031-12-31T00:00:00.000Z' }),
    ],
  }
}

/** PO-2026-0398 / DRG-INV-88120, in transit with DHL, 3 days late (I12b). */
function inTransit(): WindowShipment {
  return {
    ...po0412(), id: 'ship_0398', status: 'IN_TRANSIT', reference: 'DRG-INV-88120', asnNumber: 'ASN-77188', arrivedAt: null,
    expectedAt: '2026-12-10T23:00:00.000Z',
    purchaseOrder: { poNumber: 'PO-2026-0398', supplierId: 'sup_d', submittedAt: '2026-11-26T09:00:00.000Z', supplierConfirmedDeliveryDate: '2026-12-10T23:00:00.000Z' },
    history: [{ id: 'h9', action: 'status', before: { status: 'SUBMITTED' }, after: { status: 'IN_TRANSIT' }, at: '2026-12-03T09:00:00.000Z' }],
    items: ['L', 'M', 'XL'].map((sz, i) => line(`t${i}`, `GALE-JKT-BLK-${sz}`, 100, 0, [0, 0, 0, 0], [], { lotNumber: null })),
  }
}

describe('tabs and header', () => {
  it('opens the tab the address names, else Lines; an old FBA shipment has only Lines and History', () => {
    expect(windowTab('receipts')).toBe('receipts')
    expect(windowTab('RECEIPTS')).toBe('receipts')
    expect(windowTab('problems')).toBe('problems')
    expect(windowTab('History')).toBe('history')
    expect(windowTab('nope')).toBe('lines')
    expect(windowTab(null)).toBe('lines')
    expect(windowTab('costs', { type: 'FBA' })).toBe('lines')
    expect(windowTab('history', { type: 'FBA' })).toBe('history')
  })

  it('names a shipment with no reference of its own by its PO (I12)', () => {
    const h = headerOf(po0412(), 'Dongguan Riders Gear Co.', NOW)
    expect(h.title).toBe('PO-2026-0412')
    expect(h.subtitle).toBe('Dongguan Riders Gear Co. → IT-MAIN · 6 lines · 60 units')
    expect(h.tags.map((t) => t.word)).toEqual(['Supplier', 'Part received', 'Arrived 4 d after ETA'])
    expect(h.poNumber).toBe('PO-2026-0412')
  })

  it('names a shipment on the way by the supplier reference, the PO leading the line (I12b)', () => {
    const h = headerOf(inTransit(), 'Dongguan Riders Gear Co.', NOW)
    expect(h.title).toBe('DRG-INV-88120')
    expect(h.subtitle).toBe('PO-2026-0398 · Dongguan Riders Gear Co. → IT-MAIN · 3 lines · 300 units')
    expect(h.tags.map((t) => t.word)).toEqual(['Supplier', 'In transit'])
  })

  it('says how the arrival stood to the ETA', () => {
    expect(arrivalWords({ expectedAt: '2026-12-04T23:00:00Z', arrivedAt: '2026-12-09T08:31:00Z' })).toBe('Arrived 4 d after ETA')
    expect(arrivalWords({ expectedAt: '2026-12-09T23:00:00Z', arrivedAt: '2026-12-08T08:31:00Z' })).toBe('Arrived 2 d early')
    expect(arrivalWords({ expectedAt: '2026-12-08T23:00:00Z', arrivedAt: '2026-12-09T08:31:00Z' })).toBe('Arrived on time')
    expect(arrivalWords({ expectedAt: null, arrivedAt: '2026-12-09T08:31:00Z' })).toBeNull()
  })
})

describe('units and the next step', () => {
  it('splits the units as the board does: 50 good, 5 held, 1 failed, 4 not here of 60', () => {
    const u = unitsOf(po0412())
    expect(u).toMatchObject({ expected: 60, received: 56, good: 50, held: 5, failed: 1, scrapped: 0, notHere: 4, toDecide: 6 })
    expect(u.pct(50)).toBe('83 %')
    expect(u.pct(4)).toBe('7 %')
  })

  it('asks for the quality decision first, the rest after (I12)', () => {
    const h = heroOf(po0412(), NOW)
    expect(h.title).toBe('6 units wait for a quality decision · 4 units not here yet')
    expect(h.desc).toBe('Received 56 of 60 since 9 Dec. Pass or scrap the held and failed units; then receive the rest or close it short.')
    expect(h.action).toEqual({ kind: 'qc', label: 'Decide 6 in Quality check' })
    expect(h.tone).toBe('warning')
  })

  it('says a late shipment once, with Mark arrived (I12b)', () => {
    const h = heroOf(inTransit(), NOW)
    expect(h.tone).toBe('danger')
    expect(h.title).toBe('3 days late · in transit with DHL Express')
    expect(h.desc).toMatch(/^The supplier confirmed Fri 11 Dec\. When it is at the door, mark it arrived or just start receiving\.$/)
    expect(h.action).toEqual({ kind: 'arrive', label: 'Mark arrived' })
  })

  it('offers Receive when only units are missing, and nothing when all is in and decided', () => {
    const s = po0412()
    s.items = s.items.map((l) => ({ ...l, quantityHeld: 0, quantityFailed: 0 }))
    expect(heroOf(s, NOW).action).toEqual({ kind: 'receive', label: 'Receive' })
    s.items = s.items.map((l) => ({ ...l, quantityReceived: l.quantityExpected }))
    expect(heroOf(s, NOW)).toMatchObject({ tone: 'success', title: 'Everything is here', action: null })
  })

  it('keeps trashed, cancelled and old shipments read only', () => {
    expect(heroOf({ ...po0412(), deletedAt: '2026-12-10T00:00:00Z' }, NOW).action).toBeNull()
    // A draft made by hand has no purchase order to send: its way on is a button here ("Send its purchase order" led nowhere).
    const draft = { ...po0412(), status: 'DRAFT', items: po0412().items.map((l) => ({ ...l, quantityReceived: 0, quantityHeld: 0, quantityFailed: 0, quantityScrapped: 0 })) }
    expect(heroOf({ ...draft, purchaseOrder: null }, NOW)).toMatchObject({ title: 'Draft: its units are not expected yet', action: { kind: 'expect', label: 'Mark as expected' } })
    expect(heroOf(draft, NOW)).toMatchObject({ title: 'Draft: not sent to the supplier yet', action: null })
    expect(milestonesOf({ ...draft, purchaseOrder: null }, NOW)[0].note).toBe('Draft')
    expect(heroOf({ ...po0412(), status: 'CANCELLED' }, NOW).title).toBe('Cancelled')
    expect(heroOf({ ...po0412(), type: 'FBA' }, NOW).title).toBe('Old FBA shipment: read only')
    expect(canReceive({ ...po0412(), status: 'CLOSED' })).toBe(false)
    expect(canReceive(po0412())).toBe(true)
  })

  it('draws the milestones Expected → In transit → Receiving → Quality check → Done', () => {
    const m = milestonesOf(po0412(), NOW)
    expect(m.map((x) => [x.label, x.state])).toEqual([
      ['Expected', 'done'], ['In transit', 'done'], ['Receiving', 'current'], ['Quality check', 'todo'], ['Done', 'todo'],
    ])
    expect(m[0].note).toBe('PO sent 21 Nov')
    expect(m[1].note).toBe('Not marked')
    expect(m[2].note).toBe('Arrived 9 Dec 09:31\n56 of 60 · 5 d')
    expect(m[2].since).toBeUndefined()
    expect(m[3].note).toBe('6 units to decide')
  })

  it('marks the late transit step (I12b)', () => {
    const m = milestonesOf(inTransit(), NOW)
    expect(m[1]).toMatchObject({ state: 'current', note: 'Shipped 3 Dec · DHL Express', late: '3 d past ETA', since: '11 d' })
    expect(m[2].note).toBe('ETA Fri 11 Dec')
  })
})

describe('the Lines table', () => {
  it('Next: Decide n for held + failed, Receive n for units not here, Done', () => {
    const [l1, l2, l3, l4] = po0412().items
    expect(lineNext(l1)).toEqual({ kind: 'done' })
    expect(lineNext(l2)).toEqual({ kind: 'decide', n: 3 })
    expect(lineNext(l3)).toEqual({ kind: 'decide', n: 3 })
    expect(lineNext(l4)).toEqual({ kind: 'receive', n: 2 })
    expect(lineNext(l4, false)).toEqual({ kind: 'none' })
  })

  it('shows the unit cost in EUR at the shipment rate, with the PO currency beside it', () => {
    expect(costOf({ unitCostCents: 4615 }, { currencyCode: 'USD', exchangeRate: '0.921' })).toEqual({ main: '€42.50', original: '($46.15)', note: 'PO in USD · rate 0.9210' })
    expect(costOf({ unitCostCents: 4250 }, { currencyCode: 'EUR', exchangeRate: null })).toEqual({ main: '€42.50', original: null, note: null })
    expect(costOf({ unitCostCents: 4615 }, { currencyCode: 'USD', exchangeRate: null }).note).toBe('PO in USD · no rate')
    expect(costOf({ unitCostCents: null }, { currencyCode: 'USD', exchangeRate: '0.9' }).main).toBe('No cost')
  })

  it('words the lot and its expiry', () => {
    expect(lotOf({ lotNumber: 'AH-5812', expiryDate: '2031-12-31T00:00:00.000Z' })).toEqual({ lot: 'AH-5812', expiry: 'Expires 31 Dec 2031' })
    expect(lotOf({ lotNumber: 'L26-1107', expiryDate: null })).toEqual({ lot: 'L26-1107', expiry: 'No expiry' })
    expect(lotOf({ lotNumber: null, expiryDate: null })).toEqual({ lot: null, expiry: 'No lot yet' })
  })
})

describe('the Receipts table and Undo', () => {
  it('lists the 9 receipts newest first, with QC bucket and stock movement', () => {
    const s = po0412()
    expect(receiptCount(s)).toBe(9)
    const rows = receiptRows(s, NOW)
    expect(rows).toHaveLength(9)
    expect(rows[0]).toMatchObject({ when: 'Today 10:41', who: 'Luca Bianchi', sku: 'GALE-JKT-BLK-XL', qty: '+6', bucket: 'good', bin: 'A-02-4', movement: { kind: 'link', id: 'mov_88190' } })
    const failed = rows.find((r) => r.bucket === 'failed')
    expect(failed?.movement).toEqual({ kind: 'words', words: 'Not in stock' })
    expect(rows.find((r) => r.id === 'r3')?.note).toBe('zips stiff')
    expect(rows[rows.length - 1].id).toBe('r1')
  })

  it('names the person of a receipt: the name the server sends, never the stored id', () => {
    const s = po0412()
    const id = 'smoke_f7254710-f152-4c11-833b-b62d440655bc'
    s.items = [{ ...s.items[3], receipts: [{ ...rc('r7', 'l4', 6, 'PASS', '2026-12-14T09:41:00.000Z'), receivedBy: id, receivedByName: 'Luca Bianchi' }] }]
    expect(receiptRows(s, NOW)[0].who).toBe('Luca Bianchi')
    expect(undoOf(s, NOW)?.words).toContain('Luca Bianchi')
    expect(liveReceiptWords({ ...s, items: [{ ...s.items[0], receipts: [] }] }, s)).toMatch(/^Luca Bianchi received 6 /)
    s.items[0].receipts![0].receivedByName = null
    expect(receiptRows(s, NOW)[0].who).toBe('A Nexus user')
  })

  it('undoes the newest receipt as a lower total from the total the screen saw', () => {
    const u = undoOf(po0412(), NOW)
    expect(u?.held).toBeNull()
    expect(u?.after).toBe(0)
    expect(u?.words).toBe('Today 10:41 · Luca Bianchi · GALE-JKT-BLK-XL +6 good')
    expect(undoBody(u!).items[0]).toMatchObject({ itemId: 'l4', quantityReceived: 0, expectedReceived: 6, qcStatus: 'PASS', idempotencyKey: 'undo:r7' })
  })

  it('undoes a save that was split into good, held and failed in one press: good first, then the rest, as running totals', () => {
    const s = po0412()
    s.items = [{ ...s.items[3], quantityExpected: 12, quantityReceived: 8, quantityHeld: 2, quantityFailed: 1, quantityScrapped: 0, receipts: [
      { ...rc('p0', 'l4', 1, 'PASS', '2026-12-14T09:00:00.000Z'), idempotencyKey: 'rcv-0:pass' },
      { ...rc('p1', 'l4', 4, 'PASS', '2026-12-14T09:44:00.000Z'), idempotencyKey: 'rcv-1:pass' },
      { ...rc('p2', 'l4', 2, 'HOLD', '2026-12-14T09:44:00.050Z'), idempotencyKey: 'rcv-1:hold' },
      { ...rc('p3', 'l4', 1, 'FAIL', '2026-12-14T09:44:00.090Z'), idempotencyKey: 'rcv-1:fail' },
    ] }]
    const u = undoOf(s, NOW)!
    expect(u.held).toBeNull()
    expect(u.after).toBe(1)
    expect(u.words).toMatch(/ \+4 good · 2 held · 1 failed$/)
    expect(undoBody(u).items).toMatchObject([
      { expectedReceived: 8, quantityReceived: 4, qcStatus: 'PASS', idempotencyKey: 'undo:p1' },
      { expectedReceived: 4, quantityReceived: 2, qcStatus: 'HOLD', idempotencyKey: 'undo:p2' },
      { expectedReceived: 2, quantityReceived: 1, qcStatus: 'FAIL', idempotencyKey: 'undo:p3' },
    ])
    // One held unit was decided meanwhile: nothing is undone, and it says why.
    s.items[0].quantityHeld = 1
    expect(undoOf(s, NOW)?.held).toBe('Only 1 of these units are still held: decide them in Quality check.')
  })

  it('after one Undo the save before it can be undone too, until none is left', () => {
    const s = po0412()
    const first = rc('a1', 'l4', 5, 'PASS', '2026-12-14T09:00:00.000Z')
    const second = rc('a2', 'l4', 5, 'PASS', '2026-12-14T09:10:00.000Z')
    const back = (id: string, at: string) => ({ ...rc(`x-${id}`, 'l4', -5, 'PASS', at), idempotencyKey: `undo:${id}` })
    const on = (quantityReceived: number, receipts: WindowReceipt[]) => { s.items = [{ ...s.items[0], id: 'l4', quantityExpected: 10, quantityReceived, receipts }]; return undoOf(s, NOW) }
    expect(on(10, [first, second])?.receipt.id).toBe('a2')
    const next = on(5, [first, second, back('a2', '2026-12-14T09:20:00.000Z')])
    expect([next?.receipt.id, next?.held, next?.after]).toEqual(['a1', null, 0])
    expect(undoBody(next!).items).toMatchObject([{ expectedReceived: 5, quantityReceived: 0, idempotencyKey: 'undo:a1' }])
    expect(on(0, [first, second, back('a2', '2026-12-14T09:20:00.000Z'), back('a1', '2026-12-14T09:21:00.000Z')])).toBeNull()
  })

  it('holds the undo of a correction and of a closed shipment', () => {
    const c = po0412()
    c.items[3].receipts = [rc('rx', 'l4', -6, 'PASS', '2026-12-14T09:44:00.000Z')]
    expect(undoOf(c, NOW)?.held).toBe('The last receipt is already a correction.')
    expect(undoOf({ ...po0412(), status: 'CLOSED' }, NOW)?.held).toBe("Closed shipments can't be changed.")
    expect(undoOf({ ...po0412(), items: [] }, NOW)).toBeNull()
  })
})

describe('I19 states and words', () => {
  it('reads 404 as not here, 401/403 as no permission, the rest as failed', () => {
    expect(loadStateOf(404)).toBe('not-found')
    expect(loadStateOf(403)).toBe('no-access')
    expect(loadStateOf(401)).toBe('no-access')
    expect(loadStateOf(503)).toBe('failed')
    expect(loadStateOf(null)).toBe('failed')
  })

  it('words a moved line on receive, and keeps other 409s in the server words', () => {
    expect(conflictWords({ conflicts: [{ itemId: 'l4', sku: 'GALE-JKT-BLK-XL', quantityReceived: 6 }] }, 2))
      .toBe('GALE-JKT-BLK-XL now shows 6 received. Nothing was booked for it; the other lines were booked.')
    expect(conflictWords({ conflicts: [{ sku: 'A', quantityReceived: 1 }, { sku: 'B', quantityReceived: 2 }] }, 2))
      .toBe('A now shows 1 received, B now shows 2 received. Nothing was booked for them.')
    expect(conflictWords({ error: 'This shipment changed since you opened it.' }, 1)).toBe('This shipment changed since you opened it.')
  })

  it('says refused codes in words', () => {
    expect(refusalWords({ code: 'IN_BIN', error: 'x' }, 409)).toBe('In Trash. Restore it first.')
    expect(refusalWords({ code: 'NOT_EDITABLE' }, 409)).toBe("Closed shipments can't be edited.")
    expect(refusalWords({ code: 'QC_OPEN', error: 'Decide the held or failed units first: GALE-JKT-BLK-M' }, 409)).toBe('Decide the held or failed units first: GALE-JKT-BLK-M')
    expect(refusalWords({ error: 'Invalid transition' }, 409)).toBe('Invalid transition')
    expect(refusalWords(null, 500)).toBe('Nexus answered 500.')
  })

  it('names a receipt that came in while the window was open', () => {
    const before = po0412()
    const after = po0412()
    after.items[3].receipts = [rc('r10', 'l4', 2, 'PASS', '2026-12-14T09:50:00.000Z', { receivedBy: 'Sara Conti' }), ...(after.items[3].receipts ?? [])]
    expect(liveReceiptWords(before, after)).toBe('Sara Conti received 2 × GALE-JKT-BLK-XL at 10:50')
    expect(liveReceiptWords(before, before)).toBeNull()
  })

  it('prints a receiving sheet with every line and escapes the words', () => {
    const s = po0412()
    s.items[0] = { ...s.items[0], product: { title: 'A <b>', variant: null, thumbnailUrl: null } }
    const html = receivingSheetHtml(s, headerOf(s, 'Dongguan', NOW), NOW)
    expect(html).toContain('Receiving sheet · PO-2026-0412')
    expect(html).toContain('A &lt;b&gt;')
    expect(html.match(/<tr>/g)).toHaveLength(7)
  })
})

describe('window notes and the Expected pencil after a 409', () => {
  const saved = { tone: 'success' as const, title: 'GALE-JKT-BLK-XL now expects 6', desc: 'It was 7.' }
  it('a 409 shows only the server sentence, not the older save note beside it', () => {
    const afterSave = notesOn(NO_NOTES, { type: 'flash', flash: saved })
    const stale = notesOn(notesOn(afterSave, { type: 'write' }), { type: 'conflict', sentence: 'This shipment changed since you opened it.' })
    expect(stale).toEqual({ flash: null, conflict: 'This shipment changed since you opened it.' })
  })
  it('"Load the new numbers" clears the banner and any old note; a second stale save shows the banner again', () => {
    const shown = { flash: saved, conflict: 'This shipment changed since you opened it.' }
    const reloaded = notesOn(shown, { type: 'reload' })
    expect(reloaded).toEqual(NO_NOTES)
    const again = notesOn(notesOn(reloaded, { type: 'write' }), { type: 'conflict', sentence: 'Changed again.' })
    expect(again.conflict).toBe('Changed again.')
  })
  it('a write clears the last answer; dismiss clears only the note', () => {
    expect(notesOn({ flash: saved, conflict: 'x' }, { type: 'write' })).toEqual(NO_NOTES)
    expect(notesOn({ flash: saved, conflict: 'x' }, { type: 'dismiss' })).toEqual({ flash: null, conflict: 'x' })
  })
  it('the pencil closes after a save and after a 409 (no stale draft over the new numbers), stays open on a refusal', () => {
    expect(expectedEditCloses('saved')).toBe(true)
    expect(expectedEditCloses('conflict')).toBe(true)
    expect(expectedEditCloses('refused')).toBe(false)
  })
})
