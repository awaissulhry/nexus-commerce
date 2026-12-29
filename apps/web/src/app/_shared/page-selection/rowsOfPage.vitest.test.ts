import { describe, expect, it } from 'vitest'
import { rowsOfPage } from './rowsOfPage'

const grid = (levels: string) => { const rows = [...levels].map((l, i) => ({ level: Number(l), i })); return (page: number, size: number) => rowsOfPage(rows.length, (i) => rows[i], page, size).map((r) => r.i) }

describe('the rows of one page', () => {
  it('🔴 only the page on the screen, though the pages before and after it are read', () => {
    expect(grid('000000')(0, 2)).toEqual([0, 1])
    expect(grid('000000')(1, 2)).toEqual([2, 3])
    expect(grid('00000')(2, 2)).toEqual([4])
  })
  it('an open family stands whole on the page of its product, and moves nothing to another page', () => {
    expect(grid('0011100')(0, 2)).toEqual([0, 1, 2, 3, 4])
    expect(grid('0011100')(1, 2)).toEqual([5, 6])
  })
  it('🔴 the lines under an open row (a pick row and its parcels) are no rows of the page: they move nothing and are not ticked', () => {
    const rows = [{ level: 0, i: 0 }, { level: 0, i: 1, detail: true }, { level: 0, i: 2 }, { level: 0, i: 3 }]
    expect(rowsOfPage(rows.length, (i) => rows[i], 0, 2).map((r) => r.i)).toEqual([0, 2])
    expect(rowsOfPage(rows.length, (i) => rows[i], 1, 2).map((r) => r.i)).toEqual([3])
  })
  it('🔴 a grid without pages: every row in sight, also behind the hundredth', () => {
    expect(rowsOfPage(150, (i) => ({ level: 0, i }), 0, Number.POSITIVE_INFINITY)).toHaveLength(150)
  })
  it('nothing there', () => { expect(grid('')(0, 100)).toEqual([]); expect(grid('00')(3, 100)).toEqual([]) })
})
