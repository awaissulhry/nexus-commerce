/** The files of the ads console that a person reads in: the same file twice is one time its numbers, and a newer file wins. PGlite; every name is made up. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { commitImport, previewImport } from './ads-console-import.service.js'
import { reportSummary } from './ads-report-summary.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work), ALL = (() => true) as never
const HEAD = 'Date range,Campaign ID,Campaign name,Ad product,Country,Budget currency,Impressions,Clicks,Total cost,Purchases,Sales'
const file = (...lines: Array<[campaign: string, clicks: number]>) => [HEAD, ...lines.map(([c, n]) => `"Mar 01, 2026 - Mar 07, 2026",="${c}",Blue lamps ${c},Sponsored Products,Italy,EUR,1000,${n},5.50,1,30.00`)].join('\n')
const look = (text: string) => inside(() => previewImport('week.csv', text.length, text)), readIn = async (text: string) => { const a = await look(text); await inside(() => commitImport(a.importId)); return a }
const clicks = async () => (await inside(() => reportSummary({ reportId: 'console-import', from: '2026-03-01', to: '2026-03-07', metrics: ['clicks'] } as never, ALL))).metrics[0]!.current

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
