import { describe, expect, it } from 'vitest'
import type { AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { searchUse } from './searchUse'

const line = (channel: string, campaign: string | null, state: AdsManagerSearchLine['state'] = 'new') => ({ channel, state, campaign: campaign && { id: campaign, name: campaign } }) as unknown as AdsManagerSearchLine
const why = (...l: AdsManagerSearchLine[]) => searchUse(l).why
describe('searches that become keywords, or are blocked', () => {
  it('eBay: many of one campaign, never of two', () => {
    expect([why(line('EBAY', 'a')), why(line('EBAY', 'a'), line('EBAY', 'a')), why(line('EBAY', 'a'), line('EBAY', 'b')), why(line('EBAY', null))]).toEqual([null, null, 'On eBay the searches of one campaign at a time', 'eBay did not say which campaign it was'])
  })
  it('Amazon: from as many campaigns as a person likes', () => { expect(why(line('AMAZON', 'a'), line('AMAZON', 'b'))).toBeNull() })
  it('two shops do not go into one window; what is a keyword or blocked already is left out', () => {
    expect(why(line('AMAZON', 'a'), line('EBAY', 'b'))).toBe('One shop at a time: Amazon or eBay')
    expect(why(line('AMAZON', 'a', 'keyword'), line('EBAY', 'b'))).toBeNull(); expect(searchUse([line('AMAZON', 'a', 'keyword'), line('EBAY', 'b')]).lines).toHaveLength(1)
    expect(why(line('EBAY', 'a', 'blocked'))).toBe('Only new searches can be used here'); expect(why()).toBe('Only new searches can be used here')
  })
})
