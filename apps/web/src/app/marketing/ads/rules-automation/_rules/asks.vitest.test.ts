import { describe, expect, it } from 'vitest'
import { bidOf, boxProblem, boxText, countAsks, ebayLine, isOwn, means, ownSaid, type AskBox, type AskLine } from './asks'

const line = (id: string, over: Partial<AskLine> = {}): AskLine => ({ id, target: null, group: 'r1', ebay: false, name: 'rain jacket', match: 'Exact', campaign: null, adGroup: null, why: '', age: '', now: '€0.72', next: '€0.61', nowCents: 72, nextCents: 61, currency: 'EUR', own: true, brain: false, held: null, ...over })

describe('a number of your own', () => {
  it('replaces the number Nexus asks for, and only a real bid counts', () => {
    const l = line('a')
    expect([boxText(l, {}), bidOf(l, {}), isOwn(l, {})]).toEqual(['0.61', 61, false])
    expect([bidOf(l, { a: '0,65' }), isOwn(l, { a: '0,65' }), means(l, { a: '0,65' })]).toEqual([65, true, '€0.07 less a click'])
    expect([isOwn(l, { a: '0.61' }), means(l, { a: '0.80' })]).toEqual([false, '€0.08 more a click'])
    expect([bidOf(l, { a: '0.01' }), boxProblem(l, { a: '0.01' }), bidOf(l, { a: 'x' })]).toEqual([null, 'From €0.05 to €1,000.00', null])
  })
})
describe('a number that is no bid', () => {
  const box: AskBox = { what: 'New %', after: '%', most: 4, text: String, say: (v) => `${v}%`, read: (t) => (t.trim() ? Number(t) : null), wrong: (v) => (v == null || Number.isNaN(v) ? 'Type a number' : v > 900 ? 'Too much' : null), means: (a, b) => `${a} to ${b}` }, l = line('a', { box, nowCents: 30, nextCents: 45, next: '45%' })
  it('is written, read and checked in its own way', () => {
    expect([boxText(l, {}), bidOf(l, { a: '60' }), isOwn(l, { a: '60' }), isOwn(l, { a: '45' }), ownSaid(l, { a: '60' }), means(l, { a: '60' })]).toEqual(['45', 60, true, false, '60%', '30 to 60'])
    expect([boxProblem(l, {}), boxProblem(l, { a: '' }), boxProblem(l, { a: '950' }), bidOf(l, { a: '950' })]).toEqual([null, 'Type a number', 'Too much', null])
  })
})
describe('what a yes does', () => {
  it('a line that is shut gets no yes, only a no; the Brain gets an idea', () => {
    const lines = [line('a'), line('b', { held: 'The Brain is stopped there', own: false }), line('c', { brain: true })]
    const c = countAsks(lines, new Set(['a', 'b', 'c']), { a: '0.65' })
    expect([c.picked.length, c.can.length, c.shut, c.own, c.brain, c.bad]).toEqual([3, 2, 1, 1, 1, 0])
    expect([means(lines[1]!, {}), means(lines[2]!, {})]).toEqual(['Nothing happens', 'An idea for the Brain'])
  })
  it('an eBay question: a keyword bid in money, a rate in percent, and no number of your own', () => {
    const at = Date.parse('2026-01-02T10:00:00Z'), base = { status: 'PENDING', createdAt: '2026-01-02T08:00:00Z', expiresAt: null }
    expect(ebayLine({ ...base, id: 'p', kind: 'bid_down_keyword', entityRef: { keywordText: 'boots', campaignName: 'Boots', campaignId: 'c1', marketplace: 'EBAY_IT' }, proposedAction: { from: 46, to: 39 }, reasoning: { windowDays: 14, facts: { clicks: 11, soldQty: 0 } } }, 'ebay:r', at)).toMatchObject({ name: 'boots', now: '€0.46', next: '€0.39', own: false, why: '11 clicks, 0 sold, 14 days' })
    expect(ebayLine({ ...base, id: 'q', kind: 'adjust_ad_rate', entityRef: { listingId: '123' }, proposedAction: { from: 8, to: 7.2 } }, 'ebay:r', at)).toMatchObject({ name: 'Listing 123', now: '8%', next: '7.2%', nextCents: null })
    // The name of the listing stands there when it is known; a bid of the United Kingdom is in pounds.
    expect(ebayLine({ ...base, id: 'q', kind: 'adjust_ad_rate', title: 'Boots for snow', entityRef: { listingId: '123' }, proposedAction: { from: 8, to: 7.2 } }, 'ebay:r').name).toBe('Boots for snow')
    expect(ebayLine({ ...base, id: 'u', kind: 'bid_down_keyword', entityRef: { keywordText: 'boots', marketplace: 'EBAY_GB' }, proposedAction: { from: 50, to: 40 } }, 'ebay:r').currency).toBe('GBP')
  })
})
