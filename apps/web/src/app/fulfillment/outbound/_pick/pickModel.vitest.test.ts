/**
 * Outbound › Pick lists — the page's pure logic (plan U4): the address, the API query, the walk list, the warehouse
 * switch, which shipments the ticked rows finish, and the words.
 */
import { describe, expect, it } from 'vitest'
import {
  PICK_LIMIT, isTruncated, lineKey, markHeldReason, markResultWords, parsePickParams, pickApiQuery, pickLines, serializePickParams,
  shipmentsToMark, stockWords, totalsWords, visibleWarehouses, warehouseChoices,
  type PickItem, type PickListAnswer, type PickShipment, type PickWarehouse,
} from './pickModel'

const item = (sku: string, quantity: number, bin: string | null, available = 10, over: Partial<PickItem> = {}): PickItem => ({
  shipmentItemId: `${sku}-${bin}-${quantity}`, productId: `p-${sku}`, sku, productName: `Name ${sku}`, quantity,
  location: bin ? { locationCode: bin, onHand: available + 1, available } : null, ...over,
})
const shipment = (id: string, items: PickItem[]): PickShipment => ({
  shipmentId: id, status: 'DRAFT', orderId: `o-${id}`, orderRef: `402-${id}`, orderChannel: 'AMAZON', customerName: 'Ada',
  createdAt: '2026-12-09T08:00:00.000Z', carrierCode: 'SENDCLOUD', itemCount: items.length, totalUnits: items.reduce((n, i) => n + i.quantity, 0), items,
})
const warehouse = (id: string | null, code: string, shipments: PickShipment[]): PickWarehouse => ({ warehouseId: id, code, name: code, shipmentCount: shipments.length, shipments })
const answer = (warehouses: PickWarehouse[]): PickListAnswer => ({
  warehouses,
  totals: { warehouses: warehouses.length, shipments: warehouses.reduce((n, w) => n + w.shipments.length, 0), items: 0, units: 0 },
})

const MAIN = warehouse('w1', 'MAIN', [
  shipment('a', [item('GALE-M', 2, 'B-10'), item('GALE-L', 1, 'A-2')]),
  shipment('b', [item('GALE-M', 1, 'B-10'), item('HELM', 1, null)]),
])
const NORTH = warehouse('w2', 'NORTH', [shipment('c', [item('GALE-M', 3, 'C-1', 1)])])

describe('the address', () => {
  it('defaults to To pick and all warehouses; the old status filters are To pick', () => {
    expect(parsePickParams('')).toEqual({ tab: 'to-pick', warehouse: 'all' })
    for (const old of ['pickable', 'DRAFT', 'READY_TO_PICK', 'nonsense']) expect(parsePickParams(`?status=${old}`).tab).toBe('to-pick')
    expect(parsePickParams('?status=picked&warehouse=w2')).toEqual({ tab: 'picked', warehouse: 'w2' })
  })

  it('serializes back without defaults (a plain visit stays the bare address)', () => {
    expect(serializePickParams({ tab: 'to-pick', warehouse: 'all' })).toBe('')
    expect(serializePickParams({ tab: 'picked', warehouse: 'none' })).toBe('?status=picked&warehouse=none')
    expect(parsePickParams(serializePickParams({ tab: 'picked', warehouse: 'w1' }))).toEqual({ tab: 'picked', warehouse: 'w1' })
  })

  it('asks the API for the tab\'s statuses at the cap', () => {
    expect(pickApiQuery('to-pick')).toBe(`status=DRAFT,READY_TO_PICK&limit=${PICK_LIMIT}`)
    expect(pickApiQuery('picked')).toBe(`status=PICKED&limit=${PICK_LIMIT}`)
  })

  it('says when the answer hit the cap', () => {
    expect(isTruncated(null)).toBe(false)
    expect(isTruncated({ ...answer([]), totals: { warehouses: 1, shipments: PICK_LIMIT, items: 0, units: 0 } })).toBe(true)
  })
})

describe('the warehouse switch', () => {
  it('offers no choice with one warehouse; All plus each warehouse otherwise', () => {
    expect(warehouseChoices(answer([MAIN]))).toEqual([])
    expect(warehouseChoices(answer([MAIN, warehouse(null, 'UNASSIGNED', [])]))).toEqual([
      { value: 'all', label: 'All (2)' }, { value: 'w1', label: 'MAIN (2)' }, { value: 'none', label: 'No warehouse (0)' },
    ])
  })

  it('filters on the page; a warehouse no longer listed shows nothing', () => {
    expect(visibleWarehouses(answer([MAIN, NORTH]), 'all')).toHaveLength(2)
    expect(visibleWarehouses(answer([MAIN, NORTH]), 'w2')).toEqual([NORTH])
    expect(visibleWarehouses(answer([MAIN]), 'gone')).toEqual([])
  })
})

describe('the walk list', () => {
  it('adds up one SKU at one bin across shipments, and walks bins in order with unlocated last', () => {
    const lines = pickLines([MAIN])
    expect(lines.map((l) => [l.bin, l.sku, l.quantity])).toEqual([['A-2', 'GALE-L', 1], ['B-10', 'GALE-M', 3], [null, 'HELM', 1]])
    expect(lines[1].shipments).toEqual([{ shipmentId: 'a', orderRef: '402-a', quantity: 2 }, { shipmentId: 'b', orderRef: '402-b', quantity: 1 }])
  })

  it('keeps warehouses apart and sorts bins by number (B-2 before B-10)', () => {
    const w = warehouse('w1', 'MAIN', [shipment('x', [item('A', 1, 'B-10'), item('B', 1, 'B-2')])])
    expect(pickLines([w, NORTH]).map((l) => `${l.warehouseCode}:${l.bin}`)).toEqual(['MAIN:B-2', 'MAIN:B-10', 'NORTH:C-1'])
  })

  it('words the stock: no bin, short by what is missing, else what is free', () => {
    expect(stockWords({ bin: null, available: null, quantity: 1 })).toMatchObject({ label: 'No bin', tone: 'warning' })
    expect(stockWords({ bin: 'C-1', available: 1, quantity: 3 })).toMatchObject({ label: 'Short 2', tone: 'danger' })
    expect(stockWords({ bin: 'B-10', available: 10, quantity: 3 })).toMatchObject({ label: '10 free', tone: 'neutral' })
  })

  it('counts rows, units and shipments', () => {
    expect(totalsWords(pickLines([MAIN]), [MAIN])).toBe('3 rows · 5 units · 2 shipments')
    expect(totalsWords([], [])).toBe('0 rows · 0 units · 0 shipments')
  })
})

describe('mark picked', () => {
  it('sends only the shipments whose every row is ticked; the others wait', () => {
    const ticked = new Set([lineKey('w1', 'B-10', 'GALE-M'), lineKey('w1', 'A-2', 'GALE-L')])
    const plan = shipmentsToMark([MAIN], ticked)
    expect(plan.complete.map((x) => x.shipmentId)).toEqual(['a'])
    expect(plan.partial.map((x) => x.shipmentId)).toEqual(['b'])
  })

  it('nothing ticked → nothing to send; a shipment with no lines never counts', () => {
    expect(shipmentsToMark([MAIN], new Set())).toEqual({ complete: [], partial: [] })
    expect(shipmentsToMark([warehouse('w1', 'MAIN', [shipment('e', [])])], new Set(['x'])).complete).toEqual([])
  })

  it('holds the button with a reason until it can run', () => {
    const none = { complete: [], partial: [] }
    expect(markHeldReason(none, { canPick: false, busy: false })).toMatch(/Adjust inventory/)
    expect(markHeldReason(none, { canPick: true, busy: true })).toBe('Working…')
    expect(markHeldReason(none, { canPick: true, busy: false })).toBe('Tick the rows you picked.')
    expect(markHeldReason({ complete: [], partial: [MAIN.shipments[1]] }, { canPick: true, busy: false })).toMatch(/every row/)
    expect(markHeldReason({ complete: [MAIN.shipments[0]], partial: [] }, { canPick: true, busy: false })).toBeUndefined()
  })

  it('words the result: picked, refused (the API\'s reason), still waiting', () => {
    expect(markResultWords(2, [], 0)).toEqual({ words: '2 shipments picked.', tone: 'success' })
    expect(markResultWords(1, [{ orderRef: '402-b', reason: 'This shipment is shipped now.' }], 1)).toEqual({
      words: '1 shipment picked. 1 shipment refused: 402-b — This shipment is shipped now. 1 shipment still has rows not ticked.', tone: 'warning',
    })
    expect(markResultWords(0, [{ orderRef: 'x', reason: 'no' }], 0).tone).toBe('danger')
  })
})
