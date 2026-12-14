/**
 * FBA v3 FB-11 — the limits and the decision record on a REAL PostgreSQL through the workspace-scoped client:
 * a business's limits are its own (another business still reads the defaults), a decision written in one business is
 * never read by another (row-level security), and the migration's CHECKs refuse a level or verdict the code never writes
 * while admitting AUTO on the rule (the widened CHECK).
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
const OTHER_WS = `fal-other-${randomUUID().slice(0, 8)}`
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const owner = { actor: 'owner@example.test', userId: null, isOwner: true }
const staff = { actor: 'staff@example.test', userId: null, isOwner: false }

describe.skipIf(!serverUrl)(`FBA auto limits on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./auto-limits.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  let ruleId = ''

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    svc = await import('./auto-limits.service.js')
    // The test database is built from schema.prisma, which has no CHECKs: add the migrations' own CHECK lines.
    const sibling = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214c_fba_automation/migration.sql', import.meta.url), 'utf8')
    for (const line of sibling.split('\n').filter((l) => /^ALTER TABLE "FbaAutomationRule" ADD CONSTRAINT "FbaAutomationRule_level_check"/.test(l))) await q(line)
    const migration = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261214h_fba_auto_limits/migration.sql', import.meta.url), 'utf8')
    for (const line of migration.split('\n').filter((l) => /^ALTER TABLE "(FbaSendDecision|FbaAutomationRule|FbaAutomationRun)" (ADD|DROP) CONSTRAINT/.test(l))) await q(line)
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
    ruleId = randomUUID()
    await q(`INSERT INTO "FbaAutomationRule" (id, "workspaceId", name, market, trigger, "createdBy", "updatedAt") VALUES ($1,$2,'FAL rule','IT','{}','test',now())`, [ruleId, WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('limits: one business saves its own; another business still reads the defaults', async () => {
    expect((await inBusiness(WS, () => svc.readLimits())).source).toBe('DEFAULTS')
    const saved = await inBusiness(WS, () => svc.saveLimits({ sendEurCents: 30_000, skuUnits: 80 }, owner))
    expect(saved).toMatchObject({ source: 'BUSINESS', limits: { sendEurCents: 30_000, skuUnits: 80, monthEurCents: 150_000 } })
    const other = await inBusiness(OTHER_WS, () => svc.readLimits())
    expect(other).toMatchObject({ source: 'DEFAULTS', limits: { sendEurCents: 25_000, skuUnits: 120 } })
    // Staff may lower in the other business, never raise a € limit there either.
    await inBusiness(OTHER_WS, () => svc.saveLimits({ sendEurCents: 20_000 }, staff))
    expect((await inBusiness(OTHER_WS, () => svc.saveLimits({ sendEurCents: 20_001 }, staff)).catch((e) => e)).code).toBe('FORBIDDEN')
    expect((await inBusiness(WS, () => svc.readLimits())).limits.sendEurCents).toBe(30_000)
  })

  it('decisions: written in one business, never read by another (row-level security)', async () => {
    const { data } = svc.decisionRow({
      runId: null, proposalId: 'p-1', ruleId, level: 'PROPOSE', send: { units: 10, skus: [{ sku: 'X', units: 10, ownDaysAfter: null }] },
      limits: (await inBusiness(WS, () => svc.businessLimits())), monthToDateCents: 0, facts: { dataAgeHours: 1 }, decidedBy: 'auto', now: new Date(),
    })
    await inBusiness(WS, () => database.client.fbaSendDecision.create({ data }))
    expect((await inBusiness(WS, () => svc.listDecisions({}))).decisions).toEqual([expect.objectContaining({ proposalId: 'p-1', verdict: 'NEEDS_PERSON', ruleName: 'FAL rule' })])
    expect((await inBusiness(OTHER_WS, () => svc.listDecisions({}))).decisions).toEqual([])
    expect(await inBusiness(OTHER_WS, () => database.client.fbaSendDecision.count())).toBe(0)
    expect(await q('SELECT "workspaceId" FROM "FbaSendDecision"')).toEqual([{ workspaceId: WS }])
  })

  it('the CHECKs: AUTO is a rule level now; a decision level or verdict the code never writes is refused', async () => {
    await q(`UPDATE "FbaAutomationRule" SET level = 'AUTO' WHERE id = $1`, [ruleId])
    await expect(q(`UPDATE "FbaAutomationRule" SET level = 'SEND' WHERE id = $1`, [ruleId])).rejects.toThrow(/FbaAutomationRule_level_check/)
    const base = `INSERT INTO "FbaSendDecision" (id, "workspaceId", "ruleId", level, verdict, "decidedBy") VALUES ($1,$2,$3,$4,$5,'auto')`
    await expect(q(base, [randomUUID(), WS, ruleId, 'OBSERVE', 'PASS'])).rejects.toThrow(/FbaSendDecision_level_check/)
    await expect(q(base, [randomUUID(), WS, ruleId, 'AUTO', 'MAYBE'])).rejects.toThrow(/FbaSendDecision_verdict_check/)
  })
})
