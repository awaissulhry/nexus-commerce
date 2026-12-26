import { describe, expect, it } from 'vitest'
import { measuresItsRows, rowsHoldTheirWords } from './rowsHoldTheirWords'

/** Rows as AG draws them, with the heights given: [row, ...its cells]. */
const drawn = (rows: number[][]) => ({
  querySelectorAll: () => rows.map(([offsetHeight, ...cells]) => ({ offsetHeight, querySelectorAll: () => cells.map((h) => ({ offsetHeight: h })) })),
}) as unknown as ParentNode

describe('rows that measure themselves', () => {
  it('knows them by a column, also inside a group, or by the default of all columns', () => {
    expect(measuresItsRows([{ colId: 'a' }, { colId: 'b' }])).toBe(false)
    expect(measuresItsRows([{ colId: 'a' }, { headerName: 'G', children: [{ colId: 'b', autoHeight: true }] }])).toBe(true)
    expect(measuresItsRows([{ colId: 'a' }], { autoHeight: true })).toBe(true)
    expect(measuresItsRows(null)).toBe(false)
  })

  it('waits while a row is lower than its words, and while there are no words yet', () => {
    expect(rowsHoldTheirWords(drawn([]))).toBe(false)
    expect(rowsHoldTheirWords(drawn([[28, 0, 0]]))).toBe(false)
    expect(rowsHoldTheirWords(drawn([[28, 16], [28, 64, 51]]))).toBe(false)
    expect(rowsHoldTheirWords(drawn([[28, 16], [66, 64, 51]]))).toBe(true)
  })
})
