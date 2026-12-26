/** Reporting, by hour: Amazon's UTC hours counted in Rome, on the production schema. The clock is given, every number is made up. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
/** A row of Amazon: a UTC day and a UTC hour. */
const row = (date: string, hour: number, spend: number, orders: number, more: object = {}) => ({ profileId: 'p', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date(`${date}T00:00:00Z`), hour, entityType: 'CAMPAIGN', entityId: 'x-c1', localEntityId: 'c1', impressions: 100, clicks: 10, costMicros: BigInt(spend * 10_000), currencyCode: 'EUR', sales7dCents: orders * 2_000, orders7d: orders, reportedAt: new Date(`${date}T23:00:00Z`), ...more })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await database.client.campaign.create({ data: { id: 'c1', name: 'Lamp exact', type: 'SP', marketplace: 'IT', status: 'ENABLED', startDate: new Date('2026-01-01'), dailyBudget: 12.5, dailyBudgetCurrency: 'EUR', externalCampaignId: 'x-c1' } as never })
    await database.client.amazonAdsHourlyPerformance.createMany({ data: [
      // Winter: Rome is one hour ahead. 23:00 UTC of Wednesday the 16th is midnight of Thursday the 17th in Rome.
      row('2026-12-16', 23, 100, 1), row('2026-12-17', 9, 200, 2), row('2026-12-17', 12, 300, 0),
      // The Thursday before, whole day.
      row('2026-12-10', 8, 150, 1), row('2026-12-10', 18, 400, 3),
      // Summer: two hours ahead. 22:00 UTC of a Wednesday is midnight of a Thursday.
      row('2026-07-15', 22, 50, 1),
      row('2026-12-15', 9, 70, 0, { marketplace: 'DE', localEntityId: null, entityId: 'x-de' }),
    ] as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })
const read = async (now: string, more: object = {}) => { const { readHours } = await import('./hours.js'); return inside(() => readHours({ market: 'IT', now: new Date(now), ...more })) }

describe('the hours of Amazon in Rome time', () => {
  it('the last hour of a UTC day is the first hour of the next day in Rome', async () => {
    const a = await read('2026-12-17T12:20:00Z')
    expect([a.today, a.throughHour, a.budgetDayBegins]).toEqual(['2026-12-17', 13, 1])
    expect(a.now.filter((h) => h.spendCents).map((h) => [h.hour, h.spendCents, h.orders])).toEqual([[0, 100, 1], [10, 200, 2], [13, 300, 0]])
  })
  it('today is compared with the same weekday until the last whole hour: the hour that still runs is on neither side', async () => {
    const a = await read('2026-12-17T12:20:00Z')
    expect(a.soFar).toMatchObject({ spendCents: 300, orders: 3 })
    expect(a.before.map((b) => [b.day, b.soFar.spendCents, b.whole.spendCents])).toEqual([['2026-12-10', 150, 550]])
  })
  it('the map of the week: Monday first, without today, and an hour that never came is not a zero', async () => {
    const a = await read('2026-12-17T12:20:00Z'), cell = (w: number, h: number) => a.heat.find((c) => c.weekday === w && c.hour === h)!
    expect(a.heat).toHaveLength(168)
    expect([cell(3, 9), cell(3, 19)].map((c) => [c.days, c.orders, c.spendCents])).toEqual([[1, 1, 150], [1, 3, 400]])
    expect([cell(3, 10).days, cell(0, 0).days]).toEqual([0, 0])
  })
  it('summer time counts two hours', async () => {
    const a = await read('2026-07-16T10:00:00Z')
    expect([a.today, a.budgetDayBegins, a.now[0]!.spendCents]).toEqual(['2026-07-16', 2, 50])
  })
  it('the campaigns of today with their budget, and every market with what it sent', async () => {
    const a = await read('2026-12-17T12:20:00Z')
    expect(a.campaigns).toMatchObject([{ id: 'c1', name: 'Lamp exact', spendCents: 600, budgetCents: 1_250, orders: 3, acosPct: 10 }])
    expect(a.markets).toEqual([{ market: 'IT', views: 300, clicks: 30, hours: 3, lastDay: '2026-12-17', idle: false }, { market: 'DE', views: 0, clicks: 0, hours: 0, lastDay: '2026-12-15', idle: true }])
  })
})
