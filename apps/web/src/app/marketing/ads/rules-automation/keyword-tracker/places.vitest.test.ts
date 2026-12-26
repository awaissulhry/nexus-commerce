import { describe, expect, it } from 'vitest'
import { cellsOf, dayOf, readPlaces } from './places'

const NOW = Date.parse('2026-12-24T10:00:00Z'), read = (rows: string[][]) => readPlaces(rows, ['IT', 'DE'], NOW)
describe('places from a file', () => {
  it('reads the four columns in any order and in the words that other tools use', () => {
    expect(read([['Date', 'Keyword', 'Country', 'Organic rank'], ['2026-12-22', 'race jacket', 'Italy', '14']]).good).toEqual([{ keyword: 'race jacket', marketplace: 'IT', organicRank: 14, capturedAt: '2026-12-22T00:00:00.000Z' }])
  })
  it('leaves out a line that is not right, with its number and the reason', () => {
    const out = read([['word', 'market', 'place', 'day'], ['', 'IT', '3', '2026-12-22'], ['a', 'XX', '3', '2026-12-22'], ['b', 'DE', '0', '2026-12-22'], ['c', 'DE', '3', '2027-01-01'], ['', '', '', ''], ['d', 'de', '3', '22.12.2026']])
    expect(out.good.map((g) => g.keyword)).toEqual(['d'])
    expect(out.bad).toEqual([{ line: 2, why: 'has no word' }, { line: 3, why: 'has a market that Nexus does not read: XX' }, { line: 4, why: 'has a place that is not 1 or more' }, { line: 5, why: 'has no right day' }])
  })
  it('a file without the columns says which are missing', () => {
    expect(read([['word', 'place'], ['a', '1']]).error).toBe('The first line must name four columns: word, market, place, day. These are missing: market, day')
    expect(read([]).error).toBe('The file is empty')
  })
  it('a line of a CSV, with quotes; a day as people write it', () => {
    expect(cellsOf('"jacket; men";IT;"say ""hi"""', ';')).toEqual(['jacket; men', 'IT', 'say "hi"'])
    expect([dayOf('22/12/2026', NOW), dayOf('31.02.2026', NOW), dayOf('2026-12-22T08:00', NOW), dayOf('soon', NOW)]).toEqual(['2026-12-22', null, '2026-12-22', null])
  })
})
