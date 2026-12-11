/**
 * Outbound › Pack home (ov2/pack-home; boards O15aPackHome, O15aPackHomePhone) — the pure logic: rows from the Picked
 * read, the Label column's words from bulk rates, the Problem shelf count, and scan matching.
 */
import { describe, expect, it } from 'vitest'
import type { PickListAnswer } from '../_pick/pickModel'
import {
  BULK_RATES_MAX, HELD_COUNT_QUERY, PICKED_QUERY,
  heldCountFrom, hitWords, labelWords, lookupFailedWords, lookupWords, matchPicked, nextToPack, noMatchWords, phoneTitle,
  queueWords, rateChunks, ratesFailed, ratesFrom, readFailWords, unitWord, viaWords, whoWords,
} from './packHomeModel'

type Ship = PickListAnswer['warehouses'][number]['shipments'][number] & { held?: boolean }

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

const ROWS = nextToPack(answer([{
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
    ship('p9', { held: true, createdAt: '2026-12-01T08:00:00.000Z' }),
  ],
}, {
  code: 'UNASSIGNED', id: null, shipments: [ship('p2', { orderRef: '#4466', orderChannel: 'SHOPIFY', marketplace: null, customerName: 'Léa Rochat', createdAt: '2026-12-08T08:30:00.000Z' })],
}]))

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

  it('a SKU → the oldest picked parcel that holds it', () => {
    const m = matchPicked(ROWS, 'moss-boot-brn-43')
    expect(m).toMatchObject({ kind: 'hit', via: 'SKU', why: 'MOSS-BOOT-BRN-43 — the oldest picked parcel that holds it' })
    const helmet = matchPicked(ROWS, 'XAVIA-HLM-WHT-M')
    expect(helmet.kind === 'hit' && helmet.row.id).toBe('p2')
  })

  it('a batch code → its next parcel, and how many are left', () => {
    const m = matchPicked(ROWS, 'B-261208-03')
    expect(m).toMatchObject({ kind: 'hit', via: 'Batch', why: 'Batch B-261208-03 — its next parcel to pack (2 left)' })
    expect(m.kind === 'hit' && m.row.id).toBe('p4')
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

  it('nothing picked matches (a held parcel included) → none', () => {
    expect(matchPicked(ROWS, 'XAVIA-NOPE-1')).toEqual({ kind: 'none' })
    expect(matchPicked(ROWS, 'ref-p9')).toEqual({ kind: 'none' })
    expect(matchPicked(ROWS, '   ')).toEqual({ kind: 'none' })
  })

  it('the success banner: kind and order no., then why · who · units', () => {
    const m = matchPicked(ROWS, '305-7712004-6620138')
    if (m.kind !== 'hit') throw new Error('expected a hit')
    expect(hitWords(m.via, m.row, m.why)).toEqual({ title: 'Order: 305-7712004-6620138', detail: 'Order number · Amazon DE · Lukas Berger · 3 units' })
  })
})

describe('lookup in Shipments (a tracking no.)', () => {
  const label = { id: 's9', orderId: 'o9', status: 'LABEL_PRINTED', trackingNumber: '00340434161094042557', order: { channelOrderId: '13-11902-45120', channel: 'EBAY', marketplace: 'EBAY-GLOBAL' } }

  it('a tracking no. past packing → Already packed, what and where', () => {
    expect(lookupWords(ROWS, '00340434161094042557', [label])).toEqual({
      kind: 'packed', why: 'Tracking 00340434161094042557 is 13-11902-45120 (eBay), label printed', orderId: 'o9', shipmentId: 's9',
    })
  })

  it('an order no. that is packed already says so by the order', () => {
    expect(lookupWords(ROWS, '13-11902-45120', [{ ...label, trackingNumber: null, status: 'PACKED' }])).toMatchObject({ kind: 'packed', why: 'Order 13-11902-45120 (eBay) is packed' })
  })

  it('a tracking no. of a picked parcel in the list → that row', () => {
    const m = lookupWords(ROWS, 'TRK-1', [{ id: 'p1', orderId: 'o_p1', status: 'PICKED', trackingNumber: 'trk-1' }])
    expect(m).toMatchObject({ kind: 'hit', why: 'Tracking TRK-1' })
  })

  it('only the exact code counts; a parcel not packed yet (or nothing) → none', () => {
    expect(lookupWords(ROWS, '0034', [label])).toEqual({ kind: 'none' })
    expect(lookupWords(ROWS, 'ref-p9', [{ id: 'p9', orderId: 'o', status: 'ON_HOLD', order: { channelOrderId: 'ref-p9' } }])).toEqual({ kind: 'none' })
    expect(lookupWords(ROWS, 'x', [])).toEqual({ kind: 'none' })
  })

  it('words: no match, a failed lookup, a failed read', () => {
    expect(noMatchWords(' XAVIA-NOPE-1 ')).toBe('Nothing picked matches "XAVIA-NOPE-1" and no shipment has that tracking. Check the parcel is picked, or look it up in Shipments.')
    expect(lookupFailedWords('ABC', 'Nexus answered 500.')).toBe('Nothing picked matches "ABC", and the tracking lookup in Shipments failed: Nexus answered 500. Scan again to retry.')
    expect(readFailWords(403, null, 'the picked parcels')).toBe('You need the View inventory permission to see the picked parcels.')
    expect(readFailWords(500, { error: 'boom' }, 'x')).toBe('boom')
    expect(readFailWords(502, null, 'x')).toBe('Nexus answered 502.')
  })
})
