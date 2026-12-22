import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * What happens in a department, said after it was made (POST /production/departments/:id/work), on the local stack with the app's real
 * routes: refused by name while a basket stands in it, while an open work order or a released route passes it with the old kind and
 * while a labour rate is kept for it; once nothing does, the department, its default operation and the draft routes take the new kind,
 * a plant without a work centre of that kind gets one, and a route may end in a department that packs. The seeded plants, baskets and
 * products; every name is made up. Run with `node scripts/factory/run-pg-tests.mjs production/departments/work`.
 */

let h: Harness
let app: FastifyInstance

const NS = 'department-work'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const jacket = idOf('product:style:JKT-01')
const draft = idOf('product:revision:JKT-01:1')
const wo1 = idOf('production:work-order:WO-0001')
const department = (number: number): string => idOf(`product:department:${number}`)

const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: idOf('actor'), grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }) as unknown as SessionContext
const SESSIONS: Record<string, SessionContext> = {
  manager: office(['production.departments.manage', 'workorders.view', 'product.styles.view', 'product.routing.view', 'product.routing.manage']),
  reader: office(['workorders.view']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only time or another module reaches). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `dw-${run}-${++keys}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const departmentOf = async (id: string): Promise<Json> => (await ok('manager', 'GET', '/production/departments')).departments.find((row: Json) => row.id === id)
const say = async (id: string, work: string) => call('manager', 'POST', `/production/departments/${id}/work`, { version: (await departmentOf(id)).version, work })
/** The refusal of `say`: its code and its words. */
async function refusedWork(id: string, work: string): Promise<{ code: string; message: string }> {
  const response = await say(id, work)
  expect(response.statusCode, response.body).toBe(409)
  const error = response.json().error as Json
  return { code: String(error.issues[0].path).slice('refusal/'.length), message: error.message }
}

let checking: Json

beforeAll(async () => {
  h = await startHarness('department_work')
  await seedCore({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedProduct({ db: h.database, namespace: NS })
  await seedAndon({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  checking = (await ok('manager', 'POST', '/production/departments', { name: 'Final check' }, 201)).department
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('what happens in a department, said later', () => {
  it('is refused while baskets stand in it, by their numbers', async () => {
    // The seeded work order's steps are put in the new department (its released route is frozen for the app).
    await replica(`UPDATE "RoutingOperation" ro SET "departmentId" = $1 FROM "WorkOrder" wo WHERE wo.id = $2 AND ro."revisionId" = wo."styleRevisionId"`, [checking.id, wo1])
    const refused = await refusedWork(checking.id, 'CHECK')
    expect(refused.code).toBe('WORK_BASKETS')
    expect(refused.message).toMatch(/B-\w+/)
    expect(await departmentOf(checking.id)).toMatchObject({ workCentreKind: 'ASSEMBLY', floorReady: false, version: checking.version })
  })

  it('is refused while an open work order passes it, then while a released route does, then while a rate is kept for it', async () => {
    const [order] = await admin<{ number: string; status: string }>('SELECT number, status::text AS status FROM "WorkOrder" WHERE id = $1', [wo1])
    await replica(`UPDATE "Bundle" SET status = 'VOID' WHERE "workOrderId" = $1`, [wo1])
    expect(await refusedWork(checking.id, 'CHECK')).toMatchObject({ code: 'WORK_ORDERS', message: expect.stringContaining(order!.number) })

    const [style] = await admin<{ code: string }>('SELECT s.code FROM "WorkOrder" wo JOIN "StyleRevision" r ON r.id = wo."styleRevisionId" JOIN "Style" s ON s.id = r."styleId" WHERE wo.id = $1', [wo1])
    await replica(`UPDATE "WorkOrder" SET status = 'CANCELLED' WHERE "styleRevisionId" = (SELECT "styleRevisionId" FROM "WorkOrder" WHERE id = $1)`, [wo1])
    expect(await refusedWork(checking.id, 'CHECK')).toMatchObject({ code: 'WORK_ROUTES', message: expect.stringContaining(style!.code) })

    await replica(`UPDATE "RoutingOperation" SET "departmentId" = NULL WHERE "departmentId" = $1`, [checking.id])
    const rate = newId()
    await admin(`INSERT INTO "LabourRate" (id, "tenantId", "workCentreKind", "departmentId", "costPerMinute", currency, "validFrom") VALUES ($1, $2, 'ASSEMBLY', $3, 0.5, 'EUR', '2026-01-01')`, [rate, tenant, checking.id])
    expect((await refusedWork(checking.id, 'CHECK')).code).toBe('WORK_RATES')
    await replica(`UPDATE "LabourRate" SET status = 'ARCHIVED' WHERE id = $1`, [rate])
  })

  it('then changes: the department, its default operation and the draft routes; a plant without such a work centre gets one', async () => {
    await admin(`UPDATE "RoutingOperation" SET "departmentId" = $1, "workCentreKind" = 'ASSEMBLY' WHERE "revisionId" = $2 AND "workCentreKind" = 'INSPECTION'`, [checking.id, draft])
    await replica(`UPDATE "WorkCentre" SET status = 'ARCHIVED' WHERE kind = 'INSPECTION' AND "siteId" = $1`, [idOf('site:A1')])
    const before = await ok('manager', 'GET', `/product/styles/${jacket}/revisions/${draft}/routing`)
    expect(before.routing.rules.warnings).toEqual(['NO_QUALITY'])

    const response = await say(checking.id, 'CHECK')
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().department).toMatchObject({ id: checking.id, number: checking.number, workCentreKind: 'INSPECTION', floorReady: true, version: checking.version + 1 })
    expect(await admin(`SELECT "workCentreKind"::text AS kind FROM "Operation" WHERE "departmentId" = $1 AND "departmentDefault"`, [checking.id])).toEqual([{ kind: 'INSPECTION' }])
    const after = await ok('manager', 'GET', `/product/styles/${jacket}/revisions/${draft}/routing`)
    expect(after.routing.rules.warnings).toEqual([])
    expect(after.routing.revision.version).toBe(before.routing.revision.version + 1)
    // The old QC is archived and keeps its code: the new one is QC-2.
    expect(await admin(`SELECT code FROM "WorkCentre" WHERE kind = 'INSPECTION' AND status = 'ACTIVE' AND "siteId" = $1`, [idOf('site:A1')])).toEqual([{ code: 'QC-2' }])
    expect(await admin(`SELECT payload->>'change' AS change FROM "OutboxEvent" WHERE type = 'production.department_changed' AND subject = $1 ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [checking.id])).toEqual([{ change: 'WORK_CHANGED' }])
    const audited = await admin<{ recordType: string }>(`SELECT DISTINCT "recordType" FROM "AuditLog" WHERE action IN ('production.departments.work', 'product.operations.update', 'org.createWorkCentre') ORDER BY "recordType"`)
    expect(audited.map((row) => row.recordType)).toEqual(expect.arrayContaining(['Department', 'Operation', 'RoutingOperation', 'StyleRevision', 'WorkCentre']))
    // Said again: nothing changes.
    expect((await say(checking.id, 'CHECK')).json().department.version).toBe(checking.version + 1)
  })

  it('lets a route end in a department that packs, and in no other', async () => {
    const boxes = (await ok('manager', 'POST', '/production/departments', { name: 'Boxing' }, 201)).department
    const url = `/product/styles/${jacket}/revisions/${draft}/routing`
    const save = async () => {
      const { routing } = await ok('manager', 'GET', url)
      return call('manager', 'PUT', `${url}/steps`, { version: routing.revision.version, steps: [...routing.steps.map((step: Json) => ({ stepId: step.id, departmentId: step.department.id })), { departmentId: boxes.id }] })
    }
    const refused = await save()
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error.issues.map((issue: Json) => issue.path)).toContain('refusal/LAST_NOT_PACKING')
    expect((await say(boxes.id, 'PACKING')).statusCode).toBe(200)
    const saved = await save()
    expect(saved.statusCode, saved.body).toBe(200)
    expect(saved.json().routing.rules).toEqual({ errors: [], warnings: [] })
  })

  it('stays in a ready department and in a closed one; a stale version and a person without the right are refused', async () => {
    expect((await refusedWork(department(5), 'SEWING')).code).toBe('WORK_READY')
    const plain = (await ok('manager', 'POST', '/production/departments', { name: 'Store room' }, 201)).department
    const closed = (await ok('manager', 'POST', `/production/departments/${plain.id}/close`, { version: plain.version })).department
    expect((await refusedWork(plain.id, 'PACKING')).code).toBe('WORK_CLOSED')
    await ok('manager', 'POST', `/production/departments/${plain.id}/open`, { version: closed.version })
    expect((await call('manager', 'POST', `/production/departments/${plain.id}/work`, { version: 1, work: 'PACKING' })).statusCode).toBe(409)
    expect((await call('reader', 'POST', `/production/departments/${plain.id}/work`, { version: 1, work: 'PACKING' })).statusCode).toBe(403)
  })
})
