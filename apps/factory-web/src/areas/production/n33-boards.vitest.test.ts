import { describe, expect, it } from 'vitest'
import { BOARD, KIAN, LIA, NOOR, PEOPLE } from './teams/fixtures'
import { boardModelOf } from './teams/model'
import { withTerms } from './wip/model'

/** N33 — the filter bars of the Teams board and of Floor now: what the page keeps of its own beside them. */

describe('N33 — the Teams board under the filter bar', () => {
  const found = { ...BOARD, columns: BOARD.columns.map((column) => ({ ...column, orders: column.orders.filter((order) => order.orderId === 'order-100') })) }

  it('only the columns with an order it found; a team keeps its own load, the head its whole numbers', () => {
    const board = boardModelOf({ ...found, counts: { withTeam: 4, noTeam: 1 } }, PEOPLE, true)
    expect(board.columns.map((column) => column.key)).toEqual([NOOR.id, KIAN.id])
    expect(board.columns[0]!.load).toEqual(boardModelOf(BOARD, PEOPLE).columns[1]!.load)
    expect([board.teams, board.withTeam, board.noTeam]).toEqual([3, 4, 1])
  })

  it('no filter: every column, the empty ones too', () => {
    expect(boardModelOf(found, PEOPLE).columns.map((column) => column.key)).toEqual(['none', NOOR.id, KIAN.id, LIA.id])
  })
})

describe('N33 — the address of Floor now', () => {
  it('sets a term and keeps every other one; an empty term goes away', () => {
    expect(withTerms('?siteId=s1&f=place%3ALINE', { party: 'p1' })).toBe('?siteId=s1&f=place%3ALINE&party=p1')
    expect(withTerms('?siteId=s1&f=place%3ALINE', { f: '' })).toBe('?siteId=s1')
    expect(withTerms('?f=place%3ALINE', { f: null })).toBe('')
  })
})
