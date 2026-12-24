/**
 * A number typed in the Matrix. The browser's number field dropped a decimal comma: "29,90" in a Price cell reached the
 * server as 2990. The cell takes the typed text, and its own setter reads it.
 */
import { describe, expect, it } from 'vitest'

import { buildMatrixColumns } from './columns'
import type { MatrixCells } from './contract'
import { buildPreviewMatrix } from './fixtures'

const read = buildPreviewMatrix('p', [{ id: 'v1', sku: 'V1', isParent: false, basePrice: 40, status: 'ACTIVE' }] as never,
  [{ channel: 'EBAY', market: 'IT', label: 'eBay · IT', connected: true, accountId: 'a' }])

type Def = { colId?: string; children?: Def[]; cellEditor?: unknown; valueSetter?: (p: { data: { id: string }; newValue: unknown; oldValue: unknown }) => boolean }
const refused: string[] = []
const cells = structuredClone(read.rows[0].cells) as Record<string, MatrixCells>
const defs = buildMatrixColumns({
  coordinates: read.coordinates, cellsOf: (_id: string, key: string) => cells[key] ?? null, rowOf: () => read.rows[0], tracker: null, sheetColumns: [], locale: 'it', market: 'IT',
  axesRef: { current: [] }, rowMenuRef: { current: () => [] }, onPickFulfilment: () => undefined, rowsRef: { current: [] }, onValueRefused: (reason: string) => refused.push(reason),
} as never) as Def[]
const column = (colId: string) => defs.flatMap(d => d.children ?? [d]).find(d => d.colId === colId)!
const type = (colId: string, text: string) => column(colId).valueSetter!({ data: { id: 'v1' }, newValue: text, oldValue: null })

describe('a number typed in a Matrix cell', () => {
  it.each(['EBAY:IT.price', 'EBAY:IT.syncQty', 'EBAY:IT.syncBuffer'])('%s takes text, not a browser number field', colId => {
    expect(column(colId).cellEditor).toBe('agTextCellEditor')
  })
  it('a decimal comma is a decimal: 29,90 is 29.90, never 2990', () => {
    expect(type('EBAY:IT.price', '29,90')).toBe(true)
    expect(cells['EBAY:IT'].price!.value).toBe(29.9)
    expect(type('EBAY:IT.price', '1.234,50')).toBe(true)
    expect(cells['EBAY:IT'].price!.value).toBe(1234.5)
  })
  it('a price that reads two ways, or a word, keeps the old value and says why', () => {
    refused.length = 0
    expect(type('EBAY:IT.price', '1.050')).toBe(false)
    expect(type('EBAY:IT.price', 'abc')).toBe(false)
    expect(cells['EBAY:IT'].price!.value).toBe(1234.5)
    expect(refused).toEqual(['"1.050" can be read two ways: write 1050 or 1.05', 'A price is zero or more'])
  })
})
