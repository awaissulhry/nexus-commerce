import { describe, expect, it, vi } from 'vitest'
import { createHeaderPaste } from '@/design-system/grid/sheet/headerPaste'
import { withoutClipboardEnd } from './withoutClipboardEnd'

const COLUMNS = [{ colId: 'brand', headerName: 'Brand' }, { colId: 'material', headerName: 'Material' }, { colId: 'color', headerName: 'Color' }]
const api = {
  getAllDisplayedColumns: () => COLUMNS.map((c) => ({ getColId: () => c.colId })),
  getCellRanges: () => [],
  getFocusedCell: () => ({ rowIndex: 0, column: { getColId: () => 'brand' } }),
}
const byName = () => createHeaderPaste<object>({ columns: () => COLUMNS, announce: vi.fn() }, () => {}).processDataFromClipboard
const paste = (data: string[][]) => withoutClipboardEnd(byName())({ data, api } as never)

describe('a block copied from Excel, read by the table itself', () => {
  it('🔴 pastes by column name only the rows of the block, never a row of empty cells under it', () => {
    // The fault: without the wrapper the line end comes back as one more row that empties every named column.
    expect(byName()({ data: [['Brand', 'Color'], ['Acme', 'Red'], ['']], api } as never)).toEqual([['Acme', '', 'Red'], ['', '', '']])
    expect(paste([['Brand', 'Color'], ['Acme', 'Red'], ['']])).toEqual([['Acme', '', 'Red']])
  })

  it('keeps an empty cell in the middle and an empty row of the block', () => {
    expect(paste([['Brand', 'Color'], ['Acme', ''], ['', ''], ['Bolt', 'Blue'], ['']]))
      .toEqual([['Acme', '', ''], ['', '', ''], ['Bolt', '', 'Blue']])
  })

  it('gives a block it leaves as it is back whole, so the grid takes the line end off once', () => {
    const block = [['Acme'], [''], ['']]
    expect(paste(block)).toBe(block)
  })

  it('leaves alone a block without a line end, one empty cell, and nothing to paste', () => {
    expect(paste([['Brand', 'Color'], ['Acme', 'Red']])).toEqual([['Acme', '', 'Red']])
    const empty = [['']]
    expect(paste(empty)).toBe(empty)
    expect(withoutClipboardEnd(() => null)({ data: [['ZZ-1'], ['']] })).toBeNull()
  })
})
