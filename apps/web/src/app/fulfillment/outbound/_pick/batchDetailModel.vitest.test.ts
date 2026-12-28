import { describe, expect, it } from 'vitest'
import {
  buyLabelsWords, labelsToBuy,
  BATCH_EDIT_PERMISSION, BATCH_NAV_LABELS, NOTHING_TO_MARK, STALE_TITLE, UNSURE_WRITE_WORDS, batchHead, batchWriteHeld,
  cancelWords, cancelledWords, doneWords, isLiveBatch, keepShapes, markBatchLabel, orderCardWords, parseBatchParam,
  batchAsks, pickedResult, pileApartWords, pileLines, pileTickWords, shapeAsks, shapeCountWords, shapeGroups, shapeSubtitle, shapeView, skipWords, staleWords,
  viewOfMode, withBatch, writeOutcome,
  type BatchDetailAnswer,
} from './batchDetailModel'
import type { PickBatchRow } from './batchModel'
import { liveTicks, lineStamp, type PickListAnswer, type PickShipment } from './pickModel'
import {
  ALL_HELD, NOTES_MAX, PICKERS_FAILED, PICKERS_READING, batchPrintSheet, heldBanner, heldOrders, holdNote, markHeldWords, notesBody,
  notesLostWords, notesView, pickerReadOutcome, pickerView, printHeld, settleNotesDraft, type BatchShipment,
} from './batchDetailModel'
import {
  REREAD_WORDS, SHAPES_REREAD_WORDS, freezeShape, frozenStartWarehouse, openWithFrozen, settleFrozen, shapeKeyFor, shapesUndecided, thawShape, batchIntent, frozenShapeOutcome, modeChoice, modeNote, releaseAfter, shapeKeyName, shapeStartWarehouse,
} from './batchDetailModel'

function ship(id: string, orderRef: string, items: Array<[sku: string, qty: number, bin: string | null]>, extra: Partial<PickShipment> = {}): PickShipment {
  return {
    shipmentId: id, status: 'READY_TO_PICK', orderId: `o-${id}`, orderRef, orderChannel: 'AMAZON', customerName: 'Giulia Ferri',
    marketplace: 'IT', createdAt: '2026-12-09T08:00:00Z', carrierCode: 'POSTE', itemCount: items.length,
    totalUnits: items.reduce((a, i) => a + i[1], 0),
    items: items.map(([sku, quantity, bin], i) => ({
      shipmentItemId: `${id}-${i}`, productId: `p-${sku}`, sku, productName: `${sku} name`, variant: 'L', quantity,
      location: bin ? { locationCode: 'IT-MAIN', binCode: bin, onHand: 9, available: 9 } : null,
    })),
    ...extra,
  }
}

const batch: PickBatchRow = {
  id: 'b1', code: 'PL-0912', warehouseId: 'wh', warehouse: { id: 'wh', code: 'IT-MAIN', name: 'Riccione' }, status: 'OPEN', mode: 'PILE',
  assignedToUserId: null, assignedToName: null, startedAt: null, pickedAt: null, cancelledAt: null, notes: 'Morning wave', version: 3,
  createdAt: '2026-12-10T08:30:00Z', shipments: 3, units: 5,
}

const answer: BatchDetailAnswer = {
  batch,
  orders: [
    ship('s1', '402-1', [['GLV-RED-S', 1, 'B-01-4']]),
    ship('s2', '#4471', [['GLV-RED-S', 2, 'B-01-4'], ['JKT-BLK-M', 1, 'A-03-1']], { orderChannel: 'SHOPIFY', marketplace: null }),
    ship('s3', '13-119', [['BOOT-43', 1, null]], { status: 'PICKED', orderChannel: 'EBAY' }),
  ],
}

describe('the address', () => {
  it('reads and writes ?batch= and keeps every other key', () => {
    expect(parseBatchParam('?status=batches&batch=b1')).toBe('b1')
    expect(parseBatchParam('status=batches&batch=%20')).toBeNull()
    expect(withBatch('status=batches&order=o1', 'b2')).toBe('status=batches&order=o1&batch=b2')
    expect(withBatch('?status=batches&batch=b1', null)).toBe('status=batches')
  })
})

describe('the batch view', () => {
  it('names the J / K group as the board does, not the DS default plural ("batchs")', () => {
    expect(BATCH_NAV_LABELS.moveBetween()).toBe('Move between open batches')
  })

  it('the Pile is the To pick walk over the shipments still to pick: units summed per bin · SKU, bin order; picked ones left out', () => {
    const lines = pileLines(answer)
    // s3 is already PICKED: not in a live batch's walk, said apart.
    expect(lines.map((l) => [l.bin, l.sku, l.quantity])).toEqual([['A-03-1', 'JKT-BLK-M', 1], ['B-01-4', 'GLV-RED-S', 3]])
    expect(lines[1]!.shipments.map((x) => x.orderRef)).toEqual(['402-1', '#4471'])
    expect(pileApartWords(answer)).toBe('1 unit already picked is not in this walk.')
    expect(pileLines(null)).toEqual([])
    // A closed batch keeps every shipment it had, as a record; nothing is said apart.
    const closed = { ...answer, batch: { ...batch, status: 'PICKED' as const } }
    expect(pileLines(closed).map((l) => [l.bin, l.sku, l.quantity])).toEqual([['A-03-1', 'JKT-BLK-M', 1], ['B-01-4', 'GLV-RED-S', 3], [null, 'BOOT-43', 1]])
    expect(pileApartWords(closed)).toBeNull()
  })

  it('a held shipment is not in the walk nor on the printed pile; its quantity is said apart (FOLLOW-UP B 1)', () => {
    const withHeld: BatchDetailAnswer = { ...answer, orders: answer.orders.map((o) => o.shipmentId === 's2' ? { ...o, held: true, heldReason: 'Address check' } : o) }
    expect(pileLines(withHeld).map((l) => [l.sku, l.quantity])).toEqual([['GLV-RED-S', 1]])
    expect(pileApartWords(withHeld)).toBe('3 units on hold and 1 unit already picked are not in this walk.')
    const sheet = batchPrintSheet(withHeld, 'pile', 'now')
    expect(sheet.pile!.map((l) => [l.sku, l.qty])).toEqual([['GLV-RED-S', 1]])
    expect(sheet.held).toEqual(['#4471 · 3 units — Hold note: Address check'])
    expect(sheet.apart).toBe('3 units on hold and 1 unit already picked are not in this walk.')
    expect(batchPrintSheet(withHeld, 'order', 'now').apart).toBeNull()
  })

  it('a Pile tick does not survive a re-read that changes its row (another shipment joined it)', () => {
    const lines = pileLines(answer)
    const glv = lines[1]!
    const stamps = new Map([[glv.key, lineStamp(glv)]])
    expect(liveTicks(stamps, lines).has(glv.key)).toBe(true)
    const grown = pileLines({ ...answer, orders: [...answer.orders, ship('s4', '999', [['GLV-RED-S', 1, 'B-01-4']])] })
    expect(liveTicks(stamps, grown).has(glv.key)).toBe(false)
  })

  it('head: title, sub, status, what Mark picked would move, the phone header', () => {
    expect(batchHead(answer)).toEqual({
      title: 'Batch PL-0912', subtitle: 'IT-MAIN · Pick to pile · 3 shipments · 5 units', status: { label: 'Open', tone: 'info' },
      live: true, open: true, pickable: 2, held: 0, movable: 2, phoneTitle: 'Pick to pile · Nobody yet',
      pills: { warehouse: 'IT-MAIN', mode: 'Pick to pile', size: '3 shipments · 5 units' },
    })
    expect(batchHead({ ...answer, batch: { ...batch, status: 'PICKING', mode: 'ORDER', assignedToName: 'Marco R.' } })).toMatchObject({ open: false, live: true, phoneTitle: 'Pick by order · Marco R.' })
    expect(isLiveBatch('PICKED')).toBe(false)
    expect(viewOfMode('ORDER')).toBe('order')
    expect(viewOfMode('PILE')).toBe('pile')
  })

  it('words: done banners, Mark label, held reasons, the pile footer, a card line', () => {
    expect(doneWords('OPEN')).toBeNull()
    expect(doneWords('PICKED')).toBe('This batch is picked. Its shipments wait on Pack.')
    expect(doneWords('CANCELLED')).toBe('This batch was cancelled. Its shipments went back to To pick.')
    expect(markBatchLabel(1)).toBe('Mark 1 shipment picked')
    expect(markBatchLabel(4)).toBe('Mark 4 shipments picked')
    expect(batchWriteHeld({ canAdjust: false, busy: null })).toBe(BATCH_EDIT_PERMISSION)
    expect(BATCH_EDIT_PERMISSION).toBe('You need the Adjust inventory permission to change a pick batch.')
    expect(batchWriteHeld({ canAdjust: true, busy: 'Saving…' })).toBe('Saving…')
    expect(batchWriteHeld({ canAdjust: true, busy: null }, true)).toBe(NOTHING_TO_MARK)
    expect(batchWriteHeld({ canAdjust: true, busy: null }, false)).toBeUndefined()
    expect(pileTickWords(2, 5)).toBe('2 of 5 rows ticked on this screen (ticks are a walking aid, not saved)')
    expect(orderCardWords(answer.orders[1]!)).toBe('Shopify · Giulia Ferri · 3 units')
  })
})

describe('cancel asks first', () => {
  it('names the batch, what goes back, every shipment', () => {
    const allOpen = { ...answer, orders: answer.orders.slice(0, 2) }
    expect(cancelWords(allOpen)).toEqual({
      title: 'Cancel batch PL-0912?',
      subtitle: 'Its 2 shipments go back to To pick. Nothing is picked or moved.',
      lines: ['402-1 · Amazon IT', '#4471 · Shopify'],
      aside: 'A cancelled batch stays in the list as Cancelled. Its shipments can join a new batch.',
    })
    expect(cancelWords(answer).subtitle).toBe('Its 2 shipments not picked yet go back to To pick; the picked one stays picked. Nothing is moved.')
    expect(cancelledWords('PL-0912', 2)).toBe('PL-0912 cancelled · 2 shipments back on To pick')
  })
})

describe('Mark batch picked: the answer (O-14e)', () => {
  it('all moved → one success line', () => {
    expect(pickedResult('PL-0912', 4, [], answer.orders)).toEqual({ tone: 'success', title: 'PL-0912: 4 shipments picked', lines: [], toQueue: false })
  })
  it('skipped → the warning with each order and its reason; a held one offers the ship queue', () => {
    const r = pickedResult('B-261209-01', 6, [{ shipmentId: 's2', status: 'READY_TO_PICK', reason: 'HELD' }], answer.orders)
    expect(r).toEqual({
      tone: 'warning', title: 'B-261209-01: 6 shipments picked, 1 skipped',
      lines: ['#4471 — on hold: release it first. It waits in Ship queue › On hold.'], toQueue: true,
    })
    expect(pickedResult('PL', 1, [{ shipmentId: 's3', status: 'PICKED', reason: 'STATUS' }], answer.orders).toQueue).toBe(false)
  })
  it('skip reasons in words', () => {
    expect(skipWords({ status: 'PICKED', reason: 'STATUS' })).toBe('already picked: only a shipment not picked yet is marked.')
    expect(skipWords({ status: 'PACKED', reason: 'STATUS' })).toBe('already packed: only a shipment not picked yet is marked.')
    expect(skipWords({ status: 'READY_TO_PICK', reason: 'BINNED' })).toBe('in Trash: restore it first.')
    expect(skipWords({ status: 'DRAFT', reason: 'ASK_FIRST', why: 'The buyer wants size 43, not 42' })).toBe('it waits for you first: The buyer wants size 43, not 42. It is back on To pick.')
  })

  it('asks first about an order that a person must look at, never about one that it does not move', () => {
    const why = 'The buyer wants size 43, not 42', at = (i: number, over: object) => ({ ...answer.orders[0], shipmentId: `a${i}`, orderRef: `#${i}`, status: 'DRAFT', held: false, askFirst: undefined, ...over })
    expect(batchAsks([at(1, {}), at(2, { askFirst: why }), at(3, { askFirst: why, held: true }), at(4, { askFirst: why, status: 'PICKED' })])).toEqual({ rows: [{ id: 'a2', ref: '#2', why }], rest: 1 })
    expect(batchAsks([at(1, {})])).toEqual({ rows: [], rest: 1 })
  })
})

describe('writeOutcome', () => {
  const what = { unsure: 'Not sure if the batch was cancelled', refused: 'The batch was not cancelled', request: 'cancel request' }
  it('no answer, 502/503/504 and a bare 500 are unsure: pressing again cannot do it twice', () => {
    for (const a of [null, { ok: false, status: 503, body: null }, { ok: false, status: 504, body: null }, { ok: false, status: 500, body: null }]) {
      expect(writeOutcome(a, what)).toEqual({ kind: 'unsure', title: what.unsure, words: UNSURE_WRITE_WORDS })
    }
  })
  it('the same request still running is unsure; a reused key is refused', () => {
    expect(writeOutcome({ ok: false, status: 409, body: { error: 'The same request is still running. Wait.' } }, what)).toMatchObject({ kind: 'unsure', title: what.unsure })
    expect(writeOutcome({ ok: false, status: 422, body: { error: 'This Idempotency-Key was already used for a different request.' } }, what)).toMatchObject({ kind: 'refused', title: what.refused })
  })
  it('409 STALE_VERSION / WRONG_STATUS → stale, with the status it is now', () => {
    expect(writeOutcome({ ok: false, status: 409, body: { code: 'STALE_VERSION', status: 'PICKING' } }, what)).toEqual({ kind: 'stale', status: 'PICKING' })
    expect(writeOutcome({ ok: false, status: 409, body: { code: 'WRONG_STATUS' } }, what)).toEqual({ kind: 'stale', status: null })
  })
  it('a yes with a body is done; a real refusal says its words and that nothing changed', () => {
    expect(writeOutcome({ ok: true, status: 200, body: { code: undefined } }, what)).toEqual({ kind: 'done', body: { code: undefined } })
    expect(writeOutcome({ ok: false, status: 409, body: { code: 'NOT_IN_BATCH', error: 'Only unpicked shipments of this batch can be taken out.' } }, what))
      .toEqual({ kind: 'refused', title: what.refused, words: 'Only unpicked shipments of this batch can be taken out. Nothing changed.' })
    expect(writeOutcome({ ok: false, status: 400, body: null }, what)).toEqual({ kind: 'refused', title: what.refused, words: 'Nexus answered 400. Nothing changed.' })
    expect(writeOutcome({ ok: true, status: 200, body: null }, what)).toMatchObject({ kind: 'unsure' })
  })
  it('the stale banner words (board O13)', () => {
    expect(STALE_TITLE).toBe('This batch changed since you opened it')
    expect(staleWords('PICKING')).toBe('Someone else saved it (it is Picking now). Nothing of yours was saved. Read it again, then try once more.')
    expect(staleWords(null)).toBe('Someone else saved it. Nothing of yours was saved. Read it again, then try once more.')
  })
})

describe('Batches by order shape (O13b)', () => {
  const toPick: PickListAnswer = {
    warehouses: [{
      warehouseId: 'wh', code: 'IT-MAIN', name: 'Riccione', shipmentCount: 4, shipments: [
        ship('a', '402-1', [['GLV-RED-S', 2, 'B-01-4']]),
        ship('b', '#4471', [['GLV-RED-S', 1, 'B-01-4'], ['JKT-BLK-M', 1, 'A-03-1']], { orderChannel: 'SHOPIFY', marketplace: null }),
        ship('c', '13-119', [['BOOT-43', 1, null]], { pickBatch: { id: 'b1', code: 'PL-0912' } }),
        ship('d', '171-9', [['JKT-BLK-M', 1, 'A-03-1']], { marketplace: 'FR' }),
      ],
    }],
    totals: { warehouses: 1, shipments: 4, items: 5, units: 6 },
  }

  it('splits the free shipments by lines; one in an open batch is left out', () => {
    const g = shapeGroups(toPick, 'wh')
    expect(g.single).toEqual([
      { shipmentId: 'a', orderRef: '402-1', units: 2, words: 'Amazon IT · GLV-RED-S ×2' },
      { shipmentId: 'd', orderRef: '171-9', units: 1, words: 'Amazon FR · JKT-BLK-M ×1' },
    ])
    expect(g.multi).toEqual([{ shipmentId: 'b', orderRef: '#4471', units: 2, words: 'Shopify · 2 lines' }])
    expect(shapeGroups(toPick, 'other')).toEqual({ single: [], multi: [] })
    expect(shapeCountWords(g.single, 'PILE')).toEqual({ count: '2 shipments', sub: '3 units · Pick to pile' })
    expect(shapeSubtitle({ id: 'wh', label: 'IT-MAIN' }, false)).toBe('The free shipments on To pick (IT-MAIN), split by how many lines they have.')
  })

  it('🔴 a shipment that a person must look at first is in no group, and the dialog names it', () => {
    const w = toPick.warehouses[0]!
    const asks = { ...toPick, warehouses: [{ ...w, shipments: w.shipments.map((s) => (s.shipmentId === 'a' ? { ...s, askFirst: 'The buyer wants size 43, not 42' } : s)) }] }
    expect(shapeGroups(asks, 'wh').single.map((s) => s.shipmentId)).toEqual(['d'])
    expect(shapeAsks(asks, 'wh')).toEqual([{ id: 'a', ref: '402-1', why: 'The buyer wants size 43, not 42' }])
    expect(shapeAsks(toPick, 'wh')).toEqual([])
  })

  it('the groups are frozen: a read never adds a shipment, and drops one that left (or joined a batch)', () => {
    const frozen = shapeGroups(toPick, 'wh')
    const added = { ...toPick, warehouses: [{ ...toPick.warehouses[0]!, shipments: [...toPick.warehouses[0]!.shipments, ship('e', 'NEW', [['X', 1, null]])] }] }
    expect(keepShapes(frozen, shapeGroups(added, 'wh'))).toBeNull()
    const taken = { ...toPick, warehouses: [{ ...toPick.warehouses[0]!, shipments: toPick.warehouses[0]!.shipments.map((s) => (s.shipmentId === 'a' ? { ...s, pickBatch: { id: 'b9', code: 'B-9' } } : s)) }] }
    expect(keepShapes(frozen, shapeGroups(taken, 'wh'))).toEqual({ groups: { single: [frozen.single[1]], multi: frozen.multi }, left: 1 })
  })

  it('Create makes one batch per ticked group that has shipments, held with its reason otherwise', () => {
    const g = shapeGroups(toPick, 'wh')
    expect(shapeView(g, { single: true, multi: true }, { canCreate: true, busy: false })).toEqual({ make: ['single', 'multi'], createLabel: 'Create 2 batches', createHeld: undefined })
    expect(shapeView(g, { single: false, multi: true }, { canCreate: true, busy: false })).toMatchObject({ make: ['multi'], createLabel: 'Create 1 batch' })
    expect(shapeView(g, { single: false, multi: false }, { canCreate: true, busy: false })).toMatchObject({ make: [], createLabel: 'Create batches', createHeld: 'Tick at least one group' })
    expect(shapeView({ single: [], multi: g.multi }, { single: true, multi: false }, { canCreate: true, busy: false }).createHeld).toBe('Tick at least one group')
    expect(shapeView(g, { single: true, multi: true }, { canCreate: false, busy: false }).createHeld).toBe('You need the Adjust inventory permission to create a pick batch.')
    expect(shapeView(g, { single: true, multi: true }, { canCreate: true, busy: true }).createHeld).toBe('Creating…')
  })
})


// ── Lead review fixes (1–6) ──

describe('1 · an unsure write keeps the buttons held until the batch is read again', () => {
  it('frees them at once after an answer, after the re-read when not sure', () => {
    expect(releaseAfter('done')).toBe('now')
    expect(releaseAfter('stale')).toBe('now')
    expect(releaseAfter('refused')).toBe('now')
    expect(releaseAfter('unsure')).toBe('read')
    expect(REREAD_WORDS).toBe('Reading the batch again…')
  })
})

describe('2 · Batches by order shape starts on the page\'s warehouse', () => {
  const ws = [{ id: 'w1', label: 'IT-MAIN' }, { id: 'w2', label: 'DE-HUB' }]
  it('takes the warehouse the page shows, the only one, or none (the person chooses)', () => {
    expect(shapeStartWarehouse(ws, 'w2')).toEqual({ id: 'w2', label: 'DE-HUB' })
    expect(shapeStartWarehouse([ws[0]!], 'all')).toEqual({ id: 'w1', label: 'IT-MAIN' })
    expect(shapeStartWarehouse(ws, 'all')).toBeNull()
    expect(shapeStartWarehouse([], 'w1')).toBeNull()
  })
  it('holds Create while the chosen warehouse has left the read, or none is chosen', () => {
    const groups = { single: [{ shipmentId: 's1', orderRef: '1', words: 'x', units: 1 }], multi: [] } as never
    expect(shapeView(groups, { single: true, multi: true }, { canCreate: true, busy: false, warehouseGone: true }).createHeld)
      .toBe('The chosen warehouse has no shipments to pick now')
    expect(shapeView(groups, { single: true, multi: true }, { canCreate: true, busy: false, noWarehouse: true }).createHeld)
      .toBe('Choose a warehouse')
  })
})

describe('3 · a Batches-by-shape key belongs to one opening, warehouse and group', () => {
  it('differs when any of the three differs', () => {
    const a = shapeKeyName(1, 'w1', 'single')
    expect(a).toBe('pick-batch-shape:1:w1:single')
    expect(new Set([a, shapeKeyName(2, 'w1', 'single'), shapeKeyName(1, 'w2', 'single'), shapeKeyName(1, 'w1', 'multi')]).size).toBe(4)
  })
})

describe('4 · a batch write\'s key carries the batch version', () => {
  it('a newer version is a new key; the same version keeps it', () => {
    expect(batchIntent('picked', 'b1', 3)).toBe('pick-batch-picked:b1:v3')
    expect(batchIntent('remove', 'b1', 3, 's9')).toBe('pick-batch-remove:b1:v3:s9')
    expect(batchIntent('cancel', 'b1', 4)).not.toBe(batchIntent('cancel', 'b1', 3))
    expect(batchIntent('cancel', 'b1', 3)).toBe(batchIntent('cancel', 'b1', 3))
  })
})

describe('5 · a tab that cannot be saved as the mode never says it was saved', () => {
  const base = { live: true, canAdjust: true, busy: null as string | null, saved: 'pile' as const }
  it('saves only when it can', () => {
    expect(modeChoice({ ...base, next: 'order' })).toBe('save')
    expect(modeChoice({ ...base, next: 'pile' })).toBe('show')
    expect(modeChoice({ ...base, canAdjust: false, next: 'order' })).toBe('show')
    expect(modeChoice({ ...base, live: false, next: 'order' })).toBe('show')
    expect(modeChoice({ ...base, busy: 'Taking it out…', next: 'order' })).toBe('held')
  })
  it('the note says what is true', () => {
    expect(modeNote({ ...base, shown: 'pile', saving: false })).toBe('The tab you choose is saved as the batch\'s mode. Stock never moves here: it leaves at Mark shipped.')
    expect(modeNote({ ...base, shown: 'order', saving: true })).toBe('Saving Pick by order as the batch\'s mode…')
    expect(modeNote({ ...base, shown: 'order', saving: false })).toBe('Not saved: the batch\'s mode is still Pick to pile. Choose the tab again to save it.')
    expect(modeNote({ ...base, canAdjust: false, shown: 'order', saving: false }))
      .toBe('The batch\'s mode is Pick to pile; the tabs only change what you see. You need the Adjust inventory permission to change a pick batch.')
    expect(modeNote({ ...base, live: false, shown: 'order', saving: false })).toBe('Stock never moves here: it leaves at Mark shipped.')
  })
})

describe('6 · the subtitle says when To pick was read only up to its 500 cap', () => {
  it('adds the cap words', () => {
    expect(shapeSubtitle({ id: 'w', label: 'IT-MAIN' }, false)).toBe('The free shipments on To pick (IT-MAIN), split by how many lines they have.')
    expect(shapeSubtitle({ id: 'w', label: 'IT-MAIN' }, true))
      .toBe('The free shipments on To pick (IT-MAIN), split by how many lines they have. To pick was read up to its 500 oldest shipments: newer ones are not in these groups.')
  })
})

describe('3b · a group whose Create was not sure is frozen until the batches are read again', () => {
  const one = (id: string) => ({ shipmentId: id, orderRef: id, words: 'x', units: 1 })
  const toPickWith = (rows: Array<[id: string, batch: { id: string; code: string } | null]>) => ({
    warehouses: [{ warehouseId: 'w1', shipments: rows.map(([id, b]) => ({ ...ship(id, id, [['SKU', 1, 'A-1']]), pickBatch: b })) }],
  }) as unknown as PickListAnswer

  it('keepShapes leaves a frozen group exactly as it was sent', () => {
    const frozen = { single: [one('s1'), one('s2')], multi: [one('m1')] }
    const now = { single: [one('s1')], multi: [] }
    expect(keepShapes(frozen, now, { single: true })).toEqual({ groups: { single: [one('s1'), one('s2')], multi: [] }, left: 1 })
    expect(keepShapes(frozen, { single: [], multi: [] }, { single: true, multi: true })).toBeNull()
  })
  it('Create is held while the batches are read again', () => {
    const g = { single: [one('s1')], multi: [] }
    expect(shapeView(g, { single: true, multi: true }, { canCreate: true, busy: false, rereading: true }).createHeld).toBe(SHAPES_REREAD_WORDS)
    expect(SHAPES_REREAD_WORDS).toBe('Reading the batches again…')
  })
  it('the re-read says the batch was made when every frozen shipment is in one batch now; else a press resends', () => {
    const list = [one('s1'), one('s2')]
    const b = { id: 'b9', code: 'PL-0950' }
    expect(frozenShapeOutcome(list, toPickWith([['s1', b], ['s2', b]]), 'w1')).toEqual({ kind: 'made', batch: b })
    expect(frozenShapeOutcome(list, toPickWith([['s1', null], ['s2', null]]), 'w1')).toEqual({ kind: 'send-again' })
    expect(frozenShapeOutcome(list, toPickWith([['s1', b], ['s2', null]]), 'w1')).toEqual({ kind: 'send-again' })
    expect(frozenShapeOutcome(list, toPickWith([['s1', b], ['s2', { id: 'b8', code: 'PL-0949' }]]), 'w1')).toEqual({ kind: 'send-again' })
  })
})

describe('3c · a frozen group lives at page level: a close + reopen keeps it, its body and its key', () => {
  const one = (id: string) => ({ shipmentId: id, orderRef: id, words: 'x', units: 1 })
  const read1 = { warehouses: [] } as unknown as PickListAnswer
  const read2 = { warehouses: [{ warehouseId: 'w1', shipments: [{ ...ship('s1', 's1', [['SKU', 1, 'A-1']]), pickBatch: null }] }] } as unknown as PickListAnswer

  it('reopen: the frozen list and key come back, the warehouse is the frozen one, Create held until a newer read', () => {
    const key = shapeKeyName(1, 'w1', 'single')
    const f = freezeShape({}, 'w1', 'single', [one('s1'), one('s2')], key, read1)
    // a later opening (2) of the same page session
    expect(shapeKeyFor(f, 'w1', 'single', 2)).toBe(key)
    expect(shapeKeyFor(f, 'w1', 'multi', 2)).toBe(shapeKeyName(2, 'w1', 'multi'))
    expect(shapeKeyFor(f, 'w2', 'single', 2)).toBe(shapeKeyName(2, 'w2', 'single'))
    expect(frozenStartWarehouse(f)).toBe('w1')
    const fresh = { single: [one('s1'), one('s3')], multi: [one('m1')] }
    expect(openWithFrozen(f, 'w1', fresh)).toEqual({ groups: { single: [one('s1'), one('s2')], multi: [one('m1')] }, hold: { single: true } })
    expect(openWithFrozen(f, 'w2', fresh)).toEqual({ groups: fresh, hold: {} })
    expect(shapesUndecided(f, 'w1')).toBe(true)
    expect(shapesUndecided(f, 'w2')).toBe(false)
  })
  it('settle: nothing before a newer read; then made → thawed and said, not made → kept (same body + key) but decided', () => {
    const key = shapeKeyName(1, 'w1', 'single')
    const f = freezeShape({}, 'w1', 'single', [one('s1')], key, read1)
    expect(settleFrozen(f, read1)).toBeNull()
    const notMade = settleFrozen(f, read2)!
    expect(notMade.made).toEqual([])
    expect(shapeKeyFor(notMade.frozen, 'w1', 'single', 5)).toBe(key)
    expect(openWithFrozen(notMade.frozen, 'w1', { single: [], multi: [] }).groups.single).toEqual([one('s1')])
    expect(shapesUndecided(notMade.frozen, 'w1')).toBe(false)
    const b = { id: 'b9', code: 'PL-0950' }
    const read3 = { warehouses: [{ warehouseId: 'w1', shipments: [{ ...ship('s1', 's1', [['SKU', 1, 'A-1']]), pickBatch: b }] }] } as unknown as PickListAnswer
    expect(settleFrozen(f, read3)).toEqual({ frozen: {}, made: [{ warehouseId: 'w1', shape: 'single', code: 'PL-0950' }] })
  })
  it('a real answer thaws the group', () => {
    const f = freezeShape({}, 'w1', 'single', [one('s1')], 'k', read1)
    expect(thawShape(f, 'w1', 'single')).toEqual({})
  })
})

// ── ov2/api-batch-reads: the team read, On hold, Notes, Print ──────────────────────────────────────────────────────

const me = { id: 'u-me', displayName: 'Awa S.' }

describe('picker: the team read', () => {
  it('reads the answer: people by name, a blank name said, total kept; a bad answer is a failure, never an empty list', () => {
    expect(pickerReadOutcome({ ok: true, status: 200, body: { ok: true, pickers: [{ userId: 'u1', name: 'Marco R.' }, { userId: 'u2', name: ' ' }, { name: 'no id' }], total: 2 } }))
      .toEqual({ kind: 'ready', pickers: [{ userId: 'u1', name: 'Marco R.' }, { userId: 'u2', name: 'Unnamed person' }], total: 2 })
    expect(pickerReadOutcome({ ok: true, status: 200, body: { ok: true, pickers: [] } })).toEqual({ kind: 'ready', pickers: [], total: 0 })
    expect(pickerReadOutcome({ ok: true, status: 200, body: { ok: true } })).toEqual({ kind: 'failed', error: 'Nexus answered 200.', shortList: false })
    expect(pickerReadOutcome({ ok: false, status: 403, body: { error: 'You need Team & access.' } })).toEqual({ kind: 'failed', error: 'You need Team & access.', shortList: false })
    expect(pickerReadOutcome(null)).toEqual({ kind: 'failed', error: 'No answer reached Nexus.', shortList: false })
  })

  it('ready: Nobody yet, the team in its order, and the current picker even when the read does not name them', () => {
    const read = { kind: 'ready' as const, pickers: [{ userId: 'u1', name: 'Marco R.' }, { userId: 'u2', name: 'Sara C.' }], total: 2 }
    expect(pickerView(read, me, [{ id: 'u2', name: 'Sara C.' }])).toEqual({
      choices: [{ value: '', label: 'Nobody yet' }, { value: 'u1', label: 'Marco R.' }, { value: 'u2', label: 'Sara C.' }], held: undefined, hint: null, failed: null,
    })
    const v = pickerView(read, me, [{ id: 'u9', name: 'Old Picker' }, { id: null, name: null }])
    expect(v.choices.map((c) => c.value)).toEqual(['', 'u1', 'u2', 'u9'])
    expect(v.choices[3]!.label).toBe('Old Picker (not in the team list)')
    // The signed-in person is not added: only the team read names who can pick.
    expect(v.choices.some((c) => c.value === me.id)).toBe(false)
  })

  it('a cut list says "first 500 of N"', () => {
    const pickers = Array.from({ length: 500 }, (_, i) => ({ userId: `u${i}`, name: `P ${i}` }))
    expect(pickerView({ kind: 'ready', pickers, total: 612 }, me, []).hint).toBe('Showing the first 500 of 612 people, by name.')
  })

  it('reading: held with its reason, the current picker still shown', () => {
    expect(pickerView({ kind: 'reading' }, me, [{ id: 'u2', name: 'Sara C.' }])).toEqual({
      choices: [{ value: '', label: 'Nobody yet' }, { value: 'u2', label: 'Sara C.' }], held: PICKERS_READING, hint: null, failed: null,
    })
    expect(PICKERS_READING).toBe('Reading the team…')
  })

  it('failed: says so and offers Try again + the short list; the short list is you + the current picker', () => {
    const failed = pickerView({ kind: 'failed', error: 'Nexus answered 502.', shortList: false }, me, [{ id: 'u2', name: 'Sara C.' }])
    expect(failed.held).toBe(PICKERS_FAILED)
    expect(failed.failed).toEqual({ words: 'The team could not be read: Nexus answered 502.', offerShortList: true })
    expect(failed.choices.map((c) => c.value)).toEqual(['', 'u2'])
    const short = pickerView({ kind: 'failed', error: 'Nexus answered 502.', shortList: true }, me, [{ id: 'u2', name: 'Sara C.' }])
    expect(short.held).toBeUndefined()
    expect(short.choices).toEqual([{ value: '', label: 'Nobody yet' }, { value: 'u-me', label: 'Awa S.' }, { value: 'u2', label: 'Sara C.' }])
    expect(short.hint).toBe('The team could not be read: only you and the current picker are offered.')
    expect(short.failed).toEqual({ words: 'The team could not be read: Nexus answered 502.', offerShortList: false })
  })
})

describe('On hold: said before Mark picked', () => {
  const held: BatchDetailAnswer = {
    batch,
    orders: [
      ship('s1', '402-1', [['GLV-RED-S', 1, 'B-01-4']], { held: true, heldReason: ' address check ' } as Partial<BatchShipment>),
      ship('s2', '#4471', [['JKT-BLK-M', 1, 'A-03-1']]),
      ship('s3', '13-119', [['BOOT-43', 1, null]], { status: 'PICKED', held: true, heldReason: null } as Partial<BatchShipment>),
    ],
  }

  it('counts only held shipments Mark picked would otherwise move; the head says how many are skipped', () => {
    expect(heldOrders(held.orders).map((o) => o.orderRef)).toEqual(['402-1'])
    expect(batchHead(held)).toMatchObject({ pickable: 2, held: 1, movable: 1, subtitle: 'IT-MAIN · Pick to pile · 3 shipments · 3 units · 1 on hold' })
    expect(markBatchLabel(batchHead(held).movable)).toBe('Mark 1 shipment picked')
  })

  it('the banner names each held shipment with its hold note', () => {
    expect(heldBanner(held.orders)).toEqual({
      title: '1 shipment on hold: Mark picked skips it',
      lines: ['402-1 — Hold note: address check', 'Release a hold in Ship queue › On hold; the shipment stays in this batch.'],
    })
    expect(heldBanner(answer.orders)).toBeNull()
    expect(holdNote({ heldReason: null })).toBe('No hold note.')
  })

  it('Mark picked is held with its reason when everything left is on hold, and the cancel list marks held ones', () => {
    const allHeld = { ...held, orders: held.orders.filter((o) => o.shipmentId !== 's2') }
    expect(markHeldWords({ canAdjust: true, busy: null }, batchHead(allHeld))).toBe(ALL_HELD)
    expect(markHeldWords({ canAdjust: true, busy: null }, batchHead(held))).toBeUndefined()
    expect(markHeldWords({ canAdjust: true, busy: null }, { pickable: 0, movable: 0 })).toBe(NOTHING_TO_MARK)
    expect(markHeldWords({ canAdjust: false, busy: null }, batchHead(held))).toBe(BATCH_EDIT_PERMISSION)
    expect(cancelWords(held).lines[0]).toBe('402-1 · Amazon IT · On hold')
    expect(cancelWords(held).lines[2]).not.toContain('On hold')
  })
})

describe('Notes: typed text survives re-reads and unsure saves', () => {
  it('shows the saved note until the person types; Save is held with a reason when nothing changed', () => {
    expect(notesView({ saved: 'Morning wave', draft: null, busy: null })).toEqual({ value: 'Morning wave', dirty: false, saveHeld: 'Nothing changed in the note', hint: null })
    expect(notesView({ saved: 'Morning wave', draft: { text: 'Morning wave ', base: 'Morning wave' }, busy: null }).dirty).toBe(false)
  })

  it('a typed change is dirty and saveable; while a write runs Save is held with its words and the text stays', () => {
    const typed = { text: 'Use the trolley', base: 'Morning wave' }
    expect(notesView({ saved: 'Morning wave', draft: typed, busy: null })).toEqual({ value: 'Use the trolley', dirty: true, saveHeld: undefined, hint: 'Not saved yet.' })
    // Not sure if it saved: the buttons stay held until the re-read; what was typed is still there.
    expect(notesView({ saved: 'Morning wave', draft: typed, busy: REREAD_WORDS })).toMatchObject({ value: 'Use the trolley', saveHeld: REREAD_WORDS })
  })

  it('the re-read decides: the batch holds the text → the draft is done; else it stays (and someone else\'s save is said)', () => {
    const typed = { text: 'Use the trolley', base: 'Morning wave' }
    expect(settleNotesDraft(typed, 'Use the trolley')).toBeNull()
    expect(settleNotesDraft(typed, 'Morning wave')).toBe(typed)
    expect(settleNotesDraft(null, 'x')).toBeNull()
    expect(notesView({ saved: 'Evening wave', draft: typed, busy: null }).hint)
      .toBe('Someone else changed the note meanwhile (now: “Evening wave”). Saving yours replaces it.')
  })

  it('clearing sends an empty text; a closed batch with unsaved text says it was not saved', () => {
    expect(notesBody('  ')).toBe('')
    expect(notesBody(' Morning ')).toBe('Morning')
    expect(notesView({ saved: 'Morning wave', draft: { text: '', base: 'Morning wave' }, busy: null }).dirty).toBe(true)
    expect(notesLostWords({ text: 'Use the trolley', base: '' }, null, false)).toBe('Your note “Use the trolley” was not saved: this batch can no longer change.')
    expect(notesLostWords({ text: 'Use the trolley', base: '' }, null, true)).toBeNull()
    expect(notesLostWords(null, null, false)).toBeNull()
    expect(NOTES_MAX).toBe(200)
  })
})

describe('Print: the batch\'s own sheet', () => {
  it('held only when there is nothing to print (or nothing read yet)', () => {
    expect(printHeld(answer)).toBeUndefined()
    expect(printHeld({ ...answer, orders: [] })).toBe('Nothing to print')
    expect(printHeld(null)).toBe('Reading the batch…')
  })

  it('Pile: the facts, then the walk in bin order (bin · SKU · product · qty)', () => {
    const sheet = batchPrintSheet(answer, 'pile', '10/12/2026, 09:00:00')
    expect(sheet.title).toBe('Batch PL-0912')
    expect(sheet.facts).toEqual([
      { label: 'Warehouse', value: 'IT-MAIN · Riccione' },
      { label: 'Picker', value: 'Nobody yet' },
      { label: 'Mode', value: 'Pick to pile' },
      { label: 'Status', value: 'Open' },
      { label: 'Shipments', value: '3 shipments · 5 units' },
      { label: 'Notes', value: 'Morning wave' },
      { label: 'Printed', value: '10/12/2026, 09:00:00' },
    ])
    expect(sheet.orders).toBeNull()
    expect(sheet.pile).toEqual([
      { bin: 'A-03-1', sku: 'JKT-BLK-M', product: 'JKT-BLK-M name · L', qty: 1 },
      { bin: 'B-01-4', sku: 'GLV-RED-S', product: 'GLV-RED-S name · L', qty: 3 },
    ])
    // 13-119 (BOOT-43) is already picked: off the walk, said under it.
    expect(sheet.apart).toBe('1 unit already picked is not in this walk.')
  })

  it('Per order: a card per shipment with its lines; a held one carries its hold line', () => {
    const withHold: BatchDetailAnswer = { ...answer, orders: [{ ...answer.orders[0]!, held: true, heldReason: 'address check' }, answer.orders[1]!] }
    const sheet = batchPrintSheet(withHold, 'order', 'now')
    expect(sheet.pile).toBeNull()
    expect(sheet.held).toEqual(['402-1 · 1 unit — Hold note: address check'])
    expect(sheet.orders!.map((o) => [o.ref, o.hold, o.lines.length])).toEqual([['402-1', 'On hold — Hold note: address check', 1], ['#4471', null, 2]])
    expect(sheet.orders![1]!.sub).toBe('Shopify · Giulia Ferri · 3 units')
  })
})

describe('buy the labels of a picked batch', () => {
  it('counts its picked and packed parcels, not one on hold, one with a label, or one of our own courier; none while the batch is open', () => {
    const orders = [
      ship('a', '1', [['A', 1, null]], { status: 'PICKED' }), ship('b', '2', [['A', 1, null]], { status: 'PACKED' }), ship('c', '3', [['A', 1, null]], { status: 'LABEL_PRINTED' }),
      ship('d', '4', [['A', 1, null]], { status: 'PICKED', carrierCode: 'MANUAL' }), { ...ship('e', '5', [['A', 1, null]], { status: 'PICKED' }), held: true },
    ]
    expect(labelsToBuy({ batch: { ...batch, status: 'PICKED' }, orders })).toBe(2)
    expect(labelsToBuy({ batch, orders })).toBe(0)
    expect(buyLabelsWords(2)).toBe('Buy 2 labels…')
  })
})
