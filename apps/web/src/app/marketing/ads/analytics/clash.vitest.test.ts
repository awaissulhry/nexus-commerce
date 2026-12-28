/** We against ourselves: who stays, who goes, and in which way. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsClash, AdsClashSide } from '@nexus/shared/ads-insight'
import { asleepOf, blockHeld, canStop, changesOf, firstHow, goOf, secondOf, sideWords, whyStays } from './clash'

const side = (id: string, more: Partial<AdsClashSide> = {}): AdsClashSide => ({ campaign: { id, name: `Campaign ${id}` }, portfolio: null, groups: [`g-${id}`], targets: [`t-${id}`], bidCents: 44, top: 0, views: 100, clicks: 10, orders: 1, spendCents: 400, salesCents: 4000, acosPct: 10, alsoSells: 0, runs: true, ...more })
const clash = (more: Partial<AdsClash> = {}): AdsClash => ({ id: 'IT|BROAD|p|red lamp', market: 'IT', currency: 'EUR', word: 'red lamp', match: 'BROAD', product: { id: 'p', name: 'Lamp', sku: null, image: null }, stay: 'a', why: { by: 'acos', clicks: 10 }, sides: [side('a'), side('b', { spendCents: 300, salesCents: 0, acosPct: null, orders: 0 }), side('c', { spendCents: 900, targets: ['t1', 't2'] }), side('d', { runs: false })], secondCents: 1200, clear: 'clear', portfolios: 1, bothTop: false, left: null, ...more })

describe('who goes', () => {
  it('the running ones that do not stay, the dearest first; one that is off only holds the word', () => {
    expect([goOf(clash()).map((s) => s.campaign.id), goOf(clash(), 'c').map((s) => s.campaign.id), asleepOf(clash()).map((s) => s.campaign.id)]).toEqual([['c', 'b'], ['a', 'b'], ['d']])
    expect([secondOf(clash()), secondOf(clash(), 'c'), secondOf(clash({ secondCents: undefined }))]).toEqual([1200, 700, null])
    expect([changesOf(clash(), 'a', 'low'), changesOf(clash(), 'a', 'block')]).toEqual([3, 2])
  })
  it('an exact keyword is never blocked on its own words', () => {
    expect([firstHow({ match: 'EXACT' }), firstHow({ match: 'PHRASE' }), blockHeld({ match: 'EXACT' }) !== null, blockHeld({ match: 'BROAD' })]).toEqual(['low', 'block', true, null])
  })
  it('without numbers, or without a known product, nothing can be stopped', () => {
    expect([canStop(clash()), canStop(clash({ clear: 'unknown' })) !== null, canStop(clash({ product: null })) !== null]).toEqual([null, true, true])
  })
})
describe('the words', () => {
  it('of a side: no sale, not seen and hidden money are three things', () => {
    expect([sideWords(side('a'), 'EUR'), sideWords(side('a', { acosPct: null }), 'EUR'), sideWords(side('a', { acosPct: null, clicks: 0, views: 0 }), 'EUR')]).toEqual(['€0.44 a click · ACoS 10%', '€0.44 a click · no sale', '€0.44 a click · not seen'])
    expect(sideWords({ ...side('a'), bidCents: undefined, acosPct: undefined }, 'EUR')).toBe('10 clicks')
  })
  it('why it stays is said as it is, also when nobody knows', () => {
    expect(whyStays(clash())).toContain('lowest ACoS')
    expect(whyStays(clash({ why: { by: 'acos', clicks: 1 } }))).toContain('from only 1 click.')
    expect(whyStays(clash({ why: { by: 'bid', clicks: 0 } }))).toContain('nobody can say')
    expect(whyStays(clash({ why: { by: 'spent', clicks: 9 } }))).toContain('not because it is good')
  })
})
