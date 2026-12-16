/**
 * FBA v3 FB-15 — the packed boxes on a REAL PostgreSQL through the workspace-scoped client:
 *   - the migration creates exactly the columns schema.prisma holds; its CHECKs refuse a state, a weight source or a
 *     number the code never writes, and a verified weight without a scale reading;
 *   - another business never lists, opens into or changes a business's boxes (row-level security);
 *   - two changes of one box at once with the same version: one wins, the other 409 "Changed by someone else";
 *   - two packers scanning the last units of a SKU into two boxes at once: the plan's units are never passed.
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
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async () => undefined) } }))

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `fpb-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const marco = { actor: 'marco@example.test', userId: 'u-marco' }
const anna = { actor: 'anna@example.test', userId: 'u-anna' }
const sqlOf = (folder: string) => readFileSync(new URL(`../../../../../packages/database/prisma/migrations/${folder}/migration.sql`, import.meta.url), 'utf8')
const MIGRATION = sqlOf('20261214m_fba_packed_boxes')
/** FW-29 / FW-30: the accepts column and the box sizes. */
const MIGRATION_Q = sqlOf('20261214q_box_sizes_and_difference_accepts')

describe.skipIf(!serverUrl)(`FBA packed boxes on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./packing.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const product = async (workspaceId: string, sku: string) => {
    const id = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1, $2, $3, $3, 10, now())`, [id, workspaceId, `${sku}-${id.slice(0, 6)}`])
    return id
  }
  const plan = async (workspaceId: string, productId: string, quantity: number) => {
    const id = randomUUID()
    await q(`INSERT INTO "FbaInboundPlanV2" (id, "workspaceId", name, status, "updatedAt") VALUES ($1, $2, 'IT restock 12-15', 'WAITING_FOR_CHOICE', now())`, [id, workspaceId])
    await q(`INSERT INTO "FbaInboundPlanLine" (id, "workspaceId", "planRowId", "productId", msku, quantity, "updatedAt") VALUES ($1, $2, $3, $4, 'GRY', $5, now())`, [randomUUID(), workspaceId, id, productId, quantity])
    return id
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 6 })
    svc = await import('./packing.service.js')
    // The test database is built from schema.prisma, which has no CHECKs: add the migration's own.
    for (const line of `${MIGRATION}\n${MIGRATION_Q}`.split('\n').filter((l) => /^ALTER TABLE "(FbaPackedBox|BoxSize)" ADD CONSTRAINT "\w+_check" CHECK/.test(l))) await q(line)
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('the migration creates exactly the schema\'s columns; its CHECKs refuse words and numbers the code never writes', async () => {
    const created = MIGRATION.slice(MIGRATION.indexOf('CREATE TABLE "FbaPackedBox"'), MIGRATION.indexOf('CONSTRAINT "FbaPackedBox_pkey"'))
    const added = [...MIGRATION_Q.matchAll(/^ALTER TABLE "FbaPackedBox" ADD COLUMN "(\w+)"/gm)].map((m) => m[1])
    const migrated = [...[...created.matchAll(/^\s+"(\w+)"/gm)].map((m) => m[1]), ...added].sort()
    const live = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'FbaPackedBox'`)).map((r) => r.column_name).sort()
    expect(migrated).toEqual(live)
    const planId = randomUUID()
    const insert = (n: number, cols: string, values: unknown[]) =>
      q(`INSERT INTO "FbaPackedBox" (id, "workspaceId", "planId", "boxNumber", "packedBy", "updatedAt"${cols}) VALUES ($1, $2, $3, $4, 'marco', now()${values.map((_, i) => `, $${i + 5}`).join('')})`, [randomUUID(), WS, planId, n, ...values])
    await expect(insert(1, ', state', ['LOST'])).rejects.toThrow(/FbaPackedBox_state_check/)
    await expect(insert(1, ', "weightSource"', ['GUESS'])).rejects.toThrow(/FbaPackedBox_weight_source_check/)
    await expect(insert(0, '', [])).rejects.toThrow(/FbaPackedBox_numbers_check/)
    await expect(insert(1, ', "weightKg"', [0])).rejects.toThrow(/FbaPackedBox_numbers_check/)
    await expect(insert(1, ', "weightVerified", "weightSource"', [true, 'TYPED'])).rejects.toThrow(/FbaPackedBox_verified_check/)
    await expect(insert(1, ', contents', ['{}'])).rejects.toThrow(/FbaPackedBox_contents_check/)
    await expect(insert(1, ', "acceptedDifferences"', ['{}'])).rejects.toThrow(/FbaPackedBox_accepted_check/)
    await expect(insert(1, ', "weightKg", "weightSource"', [14.8, 'TYPED'])).resolves.toBeDefined()
    await expect(insert(1, '', [])).rejects.toThrow(/FbaPackedBox_workspace_plan_box_key/)
  })

  it('box sizes (20261214q): the schema\'s columns, its CHECKs, one name a business, and another business never sees them', async () => {
    const created = MIGRATION_Q.slice(MIGRATION_Q.indexOf('CREATE TABLE "BoxSize"'), MIGRATION_Q.indexOf('CONSTRAINT "BoxSize_pkey"'))
    const live = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'BoxSize'`)).map((r) => r.column_name).sort()
    expect([...created.matchAll(/^\s+"(\w+)"/gm)].map((m) => m[1]).sort()).toEqual(live)
    const insert = (name: string, l: number, empty: number, max: number) =>
      q(`INSERT INTO "BoxSize" (id, "workspaceId", name, "lengthCm", "widthCm", "heightCm", "emptyKg", "maxKg", "updatedAt") VALUES ($1, $2, $3, $4, 40, 40, $5, $6, now())`, [randomUUID(), WS, name, l, empty, max])
    await expect(insert('A', 0, 1, 23)).rejects.toThrow(/BoxSize_numbers_check/)
    await expect(insert('A', 55, 5, 5)).rejects.toThrow(/BoxSize_numbers_check/)
    await expect(insert('  ', 55, 1, 23)).rejects.toThrow(/BoxSize_name_check/)

    const sizes = await import('./box-sizes.service.js')
    const M = { name: 'Our box M', lengthCm: 55, widthCm: 40, heightCm: 40, emptyKg: 0.9, maxKg: 23 }
    const mine = await inBusiness(WS, () => sizes.createBoxSize(M, marco))
    expect(await inBusiness(OTHER_WS, () => sizes.listBoxSizes())).toEqual({ sizes: [] })
    await expect(inBusiness(OTHER_WS, () => sizes.updateBoxSize(mine.id, { ...M, version: 1 }, anna))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(inBusiness(OTHER_WS, () => sizes.deleteBoxSize(mine.id, anna))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // The same name in another business is its own box; twice in one business at once: one wins.
    expect(await inBusiness(OTHER_WS, () => sizes.createBoxSize(M, anna))).toMatchObject({ name: 'Our box M' })
    const twice = await Promise.allSettled([1, 2].map(() => inBusiness(WS, () => sizes.createBoxSize({ ...M, name: 'Our box S' }, marco))))
    expect(twice.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((twice.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'NAME_TAKEN' })
    expect((await inBusiness(WS, () => sizes.listBoxSizes())).sizes.map((x) => x.name)).toEqual(['Our box M', 'Our box S'])
  })

  it('another business never lists, opens into or changes a business\'s boxes', async () => {
    const productId = await product(WS, 'GRY')
    const planId = await plan(WS, productId, 48)
    const box = await inBusiness(WS, () => svc.openBox(planId, {}, marco))
    expect(await inBusiness(OTHER_WS, () => svc.listBoxes(planId).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.openBox(planId, {}, anna).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.changeBox(planId, box.id, { version: 1, scan: { code: 'GRY' } }, anna).catch((e) => e.code))).toBe('NOT_FOUND')
    expect((await inBusiness(WS, () => svc.listBoxes(planId))).boxes.map((b) => [b.id, b.version, b.units])).toEqual([[box.id, 1, 0]])
  })

  it('two changes of one box with the same version at once: one wins, the other 409 "Changed by someone else"', async () => {
    const productId = await product(WS, 'GRY')
    const planId = await plan(WS, productId, 48)
    const box = await inBusiness(WS, () => svc.openBox(planId, {}, marco))
    const results = await Promise.allSettled([
      inBusiness(WS, () => svc.changeBox(planId, box.id, { version: 1, scan: { code: 'GRY', units: 3 } }, marco)),
      inBusiness(WS, () => svc.changeBox(planId, box.id, { version: 1, scan: { code: 'GRY', units: 5 } }, marco)),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toMatchObject({ code: 'CONFLICT', httpStatus: 409 })
    expect(lost.reason.message).toMatch(/^Changed by someone else: box 1 is now at version 2/)
    const [row] = await q(`SELECT version, contents FROM "FbaPackedBox" WHERE id = $1`, [box.id])
    expect(row.version).toBe(2)
    expect([3, 5]).toContain(row.contents[0].units)
  })

  it('two packers scanning the last units into two boxes at once never pass the plan\'s units', async () => {
    const productId = await product(WS, 'GRY')
    const planId = await plan(WS, productId, 10)
    const one = await inBusiness(WS, () => svc.openBox(planId, {}, marco))
    const two = await inBusiness(WS, () => svc.openBox(planId, {}, anna))
    const results = await Promise.allSettled([
      inBusiness(WS, () => svc.changeBox(planId, one.id, { version: 1, scan: { code: 'GRY', units: 6 } }, marco)),
      inBusiness(WS, () => svc.changeBox(planId, two.id, { version: 1, scan: { code: 'GRY', units: 6 } }, anna)),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'REFUSED' })
    const [sum] = await q(`SELECT coalesce(sum((c->>'units')::int), 0)::int AS units FROM "FbaPackedBox" b, jsonb_array_elements(b.contents) c WHERE b."planId" = $1`, [planId])
    expect(sum.units).toBe(6)
  })
})
