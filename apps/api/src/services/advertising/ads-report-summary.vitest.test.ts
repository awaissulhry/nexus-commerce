/**
 * AM-16 — Reporting's "vs previous period" compares COMPLETE days on both sides. A window that runs into today is
 * compared on its days through yesterday, against the same number of days just before them.
 */
import { describe, expect, it } from 'vitest'
import { comparedWindow, comparisonWindow, onBothSides, sameWeeks } from './ads-report-summary.service.js'

const LAST = '2026-10-04' // yesterday

describe('comparedWindow + comparisonWindow (complete days only)', () => {
  it('a window of complete days is compared whole, with the equal block before it', () => {
    const c = comparedWindow('previous', '2026-09-05', '2026-10-04', LAST)
    expect(c).toEqual({ from: '2026-09-05', to: '2026-10-04', todayLeftOut: false })
    expect(comparisonWindow('previous', c!.from, c!.to)).toEqual({ from: '2026-08-06', to: '2026-09-04' })
  })

  it('a window ending today leaves today out of BOTH sides — 30 days set against 30, not 31', () => {
    const c = comparedWindow('previous', '2026-09-05', '2026-10-05', LAST)
    expect(c).toEqual({ from: '2026-09-05', to: '2026-10-04', todayLeftOut: true })
    expect(comparisonWindow('previous', c!.from, c!.to)).toEqual({ from: '2026-08-06', to: '2026-09-04' })
  })

  it('year over year shifts the same complete days', () => {
    const c = comparedWindow('yoy', '2026-10-01', '2026-10-05', LAST)
    expect(comparisonWindow('yoy', c!.from, c!.to)).toEqual({ from: '2025-10-01', to: '2025-10-04' })
  })

  it('today alone, or no comparison asked: nothing to compare', () => {
    expect(comparedWindow('previous', '2026-10-05', '2026-10-05', LAST)).toBeNull()
    expect(comparedWindow('none', '2026-09-05', '2026-10-04', LAST)).toBeNull()
  })

  const C = comparedWindow('previous', '2026-09-05', '2026-10-04', LAST)!, B = comparisonWindow('previous', C.from, C.to)!
  it('🔴 days at the end that have no number yet stay out of both sides: late numbers are no drop', () => {
    expect(onBothSides(C, B, B.from, '2026-09-30')).toEqual({ compared: { ...C, to: '2026-09-30', lateDays: 4 }, before: { from: '2026-08-06', to: '2026-08-31' } })
  })
  it('🔴 numbers that begin inside the days before are no rise: only the days with both sides count', () => {
    expect(onBothSides(C, B, '2026-08-20', '2026-10-04')).toEqual({ compared: { ...C, from: '2026-09-19', days: 16 }, before: { from: '2026-08-20', to: '2026-09-04' } })
    expect(onBothSides(C, B, '2026-08-20', '2026-09-30')).toEqual({ compared: { ...C, from: '2026-09-19', to: '2026-09-30', lateDays: 4, days: 12 }, before: { from: '2026-08-20', to: '2026-08-31' } })
    expect(onBothSides(C, B, '2026-09-01', '2026-09-30')).toBeNull() // four days before, and the four that belong to them have not come
  })
  it('all of it is there, or one side has nothing: as it was', () => {
    for (const [first, last] of [[B.from, C.to], [null, C.to], [B.from, null]] as const) expect(onBothSides(C, B, first, last)).toEqual({ compared: C, before: B })
  })
  it('🔴 a report with one line a week sets as many weeks beside as many weeks', () => {
    const before = ['2026-08-09', '2026-08-16', '2026-08-23', '2026-08-30'], now = ['2026-09-06', '2026-09-13', '2026-09-20', '2026-09-27']
    expect(sameWeeks(C, B, [...before, ...now])).toEqual({ compared: C, before: B })
    expect(sameWeeks(C, B, [...before, ...now, '2026-10-04'])).toEqual({ compared: { ...C, from: '2026-09-13', weeks: 4 }, before: { from: '2026-08-09', to: B.to } })
    expect(sameWeeks(C, B, [...before, ...now.slice(1)])).toEqual({ compared: { ...C, from: '2026-09-13', weeks: 3 }, before: { from: '2026-08-16', to: B.to } })
    expect(sameWeeks(C, B, now)).toEqual({ compared: C, before: B })
  })
})
