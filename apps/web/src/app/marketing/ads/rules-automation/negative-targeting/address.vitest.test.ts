import { describe, expect, it } from 'vitest'
import { kindsOf, modernAddress, ruleShowOf, rowTabOf, showOf, stopShowOf, stopTabOf, viewOf, wordTabOf } from './address'

/** Every address of the page before opens the same thing on this one. */
describe('old addresses', () => {
  const now = (s: string) => modernAddress(s)
  it('the lists keep their meaning in new words', () => {
    expect(now('show=turned-on')).toBe('show=on')
    expect(now('show=clashes&market=IT')).toBe('show=clash&market=IT')
    expect(now('view=stopped&show=turned-on')).toBe('view=stopped&show=on')
    expect(now('view=stopped&show=kept')).toBe('view=stopped&show=paused')
    expect(now('view=stopped&show=negated')).toBe('view=stopped&show=blocked')
    expect(now('view=stopped&show=still-bought')).toBe('view=stopped&show=still')
    for (const s of ['wasting', 'waiting', 'skipped', 'protected', 'all']) expect([s, now(`show=${s}`), showOf(s)]).toEqual([s, null, s])
    for (const s of ['wasting', 'blocked', 'all']) expect(now(`view=words&show=${s}`)).toBeNull()
  })
  it('order, page and the kinds', () => {
    expect(now('view=wasting&sort=-spend&page=3&pageSize=200')).toBe('')
    expect(now('kind=term')).toBe('kind=search%2Cpage')
    expect(now('kind=all')).toBe('')
    expect(kindsOf('search,page,other')).toEqual(['search', 'page'])
  })
  it('the windows and their tabs', () => {
    expect(now('row=term%3AIT%7Cg1%7Ctent&tab=where')).toBeNull()
    expect(now('view=stopped&row=neg:n1&tab=overview')).toBe('view=stopped&row=neg%3An1')
    expect(now('view=words&word=w&tab=terms')).toBe('view=words&word=w&tab=searches')
    expect([rowTabOf('x'), stopTabOf(null), wordTabOf('terms')]).toEqual(['overview', 'help', 'searches'])
  })
  it('the archived rules, and the maker', () => {
    expect(now('view=rules&archived=1')).toBe('view=rules&show=arch')
    expect(now('view=rules&builder=new')).toBeNull()
    expect(ruleShowOf('ask')).toBe('ASK')
  })
  it('an address of now stays, and one that is made new is stable', () => {
    for (const s of ['', 'show=on', 'view=stopped&show=notthere', 'view=rules&show=AUTO', 'protected=1&tab=kept', 'asks=1']) expect(now(s)).toBeNull()
    for (const s of ['show=turned-on&sort=x', 'view=rules&archived=1', 'kind=term&page=2']) expect(now(now(s)!)).toBeNull()
    expect([viewOf('x'), stopShowOf('x'), showOf('x')]).toEqual(['wasting', null, null])
  })
})
