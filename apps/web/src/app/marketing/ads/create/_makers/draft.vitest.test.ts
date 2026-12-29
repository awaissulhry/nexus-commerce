/** An old draft opens in the form of today, and never opens it broken. */
import { describe, expect, it } from 'vitest'
import { agoWords, fromDraft } from './draft'

describe('fromDraft', () => {
  const start = { name: '', plans: [] as unknown[], day: null as string | null, on: true }
  it('takes what fits, keeps the start for the rest, adds nothing', () => {
    expect(fromDraft(start, { name: 'Alfa', plans: 'broken', day: '2030-01-01', on: false, strange: 1 })).toEqual({ name: 'Alfa', plans: [], day: '2030-01-01', on: false })
    expect(fromDraft({ ...start, day: '2030-01-01' }, { day: null }).day).toBeNull()
  })
  it('no form at all is a new form', () => { for (const b of [null, undefined, [], 'x', 3]) expect(fromDraft(start, b)).toBe(start) })
})
it('how long ago', () => {
  const now = new Date(2026, 11, 25, 12, 0)
  expect([[2026, 11, 25, 11, 59, 40], [2026, 11, 25, 11, 20], [2026, 11, 25, 9, 0], [2026, 11, 24, 23, 0], [2026, 11, 19, 9, 0], [2025, 11, 19, 9, 0]].map((d) => agoWords(new Date(...(d as [number, number, number])).toISOString(), now))).toEqual(['just now', '40 min ago', '3 h ago', 'Yesterday', '19 Dec', '19 Dec 2025'])
})
