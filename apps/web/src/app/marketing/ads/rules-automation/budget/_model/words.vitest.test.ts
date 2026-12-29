/** What the page Budgets says about a schedule: now, next, what stands at Amazon, what a new mode does, and what goes back. */
import { describe, expect, it } from 'vitest'
import { paint, emptyWeek } from '../../dayparting/_model/week'
import { inMarkets, phaseOf, plansOf, weekMore, type Board, type BoardSchedule, type Camp, type CampState } from '../_data/board'
import { modernQuery, scheduleAddress } from './address'
import { READY } from './levels'
import { windowsFrom } from './schedule'
import { backWords, heldBy, moneyWords, nowWords, saysOf, stateOf, switchSay, whyWords } from './words'

const camp = (id: string, own: number, o: Partial<Camp> = {}): Camp => ({ id, name: `Camp ${id}`, program: 'sp', marketplace: 'IT', currency: 'EUR', portfolioId: null, status: 'ENABLED', targeting: 'MANUAL', budgetCents: own, ownBudgetCents: own, startCents: own, orders: 1, clicks: 10, spent7d: true, noWrite: null, locked: false, lowSince: null, outNow: false, outWhy: null, ...o })
// Thursday, 14:30 in Rome.
const NOW = '2026-12-24T13:30:00Z', lunch = paint(emptyWeek(), READY[1]!.key, (_d, h) => h >= 12 && h < 15)
const schedule = (o: Partial<BoardSchedule> = {}): BoardSchedule => ({ id: 's1', name: 'Lunch', enabled: true, timezone: 'Europe/Rome', ...windowsFrom({ week: lunch, levels: [...READY] }), campaigns: [{ id: 'c1', name: 'Camp c1' }, { id: 'c2', name: 'Camp c2' }], chartPrefs: {}, excludeDates: [], startDate: '2026-12-01T00:00:00.000Z', endDate: null, neverExpire: true, changedAt: NOW, madeAt: NOW, lastLook: NOW, states: [], ...o })
const state = (campaignId: string, word: CampState['word'], o: Partial<CampState> = {}): CampState => ({ campaignId, word, why: null, by: null, setCents: 1040, beforeCents: 800, at: NOW, ...o })
const plan = (s: Partial<BoardSchedule> = {}, camps: Camp[] = [camp('c1', 800, { budgetCents: 1040 }), camp('c2', 1000, { budgetCents: 1300 })]) => plansOf({ now: NOW, test: false, engine: { sets: true, state: 'on' }, dayLimit: { dropPct: 30, risePct: 50, riseAbsCents: 1000 }, campaigns: camps, schedules: [schedule(s)], moves: [] } as Board)[0]!

describe('a schedule in words', () => {
  it('says its hours, and its money for all its campaigns', () => {
    const p = plan()
    expect(saysOf(p)).toBe('+30% 12:00–15:00')
    expect(moneyWords(p.week, p.levels, p.owns, 'EUR')).toEqual([{ days: 'Every day', text: '€18 → €23.40 from 12:00 to 15:00' }])
    expect(nowWords(p)).toEqual({ v: '€18 → €23.40', s: 'until 15:00' })
    expect(weekMore(p.week, p.levels, p.owns)).toBe(540 * 7)
  })
  it('says the real sum when a campaign does not have the budget of the schedule', () => {
    const p = plan({ states: [state('c1', 'at'), state('c2', 'you', { setCents: 1300 })] }, [camp('c1', 800, { budgetCents: 1040 }), camp('c2', 1000, { budgetCents: 900 })])
    expect(nowWords(p)).toEqual({ v: '€18 → €19.40', s: 'not €23.40, until 15:00' })
    expect(stateOf(p)).toEqual({ word: '1 held by you', tone: 'warning', more: '1 at Amazon' })
  })
  it('off, waiting, over and a date left out', () => {
    expect(nowWords(plan({ enabled: false }))).toEqual({ v: 'Sets nothing', s: 'Own budgets' })
    expect(nowWords(plan({ startDate: '2026-12-30T00:00:00.000Z' })).s).toBe('from 30 Dec')
    expect(stateOf(plan({ endDate: '2026-12-20T00:00:00.000Z', neverExpire: false })).word).toBe('Ended 20 Dec')
    expect(nowWords(plan({ excludeDates: [{ start: '2026-12-24', end: '2026-12-26' }] })).s).toBe('Today is left out')
    expect(phaseOf({ enabled: true, startDate: null, endDate: '2026-12-24', neverExpire: false }, [], new Date(NOW))).toBe('on')
  })
  it('without the right to see money it still says the level', () => {
    const p = plan({}, [camp('c1', 0, { budgetCents: undefined, ownBudgetCents: undefined }), camp('c2', 0, { budgetCents: undefined, ownBudgetCents: undefined })])
    expect([nowWords(p), moneyWords(p.week, p.levels, p.owns, p.currency)[0]!.text]).toEqual([{ v: '+30%', s: 'until 15:00' }, '+30% from 12:00 to 15:00'])
  })
})

describe('a new mode, before the click', () => {
  const now = new Date(NOW)
  it('off gives back what it holds, and says what stays', () => {
    const p = plan({ states: [state('c1', 'at'), state('c2', 'back')] })
    expect(heldBy(p).map((c) => c.id)).toEqual(['c1'])
    expect(switchSay(p, false, now)).toBe('1 budget goes back now. 1 stepped back: that stays')
    expect(switchSay(plan({ states: [state('c1', 'at'), state('c2', 'at')] }), false, now)).toBe('2 budgets go back to €18 a day now')
  })
  it('on starts now, later, or never', () => {
    expect(switchSay(plan({ enabled: false }), true, now)).toBe('Starts within 15 minutes: €18 → €23.40 a day')
    const evening = windowsFrom({ week: paint(emptyWeek(), READY[0]!.key, (_d, h) => h >= 18), levels: [...READY] })
    expect(switchSay(plan({ enabled: false, ...evening }), true, now)).toBe('Nothing moves now. First change 18:00: €18 → €27 a day')
    expect(switchSay(plan({ enabled: false, endDate: '2026-12-20', neverExpire: false }), true, now)).toMatch(/^It ended on 20 Dec/)
  })
  it('says what became of the budgets', () => {
    expect(backWords({ restored: 2, kept: 1, refused: 0 })).toEqual({ tone: 'success', words: '2 budgets go back to their own value now. 1 budget stays as it is: it was changed later.' })
    expect(backWords({ restored: 0, kept: 0, refused: 1 }).tone).toBe('warning')
    expect(backWords(null).words).toBe('It held no budget, so nothing had to go back.')
  })
})

describe('small things', () => {
  it('a code of the server becomes words', () => expect([whyWords('budget_day_move: too much'), whyWords(null), whyWords('refused: Amazon did not answer.')]).toEqual(['more than a budget may move in one day', 'the server gave no reason', 'Amazon did not answer']))
  it('the chosen markets', () => { const m = inMarkets(['DE']); expect([m.camp({ marketplace: 'DE' }), m.camp({ marketplace: 'IT' }), m.plan({ markets: [] }), m.plan({ markets: ['IT'] })]).toEqual([true, false, true, false]) })
  it('an old address opens the same thing', () => expect([modernQuery('view=schedules', 'budget'), modernQuery('market=IT&view=rules', 'budget'), modernQuery('market=all', 'budget-schedules'), modernQuery('schedule=s1&market=DE', 'budget-schedules')]).toEqual([null, 'view=rules&mks=IT', 'view=schedules', 'schedule=s1&mks=DE&view=schedules']))
  it('the address of the old builder opens the same schedule', () => expect([scheduleAddress({ scheduleId: 'a b' }), scheduleAddress({})]).toEqual(['/marketing/ads/rules-automation/budget/new-schedule?schedule=a%20b', '/marketing/ads/rules-automation/budget/new-schedule']))
})
