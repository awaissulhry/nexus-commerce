/** What a person reads when Amazon refuses the old bids of a stop for good: which ad, how much, why, and what to do. Made-up names. */
import { describe, expect, it } from 'vitest'
import { LOW_LIST, aimWords, cash, refusedNotice, type RefusedLine } from './refused-bid-words.js'

const line = (o: Partial<RefusedLine> = {}): RefusedLine => ({ entity: 'AD_TARGET', id: 't', name: 'warm socks', bidCents: 2, wantCents: 60, why: 'amazon_rejected: [{"message":"Bid is over the budget"}]', campaignId: 'c1', campaign: 'Winter', group: 'Socks', ...o })
const display = (o: Partial<RefusedLine> = {}) => line({ display: true, name: 'people who viewed the advertised products in the last 30 days', ...o })
const words = (...list: RefusedLine[]) => refusedNotice(list)

describe('a Display ad', () => {
  it('🔴 is named by its campaign, its ad group and its aim, never as a keyword', () => {
    const { title, body, href } = words(display())
    expect(title).toBe('Amazon refuses the old bid of 1 Display ad: it stays low')
    expect(body).toBe('Winter · Socks · people who viewed the advertised products in the last 30 days: €0.02 now, €0.60 before. Amazon says: Bid is over the budget\nIt stays low until a person sets a bid that Amazon takes. Nexus cannot change the bid of a Display ad by hand: set it at Amazon.')
    expect(href).toBe('/marketing/ads/campaigns/c1?tab=keywords&low=yes')
  })
  it('the start bid of its ad group: another tab', () => expect(words(display({ entity: 'AD_GROUP', name: 'the default bid of Socks', group: undefined }))).toMatchObject({ body: expect.stringMatching(/^Winter · the default bid of Socks: .*\n.*set it at Amazon\.$/), href: '/marketing/ads/campaigns/c1?tab=groups' }))
  it('beside a keyword both are ads, and each has its own way', () => { const { title, body } = words(display(), line({ id: 'k' })); expect(title).toBe('Amazon refuses the old bid of 2 ads: they stay low'); expect(body).toMatch(/\nThey stay low until a person sets a bid that Amazon takes\. Open the campaign, “Keywords”, and set the bid there\. Nexus cannot change the bid of a Display ad by hand: set it at Amazon\.$/) })
})
describe('every ad', () => {
  it('🔴 for a person who may not see what the ads cost: no bid, and the reason as it comes back without its amounts', () => {
    const why = '{"message":"Bid 0.60 is over the budget 20.00"}', hide = (s: string) => s.replace(/\d[\d.]*/g, '…'), said = (o: Partial<RefusedLine>) => refusedNotice([line({ why, ...o })], hide).body.split('\n')[0]
    expect(said({})).toBe('Winter · warm socks: very low now. Amazon says: Bid … is over the budget …'); expect(said({ unknown: true })).toBe('Winter · warm socks: very low now, and nobody knows an older bid: set the bid by hand. Amazon says: Bid … is over the budget …')
    expect(refusedNotice([line({ why })], hide)).toMatchObject({ title: words(line({ why })).title, href: words(line({ why })).href })
  })
  it('🔴 a currency that is no real code reads as euro and stops nothing', () => { for (const code of ['EURO', 'ABC', '', ' ', '€', null, undefined]) expect(cash(60, code)).toBe('€0.60'); expect([cash(60, 'gbp'), cash(60, 'SEK')]).toEqual(['£0.60', expect.stringContaining('SEK')]); expect(words(line({ currency: 'EURO' })).body).toContain('€0.02 now, €0.60 before') })
  it('the start bid of an ad group of Sponsored Products', () => expect(words(line({ entity: 'AD_GROUP', name: 'the default bid of Socks', group: undefined })).body).toMatch(/“Ad groups”, and set the start bid there\.$/))
  it('a keyword keeps its words; the money is the money of its market', () => expect(words(line({ currency: 'GBP' })).body).toMatch(/^Winter · warm socks: £0\.02 now, £0\.60 before\. Amazon says: Bid is over the budget\n/))
  it('several campaigns: the list of the low bids; more than ten are counted', () => {
    const { title, body, href } = words(...Array.from({ length: 12 }, (_, i) => line({ id: `t${i}`, campaignId: `c${i}` })))
    expect(title).toBe('Amazon refuses the old bid of 12 keywords: they stay low'); expect(body.split('\n')).toHaveLength(12); expect(body).toContain('\nand 2 more\n'); expect(body).toMatch(/Open the page Bids and set the bids there\.$/); expect(href).toBe(LOW_LIST)
  })
  it('🔴 archived at Amazon: nothing to do, and nobody is sent to set a bid', () => {
    const gone = { why: '{"message":"Archived entity cannot be modified"}' }, { body } = words(line(gone)); expect(body).toMatch(/\nIt is archived at Amazon: there is nothing to do\.$/); expect(body).not.toContain('Open')
    expect(words(line(gone), line({ id: 'u' })).body).toMatch(/\nIt stays low until a person sets a bid that Amazon takes\. Open the campaign, “Keywords”, and set the bid there\.$/)
  })
  it('nobody knows an older bid: it says so, and what to do', () => expect(words(line({ unknown: true })).body).toMatch(/€0\.02 now, Amazon refuses €0\.60, and nobody knows an older bid: set the bid by hand\. Amazon says/))
})
it('🔴 an aim is never empty and never in the code of Amazon: the whole aim, else its text, else its kind', () => {
  const t = { kind: 'PRODUCT_AUDIENCE', expressionValue: '', expressionJson: null as unknown, resolvedExpressionJson: null as unknown }, seen = [{ type: 'views', value: [{ type: 'exactProduct' }, { type: 'lookback', value: '30' }] }]
  expect(aimWords({ ...t, expressionJson: seen })).toBe('people who viewed the advertised products in the last 30 days'); expect(aimWords({ ...t, expressionValue: 'exactProduct lookback=30' })).toBe('the advertised products, last 30 days')
  expect(aimWords(t)).toBe('product audience'); expect(aimWords({ ...t, kind: 'KEYWORD', expressionValue: 'warm socks' })).toBe('warm socks'); expect(aimWords({ ...t, kind: 'AUTO', expressionValue: 'SEARCH_CLOSE_MATCH' })).toBe('Close match')
})
