import { describe, expect, it } from 'vitest'
import { adsMarketName, adsPlaceId, adsPlaceName, adsSwitchedOff, isAdsTestMode, parseAdsPlaceId } from './ads-places'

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

describe('test mode', () => {
  it('is known by the sentence the API gives, for any channel; a market that is only read is not test mode', () => {
    expect(['Amazon', 'eBay', 'New shop'].every((c) => isAdsTestMode(adsSwitchedOff(c)))).toBe(true)
    for (const why of [null, '', 'No eBay account is connected, so Nexus changes nothing there.', 'Changes to Amazon ads are switched off: they are saved in Nexus and not sent to eBay.']) expect(isAdsTestMode(why)).toBe(false)
  })
})
