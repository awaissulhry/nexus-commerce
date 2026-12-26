import { describe, expect, it, vi } from 'vitest'
vi.mock('../../../db.js', () => ({ default: {} }))
vi.mock('../../../lib/queue.js', () => ({ adsSyncQueue: { add: vi.fn() }, outboundSyncQueue: { add: vi.fn() }, addJobSafely: vi.fn(), redis: null }))
const { planLines, scheduleLines } = await import('./next.js')

const now = new Date('2026-05-13T12:20:00Z'), target = (key: string, o: object = {}) => [key, { key, name: `Level ${key}`, maxCpcCents: 90, ...o }] as const // a Wednesday; Rome is two hours ahead
const lib = new Map([target('top'), target('rest'), target('low', { pause: true }), target('all', { maxCpcCents: null })]), w = (startHour: number, endHour: number, targetKey: string, days = [0, 1, 2, 3, 4, 5, 6]) => ({ days, startHour, endHour, targetKey })
const plan = (o: object = {}) => ({ id: 'g', name: 'Evenings', timezone: 'Europe/Rome', members: [{ windows: [w(18, 22, 'top')], defaultTargetKey: 'rest' }, { windows: [w(18, 22, 'top')], defaultTargetKey: 'rest' }], events: [], ...o }) as never
const say = (l: ReturnType<typeof planLines>) => l.map((x) => [x.at.slice(11, 16), x.kind, x.to, x.n])
describe('the hourly plans', () => {
  it('a line when the level changes, with how many campaigns, in the time of the plan', () => expect(say(planLines(plan(), lib, now))).toEqual([['16:00', 'plan', 'Level top', 2], ['20:00', 'plan', 'Level rest', 2]]))
  it('low bids say until when, and that the old ones come back; a level without a highest price is named', () => {
    const l = planLines(plan({ members: [{ windows: [w(0, 6, 'low'), w(18, 22, 'all')], defaultTargetKey: 'rest' }] }), lib, now); expect(l.map((x) => [x.to, x.low, x.back, x.noCap])).toEqual([['Level all', false, false, true], ['Level rest', false, false, false], ['Level low', true, false, false], ['Level rest', false, true, false]]); expect(l[2]!.until).toBe(l[3]!.at)
  })
  it('a special date stands over the week: its hours, and the way back into the week', () => {
    const l = planLines(plan({ members: [{ windows: [w(18, 22, 'top')], defaultTargetKey: 'rest' }], events: [{ name: 'Sale day', startsAt: new Date('2026-05-13T14:00:00Z'), endsAt: new Date('2026-05-13T18:00:00Z'), windows: [], defaultTargetKey: 'all' }] }), lib, now)
    expect(say(l)).toEqual([['14:00', 'special', 'Level all', 1], ['18:00', 'special', 'Level top', 1], ['20:00', 'plan', 'Level rest', 1]]); expect(l[0]!.name).toBe('Evenings, Sale day')
  })
  it('a plan that holds the same all day is no event', () => expect(planLines(plan({ members: [{ windows: [], defaultTargetKey: 'rest' }] }), lib, now)).toEqual([]))
})
describe('the budget schedules', () => {
  const s = (o: object = {}) => ({ id: 's', name: 'Evening money', type: 'campaign-budget', windows: [{ day: 3, start: '18:00', end: '22:30', adj: 'incPct', value: 50 }], timezone: 'Europe/Rome', campaigns: [{ id: 'a' }, { id: 'b' }], startDate: null, endDate: null, neverExpire: true, excludeDates: [], ...o })
  it('opens with its change, and gives the old budget back to the minute', () => expect(scheduleLines(s(), now).map((l) => [l.at.slice(11, 16), l.change, l.back, l.n])).toEqual([['16:00', { how: 'incPct', value: 50 }, false, 2], ['20:30', null, true, 2]]))
  it('a plan that multiplies the budget says how many times', () => expect(scheduleLines(s({ type: 'budget-multiplier', windows: [{ day: 4, start: '', end: '', adj: 'mult', value: '1,5' }] }), now).map((l) => [l.change, l.back])).toEqual([[{ how: 'times', value: 1.5 }, false]]))
  it('a day it is kept out of, or one after its end, has none', () => { expect(scheduleLines(s({ excludeDates: [{ start: '2026-05-13', end: '2026-05-13' }] }), now)).toEqual([]); expect(scheduleLines(s({ neverExpire: false, endDate: new Date('2026-05-01') }), now)).toEqual([]) })
})
