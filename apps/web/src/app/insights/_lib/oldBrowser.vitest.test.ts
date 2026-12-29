/** What the old pages kept in one browser is taken over, never thrown away. And how numbers are written. */
import { describe, expect, it } from 'vitest'
import { forgetOldNotes, oldNotes, oldReports, oldSums } from './oldBrowser'
import { filtersOf, readView } from './savedView'
import { START } from './choice'
import { countryWords, euros, ownMoney, pct, rangeWords, roomFor, shortTitle, signed, tileEuros } from './words'

const store = (start: Record<string, unknown>) => {
  const map = new Map(Object.entries(start).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } }
}
const NOTES = [{ id: 'a', date: '2026-10-03', title: 'New price', body: 'Boots are cheaper', tags: [] }, { id: 'b', date: 'never', title: 'x' }, { id: 'c', date: '2026-10-05', title: '', body: '' }]

describe('the old notebook, builder and scenarios', () => {
  it('🔴 notes come over with title and text; the whole notebook stays as a copy', () => {
    const s = store({ 'insights.notebook.v1': NOTES })
    expect(oldNotes(s).map((n) => [n.day, n.text])).toEqual([['2026-10-03', 'New price: Boots are cheaper']])
    forgetOldNotes([], s)
    expect(oldNotes(s)).toEqual([])
    expect(JSON.parse(s.map.get('insights.notebook.v1.copy')!)).toEqual(NOTES)
  })
  it('a note that did not come over is offered again', () => {
    const s = store({ 'insights.notebook.v1': NOTES })
    forgetOldNotes(oldNotes(s), s)
    expect(oldNotes(s)).toHaveLength(1)
  })
  it('reports become views, sums keep their percents; broken data is nothing', () => {
    expect(oldReports(store({ 'insights.builder.v1': [{ id: '1', name: 'By brand', dimension: 'brand' }, { id: '2', name: 'Odd', dimension: 'moon' }] }))).toEqual([{ id: 'old:1', name: 'By brand', by: 'brand' }])
    expect(oldSums(store({ 'insights.scenarios.v1': [{ id: '1', name: 'Spring', pricingDeltaPct: 5, demandElasticity: -1.2, adSpendDeltaPct: -20, cogsDeltaPct: 0 }] }))[0].input).toEqual({ price: 5, pieces: -6, ads: -20, cost: 0 })
    expect(oldNotes(store({ 'insights.notebook.v1': 'not json' }))).toEqual([])
  })
})

it('a kept view comes back as it was; an unknown one is the plain view', () => {
  const now = { by: 'day', pick: 'worst', q: 'boots', choice: { ...START, period: '30d', market: 'DE' } } as const
  expect(readView({ id: 'v', name: 'Germany', filters: JSON.parse(JSON.stringify(filtersOf(now))) })).toEqual({ id: 'v', name: 'Germany', ...now })
  expect(readView({ id: 'v', name: 'Broken', filters: { by: 'moon' } })).toMatchObject({ by: 'product', pick: 'all', q: '' })
})

describe('words', () => {
  it('money, percent and days', () => {
    expect([euros(-15_684), ownMoney(6_629, 'GBP'), ownMoney(50_000, 'nonsense'), pct(-3.94), signed(3.2), signed(0.01)]).toEqual(['−€156.84', '£66.29', '500.00 nonsense', '−3.9 %', '+3.2 %', 'same'])
    expect([rangeWords('2026-12-01', '2026-12-24'), rangeWords('2026-11-28', '2026-12-03'), rangeWords('2025-12-01', '2026-01-07'), rangeWords('2026-12-24', '2026-12-24')]).toEqual(['1 to 24 Dec', '28 Nov to 3 Dec', '1 Dec 2025 to 7 Jan 2026', '24 Dec'])
    expect(rangeWords('2026-10-01', '2026-12-31', { long: true, year: true })).toBe('1 October to 31 December 2026')
    expect([shortTitle('Storm jacket, waterproof, CE'), shortTitle(',odd'), countryWords('UK'), countryWords('SE')]).toEqual(['Storm jacket', ',odd', 'United Kingdom', 'Sweden'])
  })
})

describe('the room of a column', () => {
  it('🔴 is as wide as its longest number, and never less than the design says', () => {
    // Measured in a browser: "€1,136.81" is 66 px wide in a table. Its column has 18 px beside it.
    expect(roomFor([euros(113_681)], 0)).toBeGreaterThanOrEqual(66 + 16)
    expect(roomFor([euros(50), euros(1_361_601_000)], 82)).toBeGreaterThan(roomFor([euros(113_681)], 82))
    expect(roomFor([euros(50)], 82)).toBe(82)
    expect(roomFor([], 82)).toBe(82)
  })
  it('a tile leaves the cents out from a million on, and only then', () => {
    expect([tileEuros(99_999_999), tileEuros(100_000_000), tileEuros(-123_456_789)]).toEqual(['€999,999.99', '€1,000,000', '−€1,234,568'])
  })
})
