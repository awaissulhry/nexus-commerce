/** Which places a choice means, and which market a listing belongs to. Pure; no database. */
import { describe, expect, it } from 'vitest'
import { ebayMarketCode, listingMarkets } from './ebay.js'
import { choosePlaces } from './places.service.js'
import { daysInside, placeRow, quietUntil } from './source.js'

const every = [placeRow('AMAZON', 'IT', 'EUR', true), placeRow('AMAZON', 'DE', 'EUR', true), placeRow('EBAY', 'IT', 'EUR', true), placeRow('GOOGLE', null, 'EUR', true)]
const ids = (q: Parameters<typeof choosePlaces>[1]) => choosePlaces(every, q).places.map((p) => p.id)

describe('choosePlaces', () => {
  it('nothing chosen is everything', () => expect(ids({})).toHaveLength(4))
  it('channels and markets together, any case', () => {
    expect(ids({ channels: ['amazon'] })).toEqual(['amazon-IT', 'amazon-DE'])
    expect(ids({ channels: ['EBAY', 'google'], markets: ['it'] })).toEqual(['ebay-IT'])
  })
  it('a place without a market is in no market, and is named', () => {
    expect(choosePlaces(every, { markets: ['IT'] })).toMatchObject({ noMarket: ['google'] })
    expect(choosePlaces(every, { channels: ['ebay'], markets: ['IT'] })).toMatchObject({ noMarket: [] })
  })
  it('single places win over both; one the business does not have is named, not an error', () => {
    expect(choosePlaces(every, { at: ['AMAZON-de', 'google', 'ebay-FR'], channels: ['ebay'], markets: ['IT'] }))
      .toMatchObject({ places: [{ id: 'amazon-DE' }, { id: 'google' }], unknown: ['ebay-FR'], noMarket: [] })
  })
})

describe('the market of an eBay listing', () => {
  it('every spelling of a market, and none for what is no market', () => {
    expect(['EBAY_IT', 'EBAY_GB', 'UK', 'GB', 'ebay_us', 'EBAY_NL'].map(ebayMarketCode)).toEqual(['IT', 'UK', 'UK', 'UK', 'US', 'NL'])
    expect(['', null, 'EBAY-GLOBAL', 'EBAY_MOTORS_US'].map(ebayMarketCode)).toEqual([null, null, null, null])
  })
  it('the first source that knows it wins; a source that says two markets says nothing', () => {
    const at = (itemId: string, marketplace: string) => ({ itemId, marketplace })
    const market = listingMarkets([at('1', 'DE'), at('2', 'IT'), at('2', 'FR')], [at('1', 'IT'), at('2', 'IT'), at('3', 'EBAY_ES')], [at('4', 'UK'), at('4', 'IT')])
    expect([...market]).toEqual([['1', 'DE'], ['2', 'IT'], ['3', 'ES']])
  })
})

describe('days', () => {
  it('only the days inside the window', () => {
    expect([...daysInside([{ from: '2026-02-27', to: '2026-03-01' }, { from: '2026-03-01', to: '2026-03-02' }, { from: '2026-03-09', to: '2026-04-01' }], '2026-02-28', '2026-03-10')])
      .toEqual(['2026-02-28', '2026-03-01', '2026-03-02', '2026-03-09', '2026-03-10'])
    expect(daysInside([{ from: '2026-01-01', to: '2026-01-31' }], '2026-03-01', '2026-03-10').size).toBe(0)
  })
  it('a shop that sells nothing for a week: after that nobody knows', () => expect(quietUntil('2026-02-25')).toBe('2026-03-04'))
})
