/**
 * The stock list of the year is saved in one minute of the year. When nobody ran in that minute (a deploy), the job looks again and
 * saves it late, once. Real SQL (PGlite with the production schema); the schedule is only read, never started.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const times = vi.hoisted(() => [] as string[])
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
vi.mock('../lib/cron/clustered.js', () => ({ default: { validate: () => true, schedule: (time: string) => { times.push(time); return { stop: () => { times.splice(times.indexOf(time), 1) } } } } }))
import { runWorkspaceTick } from '../lib/cron/workspace-lease.js'
import { catchUpYearEnd, startYearEndSnapshotCron, stopYearEndSnapshotCron } from './year-end-snapshot.job.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client as any
const began = (createdAt: string) => db().workspace.update({ where: { id: LEGACY_WORKSPACE_ID }, data: { createdAt: new Date(createdAt) } })
const rows = () => inside(() => db().yearEndSnapshot.findMany({ orderBy: { year: 'asc' }, select: { year: true, notes: true, totalUnits: true } }))
const look = (at: string) => inside(() => catchUpYearEnd(new Date(at)))

beforeAll(async () => {
  database = await formulaDatabase()
  await began('2020-05-01T00:00:00Z')
  await inside(async () => {
    const place = await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-YE', name: 'Test shelf' } })
    const product = await db().product.create({ data: { sku: 'TEST-YE-1', name: 'Test glove', basePrice: '1.00' } })
    await db().stockCostLayer.create({ data: { productId: product.id, locationId: place.id, unitCost: 10, unitsReceived: 7, unitsRemaining: 7 } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the year-end stock list, when the server was off at the end of the year', () => {
  it('is saved an hour later, and only once', async () => {
    expect(await rows()).toEqual([])
    expect(await look('2026-01-01T01:20:00Z')).toBe(true)
    expect(await rows()).toEqual([{ year: 2025, notes: 'cron-fired, late', totalUnits: 7 }])
    expect(await look('2026-01-01T02:20:00Z')).toBe(false)
  })

  it('a list that a person saved in December is made again; one of January stays', async () => {
    const saved = (at: string) => inside(() => db().yearEndSnapshot.updateMany({ where: { year: 2025 }, data: { snapshotAt: new Date(at), totalUnits: 3, notes: 'by a person' } }))
    await saved('2025-12-20T10:00:00Z')
    expect(await look('2026-01-02T05:20:00Z')).toBe(true)
    expect(await rows()).toEqual([{ year: 2025, notes: 'cron-fired, late', totalUnits: 7 }])
    await saved('2025-12-31T23:59:59.900Z') // the job of midnight, by a database clock that is a blink late
    expect(await look('2026-01-01T00:20:00Z')).toBe(false)
    await saved('2026-01-01T08:00:00Z')
    expect(await look('2026-01-02T05:20:00Z')).toBe(false)
    expect(await rows()).toEqual([{ year: 2025, notes: 'by a person', totalUnits: 3 }])
  })

  it('two schedulers in the same minute: one of them makes the list, once', async () => {
    const held = new Map<string, string>()
    // Redis, as far as the lease needs it: the first of a minute gets it (the script of lib/cron/workspace-lease.ts), any other nothing.
    const redis = { status: 'ready', eval: async (script: string, _n: number, last: string, lease: string, minute: string | number, token: string) => {
      if (!script.includes("'exists'")) return 1
      if (Number(held.get(last) ?? -1) >= Number(minute) || held.has(lease)) return 0
      held.set(last, String(minute)); held.set(lease, token)
      return 1
    } }
    await inside(() => db().yearEndSnapshot.deleteMany())
    const at = Date.parse('2026-01-01T03:20:00Z'), made: boolean[] = []
    const tick = () => runWorkspaceTick(redis as never, 'jobs/year-end-snapshot.job.ts:second-look', at, async () => { made.push(await look('2026-01-01T03:20:00Z')) })
    expect((await Promise.all([tick(), tick()])).sort()).toEqual([false, true])
    expect(made).toEqual([true])
    // And without any lease, two at once still leave one list with the right pieces.
    await inside(() => db().yearEndSnapshot.deleteMany())
    await Promise.all([look('2026-01-01T04:20:00Z'), look('2026-01-01T04:20:00Z')])
    expect(await rows()).toEqual([{ year: 2025, notes: 'cron-fired, late', totalUnits: 7 }])
  })

  it('a business that began after the year has no list of it, and the switch turns this off too', async () => {
    await began('2025-01-01T00:00:00Z')
    expect(await look('2025-01-02T05:20:00Z')).toBe(false)
    await began('2020-05-01T00:00:00Z')
    vi.stubEnv('NEXUS_ENABLE_YEAR_END_SNAPSHOT_CRON', '0')
    expect(await look('2025-01-02T05:20:00Z')).toBe(false)
    vi.unstubAllEnvs()
    expect((await rows()).map((r: { year: number }) => r.year)).toEqual([2025]) // no 2024
  })

  it('it looks every hour on the first three days, and stops with the job', () => {
    startYearEndSnapshotCron()
    expect(times).toEqual(['0 0 1 1 *', '20 * 1-3 1 *'])
    stopYearEndSnapshotCron()
    expect(times).toEqual([])
  })
})
