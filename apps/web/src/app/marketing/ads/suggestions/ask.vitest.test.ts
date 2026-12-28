/** The questions in words, their filters, their order, and what one yes sends. Made-up names and numbers. */
import { describe, expect, it } from 'vitest'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { ALL, alsoQuiet, boxStart, chosen, fromOld, grouped, heldOf, keyDoes, linkedToNothing, monthWords, noYesWords, once, ownOf, proofOf, volumeOf, whereWords, whyWords, yesDoes, yesWord } from './ask'
import { switchedOn } from './columnsBefore'
import { afterAnswer, linesNow } from '../_shared/waitingList'
import { stayWords } from './LimitsWindow'
import { groupHref } from './links'
import { quietWords } from './cols'
import { questionsPath } from './useQuestions'
import { worth } from './YesBar'
import { ebayWith, freshAsk, HOW, readPress, requestsOf, shownWith, stillFresh, type AskLine } from './send'

const ask = (p: Partial<AdsTodayAsk> = {}): AdsTodayAsk => ({
  id: `${p.from ?? 'rule'}:${p.ref ?? 'r1'}`, from: 'rule', ref: 'r1', kind: 'bid', does: 'bid', channel: 'amazon', market: 'IT', currency: 'EUR', name: 'red lamp', match: 'EXACT', lane: null, campaign: { id: 'c1', name: 'Lamp exact' }, group: null, product: { id: 'p1', name: 'Lamp' }, portfolio: null,
  by: { kind: 'rule', id: 'u1', name: 'Too dear' }, why: null, checks: null, over: null, now: { unit: 'money', v: 50 }, next: { unit: 'money', v: 40 }, money: { cents: 600, way: 'less' }, numbers: { days: 14, views: 900, clicks: 31, spendCents: 1240, salesCents: 2400, orders: 2 }, goal: null, volume: null,
  askedAt: '2026-03-10T06:00:00Z', seenAt: null, strong: null, atOnce: false, set: null, noYes: null, own: true, lands: [], ...p,
})
const land = (campaign: string) => ({ campaign, group: null, match: 'EXACT', bidCents: 40 })

describe('who may press what', () => {
  const rule = ask(), ebay = ask({ from: 'ebay', channel: 'ebay' }), idea = ask({ from: 'idea' }), of = (what: 'yes' | 'no', held: string | null, rules: string | null) => [[rule], [ebay], [idea], [idea, rule], [idea, ebay]].map((asks) => heldOf(asks, what, held, rules))
  it('🔴 without the right of the rules "No" is closed for a rule of both shops, and the button says why before the press', () => expect(of('no', null, 'R')).toEqual(['R', 'R', null, 'R', 'R']))
  it('a yes to eBay needs that right too, as eBay asks for it; one to Amazon does not', () => expect(of('yes', null, 'R')).toEqual([null, 'R', null, null, 'R']))
  it('who may change no campaign may press nothing; who has both rights may press all', () => { expect(of('yes', 'C', 'R')).toEqual(['C', 'C', 'C', 'C', 'C']); expect([...of('yes', null, null), ...of('no', null, null)].every((x) => x === null)).toBe(true) })
})

describe('a question in words', () => {
  it('says its place and its proof', () => {
    expect([whereWords(ask()), whyWords(ask())]).toEqual(['Bid in Lamp exact', 'ACoS 52%, 31 clicks, 2 orders, 14 days'])
    expect(whyWords(ask({ numbers: { days: 30, views: null, clicks: 1, spendCents: 50, salesCents: 0, orders: 0 } }))).toBe('No sale, 1 click, 30 days')
    expect(whereWords(ask({ kind: 'new', does: 'keyword', lands: [land('A'), land('B'), land('A')] }))).toBe('New keyword in 2 campaigns')
    expect(whereWords(ask({ kind: 'place', does: 'place', lane: 'PLACEMENT_TOP' }))).toBe('Top of search')
  })
  it('says what a yes does, with the number of the person', () => {
    expect(yesDoes(ask(), 45)).toBe('You pay at most €0.45 for a click on “red lamp” instead of €0.50. You may be seen a little less.')
    expect(yesDoes(ask(), 60)).toContain('You are seen more often.')
    expect([yesWord(ask(), null), yesWord(ask(), 45), yesWord(ask({ does: 'pause' }), null)]).toEqual(['Yes, change to €0.40', 'Yes, change to €0.45', 'Yes, pause it'])
  })
  it('🔴 a new keyword says its start bid before the yes', () => expect(yesDoes(ask({ kind: 'new', does: 'keyword', now: null, next: { unit: 'money', v: 43 }, own: false }), null)).toBe('“red lamp” becomes a keyword of its own. It starts with a bid of €0.43.'))
  it('a month: what it saves, what it may cost, and money that brought nothing', () => {
    expect([monthWords(ask()), monthWords(ask({ money: { cents: 3000, way: 'less', pure: true } })), monthWords(ask({ money: { cents: 3000, way: 'more', most: true } })), monthWords(ask({ money: null }))]).toEqual([{ sum: '−€6', under: 'less spend' }, { sum: '−€30', under: 'pure waste' }, { sum: '+€30', under: 'at most' }, null])
  })
  it('why it asks: each check of the rule beside what is true', () => {
    expect(proofOf(ask({ checks: 'ACoS > 40% and Clicks ≥ 12', over: '14 days' }))).toEqual([{ what: 'ACoS', is: '52%', wants: 'more than 40%', ok: true }, { what: 'Clicks', is: '31', wants: 'at least 12', ok: true }, { what: 'Days it looked at', is: '14 days', wants: '', ok: null }])
    expect(proofOf(ask({ checks: 'Clicks ≥ 15 and Orders = 0', numbers: { days: 60, views: null, clicks: 20, spendCents: 900, salesCents: 0, orders: 0 } }))[1]).toEqual({ what: 'Orders', is: '0', wants: 'none', ok: true })
    expect(proofOf(ask({ channel: 'ebay', from: 'ebay', checks: JSON.stringify([{ metric: 'clicks', op: 'gte', threshold: 10, actual: 12, met: true }]) }))).toEqual([{ what: 'Clicks', is: '12', wants: 'at least 10', ok: true }])
  })
  it('one that has no yes says why', () => expect([noYesWords(ask()), noYesWords(ask({ noYes: 'only_an_idea' })), noYesWords(ask({ from: 'asked' }))]).toEqual([null, 'Only an idea: there is nothing to send. Do it by hand, or say no', 'This one is answered in Approvals']))
})

describe('searches a week', () => {
  const of = (volume: AdsTodayAsk['volume']) => volumeOf({ volume })
  it('say which week they are of; a real zero stays', () => expect([of({ n: 1200, week: '2026-10-04' }), of({ n: 0, week: '2026-10-04' })]).toEqual([{ n: 1200, week: '4 Oct' }, { n: 0, week: '4 Oct' }]))
  it('nothing when the number or its week is missing: never 0', () => expect([of(null), of({ n: 1200, week: null }), of({ n: 1200, week: 'last week' })]).toEqual([null, null, null]))
})
describe('a number of their own', () => {
  it('is read in the unit of the question; the same number is not their own', () => {
    expect(boxStart(ask())).toBe('0.40')
    expect([ownOf(ask(), undefined), ownOf(ask(), '0.40'), ownOf(ask(), '0,45'), ownOf(ask(), '€0.4')]).toEqual([{ own: null, bad: null }, { own: null, bad: null }, { own: 45, bad: null }, { own: null, bad: null }])
    expect(ownOf(ask({ kind: 'place', does: 'place', next: { unit: 'percent', v: 24 } }), '30%')).toEqual({ own: 30, bad: null })
  })
  it('one that cannot be sent says so', () => { for (const t of ['', 'abc', '0', '5000']) expect(ownOf(ask(), t).bad, t).not.toBeNull(); expect(ownOf(ask({ does: 'place', next: { unit: 'percent', v: 24 } }), '901').bad).toBe('At most 900%') })
  it('nobody writes a number where the asker counts it', () => expect(ownOf(ask({ own: false }), '9')).toEqual({ own: null, bad: null }))
})

describe('the list', () => {
  const idea = (p: Partial<AdsTodayAsk> = {}) => ask({ from: 'idea', ref: 'i1', by: { kind: 'idea', id: null, name: '' }, ...p })
  it('one question once: the idea about the same thing stands behind the question of the rule', () => {
    const { lines, twins } = once([ask(), idea({ name: 'Red Lamp ' }), idea({ ref: 'i2', name: 'blue lamp' }), idea({ ref: 'i3', campaign: { id: 'c2', name: 'Other' } }), idea({ ref: 'i4', does: 'look' })])
    expect(lines.map((l) => l.id)).toEqual(['rule:r1', 'idea:i2', 'idea:i3', 'idea:i4'])
    expect(twins.get('rule:r1')?.map((t) => t.ref)).toEqual(['i1'])
  })
  it('the most money first; a tie: the one that brought no sale', () => {
    const of = (ref: string, cents: number | null, pure = false) => ask({ ref, money: cents === null ? null : { cents, way: 'less', ...(pure ? { pure: true as const } : {}) } })
    expect(grouped([of('none', null), of('a', 100), of('b', 900), of('c', 100, true)], 'none').map((a) => a.ref)).toEqual(['b', 'c', 'a', 'none'])
  })
  it('groups: the one with the most money first', () => {
    const of = (ref: string, rule: string, cents: number) => ask({ ref, by: { kind: 'rule', id: rule, name: rule }, money: { cents, way: 'less' } })
    expect(grouped([of('a', 'One', 500), of('b', 'Two', 400), of('c', 'Two', 300)], 'rule').map((a) => a.ref)).toEqual(['b', 'c', 'a'])
  })
  it('the filters', () => {
    const now = new Date('2026-03-12T06:00:00Z'), a = ask()
    for (const yes of [{}, { product: ['Lamp'] }, { who: ['Rule'] }, { rule: ['Too dear'] }, { portfolio: ['Without a portfolio'] }, { money: { min: '5', max: '' } }, { acos: { min: '50', max: '60' } }, { age: { min: '1', max: '3' } }]) expect(chosen(a, { ...ALL, ...yes }, now), JSON.stringify(yes)).toBe(true)
    for (const no of [{ product: ['Chair'] }, { who: ['Claude'] }, { strong: ['High'] }, { waste: true }, { cost: { min: '13', max: '' } }, { age: { min: '3', max: '' } }]) expect(chosen(a, { ...ALL, ...no }, now), JSON.stringify(no)).toBe(false)
  })
})

describe('the columns of the table before', () => {
  it('only what a person switched on themselves is taken over', () => {
    const kept: Record<string, string> = { bids: JSON.stringify({ visible: ['adGroup', 'spend', 'clicks', 'tacos'] }), budget: JSON.stringify({ visible: ['spend'] }), other: 'broken' }
    expect([...switchedOn((l) => kept[l] ?? null)]).toEqual(['clicks', 'goal'])
    expect(switchedOn(() => null).size).toBe(0)
  })
})
describe('quiet', () => {
  it('holds the whole keyword or campaign: the other questions about it go with it', () => {
    const a = ask({ target: 't1' }), all = [a, ask({ ref: 'r2', target: 't1', does: 'pause' }), ask({ ref: 'r3', target: 't2' }), ask({ ref: 'b1', does: 'budget', kind: 'budget' }), ask({ ref: 'p1', does: 'place', kind: 'place' }), ask({ from: 'goal', ref: 'g1' }), ask({ from: 'goal', ref: 'g2' }), ask({ from: 'ebay', ref: 'e1', channel: 'ebay' })]
    expect(alsoQuiet([a], all).map((x) => x.ref)).toEqual(['r2'])
    expect(alsoQuiet([all[3]!], all).map((x) => x.ref)).toEqual(['p1'])
    expect(alsoQuiet([all[5]!], all).map((x) => x.ref)).toEqual(['g2'])
    expect(alsoQuiet([all[7]!], all)).toEqual([])
  })
})
describe('a saved link of the page before', () => {
  const now = (q: string) => fromOld(new URLSearchParams(q)).toString()
  it('opens the same thing', () => {
    expect(now('view=bids')).toBe('tab=bid')
    expect(now('view=negatives&status=applied&row=r9')).toBe('tab=block&view=you&open=r9')
    expect(now('view=recommendations')).toBe('who=Nexus+idea')
    expect(now('rule=u1&market=IT')).toBe('rule=u1&mks=IT')
    expect(now('status=pending')).toBe('')
  })
  it('a link of today stays as it is', () => { for (const q of ['tab=budget&view=quiet', 'view=you&open=rule%3Ar1', 'tab=bid']) expect(now(q)).toBe(q) })
})

describe('one yes', () => {
  const rule = ask(), budget = ask({ ref: 'r2', kind: 'budget', does: 'budget', next: { unit: 'money', v: 700 } }), goal = ask({ from: 'goal', ref: 'g1', does: 'goal', kind: 'ai' }), idea = ask({ from: 'idea', ref: 'i1', apply: { kind: 'bid', payload: { changes: [] } } })
  const at = Date.parse('2026-03-10T10:00:00Z'), until = '2026-03-10T10:00:20.000Z'
  it('is one press: the rules with the number of the person, the goals, the ideas', () => {
    expect(requestsOf([rule, budget, goal, idea], (a) => (a.ref === 'r1' ? 45 : a.ref === 'r2' ? 650 : null))).toEqual([
      { method: 'POST', path: '/api/advertising/suggestions/bulk', body: { ops: [{ id: 'r1', kind: 'apply', shown: { now: 50, next: 40, stamp: null }, resultBidCents: 45 }, { id: 'r2', kind: 'apply', shown: { now: 50, next: 700, stamp: null }, resultBudgetEur: 6.5 }] } },
      { method: 'POST', path: '/api/advertising/ai-decisions/bulk', body: { ops: [{ id: 'g1', kind: 'approve' }] } },
      { method: 'POST', path: '/api/advertising/today/ideas', body: { ideas: [{ id: 'i1', label: 'red lamp', kind: 'bid', payload: { changes: [] }, shown: { now: 50, next: 40 } }] } },
    ])
  })
  it('🔴 what stood on the page goes with it: a rule its numbers and its content, a goal and an idea the value of now, eBay its own words', () => {
    const r = ask({ stamp: 'n.a', stampMoney: 'm.a', now: { unit: 'money', v: 35 }, next: { unit: 'money', v: 42 } }), new_ = ask({ does: 'keyword', kind: 'new', now: null, next: { unit: 'money', v: 50 }, stamp: 'n.k', stampMoney: 'm.k' })
    expect([shownWith(r), shownWith({ ...r, stampMoney: undefined, now: null, next: null }), shownWith(new_)]).toEqual([{ shown: { now: 35, next: 42, stamp: 'm.a' } }, { shown: { now: null, next: null, stamp: 'n.a' } }, { shown: { stamp: 'm.k' } }])
    expect([shownWith(ask({ from: 'goal', does: 'budget', now: { unit: 'money', v: 2000 } })), shownWith(ask({ from: 'goal', does: 'goal' })), shownWith(ask({ from: 'idea', now: { unit: 'money', v: 35 } }))]).toEqual([{ shown: { now: 2000, next: 40 } }, {}, { shown: { now: 35, next: 40 } }])
    expect(ebayWith(ask({ from: 'ebay', channel: 'ebay', stamp: 'x', says: { now: '6%', next: '8%' } }))).toEqual({ now: '6%', next: '8%', stamp: 'x' })
  })
  it('🔴 what many are worth: a sum that nobody counted, or that was taken out, is left away and never "€0"', () => {
    const less = ask({ money: { way: 'less', cents: 4200 } as never }), none = ask({ money: null })
    expect([worth([none, none]), worth([none], ), worth([less, none]), worth([{ ...less, noYes: 'no_money' } as never])]).toEqual([[], [], ['about €42 a month less waste'], []])
  })
  it('🔴 a question over the highest bid that the button cannot cut says why', () => {
    expect([stayWords(0, 0), stayWords(1, 0), stayWords(0, 7), stayWords(2, 5)]).toEqual(['', '1 stays over it: a limit of the product allows more.', '7 stay over it: a goal or an idea counts its bid anew, and the limit holds when it is sent.', '7 stay over it: 2: a limit of the product allows more; 5: a goal or an idea counts its bid anew, and the limit holds when it is sent.'])
  })
  it('🔴 it moved: nothing went, and the question stands there with its new numbers; another card is read again', () => {
    const changed = { unit: 'bid' as const, now: 150, next: 180, stamp: 'm.b' }, one = readPress([rule], { answers: [{ status: 200, body: { results: [{ id: 'r1', ok: false, refused: true, error: 'The bid is €1.50 now', changed }] } }] }, at).said.get('rule:r1')!
    expect(one).toMatchObject({ ok: false, words: 'Changed since you looked. Nothing was sent', fresh: { id: 'rule:r1', now: { unit: 'money', v: 150 }, next: { unit: 'money', v: 180 }, stampMoney: 'm.b' } })
    expect(shownWith(one.fresh!)).toEqual({ shown: { now: 150, next: 180, stamp: 'm.b' } })
    expect(readPress([rule], { answers: [{ status: 200, body: { results: [{ id: 'r1', ok: false, refused: true, error: 'Another one', changed: { unit: null, now: null, next: null, stamp: 'm.c' } }] } }] }, at).said.get('rule:r1')).toMatchObject({ ok: false, read: true })
    const e = ask({ from: 'ebay', channel: 'ebay', does: 'start', now: { unit: 'word', v: '2 unpromoted listing(s)' }, says: { now: '2 unpromoted listing(s)', next: 'enroll' }, stamp: 'x' })
    expect([freshAsk(e, { now: '9 unpromoted listing(s)', next: 'enroll', stamp: 'y' }), freshAsk({ ...e, does: 'rate' }, { now: '12%', next: '8%', stamp: 'z' })]).toMatchObject([{ now: { unit: 'word', v: '9 unpromoted listing(s)' }, says: { now: '9 unpromoted listing(s)' }, stamp: 'y' }, { now: { unit: 'percent', v: 12 }, next: { unit: 'percent', v: 8 } }])
  })
  it('🔴 the list was NOT read since the answer: the numbers of the answer stand, whatever the older reading says', () => {
    const v = (n: number) => ({ unit: 'money' as const, v: n }), of = (l: AskLine) => [l.now?.v, l.next?.v], reading = (now: number, next: number, stampMoney = 'm.a') => { const a = ask({ now: v(now), next: v(next), stampMoney }); return (): AskLine => ({ ...a, read: a }) }
    const old = reading(2200, 1760), { newer } = afterAnswer<AskLine>([old()], (a) => ({ ...a, now: v(2900), next: v(2320) })), now = (l: AskLine) => linesNow([l], newer, HOW)[0]!
    expect([of(now(old())), of(now(old())), shownWith(now(old()))]).toEqual([[2900, 2320], [2900, 2320], { shown: { now: 2900, next: 2320, stamp: 'm.a' } }])
    // Read after it: what the server says now. The value of now is always of the reading, the new one of a rule may be older than the answer.
    expect([of(now(reading(3100, 2480)())), of(now(reading(2900, 1760)())), of(now(reading(2900, 2610, 'm.c')())), of(linesNow([old()], {}, HOW)[0]!)]).toEqual([[3100, 2480], [2900, 2320], [2900, 2610], [2200, 1760]])
  })
  it('🔴 the list was read again: an idea that is counted anew is another one, though its id is the same; a rule keeps the number of the answer', () => {
    const v = (n: number) => ({ unit: 'money' as const, v: n }), i = (now: number, next: number) => ask({ from: 'idea', now: v(now), next: v(next) }), r = (now: number, next: number, stamp: string) => ask({ now: v(now), next: v(next), stampMoney: stamp })
    expect([stillFresh(i(150, 180), i(150, 42)), stillFresh(i(35, 42), i(150, 42))]).toEqual([false, true])
    expect([stillFresh(r(150, 178, 'm.a'), r(150, 180, 'm.a')), stillFresh(r(150, 180, 'm.b'), r(150, 180, 'm.a')), stillFresh(r(35, 42, 'm.a'), r(150, 180, 'm.a'))]).toEqual([true, false, false])
    const e = (next: string, stamp: string) => ask({ from: 'ebay', channel: 'ebay', says: { now: '6%', next }, stamp }); expect([stillFresh(e('8%', 'x'), e('8%', 'x')), stillFresh(e('10%', 'x'), e('8%', 'x')), stillFresh(e('8%', 'y'), e('8%', 'x'))]).toEqual([true, false, false])
  })
  it('more than 200 are more requests of the same press', () => expect(requestsOf(Array.from({ length: 401 }, (_, i) => ask({ ref: `r${i}` })), () => null).map((r) => (r.body.ops as unknown[]).length)).toEqual([200, 200, 1]))
  it('says for each question what became of it, and what can be stopped', () => {
    const { said, past } = readPress([rule, budget, goal, idea], { pressId: 'x', stopUntil: until, answers: [
      { status: 200, body: { results: [{ id: 'r1', ok: true, queued: [{}] }, { id: 'r2', ok: false, error: 'automation_halted' }] } }, { status: 200, body: { results: [{ id: 'g1', ok: true }] } }, { status: 500, body: null },
    ] }, at)
    expect(said.get('rule:r1')).toEqual({ ok: true, words: 'On its way', queued: { queueId: 'x', pressId: 'x', stopAt: Date.parse(until) } })
    expect(said.get('rule:r2')?.ok).toBe(false)
    expect(said.get('goal:g1')).toEqual({ ok: true, words: 'Done' })
    expect([said.get('idea:i1')?.ok, past]).toEqual([false, []])
  })
  it('one past a limit of their own is asked about first', () => {
    const limits = [{ limit: 'max', reason: 'bid 200¢ exceeds the 150¢ ceiling' }]
    expect(readPress([rule], { answers: [{ status: 200, body: { results: [{ id: 'r1', ok: false, needsConfirmation: { limits } }] } }] }, at).past).toEqual([{ ask: rule, limits }])
  })
})

describe('the keys and the links of the list', () => {
  it('J and K move in every list; R asks again what was said no to, went away or is quiet', () => {
    expect(['j', 'k', 'a', 'e', 'p', 'r'].map((k) => keyDoes(k, 'waiting'))).toEqual(['next', 'back', 'yes', 'no', 'quiet', null])
    for (const view of ['no', 'old', 'quiet']) expect(['j', 'a', 'e', 'p', 'r'].map((k) => keyDoes(k, view))).toEqual(['next', null, null, null, 'again'])
    expect([keyDoes('r', 'you'), keyDoes('j', 'alone'), keyDoes('r', 'alone')]).toEqual([null, null, null])
  })
  it('a link about one campaign says when nothing waits there', () => {
    expect(linkedToNothing({ campaign: 'c9' }, [ask()])).toBe('this campaign')
    expect(linkedToNothing({ campaign: 'c1', product: 'p1' }, [ask()])).toBeNull()
    expect(linkedToNothing({ campaign: null, group: null }, [])).toBeNull()
  })
  it('a question opens its ad group, with its keyword marked', () => {
    expect(groupHref(ask({ group: { id: 'g1', name: 'Red' }, target: 't1' }))).toBe('/marketing/ads/campaigns/c1/ad-groups/g1?tab=targets&focus=t1')
    expect(groupHref(ask({ group: { id: 'g1', name: 'Red' } }))).toBe('/marketing/ads/campaigns/c1/ad-groups/g1?tab=targets')
    expect([groupHref(ask()), groupHref(ask({ channel: 'ebay', group: { id: 'g1', name: 'Red' } }))]).toEqual([null, null])
  })
})

it('older answers are asked for only in the lists that end after 30 days', () => {
  expect(questionsPath('rule', 'no', true)).toBe('/advertising/today/questions?from=rule&view=no&older=1')
  expect([questionsPath('rule', 'no', false), questionsPath('goal', 'waiting', true), questionsPath('ebay', 'quiet', true)].every((p) => !p.includes('older'))).toBe(true)
})
it('quiet says until when, or that it waits for you', () => {
  expect(quietWords(ask({ quiet: { until: '2026-04-02T09:00:00Z', by: 'Ada', id: 'm1' } }))).toMatch(/^Quiet until 2 Apr/)
  expect(quietWords(ask({ quiet: { until: null, by: 'Ada', id: 'm1' } }))).toBe('Quiet until you wake it up')
})
