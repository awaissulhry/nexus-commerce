/**
 * AM-16 — Reporting's "vs previous period" compares COMPLETE days on both sides. A window that runs into today is
 * compared on its days through yesterday, against the same number of days just before them.
 */
import { describe, expect, it } from 'vitest'
import { comparedWindow, comparisonWindow, pairDays } from './ads-report-summary.service.js'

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

  it('last year is 52 weeks before, the same weekdays, as on the page Business', () => {
    const c = comparedWindow('yoy', '2026-10-01', '2026-10-05', LAST)
    expect(comparisonWindow('yoy', c!.from, c!.to)).toEqual({ from: '2025-10-02', to: '2025-10-05' })
  })

  it('today alone, or no comparison asked: nothing to compare', () => {
    expect(comparedWindow('previous', '2026-10-05', '2026-10-05', LAST)).toBeNull()
    expect(comparedWindow('none', '2026-09-05', '2026-10-04', LAST)).toBeNull()
  })

  const C = comparedWindow('previous', '2026-09-05', '2026-10-04', LAST)!, B = comparisonWindow('previous', C.from, C.to)!
  const days = (from: string, to: string) => { const out: string[] = []; for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10)); return new Set(out) }
  const said = (read: Record<string, Set<string>>, weekly = false) => pairDays(C, B, new Map(Object.entries(read)), weekly)?.said ?? null
  it('🔴 days at the end that no market has yet stay out of both sides: late numbers are no drop', () => {
    const p = pairDays(C, B, new Map([['IT', days(B.from, '2026-10-02')]]))!
    expect(p).toEqual({ now: [['IT', '2026-10-03'], ['IT', '2026-10-04']], before: [['IT', '2026-09-03'], ['IT', '2026-09-04']], said: { lateDays: 2 } })
    expect(said({ IT: days(B.from, '2026-10-02'), DE: days(B.from, '2026-10-02') })).toEqual({ lateDays: 2 })
  })
  it('🔴 each market has its own days: one that is late, one that began late', () => {
    expect(said({ IT: days(B.from, '2026-10-02'), DE: days(B.from, C.to) })).toEqual({ leftOut: [{ market: 'IT', days: 2 }] })
    expect(said({ IT: days('2026-08-20', C.to), DE: days(B.from, C.to), FR: days('2026-08-08', '2026-10-03') })).toEqual({ leftOut: [{ market: 'IT', days: 14 }, { market: 'FR', days: 3 }] })
  })
  it('all of it is there: nothing to say; nothing has both sides: no change at all', () => {
    expect([said({ IT: days(B.from, C.to) }), said({ IT: days(C.from, C.to) }), said({})]).toEqual([{}, null, null])
  })
  it('🔴 a report with one line a week sets as many weeks beside as many weeks, the newest ones', () => {
    const before = ['2026-08-09', '2026-08-16', '2026-08-23', '2026-08-30'], now = ['2026-09-06', '2026-09-13', '2026-09-20', '2026-09-27']
    expect(said({ IT: new Set([...before, ...now]) }, true)).toEqual({})
    expect(pairDays(C, B, new Map([['IT', new Set([...before, ...now, '2026-10-04'])]]), true)).toEqual({ now: [['IT', '2026-09-06']], before: [], said: { leftOut: [{ market: 'IT', days: 1 }], weekly: true } })
    expect(pairDays(C, B, new Map([['IT', new Set([...before, ...now.slice(1)])]]), true)).toMatchObject({ now: [], before: [['IT', '2026-08-09']] })
    expect(said({ IT: new Set(now) }, true)).toBeNull()
  })
})
