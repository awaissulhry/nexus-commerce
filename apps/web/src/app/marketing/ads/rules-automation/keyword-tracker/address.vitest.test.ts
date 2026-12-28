import { describe, expect, it } from 'vitest'
import { WHERE_PARAMS, whereFromAddress } from '../../_where/whereModel'
import { adDaysOf, fromShareOfVoice, LAND, modernAddress, ruleShowOf, showOf, viewOf, weekOf, winOf, wordTabOf } from './address'

describe('the address of Rank & share', () => {
  it('reads its own words and nothing else', () => {
    expect([viewOf(null), viewOf('market'), viewOf('x')]).toEqual(['keywords', 'market', 'keywords'])
    expect([showOf('two'), showOf('x'), ruleShowOf('ask'), ruleShowOf('did')]).toEqual(['two', 'all', 'ASK', 'did'])
    expect([wordTabOf('ads'), wordTabOf('x'), winOf('lists'), winOf('x'), adDaysOf('7'), adDaysOf('9'), weekOf('2026-12-06'), weekOf('soon')]).toEqual(['ads', 'overview', 'lists', null, '7', '30', '2026-12-06', null])
  })
  it('an address of now stays as it is', () => {
    for (const a of ['', 'view=market&show=nobid&week=2026-12-06', 'word=race+jacket&tab=ads', 'view=rules&rule=r1']) expect(modernAddress(a)).toBeNull()
  })
  it('the market you press on the page is not a word of the bar "Where": the bar keeps its places', () => {
    expect(WHERE_PARAMS).not.toContain(LAND)
    expect(whereFromAddress(new URLSearchParams(`${LAND}=DE`))).toBeNull()
    expect(modernAddress(`${LAND}=DE&view=market`)).toBeNull()
  })
  it('the words of the keyword tracker', () => {
    expect(modernAddress('kw=race+jacket&measured=yes&branded=1&line=p1&sort=share&dir=asc')).toBe('show=has&brand=1&product=p1&word=race+jacket')
    expect(modernAddress('measured=all')).toBe('')
  })
  it('the words of the share of voice: a signal, a week, the days of the ads, one row with its market', () => {
    expect(modernAddress('signal=cannibalized&period=2026-12-06&adWindow=14&weeks=8')).toBe('show=two&week=2026-12-06&ads=14')
    expect(modernAddress('view=unbid&adWindow=30')).toBe('view=market&show=nobid')
    expect(modernAddress('row=race+jacket%40de')).toBe('word=race+jacket&mks=DE')
  })
  it('the page Share of voice: its rules, or its market report', () => {
    expect(fromShareOfVoice('')).toBe('view=rules')
    expect(fromShareOfVoice('market=IT')).toBe('view=rules&mks=IT')
    expect(fromShareOfVoice('market=IT&signal=outbid')).toBe('view=market&show=outbid&mks=IT')
    expect(fromShareOfVoice('view=unbid')).toBe('view=market&show=nobid')
    expect(fromShareOfVoice('rule=r1&tab=history')).toBe('rule=r1&tab=history&view=rules')
  })
})
