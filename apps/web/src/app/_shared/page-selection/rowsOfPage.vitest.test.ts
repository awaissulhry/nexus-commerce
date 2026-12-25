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
  it('nothing there', () => { expect(grid('')(0, 100)).toEqual([]); expect(grid('00')(3, 100)).toEqual([]) })
})
