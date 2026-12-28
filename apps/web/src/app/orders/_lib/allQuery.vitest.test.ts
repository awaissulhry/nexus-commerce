import { describe, expect, it } from 'vitest'
import { ORDER_COLUMNS, ORDER_SORTS } from '@nexus/shared/orders'
import { askOf, COLUMNS, fileOf, filtersOn, headOrders, headSort, oldList, readColumns, readState, readView, sameQuery, SHOWN, sortOfHeads, START, withoutFilters, writeState } from './allQuery'
import { BUYER_VIEW_READER, readBuyers, writeBuyers } from './buyersQuery'

const read = (query: string) => readState(new URLSearchParams(query))
const NOW = new Date('2026-12-24T12:00:00Z')
const old = (query: string) => oldList(new URLSearchParams(query), NOW)

describe('the address', () => {
  it('a plain visit has no query; what differs comes back exactly', () => {
    expect(writeState(START)).toEqual({})
    const query = { view: 'shipped', search: 'glove', sort: 'total_high', channel: 'EBAY,SHOPIFY', country: 'DE', totalFrom: '50', page: '3', pageSize: '100' }
    expect(writeState(read(new URLSearchParams(query).toString()))).toEqual(query)
    expect(filtersOn(read(new URLSearchParams(query).toString()))).toBe(3)
  })
  it('🔴 a total is read as people write it, also from an old address: "12,5" was dropped and "1.200" was 1.2', () => {
    expect(['12,5', '12.5', '1.200', '1200', '129,90', 'x'].map((text) => read(`totalFrom=${text}`).filters.totalFrom)).toEqual(['12.5', '12.5', '1200', '1200', '129.9', ''])
    expect(filtersOn(read('totalFrom=x')), 'nothing was read: no filter is on').toBe(0)
  })
  it('nonsense becomes the plain list', () => {
    expect(read('view=x&sort=y&page=-2&pageSize=7')).toEqual(START)
    expect(withoutFilters(read('channel=EBAY&search=a&view=hold&page=4'))).toEqual({ ...START, view: 'hold' })
  })
  it('money is asked for only when a column of it shows', () => {
    expect(askOf(START, ['order', 'total'])).toBe('')
    expect(askOf(START, SHOWN)).toBe('money=1')
  })
  it('🔴 the file has the columns of the screen, all pages, and only columns the server knows', () => {
    const file = new URLSearchParams(fileOf(read('view=shipped&page=4&pageSize=25'), SHOWN, ['a', 'b']))
    expect([file.get('page'), file.get('pageSize'), file.get('view'), file.get('ids')]).toEqual([null, null, 'shipped', 'a,b'])
    expect(file.get('columns')!.split(',').slice(0, 4)).toEqual(['number', 'channel', 'boughtAt', 'items'])
    // Where it goes, how to reach the buyer and its days stand at the end, whatever the screen shows.
    expect(file.get('columns')!.split(',').slice(-10)).toEqual(['country', 'market', 'email', 'city', 'postcode', 'paidAt', 'shippedAt', 'deliveredAt', 'cancelledAt', 'prime'])
    for (const id of file.get('columns')!.split(',')) expect(ORDER_COLUMNS.some((c) => c.id === id), id).toBe(true)
    // Every column of the list has its own in the file; "Order" is three of them.
    for (const { id } of COLUMNS.filter((c) => c.id !== 'order')) expect(ORDER_COLUMNS.some((c) => c.id === id), id).toBe(true)
  })
})

describe('a press on the head of a column', () => {
  it('🔴 sorts as the menu "Sort" does, in both directions, and the arrow shows what the menu chose', () => {
    for (const sort of ORDER_SORTS) {
      const [column] = COLUMNS.filter(({ id }) => headSort(id, sort))
      expect(column, sort).toBeDefined()
      expect(sortOfHeads([{ colId: 'items', sort: null }, { colId: column.id, sort: headSort(column.id, sort) }]), sort).toBe(sort)
    }
    expect([headOrders('total'), headOrders('order'), headOrders('items')]).toEqual([['desc', 'asc'], ['desc', 'asc'], []])
    expect(sortOfHeads([{ colId: 'total', sort: null }]), 'no arrow = the usual order').toBe('newest')
  })
})

describe('🔴 links and views of the older list', () => {
  it.each([
    ['showDeleted=true', { view: 'trash' }], ['status=SHIPPED', { view: 'shipped' }], ['status=PROCESSING,ON_HOLD', { view: 'to_ship' }], ['noInvoice=true', { view: 'no_invoice' }], ['lens=returns', { view: 'returned' }], ['status=ALL&search=Marco', { search: 'Marco' }],
    ['fulfillment=FBA&status=PENDING,AWAITING_PAYMENT', { view: 'not_paid', ships: 'AMAZON' }], ['fulfillment=FBM', { ships: 'US' }], ['reviewStatus=SENT', { reviewStatus: 'SENT' }], ['awaitingPrice=true', { awaitingPrice: 'true' }], ['marketplace=IT', { marketplace: 'IT' }], ['customerEmail=a@example.test', { customerEmail: 'a@example.test' }],
    ['sortBy=totalPrice&sortDir=desc', { sort: 'total_high' }], ['sortBy=purchaseDate&sortDir=asc', { sort: 'oldest' }], ['dateRange=7d', { dateFrom: '2026-12-17' }],
  ])('%s', (query, want) => { expect(old(query)).toEqual(want) })
  it('an address of the new list is not read as an old one', () => {
    expect(old('')).toBeNull()
    expect(read('status=CANCELLED&search=x')).toMatchObject({ view: 'cancelled', search: 'x' })
  })
  it('a view a person saved long ago shows the same orders; one from the time of the shared user is read only', () => {
    expect(readView({ id: '1', name: 'Germany', filters: { status: ['SHIPPED'], marketplace: 'DE' }, legacyShared: true })).toEqual({ id: '1', name: 'Germany', query: { view: 'shipped', marketplace: 'DE' }, columns: null, shared: true })
    expect(readView({ id: '2', name: 'New', filters: { query: { view: 'hold', country: 'FR' }, columns: ['total', 'x'] } })).toMatchObject({ query: { view: 'hold', country: 'FR' }, columns: ['order', 'total'], shared: false })
    expect(sameQuery({ view: 'hold', page: '2' }, { view: 'hold' })).toBe(true)
  })
  it('columns: only ones that exist, "Order" always', () => { expect([readColumns(['total', 'total', 'nope']), readColumns('x'), readColumns([])]).toEqual([['order', 'total'], null, null]) })
})

it('buyers: the same with their own words', () => {
  const query = { view: 'tax', search: 'srl', country: 'IT', sort: 'spent', page: '2' }
  expect(writeBuyers(readBuyers(new URLSearchParams(query)))).toEqual(query)
  expect(writeBuyers(readBuyers(new URLSearchParams('view=trash&sort=newest')))).toEqual({})
  expect(readView({ id: '1', name: 'Tax', filters: { query, columns: ['orders'] } }, BUYER_VIEW_READER)).toMatchObject({ query, columns: ['name', 'orders'] })
})
