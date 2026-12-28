import { describe, expect, it } from 'vitest'
import { pageStart, sortAfterPress } from './readAhead'

describe('what the next press asks', () => {
  it('a column head: up, down, none; the steps of the column when it has its own', () => {
    expect(sortAfterPress('price', null)).toEqual([{ colId: 'price', sort: 'asc' }])
    expect(sortAfterPress('price', 'asc')).toEqual([{ colId: 'price', sort: 'desc' }])
    expect(sortAfterPress('price', 'desc')).toEqual([])
    expect(sortAfterPress('sales', null, ['desc', 'asc'])).toEqual([{ colId: 'sales', sort: 'desc' }])
    expect(sortAfterPress('sales', 'desc', [{ direction: 'desc' }, { direction: 'asc' }])).toEqual([{ colId: 'sales', sort: 'asc' }])
  })
  it('the page beside this one, as the block of the server that holds it; none before the first and after the last', () => {
    expect([pageStart(1, 11, 100, 100, 1), pageStart(1, 11, 100, 100, -1), pageStart(11, 11, 100, 100, 1)]).toEqual([100, null, null])
    expect(pageStart(2, 40, 50, 100, 1)).toBe(100)
  })
})
