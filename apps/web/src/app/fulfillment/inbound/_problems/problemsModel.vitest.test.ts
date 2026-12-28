/**
 * ISR v2 IN-13 — the Problems page model (boards I34–I37): the address, the reads, Open = New + Acknowledged, € by the
 * shipment's rate, the tiles and bars, and the status moves (the status shown goes along; skipped rows are named).
 */
import { describe, expect, it } from 'vitest'
import {
  CSV_COLUMNS, bulkBody, bulkWords, changeWords, euroCentsOf, foreignShipments, mergeOpen, moveHeld, movable, parseProblemsParams, problemRow,
  problemsApiQueries, problemsPageHref, reasonBars, reopenBody, rowMove, serializeProblemsParams, supplierBars, tabOf, tilesOf,
  type ProblemItem, type ProblemsAnswer,
} from './problemsModel'

const NOW = Date.parse('2026-12-14T10:00:00Z')

const item = (over: Partial<ProblemItem> = {}): ProblemItem => ({
  id: 'p1', inboundShipmentId: 'S1', inboundShipmentItemId: 'L1', reasonCode: 'SHORT_SHIP', expectedValue: '8', actualValue: '6',
  quantityImpact: 2, costImpactCents: 8500, description: 'Packing list says 8, the carton had 6', photoUrls: [], status: 'REPORTED',
  reportedAt: '2026-12-09T09:40:00Z', reportedBy: null, acknowledgedAt: null, resolvedAt: null, resolutionNotes: null, ageDays: 5,
  shipment: { id: 'S1', reference: null, currencyCode: 'EUR' }, purchaseOrder: { id: 'PO1', poNumber: 'PO-2026-0412' },
  supplier: { id: 'sup1', name: 'Dongguan Riders Gear' },
  line: { id: 'L1', sku: 'GALE-JKT-BLK-XL', product: { title: 'GALE Touring Jacket', variant: 'Black · XL', thumbnailUrl: null } },
  ...over,
})
const answer = (items: ProblemItem[], total = items.length): ProblemsAnswer => ({ items, total, page: 1, pageSize: 200, tabCounts: { open: 4, ack: 2, disputed: 1, closed: 5, all: 12 } })

describe('the address', () => {
  it('defaults to Open; the window keys stay; junk falls back', () => {
    expect(parseProblemsParams('')).toMatchObject({ status: 'open', sort: 'age', page: 1, pageSize: 25 })
    expect(parseProblemsParams('status=ack&reason=wrong_item&sort=cost&pageSize=50')).toMatchObject({ status: 'ack', reason: 'WRONG_ITEM', sort: 'cost', pageSize: 50 })
    expect(parseProblemsParams('status=nope&pageSize=7').status).toBe('open')
    const s = { ...parseProblemsParams(''), status: 'closed' as const }
    expect(serializeProblemsParams(s, 'shipment=S1&tab=problems&status=open')).toBe('shipment=S1&tab=problems&status=closed')
    expect(serializeProblemsParams(parseProblemsParams(''))).toBe('')
    expect(tabOf({ status: 'new' })).toBe('open')
    expect(problemsPageHref({ reference: null, purchaseOrder: { poNumber: 'PO-1' } })).toBe('/fulfillment/inbound/problems?status=all&q=PO-1')
    expect(problemsPageHref({ reference: 'PKL-2598', purchaseOrder: { poNumber: 'PO-1' } })).toBe('/fulfillment/inbound/problems?status=all&q=PO-1')
    expect(problemsPageHref({ reference: 'PKL-2598', purchaseOrder: null })).toBe('/fulfillment/inbound/problems?status=all&q=PKL-2598')
  })
})

describe('the reads', () => {
  it('Open reads New and Acknowledged whole and pages here; other tabs page on the server', () => {
    const open = problemsApiQueries(parseProblemsParams('supplier=sup1'))
    expect(open.merged).toBe(true)
    expect(open.queries).toEqual(['supplierId=sup1&sort=age&tab=open&page=1&pageSize=200', 'supplierId=sup1&sort=age&tab=ack&page=1&pageSize=200'])
    expect(problemsApiQueries(parseProblemsParams('status=closed&page=2')).queries).toEqual(['sort=age&tab=closed&page=2&pageSize=25'])
    expect(problemsApiQueries(parseProblemsParams('status=new')).queries[0]).toContain('tab=open')
  })

  it('merges the two answers, sorted as the server sorts, with one total', () => {
    const a = answer([item({ id: 'b', reportedAt: '2026-12-10T00:00:00Z' })])
    const b = answer([item({ id: 'a', status: 'ACKNOWLEDGED', reportedAt: '2026-11-30T00:00:00Z' })])
    const m = mergeOpen([a, b], { sort: 'age', page: 1, pageSize: 25 })!
    expect(m.items.map((p) => p.id)).toEqual(['a', 'b'])
    expect(m.total).toBe(2)
    expect(mergeOpen([a, null], { sort: 'age', page: 1, pageSize: 25 })).toBeNull()
  })
})

describe('one row', () => {
  it('words: what happened, expected → actual, € first and the foreign amount small, status since', () => {
    const r = problemRow(item(), new Map(), NOW)
    expect(r).toMatchObject({ reason: 'Short', change: 'Expected 8 → Received 6', shipmentName: 'Expected from PO-2026-0412', since: '5 d open', euroCents: 8500 })
    expect(r.money).toEqual({ main: '€85.00', original: null })
    const usd = item({ shipment: { id: 'S2', currencyCode: 'USD' }, costImpactCents: 5000 })
    expect(foreignShipments([usd, item()])).toEqual(['S2'])
    expect(euroCentsOf(usd, new Map([['S2', '0.92']]))).toBe(4600)
    expect(problemRow(usd, new Map([['S2', '0.92']]), NOW).money?.original).toBe('($50.00)')
    expect(euroCentsOf(usd, new Map())).toBeNull()
    // IB-6: the list sends the rate: no shipment read, and the row's rate is used.
    const sent = item({ shipment: { id: 'S3', currencyCode: 'USD', exchangeRate: '0.5' }, costImpactCents: 5000 })
    expect(foreignShipments([sent])).toEqual([])
    expect(euroCentsOf(sent, new Map())).toBe(2500)
    expect(euroCentsOf(item({ shipment: { id: 'S4', currencyCode: 'USD', exchangeRate: null }, costImpactCents: 5000 }), new Map([['S4', '0.9']]))).toBeNull()
    expect(changeWords({ reasonCode: 'WRONG_ITEM', expectedValue: 'Size 32', actualValue: 'Size 34', quantityImpact: 1 })).toBe('Size 32 → Size 34')
    expect(problemRow(item({ description: 'Closed short: rest cancelled', status: 'ACKNOWLEDGED', acknowledgedAt: '2026-12-10T08:00:00Z' }), new Map(), NOW)).toMatchObject({ source: 'Close short' })
  })
})

describe('claims about several lines, and the notes', () => {
  it('🔴 a claim of three products says how many and which; it is found in the CSV by every SKU', () => {
    const line = (sku: string, quantity: number) => ({ itemId: sku, sku, quantity, product: { title: sku, variant: null, thumbnailUrl: sku === 'B' ? 'https://p/b.jpg' : null } })
    const r = problemRow(item({ line: null, inboundShipmentItemId: null, reasonCode: 'QUALITY_ISSUE', expectedValue: null, actualValue: null, quantityImpact: 6, lines: [line('A', 3), line('B', 2), line('C', 1)] }), new Map(), NOW)
    expect(r.product).toEqual({ title: '3 products', sku: 'A, B and 1 more', variant: null, photo: 'https://p/b.jpg' })
    expect([r.change, r.skus]).toEqual(['6 units', ['A', 'B', 'C']])
    expect(CSV_COLUMNS.find((c) => c.key === 'sku')!.value(r)).toBe('A B C')
    // A late delivery names no line and stays "Whole shipment".
    expect(problemRow(item({ line: null, reasonCode: 'LATE_ARRIVAL', lines: [] }), new Map(), NOW).product).toBeNull()
  })
  it('🔴 a problem that was opened again says why, and every earlier note stays readable', () => {
    const steps = [
      { id: 's3', from: 'RESOLVED', to: 'REPORTED', note: 'The credit note was for another order', at: '2026-12-13T09:00:00Z', by: 'u1', byName: 'Test Person' },
      { id: 's2', from: 'DISPUTED', to: 'RESOLVED', note: 'Credit note 12', at: '2026-12-12T09:00:00Z', by: 'me', byName: null },
      { id: 's1:before', from: null, to: 'DISPUTED', note: 'They say it was the carrier', at: null },
    ]
    const r = problemRow(item({ resolutionNotes: 'Credit note 12', steps }), new Map(), NOW, 'me')
    expect(r.again).toBe('Opened again: The credit note was for another order')
    expect(r.steps.map((s) => [s.what.split(' · ')[0], s.what.split(' · ').at(-1), s.note])).toEqual([
      ['Reopened', 'Test Person', 'The credit note was for another order'], ['Resolved', 'You', 'Credit note 12'], ['Earlier note', 'Earlier note', 'They say it was the carrier'],
    ])
    expect(problemRow(item({ status: 'RESOLVED', resolutionNotes: 'Credit note 12', steps: steps.slice(1) }), new Map(), NOW).again).toBeNull()
    expect(problemRow(item({ resolutionNotes: 'An old note' }), new Map(), NOW).steps).toEqual([{ id: 'note', what: 'Note', note: 'An old note' }])
  })
})

describe('tiles and bars', () => {
  it('Open = New + Acknowledged everywhere; bars count open problems by reason and supplier', () => {
    const open = [item(), item({ id: 'p2', reasonCode: 'QUALITY_ISSUE', costImpactCents: null }), item({ id: 'p3', supplier: { id: 'sup2', name: 'Moto Textil' } })].map((p) => problemRow(p, new Map(), NOW))
    const tiles = tilesOf({ counts: answer([]).tabCounts!, kpis: { atStake: [{ currencyCode: 'EUR', cents: 123140 }], unpricedProblems: 2, oldestOpenDays: 15 }, open, disputed: [], closed: [], now: NOW })
    expect(tiles.map((t) => [t.id, t.value])).toEqual([['open', '6'], ['stake', '€1,231.40'], ['oldest', '15 d'], ['disputed', '1'], ['closed', '0']])
    expect(tiles[0].hint).toBe('4 new · 2 acknowledged')
    expect(reasonBars(open).map((b) => [b.label, b.value, b.sub])).toEqual([['Short', 2, '67 %'], ['Quality issue', 1, '33 %']])
    expect(supplierBars(open)[0]).toMatchObject({ id: 'sup1', value: 2 })
  })
})

describe('status moves', () => {
  it('row actions and what a bulk move may take', () => {
    expect(rowMove('REPORTED')?.label).toBe('Acknowledge')
    expect(rowMove('DISPUTED')?.label).toBe('Resolve…')
    expect(rowMove('WAIVED')?.label).toBe('Reopen…')
    const rows = [{ status: 'REPORTED' }, { status: 'ACKNOWLEDGED' }]
    expect(movable(rows, 'ACKNOWLEDGED')).toHaveLength(1)
    expect(moveHeld([{ status: 'ACKNOWLEDGED' }], 'ACKNOWLEDGED')).toMatch(/Only New/)
    expect(moveHeld([], 'RESOLVED')).toMatch(/Tick/)
    expect(moveHeld(rows, 'RESOLVED')).toBeNull()
  })

  it('every row goes with the status shown; skipped rows are named', () => {
    expect(bulkBody([{ id: 'a', status: 'REPORTED' }, { id: 'b', status: 'ACKNOWLEDGED' }], 'RESOLVED', ' CN-2240 ')).toEqual({
      status: 'RESOLVED', resolutionNotes: 'CN-2240', rows: [{ id: 'a', fromStatus: 'REPORTED' }, { id: 'b', fromStatus: 'ACKNOWLEDGED' }],
    })
    // A reopen can say why (28 December 2026): the reason goes along, blank = left out.
    expect(bulkBody([{ id: 'a', status: 'WAIVED' }], 'REPORTED', ' x ')).toEqual({ status: 'REPORTED', resolutionNotes: 'x', rows: [{ id: 'a', fromStatus: 'WAIVED' }] })
    expect(reopenBody('RESOLVED', ' The credit note was for another order ')).toEqual({ status: 'REPORTED', fromStatus: 'RESOLVED', resolutionNotes: 'The credit note was for another order' })
    expect(reopenBody('RESOLVED')).toEqual({ status: 'REPORTED', fromStatus: 'RESOLVED' })
    // A waived claim whose pieces stand in another claim now says so, in the server's words.
    expect(bulkWords({ changed: [], skipped: [{ id: 'b', current: 'WAIVED', why: 'GALE-L: its pieces stand in another claim to the supplier now, so this one cannot be opened again. Work on that one.' }] }, 'REPORTED', new Map([['b', 'PO-1']])).skipped).toContain('PO-1 was skipped: GALE-L: its pieces stand in another claim')
    const w = bulkWords({ changed: ['a'], skipped: [{ id: 'b', current: 'DISPUTED' }] }, 'RESOLVED', new Map([['b', 'PO-1 · Short']]))
    expect(w.done).toBe('1 problem resolved.')
    expect(w.skipped).toBe('PO-1 · Short was skipped: someone disputed it meanwhile. Resolved 1 of 2; that one went through. Load the new numbers and resolve it from Disputed if it still applies.')
  })
})
