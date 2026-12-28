/** The files of the ads console that a person reads in: the same file twice is one time its numbers, and a newer file wins. PGlite; every name is made up. */
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { commitImport, previewImport } from './ads-console-import.service.js'
import { exportReport } from './ads-report-export.service.js'
import { runReport } from './ads-report-runner.service.js'
import { runSchedule } from './ads-report-schedules.service.js'
import { createShareLink, resolveShareLink } from './ads-report-shares.service.js'
import { reportSummary } from './ads-report-summary.service.js'
import { adsPlacesSummary } from './places/places.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
/** What went out by mail: nothing leaves this test. */
const post = vi.hoisted(() => ({ sent: [] as Array<{ html?: string; attachments?: Array<{ content: unknown }> }> }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async (m: (typeof post.sent)[number]) => { post.sent.push(m); return { ok: true, dryRun: false, provider: 'mock' } } }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work), ALL = (() => true) as never
const pad = (n: number) => String(n).padStart(2, '0')
const HEAD = 'Date range,Campaign ID,Campaign name,Ad product,Country,Budget currency,Impressions,Clicks,Total cost,Purchases,Sales'
const file = (...lines: Array<[campaign: string, clicks: number, from?: number, to?: number]>) => [HEAD, ...lines.map(([c, n, from = 1, to = 7]) => `"Mar ${pad(from)}, 2026 - Mar ${pad(to)}, 2026",="${c}",Blue lamps ${c},Sponsored Products,Italy,EUR,1000,${n},5.50,1,30.00`)].join('\n')
const look = (text: string) => inside(() => previewImport('week.csv', text.length, text)), readIn = async (text: string) => { const a = await look(text); await inside(() => commitImport(a.importId)); return a }
const report = (id = 'console-import', from = '2026-03-01', to = '2026-03-31') => inside(() => reportSummary({ reportId: id, from, to, metrics: ['clicks'] } as never, ALL)), clicks = async (id?: string, from?: string, to?: string) => (await report(id, from, to)).metrics[0]!.current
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

describe('🔴 an older week, and a newer file with one sum for the whole month', () => {
  const IN = ['2026-03-08', '2026-03-20'] as const, ask = (from: string, to: string) => ({ reportId: 'console-import', from, to, marketplaces: [], adProducts: [], search: '', groupBy: ['campaignName'], columns: ['campaignName', 'clicks'] }) as never
  beforeAll(async () => { await emptied(); await readIn(file(['901', 20, 10, 16])); await readIn(file(['901', 90, 1, 31])) })
  it('the whole month: only the month', async () => { expect(await clicks()).toBe(90); expect((await report()).notWhole).toBeNull() })
  it('days inside the month: the week is there, and the page says that the month is not', async () => {
    const s = await report(undefined, ...IN); expect([s.metrics[0]!.current, s.notWhole]).toEqual([20, { lines: 1, from: '2026-03-01', to: '2026-03-31' }])
  })
  it('from the begin of the month to the 20th: the month has 31 days and does not fit, the week does; never both', async () => {
    const s = await report(undefined, '2026-03-01', '2026-03-20'); expect([s.metrics[0]!.current, s.notWhole?.lines]).toEqual([20, 1])
  })
  it('days of which only the month knows something: nothing, and it says why', async () => {
    const s = await report(undefined, '2026-03-20', '2026-03-25'); expect([s.metrics[0]!.current, s.notWhole]).toEqual([null, { lines: 1, from: '2026-03-01', to: '2026-03-31' }])
  })
  it('the list, the Excel file, the CSV file, and so the mail, have the same lines', async () => {
    const list = await inside(() => runReport({ ...(ask(...IN) as object), page: 1 } as never, ALL)); expect(list.rows).toEqual([expect.objectContaining({ clicks: 20 })])
    const csv = (await inside(() => exportReport(ask(...IN), 'csv', ALL))).body.toString('utf8'); expect(csv.trim().split('\r\n').slice(1)).toEqual(['Blue lamps 901,20'])
    const xlsx = await inside(() => exportReport(ask(...IN), 'xlsx', ALL)), book = new ExcelJS.Workbook(); await book.xlsx.load(xlsx.body as never)
    const said = book.worksheets.map((w) => w.getSheetValues().flat().join(' ')).join(' '); expect(said).toContain('Blue lamps 901 20'); expect(said).toContain('2026-03-01 → 2026-03-31'); expect(said).not.toContain('Blue lamps 901 90')
    expect(xlsx.manifest.notWhole).toBe('1 line has one sum for 2026-03-01 → 2026-03-31. That is more than the days of this file, so it is not in it')
  })
  it('the mail has the same file, and says what is not in it', async () => {
    const c = database.client as any, saved = await inside(() => c.savedReport.create({ data: { reportId: 'console-import', name: 'March', query: ask(...IN) } })), plan = await inside(() => c.reportSchedule.create({ data: { savedReportId: (saved as { id: string }).id, recipients: 'owner@example.test', frequency: 'weekly', dayOfWeek: 1, windowMode: 'saved', format: 'csv' } }))
    const out = await inside(() => runSchedule((plan as { id: string }).id, new Date(), ALL)); expect([out.error, out.rows]).toEqual([null, 1])
    expect(String(post.sent[0]!.attachments![0]!.content)).toContain('Blue lamps 901,'); expect(String(post.sent[0]!.attachments![0]!.content)).not.toContain(',90')
    expect(out.staleNote).toContain('one sum for 2026-03-01 → 2026-03-31'); expect(post.sent[0]!.html).toContain('one sum for 2026-03-01 → 2026-03-31')
  })
  it('a shared link has them too', async () => {
    const { token } = await inside(() => createShareLink({ reportId: 'console-import', query: ask(...IN), sees: ALL } as never))
    expect((await inside(() => resolveShareLink(token))).result.rows).toEqual([expect.objectContaining({ clicks: 20 })])
  })
})

