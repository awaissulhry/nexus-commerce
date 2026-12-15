/**
 * FBA v3 FB-19 — the claim draft on a REAL PostgreSQL through the workspace-scoped client:
 *   - the migration creates exactly the columns schema.prisma holds; its CHECKs refuse a status, reason or value basis the
 *     code never writes, FILED / REJECTED without the case id, RESOLVED without a time, and a negative amount;
 *   - another business never reads, drafts, changes or files a business's claim (row-level security);
 *   - two first "Draft the claim" presses at once: one claim; two changes with the same version: one wins, the other
 *     409 "Changed by someone else".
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
const OTHER_WS = `fic-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const anna = { actor: 'anna@example.test', userId: 'u-anna' }
const marco = { actor: 'marco@example.test', userId: 'u-marco' }
const MIGRATION = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214o_fba_inbound_claims/migration.sql', import.meta.url), 'utf8')

describe.skipIf(!serverUrl)(`FBA inbound claims on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./claims.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  /** A shipment of a plan that left, Amazon received 48 of 52. */
  const shortShipment = async (workspaceId: string) => {
    const productId = randomUUID()
    const planId = randomUUID()
    const shipmentId = randomUUID()
    const confirmation = `FBA15${randomUUID().slice(0, 7).toUpperCase()}`
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1, $2, $3, $3, 10, now())`, [productId, workspaceId, `BLK-${productId.slice(0, 6)}`])
    await q(`INSERT INTO "FbaInboundPlanV2" (id, "workspaceId", name, status, "updatedAt") VALUES ($1, $2, 'IT restock 12-15', 'SHIPPED', now())`, [planId, workspaceId])
    await q(`INSERT INTO "FBAShipment" (id, "workspaceId", "shipmentId", "destinationFC", status, "planRowId", "shippedAt", "updatedAt") VALUES ($1, $2, $3, 'MXP5', 'RECEIVING', $4, now(), now())`, [shipmentId, workspaceId, confirmation, planId])
    await q(`INSERT INTO "FBAShipmentItem" (id, "workspaceId", "shipmentId", "productId", "quantitySent", "quantityReceived") VALUES ($1, $2, $3, $4, 52, 48)`, [randomUUID(), workspaceId, shipmentId, productId])
    return { shipmentId, planId }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 6 })
    svc = await import('./claims.service.js')
    // The test database is built from schema.prisma, which has no CHECKs: add the migration's own.
    for (const line of MIGRATION.split('\n').filter((l) => /^ALTER TABLE "FbaInboundClaim" ADD CONSTRAINT "\w+_check" CHECK/.test(l))) await q(line)
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('the migration creates exactly the schema\'s columns; its CHECKs refuse what the code never writes', async () => {
    const created = MIGRATION.slice(MIGRATION.indexOf('CREATE TABLE "FbaInboundClaim"'), MIGRATION.indexOf('CONSTRAINT "FbaInboundClaim_pkey"'))
    const migrated = [...created.matchAll(/^\s+"(\w+)"/gm)].map((m) => m[1]).sort()
    const live = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'FbaInboundClaim'`)).map((r) => r.column_name).sort()
    expect(migrated).toEqual(live)
    const insert = (cols: string, values: unknown[]) =>
      q(`INSERT INTO "FbaInboundClaim" (id, "workspaceId", "planId", "shipmentId", "shipmentConfirmationId", "createdBy", "updatedAt"${cols}) VALUES ($1, $2, 'p', $3, 'FBA15X', 'anna', now()${values.map((_, i) => `, $${i + 4}`).join('')})`, [randomUUID(), WS, randomUUID(), ...values])
    await expect(insert(', status', ['LOST'])).rejects.toThrow(/FbaInboundClaim_status_check/)
    await expect(insert(', reason', ['BAD_LUCK'])).rejects.toThrow(/FbaInboundClaim_reason_check/)
    await expect(insert(', "valueBasis"', ['GUESS'])).rejects.toThrow(/FbaInboundClaim_value_basis_check/)
    await expect(insert(', "expectedCents"', [-1])).rejects.toThrow(/FbaInboundClaim_numbers_check/)
    await expect(insert(', status', ['FILED'])).rejects.toThrow(/FbaInboundClaim_filed_check/)
    await expect(insert(', status, "caseId", "filedAt"', ['REJECTED', '17234567890', new Date()])).rejects.toThrow(/FbaInboundClaim_resolved_check/)
    await expect(insert(', status, "resolvedAt"', ['RESOLVED', new Date()])).resolves.toBeDefined()
    await expect(insert(', status, "caseId", "filedAt"', ['FILED', '17234567890', new Date()])).resolves.toBeDefined()
  })

  it('another business never reads, drafts, changes or files a business\'s claim', async () => {
    const { shipmentId } = await shortShipment(WS)
    const { claim } = await inBusiness(WS, () => svc.draftClaim(shipmentId, {}, anna))
    expect(await inBusiness(OTHER_WS, () => svc.reconcileShipment(shipmentId).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.draftClaim(shipmentId, {}, marco).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.readClaim(claim.id).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.changeClaim(claim.id, { version: 1, note: 'x' }, marco).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(OTHER_WS, () => svc.fileClaim(claim.id, { version: 1, caseId: '17234567890' }, marco).catch((e) => e.code))).toBe('NOT_FOUND')
    expect(await inBusiness(WS, () => svc.readClaim(claim.id))).toMatchObject({ version: 1, status: 'DRAFT', note: null, caseId: null, unitsMissing: 4 })
  })

  it('two first drafts at once make one claim; two changes with the same version: one wins, the other 409', async () => {
    const { shipmentId } = await shortShipment(WS)
    const drafts = await Promise.allSettled([
      inBusiness(WS, () => svc.draftClaim(shipmentId, {}, anna)),
      inBusiness(WS, () => svc.draftClaim(shipmentId, {}, marco)),
    ])
    const made = drafts.filter((r) => r.status === 'fulfilled').map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof svc.draftClaim>>>).value)
    expect(made.length).toBeGreaterThan(0)
    expect(new Set(made.map((m) => m.claim.id)).size).toBe(1)
    expect((await q(`SELECT count(*)::int AS n FROM "FbaInboundClaim" WHERE "shipmentId" = $1`, [shipmentId]))[0].n).toBe(1)
    const id = made[0]!.claim.id
    const [{ version }] = await q(`SELECT version FROM "FbaInboundClaim" WHERE id = $1`, [id])
    const changes = await Promise.allSettled([
      inBusiness(WS, () => svc.changeClaim(id, { version, note: 'anna' }, anna)),
      inBusiness(WS, () => svc.changeClaim(id, { version, note: 'marco' }, marco)),
    ])
    expect(changes.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const lost = changes.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toMatchObject({ code: 'CONFLICT', httpStatus: 409 })
    expect(lost.reason.message).toMatch(/^Changed by someone else: the claim is now at version/)
  })
})
