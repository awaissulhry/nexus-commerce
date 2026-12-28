import { describe, expect, it } from 'vitest'
import { ADS_MANAGER_PAGE_SIZES, type AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { filterBar } from './filterBar'
import { campaignOf, searchUse } from './searchUse'
import { START_VIEW } from './view'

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
it('the campaign of the searches is asked for with a page size the server takes, also when it is over', () => {
  const q = new URLSearchParams(campaignOf('c 1').split('?')[1]); expect(ADS_MANAGER_PAGE_SIZES).toContain(Number(q.get('size'))); expect([q.get('campaign'), q.get('channels')]).toEqual(['c 1', 'ebay']); expect(q.get('status')).toContain('ended')
})
it('with only eBay chosen the bar offers no filter whose every answer is empty there', () => {
  const none = { pick: () => {}, range: () => {}, type: () => {} }, view = { ...START_VIEW, level: 'searches' as const }, keys = (onlyEbay: boolean) => { const b = filterBar('searches', view, null, {}, none, undefined, onlyEbay); return [...b.chips, ...b.more].map((f) => f.key) }
  expect(keys(false)).toEqual(expect.arrayContaining(['portfolio', 'match', 'job'])); expect(keys(true)).toEqual(keys(false).filter((k) => k !== 'portfolio' && k !== 'match'))
})
