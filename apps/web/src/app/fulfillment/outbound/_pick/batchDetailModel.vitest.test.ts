import { describe, expect, it } from 'vitest'
import {
  BATCH_EDIT_PERMISSION, BATCH_NAV_LABELS, BUY_LABELS_LATER, NOTHING_TO_MARK, STALE_TITLE, UNSURE_WRITE_WORDS, batchHead, batchWriteHeld,
  cancelWords, cancelledWords, doneWords, isLiveBatch, keepShapes, markBatchLabel, orderCardWords, parseBatchParam,
  pickedResult, pileLines, pileTickWords, shapeCountWords, shapeGroups, shapeSubtitle, shapeView, skipWords, staleWords,
  viewOfMode, withBatch, writeOutcome,
  type BatchDetailAnswer,
} from './batchDetailModel'
import type { PickBatchRow } from './batchModel'
import { liveTicks, lineStamp, type PickListAnswer, type PickShipment } from './pickModel'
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

  it('the Pile is the To pick walk over its shipments: units summed per bin · SKU, bin order, no bin last', () => {
    const lines = pileLines(answer)
    expect(lines.map((l) => [l.bin, l.sku, l.quantity])).toEqual([['A-03-1', 'JKT-BLK-M', 1], ['B-01-4', 'GLV-RED-S', 3], [null, 'BOOT-43', 1]])
    expect(lines[1]!.shipments.map((x) => x.orderRef)).toEqual(['402-1', '#4471'])
    expect(pileLines(null)).toEqual([])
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
      live: true, open: true, pickable: 2, phoneTitle: 'Pick to pile · Nobody yet',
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
    expect(BUY_LABELS_LATER).toMatch(/^Coming later: /)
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
