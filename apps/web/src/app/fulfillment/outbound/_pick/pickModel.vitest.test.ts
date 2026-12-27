/**
 * Outbound › Pick lists — the page's pure logic (plan U4; boards O11PickLists, O11PickListsPhone, O14EmptyCap): the
 * address, the API queries, the tab counts, the walk list and its search, the warehouse switch, which shipments the
 * ticked rows finish, Mark all, the words, and the phone's walk (next bin, scan to tick). Names and SKUs are the canvas
 * FIXTURES'.
 */
import { describe, expect, it } from 'vitest'
import {
  MARK_ALL_TITLE, PICK_LIMIT, allShipments, isTruncated, itemWords, lineForWords, lineKey, markAllHeldReason,
  markAllAsk, markAllWord, markHeldReason, markResultWords, markWord, nextLine, openBatchCount,
  parsePickParams, phoneRowWords, phoneTitle, pickApiQuery, pickLines, pickTabs, readErrorWords, scanTick, searchLines,
  serializePickParams, shipmentsToMark, showsWarehouse, stockWords, tickedWords, visibleWarehouses, warehouseChoices,
  lineStamp, liveTicks, pickAsks, ticksToKeep,
  type PickItem, type PickLine, type PickListAnswer, type PickShipment, type PickWarehouse,
} from './pickModel'

const item = (sku: string, quantity: number, bin: string | null, onHand = 10, over: Partial<PickItem> = {}): PickItem => ({
  shipmentItemId: `${sku}-${bin}-${quantity}`, productId: `p-${sku}`, sku, productName: 'GALE Touring Jacket', variant: 'Black · L',
  thumbnailUrl: null, quantity,
  location: bin ? { locationCode: 'IT-MAIN', binCode: bin, onHand, available: onHand - 1 } : null, ...over,
})
const shipment = (id: string, items: PickItem[], over: Partial<PickShipment> = {}): PickShipment => ({
  shipmentId: id, status: 'READY_TO_PICK', orderId: `o-${id}`, orderRef: `402-${id}`, orderChannel: 'AMAZON', customerName: 'Giulia Ferri',
  marketplace: 'IT', fulfilment: 'FBM', isBusinessOrder: false, isPrime: true, pickBatch: null,
  createdAt: '2026-12-09T08:00:00.000Z', carrierCode: 'SENDCLOUD', itemCount: items.length, totalUnits: items.reduce((n, i) => n + i.quantity, 0), items,
  ...over,
})
const warehouse = (id: string | null, code: string, shipments: PickShipment[]): PickWarehouse => ({ warehouseId: id, code, name: code, shipmentCount: shipments.length, shipments })
const answer = (warehouses: PickWarehouse[]): PickListAnswer => ({
  warehouses,
  totals: { warehouses: warehouses.length, shipments: warehouses.reduce((n, w) => n + w.shipments.length, 0), items: 0, units: 0 },
})

const MAIN = warehouse('w1', 'IT-MAIN', [
  shipment('a', [item('XAVIA-GLV-RED-S', 2, 'B-01-4'), item('GALE-JKT-BLK-L', 1, 'A-03-2')], { pickBatch: { id: 'b1', code: 'PL-0912' } }),
  shipment('b', [item('XAVIA-GLV-RED-S', 1, 'B-01-4'), item('MOSS-KEY-OLV', 1, null)], { orderChannel: 'EBAY', marketplace: 'EBAY-GLOBAL', customerName: 'Marco Bellini', fulfilment: 'Shopify', isPrime: false, isBusinessOrder: true }),
])
const NORTH = warehouse('w2', 'NORTH', [shipment('c', [item('XAVIA-GLV-RED-S', 3, 'C-02-1', 1)])])

describe('the address', () => {
  it('defaults to To pick, all warehouses, no search; the old status filters are To pick', () => {
    expect(parsePickParams('')).toEqual({ tab: 'to-pick', warehouse: 'all', q: '' })
    for (const old of ['pickable', 'DRAFT', 'READY_TO_PICK', 'nonsense']) expect(parsePickParams(`?status=${old}`).tab).toBe('to-pick')
    expect(parsePickParams('?status=picked&warehouse=w2&q=%20gale%20')).toEqual({ tab: 'picked', warehouse: 'w2', q: 'gale' })
    expect(parsePickParams('?status=batches').tab).toBe('batches')
  })

  it('serializes back without defaults and keeps the order popup\'s keys', () => {
    expect(serializePickParams({ tab: 'to-pick', warehouse: 'all', q: '' })).toBe('')
    expect(serializePickParams({ tab: 'picked', warehouse: 'none', q: 'B-01' })).toBe('?status=picked&warehouse=none&q=B-01')
    expect(serializePickParams({ tab: 'batches', warehouse: 'all', q: '' }, '?order=o1&status=picked')).toBe('?order=o1&status=batches')
    expect(parsePickParams(serializePickParams({ tab: 'picked', warehouse: 'w1', q: 'x' }))).toEqual({ tab: 'picked', warehouse: 'w1', q: 'x' })
  })

  it('asks the API for each list tab\'s statuses at the cap', () => {
    expect(pickApiQuery('to-pick')).toBe(`status=DRAFT,READY_TO_PICK&limit=${PICK_LIMIT}`)
    expect(pickApiQuery('picked')).toBe(`status=PICKED&limit=${PICK_LIMIT}`)
  })

  it('words a failed read (O14g): the API\'s error, else its status; 403 names the permission', () => {
    expect(readErrorWords(503, null)).toBe('Nexus answered 503.')
    expect(readErrorWords(500, { error: 'Database is down' })).toBe('Database is down.')
    expect(readErrorWords(403, { error: 'Forbidden' })).toBe('You need the View inventory permission to see the pick list.')
  })

  it('says when the answer hit the cap (O14b)', () => {
    expect(isTruncated(null)).toBe(false)
    expect(isTruncated(answer([MAIN]))).toBe(false)
    expect(isTruncated({ ...answer([]), totals: { warehouses: 1, shipments: PICK_LIMIT, items: 0, units: 0 } })).toBe(true)
  })
})

describe('the tab strip', () => {
  it('shows a count only once its read answered (never a guessed 0); Batches = Open + Picking', () => {
    expect(pickTabs({ toPick: null, picked: null, batches: null }).map((t) => t.count)).toEqual([null, null, null])
    const tabs = pickTabs({ toPick: answer([MAIN]), picked: answer([]), batches: { counts: { OPEN: 1, PICKING: 1, PICKED: 3, CANCELLED: 1 } } })
    expect(tabs.map((t) => [t.label, t.count])).toEqual([['To pick', 2], ['Picked', 0], ['Batches', 2]])
    expect(tabs[2].title).toBe('Open + Picking batches')
  })

  it('says "500+" when the read hit its 500 cap', () => {
    const full = { ...answer([MAIN]), totals: { ...answer([MAIN]).totals, shipments: PICK_LIMIT } }
    const [toPick] = pickTabs({ toPick: full, picked: null, batches: null })
    expect([toPick.label, toPick.count]).toEqual(['To pick · 500+', null])
    expect(toPick.title).toBe('500 or more shipments: the list shows the oldest 500')
  })

  it('reads the batch count from the counts, none when the answer has none', () => {
    expect(openBatchCount(null)).toBeNull()
    expect(openBatchCount({})).toBeNull()
    expect(openBatchCount({ counts: { OPEN: 1 } })).toBe(1)
  })
})

describe('the warehouse switch', () => {
  it('offers no choice with one warehouse; All plus each warehouse otherwise', () => {
    expect(warehouseChoices(answer([MAIN]))).toEqual([])
    expect(warehouseChoices(answer([MAIN, warehouse(null, 'UNASSIGNED', [])]))).toEqual([
      { value: 'all', label: 'All (2)' }, { value: 'w1', label: 'IT-MAIN (2)' }, { value: 'none', label: 'No warehouse (0)' },
    ])
  })

  it('filters on the page; a warehouse no longer listed shows nothing; rows say their warehouse only when mixed', () => {
    expect(visibleWarehouses(answer([MAIN, NORTH]), 'all')).toHaveLength(2)
    expect(visibleWarehouses(answer([MAIN, NORTH]), 'w2')).toEqual([NORTH])
    expect(visibleWarehouses(answer([MAIN]), 'gone')).toEqual([])
    expect(showsWarehouse([MAIN])).toBe(false)
    expect(showsWarehouse([MAIN, NORTH])).toBe(true)
  })
})

describe('the walk list', () => {
  it('adds up one SKU at one bin across shipments, and walks bins in order with no bin last', () => {
    const lines = pickLines([MAIN])
    expect(lines.map((l) => [l.bin, l.sku, l.quantity])).toEqual([['A-03-2', 'GALE-JKT-BLK-L', 1], ['B-01-4', 'XAVIA-GLV-RED-S', 3], [null, 'MOSS-KEY-OLV', 1]])
    expect(lines[1].shipments.map((s) => [s.orderRef, s.quantity, s.batch?.code ?? null])).toEqual([['402-a', 2, 'PL-0912'], ['402-b', 1, null]])
    expect(itemWords(lines[0])).toBe('GALE Touring Jacket · Black · L')
  })

  it('carries each shipment\'s words: channel + market, buyer, tags', () => {
    const [a, b] = pickLines([MAIN])[1].shipments
    expect(a.sub).toBe('Amazon IT · Giulia Ferri')
    expect([a.channel, a.market, a.fulfilment, a.prime, a.business]).toEqual(['AMAZON', 'IT', 'FBM', true, false])
    // eBay names no site (EBAY-GLOBAL): the channel alone.
    expect(b.sub).toBe('eBay · Marco Bellini')
    expect([b.fulfilment, b.prime, b.business]).toEqual(['Shopify', false, true])
  })

  it('keeps warehouses apart and sorts bins by number (B-2 before B-10)', () => {
    const w = warehouse('w1', 'IT-MAIN', [shipment('x', [item('A', 1, 'B-10'), item('B', 1, 'B-2')])])
    expect(pickLines([w, NORTH]).map((l) => `${l.warehouseCode}:${l.bin}`)).toEqual(['IT-MAIN:B-2', 'IT-MAIN:B-10', 'NORTH:C-02-1'])
  })

  it('a level with no bin is "No bin" (the bin, not the location, is what the picker walks to)', () => {
    const w = warehouse('w1', 'IT-MAIN', [shipment('x', [item('A', 1, 'A-1', 5, { location: { locationCode: 'IT-MAIN', binCode: null, onHand: 5, available: 5 } })])])
    expect(pickLines([w])[0].bin).toBeNull()
  })

  it('searches SKU, product, bin and order number, any case', () => {
    const lines = pickLines([MAIN])
    expect(searchLines(lines, '').length).toBe(3)
    expect(searchLines(lines, 'b-01').map((l) => l.sku)).toEqual(['XAVIA-GLV-RED-S'])
    expect(searchLines(lines, 'touring').length).toBe(3)
    expect(searchLines(lines, '402-B').map((l) => l.sku)).toEqual(['XAVIA-GLV-RED-S', 'MOSS-KEY-OLV'])
    expect(searchLines(lines, 'nothing-like-it')).toEqual([])
  })

  it('words the stock as the board: no bin, short by what is missing on the shelf, else enough', () => {
    expect(stockWords({ bin: null, onHand: null, quantity: 1, warehouseCode: 'IT-MAIN' })).toEqual({ label: 'No bin', tone: 'warning', detail: 'No bin of IT-MAIN stocks this product.' })
    expect(stockWords({ bin: 'C-02-1', onHand: 1, quantity: 3, warehouseCode: 'IT-MAIN' })).toEqual({ label: 'Short 2', tone: 'danger', detail: '1 on the shelf at C-02-1, 3 to pick.' })
    expect(stockWords({ bin: 'B-01-4', onHand: 14, quantity: 3, warehouseCode: 'IT-MAIN' })).toMatchObject({ label: 'Enough', tone: 'neutral' })
  })

  it('the ticked rows, those on other pages, and the complete shipments', () => {
    expect(tickedWords(2, 8, 1)).toBe('Ticked 2 of 8 rows · 1 shipment complete')
    // Ticks stay while a person turns the page: the words say how many of them are not in sight.
    expect(tickedWords(62, 120, 5, 12)).toBe('Ticked 62 of 120 rows, 12 of them on other pages · 5 shipments complete')
    expect(lineForWords(pickLines([MAIN])[1])).toBe('402-a ×2, 402-b')
  })
})

describe('mark picked', () => {
  it('sends only the shipments whose every row is ticked; the others wait', () => {
    const ticked = new Set([lineKey('w1', 'B-01-4', 'XAVIA-GLV-RED-S'), lineKey('w1', 'A-03-2', 'GALE-JKT-BLK-L')])
    const plan = shipmentsToMark([MAIN], ticked)
    expect(plan.complete.map((x) => x.shipmentId)).toEqual(['a'])
    expect(plan.partial.map((x) => x.shipmentId)).toEqual(['b'])
  })

  it('nothing ticked → nothing to send; a shipment with no lines never counts', () => {
    expect(shipmentsToMark([MAIN], new Set())).toEqual({ complete: [], partial: [] })
    expect(shipmentsToMark([warehouse('w1', 'IT-MAIN', [shipment('e', [])])], new Set(['x'])).complete).toEqual([])
  })

  it('holds the button with the board\'s reasons until it can run', () => {
    const none = { complete: [], partial: [] }
    expect(markHeldReason(none, { canPick: false, busy: false })).toBe('You need the Adjust inventory permission to mark shipments picked.')
    expect(markHeldReason(none, { canPick: true, busy: true })).toBe('Working…')
    expect(markHeldReason(none, { canPick: true, busy: false })).toBe('Tick the rows you picked.')
    expect(markHeldReason({ complete: [], partial: [MAIN.shipments[1]] }, { canPick: true, busy: false })).toBe('Tick every row of a shipment to mark it picked.')
    expect(markHeldReason({ complete: [MAIN.shipments[0]], partial: [] }, { canPick: true, busy: false })).toBeUndefined()
    expect(markWord(0)).toBe('Mark picked')
    expect(markWord(2)).toBe('Mark 2 shipments picked')
  })

  it('Mark all: every shipment on the list, held without the permission or with nothing', () => {
    expect(allShipments([MAIN, NORTH]).map((s) => s.shipmentId)).toEqual(['a', 'b', 'c'])
    expect(markAllWord(12)).toBe('Mark all 12 picked')
    expect(MARK_ALL_TITLE).toMatch(/No stock moves until Mark shipped/)
    expect(markAllHeldReason(3, { canPick: true, busy: false })).toBeUndefined()
    expect(markAllHeldReason(0, { canPick: true, busy: false })).toBe('Nothing to pick')
    expect(markAllHeldReason(3, { canPick: false, busy: false })).toMatch(/Adjust inventory/)
  })

  it('words the result as the board: marked, they wait on Pack, refused (the API\'s reason), still waiting', () => {
    expect(markResultWords(2, [], 0)).toEqual({ words: '2 shipments marked picked', tone: 'success', banner: null })
    expect(markResultWords(12, [], 0, true)).toEqual({ words: '12 shipments marked picked · they wait on Pack', tone: 'success', banner: null })
    expect(markResultWords(1, [], 1)).toEqual({ words: '1 shipment marked picked · 1 shipment still has rows not ticked', tone: 'success', banner: null })
  })

  it('a refusal is a banner with one line per shipment, never a cut toast (audit V, as O14e)', () => {
    expect(markResultWords(1, [{ orderRef: '402-b', reason: 'This shipment is shipped now.' }], 0)).toEqual({
      words: '1 shipment marked picked · 1 shipment not marked picked', tone: 'warning',
      banner: { lines: ['402-b — This shipment is shipped now.'] },
    })
    const many = Array.from({ length: 13 }, (_, i) => ({ orderRef: `402-${i}`, reason: 'Service unavailable.' }))
    const all = markResultWords(0, many, 1, true)
    expect(all.tone).toBe('danger')
    expect(all.words).toBe('13 shipments not marked picked')
    expect(all.banner?.lines).toHaveLength(14)
    expect(all.banner?.lines[13]).toBe('1 shipment still has rows not ticked.')
    expect(markResultWords(0, [], 0).words).toBe('Nothing was marked.')
  })
})

describe('the phone walk (O11p)', () => {
  const lines = pickLines([MAIN])

  it('the next bin is the first row not ticked', () => {
    expect(nextLine(lines, new Set())?.bin).toBe('A-03-2')
    expect(nextLine(lines, new Set([lines[0].key]))?.bin).toBe('B-01-4')
    expect(nextLine(lines, new Set(lines.map((l) => l.key)))).toBeNull()
    expect(phoneTitle([MAIN])).toBe('To pick · IT-MAIN')
    expect(phoneTitle([MAIN, NORTH])).toBe('To pick · All warehouses')
    expect(phoneTitle([])).toBe('To pick')
  })

  it('a scanned SKU or bin label ticks its row; anything else is not on this list', () => {
    expect(scanTick(lines, new Set(), 'xavia-glv-red-s')).toEqual({ kind: 'ticked', key: lines[1].key, words: 'Ticked XAVIA-GLV-RED-S · 3 from B-01-4' })
    expect(scanTick(lines, new Set(), 'A-03-2')).toMatchObject({ kind: 'ticked', key: lines[0].key })
    expect(scanTick(lines, new Set(), ' MOSS-BOOT-BRN-43 ')).toEqual({ kind: 'not-here', words: 'MOSS-BOOT-BRN-43 is not on this list. Put it back.' })
  })

  it('a row says Picked once ticked, its shortage when short, else To pick', () => {
    const short = pickLines([NORTH])[0]
    expect(phoneRowWords(lines[0], true)).toEqual({ tone: 'success', status: 'Picked' })
    expect(phoneRowWords(short, false)).toEqual({ tone: 'danger', status: 'Short 2' })
    expect(phoneRowWords(lines[0], false)).toEqual({ tone: 'neutral', status: 'To pick' })
  })
})

describe('ticks across a read (a tick never vouches for a shipment nobody picked)', () => {
  const line = (key: string, qty: number, ships: [string, number][]): PickLine => ({
    key, warehouse: 'w', warehouseCode: 'IT-MAIN', bin: 'A-1', sku: key, title: null, variant: null, thumbnailUrl: null,
    quantity: qty, onHand: 5, shipBy: null,
    shipments: ships.map(([id, q]) => ({ shipmentId: id, orderId: id, orderRef: id, channel: null, market: null, sub: '', fulfilment: null, prime: false, business: false, batch: null, shipBy: null, quantity: q })),
  })

  it('keeps a tick while the row is the same, in any shipment order', () => {
    const before = line('a', 3, [['s1', 1], ['s2', 2]])
    const stamps = new Map([['a', lineStamp(before)]])
    expect([...liveTicks(stamps, [line('a', 3, [['s2', 2], ['s1', 1]])])]).toEqual(['a'])
  })

  it('drops it when a new shipment joins the row (same key), when a quantity changes, or when the row is gone', () => {
    const stamps = new Map([['a', lineStamp(line('a', 1, [['s1', 1]]))]])
    expect(liveTicks(stamps, [line('a', 2, [['s1', 1], ['s9', 1]])]).size).toBe(0)
    expect(liveTicks(stamps, [line('a', 2, [['s1', 2]])]).size).toBe(0)
    expect(liveTicks(stamps, []).size).toBe(0)
  })

  it('a joined row no longer finishes the new shipment: Mark picked cannot send it', () => {
    const stamps = new Map([['a', lineStamp(line('a', 1, [['s1', 1]]))]])
    const after = [line('a', 2, [['s1', 1], ['s9', 1]])]
    expect(liveTicks(stamps, after).has('a')).toBe(false)
  })

  it('"Mark all" asks when rows are not ticked, and says how many (06-24)', () => {
    expect(markAllAsk(8, 27)).toMatchObject({ title: 'Mark all 8 shipments picked?', consequences: [expect.stringContaining('27 rows are not ticked')] })
  })

  it('🔴 "Mark all" names the orders that a person must look at first; the ones without a reason go', () => {
    const s = (shipmentId: string, askFirst?: string) => ({ shipmentId, orderRef: `#${shipmentId}`, ...(askFirst ? { askFirst } : {}) }) as PickShipment
    const plan = pickAsks([s('1'), s('2', 'Check this buyer before you ship'), s('3')])
    expect(plan.rows).toEqual([{ id: '2', ref: '#2', why: 'Check this buyer before you ship' }])
    expect(plan.rest.map((x) => x.shipmentId)).toEqual(['1', '3'])
    expect(pickAsks([s('1')]).rows).toEqual([])
  })

  it('after Mark picked keeps only the rows of refused shipments', () => {
    const rows = [line('a', 1, [['s1', 1]]), line('b', 1, [['s2', 1]]), line('c', 2, [['s1', 1], ['s3', 1]])]
    expect([...ticksToKeep(rows, new Set(['a', 'b', 'c']), new Set(['s3']))]).toEqual(['c'])
    expect(ticksToKeep(rows, new Set(['a']), new Set(['s3'])).size).toBe(0)
  })
})

