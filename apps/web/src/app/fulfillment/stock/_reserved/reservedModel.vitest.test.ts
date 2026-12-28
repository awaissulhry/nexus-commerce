import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RESERVED_PARAMS, clearedReserved, endsOf, openRows, parseReservedParams, refusalWords, reservationsQuery,
  reservedFiltersOn, reservedRow, reservedTiles, serializeReservedParams, type ApiReservation,
} from './reservedModel'

const NOW = Date.parse('2026-12-14T10:42:00Z')
const loc = { id: 'l1', code: 'IT-MAIN', type: 'WAREHOUSE' }
const product = { id: 'p1', sku: 'GALE-JKT-BLK-L', name: 'GALE Touring Jacket', thumbnailUrl: null }

function hold(over: Partial<ApiReservation>): ApiReservation {
  return {
    id: 'r1', quantity: 1, reason: 'MANUAL_HOLD', orderId: null, createdAt: '2026-12-14T08:00:00Z', expiresAt: '2026-12-14T11:29:00Z',
    releasedAt: null, consumedAt: null, status: 'active', location: loc, product, variant: 'Black · L', order: null, source: null, ...over,
  }
}

describe('reserved address', () => {
  it('reads the tab (?kind=), search, type and location; writes back only what differs', () => {
    const s = parseReservedParams('kind=expired&q=gale&type=damaged,manual,nope&location=IT-MAIN&source=hand,EBAY,moon&page=2&product=X')
    expect(s).toEqual({ kind: 'expired', q: 'gale', type: ['manual', 'damaged'], location: ['IT-MAIN'], source: ['EBAY', 'HAND'], page: 2, pageSize: 50 })
    expect(serializeReservedParams(DEFAULT_RESERVED_PARAMS)).toBe('')
    expect(serializeReservedParams(s, 'product=X')).toBe('product=X&kind=expired&q=gale&type=manual%2Cdamaged&location=IT-MAIN&source=EBAY%2CHAND&page=2')
    expect(parseReservedParams('kind=holds').kind).toBe('active')
    expect(reservedFiltersOn(s)).toBe(4)
    expect(clearedReserved(s)).toMatchObject({ kind: 'expired', q: '', type: [], location: [], source: [], page: 1 })
  })

  it('reads the open set as status=active (expired inside) and the settled tabs as they are', () => {
    expect(reservationsQuery('expired', 200, null)).toBe('status=active&limit=200')
    expect(reservationsQuery('consumed', 50, 'c/1')).toBe('status=consumed&limit=50&cursor=c%2F1')
  })

  it('a settled tab takes the filters to the server: it is paged there', () => {
    const s = parseReservedParams('kind=consumed&q=902-7&type=order,fbaSend&location=IT-MAIN&source=ebay')
    expect(decodeURIComponent(reservationsQuery(s.kind, 50, null, s))).toBe('status=consumed&limit=50&kind=order,fbaSend&location=IT-MAIN&source=EBAY&q=902-7')
  })
})

describe('reserved rows', () => {
  it('a manual hold: Release here, the variant in the title', () => {
    const r = reservedRow(hold({}))
    expect(r).toMatchObject({ kindWord: 'Manual', title: 'GALE Touring Jacket · Black · L', canRelease: true, canWriteOff: false, settlesBy: null })
  })

  it('a hold a person made for an order can be given back by a person (it no longer ends after a day)', () => {
    expect(reservedRow(hold({ reason: 'PENDING_ORDER', orderId: 'o1' }))).toMatchObject({ kind: 'order', canRelease: true, canWriteOff: false })
  })

  it('an order hold: source = channel, for = order number, no Release (ends by itself)', () => {
    const r = reservedRow(hold({ reason: 'OPEN_ORDER', orderId: 'o1', order: { channel: 'AMAZON', channelLabel: 'Amazon', marketplace: 'IT', number: '402-8812345-1102231' } }))
    expect(r).toMatchObject({ kind: 'order', source: 'Amazon IT', forWords: '402-8812345-1102231', canRelease: false })
    expect(r.settlesBy).toMatch(/consumed when it ships/)
  })

  it('damaged: Release and Write off; a transfer and an FBA send end by themselves', () => {
    expect(reservedRow(hold({ reason: 'DAMAGED' }))).toMatchObject({ canRelease: true, canWriteOff: true })
    const tr = reservedRow(hold({ reason: 'TRANSFER', source: { kind: 'transfer', transferId: 't', number: 'TR-0043', status: 'READY' } }))
    expect(tr).toMatchObject({ kindWord: 'Transfer', forWords: 'TR-0043', forLine: 'ready', canRelease: false, transferNumber: 'TR-0043' })
    const fba = reservedRow(hold({ reason: 'FBA_SEND', source: { kind: 'fbaSend', planId: 'p', shipments: [{ id: 's', shipmentId: 'FBA15K2', status: 'WORKING' }] } }))
    expect(fba).toMatchObject({ source: 'Outbound', forWords: 'FBA15K2', canRelease: false })
    // Inbound's QC hold is released on Inbound, not here.
    expect(reservedRow(hold({ reason: 'QC_HOLD' }))).toMatchObject({ kindWord: 'Inbound QC', canRelease: false, settlesBy: 'Released on Inbound › QC' })
  })

  it('made by hand: by whom and the note; never an id', () => {
    const made = (over: Partial<ApiReservation>) => reservedRow(hold(over))
    expect(made({ reason: 'PROMOTION', madeBy: { actor: 'cmabcdefghijklmnopqrstuvw', name: 'Anna Test', note: 'for the window' } })).toMatchObject({ source: 'By hand', sourceId: 'HAND', forWords: 'Promotion', forLine: 'by Anna Test · for the window' })
    expect(made({ madeBy: { actor: 'cmabcdefghijklmnopqrstuvw', name: null, note: null } }).forLine).toBe('by A team member')
    expect(made({ madeBy: { actor: 'manual-reserve', name: null, note: null } }).forLine).toBeNull()
    expect(made({}).forLine).toBeNull()
  })

  it('a settled hold offers nothing', () => {
    expect(reservedRow(hold({ status: 'released', releasedAt: '2026-12-14T09:00:00Z' }))).toMatchObject({ canRelease: false, canWriteOff: false, settlesBy: null })
  })
})

describe('ends (it ticks)', () => {
  it('amber under 1 h, red when past, "no end" for a year-long hold', () => {
    expect(endsOf({ kind: 'manual', state: 'active', expiresAt: '2026-12-14T11:29:00Z' }, NOW)).toEqual({ words: 'in 47 min', tone: 'warning', sub: null })
    expect(endsOf({ kind: 'manual', state: 'active', expiresAt: '2026-12-14T11:29:00Z' }, NOW + 60_000)).toMatchObject({ words: 'in 46 min' })
    expect(endsOf({ kind: 'promotion', state: 'expired', expiresAt: '2026-12-14T08:42:00Z' }, NOW)).toEqual({ words: 'ended 2 h ago', tone: 'danger', sub: null })
    expect(endsOf({ kind: 'damaged', state: 'active', expiresAt: '2027-12-14T08:42:00Z' }, NOW).words).toBe('no end')
    expect(endsOf({ kind: 'order', state: 'active', expiresAt: '2026-12-16T10:42:00Z' }, NOW)).toEqual({ words: 'in 2 d', tone: 'neutral', sub: 'ends by itself' })
    expect(endsOf({ kind: 'fbaSend', state: 'active', expiresAt: '2026-12-16T10:42:00Z' }, NOW).words).toBe('until it ships')
    // An order's hold is stored as a year long: it ends when the order ships, not "no end".
    expect(endsOf({ kind: 'order', state: 'active', expiresAt: '2027-12-14T08:42:00Z' }, NOW)).toEqual({ words: 'until it ships', tone: 'neutral', sub: 'ends by itself' })
  })
})

describe('the open set', () => {
  const rows = [
    reservedRow(hold({ id: 'a' })),
    reservedRow(hold({ id: 'b', reason: 'PENDING_ORDER', orderId: 'o1', quantity: 2 })),
    reservedRow(hold({ id: 'c', reason: 'PENDING_ORDER', orderId: 'o1', quantity: 1 })),
    reservedRow(hold({ id: 'd', reason: 'DAMAGED', quantity: 2 })),
    reservedRow(hold({ id: 'e', reason: 'PROMOTION', status: 'expired', quantity: 5 })),
  ]

  it('filters a tab exactly (kind, location, search)', () => {
    expect(openRows(rows, DEFAULT_RESERVED_PARAMS).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(openRows(rows, { ...DEFAULT_RESERVED_PARAMS, kind: 'expired' }).map((r) => r.id)).toEqual(['e'])
    expect(openRows(rows, { ...DEFAULT_RESERVED_PARAMS, type: ['order'] }).map((r) => r.id)).toEqual(['b', 'c'])
    expect(openRows(rows, { ...DEFAULT_RESERVED_PARAMS, location: ['IT-RICCIONE'] })).toEqual([])
    const sold = reservedRow(hold({ id: 'f', reason: 'OPEN_ORDER', orderId: 'o2', order: { channel: 'EBAY', channelLabel: 'eBay', marketplace: 'IT', number: '11-1' } }))
    expect(openRows([...rows, sold], { ...DEFAULT_RESERVED_PARAMS, source: ['EBAY'] }).map((r) => r.id)).toEqual(['f'])
    expect(openRows([...rows, sold], { ...DEFAULT_RESERVED_PARAMS, source: ['HAND'] }).map((r) => r.id)).toEqual(['a', 'd'])
  })

  it('adds up the tiles', () => {
    expect(reservedTiles(rows)).toEqual({ units: 11, forOrders: { units: 3, orders: 1, rows: 2 }, manual: { units: 6, rows: 2 }, damaged: 2, expired: 1 })
  })
})

describe('refusals keep the server words', () => {
  it('ALREADY_SETTLED and pool_hold', () => {
    expect(refusalWords('release', 'ALREADY_SETTLED', 'This hold was already released or written off.')).toEqual({ title: 'Already done', line: 'This hold was already released or written off. Nothing to release.' })
    const pool = refusalWords('release', 'pool_hold', "This hold keeps your stock for another business's order; it is settled by that order.")
    expect(pool.title).toBe("This hold keeps your stock for another business's order; it is settled by that order.")
    expect(pool.line).toBe('Ask them, or wait for it to end. Nothing was released.')
    expect(refusalWords('writeOff', 'NOT_NON_SELLABLE', 'Only damaged or quarantined units can be written off.')).toEqual({ title: 'Only damaged or quarantined units can be written off.', line: 'Nothing was written off.' })
  })
})
