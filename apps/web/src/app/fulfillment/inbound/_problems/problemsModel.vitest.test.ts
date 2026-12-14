/**
 * ISR v2 IN-13 — the Problems page model (boards I34–I37): the address, the reads, Open = New + Acknowledged, € by the
 * shipment's rate, the tiles and bars, and the status moves (the status shown goes along; skipped rows are named).
 */
import { describe, expect, it } from 'vitest'
import {
  bulkBody, bulkWords, changeWords, euroCentsOf, foreignShipments, mergeOpen, moveHeld, movable, parseProblemsParams, problemRow,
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
    expect(bulkBody([{ id: 'a', status: 'WAIVED' }], 'REPORTED', 'x')).toEqual({ status: 'REPORTED', rows: [{ id: 'a', fromStatus: 'WAIVED' }] })
    expect(reopenBody('RESOLVED')).toEqual({ status: 'REPORTED', fromStatus: 'RESOLVED' })
    const w = bulkWords({ changed: ['a'], skipped: [{ id: 'b', current: 'DISPUTED' }] }, 'RESOLVED', new Map([['b', 'PO-1 · Short']]))
    expect(w.done).toBe('1 problem resolved.')
    expect(w.skipped).toBe('PO-1 · Short was skipped: someone disputed it meanwhile. Resolved 1 of 2; that one went through. Load the new numbers and resolve it from Disputed if it still applies.')
  })
})
