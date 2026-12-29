import { describe, expect, it, vi } from 'vitest'

import { filterWords, inGroups, type BarFilter } from '@/app/_shared/filter-bar/filterBarModel'
import { LISTING_FILTER_GROUPS, listingBarFilters, moneyOf, type ListingFilterLists } from './listingFilters'
import { activeFilterCount, EMPTY_READINESS_QUERY, parseReadinessQuery, withoutFilters, type ReadinessPageQuery } from './readinessQuery'

const LISTS: ListingFilterLists = {
  options: {
    families: [{ id: 'fam', label: 'Jackets' }], accounts: [{ id: 'acc', channelType: 'EBAY', displayName: 'Shop one' }],
    markets: [{ channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR' }, { channel: 'EBAY', code: 'IT', name: 'eBay Italy', currency: 'EUR' }, { channel: 'AMAZON', code: 'UK', name: 'Amazon UK', currency: 'GBP' }],
  },
  languages: [{ value: 'it', label: 'Italian' }], live: true,
}
const range = () => ({ min: '', max: '', onChange: vi.fn() })
const filters = (query: ReadinessPageQuery, over: Partial<ListingFilterLists> = {}, setQuery = vi.fn()) =>
  listingBarFilters(query, { ...LISTS, ...over }, setQuery, { price: { ...range(), min: query.priceMin, max: query.priceMax }, qty: { ...range(), min: query.qtyMin, max: query.qtyMax } }) as BarFilter[]
const names = (list: BarFilter[]) => inGroups(LISTING_FILTER_GROUPS, list).map((group) => [group.label, group.filters.map((filter) => filterWords(filter).name)])
const on = (list: BarFilter[]) => list.filter((filter) => filterWords(filter).on).map((filter) => `${filterWords(filter).name}: ${filterWords(filter).value}`)

describe('the filters of Listings, by what a person looks for', () => {
  it('all nine of the old row, with their words', () => {
    expect(names(filters(EMPTY_READINESS_QUERY))).toEqual([
      ['Where', ['Channel', 'Market', 'Store', 'Language']],
      ['Product', ['Product family', 'Stock']],
      ['What is wrong', ['Readiness', 'Channel state', 'Channel problem']],
    ])
  })
  it('without live data the three that need it are not offered; a store page does not offer itself', () => {
    expect(names(filters(EMPTY_READINESS_QUERY, { live: false }))).toEqual([['Where', ['Channel', 'Market', 'Store', 'Language']], ['Product', ['Product family']], ['What is wrong', ['Readiness']]])
    const market = parseReadinessQuery('', { channel: 'AMAZON', marketplace: 'IT' })
    expect(names(filters(market))[0]).toEqual(['Where', ['Store', 'Language']])
    expect(names(filters(parseReadinessQuery('', { channel: 'EBAY', marketplace: '' })))[0]).toEqual(['Where', ['Market', 'Store', 'Language']])
  })
  it('a link stands in the bar: one word for each filter that is on, as many as the page counts', () => {
    const query = parseReadinessQuery('channel=EBAY&marketplace=IT&accountId=acc&language=it&familyId=fam&state=blocked&live=active&flags=lowStock')
    const list = on(filters(query))
    expect(list).toHaveLength(activeFilterCount(query))
    expect(list).toEqual(expect.arrayContaining(['Channel: eBay', 'Market: eBay Italy', 'Store: eBay · Shop one', 'Language: Italian', 'Product family: Jackets']))
    expect(on(filters(withoutFilters(query)))).toEqual([])
  })
  it('🔴 a filter set in a column of a market page is seen here too, and comes off here', () => {
    const query = parseReadinessQuery('priceMin=20&priceMax=60&qtyMax=5&channelId=B0ABC', { channel: 'AMAZON', marketplace: 'IT' })
    const setQuery = vi.fn(), list = filters(query, {}, setQuery)
    expect(on(list)).toEqual(['Price: €20 to €60', 'Qty: up to 5', 'ASIN: B0ABC'])
    expect(on(list)).toHaveLength(activeFilterCount(query))
    const id = list.find((filter) => filter.key === 'channelId')!
    if (id.kind === 'select') id.onChange('')
    expect(setQuery.mock.calls[0][0](query)).toMatchObject({ channelId: '', priceMin: '20', page: 1 })
    const uk = parseReadinessQuery('priceMin=20&priceMax=60', { channel: 'AMAZON', marketplace: 'UK' })
    expect(on(filters(uk))[0]).toBe('Price: 20 GBP to 60 GBP')
    // A store whose markets have two currencies names none.
    expect(moneyOf(LISTS.options!.markets, { channel: 'AMAZON', marketplace: '' })).toBe('')
    expect(moneyOf(LISTS.options!.markets, { channel: 'EBAY', marketplace: '' })).toBe('EUR')
  })
  it('a pick that is not in the lists yet still says its own value', () => {
    expect(on(filters(parseReadinessQuery('familyId=other'), { options: null }))).toEqual(['Product family: other'])
  })
})
