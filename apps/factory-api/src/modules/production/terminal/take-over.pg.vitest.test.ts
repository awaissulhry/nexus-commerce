import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { timedReportOf } from '@nexus/factory-domain/people/efficiency/rules'
import { NO_REASON_PAUSE } from '@nexus/factory-domain/production/events'
import { stretchesOf, TAKE_OVER_REASON, takeOverClientId, type TimingRow } from '@nexus/factory-domain/production/terminal/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { switchOnPerformance } from '../../people/privacy/testing/performance-gate'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { TAKE_OVER_ACTION } from './take-over'

/**
 * owr-s5-41 (full list plan row 5, the Owner's yes of 2026-12-02: "a team leader takes over a basket another worker paused; the open
 * time is closed, never deleted; both named in the history"; design walk 6, look W-6 `otherpaused`) — on the local stack with the app's
 * real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security, the timing trigger of
 * …_production_redo_start_guards and the privacy check of the subject are real) and the factory-db seeds (plant A1 names workers; WO-0001
 * with its steps 10 cut / 20 sew / 30 QC / 40 pack and its order; team L1-A led by A1's team leader, the operator one of its people; the
 * order given to L1-A here, in charge). Each case takes a made-up basket of its own (2 garments) at cut: the operator starts it on their
 * phone and pauses it (their run moved 30 → 20 minutes back). Every name is made up. Written, not run (Owner rule: checks at the end).
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/terminal/take-over`.
 *
 *   take over   the team leader's Start on their own phone (another device): 201; the operator's stretch closed by a HAND_BACK of the
 *               operator (no pieces, the reason, the leader as who entered it, take-over:<START id>), the leader's START open; ONE
 *               audit row naming both, the basket, the step and the closed row (no START or HAND_BACK row of its own); the events
 *               name no person; the basket read says can.takeOver before and the operator's read says "not mine" after
 *   once        the same clientScanId again: 200, the first answer, nothing new
 *   pay read    the operator's minutes end at the pause, their stretch at the take over; the leader's REPORT times every closed
 *               stretch (efficiency timedReportOf: both people); the operator's pieces so far stay theirs
 *   refused     not the team leader; another site (404); a held work order (ON_HOLD); the paused worker without the notice in force
 *               acknowledged; after the take over the operator's Resume and Start (another device's rule as today) — each with nothing written
 *   restricted  a restricted order's basket: its own team leader (in the need to know) takes it over; anyone else as today
 *   owr-s5-ov-c3 (BLOCKS.md C20; the Owner 12-04: a business stop is a warning passed with a reason): a RUNNING basket and another team's
 *               basket are the override kit's warnings (TAKE_OVER_RUNNING, TAKE_OVER_OTHER_TEAM): refused without a reason, nothing
 *               written; with one, taken over and every audit row carries `overridden`. KEEP (main 12-04): another team's RESTRICTED
 *               basket stays refused for a leader outside its need to know, with or without a reason.
 */

let h: Harness
let app: FastifyInstance

const ns = 'take-over'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  teamA: idOf('people:team:A1:L1-A'),
  teamB: newId(),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  cut: idOf('production:WO-0001:operation:10'),
  phone: newId(),
  leadPhone: newId(),
  otherSiteTablet: newId(),
}

const LEAD_RIGHTS: Permission[] = ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route']
const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move']),
  lead: floorAt(A.leadPhone, A.lead, LEAD_RIGHTS),
  // The same person on the same phone without the team leader's right: not the team leader.
  noLead: floorAt(A.leadPhone, A.lead, ['floor.work', 'production.scan']),
  otherSite: floorAt(A.otherSiteTablet, A.lead, LEAD_RIGHTS, A.siteB1, A.companyB),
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
let cid = 0
const clientId = () => `to-${run}-${String(++cid).padStart(4, '0')}`
const post = (session: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { 'x-test-session': session }, payload: payload as object })
const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
const start = (session: string, bundleId: string, clientScanId = clientId()) => post(session, '/production/terminal/start', { clientScanId, bundleId, workOrderOperationId: A.cut })
const refusalOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')

interface ScanRow {
  readonly id: string
  readonly kind: string
  readonly workerId: string | null
  readonly deviceId: string | null
  readonly createdById: string | null
  readonly goodQuantity: number
  readonly clientScanId: string
  readonly reason: string | null
  readonly serverTime: Date
}
/** The basket's rows at cut, oldest first (the timing trigger's order). */
const rowsAt = (bundleId: string) =>
  admin<ScanRow>(
    'SELECT id::text AS id, kind::text AS kind, "workerId"::text AS "workerId", "deviceId"::text AS "deviceId", "createdById"::text AS "createdById", "goodQuantity", "clientScanId", reason, "serverTime" FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 ORDER BY "serverTime", id',
    [bundleId, A.cut],
  )
/** The same rows as the timing rules read them. */
const timingRows = (bundleId: string) =>
  admin<TimingRow>(
    'SELECT id::text AS id, kind::text AS kind, "correctsId"::text AS "correctsId", "goodQuantity", "scrapQuantity", "reworkQuantity", "pauseReasonCode", "workerId"::text AS "workerId", "stationId"::text AS "stationId", "deviceId"::text AS "deviceId", "deviceTime", "serverTime" FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 ORDER BY "serverTime", id',
    [bundleId, A.cut],
  )
const auditOf = (recordId: string) => admin<{ action: string; actorId: string; deviceId: string | null; after: Json; reason: string | null }>('SELECT action, "actorId"::text AS "actorId", "deviceId"::text AS "deviceId", after, reason FROM "AuditLog" WHERE "recordId" = $1 ORDER BY at, id', [recordId])

let orderId = ''
let baskets = 0
/** A made-up basket of WO-0001's first cell (2 garments), waiting at cut. */
async function basket(): Promise<{ readonly id: string; readonly code: string }> {
  const cell = (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.cell
  const id = newId()
  const code = `TAKE-BN-${++baskets}-${run}`.toUpperCase()
  await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 2, now(), now())`, [id, A.tenant, A.siteA1, A.wo1, cell, code])
  return { id, code }
}
/** The operator starts the basket at cut and pauses it (one tap, no reason); their run moved back: 30 to 20 minutes ago. */
async function pausedByOperator(): Promise<{ readonly id: string; readonly code: string }> {
  const one = await basket()
  const started = await start('worker', one.id)
  expect(started.statusCode, started.body).toBe(201)
  const paused = await post('worker', '/production/terminal/pause', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut })
  expect(paused.statusCode, paused.body).toBe(201)
  await replica(`UPDATE "OperationScan" SET "serverTime" = now() - CASE WHEN kind = 'START' THEN interval '30 minutes' ELSE interval '20 minutes' END WHERE "bundleId" = $1`, [one.id])
  return one
}
/** The leader gives the basket back after a take over, so they run nothing in the next case (one bundle at a time). */
async function leadHandsBack(bundleId: string): Promise<void> {
  const handed = await post('lead', '/production/terminal/hand-back', { clientScanId: clientId(), bundleId, workOrderOperationId: A.cut })
  expect(handed.statusCode, handed.body).toBe(201)
}
/** Nothing written by a refused take over: the operator's START and PAUSE only, and no take-over audit row. */
async function untouched(bundleId: string): Promise<void> {
  expect((await rowsAt(bundleId)).map((row) => [row.kind, row.workerId])).toEqual([
    ['START', A.operator],
    ['PAUSE', A.operator],
  ])
  expect(await admin(`SELECT id FROM "AuditLog" WHERE action = $1 AND after ->> 'bundleId' = $2`, [TAKE_OVER_ACTION, bundleId])).toEqual([])
}

beforeAll(async () => {
  h = await startHarness('take_over')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // A1 names workers: the team leader acknowledged the information notice too (the seeds acknowledge it for the operator only).
  await admin('INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2', [A.lead, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Leader phone', 'HANDHELD', 'ACTIVE', now())`, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])

  // WO-0001's order is with team L1-A (in charge), the team A1's team leader leads; a made-up second team, "Line Two", of the same site.
  const [order] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle1],
  )
  expect(order, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  orderId = order!.id
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
  await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order!.companyId, order!.partyId, A.siteA1, orderId, A.teamA])
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L2-${run}', 'Line Two')`, [A.teamB, A.tenant, A.companyA, A.siteA1])
  const lead = await admin<{ isLead: boolean }>(`SELECT m."isLead" FROM "TeamMember" m JOIN "Worker" w ON w."employeeId" = m."employeeId" WHERE w.id = $1 AND m."teamId" = $2 AND m.until IS NULL`, [A.lead, A.teamA])
  expect(lead, "A1's team leader leads L1-A (seed/people.ts)").toEqual([{ isLead: true }])

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the team leader takes over a basket another worker paused', () => {
  it('Start on the leader\'s own phone: the paused stretch closed (never deleted), the leader\'s open; ONE audit row naming both; the events name nobody', async () => {
    const one = await pausedByOperator()
    // The basket read offers it: Start stands for the leader of its team (can.takeOver), never for the worker who paused it.
    const seen = await get('lead', `/production/baskets/${one.id}`)
    expect(seen.statusCode, seen.body).toBe(200)
    expect(seen.json()).toMatchObject({ work: { state: 'PAUSED', mine: false }, can: { takeOver: true } })
    expect((await get('worker', `/production/baskets/${one.id}`)).json()).toMatchObject({ work: { state: 'PAUSED', mine: true }, can: { takeOver: false } })

    const sent = await start('lead', one.id)
    expect(sent.statusCode, sent.body).toBe(201)
    const answer = sent.json()
    expect(answer.scan).toMatchObject({ kind: 'START', bundleId: one.id, operation: { id: A.cut, seq: 10 }, deviceId: A.leadPhone })
    expect(answer.timing).toMatchObject({ state: 'RUNNING', mine: true, actions: ['PAUSE', 'PARTIAL', 'HAND_BACK'] })
    expect(answer.words).toMatch(/ at Op 10 is yours now: the paused time is closed and kept\.$/)

    const rows = await rowsAt(one.id)
    expect(rows.map((row) => [row.kind, row.workerId])).toEqual([
      ['START', A.operator],
      ['PAUSE', A.operator],
      ['HAND_BACK', A.operator],
      ['START', A.lead],
    ])
    // The closing row: the operator's own (the time stays theirs), no pieces, the reason, entered by the leader on the leader's phone.
    expect(rows[2]).toMatchObject({ goodQuantity: 0, reason: TAKE_OVER_REASON, createdById: A.lead, deviceId: A.leadPhone, clientScanId: takeOverClientId(answer.scan.id) })
    expect(rows[3]!.id).toBe(answer.scan.id)
    expect(rows[2]!.serverTime.getTime()).toBe(rows[3]!.serverTime.getTime())

    // ONE audit row, on the START: both people, the basket, the step and the row it closed; no START or HAND_BACK row of its own.
    const logged = await auditOf(answer.scan.id)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({ action: TAKE_OVER_ACTION, actorId: A.lead, deviceId: A.leadPhone, reason: TAKE_OVER_REASON })
    expect(logged[0]!.after).toMatchObject({ bundleId: one.id, operationId: A.cut, operationSeq: 10, kind: 'START', workerId: A.lead, takeOver: { pausedWorkerId: A.operator, leadWorkerId: A.lead, closedScanId: rows[2]!.id, pauseReasonCode: NO_REASON_PAUSE } })
    expect(await auditOf(rows[2]!.id)).toEqual([])
    expect(await admin(`SELECT id FROM "AuditLog" WHERE action IN ('production.startOperation', 'production.handBackOperation') AND "recordId" IN ($1, $2)`, [rows[2]!.id, rows[3]!.id])).toEqual([])

    // S5 N26: who had which basket — ONE history row, written by the floor in the START's command: taken over, from the operator to the
    // leader, by the leader on the leader's phone, its source the START; the order and the basket's team (L1-A) read before the command.
    expect(
      await admin(
        `SELECT act::text AS act, "operationId"::text AS step, "fromWorkerId"::text AS "from", "workerId"::text AS "to", "byWorkerId"::text AS "by", "deviceId"::text AS device, "sourceType", "sourceId"::text AS source, "salesOrderId"::text AS "order", "teamId"::text AS team FROM "BasketTrack" WHERE "bundleId" = $1`,
        [one.id],
      ),
    ).toEqual([{ act: 'TAKEN_OVER', step: A.cut, from: A.operator, to: A.lead, by: A.lead, device: A.leadPhone, sourceType: 'OperationScan', source: answer.scan.id, order: orderId, team: A.teamA }])

    // The live events: the HAND_BACK, then the START (as every timing row) — ids and the kind, never a person, a station or minutes.
    const timed = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'production.operation_timed' AND payload ->> 'bundleId' = $1 ORDER BY "occurredAt", id`, [one.id])
    expect(timed.map((event) => event.payload.kind)).toEqual(['START', 'PAUSE', 'HAND_BACK', 'START'])
    for (const event of timed) expect(JSON.stringify(event.payload)).not.toMatch(/worker|station|minutes/i)

    // The worker whose basket it was: not theirs any more (the existing reads) — someone works on it, nothing for them to do.
    const theirs = await get('worker', `/production/terminal/state?bundleId=${one.id}&workOrderOperationId=${A.cut}`)
    expect(theirs.json().timing).toMatchObject({ state: 'RUNNING', mine: false, actions: [] })
    const open = await get('worker', '/production/terminal/open')
    expect((open.json().items as Json[]).some((item) => item.bundleId === one.id)).toBe(false)
    expect((await get('worker', `/production/baskets/${one.id}`)).json()).toMatchObject({ work: { state: 'WORKING', mine: false } })

    // Another device's rule as today: the operator's Resume and Start on their phone are refused (the work is the leader's now).
    const resumed = await post('worker', '/production/terminal/resume', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut })
    expect(resumed.statusCode, resumed.body).toBe(409)
    expect(refusalOf(resumed.json())).toBe('refusal/OPEN_BY_OTHER')
    const again = await start('worker', one.id)
    expect(again.statusCode, again.body).toBe(409)
    expect(refusalOf(again.json())).toBe('refusal/OPEN_BY_OTHER')
    await leadHandsBack(one.id)
  })

  it('the same Start sent again (the same clientScanId): 200 with the first answer; nothing new is written', async () => {
    const one = await pausedByOperator()
    const key = clientId()
    const first = await start('lead', one.id, key)
    expect(first.statusCode, first.body).toBe(201)
    const second = await start('lead', one.id, key)
    expect(second.statusCode, second.body).toBe(200)
    expect(second.json().scan.id).toBe(first.json().scan.id)
    expect(second.json().words).toBe(first.json().words)
    expect((await rowsAt(one.id)).map((row) => row.kind)).toEqual(['START', 'PAUSE', 'HAND_BACK', 'START'])
    expect(await admin(`SELECT id FROM "AuditLog" WHERE action = $1 AND after ->> 'bundleId' = $2`, [TAKE_OVER_ACTION, one.id])).toHaveLength(1)
    await leadHandsBack(one.id)
  })

  it('the pay read: the operator\'s minutes end at the pause, their stretch at the take over; the leader\'s report times both; the pieces so far stay theirs', async () => {
    const one = await basket()
    // The operator: 1 piece so far, then on again and paused (one tap).
    expect((await start('worker', one.id)).statusCode).toBe(201)
    expect((await post('worker', '/production/terminal/partial', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut, pieces: 1 })).statusCode).toBe(201)
    expect((await start('worker', one.id)).statusCode).toBe(201)
    expect((await post('worker', '/production/terminal/pause', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut })).statusCode).toBe(201)
    // The second run 30 → 20 minutes ago (the first stretch, closed by the pieces so far, before it).
    await replica(
      `UPDATE "OperationScan" SET "serverTime" = now() - CASE kind::text WHEN 'PAUSE' THEN interval '20 minutes' WHEN 'START' THEN CASE WHEN "serverTime" = (SELECT min("serverTime") FROM "OperationScan" WHERE "bundleId" = $1) THEN interval '50 minutes' ELSE interval '30 minutes' END ELSE interval '40 minutes' END WHERE "bundleId" = $1`,
      [one.id],
    )
    const taken = await start('lead', one.id)
    expect(taken.statusCode, taken.body).toBe(201)

    const rows = await timingRows(one.id)
    expect(rows.map((row) => [row.kind, row.workerId])).toEqual([
      ['START', A.operator],
      ['PARTIAL', A.operator],
      ['START', A.operator],
      ['PAUSE', A.operator],
      ['HAND_BACK', A.operator],
      ['START', A.lead],
    ])
    const [first, second, lead] = stretchesOf(rows)
    expect(first).toMatchObject({ workerId: A.operator, closedBy: { kind: 'PARTIAL' }, secondsClosed: 600 })
    // The paused run: 10 minutes of work; the pause runs on to the take over, where the stretch closes (HAND_BACK, the operator's own).
    expect(second).toMatchObject({ workerId: A.operator, open: null, secondsClosed: 600, closedBy: { kind: 'HAND_BACK', scanId: rows[4]!.id } })
    expect(second!.closedBy!.at.getTime()).toBe(rows[4]!.serverTime.getTime())
    expect(second!.pauses).toHaveLength(1)
    expect(second!.pauses[0]!.to?.getTime()).toBe(rows[4]!.serverTime.getTime())
    expect(lead).toMatchObject({ workerId: A.lead, open: 'RUNNING' })
    // The pieces so far stay the operator's: the take over moved none.
    expect(rows.filter((row) => row.kind === 'PARTIAL').map((row) => [row.workerId, row.goodQuantity])).toEqual([[A.operator, 1]])
    expect(rows[4]!.goodQuantity + rows[4]!.scrapQuantity + rows[4]!.reworkQuantity).toBe(0)

    // The leader finishes it (one tap): the labour record of the report times every closed stretch — both people named.
    const code = (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [one.id]))[0]!.code
    const done = await app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': 'lead', 'idempotency-key': `done-${run}-${one.id.slice(-6)}` }, payload: { code, good: 2, clientScanId: `done-${run}-${one.id.slice(-6)}`, workOrderOperationId: A.cut } })
    expect(done.statusCode, done.body).toBe(201)
    const all = await timingRows(one.id)
    const report = all.find((row) => row.kind === 'REPORT')!
    const timed = timedReportOf(all, new Map(), report.id)
    expect(timed).not.toBeNull()
    expect([...timed!.subjects].sort()).toEqual([`worker:${A.lead}`, `worker:${A.operator}`].sort())
    expect(timed!.seconds).toBeGreaterThanOrEqual(1200)
  })
})

describe('what stays refused (each with nothing written)', () => {
  // owr-s5-ov-c3 (pin moved; C20): a RUNNING basket is the warning TAKE_OVER_RUNNING — "pause for them + take over" with a reason.
  it('a RUNNING basket: refused without a reason (override/TAKE_OVER_RUNNING, nothing written); with one, ONE HAND_BACK closes it and the leader starts', async () => {
    const one = await basket()
    expect((await start('worker', one.id)).statusCode).toBe(201)
    // owr-s5-pr2a (pin moved; C20): the basket read offers the take over of RUNNING work too (the floor's window asks the reason).
    expect((await get('lead', `/production/baskets/${one.id}`)).json()).toMatchObject({ work: { state: 'WORKING', mine: false }, can: { takeOver: true } })
    const refused = await start('lead', one.id)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.json().error.issues.map((issue: Json) => issue.path)).toEqual(['override/TAKE_OVER_RUNNING'])
    expect(refused.json().error.message).toContain('Pause it for them and take it over?')
    expect(JSON.stringify(refused.json())).not.toContain(A.operator)
    expect((await rowsAt(one.id)).map((row) => row.kind)).toEqual(['START'])

    const OVERRIDE = { reason: 'The operator went home ill.', codes: ['TAKE_OVER_RUNNING'] }
    const taken = await post('lead', '/production/terminal/start', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut, override: OVERRIDE })
    expect(taken.statusCode, taken.body).toBe(201)
    expect(taken.json().words).toMatch(/ at Op 10 is yours now: their time is closed and kept\.$/)
    const rows = await rowsAt(one.id)
    expect(rows.map((row) => [row.kind, row.workerId])).toEqual([
      ['START', A.operator],
      ['HAND_BACK', A.operator],
      ['START', A.lead],
    ])
    expect(rows[1]).toMatchObject({ goodQuantity: 0, reason: TAKE_OVER_REASON, createdById: A.lead, deviceId: A.leadPhone })
    const [logged] = await auditOf(taken.json().scan.id)
    expect(logged).toMatchObject({ action: TAKE_OVER_ACTION, reason: TAKE_OVER_REASON })
    expect(logged!.after).toMatchObject({ overridden: OVERRIDE, takeOver: { pausedWorkerId: A.operator, leadWorkerId: A.lead, closedScanId: rows[1]!.id, pausedAt: null, wasRunning: true } })
    await leadHandsBack(one.id)
  })

  it('not the team leader (the same person without the right): OPEN_BY_OTHER as today', async () => {
    const one = await pausedByOperator()
    expect((await get('noLead', `/production/baskets/${one.id}`)).json()).toMatchObject({ can: { takeOver: false } })
    const refused = await start('noLead', one.id)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/OPEN_BY_OTHER')
    expect(refused.json().error.message).toContain('your team leader can see who')
    await untouched(one.id)
  })

  // owr-s5-ov-c3 (pin moved; C20): any team leader of the site takes over another team's basket — TAKE_OVER_OTHER_TEAM with a reason.
  it('the leader of another team (the basket\'s order is with "Line Two" now): the warning, nothing written; with a reason, taken over', async () => {
    const one = await pausedByOperator()
    await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamB])
    try {
      // owr-s5-pr2a (pin moved; C20): the read offers Start to the leader of another team (the window asks the reason).
      expect((await get('lead', `/production/baskets/${one.id}`)).json()).toMatchObject({ work: { state: 'PAUSED', mine: false }, can: { takeOver: true } })
      const refused = await start('lead', one.id)
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refused.json().error.issues.map((issue: Json) => issue.path)).toEqual(['override/TAKE_OVER_OTHER_TEAM'])
      await untouched(one.id)
      const OVERRIDE = { reason: 'Line Two has no team leader today.', codes: ['TAKE_OVER_OTHER_TEAM'] }
      const taken = await post('lead', '/production/terminal/start', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut, override: OVERRIDE })
      expect(taken.statusCode, taken.body).toBe(201)
      expect((await rowsAt(one.id)).map((row) => row.kind)).toEqual(['START', 'PAUSE', 'HAND_BACK', 'START'])
      const [logged] = await auditOf(taken.json().scan.id)
      expect(logged!.after).toMatchObject({ overridden: OVERRIDE, takeOver: { wasRunning: false, pauseReasonCode: NO_REASON_PAUSE } })
      await leadHandsBack(one.id)
    } finally {
      await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamA])
    }
  })

  it('another site: the basket is unknown there (404), nothing written', async () => {
    const one = await pausedByOperator()
    const refused = await start('otherSite', one.id)
    expect(refused.statusCode, refused.body).toBe(404)
    await untouched(one.id)
  })

  it('a held work order: ON_HOLD (the START\'s own hold rule), the read offers no take over', async () => {
    const one = await pausedByOperator()
    await replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: leather check', "heldAt" = now() WHERE id = $1`, [A.wo1])
    try {
      expect((await get('lead', `/production/baskets/${one.id}`)).json()).toMatchObject({ can: { takeOver: false } })
      const refused = await start('lead', one.id)
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/ON_HOLD')
      await untouched(one.id)
    } finally {
      await replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])
    }
  })

  it('the paused worker has not acknowledged the notice in force: refused in words (the database names them on the closing row)', async () => {
    const one = await pausedByOperator()
    const acks = await admin('SELECT * FROM "WorkerNoticeAck" WHERE "workerId" = $1', [A.operator])
    expect(acks.length).toBeGreaterThan(0)
    await replica('DELETE FROM "WorkerNoticeAck" WHERE "workerId" = $1', [A.operator])
    try {
      const refused = await start('lead', one.id)
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/OPEN_BY_OTHER')
      expect(refused.json().error.message).toContain('acknowledge the information notice in force')
      expect(JSON.stringify(refused.json())).not.toContain(A.operator)
      await untouched(one.id)
    } finally {
      await replica('INSERT INTO "WorkerNoticeAck" SELECT * FROM json_populate_recordset(NULL::"WorkerNoticeAck", $1::json)', [JSON.stringify(acks)])
    }
  })
})

describe('a restricted order (need to know: the team leader and the people given the basket)', () => {
  it('KEEP (owr-s5-ov-c3, main 12-04): another team\'s RESTRICTED basket — its leader outside the need to know is refused, with or without a reason', async () => {
    const one = await pausedByOperator()
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
    await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamB])
    try {
      // owr-s5-pr2a (C20 KEEP): the read offers no Start there either (takeOverAnywayOf with `restrictedToThem`, as the START).
      expect((await get('lead', `/production/baskets/${one.id}`)).json()).toMatchObject({ can: { takeOver: false } })
      for (const override of [undefined, { reason: 'Line Two has no team leader today.', codes: ['TAKE_OVER_OTHER_TEAM'] }]) {
        const refused = await post('lead', '/production/terminal/start', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut, ...(override ? { override } : {}) })
        expect(refused.statusCode, refused.body).toBe(409)
        expect(refusalOf(refused.json())).toBe('refusal/OPEN_BY_OTHER')
        expect(refused.json().error.message).toContain('Only the team leader of its own team takes it over.')
      }
      await untouched(one.id)
    } finally {
      await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamA])
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
    }
    // The operator's paused basket stays theirs: they give it back (nothing of theirs waits in the next case).
    expect((await post('worker', '/production/terminal/hand-back', { clientScanId: clientId(), bundleId: one.id, workOrderOperationId: A.cut })).statusCode).toBe(201)
  })

  it('its own team leader takes it over; the same person without the right reads it RESTRICTED and is refused as today', async () => {
    const one = await pausedByOperator()
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
    try {
      expect((await get('noLead', `/production/baskets/${one.id}`)).json()).toMatchObject({ restricted: 'RESTRICTED', can: { takeOver: false } })
      const refused = await start('noLead', one.id)
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/OPEN_BY_OTHER')
      await untouched(one.id)
      expect((await get('lead', `/production/baskets/${one.id}`)).json()).toMatchObject({ restricted: null, can: { takeOver: true } })
      const taken = await start('lead', one.id)
      expect(taken.statusCode, taken.body).toBe(201)
      expect((await rowsAt(one.id)).map((row) => row.kind)).toEqual(['START', 'PAUSE', 'HAND_BACK', 'START'])
      await leadHandsBack(one.id)
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
    }
  })
})

describe('baskets on the name of somebody who left', () => {
  it('the leader\'s phone names them and how many, only where the site names who works on what, and one less for each that somebody takes', async () => {
    const free = async () => {
      const answer = await get('lead', '/people/floor/free-baskets')
      expect(answer.statusCode, answer.body).toBe(200)
      return answer.json().people as Json[]
    }
    expect((await get('worker', '/people/floor/free-baskets')).statusCode).toBe(403)
    const one = await pausedByOperator()
    const off = await switchOnPerformance(admin, { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: newId() })
    // What the worker's own tablet calls unfinished (the cases above leave some): the line counts exactly those.
    const unfinished = await get('worker', '/production/terminal/open')
    const mine = new Set((unfinished.json().items as Json[]).map((row) => row.bundleId as string))
    expect(mine.has(one.id)).toBe(true)
    // Still at work: their basket is theirs.
    expect(await free()).toEqual([])
    const [person] = await admin<{ id: string; name: string }>(`SELECT e.id::text AS id, trim(e."firstName" || ' ' || e."lastName") AS name FROM "Employee" e JOIN "Worker" w ON w."employeeId" = e.id WHERE w.id = $1`, [A.operator])
    await replica(`UPDATE "TeamMember" SET until = current_date WHERE "employeeId" = $1 AND until IS NULL`, [person!.id])
    await replica(`UPDATE "Employee" SET status = 'LEFT', "endDate" = current_date WHERE id = $1`, [person!.id])
    expect(await free()).toEqual([{ workerId: A.operator, name: person!.name, baskets: mine.size }])
    // The site stops saying who works on what: nothing is counted, nothing told.
    await off()
    expect(await free()).toEqual([])
    const again = await switchOnPerformance(admin, { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: newId() })
    expect(await free()).toHaveLength(1)
    expect((await start('lead', one.id)).statusCode).toBe(201)
    expect((await free())[0]?.baskets ?? 0).toBe(mine.size - 1)
    await leadHandsBack(one.id)
    await again()
  })
})
