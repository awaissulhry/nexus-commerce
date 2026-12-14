/**
 * Outbound › Pack home (ov2/pack-home; boards O15aPackHome, O15aPackHomePhone) — the pure logic: rows from the Picked
 * read, the Label column's words from bulk rates, the Problem shelf count, and scan matching.
 */
import { describe, expect, it } from 'vitest'
import type { PickListAnswer } from '../_pick/pickModel'
import {
  BULK_RATES_MAX, HELD_COUNT_QUERY, PICKED_QUERY, READ_PERMISSION,
  countWords, createCoalescedRead, heldCountFrom, heldWords, hitWords, isCut, labelWords, lookupFailedWords, lookupWords, markReading,
  itemLineWords, matchPicked, nextToPack, noMatchWords, phoneTitle, queueWords, rateChunks, ratesFailed, ratesFrom, ratesToRead, readFailWords,
  recheckWords, splitPicked, unitWord, viaWords, whoWords, type LookupAnswer,
  NEXT_TO_PACK_WORDS, SCAN_PLACEHOLDER, oldestWait, waitMinutes, waitRowSegments,
} from './packHomeModel'

type Ship = PickListAnswer['warehouses'][number]['shipments'][number] & { held?: boolean; heldReason?: string | null }

function ship(id: string, over: Partial<Ship> = {}): Ship {
  return {
    shipmentId: id, status: 'PICKED', orderId: `o_${id}`, orderRef: `ref-${id}`, orderChannel: 'AMAZON', customerName: 'Lukas Berger',
    marketplace: 'DE', fulfilment: 'FBM', isBusinessOrder: false, isPrime: false, pickBatch: null, createdAt: '2026-12-09T10:00:00.000Z',
    carrierCode: 'SENDCLOUD', itemCount: 1, totalUnits: 1,
    items: [{ shipmentItemId: `i_${id}`, productId: 'p1', sku: 'XAVIA-HLM-WHT-M', productName: 'XAVIA Carbon Helmet', variant: 'White · M', thumbnailUrl: null, quantity: 1, location: null }],
    ...over,
  }
}

const answer = (warehouses: Array<{ code: string; id: string | null; shipments: Ship[] }>): PickListAnswer => ({
  warehouses: warehouses.map((w) => ({ warehouseId: w.id, code: w.code, name: w.code, shipmentCount: w.shipments.length, shipments: w.shipments })),
  totals: { warehouses: warehouses.length, shipments: 0, items: 0, units: 0 },
})

const ANSWER = answer([{
  code: 'IT-MAIN', id: 'wh1', shipments: [
    ship('p1', { orderRef: '402-1187730-2290415', marketplace: 'IT', isPrime: true, pickBatch: { id: 'b1', code: 'B-261208-03' }, createdAt: '2026-12-08T09:00:00.000Z' }),
    ship('p4', {
      orderRef: '305-7712004-6620138', isBusinessOrder: true, pickBatch: { id: 'b1', code: 'B-261208-03' }, createdAt: '2026-12-08T08:00:00.000Z', totalUnits: 3,
      items: [
        { shipmentItemId: 'a', productId: 'p', sku: 'AIREON-PNT-GRY-32', productName: 'AIREON Rain Trousers', variant: 'Grey · 32', quantity: 1, location: null },
        { shipmentItemId: 'b', productId: 'p', sku: 'AIREON-VEST-YEL-L', productName: 'AIREON Hi-Vis Vest', variant: 'Yellow · L', quantity: 2, location: null },
      ],
    }),
    ship('p3', { orderRef: '13-11901-99820', orderChannel: 'EBAY', marketplace: 'EBAY-GLOBAL', customerName: 'Giorgio Pace', createdAt: '2026-12-08T10:00:00.000Z', items: [{ shipmentItemId: 'c', productId: 'p', sku: 'MOSS-BOOT-BRN-43', productName: 'MOSS Adventure Boots', variant: 'Brown · 43', quantity: 1, location: null }] }),
    ship('p9', { held: true, heldReason: 'Address check.', createdAt: '2026-12-01T08:00:00.000Z' }),
  ],
}, {
  code: 'UNASSIGNED', id: null, shipments: [ship('p2', { orderRef: '#4466', orderChannel: 'SHOPIFY', marketplace: null, customerName: 'Léa Rochat', createdAt: '2026-12-08T08:30:00.000Z' })],
}])
const ROWS = nextToPack(ANSWER)
const HELD = splitPicked(ANSWER).held

describe('reads', () => {
  it('asks for the Picked list (oldest 500) and the On hold count only', () => {
    expect(PICKED_QUERY).toBe('status=PICKED&limit=500')
    expect(HELD_COUNT_QUERY).toBe('tab=held&pageSize=1')
  })
})

describe('nextToPack', () => {
  it('every picked parcel not on hold, oldest first across the warehouses', () => {
    expect(ROWS.map((r) => r.id)).toEqual(['p4', 'p2', 'p1', 'p3'])
  })

  it('a row carries its order, tags, lines, units, batch and warehouse', () => {
    const p4 = ROWS[0]
    expect(p4).toMatchObject({ orderRef: '305-7712004-6620138', channel: 'AMAZON', market: 'DE', business: true, prime: false, units: 3, batch: 'B-261208-03', warehouse: 'IT-MAIN' })
    expect(p4.lines).toEqual([
      { sku: 'AIREON-PNT-GRY-32', title: 'AIREON Rain Trousers', variant: 'Grey · 32', qty: 1, image: null },
      { sku: 'AIREON-VEST-YEL-L', title: 'AIREON Hi-Vis Vest', variant: 'Yellow · L', qty: 2, image: null },
    ])
    expect(ROWS[1].warehouse).toBeNull()
  })

  it('no read → no rows', () => {
    expect(nextToPack(null)).toEqual([])
  })

  it('words: the toolbar count, who, the phone unit and header', () => {
    expect(queueWords(5)).toBe('5 parcels picked, waiting to pack')
    expect(queueWords(1)).toBe('1 parcel picked, waiting to pack')
    expect(whoWords(ROWS[0])).toBe('Amazon DE · Lukas Berger')
    expect(whoWords(ROWS[3])).toBe('eBay · Giorgio Pace')
    expect(unitWord(1)).toBe('unit')
    expect(unitWord(3)).toBe('units')
    expect(phoneTitle(ROWS.filter((r) => r.warehouse))).toBe('Pack · IT-MAIN')
    expect(phoneTitle([])).toBe('Pack')
    expect(itemLineWords({ title: 'AIREON Rain Trousers', variant: 'Grey · 32' })).toBe('AIREON Rain Trousers · Grey · 32')
    expect(itemLineWords({ title: ' ', variant: null })).toBe('')
  })
})

describe('Label column (bulk rates)', () => {
  const ok = { id: 'p4', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'crono', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' as const }

  it('the ids go in calls of at most 50', () => {
    const ids = Array.from({ length: 120 }, (_, i) => `s${i}`)
    expect(BULK_RATES_MAX).toBe(50)
    expect(rateChunks(ids).map((c) => c.length)).toEqual([50, 50, 20])
    expect(rateChunks([])).toEqual([])
  })

  it('the rule\'s service and its price, over where it is bought', () => {
    const reads = ratesFrom(['p4'], { results: [ok] })
    expect(labelWords(reads.p4)).toEqual({ title: 'Poste Italiane Crono · €5.92', sub: 'Amazon Buy Shipping', priced: true })
    expect(viaWords({ source: 'SENDCLOUD', carrier: 'Swiss Post' })).toBe('Sendcloud · Swiss Post')
    expect(viaWords({ source: 'SENDCLOUD', carrier: '' })).toBe('Sendcloud')
  })

  it('a rate no rule chose says it is the cheapest', () => {
    const reads = ratesFrom(['p4'], { results: [{ ...ok, matched: 'CHEAPEST', source: 'SENDCLOUD', carrier: 'BRT', serviceName: 'BRT Express', priceEur: 6.4 }] })
    expect(labelWords(reads.p4)).toEqual({ title: 'BRT Express · €6.40', sub: 'Sendcloud · BRT · cheapest, no rule chose a service', priced: true })
  })

  it('no price → why, never a guessed price', () => {
    const reads = ratesFrom(['p1', 'p2'], { results: [{ id: 'p1', error: 'No carrier offers a rate for this parcel.' }] })
    expect(labelWords(reads.p1)).toEqual({ title: 'No price', sub: 'No carrier offers a rate for this parcel.', priced: false })
    expect(labelWords(reads.p2)).toEqual({ title: 'No price', sub: 'Nexus gave no rate for this parcel.', priced: false })
    expect(labelWords(ratesFailed(['p3'], 'Nexus answered 500.').p3)).toEqual({ title: 'No price', sub: 'The rate could not be read: Nexus answered 500.', priced: false })
    expect(labelWords(undefined)).toEqual({ title: 'Reading the rate…', sub: '', priced: false })
    expect(labelWords({ state: 'reading' }).priced).toBe(false)
  })
})

describe('Problem shelf', () => {
  it('the On hold tab count; unknown → null (no count, never 0)', () => {
    expect(heldCountFrom({ counts: { tabs: { ready: 4, waiting: 1, held: 2, snoozed: 0 } } })).toBe(2)
    expect(heldCountFrom({ counts: { tabs: { held: 0 } } })).toBe(0)
    expect(heldCountFrom({ counts: {} })).toBeNull()
    expect(heldCountFrom(null)).toBeNull()
    expect(heldCountFrom({ counts: { tabs: { held: '2' } } })).toBeNull()
  })
})

describe('scan', () => {
  it('an order no. (letter case, spaces and a "#" ignored) → its parcel', () => {
    const m = matchPicked(ROWS, ' 305-7712004-6620138 ')
    expect(m).toMatchObject({ kind: 'hit', via: 'Order', why: 'Order number' })
    expect(m.kind === 'hit' && m.row.id).toBe('p4')
    expect(matchPicked(ROWS, '4466')).toMatchObject({ kind: 'hit', via: 'Order' })
    expect(matchPicked(ROWS, '#4466')).toMatchObject({ kind: 'hit', via: 'Order' })
  })

  it('a SKU in ONE picked parcel → that parcel', () => {
    const m = matchPicked(ROWS, 'moss-boot-brn-43')
    expect(m).toMatchObject({ kind: 'hit', via: 'SKU', why: 'MOSS-BOOT-BRN-43 — the only picked parcel that holds it' })
    expect(m.kind === 'hit' && m.row.id).toBe('p3')
  })

  it('a SKU in several picked parcels → a choice, never the oldest silently', () => {
    const m = matchPicked(ROWS, 'XAVIA-HLM-WHT-M')
    expect(m.kind).toBe('several')
    if (m.kind !== 'several') throw new Error('expected a choice')
    expect(m.words).toBe('2 picked parcels hold XAVIA-HLM-WHT-M: choose the one in your hands.')
    expect(m.rows.map((r) => r.id)).toEqual(['p2', 'p1'])
  })

  it('a batch with several parcels → a choice; a batch with one → that parcel', () => {
    const m = matchPicked(ROWS, 'B-261208-03')
    expect(m.kind).toBe('several')
    expect(m.kind === 'several' && m.words).toBe('Batch B-261208-03 has 2 parcels to pack: choose the one in your hands.')
    expect(m.kind === 'several' && m.rows.map((r) => r.id)).toEqual(['p4', 'p1'])
    const one = matchPicked(ROWS.filter((r) => r.id !== 'p4'), 'b-261208-03')
    expect(one).toMatchObject({ kind: 'hit', via: 'Batch', why: 'Batch B-261208-03 — its last parcel to pack' })
    expect(one.kind === 'hit' && one.row.id).toBe('p1')
  })

  it('a shipment id → that parcel', () => {
    expect(matchPicked(ROWS, 'p3')).toMatchObject({ kind: 'hit', via: 'Shipment' })
  })

  it('an order with several picked parcels → a choice', () => {
    const rows = nextToPack(answer([{ code: 'IT-MAIN', id: 'w', shipments: [ship('a', { orderRef: 'X-1' }), ship('b', { orderRef: 'X-1' })] }]))
    const m = matchPicked(rows, 'x-1')
    expect(m.kind).toBe('several')
    expect(m.kind === 'several' && m.words).toBe('Order X-1 has 2 picked parcels: choose the one in your hands.')
    expect(m.kind === 'several' && m.rows.map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('a held picked parcel → on hold with its reason, never a hit', () => {
    expect(matchPicked(ROWS, 'ref-p9', HELD)).toEqual({ kind: 'held', via: 'Order', title: 'Order: ref-p9', reason: 'Address check.' })
    expect(matchPicked(ROWS, 'p9', HELD)).toMatchObject({ kind: 'held', via: 'Shipment' })
    expect(heldWords('Address check.')).toBe('This parcel is on hold: Address check.')
    expect(heldWords(null)).toBe('This parcel is on hold.')
  })

  it('nothing picked matches → none', () => {
    expect(matchPicked(ROWS, 'XAVIA-NOPE-1', HELD)).toEqual({ kind: 'none' })
    expect(matchPicked(ROWS, 'ref-p9')).toEqual({ kind: 'none' })
    expect(matchPicked(ROWS, '   ')).toEqual({ kind: 'none' })
  })

  it('the success banner: kind and order no. (a tracking match: the tracking no.), then why · who · units', () => {
    const m = matchPicked(ROWS, '305-7712004-6620138')
    if (m.kind !== 'hit') throw new Error('expected a hit')
    expect(hitWords(m.via, m.row, m.why)).toEqual({ title: 'Order: 305-7712004-6620138', detail: 'Order number · Amazon DE · Lukas Berger · 3 units' })
    expect(hitWords('Tracking', m.row, 'Tracking TRK-1', ' TRK-1 ').title).toBe('Tracking: TRK-1')
  })
})

describe('lookup in Shipments (a tracking no., or a parcel the list does not show)', () => {
  const label = { id: 's9', orderId: 'o9', status: 'LABEL_PRINTED', trackingNumber: '00340434161094042557', order: { channelOrderId: '13-11902-45120', channel: 'EBAY', marketplace: 'EBAY-GLOBAL' } }

  it('a tracking no. past packing → Already packed, what and where', () => {
    expect(lookupWords(ROWS, '00340434161094042557', [label])).toEqual({
      kind: 'packed', why: 'Tracking 00340434161094042557 is 13-11902-45120 (eBay), label printed', orderId: 'o9', shipmentId: 's9',
    })
  })

  it('an order no. that is packed already says so by the order', () => {
    expect(lookupWords(ROWS, '13-11902-45120', [{ ...label, trackingNumber: null, status: 'PACKED' }])).toMatchObject({ kind: 'packed', why: 'Order 13-11902-45120 (eBay) is packed' })
  })

  it('a tracking no. of a picked parcel in the list → that row, titled by the tracking no.', () => {
    const m = lookupWords(ROWS, 'TRK-1', [{ id: 'p1', orderId: 'o_p1', status: 'PICKED', trackingNumber: 'trk-1' }])
    expect(m).toMatchObject({ kind: 'hit', via: 'Tracking', why: 'Tracking TRK-1' })
  })

  it('a picked parcel NOT in the list (picked after the read) → recheck, never "no match"', () => {
    const m = lookupWords(ROWS, 'NEW-77', [{ id: 'n1', orderId: 'on', status: 'PICKED', order: { channelOrderId: 'NEW-77' } }])
    expect(m).toEqual({ kind: 'recheck', via: 'Order', title: 'Order: NEW-77', shipmentId: 'n1', status: 'PICKED' })
    const t = lookupWords(ROWS, 'TRK-9', [{ id: 'n2', orderId: 'on', status: 'PICKED', trackingNumber: 'TRK-9' }])
    expect(t).toMatchObject({ kind: 'recheck', via: 'Tracking', title: 'Tracking: TRK-9' })
  })

  it('a parcel on hold → on hold (the list\'s reason when it has it), else recheck by the parcel itself', () => {
    expect(lookupWords(ROWS, 'ref-p9', [{ id: 'p9', orderId: 'o', status: 'PICKED', order: { channelOrderId: 'ref-p9' } }], HELD))
      .toEqual({ kind: 'held', via: 'Order', title: 'Order: ref-p9', reason: 'Address check.' })
    expect(lookupWords(ROWS, 'H-1', [{ id: 'h1', orderId: 'o', status: 'ON_HOLD', order: { channelOrderId: 'H-1' } }], HELD))
      .toMatchObject({ kind: 'recheck', shipmentId: 'h1', status: 'ON_HOLD' })
  })

  it('after the re-read: picked and not held → opens; held → on hold with the reason; else none', () => {
    const r = { kind: 'recheck', via: 'Order', title: 'Order: NEW-77', shipmentId: 'n1', status: 'PICKED' } as Extract<LookupAnswer, { kind: 'recheck' }>
    expect(recheckWords(r, { status: 'PICKED', heldAt: null })).toEqual({ kind: 'open', via: 'Order', title: 'Order: NEW-77', shipmentId: 'n1' })
    expect(recheckWords(r, null)).toMatchObject({ kind: 'open' })
    expect(recheckWords(r, { status: 'PICKED', heldAt: '2026-12-10T10:00:00Z', heldReason: 'Wrong size' })).toEqual({ kind: 'held', via: 'Order', title: 'Order: NEW-77', reason: 'Wrong size' })
    expect(recheckWords({ ...r, status: 'ON_HOLD' }, null)).toMatchObject({ kind: 'held', reason: null })
    expect(recheckWords(r, { status: 'PACKED' })).toEqual({ kind: 'none' })
  })

  it('only the exact code counts; a parcel not picked yet (or nothing) → none', () => {
    expect(lookupWords(ROWS, '0034', [label])).toEqual({ kind: 'none' })
    expect(lookupWords(ROWS, 'R-1', [{ id: 'r1', orderId: 'o', status: 'READY_TO_PICK', order: { channelOrderId: 'R-1' } }])).toEqual({ kind: 'none' })
    expect(lookupWords(ROWS, 'x', [])).toEqual({ kind: 'none' })
  })

  it('words: no match, a failed lookup, a failed read naming the permission of that read', () => {
    expect(noMatchWords(' XAVIA-NOPE-1 ')).toBe('Nothing picked matches "XAVIA-NOPE-1" and no shipment has that tracking. Check the parcel is picked, or look it up in Shipments.')
    expect(lookupFailedWords('ABC', 'Nexus answered 500.')).toBe('Nothing picked matches "ABC", and the tracking lookup in Shipments failed: Nexus answered 500. Scan again to retry.')
    expect(readFailWords(403, null, 'the picked parcels', READ_PERMISSION.pickList)).toBe('You need the View inventory permission to see the picked parcels.')
    expect(readFailWords(403, null, 'the rates', READ_PERMISSION.outbound)).toBe('You need the Manage outbound permission to see the rates.')
    expect(readFailWords(403, null, 'Shipments')).toBe('You need the Manage outbound permission to see Shipments.')
    expect(readFailWords(500, { error: 'boom' }, 'x')).toBe('boom.')
    expect(readFailWords(502, null, 'x')).toBe('Nexus answered 502.')
  })
})

describe('the 500 cut', () => {
  it('a read that hit the cap says "The first 500", never an exact count', () => {
    const full = { ...ANSWER, totals: { ...ANSWER.totals, shipments: 500 } }
    expect(isCut(full)).toBe(true)
    expect(isCut(ANSWER)).toBe(false)
    expect(isCut(null)).toBe(false)
    // 498 rows after the held filter still reads as the first 500, not "498 parcels".
    expect(countWords(498, true)).toBe('The first 500 picked parcels')
    expect(countWords(4, false)).toBe('4 parcels picked, waiting to pack')
  })
})

describe('rates per list read', () => {
  it('an id asked before the latest list read is asked again; one asked at it is not', () => {
    const asked = new Map([['a', 1], ['b', 2]])
    expect(ratesToRead(['a', 'b', 'c'], asked, 2)).toEqual(['a', 'c'])
    expect(ratesToRead(['a', 'b'], asked, 1)).toEqual([])
  })

  it('a failed list read gives no new stamp: nothing is asked, no cell says "Reading the rate…"', () => {
    const asked = new Map([['a', 3]])
    expect(ratesToRead(['a'], asked, 3)).toEqual([])
  })

  it('a re-read keeps the rate a cell shows; only a cell with none says it is reading', () => {
    const ok = { state: 'none', why: 'x' } as const
    expect(markReading({ a: ok }, ['a', 'b'])).toEqual({ a: ok, b: { state: 'reading' } })
  })
})

describe('one list read at a time', () => {
  function deferred<T>() {
    let resolve!: (v: T) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }

  it('poll + focus + invalidation during a read → ONE more read after it, applied in order', async () => {
    const runs: Array<ReturnType<typeof deferred<number>>> = []
    const applied: number[] = []
    const r = createCoalescedRead(() => { const d = deferred<number>(); runs.push(d); return d.promise }, (v) => applied.push(v))
    const first = r.request()
    const a = r.request()
    const b = r.request()
    const c = r.request()
    expect(runs).toHaveLength(1)
    expect(a).toBe(b)
    expect(b).toBe(c)
    runs[0].resolve(1)
    await first
    await Promise.resolve()
    expect(runs).toHaveLength(2)
    runs[1].resolve(2)
    expect(await a).toBe(2)
    expect(applied).toEqual([1, 2])
  })

  it('an older answer never overwrites a newer one (no overlap at all)', async () => {
    let inFlight = 0
    let most = 0
    const applied: number[] = []
    let n = 0
    const r = createCoalescedRead(async () => {
      const me = ++n
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise((res) => setTimeout(res, me === 1 ? 20 : 1))
      inFlight -= 1
      return me
    }, (v) => applied.push(v))
    await Promise.all([r.request(), r.request(), r.request()])
    expect(most).toBe(1)
    expect(applied).toEqual([1, 2])
  })

  it('a failed read rejects its callers and the next read still runs', async () => {
    let n = 0
    const applied: number[] = []
    const r = createCoalescedRead(async () => { n += 1; if (n === 1) throw new Error('down'); return n }, (v) => applied.push(v))
    const first = r.request()
    const next = r.request()
    await expect(first).rejects.toThrow('down')
    expect(await next).toBe(2)
    expect(applied).toEqual([2])
  })
})

describe('the wait (visual pass, board O15a)', () => {
  const NOW = Date.parse('2026-12-14T12:00:00Z')

  it('minutes since picked; none without a picked time; never below 0', () => {
    expect(waitMinutes({ pickedAt: '2026-12-14T09:50:00Z' }, NOW)).toBe(130)
    expect(waitMinutes({ pickedAt: null }, NOW)).toBeNull()
    expect(waitMinutes({ pickedAt: 'not a date' }, NOW)).toBeNull()
    expect(waitMinutes({ pickedAt: '2026-12-14T12:05:00Z' }, NOW)).toBe(0)
  })

  it('the oldest wait of the list, or null', () => {
    expect(oldestWait([{ pickedAt: '2026-12-14T11:20:00Z' }, { pickedAt: '2026-12-14T09:50:00Z' }, { pickedAt: null }], NOW)).toBe(130)
    expect(oldestWait([{ pickedAt: null }], NOW)).toBeNull()
  })

  it('the waiting row: Picked → Packed, no label, the Problem shelf a branch', () => {
    const segs = waitRowSegments({ picked: 4, packed: 2, shelf: null, hrefs: { picked: '/p', packed: '/k', shelf: '/s' } })
    expect(segs.map((x) => [x.id, x.value, x.href, 'branch' in x])).toEqual([['picked', 4, '/p', false], ['packed', 2, '/k', false], ['shelf', null, '/s', true]])
  })

  it('the board words', () => {
    expect(SCAN_PLACEHOLDER).toBe('Order no., batch, SKU or tracking')
    expect(NEXT_TO_PACK_WORDS).toBe('Next to pack, oldest first')
  })
})
