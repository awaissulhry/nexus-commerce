/**
 * FBA v3 FB-13 — the exception columns and a person's fix on a REAL PostgreSQL through the workspace-scoped client:
 * the migration adds exactly the columns schema.prisma holds ("exceptions" defaults to []), a card's exceptions are
 * never listed by another business (row-level security), and two people picking a fix on the same card at once: one
 * wins, the other gets 409 with the server's sentence (the row lock + version check).
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fbaExceptionsFor } from '@nexus/shared/fba-exceptions'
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
const OTHER_WS = `fex-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const anna = { actor: 'anna@example.test', userId: null, isOwner: false }
const marco = { actor: 'marco@example.test', userId: null, isOwner: false }

describe.skipIf(!serverUrl)(`FBA exceptions on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./exceptions.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const exceptions = fbaExceptionsFor({
    checks: [], noFnsku: [], noCasePack: ['FEX-A'], weightUnverified: [], hazmat: [], prep: { amazon: [], unset: [] }, stuckInbound: [],
    market: { termsAccepted: true, palletConfirmed: true, boxContentMode: 'API', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
    carrier: { partnered: true }, placement: { shipments: 1, max: 2 }, workingDay: { ok: true }, now: new Date().toISOString(),
  }).filter((e) => e.code === 'NO_CASE_PACK')
  const card = async (workspaceId: string) => {
    const id = randomUUID()
    await q(`INSERT INTO "FbaAutomationProposal" (id, "workspaceId", "ruleId", market, "fromLocationId", "runDay", lines, units, skus, "expiresAt", "updatedAt", "exceptionCode", exceptions, "exceptionAt")
      VALUES ($1,$2,$3,'IT','loc-1',CURRENT_DATE,$4,24,1,now() + interval '1 day',now(),'NO_CASE_PACK',$5,now())`,
    [id, workspaceId, randomUUID(), JSON.stringify([{ productId: 'p-a', sku: 'FEX-A', cases: [], looseUnits: 24, units: 24, snapshotId: null, skipped: false, proposedUnits: 24 }]), JSON.stringify(exceptions)])
    return id
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    svc = await import('./exceptions.service.js')
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('the migration adds exactly the four columns the database has; exceptions defaults to [] and the code to null', async () => {
    const migration = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214j_fba_exceptions/migration.sql', import.meta.url), 'utf8')
    const added = [...migration.matchAll(/ADD COLUMN\s+"(\w+)"/g)].map((m) => m[1]).sort()
    expect(added).toEqual(['exceptionAt', 'exceptionCode', 'exceptionDecision', 'exceptions'])
    const columns = await q(`SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'FbaAutomationProposal' AND column_name = ANY($1) ORDER BY column_name`, [added])
    expect(columns).toEqual([
      { column_name: 'exceptionAt', is_nullable: 'YES', column_default: null },
      { column_name: 'exceptionCode', is_nullable: 'YES', column_default: null },
      { column_name: 'exceptionDecision', is_nullable: 'YES', column_default: null },
      { column_name: 'exceptions', is_nullable: 'NO', column_default: "'[]'::jsonb" },
    ])
    const id = randomUUID()
    await q(`INSERT INTO "FbaAutomationProposal" (id, "workspaceId", "ruleId", market, "fromLocationId", "runDay", "expiresAt", "updatedAt") VALUES ($1,$2,'r','IT','l',CURRENT_DATE,now(),now())`, [id, WS])
    expect(await q('SELECT exceptions, "exceptionCode" FROM "FbaAutomationProposal" WHERE id = $1', [id])).toEqual([{ exceptions: [], exceptionCode: null }])
    await q('DELETE FROM "FbaAutomationProposal" WHERE id = $1', [id])
  })

  it('a card\'s exceptions are listed in its business only (row-level security)', async () => {
    const id = await card(WS)
    expect((await inBusiness(WS, () => svc.listExceptions({}))).exceptions.map((c) => [c.proposalId, c.code])).toEqual([[id, 'NO_CASE_PACK']])
    expect((await inBusiness(OTHER_WS, () => svc.listExceptions({}))).exceptions).toEqual([])
    expect((await inBusiness(OTHER_WS, () => svc.readException(id)).catch((e) => e)).code).toBe('NOT_FOUND')
    await q('DELETE FROM "FbaAutomationProposal" WHERE id = $1', [id])
  })

  it('two picks on the same card at once: one wins, the other is 409 "Decided by someone else"', async () => {
    const id = await card(WS)
    const { version } = (await inBusiness(WS, () => svc.readException(id))).card
    const pick = (who: typeof anna) => inBusiness(WS, () => svc.decideException(id, { code: 'NO_CASE_PACK', fixId: 'SEND_LOOSE', version }, who)).then((a) => a.decision.by, (e) => e)
    const answers = await Promise.all([pick(anna), pick(marco)])
    const won = answers.filter((a) => typeof a === 'string')
    const lost = answers.filter((a) => typeof a !== 'string') as Array<{ code: string; message: string }>
    expect(won).toHaveLength(1)
    expect(lost).toEqual([expect.objectContaining({ code: 'CONFLICT', message: expect.stringContaining(`Decided by someone else: ${won[0]} picked "Send loose this time"`) })])
    const [row] = await q('SELECT "exceptionDecision" FROM "FbaAutomationProposal" WHERE id = $1', [id])
    expect(row.exceptionDecision).toMatchObject({ fixId: 'SEND_LOOSE', by: won[0] })
  })
})
