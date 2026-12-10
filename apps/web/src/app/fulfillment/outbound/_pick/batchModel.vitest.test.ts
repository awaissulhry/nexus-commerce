import { describe, expect, it } from 'vitest'
import {
  BATCH_PERMISSION, batchApiQuery, batchCandidates, batchChips, batchHref, batchStatusTag, batchWarehouses, batchWhenWords,
  batchWord, createBatchBody, createdWords, newBatchView, notCreatedWords, parseBatchChip, pickerChoices,
  type BatchCandidate,
} from './batchModel'
import type { PickListAnswer, PickShipment } from './pickModel'

function ship(id: string, orderRef: string, lines: number[], extra: Partial<PickShipment> = {}): PickShipment {
  return {
    shipmentId: id, status: 'READY_TO_PICK', orderId: `o-${id}`, orderRef, orderChannel: 'EBAY', customerName: 'Marco Bellini',
    marketplace: 'IT', createdAt: '2026-12-09T08:00:00Z', carrierCode: 'POSTE', itemCount: lines.length,
    totalUnits: lines.reduce((a, b) => a + b, 0),
    items: lines.map((q, i) => ({ shipmentItemId: `${id}-${i}`, productId: null, sku: `SKU-${i}`, productName: null, quantity: q, location: null })),
    ...extra,
  }
}

const answer: PickListAnswer = {
  warehouses: [
    { warehouseId: 'wh-it', code: 'IT-MAIN', name: 'Riccione', shipmentCount: 3, shipments: [
      ship('s2', '13-11902-44871', [1]),
      ship('s3', '#4471', [1, 2], { orderChannel: 'SHOPIFY', marketplace: null }),
      ship('s5', '171-4410293-8812007', [1], { orderChannel: 'AMAZON', marketplace: 'FR', pickBatch: { id: 'b0', code: 'B-261209-01' } }),
    ] },
    { warehouseId: null, code: 'none', name: 'No warehouse', shipmentCount: 1, shipments: [ship('s9', '3401928817', [1])] },
  ],
  totals: { warehouses: 2, shipments: 4, items: 5, units: 6 },
}

describe('Batches tab — the list', () => {
  it('reads Open + picking by default, and each chip its own statuses', () => {
    expect(parseBatchChip(null)).toBe('open')
    expect(parseBatchChip('nonsense')).toBe('open')
    expect(parseBatchChip('cancelled')).toBe('cancelled')
    expect(batchApiQuery('open')).toBe('status=OPEN,PICKING&limit=200')
    expect(batchApiQuery('picked')).toBe('status=PICKED&limit=200')
    expect(batchApiQuery('all')).toBe('limit=200')
  })

  it('counts each chip from the API counts, and shows no count while they are unknown', () => {
    const chips = batchChips({ OPEN: 1, PICKING: 1, PICKED: 2, CANCELLED: 1 }, 'open')
    expect(chips.map((c) => [c.label, c.count, c.pressed])).toEqual([
      ['Open + picking', 2, true], ['Picked', 2, false], ['Cancelled', 1, false], ['All', 5, false],
    ])
    expect(batchChips(null, 'all').every((c) => c.count === null)).toBe(true)
  })

  it('words a batch status as the board does', () => {
    expect(batchStatusTag('OPEN')).toEqual({ label: 'Open', tone: 'info' })
    expect(batchStatusTag('PICKING')).toEqual({ label: 'Picking', tone: 'warning' })
    expect(batchStatusTag('PICKED')).toEqual({ label: 'Picked', tone: 'success' })
    expect(batchStatusTag('CANCELLED')).toEqual({ label: 'Cancelled', tone: 'neutral' })
    expect(batchWord(1)).toBe('1 batch')
    expect(batchWord(5)).toBe('5 batches')
  })

  it('says when a batch was created, started, picked or cancelled ("today" for today)', () => {
    const now = new Date(2026, 11, 9, 12, 0)
    const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString()
    const base = { createdAt: at(9, 8, 40), startedAt: null, pickedAt: null, cancelledAt: null }
    expect(batchWhenWords({ ...base, status: 'OPEN' }, now)).toBe('Created today 08:40')
    expect(batchWhenWords({ ...base, status: 'PICKING', startedAt: at(9, 9, 5) }, now)).toBe('Started today 09:05')
    expect(batchWhenWords({ ...base, status: 'PICKED', pickedAt: at(8, 16, 10) }, now)).toBe('Picked Tue 8 Dec 16:10')
    expect(batchWhenWords({ ...base, status: 'CANCELLED', cancelledAt: at(8, 9, 12) }, now)).toBe('Cancelled Tue 8 Dec 09:12')
  })

  it('links a batch row to ?batch=<id>, keeping the rest of the address', () => {
    expect(batchHref('/fulfillment/outbound/pick-list', '?status=batches', 'b0')).toBe('/fulfillment/outbound/pick-list?status=batches&batch=b0')
  })
})

describe('New batch', () => {
  it('offers the warehouses of the To pick read that have one (code · name)', () => {
    expect(batchWarehouses(answer)).toEqual([{ id: 'wh-it', label: 'IT-MAIN · Riccione' }])
    expect(batchWarehouses(null)).toEqual([])
  })

  it('lists the warehouse’s shipments; one already in a batch carries its code', () => {
    const c = batchCandidates(answer, 'wh-it')
    expect(c.map((x) => [x.orderRef, x.words, x.inBatch])).toEqual([
      ['13-11902-44871', 'eBay · 1 line · 1 unit', null],
      ['#4471', 'Shopify · 2 lines · 3 units', null],
      ['171-4410293-8812007', 'Amazon FR · 1 line · 1 unit', 'B-261209-01'],
    ])
  })

  it('ticks every free shipment, suggests the mode by the shared rule, and follows the person’s choice', () => {
    const c = batchCandidates(answer, 'wh-it')
    const v = newBatchView(c, new Set(), null, { canCreate: true, busy: false })
    expect(v.ticked.map((x) => x.orderRef)).toEqual(['13-11902-44871', '#4471'])
    expect(v.countWords).toBe('2 of 2 free shipments ticked · a batch holds up to 500')
    expect(v.suggested).toBe('ORDER')
    expect(v.modeHint).toBe('Suggested: Pick by order — 1 of 2 have one line (half or fewer).')
    expect(v.createLabel).toBe('Create batch (2 shipments)')
    expect(v.createHeld).toBeUndefined()

    const one = newBatchView(c, new Set(['s3']), null, { canCreate: true, busy: false })
    expect(one.suggested).toBe('PILE')
    expect(one.modeHint).toBe('Suggested: Pick to pile — 1 of 1 have one line (more than half).')
    expect(one.createLabel).toBe('Create batch (1 shipment)')
    expect(newBatchView(c, new Set(['s3']), 'ORDER', { canCreate: true, busy: false }).mode).toBe('ORDER')
  })

  it('holds Create with its reason: nothing ticked, no permission, busy', () => {
    const c = batchCandidates(answer, 'wh-it')
    expect(newBatchView(c, new Set(['s2', 's3']), null, { canCreate: true, busy: false }).createHeld).toBe('Tick at least one shipment')
    expect(newBatchView(c, new Set(), null, { canCreate: false, busy: false }).createHeld).toBe(BATCH_PERMISSION)
    expect(BATCH_PERMISSION).toBe('You need the Adjust inventory permission to create a pick batch.')
    expect(newBatchView(c, new Set(), null, { canCreate: true, busy: true }).createHeld).toBe('Creating…')
  })

  it('stops at 500 before the call (O-14c)', () => {
    const many: BatchCandidate[] = Array.from({ length: 512 }, (_, i) => ({ shipmentId: `s${i}`, orderRef: `#${i}`, words: '', lines: 1, inBatch: null }))
    const v = newBatchView(many, new Set(), null, { canCreate: true, busy: false })
    expect(v.capError).toBe('512 ticked: a batch holds at most 500. Untick 12, or make two batches.')
    expect(v.createHeld).toBe('512 ticked: a batch holds at most 500')
    expect(v.createLabel).toBe('Create batch')
    expect(newBatchView(many.slice(0, 500), new Set(), null, { canCreate: true, busy: false }).capError).toBeNull()
  })

  it('offers Nobody yet, the signed-in person and the pickers on the listed batches, once each', () => {
    expect(pickerChoices({ id: 'u1', displayName: 'Marco R.' }, [
      { assignedToUserId: 'u2', assignedToName: 'Sara C.' }, { assignedToUserId: 'u1', assignedToName: 'Marco R.' }, { assignedToUserId: null, assignedToName: null },
    ])).toEqual([{ value: '', label: 'Nobody yet' }, { value: 'u1', label: 'Marco R.' }, { value: 'u2', label: 'Sara C.' }])
    expect(pickerChoices(null, [])).toEqual([{ value: '', label: 'Nobody yet' }])
  })

  it('sends only what was chosen', () => {
    expect(createBatchBody('wh-it', ['s2'], 'PILE', '', '  ')).toEqual({ warehouseId: 'wh-it', shipmentIds: ['s2'], mode: 'PILE' })
    expect(createBatchBody('wh-it', ['s2'], 'ORDER', 'u1', ' Fragile ')).toEqual({ warehouseId: 'wh-it', shipmentIds: ['s2'], mode: 'ORDER', assignedToUserId: 'u1', notes: 'Fragile' })
    expect(createdWords('B-261209-03', 7)).toBe('B-261209-03 created · 7 shipments')
  })

  it('words a 409 NOT_ELIGIBLE by order number and offers the others (O-14d)', () => {
    const c = batchCandidates(answer, 'wh-it').slice(0, 2)
    const w = notCreatedWords([{ shipmentId: 's3', reason: 'BINNED', why: 'This shipment is in Trash.' }], c)
    expect(w.title).toBe('The batch was not created')
    expect(w.subtitle).toBe('1 of 2 shipments cannot join a batch right now.')
    expect(w.rows).toEqual([{ id: 's3', label: '#4471', ok: false, reason: 'This shipment is in Trash.' }])
    expect(w.others.map((x) => x.shipmentId)).toEqual(['s2'])
    expect(w.retryLabel).toBe('Create with the other 1')
    expect(notCreatedWords([{ shipmentId: 's2', reason: 'HELD', why: '' }, { shipmentId: 's3', reason: 'HELD', why: '' }], c).retryLabel).toBeNull()
  })
})
