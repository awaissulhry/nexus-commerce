/** Two brands of one business are two lines of Amazon for the same week and category: the read tells one brand at a time. Every name is made up. */
import { describe, expect, it, vi } from 'vitest'

const row = (brandName: string, day: string, buyers: number, known: number, marketplace = 'DE') => ({
  marketplace, brandName, categoryNodeName: '/Categories/Home', categoryNodeTreeName: '/Categories', computationDate: new Date(`${day}T00:00:00Z`), metrics: {}, awarenessIndex: known, considerationIndex: 0.5, salesIndex: 0.5,
  brandCustomers: buyers, addToCarts: 1, viewedDetailPageOnly: 1, highValueCustomers: 1, brandedSearchesOnly: 1, brandedSearchesAndDetailPageViews: 1, newToBrandCustomerRate: 0.4, customerConversionRate: 0.1,
})
const held = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock('../../db.js', () => ({ default: { $queryRawUnsafe: async (sql: string) => (/COUNT\(DISTINCT/.test(sql) ? [] : held.rows) } }))
const { brandsOf, brandStrategy } = await import('./ads-brand-strategy.service.js')
const ask = (over: Partial<Parameters<typeof brandStrategy>[0]> = {}) => brandStrategy({ sees: () => true, marketplace: 'DE', weeks: 26, ...over })

describe('a business with more than one brand', () => {
  held.rows = [row('Lampa', '2026-12-17', 90, 0.8), row('Cupella', '2026-12-17', 40, 0.2), row('Lampa', '2026-12-10', 80, 0.7), row('Cupella', '2026-12-10', 300, 0.3), row('Tavola', '2026-12-17', 9, 0.1, 'IT')]
  it('🔴 a week stands once in the line of weeks, and the week before is of the same brand', async () => {
    const a = await ask()
    expect([a.brandName, a.brands, a.weeksHeld]).toEqual(['Lampa', ['Lampa', 'Cupella', 'Tavola'], 2])
    expect(a.series.map((s) => [s.week, s.awarenessIndex, s.brandCustomers])).toEqual([['2026-12-10', 0.7, 80], ['2026-12-17', 0.8, 90]])
  })
  it('the brand that is asked for, and the first one for a name that is not there', async () => {
    expect((await ask({ brand: 'Cupella' })).series.map((s) => s.brandCustomers)).toEqual([300, 40]); expect((await ask({ brand: 'Nobody' })).brandName).toBe('Lampa')
  })
  it('all markets are of one brand too, and a market where the first one is not sold shows the next one', async () => {
    const all = await ask({ marketplace: null }); expect([all.brandName, all.byMarket.map((m) => m.marketplace)]).toEqual(['Lampa', ['DE']])
    expect([(await ask({ marketplace: 'IT' })).brandName, (await ask({ marketplace: null, brand: 'Tavola' })).byMarket.map((m) => m.marketplace)]).toEqual(['Tavola', ['IT']])
  })
  it('the first is the one with the most buyers in its newest week, not in an old one', () => expect(brandsOf(held.rows as never)).toEqual(['Lampa', 'Cupella', 'Tavola']))
})
