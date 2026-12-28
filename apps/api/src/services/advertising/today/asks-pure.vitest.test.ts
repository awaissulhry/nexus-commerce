import { describe, expect, it } from 'vitest'
import { askedKind, backDays, byMoney, ebayAsk, goalAsk, ideaAsk, monthOf, money, NO_PLACE, percent, ruleAsk, shopOf, valueSaid, word, type RuleAskRow } from './asks-pure.js'
import { ebayKind, helpOf, kindOfActions, stepsOf } from './kinds.js'
import { refusedWhy, wentAny } from './ideas.js'
import { mostOf, productOfItems } from './places.js'

const at = new Date('2026-03-02T08:00:00Z')
const m30 = { windowDays: 30, impressions: 4000, clicks: 40, spendCents: 2000, salesCents: 0, orders: 0, acos: null, roas: 0, ctr: 0.01, cvr: 0, cpcCents: 50 }
const row = (x: Partial<RuleAskRow>): RuleAskRow => ({
  id: 's1', ruleId: 'r1', ruleName: 'Old name', marketplace: 'IT', entityType: 'AD_TARGET', entityId: 't1', entityName: null, proposedAction: { type: 'bid_apply', op: 'decPct', value: 20 }, status: 'pending', createdAt: at, lastSeenAt: at,
  family: 'bids', source: { href: null, label: 'red kettle', keyword: 'red kettle', matchType: 'EXACT', campaignId: 'c1', campaignName: 'Kettles' }, metrics: m30, current: { bidCents: 50, targetAcosPct: 25 }, suggested: { bidCents: 40 }, volume: null, searchVolumeWeekStart: null, ...x,
})

describe('a month', () => {
  it('of a lower bid is the part of the ads cost it takes away, and pure when nothing was sold', () => {
    expect(monthOf('bid', money(50), money(40), { days: 30, views: 1, clicks: 40, spendCents: 2000, salesCents: 0, orders: 0 })).toEqual({ cents: 400, way: 'less', pure: true })
    expect(monthOf('bid', money(50), money(60), { days: 15, views: 1, clicks: 40, spendCents: 1000, salesCents: 9000, orders: 2 })).toEqual({ cents: 400, way: 'more', most: true })
  })
  it('of a budget is 30 times the difference, at most', () => expect(monthOf('budget', money(1200), money(1500), null)).toEqual({ cents: 9000, way: 'more', most: true }))
  it('of a block is all it cost; without numbers it is not known', () => {
    expect(monthOf('block', word('shown'), word('block_exact'), { days: 60, views: 1, clicks: 9, spendCents: 3000, salesCents: 0, orders: 0 })).toEqual({ cents: 1500, way: 'less', pure: true })
    expect(monthOf('block', word('shown'), word('block_exact'), null)).toBeNull()
  })
  it('of a place goes by what is paid on top of the bid', () => expect(monthOf('place', percent(100), percent(50), { days: 30, views: 1, clicks: 1, spendCents: 4000, salesCents: 100, orders: 1 })).toEqual({ cents: 1000, way: 'less' }))
})

describe('a question of a rule', () => {
  it('carries the live name of its rule, both bids and the goal of the campaign', () => {
    const a = ruleAsk(row({}), { name: 'New name', checks: 'Clicks >= 20', over: 'Last 14 days', acosPct: 40 }, { ...NO_PLACE, currency: 'EUR' })
    expect(a).toMatchObject({ id: 'rule:s1', kind: 'bid', does: 'bid', name: 'red kettle', now: { v: 50 }, next: { v: 40 }, by: { name: 'New name', id: 'r1' }, goal: { pct: 25, from: 'campaign' }, own: true, noYes: null, money: { cents: 400, way: 'less', pure: true } })
  })
  it('to pause is on → paused, and takes no number', () => expect(ruleAsk(row({ proposedAction: { type: 'pause_target' }, current: { entityStatus: 'ENABLED' }, suggested: {} }), null, NO_PLACE)).toMatchObject({ does: 'pause', now: { v: 'on' }, next: { v: 'paused' }, own: false }))
  it('about a place names the place and its percent', () => expect(ruleAsk(row({ family: 'placement', entityType: 'CAMPAIGN', proposedAction: { type: 'placement_apply', placement: 'PLACEMENT_PRODUCT_PAGE' }, current: { placementPct: 0 }, suggested: { placementPct: 30 } }), null, NO_PLACE)).toMatchObject({ kind: 'place', lane: 'PLACEMENT_PRODUCT_PAGE', now: { unit: 'percent', v: 0 }, next: { v: 30 }, name: 'Kettles', own: true }))
  it('for one search in many campaigns has a range of start bids', () => expect(ruleAsk(row({ family: 'new-keywords', entityType: 'SEARCH_TERM', proposedAction: { type: 'promote_to_exact' }, suggested: { bidCents: 40, bidCentsMax: 62, destinations: [{ campaignName: 'A', adGroupName: 'g', adProduct: null, matchType: 'EXACT', bidCents: 40, note: '' }] } }), null, NO_PLACE)).toMatchObject({ kind: 'new', next: { v: 40, to: 62 }, lands: [{ campaign: 'A', bidCents: 40 }] }))
  it('for the whole account lists its lines with the names of their ad groups, and leaves out what it refuses', () => {
    const a = ruleAsk(row({ family: 'new-keywords', entityType: 'ACCOUNT', proposedAction: { type: 'harvest_and_negate', items: [{ query: 'blue kettle', step: 'create', externalAdGroupId: '9' }, { query: 'toy kettle', step: 'negate', externalAdGroupId: '8' }, { query: 'x', step: 'refused' }] } }), null, NO_PLACE, new Map([['9', { group: 'g9', campaign: 'Kettles exact' }]]))
    expect(a.lands).toEqual([{ campaign: 'Kettles exact', group: 'blue kettle', match: 'EXACT', bidCents: null }, { campaign: null, group: 'toy kettle', match: 'NEGATIVE_EXACT', bidCents: null }])
    expect(a).toMatchObject({ does: 'sweep', money: null, numbers: null, own: false })
  })
})

describe('what goes back with a yes', () => {
  it('🔴 a question of a rule and one of eBay have a stamp of what they are about; another list is another one', () => {
    const a = ruleAsk(row({}), null, NO_PLACE), b = ruleAsk(row({ proposedAction: { type: 'bid_apply', op: 'decPct', value: 40 } }), null, NO_PLACE)
    expect([a.stamp?.slice(0, 2), a.stampMoney?.slice(0, 2), a.stamp === b.stamp, a.stampMoney === b.stampMoney]).toEqual(['n.', 'm.', true, false])
    const e = (n: number) => ebayAsk({ id: 'e', ruleId: null, kind: 'enroll_catch_all', entityRef: { campaignId: 'c', listingIds: Array.from({ length: n }, (_, i) => `l${i}`) }, proposedAction: { from: `${n} listings`, to: 'start' }, reasoning: null, estimatedImpact: null, status: 'PENDING', createdAt: at }, null, null, NO_PLACE)
    expect([e(2).says, e(2).stamp === e(9).stamp]).toEqual([{ now: '2 listings', next: 'start' }, false])
  })
})

describe('the others', () => {
  it('a goal that is off, or that only says something, gets no yes', () => {
    const g = { id: 'g', at, module: 'bid', action: 'BID_RAISE', campaignId: 'c', campaignName: 'Kettles', before: { cents: 48 }, after: { cents: 55 }, reason: 'why', planId: 'p', planName: 'Plan', planEnabled: true, status: 'PROPOSED' }
    expect(goalAsk(g, NO_PLACE, 14)).toMatchObject({ kind: 'ai', set: 14, noYes: null, own: false, now: { v: 48 }, next: { v: 55 } })
    expect(goalAsk({ ...g, planEnabled: false }, NO_PLACE, 14).noYes).toBe('goal_off')
    expect(goalAsk({ ...g, module: 'harvest' }, NO_PLACE, null)).toMatchObject({ noYes: 'goal_only_says', does: 'look', set: null })
  })
  it('an idea without a button is only an idea; one with a button sends its own body', () => {
    const idea = { id: 'bid:t1', category: 'bid' as const, severity: 'high' as const, title: 'Lower bid on “red kettle” (EXACT)', detail: 'd', estImpactCents: 1, metrics: { clicks: 40, spendCents: 2000, salesCents: 0 }, apply: { kind: 'bid', payload: { changes: [{ targetId: 't1', proposedBidCents: 40 }] } } }
    expect(ideaAsk(idea, 30, { market: 'IT', campaign: { id: 'c', name: 'Kettles' }, group: null, nowCents: 50, match: 'EXACT' }, NO_PLACE, at)).toMatchObject({ name: 'red kettle', now: { v: 50 }, next: { v: 40 }, apply: { kind: 'bid' }, noYes: null, strong: 'high' })
    expect(ideaAsk({ ...idea, id: 'sov:outbid:IT:kettle', category: 'sov', apply: null }, 30, { market: 'IT', campaign: null, group: null, nowCents: null, match: null }, NO_PLACE, at)).toMatchObject({ kind: 'other', does: 'look', noYes: 'only_an_idea' })
  })
  it('🔴 an idea to make a keyword says the bid it starts with, and its yes carries that one', () => {
    const g = { query: 'red kettle', externalAdGroupId: 'x', clicks: 40, costCents: 1700, orders: 3 }, idea = (more: object = {}) => ideaAsk({ id: 'grad:x:red kettle', category: 'graduate' as const, severity: 'medium' as const, title: 'Graduate converting term “red kettle” to exact', detail: 'd', estImpactCents: 1, apply: { kind: 'harvest-graduate', payload: { graduations: [{ ...g, ...more }] } } }, 30, { market: 'IT', campaign: null, group: null, nowCents: null, match: 'EXACT' }, NO_PLACE, at)
    const sent = (a: ReturnType<typeof idea>) => (a.apply!.payload as { graduations: Array<{ query: string; bidEur?: number }> }).graduations[0]
    expect(idea()).toMatchObject({ does: 'keyword', next: { unit: 'money', v: 43 } }); expect(sent(idea())).toMatchObject({ query: 'red kettle', bidEur: 0.43 })
    // Never under 0.05, as the harvest does it; its own bid stays; without a click there is no number to say, and none is made up.
    expect([idea({ costCents: 40 }).next, idea({ bidEur: 0.6 }).next, idea({ clicks: 0, costCents: 0 }).next]).toEqual([{ unit: 'money', v: 5 }, { unit: 'money', v: 60 }, { unit: 'word', v: 'exact' }]); expect(sent(idea({ clicks: 0, costCents: 0 }))?.bidEur).toBeUndefined()
  })
  it('a rate of eBay is a percent, goes at once, and its week is told as a month', () => {
    const a = ebayAsk({ id: 'p', ruleId: 'r', kind: 'adjust_ad_rate', entityRef: { campaignId: 'e', campaignName: 'General', listingId: '11', marketplace: 'EBAY_DE' }, proposedAction: { from: '12%', to: '8.5%' }, reasoning: { windowDays: 30, facts: { clicks: 10, adFeesCents: 900, salesCents: 5000 } }, estimatedImpact: { feesDeltaCentsPerWeek: -70 }, status: 'PENDING', createdAt: at }, 'Kettle', 'Rate rule', NO_PLACE)
    expect(a).toMatchObject({ channel: 'ebay', market: 'DE', name: 'Kettle', does: 'rate', atOnce: true, now: { unit: 'percent', v: 12 }, next: { v: 8.5 }, money: { cents: 300, way: 'less' }, noYes: null })
  })
  it('a kind that the eBay part cannot carry out gets no yes', () => expect(ebayAsk({ id: 'p', ruleId: null, kind: 'raise_budget', entityRef: {}, proposedAction: { from: '€5.00', to: '€6.00' }, reasoning: null, estimatedImpact: null, status: 'PENDING', createdAt: at }, null, null, NO_PLACE)).toMatchObject({ noYes: 'ebay_has_no_way', now: { v: 500 }, next: { v: 600 } }))
  it('a request finds its kind by the name of its tool', () => expect(['set-target-bid', 'create-negative-keyword', 'apply-harvest', 'set-ad-budget', 'lower-ad-bids-for-stock', 'save-ad-rule'].map((t) => askedKind(t).kind)).toEqual(['bid', 'block', 'new', 'budget', 'bid', 'other']))
})

describe('what became of it', () => {
  it('tells Nexus’ own no from the no of the shop', () => {
    expect(shopOf({ state: 'refused', detail: 'over the limit' })).toEqual({ shop: 'held', error: 'over the limit' })
    expect(shopOf({ state: 'failed', detail: 'archived' }).shop).toBe('refused')
    expect(shopOf({ state: 'unknown', detail: null }).shop).toBe('not_known')
    expect(shopOf({ state: 'delivered', detail: null }, true).shop).toBe('skipped')
  })
  it('reads the values of old lines', () => expect(['€0.58', '38¢', '+24%', 'Paused', ''].map(valueSaid)).toEqual([money(58), money(38), percent(24), word('Paused'), null]))
  it('a judgement in four words; one that a newer change replaced is none', () => expect([['worse', null], ['not_enough_data', null], ['not_worse', 'better'], ['not_worse', 'flat'], ['superseded', 'better']].map(([verdict, outcome]) => helpOf({ verdict: verdict!, outcome }))).toEqual(['worse', 'few', 'better', 'same', null]))
  it('an idea whose write was refused says why; a count of nothing is no yes', () => {
    expect(wentAny({ applied: 0, notSent: 1 })).toBe(false); expect(wentAny({ negativesAdded: 1, keywordsGraduated: 0 })).toBe(true); expect(wentAny({ paused: ['c'], skipped: 0 })).toBe(true)
    expect(refusedWhy({ notSentReasons: ['over your highest bid'] })).toBe('over your highest bid'); expect(refusedWhy({ errors: [{ error: 'not there' }] })).toBe('not there'); expect(refusedWhy({ applied: 1 })).toBeNull()
  })
  it('🔴 a block that was not taken says why: the shop, or a word that sold and is kept', () => {
    const none = { negativesAdded: 0, errors: [], protectedTerms: [] }, row = { query: 'red lamp', matchTypes: [] }
    expect(refusedWhy({ ...none, negativeOutcomes: [{ ...row, outcome: 'acted', reason: 'Added' }, { ...row, outcome: 'failed', error: 'the shop said no', reason: 'Failed: the shop said no' }] })).toBe('the shop said no')
    expect(refusedWhy({ ...none, negativeOutcomes: [{ ...row, outcome: 'refused', refusal: { deniedAt: 'protect_converting', reason: 'it sold twice' }, reason: 'Refused' }] })).toBe('it sold twice')
    expect([refusedWhy({ ...none, protectedTerms: [{ term: 'red lamp', path: 'isolation', reason: 'it is protected' }] }), refusedWhy({ ...none, negativeOutcomes: [{ ...row, outcome: 'acted', reason: 'Added' }] })]).toEqual(['it is protected', null])
  })
})

describe('lists and steps', () => {
  it('the most money stands first, then money that bought nothing, then the oldest', () => {
    const q = (id: string, cents: number | null, pure: boolean, askedAt: string) => ({ id, askedAt, money: cents == null ? null : { cents, way: 'less' as const, ...(pure ? { pure: true as const } : {}) } })
    expect([q('a', null, false, '1'), q('b', 5, false, '1'), q('c', 5, true, '2'), q('d', 9, false, '3'), q('e', 5, false, '0')].sort(byMoney).map((x) => x.id)).toEqual(['d', 'c', 'e', 'b', 'a'])
  })
  it('the strongest step of a kind, and none is Off', () => {
    expect(stepsOf([{ step: 'ASK' }, { step: 'AUTO' }, { step: 'OFF' }])).toEqual({ step: 'AUTO', steps: { OFF: 1, WATCH: 0, ASK: 1, AUTO: 1 } })
    expect(stepsOf([]).step).toBe('OFF')
  })
  it('a rule belongs to the first of its actions that has a kind', () => { expect(kindOfActions(['notify', 'budget_apply'])).toBe('budget'); expect(kindOfActions(['notify'])).toBe('other'); expect(ebayKind({ type: 'adjust_ad_rate' })).toBe('bid') })
  it('a line about one eBay item names the product of that item, not the one most of its campaign is for', () => {
    const family = new Map([['main', 'vest'], ['alias', 'vest'], ['cap', 'cap']])
    expect([productOfItems(['cap'], family, 'vest'), productOfItems(['main', 'alias'], family, 'cap'), productOfItems([], family, 'vest'), productOfItems(['nobody-knows'], family, 'vest')]).toEqual(['cap', 'vest', 'vest', undefined])
    // Several products in one line: the campaign's own when it is one of them.
    expect([productOfItems(['cap', 'main'], family, 'vest'), productOfItems(['cap', 'main'], family, 'sock')]).toEqual(['vest', 'cap'])
  })
  it('the product of a campaign is the one most of its ads are for', () => expect(mostOf([{ campaignId: 'c', family: 'p2', n: 3 }, { campaignId: 'c', family: 'p1', n: 5 }, { campaignId: 'c', family: null, n: 9 }]).get('c')).toBe('p1'))
})

describe('how far back the lists of what is over go', () => {
  it('30 days, and with "Show older" no end; what waits or is on quiet never had one', () => {
    for (const view of ['you', 'no', 'old'] as const) expect([backDays(view), backDays(view, true)]).toEqual([30, null])
    for (const view of ['waiting', 'quiet'] as const) expect([backDays(view), backDays(view, true)]).toEqual([null, null])
  })
})
