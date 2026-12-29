import { describe, expect, it } from 'vitest'
import { bidToOf, brainTabOf, keywordShows, modernAddress, modesOf, ownersOf, ruleShows, ruleTabOf, viewOf, marketsOf } from './address'

describe('the address of the Bids page', () => {
  it('reads the words of the page before it', () => {
    expect([viewOf('bids'), viewOf('keywords'), viewOf(null), viewOf('x')]).toEqual(['keywords', 'keywords', 'rules', 'rules'])
    expect(['overview', 'settings', 'preview', 'history', 'effect', 'waiting'].map(ruleTabOf)).toEqual(['what', 'what', 'try', 'history', 'help', 'waiting'])
    expect(ruleTabOf('nothing')).toBeNull()
    expect(['overview', 'campaigns', 'clashes', 'history', 'effect', null].map(brainTabOf)).toEqual(['camps', 'camps', 'clash', 'did', 'help', 'camps'])
    expect(keywordShows('changed7d,contested')).toEqual(['changed', 'also'])
    expect(keywordShows('two,low,refused,two,no')).toEqual(['two', 'low', 'refused'])
    expect(ruleShows('waiting')).toEqual(['waiting'])
    expect(modesOf('auto,ASK,x')).toEqual(['AUTO', 'ASK'])
    expect(ownersOf('rule,PERSON')).toEqual(['RULE', 'PERSON'])
  })
  it('writes only what the bar "Where" and the filters need in new words', () => {
    expect(modernAddress('market=it&rule=r1&tab=waiting')).toBe('rule=r1&tab=waiting&mks=IT')
    expect(modernAddress('market=all&q=jacket')).toBe('q=jacket')
    expect(modernAddress('show=on')).toBe('mode=WATCH,ASK,AUTO')
    expect(modernAddress('new=1')).toBe('builder=new')
    expect(modernAddress('market=IT&mks=DE')).toBe('mks=DE')
    expect(modernAddress('view=bids&show=changed7d&bid=t1&tab=history&portfolio=p1')).toBeNull()
  })
})

it('🔴 a bid that a link brought: whole cents, or nothing', () => expect(['142', '0', '-5', '1.42', 'abc', '', null].map(bidToOf)).toEqual([142, null, null, null, null, null, null]))

describe('the markets of each shop', () => {
  const places = [{ channel: 'AMAZON', market: 'IT' }, { channel: 'EBAY', market: 'DE' }, { channel: 'EBAY', market: 'DE' }, { channel: 'GOOGLE', market: 'FR' }]
  it('a single place of one shop never opens that market for the other', () => {
    expect([marketsOf('amazon', false, places), marketsOf('ebay', false, places)]).toEqual([['IT'], ['DE']])
  })
  it('nothing chosen is every market, not none', () => { expect(marketsOf('amazon', true, places)).toBeNull() })
})
