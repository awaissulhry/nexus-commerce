import { describe, expect, it } from 'vitest'
import type { AdsRoomHelper } from '@nexus/shared/ads-room'
import type { Exception } from '../todayBoard'
import { looksOf, troubleOf, type Clashes } from './looks'

const h = (id: string, o: Partial<AdsRoomHelper> = {}): AdsRoomHelper => ({ id: `rule:${id}`, job: 'budgets', kind: 'rule', channel: 'amazon', name: `Rule ${id}`, key: null, step: 'AUTO', steps: [], switchedAt: 'rule', closed: null, atMost: null, onlyTells: false, canAsk: true, reach: null, market: null, perDay: null, lastAt: null, week: 0, waits: 0, trouble: null, ready: false, madeBy: 'person', order: 100, href: null, rule: null, ...o })
const c: Clashes = { actors: ['a', 'b', 'c'].map((x) => ({ name: `Rule ${x}`, kind: 'rule', ruleId: x, level: 'AUTO' })), pairs: [{ cls: 'SAME-FIELD', a: 'Rule a', b: 'Rule c', field: 'budget', shared: 40 }, { cls: 'OPPOSED', a: 'Rule a', b: 'Rule b', field: 'budget', shared: 4 }], cadence: [{ name: 'Rule a', ruleId: 'a', pct: 20, capPerDay: 1 }] }
describe('three things to look at', () => {
  it('two that pull at the same thing, in other directions first, and who wins', () => {
    const [first] = looksOf([h('a', { order: 90 }), h('b'), h('c')], c); expect(first).toMatchObject({ title: 'Two helpers want the same budget', helper: 'rule:b', says: '“Rule a” and “Rule b”, in 4 campaigns, one up and one down. “Rule a” is first in the order, so it wins.' })
    expect(looksOf([h('a'), h('b')], c)[0]!.says).toMatch(/same place in the order/)
  })
  it('one that adds a part again and again: in how many days it is 3 times as much', () => expect(looksOf([h('a')], c)).toEqual([expect.objectContaining({ title: '“Rule a” adds 20% again and again', says: 'In 7 days it can be 3 times as much.' })]))
  it('one that is off, or only watches, is in nobody\'s way', () => expect(looksOf([h('a', { step: 'WATCH' }), h('b', { step: 'OFF' })], c)).toEqual([]))
  it('one without a campaign; nothing read is no line', () => { expect(looksOf([h('a', { trouble: 'no_campaign' })], null)).toMatchObject([{ title: '“Rule a” has no campaign', helper: 'rule:a' }]); expect(looksOf([h('a')], null)).toEqual([]) })
})
describe('trouble', () => {
  const e = (key: string, o: Partial<Exception> = {}): Exception => ({ key, severity: 'info', title: 'Server words', detail: '', count: 2, amountCents: null, amountNote: '', action: null, since: null, ...o })
  it('what needs a person first; what the page says elsewhere is not said twice', () => expect(troubleOf([h('a', { trouble: 'no_campaign' })], [e('no-cost-data'), e('failed-mutations', { severity: 'critical' }), e('decisions-waiting'), e('graduation')], 3).map((l) => [l.serious, l.title])).toEqual([[true, '2 changes did not arrive at Amazon'], [false, '“Rule a”: no campaign'], [false, '2 products with ads have no cost'], [false, 'Nobody sets the bids of 3 campaigns']]))
  it('something new from the server keeps its own words, and has a way to go', () => expect(troubleOf([], [e('brand-new')], null)).toEqual([expect.objectContaining({ title: 'Server words', href: '/marketing/ads/health' })]))
})
