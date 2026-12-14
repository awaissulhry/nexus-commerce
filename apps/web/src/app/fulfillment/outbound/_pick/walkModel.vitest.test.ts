/**
 * Outbound › Pick lists — the visual pass's pure logic (P1 spec §3.2; boards O11PickLists, O11PickListsPhone, O12Batches,
 * O14EmptyCap): the progress ring, the walk strip, the have / need bar, the ship-by bar, the earned empty state.
 */
import { describe, expect, it } from 'vitest'
import { pickLines, type PickItem, type PickShipment, type PickWarehouse } from './pickModel'
import {
  allPickedWords, batchSizeWords, emptyToPickWords, floorProgressView, onHandView, pickProgressView, pickedTodayFrom,
  shipByBar, shipByPassedWords, walkView,
} from './walkModel'

const item = (sku: string, quantity: number, bin: string | null, onHand = 10): PickItem => ({
  shipmentItemId: `${sku}-${bin}`, productId: `p-${sku}`, sku, productName: sku, quantity,
  location: bin ? { locationCode: 'IT-MAIN', binCode: bin, onHand, available: onHand } : null,
})
const shipment = (id: string, items: PickItem[], shipByDate: string | null = null): PickShipment => ({
  shipmentId: id, status: 'READY_TO_PICK', orderId: `o-${id}`, orderRef: `#${id}`, orderChannel: 'SHOPIFY', customerName: null,
  createdAt: '2026-12-09T08:00:00.000Z', shipByDate, carrierCode: 'MANUAL', itemCount: items.length, totalUnits: 0, items,
})
const MAIN: PickWarehouse = {
  warehouseId: 'w1', code: 'IT-MAIN', name: 'IT-MAIN', shipmentCount: 3,
  shipments: [
    shipment('4466', [item('GALE-JKT-BLK-L', 1, 'A-03-2', 9), item('XAVIA-GLV-RED-S', 1, 'B-01-4', 14)], '2026-12-14T18:00:00.000Z'),
    shipment('4471', [item('XAVIA-GLV-RED-S', 2, 'B-01-4', 14), item('AIREON-PNT-GRY-32', 1, 'A-05-3', 7)], '2026-12-14T15:00:00.000Z'),
    shipment('4480', [item('MOSS-BAG-GRN-12', 3, 'D-01-2', 1), item('MOSS-KEY-OLV', 1, null)]),
  ],
}
const LINES = pickLines([MAIN])

describe('the progress line', () => {
  it('rings shipments picked today of picked + to pick, and says the units and bins left (board O11)', () => {
    const view = pickProgressView(2, 'to-pick', LINES, 3, 3)
    expect(view.ring).toEqual({ value: 2, max: 5, words: 'of 5 shipments picked today', text: '2 of 5 shipments picked today' })
    expect(view.sub).toBe('9 units to pick in 5 bins')
  })

  it('on Picked the ring counts what is picked and the words say how many wait for Pack', () => {
    // Audit V: the same ring on both tabs — picked today of (picked today + To pick), not "n of n" on Picked.
    const view = pickProgressView(4, 'picked', LINES, 1, 3)
    expect(view.ring?.text).toBe('4 of 7 shipments picked today')
    expect(view.sub).toBe('1 shipment waits for Pack')
  })

  it('draws no ring when picked today is not known (never a guessed 0)', () => {
    expect(pickProgressView(null, 'to-pick', LINES, 3, 3).ring).toBeNull()
    expect(pickProgressView(4, 'picked', LINES, 1, null).ring).toBeNull()
  })

  it('the phone rings bins ticked and counts the units in the basket (board O11PickListsPhone)', () => {
    const view = floorProgressView(LINES, new Set([LINES[0].key]))
    expect(view.ring?.text).toBe(`1 of ${LINES.length} bins ticked`)
    expect(view.sub).toBe('1 of 9 units in the basket')
  })

  it('reads done.picked from GET /outbound/today, else null', () => {
    expect(pickedTodayFrom({ done: { picked: 5, shipped: 2 } })).toBe(5)
    expect(pickedTodayFrom({ done: {} })).toBeNull()
    expect(pickedTodayFrom(null)).toBeNull()
    expect(pickedTodayFrom({ done: { picked: -1 } })).toBeNull()
  })
})

describe('the walk strip', () => {
  it('groups the rows by aisle in walk order, lights the next one and fills the ticked ones', () => {
    const walk = walkView(LINES, new Set([LINES[0].key]))!
    expect(walk.aisles.map((a) => [a.letter, a.bins.map((b) => `${b.bin}:${b.state}`)])).toEqual([
      ['A', ['A-03-2:done', 'A-05-3:next']],
      ['B', ['B-01-4:todo']],
      ['D', ['D-01-2:todo']],
      ['', ['No bin:todo']],
    ])
    expect(walk.words).toBe('1 of 5 bins ticked on this device · next A-05-3')
    expect(walk.aisles[0].bins[1].aria).toBe('A-05-3, AIREON-PNT-GRY-32 × 1, next bin')
  })

  it('counts bins, not rows: unbinned rows are ONE "No bin", a shared bin one pill ticked when all its rows are (audit V)', () => {
    const extra: PickWarehouse = {
      ...MAIN,
      shipments: [
        ...MAIN.shipments,
        shipment('4490', [item('MOSS-CAP-BLK', 1, null), item('MOSS-SOCK-GRY', 2, null), item('GALE-GLV-BLK-M', 1, 'A-03-2', 4)]),
      ],
    }
    const lines = pickLines([extra])
    expect(lines).toHaveLength(8)
    const none = new Set<string>()
    const walk = walkView(lines, none)!
    const pills = walk.aisles.flatMap((a) => a.bins.map((b) => b.bin))
    expect(pills.filter((b) => b === 'No bin')).toHaveLength(1)
    expect(new Set(pills).size).toBe(pills.length)
    expect(walk.words).toBe(`0 of ${pills.length} bins ticked on this device · next A-03-2`)
    // The desktop line, the strip and the phone ring say the same count.
    expect(pickProgressView(0, 'to-pick', lines, 4, 4).sub).toMatch(new RegExp(` in ${pills.length} bins$`))
    expect(floorProgressView(lines, none).ring?.max).toBe(pills.length)
    // A03-2 holds two rows: one ticked is not the bin ticked; the pill goes to the row still to pick.
    const a032 = lines.filter((l) => l.bin === 'A-03-2')
    expect(a032).toHaveLength(2)
    const half = walkView(lines, new Set([a032[0].key]))!
    const pill = half.aisles[0].bins[0]
    expect(pill).toMatchObject({ bin: 'A-03-2', state: 'next', key: a032[1].key })
    expect(floorProgressView(lines, new Set(a032.map((l) => l.key))).ring?.value).toBe(1)
  })

  it('says nothing is next once every row is ticked; no rows, no strip', () => {
    expect(walkView(LINES, new Set(LINES.map((l) => l.key)))!.words).toBe('5 of 5 bins ticked on this device')
    expect(walkView([], new Set())).toBeNull()
  })
})

describe('the have / need bar', () => {
  it('reads "1 of 9 on hand" when the shelf has enough', () => {
    const jacket = LINES.find((l) => l.sku === 'GALE-JKT-BLK-L')!
    expect(onHandView(jacket)).toMatchObject({ have: 9, need: 1, short: false, words: 'of 9 on hand' })
  })

  it('turns red and says how many are short', () => {
    const bag = LINES.find((l) => l.sku === 'MOSS-BAG-GRN-12')!
    expect(onHandView(bag)).toMatchObject({ short: true, words: 'to pick · only 1 on hand, 2 short' })
    expect(onHandView(bag)?.aria).toBe('MOSS-BAG-GRN-12: 3 to pick, 1 on hand at D-01-2, 2 short')
  })

  it('a row without a bin draws no bar', () => {
    expect(onHandView(LINES.find((l) => l.bin === null)!)).toBeNull()
  })
})

describe('ship by', () => {
  const now = Date.parse('2026-12-14T12:00:00.000Z')

  it('a row carries the earliest ship-by of its shipments', () => {
    expect(LINES.find((l) => l.sku === 'XAVIA-GLV-RED-S')?.shipBy).toBe('2026-12-14T15:00:00.000Z')
    expect(LINES.find((l) => l.sku === 'MOSS-BAG-GRN-12')?.shipBy).toBeNull()
  })

  it('draws the bar for today or passed, words for a later day', () => {
    expect(shipByBar('2026-12-14T18:00:00.000Z', now, 'UTC')).toBe(true)
    expect(shipByBar('2026-12-13T18:00:00.000Z', now, 'UTC')).toBe(true)
    expect(shipByBar('2026-12-15T18:00:00.000Z', now, 'UTC')).toBe(false)
    expect(shipByBar(null, now)).toBe(false)
  })

  it('the phone tags a passed ship-by with how late', () => {
    expect(shipByPassedWords('2026-12-14T09:00:00.000Z', now)).toBe('Ship by passed · Late 3 h')
    expect(shipByPassedWords('2026-12-12T09:00:00.000Z', now)).toBe('Ship by passed · Late 2 d')
    expect(shipByPassedWords('2026-12-14T18:00:00.000Z', now)).toBeNull()
  })
})

describe('the words', () => {
  it('earns "All picked" only with a count (board O14EmptyCap)', () => {
    expect(allPickedWords(5)).toBe('All picked · 5 today')
    expect(allPickedWords(0)).toBeNull()
    expect(allPickedWords(null)).toBeNull()
    expect(emptyToPickWords(0)).toBe('0 shipments to pick · 0 picked today')
    expect(emptyToPickWords(null)).toBe('0 shipments to pick · — picked today')
  })

  it('says a batch\'s size whole (board O12)', () => {
    expect(batchSizeWords({ shipments: 4, units: 6, held: 1 })).toBe('4 shipments, 6 units, 1 on hold')
    expect(batchSizeWords({ shipments: 1, units: 1 })).toBe('1 shipment, 1 unit')
  })
})
