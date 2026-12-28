import { describe, expect, it } from 'vitest'

import { listingColumnNames, type ListingColumnFacts, type ListingColumnSources } from './listingColumnNames'

const column = (over: Partial<ListingColumnFacts>): ListingColumnFacts => ({ channel: 'EBAY', market: 'IT', accountId: 'one', aliasId: null, label: 'eBay · IT · Shop One', ...over })
const sources: ListingColumnSources = {
  alias: id => ({ a1: { position: 1, label: 'Outlet' }, a2: { position: 2, label: 'Christmas gift' } }[id] ?? null),
  account: (_channel, id) => ({ one: 'Shop One', two: 'Shop Two' }[id] ?? null),
}
const headers = (columns: ListingColumnFacts[], s = sources) => listingColumnNames(columns, s).map(c => c.name.header)

describe('the names of the channel columns on the Shared sheet', () => {
  it('four listings of one market have four different names, the main listing first', () => {
    const names = listingColumnNames([
      column({ aliasId: 'a1', label: 'eBay · IT · Shop One · Outlet' }),
      column({ aliasId: 'a2', label: 'eBay · IT · Shop One · Christmas gift' }),
      column({}),
      column({ accountId: 'two', label: 'eBay · IT · Shop Two' }),
    ], sources)
    expect(names.map(c => c.name.header)).toEqual(['eBay · IT ★ Shop One', 'eBay · IT ① Outlet', 'eBay · IT ② Christmas gift', 'eBay · IT ★ Shop Two'])
    expect(names.map(c => c.name.full)).toEqual(['eBay · IT · Shop One · ★ Main listing', 'eBay · IT · Shop One · ① Outlet', 'eBay · IT · Shop One · ② Christmas gift', 'eBay · IT · Shop Two · ★ Main listing'])
  })

  it('a place with one listing is only its place, and never the code word GLOBAL', () => {
    expect(headers([column({ channel: 'AMAZON', label: 'Amazon · IT' }), column({ channel: 'SHOPIFY', market: 'GLOBAL', label: 'Shopify · GLOBAL' }), column({ market: 'DE' })]))
      .toEqual(['Amazon · IT', 'Shopify', 'eBay · DE'])
  })

  it('one account: the main listing says so, the account adds nothing', () => {
    expect(headers([column({}), column({ aliasId: 'a1' })])).toEqual(['eBay · IT ★ Main listing', 'eBay · IT ① Outlet'])
  })

  it('before the listings are read, the server’s own last word tells them apart', () => {
    const unread: ListingColumnSources = { alias: () => null, account: () => null }
    expect(headers([column({ aliasId: 'a1', label: 'eBay · IT · Shop One · Outlet' }), column({})], unread)).toEqual(['eBay · IT ★ Main listing', 'eBay · IT Outlet'])
  })

  it('keeps the order of the places as they were read', () => {
    expect(headers([column({ market: 'IT' }), column({ channel: 'AMAZON', market: 'DE' }), column({ market: 'IT', accountId: 'two' })]))
      .toEqual(['eBay · IT ★ Shop One', 'eBay · IT ★ Shop Two', 'Amazon · DE'])
  })
})
