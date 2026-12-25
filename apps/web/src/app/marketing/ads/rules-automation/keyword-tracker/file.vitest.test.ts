import { describe, expect, it } from 'vitest'
import { columnsOf, csvOf, fileName, firstLines, type FileOf } from './file'
import { search, share, week, weeks } from './fixtures'
import { rowsOf } from './rank'

const a = share([search('race jacket'), search('=SUM(1,2)', { share: 0, state: 'measured' }), search('rain "suit", men', { share: null, state: 'no-row-this-period' })]), rows = rowsOf(a, weeks({ 'race jacket': week() }, { lists: [] }), null)
const f = (o: Partial<FileOf> = {}): FileOf => ({ market: true, rows, total: 5, share: a, list: null, show: 'All', brand: false, words: '', adDays: '30', ...o })

describe('the file of a list', () => {
  it('its first lines say the market, the week and how full it is, the days of the ads, and that a gap is no zero', () => {
    const lines = firstLines(f())
    expect(lines[1]).toBe('Market: Italy. Our products in the report: 6 of 40')
    expect(lines[2]).toMatch(/^Week: 6–12 Dec, complete, \d+ days old$/)
    expect(lines[4]).toBe('Our ads: the last 30 days, until 22 Dec. Not the same days as the share')
    expect(lines[6]).toBe('Rows: 3 of 5')
    expect(firstLines(f({ share: { ...a, period: { ...a.period, truncated: true, rows: 44 } } }))[2]).toContain('NOT COMPLETE: 44 lines, a full week needs 84. Every share is too low')
  })
  it('a missing share goes out as its words, a real zero as a zero, and a search never as a sum', () => {
    const text = csvOf(f(), false), [head, race, sum, rain] = text.trim().split('\n'), at = columnsOf(f()).findIndex((c) => c.head === 'Our share')
    expect(head).toContain('Search,Market,Searches a week')
    expect(race!.split(',')[at]).toBe('4.00%')
    expect(sum).toMatch(/^"'=SUM\(1,2\)",IT/)
    expect(sum).toContain(',0.00%,0,')
    expect(rain).toMatch(/^"rain ""suit"", men",IT/)
    expect(rain).toContain('never measured')
  })
  it('the lines stand above the table when they are wanted; the name says the market and the week', () => {
    expect(csvOf(f(), true).startsWith('\uFEFF"# Rank & share, all searches') || csvOf(f(), true).startsWith('\uFEFF# Rank & share, all searches')).toBe(true)
    expect([fileName(f()), fileName(f({ market: false }))]).toEqual(['market-share_IT_week-2026-12-06', 'rank_IT_week-2026-12-06'])
  })
  it('money that this person may not see is written as hidden', () => {
    const hidden = rowsOf(a, weeks({ 'race jacket': week() }, { spent: { 'race jacket': { clicks: 1, orders: 0 } } }), null), spent = columnsOf(f()).find((c) => c.head === 'Ads spent that week')!
    expect(spent.of(hidden[0]!)).toBe('hidden')
  })
})
