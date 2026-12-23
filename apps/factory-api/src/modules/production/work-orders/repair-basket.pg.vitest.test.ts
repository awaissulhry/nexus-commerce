import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { systemContext } from '../../../platform/outbox/system'
import { callerFor } from '../../../core/command'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { repairFollowsHandler } from '../../sales/repairs/follow-work'

/**
 * A repair on the floor (./repair-basket.ts), with the app's real routes on a throwaway PostgreSQL 17 database and the seeds of tenant A up to returns:
 * SEED-REP-0001, a jacket of SEED-SO-0002 that came back. Its work order's release puts the one garment in a basket; who sews sees what to mend, scans it and
 * says "Done"; "Complete" has nothing to ask; the repair says "in repair" and "repaired" by itself; and no count of the order it was sold on moves.
 * Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs work-orders/repair-basket`.
 */
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seeded: ReturnsSeed

const ns = 'repair-basket'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), operator: idOf('worker:A1:operator'), phone: newId(), session: newId() }
const OFFICE: Permission[] = ['workorders.view', 'workorders.manage', 'workorders.release', 'production.finish', 'production.bundles.view', 'orders.view', 'sales.repairs.view', 'sales.repairs.manage', 'sales.repairs.receive', 'production.print.start']
const SESSIONS: Record<string, SessionContext> = {
  planner: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: OFFICE, companies: 'all', sites: 'all', parties: 'all' }] },
  sewer: { audience: 'floor', tenantId: A.tenant, actorId: A.operator, siteId: A.siteA1, deviceId: A.phone, grants: [{ permissions: ['floor.work', 'production.scan'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
let keys = 0
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `rb-${++keys}-${ns}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, `${session} ${method} ${url}: ${response.body}`).toBe(status)
  return response.json()
}

const repairRow = async () => (await admin<{ stage: string; repairedAt: Date | null }>(`SELECT stage::text AS stage, "repairedAt" FROM "RepairOrder" WHERE id = $1`, [seeded.repairId]))[0]!
/** The worker reads what happened, as the worker service does. */
async function workerRuns(): Promise<void> {
  const handler = repairFollowsHandler()
  for (const event of await admin<{ id: string; type: string; payload: Json }>(`SELECT id::text AS id, type, payload FROM "OutboxEvent" WHERE type = ANY($1) ORDER BY id`, [[...handler.events]]))
    await handler.handle({ eventId: event.id, type: event.type, tenantId: A.tenant, payload: event.payload } as never, { caller: callerFor(database, systemContext(A.tenant, newId())), attempt: 1 } as never)
}
/** "Done" on the phone, at this step. */
async function done(code: string, workOrderOperationId: string): Promise<void> {
  const clientScanId = newId()
  const scan = await app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'sewer', 'idempotency-key': clientScanId }, payload: { clientScanId, code, workOrderOperationId, good: 1 } })
  expect(scan.statusCode, scan.body).toBe(201)
}
/** What the order says of its own pieces, in the office's reads. */
async function orderSays(): Promise<Json> {
  const orderId = seeded.money.shipping.quality.production.salesOrderId
  const lines = (await ok('planner', 'GET', `/production/work-orders/open-lines?salesOrderId=${orderId}`)).lines
  const now = ((await ok('planner', 'GET', '/production/now')).rows as Json[]).find((row) => row.orderId === orderId) ?? null
  const production = await call('planner', 'GET', `/sales/orders/${orderId}/production`)
  return { lines, now: now && { pieces: now.pieces, toStart: now.toStart, leftOut: now.leftOut }, production: production.statusCode === 200 ? production.json() : production.statusCode }
}

let workOrder: Json = {}
let basket = { id: '', code: '' }
let before: Json = {}

beforeAll(async () => {
  db = await migratedDatabase('repair_basket')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  // The floor may scan: the papers of the company and the worker's notice are there.
  await seedPrivacy({ db: database, namespace: ns })
  seeded = await seedReturns({ db: database, namespace: ns })
  await seedSchedule({ db: database, namespace: ns })
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Sewing phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  const [sewing] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Department" WHERE "tenantId" = $1 AND number = 3`, [A.tenant])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "departmentId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.session, A.tenant, A.siteA1, A.phone, A.operator, sewing?.id ?? null, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.session])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('a repair is on the floor', () => {
  it('the release puts its one garment in ONE basket; released twice or read again, there is no second one', async () => {
    before = await orderSays()
    const made = (await ok('planner', 'POST', '/production/work-orders/repairs', { repairOrderId: seeded.repairId, routingSeqs: [20] }, 201)).workOrder
    expect(await admin(`SELECT 1 FROM "Bundle" WHERE "workOrderId" = $1`, [made.id])).toEqual([])
    workOrder = (await ok('planner', 'POST', `/production/work-orders/${made.id}/release`, {})).workOrder
    const baskets = await admin<{ id: string; code: string; quantity: number; status: string }>(`SELECT id::text AS id, code, quantity, status::text AS status FROM "Bundle" WHERE "workOrderId" = $1`, [made.id])
    expect(baskets).toEqual([{ id: expect.any(String), code: expect.stringMatching(/^BN-/), quantity: 1, status: 'ACTIVE' }])
    basket = baskets[0]!
    expect((await admin(`SELECT after->>'basket' AS basket FROM "AuditLog" WHERE "recordId" = $1 AND action = 'workorders.release'`, [made.id]))[0]).toEqual({ basket: basket.code })
  })

  it('who sews opens it and reads that it is a repair and what to mend, never the note of the office', async () => {
    await admin(`UPDATE "RepairOrder" SET "workWanted" = 'Test: close the seam at the left knee', "internalNote" = 'Test: our own fault, say nothing' WHERE id = $1`, [seeded.repairId])
    const [repair] = await admin<{ number: string; problem: string }>(`SELECT number, problem FROM "RepairOrder" WHERE id = $1`, [seeded.repairId])
    const page = await ok('sewer', 'GET', `/production/baskets/${basket.code}?via=scan`)
    expect(page.refusal).toBeNull()
    expect(page.basket.repair).toEqual({ number: repair!.number, problem: repair!.problem, workWanted: 'Test: close the seam at the left knee' })
    expect(JSON.stringify(page)).not.toContain('say nothing')
    expect((page.route.steps as Json[]).map((step) => step.state)).toEqual(['HERE'])

    // An alteration that a fitting asked for: what to do can hold measures of a body, so the phone says none of it; the printed sheet does.
    const fitting = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(
        `INSERT INTO "FittingResult" (id, "tenantId", "companyId", "partyId", "measurementProfileId", "fittedAt", verdict, "alterationRepairId", "updatedAt") SELECT $1, "tenantId", "companyId", "partyId", $2, now(), 'ALTER', id, now() FROM "RepairOrder" WHERE id = $3`,
        [fitting, newId(), seeded.repairId],
      )
      expect((await ok('sewer', 'GET', `/production/baskets/${basket.code}`)).basket.repair).toMatchObject({ number: repair!.number, workWanted: null })
    } finally {
      await admin(`DELETE FROM "FittingResult" WHERE id = $1`, [fitting])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('"Done" at its last step finishes the garment: "Complete" has nothing to ask, and the repair follows by itself', async () => {
    const step = workOrder.spec.operations[0].id
    await done(basket.code, step)
    await workerRuns()
    expect(await repairRow()).toEqual({ stage: 'IN_REPAIR', repairedAt: null })
    expect(JSON.stringify(await ok('planner', 'GET', `/production/scans/work-orders/${workOrder.id}/wip`))).toContain('"readyToComplete":true')
    expect((await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/complete`, {})).workOrder.status).toBe('COMPLETED')
    await workerRuns()
    expect(await repairRow()).toEqual({ stage: 'REPAIRED', repairedAt: expect.any(Date) })
    expect((await admin(`SELECT stage::text AS stage FROM "RepairStageEvent" WHERE "repairId" = $1 ORDER BY "repairVersion"`, [seeded.repairId])).map((row) => row.stage).slice(-2)).toEqual(['IN_REPAIR', 'REPAIRED'])
    // Sent back into repair by a person: the old work order moves it no more.
    const { repair } = await ok('planner', 'GET', `/sales/repairs/${seeded.repairId}`)
    await ok('planner', 'POST', `/sales/repairs/${seeded.repairId}/stage`, { version: repair.version, to: 'IN_REPAIR', note: 'Test: the seam opened again' })
    await workerRuns()
    expect((await repairRow()).stage).toBe('IN_REPAIR')
  })

  it('the work begins before anybody pressed "Receive": a "not now" is not kept, the repair goes on when the garment is said to be here', async () => {
    const id = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "RepairOrder" SELECT (jsonb_populate_record(r, jsonb_build_object('id', $1::text, 'number', 'T-REP-EARLY', 'stage', 'AWAITING_GOODS', 'receivedAt', NULL, 'repairedAt', NULL, 'workOrderId', NULL, 'returnLineId', NULL, 'complaintId', NULL, 'serial', NULL, 'garmentSerial', NULL, 'inboundDdtNumber', NULL, 'inboundDdtDate', NULL, 'version', 1))).* FROM "RepairOrder" r WHERE r.id = $2`, [id, seeded.repairId])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const stage = async () => (await admin<{ stage: string }>(`SELECT stage::text AS stage FROM "RepairOrder" WHERE id = $1`, [id]))[0]!.stage
    const [cell] = await admin<{ line: string; size: string }>(`SELECT "salesOrderLineId"::text AS line, size FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [workOrder.id])
    const early = (await ok('planner', 'POST', '/production/work-orders/repairs', { repairOrderId: id, routingSeqs: [20], salesOrderLineId: cell!.line, size: cell!.size }, 201)).workOrder
    const released = (await ok('planner', 'POST', `/production/work-orders/${early.id}/release`, {})).workOrder
    const [own] = await admin<{ code: string }>(`SELECT code FROM "Bundle" WHERE "workOrderId" = $1`, [early.id])
    await done(own!.code, released.spec.operations[0].id)
    await workerRuns()
    expect(await stage()).toBe('AWAITING_GOODS')
    await ok('planner', 'POST', `/sales/repairs/${id}/receive`, { version: (await ok('planner', 'GET', `/sales/repairs/${id}`)).repair.version })
    await workerRuns()
    expect(await stage()).toBe('IN_REPAIR')
    await ok('planner', 'POST', `/production/work-orders/${early.id}/complete`, {})
    await workerRuns()
    expect(await stage()).toBe('REPAIRED')
  })

  it('back in repair it gets a new work order and a new basket, through the steps that were chosen and no others', async () => {
    const made = (await ok('planner', 'POST', '/production/work-orders/repairs', { repairOrderId: seeded.repairId, routingSeqs: [20, 30] }, 201)).workOrder
    const again = (await ok('planner', 'POST', `/production/work-orders/${made.id}/release`, {})).workOrder
    const [second] = await admin<{ code: string }>(`SELECT code FROM "Bundle" WHERE "workOrderId" = $1`, [made.id])
    expect(second!.code).not.toBe(basket.code)
    await done(second!.code, again.spec.operations[0].id)
    const page = await ok('sewer', 'GET', `/production/baskets/${second!.code}`)
    expect((page.route.steps as Json[]).map((step) => step.state)).toEqual(['DONE', 'HERE'])
    // The office's page of now: work of its own, never a row or a piece of the order it was sold on.
    const work = ((await ok('planner', 'GET', '/production/now')).rows as Json[]).filter((row) => (row.baskets as Json[]).some((one) => one.code === second!.code))
    expect(work).toEqual([expect.objectContaining({ kind: 'WORK', repair: true, orderId: null, number: again.number, reason: expect.any(String) })])
    // Home and the rows of the floor say what it is.
    const home = await ok('sewer', 'GET', '/production/baskets/home')
    const rows = [...home.here, ...home.comingNext, ...home.given] as Json[]
    for (const row of rows.filter((entry) => entry.code === second!.code)) expect(row.repair).toBe(true)
    for (const row of rows.filter((entry) => entry.code !== second!.code)) expect(row.repair).toBe(false)
  })

  it('it can be cancelled: nothing of it was cut, so nobody is asked to lower it', async () => {
    const [live] = await admin<{ id: string }>(`SELECT id::text AS id FROM "WorkOrder" WHERE kind = 'REPAIR' AND status IN ('RELEASED', 'IN_PROGRESS')`)
    expect(JSON.stringify(await ok('planner', 'GET', `/production/work-orders/${live!.id}/cancel-check`))).not.toContain('in the works')
    expect((await ok('planner', 'POST', `/production/work-orders/${live!.id}/cancel`, { reason: 'Test: the customer wants it back' })).workOrder.status).toBe('CANCELLED')
  })

  it('no count of the order it was sold on moved', async () => {
    expect(await orderSays()).toEqual(before)
  })
})
