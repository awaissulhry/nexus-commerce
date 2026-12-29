/** A list the server sorts: the arrow of the head shows the order, and the grid never moves a row itself. */
import { describe, expect, it } from 'vitest'
import { serverSort } from './ListCard'

describe('columns the server sorts', () => {
  const cols = serverSort([{ colId: 'when' }, { colId: 'who' }, { colId: 'why' }], ['when', 'who'], { colId: 'who', dir: 'asc' })
  it('the arrow stands at the one that was pressed, and one nobody can sort by has none', () => {
    expect(cols.map((c) => [c.colId, c.sortable, c.sort])).toEqual([['when', true, null], ['who', true, 'asc'], ['why', false, undefined]])
  })
  it('the rows stay as the server sent them; its own order has no third step', () => {
    expect((cols[1]!.comparator as (a: unknown, b: unknown) => number)('b', 'a')).toBe(0)
    expect([cols[0]!.sortingOrder, cols[1]!.sortingOrder]).toEqual([['desc', 'asc'], undefined])
  })
})
