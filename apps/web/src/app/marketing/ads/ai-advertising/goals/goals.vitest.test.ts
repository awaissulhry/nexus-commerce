/** AI Advertising › Goals: old links, what works alone, why Auto is closed, what a button sends. Made-up names. */
import { describe, expect, it } from 'vitest'
import type { AdsGoalLine, AdsGoalPlan } from '@nexus/shared/ads-goals'
import { fromOld } from './address'
import { modeColumn } from '@/design-system/grid'
import { noStepFor } from './noStep'
import { autoWhy, chosen, daysOf, doingOf, FOUR, fourKept, heldStep, inPlaces, modeRequest, modesWords, NO_RANGE, sumOf, twoOf, waitsTile, workingOf, worksAt } from './goalWords'

const goal = (over: Partial<AdsGoalLine> = {}): AdsGoalLine => ({
  id: 'g1', planId: 'p1', name: 'Lamp Italy', aim: 'SALES', market: 'IT', currency: 'EUR', state: 'runs', product: { name: 'Lamp', imageUrl: null }, products: 1, mode: 'ASK', campaigns: [], planned: 0,
  rules: [{ id: 'r1', does: 'harvest', name: 'Find', on: true, alone: false }, { id: 'r2', does: 'negate', name: 'Block', on: true, alone: false }], budget: { nowCents: 1000, goalCents: 1000, shared: false, usedPct: 80 }, targetPct: 30, factor: 1, stepPct: 25, numbers: { spendCents: 500, salesCents: 1000, acosPct: 50, orders: 2, clicks: 20, views: 900 },
  startedAt: null, createdAt: '2026-06-01T00:00:00Z', lastLookAt: null, changes7d: 0, test: { days: 5, ofDays: 14, looks: 12, ofLooks: 10, done: 0, ofDone: 1 }, ...over,
})
const plan: AdsGoalPlan = { planId: 'p9', name: 'Cup set', market: 'DE', currency: 'EUR', mode: 'AUTO', campaigns: 3, lastLookAt: null, changes7d: 4 }

describe('old links', () => {
  const now = (s: string) => fromOld(new URLSearchParams(s)).toString()
  it('🔴 the link of a goal opens its window', () => expect(now('goal=g1')).toBe('open=g1'))
  it('the filters of before, in the words of today', () => expect(now('status=Not+launched&target=ROAS&mode=SHARED&sort=spend&dir=asc&p=2&q=lamp')).toBe('q=lamp&state=draft&want=ROAS&kind=shared'))
  it('the mode of today stays', () => expect(now('mode=ASK&open=g2')).toBe('mode=ASK&open=g2'))
})
describe('what works alone', () => {
  it('🔴 a goal on Auto, and a plan without a goal: both stand there', () => expect(workingOf({ goals: [goal({ mode: 'AUTO' }), goal({ id: 'g2' })], plans: [plan, { ...plan, planId: 'p8', mode: 'ASK' }] }).map((w) => [w.id, w.by])).toEqual([['goal:g1', ['p1', 'r1', 'r2']], ['plan:p9', ['p9']]]))
  it('🔴 a rule of a goal that asks, set on Auto by a person', () => expect(workingOf({ goals: [goal({ rules: [{ id: 'r2', does: 'negate', name: 'Block', on: true, alone: true }] })], plans: [] })).toMatchObject([{ id: 'rule:r2', state: 'alone' }]))
  it('🔴 a goal that is off, and its rules go on: it says so, and they can be stopped', () => expect(workingOf({ goals: [goal({ mode: 'OFF' })], plans: [] }).map((w) => [w.id, w.state])).toEqual([['rule:r1', 'still_on'], ['rule:r2', 'still_on']]))
  it('🔴 a rule that no goal and no plan names any more: nobody could end it here', () => { const w = workingOf({ goals: [goal()], plans: [], lost: [{ id: 'r9', does: 'negate', name: 'Block', on: true, alone: false }] }); expect([w.map((x) => [x.id, x.state, x.does]), modeRequest(doingOf(w[0]!), 'OFF')]).toEqual([[['rule:r9', 'still_on', 'blocks searches that cost money and sell nothing. It belongs to a goal that is gone']], { path: '/api/advertising/autonomy/rules/r9', body: { level: 'OFF' } }]) })
  it('nothing alone: nothing there', () => expect(workingOf({ goals: [goal()], plans: [] })).toEqual([]))
  it('each is stopped where it lives, and nothing is ever set on Auto', () => {
    const [a, p] = workingOf({ goals: [goal({ mode: 'AUTO' })], plans: [plan] }).map(doingOf)
    expect([modeRequest(a!, 'OFF'), modeRequest(a!, 'ASK'), modeRequest(p!, 'OFF'), modeRequest(p!, 'ASK'), modeRequest({ kind: 'rule', ref: 'r2' }, 'ASK')]).toEqual([
      { path: '/api/advertising/ai-goals/g1', body: { mode: 'OFF' } }, { path: '/api/advertising/ai-goals/g1', body: { mode: 'SUGGEST' } }, { path: '/api/advertising/autopilot-plans/p9', body: { enabled: false } },
      { path: '/api/advertising/autopilot-plans/p9', body: { enabled: true, autonomy: 'SUGGEST' } }, { path: '/api/advertising/autonomy/rules/r2', body: { level: 'PROPOSE' } },
    ])
  })
})
describe('Auto is closed, and says why', () => {
  it('names what its test still needs', () => expect(autoWhy(goal())).toBe('Not open yet. Its test still needs: asked for 14 days (now 5) and 1 change done with your yes (now 0)'))
  it('a passed test does not open it', () => expect(heldStep(goal({ test: { days: 20, ofDays: 14, looks: 12, ofLooks: 10, done: 3, ofDone: 1 } }), 'AUTO')).toMatch(/^Planned/))
  it('Off and Ask me are always free', () => expect([heldStep(goal(), 'OFF'), heldStep(goal({ mode: 'AUTO' }), 'ASK')]).toEqual([null, null]))
})
it('says what an aim really works at', () => expect([worksAt(goal()), worksAt(goal({ factor: 1.6 })), worksAt(goal({ factor: 2.5, targetPct: null }))]).toEqual([null, 48, 75]))
it('the choice of the list', () => {
  const none = { state: [], mode: [], want: [], kind: [], spend: NO_RANGE, acos: NO_RANGE }
  expect([chosen(goal(), none), chosen(goal(), { ...none, kind: ['shared'] }), chosen(goal(), { ...none, acos: { min: '40', max: '' } }), chosen(goal(), { ...none, spend: { min: '', max: '4,5' } })]).toEqual([true, false, true, false])
  expect(modesWords([goal(), goal({ mode: 'AUTO' }), goal({ mode: 'OFF' }), goal({ state: 'draft', mode: 'OFF' })])).toBe('1 on Auto, 1 on Ask me, 1 off')
})
it('🔴 the picture of the days never adds two currencies, and ends with the newest day', () => {
  const a = { window: { from: '2026-06-01', to: '2026-06-04', days: 4 }, through: '2026-06-03', days: [{ day: '2026-06-01', currency: 'EUR', goalId: 'g1', spendCents: 200, salesCents: 400, orders: 1, clicks: 1 }, { day: '2026-06-01', currency: 'GBP', goalId: 'g2', spendCents: 900, salesCents: 0, orders: 0, clicks: 1 }, { day: '2026-06-03', currency: 'EUR', goalId: 'g3', spendCents: 100, salesCents: 0, orders: 0, clicks: 1 }] }
  expect(daysOf(a, 'EUR', null, 100)).toEqual([{ day: '2026-06-01', spend: 2, sales: 4, orders: 1, clicks: 1, acos: 50 }, { day: '2026-06-02', spend: 0, sales: 0, orders: 0, clicks: 0, acos: null }, { day: '2026-06-03', spend: 1, sales: 0, orders: 0, clicks: 1, acos: null }])
  expect(daysOf(a, 'EUR', new Set(['g3']), 100).at(0)!.spend).toBe(0)
  expect([twoOf('spend', 'acos', ['acos', 'spend']), twoOf('acos', 'acos', ['acos', 'spend']), twoOf('spend', 'spend', ['acos', 'spend'])]).toEqual([['spend', 'acos'], ['acos', 'spend'], ['spend', 'acos']])
})
describe('the line of all goals together', () => {
  const line = (id: string, over: Partial<AdsGoalLine> = {}) => ({ ...goal({ id, numbers: { spendCents: 500, salesCents: 2000, acosPct: 25, orders: 2, clicks: 9, views: 90 }, earnedCents: 300, ...over }), picked: null, waits: 1 as number | null })
  it('names a place inside of a sentence', () => { expect(inPlaces('All channels, all markets')).toBe('in all channels, all markets'); expect(inPlaces('Amazon Italy')).toBe('in Amazon Italy') })
  it('questions that could not be read are never "nothing waits"', () => {
    expect(waitsTile(0, true, false)).toEqual({ value: '…', hint: 'looking for questions', tone: 'neutral' }); expect(waitsTile(0, false, true)).toEqual({ value: 'Not read', hint: 'something may wait here', tone: 'neutral' })
    expect(waitsTile(3, false, true)).toEqual({ value: 'Over 3', hint: 'some could not be read', tone: 'warning' }); expect(waitsTile(0, false, false).hint).toBe('nothing waits here'); expect(waitsTile(4, false, false)).toEqual({ value: '4', hint: 'look, and say yes or no', tone: 'warning' })
  })
  it('adds what it may see', () => expect(sumOf([line('g1'), line('g2')], 'all', 'All 2 goals')).toMatchObject({ id: 'all', budget: { nowCents: 2000 }, numbers: { spendCents: 1000, salesCents: 4000, acosPct: 25, orders: 4 }, earnedCents: 600, waits: 2 }))
  it('🔴 money that is hidden in the lines is hidden in the sum, and is not €0', () => {
    const hidden = { numbers: { orders: 2, clicks: 9, views: 90 }, budget: { shared: false, usedPct: null }, earnedCents: undefined }, all = sumOf([line('g1', hidden), line('g2', hidden)], 'all', 'All 2 goals')
    expect([all.budget.nowCents, all.numbers.spendCents, all.numbers.salesCents, all.numbers.acosPct, all.earnedCents, all.numbers.orders]).toEqual([undefined, undefined, undefined, undefined, undefined, 4])
  })
  it('a cost that nobody knows stays "not known"', () => expect(sumOf([line('g1'), line('g2', { earnedCents: null })], 'all', 'x').earnedCents).toBeNull())
})

it('the picture opens with all four numbers, and with two when this browser kept one or two', () => {
  expect([JSON.stringify(FOUR), '["spend","sales","acos"]', '["spend","acos"]', '["orders"]', '["a","b","c"]', '{', null].map(fourKept)).toEqual([true, true, false, false, true, true, true])
})

describe('the step of the line of all goals', () => {
  it('is empty there, and is the shared cell for a goal: never a renderer of our own, the cards of a phone cannot draw it', () => {
    const col = { ...modeColumn<{ id: string }>('mode', { header: 'Step', steps: [], value: () => 'ASK' }), cellRendererSelector: noStepFor<{ id: string }>((r) => r.id !== 'all') }
    expect(typeof col.cellRenderer).not.toBe('function')
    const pick = (id: string) => col.cellRendererSelector({ data: { id } } as Parameters<typeof col.cellRendererSelector>[0]); expect(pick('g1')).toBeUndefined(); expect((pick('all')!.component as () => null)()).toBeNull()
  })
})
