/**
 * FBA v3 FB-14 — the proof store on a REAL PostgreSQL through the workspace-scoped client:
 *   - the migration creates exactly the columns schema.prisma holds, keepUntil defaults to the insert time + 18 months;
 *   - its CHECKs refuse a kind the code never writes and a row with neither a file nor a scale reading;
 *   - another business never reads, lists, deletes or purges a business's proof (row-level security);
 *   - the same bytes uploaded twice at once on one plan: one live row (the partial unique index), both answers name it,
 *     and the file the losing upload stored is removed again.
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
const OTHER_WS = `fpf-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const marco = { actor: 'marco@example.test', userId: 'u-marco' }
const MIGRATION = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214l_fba_proof_files/migration.sql', import.meta.url), 'utf8')

/** A file store that waits until both uploads arrived, so the two inserts race. */
function racingStorage() {
  let n = 0
  let arrived = 0
  let release: () => void = () => undefined
  const both = new Promise<void>((resolve) => { release = resolve })
  return {
    removed: [] as string[],
    configured: () => true,
    async put() {
      arrived += 1
      if (arrived === 2) release()
      await both
      return { key: `k${++n}`, url: `https://files.example.test/k${n}` }
    },
    async remove(key: string) { this.removed.push(key) },
  }
}

describe.skipIf(!serverUrl)(`FBA proof store on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./proof-files.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const plan = async (workspaceId: string) => {
    const id = randomUUID()
    await q(`INSERT INTO "FbaInboundPlanV2" (id, "workspaceId", name, "updatedAt") VALUES ($1, $2, 'IT restock 12-15', now())`, [id, workspaceId])
    return id
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    svc = await import('./proof-files.service.js')
    // The test database is built from schema.prisma, which has no CHECKs and no partial index: add the migration's own.
    for (const line of MIGRATION.split('\n').filter((l) => /^ALTER TABLE "FbaProofFile" ADD CONSTRAINT "\w+_check" CHECK|^CREATE UNIQUE INDEX "FbaProofFile_live_sha256_key"/.test(l))) await q(line)
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('the migration creates exactly the schema\'s columns; keepUntil defaults to + 18 months', async () => {
    const created = MIGRATION.slice(MIGRATION.indexOf('CREATE TABLE "FbaProofFile"'), MIGRATION.indexOf('CONSTRAINT "FbaProofFile_pkey"'))
    const migrated = [...created.matchAll(/^\s+"(\w+)"/gm)].map((m) => m[1]).sort()
    const live = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'FbaProofFile'`)).map((r) => r.column_name).sort()
    expect(migrated).toEqual(live)

    const planId = await plan(WS)
    const [row] = await q(`INSERT INTO "FbaProofFile" (id, "workspaceId", "planId", kind, "weightGrams", "uploadedBy") VALUES ($1, $2, $3, 'SCALE_WEIGHT', 16900, 'marco') RETURNING "keepUntil" = "createdAt" + interval '18 months' AS kept`, [randomUUID(), WS, planId])
    expect(row.kept).toBe(true)
  })

  it('the CHECKs refuse a kind the code never writes and a row with neither a file nor a scale reading', async () => {
    const planId = await plan(WS)
    const insert = (kind: string, storageKey: string | null, grams: number | null) =>
      q(`INSERT INTO "FbaProofFile" (id, "workspaceId", "planId", kind, "storageKey", "weightGrams", "uploadedBy") VALUES ($1, $2, $3, $4, $5, $6, 'marco')`, [randomUUID(), WS, planId, kind, storageKey, grams])
    await expect(insert('SELFIE', 'k', null)).rejects.toThrow(/FbaProofFile_kind_check/)
    await expect(insert('BOX_PHOTO', null, null)).rejects.toThrow(/FbaProofFile_content_check/)
    await expect(insert('BOX_PHOTO', null, 100)).rejects.toThrow(/FbaProofFile_content_check/)
    await expect(insert('SCALE_WEIGHT', null, 0)).rejects.toThrow(/FbaProofFile_numbers_check/)
    await expect(insert('LABEL_PDF', 'k-ok', null)).resolves.toBeDefined()
  })

  it('another business never reads, lists, deletes or purges a business\'s proof', async () => {
    const planId = await plan(WS)
    const kept = await inBusiness(WS, () => svc.addProof(planId, { kind: 'SCALE_WEIGHT', weightGrams: 16_900 }, marco, { now: new Date('2025-01-01T00:00:00.000Z') }))
    expect(await inBusiness(OTHER_WS, () => svc.listProof(planId).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.readProof(kept.proof.id).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.deleteProof(kept.proof.id, {}, marco).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.purgeExpiredProof())).toEqual({ scanned: 0, purged: 0, failed: 0 })
    expect(await inBusiness(WS, () => svc.readProof(kept.proof.id))).toMatchObject({ purgedAt: null, deletedAt: null })
    expect((await inBusiness(WS, () => svc.listProof(planId))).proof.map((p) => p.id)).toEqual([kept.proof.id])
  })

  it('the same bytes twice at once on one plan: one live row, both answers name it, the losing file is removed', async () => {
    const planId = await plan(WS)
    const storage = racingStorage()
    const file = () => ({ buffer: Buffer.from('BOX-5-PHOTO'), filename: 'box-5.jpg', mime: 'image/jpeg' })
    const [a, b] = await Promise.all([
      inBusiness(WS, () => svc.addProof(planId, { kind: 'BOX_PHOTO', boxRef: '5', file: file() }, marco, { storage })),
      inBusiness(WS, () => svc.addProof(planId, { kind: 'BOX_PHOTO', boxRef: '5', file: file() }, marco, { storage })),
    ])
    expect(a.proof.id).toBe(b.proof.id)
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true])
    expect(await q(`SELECT count(*)::int AS n FROM "FbaProofFile" WHERE "planId" = $1`, [planId])).toEqual([{ n: 1 }])
    expect(storage.removed).toHaveLength(1)
    expect(storage.removed[0]).not.toBe(a.proof.url!.replace('https://files.example.test/', ''))
  })
})
