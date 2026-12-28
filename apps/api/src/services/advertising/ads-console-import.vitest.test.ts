/** The files of the ads console that a person reads in: the same file twice is one time its numbers, and a newer file wins. PGlite; every name is made up. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { commitImport, previewImport } from './ads-console-import.service.js'
import { reportSummary } from './ads-report-summary.service.js'
import { adsPlacesSummary } from './places/places.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work), ALL = (() => true) as never
const pad = (n: number) => String(n).padStart(2, '0')
const HEAD = 'Date range,Campaign ID,Campaign name,Ad product,Country,Budget currency,Impressions,Clicks,Total cost,Purchases,Sales'
const file = (...lines: Array<[campaign: string, clicks: number, from?: number, to?: number]>) => [HEAD, ...lines.map(([c, n, from = 1, to = 7]) => `"Mar ${pad(from)}, 2026 - Mar ${pad(to)}, 2026",="${c}",Blue lamps ${c},Sponsored Products,Italy,EUR,1000,${n},5.50,1,30.00`)].join('\n')
const look = (text: string) => inside(() => previewImport('week.csv', text.length, text)), readIn = async (text: string) => { const a = await look(text); await inside(() => commitImport(a.importId)); return a }
const report = (id = 'console-import') => inside(() => reportSummary({ reportId: id, from: '2026-03-01', to: '2026-03-31', metrics: ['clicks'] } as never, ALL)), clicks = async (id?: string) => (await report(id)).metrics[0]!.current
const emptied = () => inside(async () => { await (database.client as any).adsConsoleRow.deleteMany({}); await (database.client as any).adsConsoleImport.deleteMany({}) })

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() })

it('🔴 the same file read in twice counts once', async () => {
  const text = file(['901', 20], ['902', 30])
  expect(await readIn(text)).toMatchObject({ rowsNew: 2, rowsUnchanged: 0 }); expect(await clicks()).toBe(50)
  expect(await readIn(text)).toMatchObject({ rowsNew: 0, rowsUnchanged: 2 }); expect(await clicks()).toBe(50)
})
it('🔴 a newer file with other numbers wins, line by line; what only the older one has stays', async () => {
  expect(await readIn(file(['901', 25], ['903', 7]))).toMatchObject({ rowsNew: 1, rowsConflicting: 1 })
  expect(await clicks()).toBe(25 + 30 + 7)
  // The next look compares with the newest numbers, not with the first ones.
  expect(await look(file(['901', 25]))).toMatchObject({ rowsUnchanged: 1, rowsConflicting: 0 })
})
it('a file that waits for a yes is not in the report', async () => { await look(file(['999', 1000])); expect(await clicks()).toBe(62) })
it('🔴 two files with single days that share some of them: no day is lost and none counts twice', async () => {
  await emptied()
  await readIn(file(['901', 1, 1, 1], ['901', 2, 2, 2], ['901', 3, 3, 3])); await readIn(file(['901', 30, 3, 3], ['901', 4, 4, 4]))
  expect(await clicks()).toBe(1 + 2 + 30 + 4); expect((await report()).sharedDays).toBeNull()
})
it('🔴 a later file whose line reaches further holds the older line in it: that one goes away', async () => {
  await emptied(); await readIn(file(['901', 20, 1, 7])); await readIn(file(['901', 34, 1, 10])); expect(await clicks()).toBe(34); expect((await report()).sharedDays).toBeNull()
})
it('🔴 lines of several days that share only some: both stay, so no day is lost, and the report says which days are in it twice', async () => {
  await emptied(); await readIn(file(['901', 20, 1, 7], ['902', 5, 1, 7]))
  expect(await look(file(['901', 24, 5, 12]))).toMatchObject({ rowsNew: 1, rowsShared: 1 })
  await readIn(file(['901', 24, 5, 12])); expect(await clicks()).toBe(20 + 5 + 24); expect((await report()).sharedDays).toEqual({ lines: 2, from: '2026-03-05', to: '2026-03-07' })
})
it('🔴 the numbers that Amazon sends itself are never added to a file, nor the file to them', async () => {
  await emptied()
  await inside(async () => {
    const c = database.client as any
    await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', region: 'EU', isActive: true } })
    await c.campaign.create({ data: { id: 'ci-c', name: 'Blue lamps 901', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', dailyBudget: 5, startDate: new Date('2026-03-01'), externalCampaignId: '901' } })
    await c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date('2026-03-03T00:00:00Z'), entityType: 'CAMPAIGN', entityId: '901', localEntityId: 'ci-c', impressions: 100, clicks: 11, costMicros: 5_000_000n, currencyCode: 'EUR', reportedAt: new Date('2026-03-04') } })
  })
  const business = async () => (await inside(() => adsPlacesSummary({ from: '2026-03-01', to: '2026-03-31', channels: ['AMAZON'] } as never))).total.numbers.clicks
  expect([await clicks('campaign'), await business(), await clicks()]).toEqual([11, 11, null])
  await readIn(file(['901', 20])); vi.resetModules()
  expect([await clicks('campaign'), await business(), await clicks()]).toEqual([11, 11, 20])
})
