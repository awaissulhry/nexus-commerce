import { describe, expect, it } from 'vitest'
import type { AdsStart } from '@nexus/shared/ads-makers'
import { byWords, dayWords, makerHref, mostUsed, openStart, startName, stateOf } from './starts'

const NOW = Date.parse('2026-12-25T12:00:00Z')
const s = (o: Partial<AdsStart> = {}): AdsStart => ({ id: 'x', maker: 'quick', channel: 'amazon', name: 'Alfa', market: 'IT', at: '2026-12-24T12:00:00Z', by: { name: 'Bea', you: false }, state: 'arrived', asked: 4, arrived: 4, live: 4, bids: 'full', startAt: 'low', dailyBudgetCents: 2000, currency: 'EUR', campaignIds: [], setId: null, mine: true, finish: false, ...o })
describe('starts of before', () => {
  it('says what arrived, and never calls a part the whole', () => {
    expect([s(), s({ state: 'part', arrived: 3 }), s({ state: 'part' }), s({ state: 'none', arrived: 0 }), s({ state: 'building' }), s({ state: 'stopped' }), s({ asked: 1, arrived: 1 })].map((x) => stateOf(x).words)).toEqual(['4 of 4 arrived', '3 of 4 arrived', 'Only a part', 'Nothing arrived', 'Is being built', 'It broke off', 'Arrived'])
    expect([byWords(s()), byWords(s({ by: { name: 'Bea', you: true } })), byWords(s({ by: { name: null, you: false } }))]).toEqual(['Bea', 'You', 'Not known'])
  })
  it('one that still wants something: low bids, or a part; not an old one, not one of somebody else’s way', () => {
    expect(openStart([s(), s({ id: 'low', bids: 'low' })], NOW)!.start.id).toBe('low'); expect(openStart([s({ bids: 'low', at: '2026-11-01T00:00:00Z' }), s({ bids: 'low', mine: false }), s({ bids: 'low', live: 0 })], NOW)).toBeNull()
    expect(openStart([s({ id: 'cut', state: 'stopped', live: 0, mine: false, finish: true })], NOW)).toMatchObject({ start: { id: 'cut' }, says: expect.stringContaining('it broke off in the middle') })
  })
  it('the maker used most needs three starts and a clear lead', () => {
    expect(mostUsed([s(), s()])).toBeNull(); expect(mostUsed([s(), s(), s(), s({ maker: 'guided' })])).toBe('quick'); expect(mostUsed([s(), s(), s(), ...[1, 2, 3].map(() => s({ maker: 'guided' }))])).toBeNull(); expect(mostUsed([1, 2, 3].map(() => s({ maker: 'claude' })))).toBeNull()
  })
  it('the AI goal lives in its own part', () => { expect(makerHref('/marketing/ads/create', 'ai-goal', '?a=1')).toBe('/marketing/ads/ai-advertising/new-goal?a=1'); expect(makerHref('/marketing/ads/create', 'quick')).toBe('/marketing/ads/create/quick') })
})
it('only eBay General costs a part of each sale; a budget that is hidden or not known is a line, never "Per sale"', () => {
  const day = (channel: 'amazon' | 'ebay', maker: 'simple' | 'ebay-general' | 'ebay-priority' | 'ebay-smart', dailyBudgetCents?: number | null) => dayWords({ channel, maker, dailyBudgetCents, currency: 'EUR' })
  expect([day('ebay', 'ebay-general', null), day('ebay', 'simple', null), day('ebay', 'ebay-priority'), day('ebay', 'ebay-smart', null), day('amazon', 'simple'), day('ebay', 'ebay-priority', 500)]).toEqual(['Per sale', 'Per sale', '–', '–', '–', '€5.00'])
})
it('says the market of a start once', () => expect([startName({ name: 'Lamp', market: 'IT' }), startName({ name: 'Lamp | IT | Exact', market: 'IT' }), startName({ name: 'Lamp ITA', market: 'IT' }), startName({ name: 'Lamp', market: '' })]).toEqual(['Lamp IT', 'Lamp | IT | Exact', 'Lamp ITA IT', 'Lamp']))
