import { describe, expect, it } from 'vitest'
import { lookNamed, lookOf, looksFor, placeQuery, tabNamed } from './look'
import { PORTAL_SHEET_FILTERS, tabHolds } from './sheet/adapter'

describe('the look of the Orders page', () => {
  const pc = { asked: null, kept: null, phone: false, board: true, tab: 'OPEN' as const }

  it('starts at "Where it is" on a computer and at the list on a phone, then keeps the last look of the person', () => {
    expect(lookOf(pc)).toBe('where')
    expect(lookOf({ ...pc, phone: true })).toBe('list')
    expect(lookOf({ ...pc, kept: 'sheet' })).toBe('sheet')
    // a phone starts at the list whatever a computer kept, and has no sheet
    expect(lookOf({ ...pc, phone: true, kept: 'where' })).toBe('list')
    expect(lookOf({ ...pc, phone: true, asked: 'sheet' })).toBe('list')
    expect(looksFor({ phone: true, board: true })).toEqual(['where', 'list'])
  })

  it('the address wins; the old word of the production page opens the board', () => {
    expect(lookOf({ ...pc, asked: 'list', kept: 'sheet' })).toBe('list')
    expect(lookOf({ ...pc, phone: true, asked: lookNamed('board') })).toBe('where')
    expect([lookNamed('board'), lookNamed('sheet'), lookNamed('grid'), lookNamed(null)]).toEqual(['where', 'sheet', null, null])
  })

  it('the board is the orders in work only, and only for who may see where the pieces are', () => {
    expect(lookOf({ ...pc, tab: 'SHIPPED' })).toBe('list')
    expect(lookOf({ ...pc, board: false })).toBe('list')
    expect(looksFor({ phone: false, board: false })).toEqual(['list', 'sheet'])
  })

  it('a tab or a look changes its own word of the address and keeps the rest', () => {
    expect(placeQuery('q=suit&chip=DRAFT', { tab: 'OPEN' })).toBe('?q=suit')
    expect(placeQuery('q=suit', { tab: 'DRAFT' })).toBe('?q=suit&chip=DRAFT')
    expect(placeQuery('chip=SHIPPED', { look: 'where', tab: 'OPEN' })).toBe('?view=where')
    expect(placeQuery('', {})).toBe('')
  })
})

describe('the tabs', () => {
  it('In work first, the drafts on their own, All last; an address without a tab is In work', () => {
    expect(PORTAL_SHEET_FILTERS).toEqual(['OPEN', 'SHIPPED', 'DELIVERED', 'DRAFT', 'ALL'])
    expect([tabNamed(null), tabNamed('DRAFT'), tabNamed('nothing')]).toEqual(['OPEN', 'DRAFT', 'OPEN'])
  })

  it('a draft is a draft, never in work; every order that is not withdrawn stands on exactly one tab beside All', () => {
    expect([tabHolds('OPEN', 'DRAFT'), tabHolds('DRAFT', 'DRAFT'), tabHolds('ALL', 'DRAFT')]).toEqual([false, true, true])
    for (const life of ['DRAFT', 'SENT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED'] as const)
      expect(PORTAL_SHEET_FILTERS.filter((tab) => tab !== 'ALL' && tabHolds(tab, life)), life).toHaveLength(1)
  })
})
