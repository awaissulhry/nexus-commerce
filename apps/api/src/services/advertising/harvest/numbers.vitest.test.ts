/**
 * HARVEST ENGINE — the numbers of a few terms (numbers.ts) over stubbed report rows: eight whole weeks to the last settled
 * day, each ad group on its own, a query written in other letters is the same term, an ad group of another row or another
 * business adds nothing, and first seen / first sold only for one term at a time. Values are made up (public repo).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, where: [] as unknown[], firsts: [] as Array<{ _min: { date: Date | null } }> }))
vi.mock('../../../db.js', () => ({ default: {
  adGroup: { findMany: vi.fn(async (a: { where: { id: { in: string[] } } }) => a.where.id.in.filter((id) => id !== 'g-other').map((id) => ({ id, externalAdGroupId: `x-${id}` }))) },
  amazonAdsSearchTerm: { groupBy: vi.fn(async (a: { where: unknown }) => { h.where.push(a.where); return h.rows }), aggregate: vi.fn(async () => h.firsts.shift() ?? { _min: { date: null } }) },
} }))
const { beforeOf, termNumbers } = await import('./numbers.js')
const { settledBounds } = await import('../ads-settled-window.js')
const { LEDGER_WINDOW_DAYS } = await import('../brain/terms.js')

const NOW = new Date('2026-05-10T09:00:00Z'), until = settledBounds(LEDGER_WINDOW_DAYS, 'SPONSORED_PRODUCTS', { now: NOW }).until
const day = (back: number) => new Date(Date.UTC(until.getUTCFullYear(), until.getUTCMonth(), until.getUTCDate()) - back * 86_400_000)
const row = (group: string, query: string, back: number, over: Partial<{ clicks: number; orders7d: number; sales7dCents: number; costMicros: bigint }> = {}) => ({ adGroupId: `x-${group}`, query, date: day(back), _sum: { clicks: 4, orders7d: 1, sales7dCents: 5_000, costMicros: 6_000_000n, ...over } })

describe('termNumbers', () => {
  beforeEach(() => { h.rows = []; h.where = []; h.firsts = [] })
  it('sums eight weeks to the last settled day, oldest first, and each ad group on its own', async () => {
    h.rows = [row('g1', 'Rain Jacket', 0), row('g1', 'rain jacket', 6, { orders7d: 0, sales7dCents: 0 }), row('g2', 'rain jacket', 7), row('g2', 'rain jacket', 55, { sales7dCents: 2_000 }), row('g2', 'rain jacket', 58)]
    const out = await termNumbers([{ id: 'IT|p|rain jacket', term: 'rain jacket', adGroupIds: ['g1', 'g2'] }], { now: NOW }), n = out.items['IT|p|rain jacket']!
    expect(n.weeks.map((w) => w.salesCents)).toEqual([2_000, 0, 0, 0, 0, 0, 5_000, 5_000])
    expect(n.weeks.at(-1)!.from).toBe(day(6).toISOString().slice(0, 10))
    // Two days before the weeks begin is still in the window of the list.
    expect(n.places).toEqual([{ adGroupId: 'g1', clicks: 8, orders: 1, spendCents: 1_200, salesCents: 5_000, acosPct: 24 }, { adGroupId: 'g2', clicks: 12, orders: 3, spendCents: 1_800, salesCents: 12_000, acosPct: 15 }])
  })
  it('counts only its own term and its own ad groups; one that is not of this business is never asked', async () => {
    h.rows = [row('g1', 'rain jacket', 0), row('g1', 'rain jacket men', 0), row('g2', 'rain jacket', 0)]
    const out = await termNumbers([{ id: 'IT|p|a', term: 'rain jacket', adGroupIds: ['g1', 'g-other'] }, { id: 'IT|q|b', term: 'boots', adGroupIds: ['g2'] }], { now: NOW })
    expect(out.items['IT|p|a']!.places.map((p) => [p.adGroupId, p.clicks])).toEqual([['g1', 4], ['g-other', 0]])
    expect(out.items['IT|q|b']!.places[0]).toMatchObject({ clicks: 0, spendCents: 0, acosPct: null })
    expect(h.where[0]).toMatchObject({ adGroupId: { in: ['x-g1', 'x-g2'] }, query: { in: ['rain jacket', 'boots'], mode: 'insensitive' } })
    expect([out.items['IT|p|a']!.firstSeen, out.items['IT|p|a']!.firstOrder]).toEqual([null, null])
  })
  it('one term: says when it was first seen and first sold', async () => {
    h.firsts = [{ _min: { date: new Date('2026-01-04T00:00:00Z') } }, { _min: { date: new Date('2026-02-11T00:00:00Z') } }]
    const n = (await termNumbers([{ id: 'IT|p|a', term: 'rain jacket', adGroupIds: ['g1'] }], { now: NOW })).items['IT|p|a']!
    expect([n.firstSeen, n.firstOrder]).toEqual(['2026-01-04', '2026-02-11'])
  })
})

describe('beforeOf: the search a harvest was made on', () => {
  it('reads what the engine and the brain keep, and says nothing when a number is missing', () => {
    const on = { clicks: 40, orders: 3, money: { spendCents: 1_800, salesCents: 12_000 } }
    expect(beforeOf({ harvestedOn: on })).toEqual({ days: LEDGER_WINDOW_DAYS, clicks: 40, orders: 3, spendCents: 1_800, salesCents: 12_000, acosPct: 15 })
    expect(beforeOf({ ...on, windowDays: 30 })?.days).toBe(30)
    expect([beforeOf(null), beforeOf({ clicks: 3 }), beforeOf({ ...on, money: {} })]).toEqual([null, null, null])
  })
})
