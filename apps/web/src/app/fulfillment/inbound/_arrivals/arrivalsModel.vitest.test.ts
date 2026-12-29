/** ISR v2 IN-2 — Inbound › Arrivals words and numbers (boards I01–I05, I07). */
import { describe, expect, it } from 'vitest'
import { DEFAULT_ARRIVALS_PARAMS, arrivalsApiQuery, hasLegacyArrivalsKeys, parseArrivalsParams, serializeArrivalsParams } from '../_lib/inboundParams'
import { inboundStripSegments } from '../_shell/inboundStripModel'
import {
  ARRIVALS_CSV_COLUMNS, ARRIVALS_SORT_OPTIONS, arrivingSegments, clearArrivalsFilters, arrivingSelected, closedShort, countWords, emptyWords, etaView, flagsView, hasArrivalsFilters,
  itemsView, kpisFrom, liveNoteWords, pressArriving, receivedSegments, receivedView, rowAction, shipmentSub, shipmentTitle, statusSub,
  statusWords, trackingView, trashKeptWords, trashSplit, typeTag, type ArrivalLine, type ArrivalRow,
} from './arrivalsModel'

// Mon 14 Dec 2026, 10:42 in Rome.
const NOW = Date.parse('2026-12-14T09:42:00Z')

const line = (sku: string, expected: number, over: Partial<ArrivalLine> = {}): ArrivalLine => ({
  id: `l-${sku}`, sku, quantityExpected: expected, quantityReceived: 0, ...over,
})

const row = (over: Partial<ArrivalRow> = {}): ArrivalRow => ({
  id: 'ship_0000418', type: 'SUPPLIER', status: 'SUBMITTED', reference: null, expectedAt: null, updatedAt: '2026-12-09T17:02:00Z',
  warehouse: { code: 'IT-MAIN', name: 'Main' },
  purchaseOrder: { poNumber: 'PO-2026-0418', supplierId: 's1', supplier: { id: 's1', name: 'Pakistan Leatherworks' } },
  items: [line('XAVIA-GLV-RED-L', 20, { product: { title: 'XAVIA Summer Gloves', variant: 'Red · L', thumbnailUrl: 'https://img/x.jpg' } }), line('XAVIA-GLV-RED-M', 20), line('XAVIA-GLV-RED-S', 20)],
  flags: { openProblems: 0, qcUnits: 0 },
  _count: { attachments: 0, discrepancies: 0 },
  ...over,
})

describe('the Shipment cell', () => {
  it('a PO shipment with no reference is named by its PO, over supplier · warehouse (I01)', () => {
    const r = row()
    expect(shipmentTitle(r)).toBe('PO-2026-0418')
    expect(shipmentSub(r)).toBe('Pakistan Leatherworks · IT-MAIN')
    expect(typeTag(r.type)).toEqual({ label: 'Supplier', tone: 'neutral' })
  })

  it('the PO names it; the supplier\'s own reference goes under it, never one that only repeats the PO', () => {
    const r = row({ reference: 'DRG-INV-88341' })
    expect(shipmentTitle(r)).toBe('PO-2026-0418')
    expect(shipmentSub(r)).toBe('DRG-INV-88341 · Pakistan Leatherworks · IT-MAIN')
    expect(shipmentSub(row({ reference: 'Expected from PO-2026-0418' }))).toBe('Pakistan Leatherworks · IT-MAIN')
    expect(shipmentTitle(row({ type: 'MANUFACTURING', reference: 'MOSS trousers run 12', purchaseOrder: null }))).toBe('MOSS trousers run 12')
  })

  it('own manufacturing, old FBA and old transfer rows say what they are (I01, I05)', () => {
    expect(shipmentSub(row({ type: 'MANUFACTURING', reference: 'MOSS trousers run 12', purchaseOrder: null }))).toBe('Own manufacturing · IT-MAIN')
    expect(typeTag('FBA').label).toBe('Old FBA')
    expect(shipmentSub(row({ type: 'FBA', fbaShipmentId: 'FBA15JX02', purchaseOrder: null }))).toBe('To Amazon, read only · IT-MAIN')
    expect(shipmentTitle(row({ type: 'FBA', fbaShipmentId: 'FBA15JX02', purchaseOrder: null }))).toBe('FBA15JX02')
    expect(shipmentTitle(row({ purchaseOrder: null, workOrder: { id: 'w', quantity: 48 } }))).toBe('Work order × 48')
  })
})

describe('status', () => {
  it('the board words and tones', () => {
    expect(statusWords('SUBMITTED')).toEqual({ label: 'Expected', tone: 'info' })
    expect(statusWords('PARTIALLY_RECEIVED')).toEqual({ label: 'Part received', tone: 'warning' })
    expect(statusWords('CLOSED')).toEqual({ label: 'Closed', tone: 'neutral' })
    expect(statusWords('WHATEVER').label).toBe('WHATEVER')
  })

  it('"not started" under an arrived shipment with nothing received; "Closed short −N" (I02, I04)', () => {
    expect(statusSub(row({ status: 'ARRIVED' }))).toBe('not started')
    expect(statusSub(row({ status: 'ARRIVED', items: [line('A', 5, { quantityReceived: 1 })] }))).toBeNull()
    expect(closedShort(row({ status: 'CLOSED', items: [line('A', 60, { quantityReceived: 58 })] }))).toBe(2)
    expect(closedShort(row({ status: 'RECEIVED', items: [line('A', 60, { quantityReceived: 58 })] }))).toBe(0)
  })
})

describe('Items and Received', () => {
  it('first product, +n more, its SKU and lines · units', () => {
    const v = itemsView(row())
    expect(v).toMatchObject({ title: 'XAVIA Summer Gloves', more: 2, sku: 'XAVIA-GLV-RED-L', photo: 'https://img/x.jpg', words: '3 lines · 60 units' })
    expect(itemsView(row({ items: [line('AIREON-HLM-BLK-56', 24)] })).words).toBe('1 line · 24 units')
  })

  it('the meter splits received into passed / held / failed / scrapped (I02)', () => {
    const v = receivedView(row({ status: 'PARTIALLY_RECEIVED', items: [line('A', 60, { quantityReceived: 56, quantityHeld: 4, quantityFailed: 2 })] }))
    expect(v).toMatchObject({ expected: 60, received: 56, passed: 50, held: 4, failed: 2, words: '56 of 60 · 6 in QC' })
    expect(receivedSegments(v).map((x) => [x.id, x.value, x.tone])).toEqual([['passed', 50, 'good'], ['held', 4, 'warn'], ['failed', 2, 'bad'], ['scrapped', 0, 'neutral']])
  })

  it('over, short and cancelled (I04)', () => {
    expect(receivedView(row({ status: 'RECEIVED', items: [line('A', 40, { quantityReceived: 42 })] })).words).toBe('42 of 40 · +2 over')
    expect(receivedView(row({ status: 'CLOSED', items: [line('A', 60, { quantityReceived: 58 })] })).words).toBe('58 of 60 · 2 short')
    expect(receivedView(row({ status: 'CANCELLED', items: [line('A', 80)] })).words).toBe('Cancelled · 0 of 80')
  })
})

describe('ETA (I01, I03, I07)', () => {
  it('late in Rome days, the bar full at 7 days', () => {
    const v = etaView(row({ expectedAt: '2026-12-09T10:00:00Z' }), NOW)
    expect(v).toMatchObject({ kind: 'late', days: 5, words: '5 d late', sub: 'Wed 9 Dec' })
    expect(v.kind === 'late' && v.fill).toBeCloseTo(5 / 7)
    const old = etaView(row({ expectedAt: '2026-11-20T10:00:00Z' }), NOW)
    expect(old.kind === 'late' && old.fill).toBe(1)
  })

  it('a Rome day, not a UTC one: 23:30 UTC on the 13th is the 14th in Rome (today)', () => {
    expect(etaView(row({ expectedAt: '2026-12-13T23:30:00Z' }), NOW)).toMatchObject({ kind: 'today', words: 'Today' })
  })

  it('later: tomorrow, in n d; no ETA', () => {
    expect(etaView(row({ expectedAt: '2026-12-16T10:00:00Z' }), NOW)).toMatchObject({ kind: 'plain', words: 'In 2 d', sub: 'Wed 16 Dec' })
    expect(etaView(row({ expectedAt: '2026-12-15T10:00:00Z' }), NOW)).toMatchObject({ words: 'Tomorrow' })
    expect(etaView(row(), NOW)).toMatchObject({ words: 'No ETA', muted: true })
  })

  it('arrived: the day, then how it went against the ETA (I02)', () => {
    const late = row({ status: 'PARTIALLY_RECEIVED', expectedAt: '2026-12-05T10:00:00Z', arrivedAt: '2026-12-09T10:00:00Z', items: [line('A', 60, { quantityReceived: 56 })] })
    expect(etaView(late, NOW)).toMatchObject({ words: 'Arrived 9 Dec', sub: 'ETA was 5 Dec · 4 d late' })
    const fresh = row({ status: 'ARRIVED', expectedAt: '2026-12-14T08:00:00Z', arrivedAt: '2026-12-14T07:15:00Z' })
    expect(etaView(fresh, NOW)).toMatchObject({ words: 'Arrived today', sub: 'Arrived 08:15 · not started' })
  })

  it('done: the verb and the day; more than ordered (I04)', () => {
    expect(etaView(row({ status: 'CLOSED', closedAt: '2026-12-04T10:00:00Z' }), NOW)).toMatchObject({ words: 'Closed 4 Dec', sub: null })
    expect(etaView(row({ status: 'RECEIVED', closedAt: '2026-12-02T10:00:00Z', items: [line('A', 40, { quantityReceived: 42 })] }), NOW))
      .toMatchObject({ words: 'Received 2 Dec', sub: '2 more than ordered' })
  })
})

describe('Carrier · tracking (I03)', () => {
  it('a known carrier builds the link; the shipment\'s own link wins and says so', () => {
    expect(trackingView({ carrierCode: 'dhl', trackingNumber: 'JD014600006281', trackingUrl: null }))
      .toEqual({ carrier: 'DHL Express', number: 'JD014600006281', href: expect.stringContaining('tracking-id=JD014600006281'), ownLink: false })
    expect(trackingView({ carrierCode: 'BRT', trackingNumber: '0512 3390 1182', trackingUrl: 'https://track.example/x' }))
      .toEqual({ carrier: 'BRT', number: '0512 3390 1182', href: 'https://track.example/x', ownLink: true })
  })

  it('no link for an unknown carrier or a non-web URL; nothing at all → no tracking', () => {
    expect(trackingView({ carrierCode: 'ACME', trackingNumber: '123', trackingUrl: 'javascript:alert(1)' })).toEqual({ carrier: 'ACME', number: '123', href: null, ownLink: false })
    expect(trackingView({ carrierCode: null, trackingNumber: null, trackingUrl: null })).toEqual({ carrier: null, number: null, href: null, ownLink: false })
  })
})

describe('flags, action', () => {
  it('open problems, units in QC and files from the row flags (not all-time counts)', () => {
    const f = flagsView(row({ flags: { openProblems: 2, qcUnits: 6 }, _count: { attachments: 3, discrepancies: 9 } }), NOW)
    expect(f).toMatchObject({ problems: 2, qcUnits: 6, files: 3, none: false, updated: '9 Dec 18:02' })
    expect(flagsView(row(), NOW).none).toBe(true)
  })

  it('Receive while goods can come in, Open on a draft, Decide QC on a done row in QC, none on old rows or in trash', () => {
    expect(rowAction(row())?.label).toBe('Receive')
    expect(rowAction(row({ status: 'DRAFT' }))?.label).toBe('Open')
    expect(rowAction(row({ status: 'RECEIVED', flags: { openProblems: 0, qcUnits: 5 } }))?.label).toBe('Decide QC')
    expect(rowAction(row({ status: 'CLOSED' }))).toBeNull()
    expect(rowAction(row({ type: 'FBA' }))).toBeNull()
    expect(rowAction(row(), true)).toBeNull()
    // A person who may not receive goods: the button opens the shipment, and says so.
    expect(rowAction(row(), false, false)).toEqual({ kind: 'open', label: 'Open' })
  })
})

describe('the bars (IB-3)', () => {
  const body = { arriving: { shipments: 6, units: 808, parts: { late: 2, today: 1, week: 3, later: 0, none: 0 } }, today: { due: 2, arrived: 1, notHere: 1, unitsIn: 24 }, typeCounts: { SUPPLIER: 9 }, statusCounts: { DRAFT: 1, bad: -1 } }

  it('reads the kpis block; a broken part is null, never zeros', () => {
    const k = kpisFrom(body)
    expect(k.arriving?.parts.week).toBe(3)
    expect(k.today?.unitsIn).toBe(24)
    expect(k.statusCounts).toEqual({ DRAFT: 1 })
    expect(kpisFrom({ arriving: { shipments: 1, units: 1, parts: { late: 1 } } }).arriving).toBeNull()
    expect(kpisFrom(null)).toEqual({ arriving: null, today: null, typeCounts: {}, statusCounts: {} })
  })

  it('Arriving parts in order; a part with nothing is held with its reason', () => {
    const segs = arrivingSegments(kpisFrom(body).arriving)
    expect(segs.map((x) => [x.id, x.value, x.tone])).toEqual([['late', 2, 'bad'], ['today', 1, 'warn'], ['week', 3, 'cat-1'], ['later', 0, 'seq-2'], ['none', 0, 'neutral']])
    expect(segs[3].heldReason).toBe('Nothing is due later')
  })

  it('Late toggles the Late filter (I07); another part toggles the ETA filter; Esc clears both', () => {
    let st = pressArriving({ ...DEFAULT_ARRIVALS_PARAMS, page: 3 }, 'late')
    expect(st).toMatchObject({ late: true, page: 1 })
    st = pressArriving(st, 'week')
    st = pressArriving(st, 'today')
    expect(st.eta).toEqual(['today', 'week'])
    expect(arrivingSelected(st)).toEqual(['late', 'today', 'week'])
    expect(pressArriving(st, 'late').late).toBe(false)
    expect(pressArriving(st, null)).toMatchObject({ late: false, eta: [] })
  })
})

describe('Move to trash (I02, fix of B9)', () => {
  it('a shipment that received stock stays; the rest can go', () => {
    const kept = row({ id: 'a', purchaseOrder: { poNumber: 'PO-2026-0412' }, items: [line('A', 60, { quantityReceived: 56 })] })
    const free = row({ id: 'b', reference: 'PO-2026-0402' })
    expect(trashSplit([kept, free])).toEqual({ movable: [free], kept: [kept] })
    expect(trashKeptWords(kept)).toBe('PO-2026-0412 received 56 units. Close it short instead.')
  })
})

describe('page words', () => {
  it('live note, counts, empty states', () => {
    expect(liveNoteWords(null, true)).toBe('Reading…')
    expect(liveNoteWords(NOW, true)).toMatch(/^Updated \d\d:\d\d · live$/)
    expect(liveNoteWords(NOW, false)).toMatch(/^Updated \d\d:\d\d$/)
    expect(countWords(1, false)).toBe('1 shipment')
    expect(countWords(2, true)).toBe('2 shipments in trash')
    expect(emptyWords({ stage: 'in-transit', trash: false, late: false }, false).title).toBe('Nothing in transit')
    expect(emptyWords({ stage: 'in-transit', trash: false, late: false }, true).title).toBe('No shipments match')
    expect(emptyWords({ stage: 'all', trash: true, late: false }, false).title).toBe('Trash is empty')
  })

  it('filters beyond the stage', () => {
    expect(hasArrivalsFilters(DEFAULT_ARRIVALS_PARAMS)).toBe(false)
    expect(hasArrivalsFilters({ ...DEFAULT_ARRIVALS_PARAMS, supplier: ['own'] })).toBe(true)
  })

  it('X07: Urgent is a filter Clear drops; Sort offers "Urgent first, then ETA", the default stays ETA, soonest', () => {
    const urgent = { ...DEFAULT_ARRIVALS_PARAMS, urgent: true, page: 3 }
    expect(hasArrivalsFilters(urgent)).toBe(true)
    expect(clearArrivalsFilters(urgent)).toMatchObject({ urgent: false, page: 1 })
    expect(ARRIVALS_SORT_OPTIONS.map((o) => o.label)).toEqual(['ETA, soonest', 'Urgent first, then ETA', 'Newest first', 'Last updated'])
    expect(DEFAULT_ARRIVALS_PARAMS.sort).toBe('eta')
  })

  it('CSV has one column per board fact', () => {
    const r = row({ flags: { openProblems: 1, qcUnits: 2 } })
    const out = Object.fromEntries(ARRIVALS_CSV_COLUMNS.map((c) => [c.header, c.value(r)]))
    expect(out).toMatchObject({ Shipment: 'PO-2026-0418', Status: 'Expected', Supplier: 'Pakistan Leatherworks', 'Units expected': 60, 'Units in QC': 2, 'Open problems': 1 })
  })
})

describe('the address: sort and All stages\' Status chip (I01, I05)', () => {
  const api = (search: string) => Object.fromEntries(new URLSearchParams(arrivalsApiQuery(parseArrivalsParams(search))))

  it('sort round-trips, ETA soonest is the default and goes to the API as expectedAt asc', () => {
    expect(parseArrivalsParams('').sort).toBe('eta')
    expect(api('')).toMatchObject({ sortBy: 'expectedAt', sortDir: 'asc' })
    expect(serializeArrivalsParams({ ...DEFAULT_ARRIVALS_PARAMS, sort: 'updated' })).toBe('sort=updated')
    expect(api('sort=newest')).toMatchObject({ sortBy: 'createdAt', sortDir: 'desc' })
    expect(parseArrivalsParams('sort=nope').sort).toBe('eta')
  })

  it('beside stage=all, status is the Status chip (Open expands to its 7); without a stage it stays the old key', () => {
    const st = parseArrivalsParams('stage=all&status=OPEN,RECONCILED')
    expect(st).toMatchObject({ stage: 'all', statuses: ['OPEN', 'RECONCILED'] })
    expect(hasLegacyArrivalsKeys('stage=all&status=OPEN')).toBe(false)
    expect(serializeArrivalsParams(st)).toBe('stage=all&status=OPEN%2CRECONCILED')
    expect(api('stage=all&status=OPEN,RECONCILED').status).toBe('DRAFT,SUBMITTED,IN_TRANSIT,ARRIVED,RECEIVING,PARTIALLY_RECEIVED,RECEIVED,RECONCILED')
    expect(parseArrivalsParams('status=IN_TRANSIT')).toMatchObject({ stage: 'in-transit', statuses: [] })
    expect(hasLegacyArrivalsKeys('status=IN_TRANSIT')).toBe(true)
    expect(parseArrivalsParams('stage=done&status=CLOSED').statuses).toEqual([])
  })
})

describe('the strip as the stage switch', () => {
  it('pressing the current node again shows All stages (I05); pressing Late again clears it (I07)', () => {
    const href = (current: Parameters<typeof inboundStripSegments>[1]) => Object.fromEntries(inboundStripSegments(null, current).map((x) => [x.id, x.href]))
    expect(href('inTransit').inTransit).toBe('/fulfillment/inbound?stage=all')
    expect(href('inTransit').expected).toBe('/fulfillment/inbound')
    expect(href('late').late).toBe('/fulfillment/inbound?stage=all')
    expect(href(null).late).toBe('/fulfillment/inbound?stage=all&late=1')
  })
})
