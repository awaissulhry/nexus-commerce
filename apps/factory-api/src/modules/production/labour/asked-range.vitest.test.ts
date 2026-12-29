import { describe, expect, it } from 'vitest'
import type { DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { addDays, LABOUR_LIMITS } from '@nexus/factory-domain/production/labour/rules'
import { todayOfCompanies } from '../../../core/today'
import { askedRangeOf } from './days'

/** 21:30 on 31 December in Italy, 01:30 on 1 January in Karachi. */
const NIGHT = new Date('2026-12-31T20:30:00Z')
const ITALY = { id: 'italy', timezone: 'Europe/Rome' }
const PAKISTAN = { id: 'pakistan', timezone: 'Asia/Karachi' }
const ask = (more: Partial<DayAsk>): DayAsk => ({ kind: 'day', words: [], from: null, to: null, ...more }) as DayAsk

describe('the days a labour list reads for plants on several clocks', () => {
  it('"today" reads both days there are now; one plant alone its own', () => {
    const today = ask({ words: ['today'] as unknown as DayAsk['words'] })
    expect(askedRangeOf(today, todayOfCompanies([ITALY, PAKISTAN], NIGHT, 'siteId'))).toEqual({ from: '2026-12-31', to: '2027-01-01' })
    expect(askedRangeOf(today, todayOfCompanies([PAKISTAN], NIGHT, 'siteId'))).toEqual({ from: '2027-01-01', to: '2027-01-01' })
    expect(askedRangeOf(undefined, todayOfCompanies([ITALY, PAKISTAN], NIGHT, 'siteId'))).toEqual({})
  })

  it('the second day makes no open start longer than a list may be; a window that is too long itself is still refused by its length', () => {
    const both = todayOfCompanies([ITALY, PAKISTAN], NIGHT, 'siteId')
    expect(askedRangeOf(ask({ to: '2027-01-01' }), both)).toEqual({ from: addDays('2027-01-01', 1 - LABOUR_LIMITS.daysPerList), to: '2027-01-01' })
    expect(askedRangeOf(ask({ from: '2026-01-01', to: '2026-12-31' }), both)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })
})
