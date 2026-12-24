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
import { orderDepartmentsIn } from '../../sales/portal-orders/departments'
import { SOURCES } from '../../insights/sources'
import { repairFollowsHandler } from '../../sales/repairs/follow-work'
import { notLeft } from '../baskets/left'
import { basketsOfOrders } from '../order-teams/read'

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
const OFFICE: Permission[] = ['workorders.view', 'workorders.manage', 'workorders.release', 'production.finish', 'production.bundles.view', 'orders.view', 'quality.inspections.view', 'quality.inspections.record', 'sales.repairs.view', 'sales.repairs.manage', 'sales.repairs.receive', 'production.print.start']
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
  // The order's own page counts its baskets with this read.
  const board = await ok('planner', 'GET', `/production/baskets/board?salesOrderId=${orderId}`)
  const mine = [...(board.columns as Json[]).flatMap((column) => (column.baskets as Json[]).map((one) => [column.department.shortName, one.code])), ...(board.readyToShip as Json[]).map((one) => ['ready', one.code]), ...(board.elsewhere as Json[]).map((one) => ['elsewhere', one.code])]
  const system = callerFor(database, systemContext(A.tenant, newId()))
  const order = (await admin<{ id: string; companyId: string; partyId: string; status: string }>(`SELECT id::text AS id, "companyId"::text AS "companyId", "partyId"::text AS "partyId", status::text AS status FROM "SalesOrder" WHERE id = $1`, [orderId]))[0]!
  const teams = await system.withClient(async (db) => Object.fromEntries(await basketsOfOrders(db as never, [orderId])))
  const bar = await system.withClient(async (db) => Object.fromEntries(await orderDepartmentsIn(db as never, [order as never], new Date(), undefined, 'customer')))
  expect(now, 'the order stands on Production now, so the comparison says something').not.toBeNull()
  expect(mine.length).toBeGreaterThan(0)
  return { mine, teams, bar, lines, now: now && { pieces: now.pieces, toStart: now.toStart, leftOut: now.leftOut }, production: production.statusCode === 200 ? production.json() : production.statusCode }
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
    // Whoever completes work orders has it on Today, opened at the work order; the repair's page knows it too.
    const waits = async () => {
      const actor = { audience: 'office' as const, tenantId: A.tenant, grants: [{ permissions: OFFICE, companies: 'all' as const, sites: 'all' as const, parties: 'all' as const }] }
      return (await SOURCES.REPAIR_TURN!({ caller: callerFor(database, { ...actor, actorId: newId(), requestId: newId() }), viewer: { actor, now: new Date() } as never })).candidates.map((row) => [row.state, row.record.type, row.record.id])
    }
    expect(await waits()).toEqual([['COMPLETE', 'WorkOrder', workOrder.id]])
    expect((await ok('planner', 'GET', `/sales/repairs/${seeded.repairId}`)).repair.workFinished).toBe(true)
    expect((await ok('planner', 'POST', `/production/work-orders/${workOrder.id}/complete`, {})).workOrder.status).toBe('COMPLETED')
    await workerRuns()
    expect(await repairRow()).toEqual({ stage: 'REPAIRED', repairedAt: expect.any(Date) })
    expect((await waits()).map(([state]) => state)).not.toContain('COMPLETE')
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
    // A person says "repaired" and puts it back into repair: the work order that is complete, or closed later, does not say it once more.
    await ok('planner', 'POST', `/production/work-orders/${early.id}/complete`, {})
    const byHand = async (to: string) => ok('planner', 'POST', `/sales/repairs/${id}/stage`, { version: (await ok('planner', 'GET', `/sales/repairs/${id}`)).repair.version, to, note: 'Test: by hand' })
    await byHand('REPAIRED')
    await byHand('IN_REPAIR')
    await workerRuns()
    expect(await stage()).toBe('IN_REPAIR')
  })

  it('back in repair it gets a new work order and a new basket, through the steps that were chosen and no others', async () => {
    const made = (await ok('planner', 'POST', '/production/work-orders/repairs', { repairOrderId: seeded.repairId, routingSeqs: [20, 30] }, 201)).workOrder
    const again = (await ok('planner', 'POST', `/production/work-orders/${made.id}/release`, {})).workOrder
    const [second] = await admin<{ code: string }>(`SELECT code FROM "Bundle" WHERE "workOrderId" = $1`, [made.id])
    expect(second!.code).not.toBe(basket.code)
    await done(second!.code, again.spec.operations[0].id)
    const page = await ok('sewer', 'GET', `/production/baskets/${second!.code}`)
    expect((page.route.steps as Json[]).map((step) => step.state)).toEqual(['DONE', 'HERE'])
    // While it is in work: the order, its teams, its board and its customer's bar say what they said before.
    expect(await orderSays()).toEqual(before)
    // The office's page of now: work of its own, never a row or a piece of the order it was sold on.
    const work = ((await ok('planner', 'GET', '/production/now')).rows as Json[]).filter((row) => (row.baskets as Json[]).some((one) => one.code === second!.code))
    expect(work).toEqual([expect.objectContaining({ kind: 'WORK', repair: true, orderId: null, number: again.number, reason: expect.any(String) })])
    // Home and the rows of the floor say what it is.
    const home = await ok('sewer', 'GET', '/production/baskets/home')
    const rows = [...home.here, ...home.comingNext, ...home.given] as Json[]
    for (const row of rows.filter((entry) => entry.code === second!.code)) expect(row.repair).toBe(true)
    for (const row of rows.filter((entry) => entry.code !== second!.code)) expect(row.repair).toBe(false)
  })

  it('at a Quality step it is looked at and Done: no release, no second label, no second number; and "Complete" asks nothing', async () => {
    const [second] = await admin<{ id: string; code: string; work: string; style: string }>(`SELECT b.id::text AS id, b.code, w.id::text AS work, w."styleId"::text AS style FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE w.kind = 'REPAIR' AND w.status IN ('RELEASED', 'IN_PROGRESS')`)
    const papers = () => admin(`SELECT (SELECT count(*)::int FROM "GarmentSerial") AS serials, (SELECT count(*)::int FROM "GarmentLabelPrint") AS labels, (SELECT count(*)::int FROM "QualityRelease") AS releases`)
    const before = await papers()
    const [step] = await admin<{ id: string }>(`SELECT id::text AS id FROM "WorkOrderOperation" WHERE "workOrderId" = $1 ORDER BY seq DESC LIMIT 1`, [second!.work])
    const [tracking] = await admin<{ now: string }>(`SELECT "garmentTracking"::text AS now FROM "Style" WHERE id = $1`, [second!.style])
    await admin('SET session_replication_role = replica')
    try {
      // The harder case: garments that have a number each.
      await admin(`UPDATE "Style" SET "garmentTracking" = 'SERIAL' WHERE id = $1`, [second!.style])
      const page = await ok('sewer', 'GET', `/production/baskets/${second!.code}`)
      expect(page.quality?.steps ?? []).toEqual([])
      expect(page.inspection ?? null).toBeNull()
      await done(second!.code, step!.id)
    } finally {
      await admin(`UPDATE "Style" SET "garmentTracking" = $2::"GarmentTracking" WHERE id = $1`, [second!.style, tracking!.now])
      await admin('SET session_replication_role = DEFAULT')
    }
    expect(await papers()).toEqual(before)
    expect(JSON.stringify(await ok('planner', 'GET', `/production/scans/work-orders/${second!.work}/wip`))).toContain('"readyToComplete":true')
    const now = ((await ok('planner', 'GET', '/production/now')).rows as Json[]).find((row) => (row.baskets as Json[]).some((one) => one.code === second!.code))
    expect(now).toMatchObject({ kind: 'WORK', repair: true, reason: 'READY', act: 'LOOK', group: 'DO' })
    // Quality has nothing to inspect or release of it, and cannot open an inspection by mistake: it would give the garment a second number.
    expect(((await ok('planner', 'GET', '/quality/final/work-orders?limit=50')).workOrders as Json[]).map((row) => row.id)).not.toContain(second!.work)
    const inspection = await call('planner', 'POST', '/quality/inspections', { workOrderId: second!.work, lotSize: 1 })
    expect(inspection.statusCode, inspection.body).toBe(409)
    expect(inspection.json().error.message).toContain('is a repair')
  })

  it('a repair owes no label: its garment has one, also when Quality released it again', async () => {
    const owed = async () => (await ok('planner', 'GET', '/production/serials/owed')) as Json
    const before = await owed()
    const [cell] = await admin<{ id: string }>(`SELECT id::text AS id FROM "WorkOrderSize" WHERE "workOrderId" = $1`, [workOrder.id])
    const [release, inspection] = [newId(), newId()]
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "Inspection" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $1::text, 'workOrderId', $2::text, 'bundleId', NULL, 'number', 'T-INS-REPAIR'))).* FROM "Inspection" i WHERE i."tenantId" = $3 AND i.status = 'PASSED' LIMIT 1`, [inspection, workOrder.id, A.tenant])
      await admin(`INSERT INTO "QualityRelease" (id, "tenantId", "companyId", "siteId", "workOrderId", "workOrderSizeId", "inspectionId", quantity, "releasedAt", "signatureSha256") SELECT $1, "tenantId", "companyId", "siteId", id, $2, $4, 1, now(), repeat('a', 64) FROM "WorkOrder" WHERE id = $3`, [release, cell!.id, workOrder.id, inspection])
      expect(await owed()).toEqual(before)
      // The same release of the work of an order would owe one.
      await admin(`UPDATE "WorkOrder" SET kind = 'SIZE_GRID' WHERE id = $1`, [workOrder.id])
      expect((await owed()).total).toBe(before.total + 1)
    } finally {
      await admin(`UPDATE "WorkOrder" SET kind = 'REPAIR' WHERE id = $1`, [workOrder.id])
      await admin(`DELETE FROM "QualityRelease" WHERE id = $1`, [release])
      await admin(`DELETE FROM "Inspection" WHERE id = $1`, [inspection])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('what left the house stands on no board, though its work order is open; the order itself still shows it', async () => {
    const orderId = seeded.money.shipping.quality.production.salesOrderId
    const board = async (query = '') => {
      const read = await ok('planner', 'GET', `/production/baskets/board${query}`)
      return [...(read.columns as Json[]).flatMap((column) => column.baskets as Json[]), ...read.readyToShip, ...read.elsewhere].map((one: Json) => one.code as string)
    }
    // A cell of the order's own work whose baskets stand on the board: all of it leaves.
    const live = await board()
    const cells = await admin<{ cell: string; codes: string[]; garments: number }>(`SELECT b."workOrderSizeId"::text AS cell, array_agg(b.code) AS codes, sum(b.quantity)::int AS garments FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE b.status = 'ACTIVE' AND b."parentBundleId" IS NULL AND w.kind <> 'REPAIR' AND b.code = ANY($1) GROUP BY 1 ORDER BY 1`, [live])
    const one = cells[0]!
    const count = async () => (await ok('planner', 'GET', '/production/baskets/board/count')).count as number
    const counted = await count()
    const shipment = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "Shipment" SELECT (jsonb_populate_record(s, jsonb_build_object('id', $1::text, 'number', 'T-LEFT', 'status', 'SHIPPED'))).* FROM "Shipment" s WHERE s."tenantId" = $2 LIMIT 1`, [shipment, A.tenant])
      const line = newId()
      await admin(`INSERT INTO "ShipmentLine" SELECT (jsonb_populate_record(l, jsonb_build_object('id', $1::text, 'shipmentId', $2::text, 'workOrderSizeId', $3::text, 'quantity', $4::int))).* FROM "ShipmentLine" l WHERE l."tenantId" = $5 LIMIT 1`, [line, shipment, one.cell, one.garments, A.tenant])
      const after = await board()
      for (const code of one.codes) expect(after, code).not.toContain(code)
      expect(after.length).toBe(live.length - one.codes.length)
      // The number in the menu says the same.
      expect(await count()).toBeLessThan(counted)
      expect(await board(`?salesOrderId=${orderId}`)).toEqual(expect.arrayContaining(one.codes))
      // On its way back it is still on the road: nobody can pack it. Received, it is here again.
      await admin(`UPDATE "Shipment" SET status = 'RETURNED', "carrierReturnReceivedAt" = NULL WHERE id = $1`, [shipment])
      expect((await board()).sort()).toEqual([...after].sort())
      expect(await count()).toBeLessThan(counted)
      await admin(`UPDATE "Shipment" SET "carrierReturnReceivedAt" = now() WHERE id = $1`, [shipment])
      expect((await board()).sort()).toEqual([...live].sort())
      expect(await count()).toBe(counted)
      await admin(`UPDATE "Shipment" SET "carrierReturnReceivedAt" = NULL WHERE id = $1`, [shipment])
      // It came back to being packed: it is here again.
      await admin(`UPDATE "Shipment" SET status = 'PACKED' WHERE id = $1`, [shipment])
      expect((await board()).sort()).toEqual([...live].sort())
    } finally {
      await admin(`DELETE FROM "ShipmentLine" WHERE "shipmentId" = $1`, [shipment])
      await admin(`DELETE FROM "Shipment" WHERE id = $1`, [shipment])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('a part of a size left: what Quality released goes first, a basket that is still here stays, and two teams are told of different ones', async () => {
    const [from] = await admin<{ id: string; cell: string; work: string }>(`SELECT b.id::text AS id, b."workOrderSizeId"::text AS cell, b."workOrderId"::text AS work FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE w.kind <> 'REPAIR' AND w.status = 'IN_PROGRESS' AND b.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM "ShipmentLine" l WHERE l."workOrderSizeId" = b."workOrderSizeId") ORDER BY b.code LIMIT 1`)
    const made = [1, 2, 3, 4].map((number) => ({ id: newId(), code: `T-LEFT-${number}` }))
    const [shipment, inspection] = [newId(), newId()]
    await admin('SET session_replication_role = replica')
    try {
      for (const [index, one] of made.entries()) {
        await admin(`INSERT INTO "Bundle" SELECT (jsonb_populate_record(b, jsonb_build_object('id', $1::text, 'code', $2::text, 'quantity', 1, 'parentBundleId', NULL, 'clientEventId', NULL, 'createdAt', now() + make_interval(secs => $3)))).* FROM "Bundle" b WHERE b.id = $4`, [one.id, one.code, index, from!.id])
        await admin(`INSERT INTO "BasketMove" (id, "tenantId", "siteId", "workOrderId", "bundleId", kind, "serverTime", "groupId", "userId") SELECT $1, "tenantId", "siteId", "workOrderId", id, 'FORWARD', now(), $2, $3 FROM "Bundle" WHERE id = $4`, [newId(), newId(), newId(), one.id])
      }
      // The oldest is checked and still waits for its release: it is here.
      await admin(`INSERT INTO "Inspection" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $1::text, 'workOrderId', $2::text, 'bundleId', $3::text, 'number', 'T-INS-LEFT', 'decidedAt', now() + interval '1 minute'))).* FROM "Inspection" i WHERE i."tenantId" = $4 AND i.status = 'PASSED' LIMIT 1`, [inspection, from!.work, made[0]!.id, A.tenant])
      await admin(`INSERT INTO "Shipment" SELECT (jsonb_populate_record(s, jsonb_build_object('id', $1::text, 'number', 'T-PART', 'status', 'SHIPPED'))).* FROM "Shipment" s WHERE s."tenantId" = $2 LIMIT 1`, [shipment, A.tenant])
      const sent = (await admin<{ n: number }>(`SELECT coalesce(sum(l.quantity), 0)::int AS n FROM "ShipmentLine" l JOIN "Shipment" s ON s.id = l."shipmentId" WHERE l."workOrderSizeId" = $1 AND s.status IN ('SHIPPED', 'DELIVERED')`, [from!.cell]))[0]!.n
      expect(sent).toBe(0)
      await admin(`INSERT INTO "ShipmentLine" SELECT (jsonb_populate_record(l, jsonb_build_object('id', $1::text, 'shipmentId', $2::text, 'workOrderSizeId', $3::text, 'quantity', 3))).* FROM "ShipmentLine" l WHERE l."tenantId" = $4 LIMIT 1`, [newId(), shipment, from!.cell, A.tenant])
      const ready = (await ok('planner', 'GET', '/production/baskets/board')).readyToShip as Json[]
      expect(ready.map((one) => one.code).filter((code) => String(code).startsWith('T-LEFT'))).toEqual(['T-LEFT-1'])
      // Two teams, each with two of the four: together three are gone, as many as left, and no one twice.
      const system = callerFor(database, systemContext(A.tenant, newId()))
      const told = async (ids: readonly string[]) => system.withClient(async (db) => (await notLeft(db, ids.map((bundleId) => ({ bundleId, workOrderSizeId: from!.cell })), new Date())).map((one) => one.bundleId))
      expect(await told([made[0]!.id, made[1]!.id])).toEqual([made[0]!.id])
      expect(await told([made[2]!.id, made[3]!.id])).toEqual([])
    } finally {
      await admin(`DELETE FROM "ShipmentLine" WHERE "shipmentId" = $1`, [shipment])
      await admin(`DELETE FROM "Shipment" WHERE id = $1`, [shipment])
      await admin(`DELETE FROM "Inspection" WHERE id = $1`, [inspection])
      await admin(`DELETE FROM "BasketMove" WHERE "bundleId" = ANY($1)`, [made.map((one) => one.id)])
      await admin(`DELETE FROM "Bundle" WHERE id = ANY($1)`, [made.map((one) => one.id)])
      await admin('SET session_replication_role = DEFAULT')
    }
  })

  it('six hundred old baskets that left do not hide what is here: the board, its number and Production now read past them', async () => {
    const [from] = await admin<{ id: string; cell: string }>(`SELECT b.id::text AS id, b."workOrderSizeId"::text AS cell FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE w.kind <> 'REPAIR' AND w.status = 'IN_PROGRESS' AND b.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM "ShipmentLine" l WHERE l."workOrderSizeId" = b."workOrderSizeId") ORDER BY b.code LIMIT 1`)
    const codesOf = (board: Json) => [...(board.columns as Json[]).flatMap((column) => column.baskets as Json[]), ...(board.readyToShip as Json[])].map((card) => String(card.code)).sort()
    const cell = new Set((await admin<{ code: string }>(`SELECT code FROM "Bundle" WHERE "workOrderSizeId" = $1`, [from!.cell])).map((row) => row.code))
    const here = codesOf(await ok('planner', 'GET', '/production/baskets/board')).filter((code) => !cell.has(code))
    expect(here.length).toBeGreaterThan(0)
    const shipment = newId()
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "Bundle" SELECT (jsonb_populate_record(b, jsonb_build_object('id', gen_random_uuid(), 'code', 'T-OLD-' || n, 'quantity', 1, 'parentBundleId', NULL, 'clientEventId', NULL, 'createdAt', timestamptz '2020-01-01' + make_interval(mins => n)))).* FROM "Bundle" b, generate_series(1, 601) n WHERE b.id = $1`, [from!.id])
      await admin(`INSERT INTO "Shipment" SELECT (jsonb_populate_record(s, jsonb_build_object('id', $1::text, 'number', 'T-OLD', 'status', 'DELIVERED'))).* FROM "Shipment" s WHERE s."tenantId" = $2 LIMIT 1`, [shipment, A.tenant])
      await admin(`INSERT INTO "ShipmentLine" SELECT (jsonb_populate_record(l, jsonb_build_object('id', $1::text, 'shipmentId', $2::text, 'workOrderSizeId', $3::text, 'quantity', (SELECT sum(quantity) FROM "Bundle" WHERE "workOrderSizeId" = $3::uuid AND status = 'ACTIVE' AND "parentBundleId" IS NULL)))).* FROM "ShipmentLine" l WHERE l."tenantId" = $4 LIMIT 1`, [newId(), shipment, from!.cell, A.tenant])
      const board = await ok('planner', 'GET', '/production/baskets/board')
      expect(codesOf(board)).toEqual(here)
      expect(board.more).toBe(false)
      expect((await ok('planner', 'GET', '/production/baskets/board/count')).count).toBe((board.columns as Json[]).flatMap((column) => column.baskets as Json[]).length)
      expect(JSON.stringify(await ok('planner', 'GET', '/production/now'))).not.toContain('T-OLD-')
    } finally {
      await admin(`DELETE FROM "ShipmentLine" WHERE "shipmentId" = $1`, [shipment])
      await admin(`DELETE FROM "Shipment" WHERE id = $1`, [shipment])
      await admin(`DELETE FROM "Bundle" WHERE code LIKE 'T-OLD-%'`)
      await admin('SET session_replication_role = DEFAULT')
    }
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
