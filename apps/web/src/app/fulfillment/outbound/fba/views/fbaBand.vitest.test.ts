import { describe, expect, it } from 'vitest'

import {
  FBA_BAND_LEVEL_STAGE, fbaBandLevel, fbaBandLevelCounts, fbaBandRank, fbaBandTone, fbaBandWords, fbaRunwayZones, lowOrCriticalWords,
} from './fbaBand'

/** FBA v3 Owner decision 1 — the one band ladder on every FBA view: Critical (red) · Low (amber) · OK (green). */
describe('the one FBA band ladder', () => {
  it('the server keeps four bands; the screen says three: HIGH and REORDER are both Low, amber', () => {
    expect((['CRITICAL', 'HIGH', 'REORDER', 'OK'] as const).map((b) => [fbaBandLevel(b), fbaBandWords(b), fbaBandTone(b)])).toEqual([
      ['CRITICAL', 'Critical', 'danger'], ['LOW', 'Low', 'warning'], ['LOW', 'Low', 'warning'], ['OK', 'OK', 'success'],
    ])
    expect(fbaBandWords('SOMETHING')).toBe('SOMETHING')
    expect(FBA_BAND_LEVEL_STAGE).toEqual({ CRITICAL: 'bad', LOW: 'warn', OK: 'good' })
  })

  it('ranks worst first, High and Reorder together; counts Low = High + Reorder; "n low or critical"', () => {
    expect(['OK', 'REORDER', 'CRITICAL', 'HIGH', null].map(fbaBandRank)).toEqual([2, 1, 0, 1, 9])
    expect(fbaBandLevelCounts({ CRITICAL: 4, HIGH: 6, REORDER: 8, OK: 24 })).toEqual({ CRITICAL: 4, LOW: 14, OK: 24 })
    expect(lowOrCriticalWords(18)).toBe('18 low or critical')
    expect(lowOrCriticalWords(0)).toBeNull()
  })

  it('the runway zones: Critical to L/2, Low to L + safety days, then OK', () => {
    expect(fbaRunwayZones({ daysToAmazon: 9, safetyDays: 7 })).toEqual([
      { until: 5, tone: 'bad', label: 'Critical' }, { until: 16, tone: 'warn', label: 'Low' }, { until: 100_000, tone: 'good', label: 'OK' },
    ])
    expect(fbaRunwayZones({ daysToAmazon: 1, safetyDays: 0 }, true).map((z) => z.until)).toEqual([1, 1, 100_000])
  })
})
