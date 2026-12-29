import { expect, it } from 'vitest'
import { classicDraft } from './classic'
import { newDraft } from './planDraft'

it('an old schedule opens as a new plan that is off: its pause hours are Min bid, the later row counts', () => {
  const d = classicDraft({ name: 'Quiet night', actions: [{ type: 'dayparting-schedule', timezone: 'Europe/London', campaigns: [{ id: 'c1' }, { id: 'gone' }], windows: [
    { day: 1, start: '22:00', end: '00:00', adj: 'pause' }, { day: 1, start: '23:00', end: '00:00', adj: 'enable' }, { day: 0, start: '01:00', end: '05:00', adj: 'pause' }, { day: 2, start: '', end: '', adj: '' },
  ] }] }, newDraft('rest'), new Set(['c1']))
  expect(d).toMatchObject({ name: 'Quiet night', timezone: 'Europe/London', campaignIds: ['c1'], rest: 'rest', auto: false })
  expect([d.week[0]![21], d.week[0]![22], d.week[0]![23], d.week[6]![1], d.week[6]![5]]).toEqual(['', 'pause', '', 'pause', ''])
  expect(classicDraft({}, newDraft(''), new Set()).campaignIds).toEqual([])
})
