/**
 * FBA v3 FB-10 — per-market FBA settings on a REAL PostgreSQL through the workspace-scoped client:
 *   - one row per business + market (a second save updates it); two businesses each keep their own IT row;
 *   - another business never reads a business's row (row-level security): it reads its defaults, and marketReadiness
 *     for it sees nothing of the first;
 *   - the migration's CHECKs refuse a box content word and a market code the code never writes;
 *   - the run-time default: the migration's `ALTER COLUMN "fbaAutoRunAt" SET DEFAULT '02:00'` rewrites no row — a row
 *     made under the old 06:30 default keeps 06:30, a row made after gets 02:00.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `fms-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const owner = { actor: 'owner@example.test', userId: 'u-owner', isOwner: true }
const NOW = new Date('2026-12-14T10:00:00.000Z')
const MIGRATION = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214g_fba_market_settings/migration.sql', import.meta.url), 'utf8')

describe.skipIf(!serverUrl)(`FBA market settings on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./market-settings.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    svc = await import('./market-settings.service.js')
    // The test database is built from schema.prisma, which has no CHECKs: add the migration's own CHECK lines.
    for (const line of MIGRATION.split('\n').filter((l) => /^ALTER TABLE "FbaMarketSetting" ADD CONSTRAINT "\w+_check" CHECK/.test(l))) await q(line)
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
    for (const ws of [WS, OTHER_WS]) {
      await q(`INSERT INTO "Marketplace" (id, "workspaceId", channel, code, name, region, currency, language, "updatedAt")
               VALUES ($1, $2, 'AMAZON', 'IT', 'Amazon Italy', 'EU', 'EUR', 'it', now())`, [randomUUID(), ws])
    }
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('one row per business + market; another business never reads it (RLS) and keeps its own', async () => {
    await inBusiness(WS, () => svc.saveMarketSetting('IT', { termsAccepted: true }, owner, NOW))
    const saved = await inBusiness(WS, () => svc.saveMarketSetting('IT', { capacity: [{ month: '2026-12', m3ByType: { STANDARD: 18.4 } }] }, owner, NOW))
    expect(saved).toMatchObject({ source: 'MARKET', termsAccepted: true, partneredTermsAcceptedBy: 'u-owner', capacity: { '2026-12': { m3ByType: { STANDARD: 18.4 } } } })
    expect(await q('SELECT count(*)::int AS n FROM "FbaMarketSetting" WHERE "workspaceId" = $1', [WS])).toEqual([{ n: 1 }])

    const other = await inBusiness(OTHER_WS, () => svc.listMarketSettings())
    expect(other.markets).toEqual([expect.objectContaining({ marketplace: 'IT', source: 'DEFAULTS', termsAccepted: false, capacity: {} })])
    expect(await inBusiness(OTHER_WS, () => svc.marketReadiness(OTHER_WS, 'IT', NOW))).toEqual({ marketplace: 'IT', termsAccepted: false, palletConfirmed: false, boxContentMode: 'API', capacity: null })
    expect(await inBusiness(WS, () => svc.marketReadiness(WS, 'IT', NOW))).toMatchObject({ termsAccepted: true, capacity: { month: '2026-12', staleDays: 0, stale: false } })

    await inBusiness(OTHER_WS, () => svc.saveMarketSetting('IT', { boxContentMode: 'BARCODE_2D' }, owner, NOW))
    expect(await q('SELECT "workspaceId", "boxContentMode", "partneredTermsAcceptedAt" IS NOT NULL AS ticked FROM "FbaMarketSetting" ORDER BY "boxContentMode"')).toEqual([
      { workspaceId: WS, boxContentMode: 'API', ticked: true },
      { workspaceId: OTHER_WS, boxContentMode: 'BARCODE_2D', ticked: false },
    ])
    const audit = await q(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityType" = 'FbaMarketSetting'`)
    expect(audit[0].n).toBeGreaterThanOrEqual(3)
  })

  it('the CHECKs refuse a box content word and a market code the code never writes', async () => {
    const insert = (mode: string, code: string) => q(`INSERT INTO "FbaMarketSetting" (id, "workspaceId", marketplace, "boxContentMode", "updatedAt") VALUES ($1, $2, $3, $4, now())`, [randomUUID(), WS, code, mode])
    await expect(insert('PAPER', 'DE')).rejects.toThrow(/FbaMarketSetting_boxContentMode_check/)
    await expect(insert('API', 'Germany')).rejects.toThrow(/FbaMarketSetting_marketplace_check/)
    await expect(q(`INSERT INTO "FbaMarketSetting" (id, "workspaceId", marketplace, capacity, "updatedAt") VALUES ($1, $2, 'FR', '[1]'::jsonb, now())`, [randomUUID(), WS])).rejects.toThrow(/FbaMarketSetting_capacity_check/)
  })

  it('run time: the migration\'s SET DEFAULT rewrites no row — 06:30 stays, a new row gets 02:00', async () => {
    const alter = MIGRATION.split('\n').find((l) => l.startsWith('ALTER TABLE "BrandSettings" ALTER COLUMN "fbaAutoRunAt" SET DEFAULT'))
    expect(alter).toBe(`ALTER TABLE "BrandSettings" ALTER COLUMN "fbaAutoRunAt" SET DEFAULT '02:00';`)
    // The database as it was before 20261214g: the column default 06:30, and a business with a row made then.
    await q(`ALTER TABLE "BrandSettings" ALTER COLUMN "fbaAutoRunAt" SET DEFAULT '06:30'`)
    const existing = randomUUID()
    await q(`INSERT INTO "BrandSettings" (id, "workspaceId", "updatedAt") VALUES ($1, $2, now())`, [existing, WS])
    await q(alter!)
    const fresh = randomUUID()
    await q(`INSERT INTO "BrandSettings" (id, "workspaceId", "updatedAt") VALUES ($1, $2, now())`, [fresh, OTHER_WS])
    expect(await q(`SELECT id, "fbaAutoRunAt" FROM "BrandSettings" WHERE id = ANY($1) ORDER BY "fbaAutoRunAt"`, [[existing, fresh]])).toEqual([
      { id: fresh, fbaAutoRunAt: '02:00' },
      { id: existing, fbaAutoRunAt: '06:30' },
    ])
  })
})
