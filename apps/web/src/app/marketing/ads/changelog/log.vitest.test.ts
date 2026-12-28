/** The choice of the Change log, its old links, the changes and looks in words, the weeks. Made-up names and numbers. */
import { describe, expect, it } from 'vitest'
import { ADS_TODAY_FATE, type AdsTodayChange, type AdsTodayRun } from '@nexus/shared/ads-today'
import { ADS_ONE_KINDS } from '@nexus/shared/ads-one'
import { backWords, beforeAfter, changeWords, factsOf, helpWords, notReadOf, thinOf, titleOf, underOf } from '../_today/change'
import { choiceOf, doesMore, firstTile, fromOld, isNarrowed, queryOf, RESULT, runIdOf, weekSays, weekWords, WHAT, withBefore, type Control } from './log'

const now = new Date(2026, 2, 10, 12), of = (q: string) => choiceOf(new URLSearchParams(q), now)
const change = (p: Partial<AdsTodayChange> = {}): AdsTodayChange => ({ id: 'amazon:1', at: '2026-03-10T09:00:00Z', channel: 'amazon', market: 'IT', currency: 'EUR', maker: 'rule', by: 'Too dear', makerId: 'r1', what: 'bid', name: 'red lamp', campaign: { id: 'c1', name: 'Lamp exact' }, unit: 'money', before: '50', after: '40', why: null, evidence: null, went: 'arrived', error: null, tries: null, back: { can: 'no', why: '' }, count: 1, run: null, ...p })

describe('the choice', () => {
  it('starts with 7 days and without the hourly plans', () => { const c = of(''); expect([c.from, c.to, c.hourly, isNarrowed(c), c.page, c.per]).toEqual(['2026-03-04', '2026-03-10', false, false, 1, 50]) })
  it('asks the server with the kinds behind each word', () => {
    const p = new URLSearchParams(queryOf(of('what=budget,new&maker=rule&went=bad&q=lamp&page=3'), { channels: 'amazon' }))
    expect([p.get('what'), p.get('maker'), p.get('went'), p.get('q'), p.get('page'), p.get('channels')]).toEqual(['budget,cap,limits_budget,keyword_new,keywords,found', 'rule', 'bad', 'lamp', '3', 'amazon'])
    expect(new URLSearchParams(queryOf(of('what=budget'), {}, true)).has('what')).toBe(false)
  })
  it('the order a person pressed goes to the server, which sorts all pages; words nobody knows are the newest first', () => {
    const asked = (q: string) => { const p = new URLSearchParams(queryOf(of(q), {})); return [p.get('sort'), p.get('dir')] }
    expect([asked('sort=who&dir=asc'), asked('sort=shop'), asked('sort=when&dir=asc'), asked(''), asked('sort=what')]).toEqual([['who', 'asc'], ['shop', 'desc'], ['when', 'asc'], [null, null], [null, null]])
    expect(isNarrowed(of('sort=who'))).toBe(false)
  })
  it('one who asks for the hourly plans sees them; words nobody knows are left out', () => { expect(of('maker=plan').hourly).toBe(true); expect([of('maker=nobody,rule').maker, of('what=x').what, of('page=0').page, of('from=today').from]).toEqual([['rule'], [], 1, '2026-03-04']) })
  it('every kind of change the API names stands under one word, and under one only', () => expect(WHAT.flatMap((w) => w.kinds).sort()).toEqual([...ADS_ONE_KINDS].sort()))
  it('links of the pages before open the same thing', () => {
    const link = (q: string) => fromOld(new URLSearchParams(q)).toString()
    expect([link('kind=bid'), link('kind=harvest'), link('field=dailyBudget'), link('field=PLACEMENT_TOP'), link('campaignId=c1'), link('view=runs&went=bad')]).toEqual(['what=bid%2Cgroup', 'what=new%2Cblock', 'what=budget', 'what=place', 'campaign=c1', 'view=runs&went=bad'])
  })
})

it('🔴 days without today never say "0 changes today"', () => {
  const h = { today: 0, byDay: [{ day: '2026-03-01', n: 4 }, { day: '2026-03-02', n: 3 }] }
  expect(firstTile(h, '2026-03-02', '2026-03-05')).toEqual({ label: 'Changes', n: 7 }); expect(firstTile({ ...h, today: 3 }, '2026-03-05', '2026-03-05')).toEqual({ label: 'Changes today', n: 3 })
})

describe('a change in words', () => {
  it('says what, where, and from what to what', () => { const c = change(); expect([titleOf(c), underOf(c), changeWords(c), beforeAfter(c)]).toEqual(['red lamp', 'Bid · Lamp exact', '€0.50 → €0.40', ['€0.50', '€0.40']]) })
  it('🔴 a value that nobody wrote down for before is not told as the new one', () => {
    const of = (p: Partial<AdsTodayChange>) => beforeAfter(change({ before: null, ...p }))
    expect(of({ what: 'place_page', unit: 'percent', after: '25' })).toEqual(['Not set', '25%'])
    expect(of({ what: 'budget', after: '900' })).toEqual(['Not known', '€9.00'])
    expect(of({ what: 'keyword_new', unit: 'money', after: '40' })).toEqual(['Nothing', '€0.40'])
    expect(of({ what: 'bid', after: null })).toEqual(['–', '–'])
  })
  it('🔴 an ad that somebody took out at eBay is told as an ad that is gone, so the window asks the right question', () => {
    expect(beforeAfter(change({ channel: 'ebay', maker: 'shop', went: 'changed_there', what: 'listings_out', unit: 'word', before: 'ad', after: 'gone' }))).toEqual(['An ad', 'Gone'])
  })
  it('a change by hand does not say that something was looked at', () => {
    const evidence = { metric: 'placementBidding', threshold: 25 }
    expect(factsOf(change({ maker: 'you', evidence }))).toEqual([]); expect(factsOf(change({ maker: 'rule', evidence })).map((f) => f.label)).toEqual(['What it looked at', 'Its limit'])
  })
  it('a change of the whole campaign does not say its name twice', () => { const c = change({ what: 'budget', name: 'Lamp exact', before: '700', after: '900' }); expect([titleOf(c), underOf(c), changeWords(c)]).toEqual(['Lamp exact', 'Budget a day', '€7.00 → €9.00']) })
  it('🔴 a switch, a limit, a cost and a listing say what they are about, and from what to what', () => {
    const of = (p: Partial<AdsTodayChange>) => { const c = change({ campaign: null, ...p }); return [titleOf(c), underOf(c), changeWords(c)] }
    expect(of({ what: 'rule_switch', name: 'Amazon', unit: 'word', before: 'Ask me', after: 'Auto' })).toEqual(['Amazon', 'What Nexus may do', 'Ask me → Auto'])
    expect(of({ what: 'limit', name: 'Italy: highest bid', unit: 'money', before: '70', after: '90' })).toEqual(['Italy: highest bid', 'Limit', '€0.70 → €0.90'])
    expect(of({ what: 'limit', name: 'Italy: older limit of the bids', unit: 'range', before: '30|90', after: null })).toEqual(['Italy: older limit of the bids', 'Limit', '€0.30 to €0.90 → None'])
    expect(of({ what: 'cost', name: 'Red lamp', unit: 'range', before: '500|664', after: '1234|1234' })).toEqual(['Red lamp', 'Cost of the product', '€5.00 to €6.64 → €12.34'])
    expect(of({ channel: 'ebay', what: 'listings_out', name: 'Red lamp', unit: 'word', before: 'ACTIVE', after: 'removed from campaign' })[2]).toBe('On → Out of the ads')
  })
  it('a note is its first line; it changed nothing', () => { const c = change({ what: 'note', went: 'note', maker: 'you', name: 'New photos\nFor the red ones', campaign: null, before: null, after: null }); expect([titleOf(c), underOf(c), changeWords(c)]).toEqual(['New photos', 'Note', '–']) })
  it('did it help, and on what it rests', () => {
    expect([helpWords({ v: 'worse', was: 31, is: 47.5 }), helpWords({ v: 'few', was: null, is: null }), helpWords({ v: 'worse', was: 20, is: null })]).toEqual(['ACoS 31% → 48%', null, 'ACoS 20% → no sale'])
    expect(thinOf({ evidence: { sampleSize: 3, sampleUnit: 'days' } })).toBe('It rests on 3 days')
    expect(thinOf({ evidence: { sampleSize: 30, sampleUnit: 'days' } })).toBeNull()
    expect(factsOf(change({ evidence: { metric: 'spendCents', observed: 2400, threshold: 1000, windowDays: 14 } }))).toEqual([{ label: 'What it looked at', value: 'Spend' }, { label: 'Measured', value: '€24.00' }, { label: 'Its limit', value: '€10.00' }, { label: 'Days it looked at', value: '14' }])
  })
  it('why there is no button to take it back', () => expect([backWords(change({ back: { can: 'done' } })), backWords(change({ back: { can: 'no', why: 'Older than the 24-hour undo window' } })), backWords(change({ went: 'refused', back: { can: 'no', why: 'never landed' } }))]).toEqual(['Taken back', 'Too late', '']))
})

describe('looks and switches', () => {
  const run = (p: Partial<AdsTodayRun>): AdsTodayRun => ({ id: 'amazon:x1', channel: 'amazon', maker: 'rule', by: 'Too dear', ruleId: 'r1', at: '', looked: null, n: 4, arrived: 4, onTheirWay: 0, held: 0, refused: 0, back: 4, why: null, ...p })
  it('the result of a look', () => { expect(RESULT.filter((r) => r.fits(run({}))).map((r) => r.id)).toEqual(['all']); expect(RESULT.filter((r) => r.fits(run({ arrived: 1, refused: 2, onTheirWay: 1 }))).map((r) => r.id)).toEqual(['some', 'way']); expect(runIdOf({ id: 'amazon:x:1' })).toBe('x:1') })
  const row = (p: Partial<Control>): Control => ({ id: '1', at: '', by: 'Ada', userId: null, kind: 'rule-level', what: 'Rule: Too dear', from: null, to: 'Auto', ruleId: 'r1', ...p })
  it('the level a rule had before is the one of its change before; when nobody knows it, it stays not known', () => {
    const rows = withBefore([row({ id: '3', to: 'Off' }), row({ id: '2', to: 'Auto' }), row({ id: '1', to: 'Ask me' }), row({ id: 'x', ruleId: 'r2' })])
    expect(rows.map((r) => [r.from, doesMore(r)])).toEqual([['Auto', false], ['Ask me', true], [null, null], [null, null]])
    expect([doesMore(row({ kind: 'stop' })), doesMore(row({ kind: 'start' })), doesMore(row({ kind: 'campaign-allowed', to: 'No' }))]).toEqual([false, true, false])
    expect([doesMore(row({ kind: 'tax-out', from: 'With the tax in it', to: 'Without the tax' })), doesMore(row({ kind: 'tax-out', from: 'Without the tax', to: 'With the tax in it' })), doesMore(row({ kind: 'tax-out', from: 'Without the tax: Italy', to: 'Without the tax: Germany and Italy' }))]).toEqual([false, true, false])
  })
})

describe('the weeks', () => {
  it('in words', () => expect([weekWords('2026-03-09', '2026-03-15'), weekWords('2026-02-23', '2026-03-01')]).toEqual(['9 to 15 Mar', '23 Feb to 1 Mar']))
  it('one sentence, and none when there is nothing to compare', () => expect([weekSays(4, 12), weekSays(1, -20), weekSays(1, 2), weekSays(null, 2)]).toEqual(['A good week: the ads cost 4% more and sold 12% more.', 'A weaker week: the ads cost about the same and sold 20% less.', 'A week like the one before: the ads cost about the same and sold about the same.', null]))
})

describe('what could not be read', () => {
  it('🔴 lines that are missing and a fate that is not known are two different things', () => {
    expect(notReadOf([])).toBeNull()
    expect(notReadOf(['eBay', 'the limits'])).toEqual({ what: 'The changes of eBay, the limits', more: 'They are not in this list. This does not mean that nothing changed there.' })
    expect(notReadOf([ADS_TODAY_FATE])).toEqual({ what: 'What became of the changes', more: expect.stringContaining('not known now') })
    expect(notReadOf(['eBay', ADS_TODAY_FATE])).toEqual({ what: 'The changes of eBay', more: expect.stringContaining('For the others') })
  })
})
