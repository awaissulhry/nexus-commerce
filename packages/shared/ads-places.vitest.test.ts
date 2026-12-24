import { describe, expect, it } from 'vitest'
import { adsMarketName, adsPlaceId, adsPlaceName, parseAdsPlaceId } from './ads-places'

describe('the id and the name of a place', () => {
  it('goes there and back, whatever the case', () => {
    for (const [channel, market, id] of [['AMAZON', 'IT', 'amazon-IT'], ['EBAY', 'UK', 'ebay-UK'], ['GOOGLE', null, 'google'], ['TIKTOK', 'JP', 'tiktok-JP']] as const) {
      expect(adsPlaceId(channel, market)).toBe(id)
      expect(parseAdsPlaceId(id)).toEqual({ channel, market })
      expect(parseAdsPlaceId(` ${id.toUpperCase()} `)).toEqual({ channel, market })
    }
  })
  it('what is no place is no place', () => {
    for (const id of ['', '-IT', 'amazon-', 'amazon-ITA', 'amazon_IT', 'amazon-IT-1', 'ama zon']) expect(parseAdsPlaceId(id)).toBeNull()
  })
  it('names any market, not a fixed list', () => {
    expect(['IT', 'uk', 'JP', 'BR'].map(adsMarketName)).toEqual(['Italy', 'United Kingdom', 'Japan', 'Brazil'])
    expect(adsMarketName('GLOBAL')).toBe('GLOBAL')
    expect(adsPlaceName('EBAY', 'DE')).toBe('eBay Germany')
    expect(adsPlaceName('META', null)).toBe('Meta')
  })
})
