/** One table structure (look/TABLE-RULES.md) on the Inbound pages: the pure rules behind the rows. */
import { describe, expect, it } from 'vitest'
import { childRows } from '../../_ui/table/childRows'
import { hasLines, isLineRow, lineRows, lineView, linesWords, shipmentOf, type ArrivalRow, type ArrivalSheetRow } from '../_arrivals/arrivalsModel'
import { otherMoves, rowMove } from '../_problems/problemsModel'
import { versusPo } from '../_window/costsModel'
import { poQty } from '../_window/editModel'

const line = (id: string, over: object = {}) => ({ id, sku: `SKU-${id}`, quantityExpected: 12, quantityReceived: 10, quantityHeld: 2, quantityFailed: 1, quantityScrapped: 0, product: { title: 'Test jacket', variant: 'Black · L', thumbnailUrl: 'l.jpg' }, ...over })
const ship = (id: string, items: ReturnType<typeof line>[], over: object = {}) =>
  ({ id, type: 'SUPPLIER', status: 'RECEIVING', reference: id, expectedAt: null, updatedAt: '2026-12-10T10:00:00Z', items, ...over }) as ArrivalRow

describe('Arrivals: a shipment opens to its lines', () => {
  const a = ship('A', [line('1'), line('2', { product: null, quantityHeld: 0, quantityFailed: 0 })])
  const empty = ship('B', [])
  const open = (ids: string[]) => childRows<ArrivalSheetRow>({ rows: [a, empty], rowId: (r) => r.id, open: new Set(ids), hasChildren: hasLines, childrenOf: lineRows })

  it('the lines stand right under their shipment, with ids of their own', () => {
    expect(open([]).data.map((r) => r.id)).toEqual(['A', 'B'])
    expect(open(['A']).data.map((r) => r.id)).toEqual(['A', 'A~1', 'A~2', 'B'])
  })
  it('the same line in two shipments keeps two ids', () => {
    expect([...lineRows(a), ...lineRows(ship('C', [line('1')]))].map((r) => r.id)).toEqual(['A~1', 'A~2', 'C~1'])
  })
  it('no lines = no chevron, also when it was open', () => {
    expect(hasLines(empty)).toBe(false)
    expect(open(['B']).list).toHaveLength(2)
  })
  it('a line shows its own numbers, its shipment is what a click opens', () => {
    const [first, second] = lineRows(a)
    expect(lineView(first)).toMatchObject({ title: 'Test jacket', sku: 'SKU-1', variant: 'Black · L', photo: 'l.jpg', expected: '12 expected', held: 2, failed: 1 })
    expect(lineView(first).received.words).toBe('10 of 12 · 3 in QC')
    expect(lineView(second)).toMatchObject({ title: 'SKU-2', photo: null, held: 0, failed: 0 })
    expect(shipmentOf(first)).toBe(a)
    expect(isLineRow(a)).toBe(false)
    expect(linesWords(a)).toBe('2 lines')
    expect(linesWords(ship('D', [line('1')]))).toBe('1 line')
  })
  it('the same read gives the same line objects (the grid redraws only what changed)', () => {
    expect(lineRows(a)).toBe(lineRows(a))
  })
})

describe('Problems: the row button and its ⋯ menu', () => {
  it('⋯ holds every other step the server takes from here, never the button again', () => {
    expect(otherMoves('REPORTED').map((m) => m.to)).toEqual(['RESOLVED', 'DISPUTED', 'WAIVED'])
    expect(otherMoves('ACKNOWLEDGED').map((m) => m.to)).toEqual(['DISPUTED', 'WAIVED'])
    expect(otherMoves('DISPUTED').map((m) => m.to)).toEqual(['WAIVED'])
    expect(otherMoves('RESOLVED')).toEqual([])
    for (const st of ['REPORTED', 'ACKNOWLEDGED', 'DISPUTED', 'WAIVED']) expect(otherMoves(st).map((m) => m.to)).not.toContain(rowMove(st)?.to)
  })
})

describe('the PO line', () => {
  const po = { poLine: { id: 'p', quantityOrdered: 60, unitCostCents: 4250 } }
  it('vs PO: same, over, under, in the shipment currency', () => {
    expect(versusPo('42.50', 'USD', po, 'USD')).toMatchObject({ words: 'Same', tone: 'same' })
    expect(versusPo('43.00', 'USD', po, 'USD')).toMatchObject({ words: '+$0.50', tone: 'over', title: 'PO price $42.50' })
    expect(versusPo('40', 'USD', po, 'USD')).toMatchObject({ words: '−$2.50', tone: 'under' })
  })
  it('two currencies are never compared; a missing price is said', () => {
    expect(versusPo('42.50', 'EUR', po, 'USD')).toMatchObject({ words: '$42.50', tone: 'none' })
    expect(versusPo('42.50', 'EUR', { poLine: null }, 'EUR')).toMatchObject({ words: '—', title: 'This line is not from a PO line' })
    expect(versusPo('42.50', 'EUR', { poLine: { id: 'p', quantityOrdered: 1, unitCostCents: null } }, 'EUR').title).toBe('The PO line has no price')
    expect(versusPo('', 'USD', po, 'USD')).toMatchObject({ words: '$42.50', tone: 'none' })
  })
  it('the ordered quantity', () => {
    expect(poQty(po).words).toBe('60')
    expect(poQty({ poLine: null })).toEqual({ words: '—', title: 'This line is not from a PO line' })
  })
})
