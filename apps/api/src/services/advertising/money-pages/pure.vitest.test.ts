import { describe, expect, it } from 'vitest'
import type { BSApplied } from '../../../jobs/ad-budget-schedule.job.js'
import { beforeAfter, emptyGrid, keepBest, levelPlaces, lowerBid, moverOf, ownBudgetCents, planRange, scheduleState, scheduleStates, usualEmptyAt, type PlanLevel } from './pure.js'

const rec = (r: Partial<BSApplied>): BSApplied => ({ budget: 13, at: '2026-12-24T12:00:00.000Z', state: 'applied', windowKey: '2026-12-24#4|12:00|15:00|incPct|30', baseCents: 1000, ownCents: 1300, outboundQueueId: 'q1', ...r })
const q = (syncStatus: string, errorMessage: string | null = null) => ({ syncStatus, errorMessage })

describe('what stands on one campaign of a budget schedule', () => {
  it('says what became of its write, a miss before all else', () => {
    expect(scheduleState('c', rec({}), q('SUCCESS')).word).toBe('at')
    expect(scheduleState('c', rec({}), q('PENDING')).word).toBe('way')
    expect(scheduleState('c', rec({}), undefined).word).toBe('way')
    const miss = scheduleState('c', rec({ state: 'yielded' }), q('SKIPPED', 'budget_day_move: too much for one day'))
    expect(miss).toMatchObject({ word: 'missed', why: 'budget_day_move: too much for one day', setCents: 1300, beforeCents: 1000 })
    expect(scheduleState('c', rec({ state: 'refused', error: 'not taken', outboundQueueId: null }), undefined)).toMatchObject({ word: 'refused', why: 'not taken' })
  })
  it('names who took the budget; a person is told apart, and a later change that stays too', () => {
    const by = (kind: string) => ({ kind, label: 'x', actor: 'a', at: '2026-12-24T13:00:00.000Z' }) as BSApplied['overriddenBy']
    expect(scheduleState('c', rec({ state: 'yielded', overriddenBy: by('pacer') }), q('SUCCESS')).word).toBe('back')
    expect(scheduleState('c', rec({ state: 'yielded', overriddenBy: by('operator') }), q('SUCCESS'))).toMatchObject({ word: 'you', by: { kind: 'operator' } })
    expect(scheduleState('c', rec({ state: 'yielded', windowKey: 'x#restore' }), q('SUCCESS')).word).toBe('kept')
    expect(scheduleState('c', rec({ state: 'held', outboundQueueId: null }), undefined).word).toBe('same')
  })
  it('leaves out campaigns the schedule does not have any more', () => {
    expect(scheduleStates([{ id: 'a' }, { id: 'b' }], { a: rec({}), gone: rec({}) }, new Map([['q1', q('SUCCESS')]])).map((s) => s.campaignId)).toEqual(['a'])
    expect(scheduleStates(null, null, new Map())).toEqual([])
  })
  it('knows the own budget while the schedule holds the campaign, and only then', () => {
    expect(ownBudgetCents(1300, [rec({})])).toBe(1000)
    expect(ownBudgetCents(900, [rec({})])).toBe(900)
    expect(ownBudgetCents(1300, [rec({ windowKey: 'x#restore' })])).toBe(1300)
  })
})

describe('who moved it', () => {
  it.each([
    ['user:abc', 'you', null], ['automation:budget-manager-cron', 'manager', null], ['automation:budget-schedule-s1', 'schedule', 's1'], ['automation:rank-defend-p1', 'plan', 'p1'],
    ['automation:cmabcdefghij0123456789xyz', 'rule', 'cmabcdefghij0123456789xyz'], ['automation:automation:cmabcdefghij0123456789xyz', 'rule', 'cmabcdefghij0123456789xyz'],
    ['user:cron-budget-pool', 'pool', null], ['automation:budget-pool-rebalance', 'pool', null], [null, 'other', null],
  ])('%s', (actor, kind, id) => expect(moverOf(actor)).toEqual({ kind, id }))
})

describe('the hours without money', () => {
  // Thursday 24 December 2026, winter: Rome is one hour before UTC.
  const now = new Date('2026-12-25T12:00:00Z')
  it('counts from the first full reading to the end of the budget day, on the clock of the page', () => {
    const g = emptyGrid([{ campaignId: 'a', day: '2026-12-24', from: new Date('2026-12-24T20:10:00Z'), to: null }], ['2026-12-24'], 'Europe/Rome', now)
    expect(g.days).toBe(1)
    expect(g.share[3]!.slice(20)).toEqual([0, 100, 100, 100])
    expect(g.share[4]![0]).toBe(100)
    expect(g.campaigns[21]).toBe(1)
  })
  it('stops when a higher budget brought money back, and an hour with some money left does not count', () => {
    const g = emptyGrid([{ campaignId: 'a', day: '2026-12-24', from: new Date('2026-12-24T17:40:00Z'), to: new Date('2026-12-24T19:00:00Z') }], ['2026-12-24', '2026-12-23'], 'Europe/Rome', now)
    expect(g.share[3]!.map((v, h) => (v ? h : -1)).filter((h) => h >= 0)).toEqual([19])
    expect(g.campaigns[19]).toBe(0.5)
  })
  it('says the middle moment', () => {
    const d = (day: string, t: string) => ({ campaignId: 'a', day, from: new Date(`${day}T${t}Z`), to: null })
    expect(usualEmptyAt([d('2026-12-21', '12:42:00'), d('2026-12-22', '10:00:00'), d('2026-12-23', '18:00:00')], 'Europe/Rome')).toBe(13 * 60 + 42)
    expect(usualEmptyAt([], 'Europe/Rome')).toBeNull()
  })
})

describe('before and after the first change', () => {
  it('takes as many days before as there are after, 14 at most, and says nothing under 3', () => {
    const w = beforeAfter(new Date('2026-12-10T09:00:00Z'), new Date('2026-12-17T00:00:00Z'))!
    expect([w.days, w.before[0].toISOString().slice(0, 10), w.before[1].toISOString().slice(0, 10), w.after[0].toISOString().slice(0, 10)]).toEqual([7, '2026-12-03', '2026-12-09', '2026-12-11'])
    expect(beforeAfter(new Date('2026-12-16T00:00:00Z'), new Date('2026-12-17T00:00:00Z'))).toBeNull()
  })
})

describe('what an hourly plan does at the three places', () => {
  const level = (l: Partial<PlanLevel>): PlanLevel => ({ key: 'k', placement: 'PLACEMENT_TOP', biasPct: 100, pause: false, lanes: null, ...l })
  it('one place: the other of top and rest goes to 0, product pages stay', () => {
    expect(levelPlaces(level({}))).toEqual({ top: 100, rest: 0, page: null })
    expect(levelPlaces(level({ placement: 'PLACEMENT_PRODUCT_PAGE', biasPct: 30 }))).toEqual({ top: 0, rest: 0, page: 30 })
  })
  it('a level with several places sets all three; a campaign can have its own value; a low level without a % changes nothing', () => {
    const blend = level({ lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 80 }, { placement: 'PLACEMENT_PRODUCT_PAGE', biasPct: 20 }] })
    expect(levelPlaces(blend)).toEqual({ top: 80, rest: 0, page: 20 })
    expect(levelPlaces(blend, { lanes: [] })).toEqual({ top: 100, rest: 0, page: null })
    expect(levelPlaces(level({}), { biasPct: 150 })).toEqual({ top: 150, rest: 0, page: null })
    expect(levelPlaces(level({ pause: true, biasPct: null }))).toEqual({ top: null, rest: null, page: null })
  })
  it('says the lowest and highest of the week, and leaves out a place it never sets', () => {
    const levels = new Map([['a', level({ key: 'a' })], ['b', level({ key: 'b', placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 40 })]])
    expect(planRange({ windows: [{ targetKey: 'a' }], defaultTargetKey: 'b', targetOverrides: null }, levels)).toEqual({ top: { from: 0, to: 100 }, rest: { from: 0, to: 40 } })
    expect(planRange({ windows: [{ targetKey: 'gone' }], defaultTargetKey: null, targetOverrides: null }, levels)).toEqual({})
  })
})

describe('pay less in the weak places', () => {
  it('a click at the best place costs the same', () => {
    expect(keepBest(50, 20)).toBe(88)
    for (const [now, less] of [[0, 10], [50, 20], [120, 30]] as const) expect(Math.abs(0.45 * (1 - less / 100) * (1 + keepBest(now, less)! / 100) - 0.45 * (1 + now / 100))).toBeLessThan(0.005)
    expect(keepBest(800, 20)).toBeNull()
    expect([lowerBid(45, 20), lowerBid(2, 30)]).toEqual([36, 2])
  })
})
