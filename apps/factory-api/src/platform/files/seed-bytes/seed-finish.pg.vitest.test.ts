import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { seedUuid, type SeedContext } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { recheck } from '../../approvals/engine'
import { TASK_COLUMNS, type TaskRow } from '../../approvals/store'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
import { systemContext } from '../../outbox/system'
import { reaskSeedApprovals } from './seed-finish'

/**
 * FR-14 (R4 row C): the seeded approval requests asked again with the app's own fingerprint. A throwaway PostgreSQL 17 from the
 * migrations (the runtime login: row-level security and the …_approvals_w2b_guards triggers are real), EVERY seed file in name order
 * as the seed CLI runs them. The harness's seed itself runs no step: PO2's request stays as the seed wrote it (a made-up fingerprint,
 * "changed since it was asked"); seed-finish.ts reaskSeedApprovals — run by `npm run seed:finish` on a practice copy only — takes each
 * such request back as the system and asks again (askApproval): every PENDING request then re-checks CURRENT, and a second run changes
 * nothing. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/files/seed-bytes/seed-finish`.
 */

let h: Harness

const NS = 'fr14-seed-finish'
const key = (name: string): string => seedUuid(NS, name)
const firstId = (name: string): string => `00000000${key(name).slice(8)}`
const T = { tenant: key('tenant'), po2Request: firstId('approvals:task:PO2') }
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed/', import.meta.url))

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const system = () => callerFor(h.database, systemContext(T.tenant, newId()))
const pendingTasks = (): Promise<TaskRow[]> => system().withClient((client) => client.approvalTask.findMany({ where: { status: 'PENDING' }, select: TASK_COLUMNS, orderBy: { id: 'asc' } }))
const states = async (): Promise<string[]> => Promise.all((await pendingTasks()).map(async (task) => `${task.kind}:${(await system().withClient((client) => recheck(client, task))).state}`))
const everyTask = () => admin(`SELECT id, kind::text, status::text, version, fingerprint, "requestedById", "approverRoleId", "withdrawnById" FROM "ApprovalTask" WHERE "tenantId" = $1 ORDER BY id`, [T.tenant])

beforeAll(async () => {
  h = await startHarness('fr14_seed_finish')
  h.clock.set(new Date())
  const context: SeedContext = { db: h.database, namespace: NS }
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(`${SEED_DIR}${file}`).href)) as { seed: (context: SeedContext) => Promise<unknown> }
    await module.seed(context)
  }
}, 600_000)

afterAll(async () => {
  await h?.close()
})

describe('FR-14: the seeded approval requests, asked again with the app\'s fingerprint', () => {
  it('the seed itself runs no step: PO2\'s request is PENDING as the seed wrote it, and the app calls it changed since it was asked', async () => {
    const [po2] = await admin(`SELECT status::text, kind::text FROM "ApprovalTask" WHERE id = $1`, [T.po2Request])
    expect(po2).toEqual({ status: 'PENDING', kind: 'PURCHASE_ORDER' })
    expect(await states()).toContain('PURCHASE_ORDER:CHANGED')
  })

  it('every PENDING request is then CURRENT; PO2\'s first request is taken back by the system, its new one asks the same of the same people', async () => {
    const [before] = await admin(`SELECT "recordId", "requestedById", "approverRoleId", "requireStepUp" FROM "ApprovalTask" WHERE id = $1`, [T.po2Request])
    const [words] = await admin(`SELECT words FROM "ApprovalEvent" WHERE "taskId" = $1 AND action = 'REQUESTED'`, [T.po2Request])
    const outcome = await reaskSeedApprovals(system())
    expect(outcome.left).toEqual([])
    expect(outcome.askedAgain.map((row) => row.from)).toContain(T.po2Request)
    expect((await states()).every((state) => state.endsWith(':CURRENT'))).toBe(true)

    const [first] = await admin(`SELECT status::text, "withdrawnById", "withdrawnAt" IS NOT NULL AS taken FROM "ApprovalTask" WHERE id = $1`, [T.po2Request])
    expect(first).toEqual({ status: 'WITHDRAWN', withdrawnById: null, taken: true })
    const askedId = outcome.askedAgain.find((row) => row.from === T.po2Request)!.to
    const [again] = await admin(`SELECT status::text, kind::text, "recordId", "requestedById", "approverRoleId", "requireStepUp" FROM "ApprovalTask" WHERE id = $1`, [askedId])
    expect(again).toEqual({ status: 'PENDING', kind: 'PURCHASE_ORDER', ...before })
    const [asked] = await admin(`SELECT words, "byId" FROM "ApprovalEvent" WHERE "taskId" = $1 AND action = 'REQUESTED'`, [askedId])
    expect(asked).toEqual({ words: words!.words, byId: before!.requestedById })
    // The purchase order is untouched by the withdrawal (it is a DRAFT, waiting for nobody's yes).
    const [order] = await admin(`SELECT status::text FROM "PurchaseOrder" WHERE id = $1`, [before!.recordId])
    expect(order).toEqual({ status: 'DRAFT' })
  })

  it('a second run changes nothing: every request as it was', async () => {
    const start = await everyTask()
    const outcome = await reaskSeedApprovals(system())
    expect([outcome.askedAgain, outcome.withdrawn, outcome.left]).toEqual([[], [], []])
    expect(outcome.current).toBe((await pendingTasks()).length)
    expect(await everyTask()).toEqual(start)
  })
})
