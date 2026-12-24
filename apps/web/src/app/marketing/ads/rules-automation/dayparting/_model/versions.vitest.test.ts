import { expect, it } from 'vitest'
import { whatChanged, type Version } from './versions'

const v: Version = { id: '1', name: 'A', windows: [{ days: [1], startHour: 8, endHour: 10, targetKey: 'own' }], defaultTargetKey: 'rest', campaignCount: 4, enabled: true, createdAt: '' }
const name = (k: string) => ({ own: 'Own top', min: 'Min bid', rest: 'Rest' })[k] ?? k
it('what changed between two versions of a plan', () => {
  expect(whatChanged(v, undefined, name)).toBe('The first version kept, 4 campaigns')
  expect(whatChanged(v, v, name)).toBe('Saved again')
  const next = { ...v, windows: [...(v.windows as object[]), { days: [0, 1, 2], startHour: 0, endHour: 5, targetKey: 'min' }], campaignCount: 6 }
  expect(whatChanged(next, v, name)).toBe('15 hours to “Min bid” · 2 campaigns added')
  expect(whatChanged({ ...v, windows: [], defaultTargetKey: null, enabled: false, name: 'B', campaignCount: 3 }, v, name)).toBe('2 hours to all other hours · all other hours: nothing · 1 campaign taken out · turned off · new name, before “A”')
})
