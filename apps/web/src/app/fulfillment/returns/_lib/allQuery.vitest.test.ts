import { describe, expect, it } from 'vitest'
import { daysWords, fileOf, filtersOn, readState, withoutFilters, writeState } from './allQuery'

const read = (query: string) => readState(new URLSearchParams(query))
const usual = { days: 90, older: 1204, cut: false }

describe('which days the list holds', () => {
  it('🔴 says the days, and one press shows the older ones', () => {
    expect(daysWords(usual, read(''))).toEqual({ words: 'Last 90 days', press: { label: 'Show all, 1,204 older', days: 'all' } })
    expect(daysWords({ ...usual, older: 0 }, read('')), 'nothing is left out: no press').toEqual({ words: 'Last 90 days', press: null })
    expect(daysWords({ days: null, older: 0, cut: false }, read('days=all'))).toEqual({ words: 'All days', press: { label: 'Only the last 90 days', days: '' } })
  })
  it('a search looks everywhere by itself, days of one\'s own say so, and a list that is cut says it', () => {
    const everywhere = { days: null, older: 0, cut: false }
    expect(daysWords(everywhere, read('search=RMA-1'))).toEqual({ words: 'All days', press: null })
    expect(daysWords(everywhere, read('dateFrom=2026-01-01&dateTo=2026-12-31')).words).toBe('The days you chose')
    expect(daysWords({ ...everywhere, cut: true }, read('days=all')).words).toBe('The newest 10,000: take fewer days for the rest')
  })
  it('🔴 the address and the file keep the days; "Clear" takes the filters off, not the older returns', () => {
    const at = read('days=all&channel=EBAY&dateFrom=2026-01-01&dateTo=2026-12-31&page=3')
    expect(writeState(at)).toEqual({ days: 'all', channel: 'EBAY', dateFrom: '2026-01-01', dateTo: '2026-12-31', page: '3' })
    expect(new URLSearchParams(fileOf(at)).get('days')).toBe('all')
    expect(filtersOn(at), 'from and to are one filter; "all days" is none').toBe(2)
    expect(writeState(withoutFilters(at))).toEqual({ days: 'all' })
  })
})
