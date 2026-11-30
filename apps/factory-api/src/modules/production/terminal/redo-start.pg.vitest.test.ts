import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { REDO_CLOSE_REASON, redoCloseClientId } from './redo-close'

/**
 * owr-s5-13 (look row W-93, design walk 93: Tilde → a done step → Cutting → "Work again"; the Owner's yes of 2026-11-30: "After Work
 * again, the step may start again. The worker taps Start, then Done, as in your design. The redo round adds no pay and no cost …
 * Moved by mistake stays blocked") — on the local stack with the app's real routes (a throwaway PostgreSQL 17 database from the
 * migrations: the runtime logins, row-level security, the timing trigger of …_production_redo_start_guards and the G5 trigger are
 * real) and the factory-db seeds (plant A1 names workers; WO-0001 with its steps 10 cut / 20 sew / 30 QC / 40 pack). Each case takes a
 * made-up basket of its own, reported at cut and sew a day ago, waiting at QC. Written, not run (Owner rule: checks at the end).
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/terminal/redo-start`.
 *
 *   Work again    START at cut passes (the API and the database), Done is the second Done (a FORWARD move, no second REPORT) and a
 *                 HAND_BACK closes the round's stretch (the worker is not left running: the START at sew passes); no earnings, no
 *                 cost entry, no scan event
 *   kept refused  after "Moved by mistake" or "Other", after the REDO move's Undo, and for a report newer than the REDO move: the
 *                 API's 409 ALREADY_REPORTED, and the database refuses the row itself
 */

let h: Harness
let app: FastifyInstance

const ns = 'redo-start'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  cut: idOf('production:WO-0001:operation:10'),
  sew: idOf('production:WO-0001:operation:20'),
  qc: idOf('production:WO-0001:operation:30'),
  phone: newId(),
  leadPhone: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move']),
  lead: floorAt(A.leadPhone, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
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
const freshKey = () => `rs-${run}-${++keys}`
let cid = 0
const clientId = () => `rs-${run}-${String(++cid).padStart(4, '0')}`
// The basket moves take an Idempotency-Key of their own; a scan's is its clientScanId; the terminal's routes key on the clientScanId.
const move = (session: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { 'x-test-session': session, 'idempotency-key': freshKey() }, payload: payload as object })
const scan = (session: string, payload: { readonly code: string; readonly good: number; readonly clientScanId: string; readonly workOrderOperationId: string }) =>
  app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': session, 'idempotency-key': payload.clientScanId }, payload })
const start = (session: string, bundleId: string, workOrderOperationId: string) =>
  app.inject({ method: 'POST', url: '/production/terminal/start', headers: { 'x-test-session': session }, payload: { clientScanId: clientId(), bundleId, workOrderOperationId } })
const refusalOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')

/** The bundle's rows at a step, oldest first. */
const rowsAt = (bundleId: string, operationId: string) =>
  admin<{ kind: string; workerId: string | null; goodQuantity: number; clientScanId: string; reason: string | null }>(
    'SELECT kind::text AS kind, "workerId"::text AS "workerId", "goodQuantity", "clientScanId", reason FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 ORDER BY "serverTime", id',
    [bundleId, operationId],
  )
/** What pays, costs and counts: earnings, cost entries of the work order, the bundle's count rows and its scan events. */
const money = async (bundleId: string) =>
  (
    await admin<{ earnings: number; costs: number; counts: number; scanEvents: number }>(
      `SELECT (SELECT count(*)::int FROM "EarningsEntry") AS earnings,
              (SELECT count(*)::int FROM "WorkOrderCostEntry" WHERE "workOrderId" = $1) AS costs,
              (SELECT count(*)::int FROM "OperationScan" WHERE "bundleId" = $2 AND kind::text IN ('REPORT', 'CORRECTION', 'PARTIAL')) AS counts,
              (SELECT count(*)::int FROM "OutboxEvent" WHERE type = 'production.scan_recorded' AND payload ->> 'bundleId' = $3) AS "scanEvents"`,
      [A.wo1, bundleId, bundleId],
    )
  )[0]!

/**
 * A START written straight into the table by the admin login (no API in front): only the database's rule judges it. It names the team
 * leader (who acknowledged the worker notice) on the leader's phone; a passing one is closed again at once with a HAND_BACK, so the
 * leader runs nothing afterwards.
 */
async function startRow(bundleId: string, operationId: string): Promise<void> {
  const insert = (kind: 'START' | 'HAND_BACK') =>
    admin(
      `INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "goodQuantity", "scrapQuantity", "reworkQuantity", "workerId", "stationId", "deviceId", "clientScanId", "deviceTime", "serverTime", "createdById")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, 0, $8, NULL, $9, $10, NULL, now(), $8)`,
      [newId(), A.tenant, A.siteA1, A.wo1, operationId, bundleId, kind, A.lead, A.leadPhone, clientId()],
    )
  await insert('START')
  await insert('HAND_BACK')
}
const REFUSED_BY_THE_DATABASE = /is reported at operation .* already; work on it does not start again/

let baskets = 0
/** A made-up basket of WO-0001's first cell (2 garments), reported at cut and sew by the worker a day ago: it waits at QC. */
async function reportedBasket(): Promise<{ readonly id: string; readonly code: string }> {
  const cell = (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.cell
  const id = newId()
  const code = `REDO-BN-${++baskets}-${run}`.toUpperCase()
  await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 2, now(), now())`, [id, A.tenant, A.siteA1, A.wo1, cell, code])
  for (const step of [A.cut, A.sew]) {
    const sent = await scan('worker', { code, good: 2, clientScanId: clientId(), workOrderOperationId: step })
    expect(sent.statusCode, sent.body).toBe(201)
  }
  // Older than the move back that follows, as the cases mean (a report newer than a move moves the basket on: place.ts).
  await replica(`UPDATE "OperationScan" SET "serverTime" = now() - interval '1 day' WHERE "bundleId" = $1 AND kind = 'REPORT'`, [id])
  return { id, code }
}
async function back(bundleId: string, reason: 'REDO' | 'MISTAKE' | 'OTHER'): Promise<string> {
  const sent = await move('lead', '/production/baskets/move', { bundleIds: [bundleId], toOperationId: A.cut, kind: 'BACK', reason, ...(reason === 'OTHER' ? { note: 'Made-up: it went to the wrong rack' } : {}), clientEventId: clientId() })
  expect(sent.statusCode, sent.body).toBe(201)
  expect(sent.json()).toMatchObject({ moved: 1 })
  return sent.json().groupId as string
}

beforeAll(async () => {
  h = await startHarness('redo_start')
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
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('after "Work again" the step may start again (W-93)', () => {
  it('Start then Done at cut: the second Done moves it on, a HAND_BACK closes the round, no pay, no cost, no scan event', async () => {
    const basket = await reportedBasket()
    const before = await money(basket.id)
    await back(basket.id, 'REDO')

    const started = await start('worker', basket.id, A.cut)
    expect(started.statusCode, started.body).toBe(201)
    expect(started.json().timing).toMatchObject({ state: 'RUNNING', mine: true })

    const done = await scan('worker', { code: basket.code, good: 2, clientScanId: clientId(), workOrderOperationId: A.cut })
    expect(done.statusCode, done.body).toBe(201)
    const answer = done.json()
    expect(answer).toMatchObject({ scan: null, moved: true, to: A.sew })
    // No second REPORT at cut (the one-report rule stays): the old report, the round's START and the HAND_BACK that closed it.
    const atCut = await rowsAt(basket.id, A.cut)
    expect(atCut.map((row) => row.kind)).toEqual(['REPORT', 'START', 'HAND_BACK'])
    expect(atCut[2]).toEqual({ kind: 'HAND_BACK', workerId: A.operator, goodQuantity: 0, clientScanId: redoCloseClientId(answer.movedGroupId), reason: REDO_CLOSE_REASON })
    expect(await admin('SELECT kind::text AS kind FROM "BasketMove" WHERE "groupId" = $1', [answer.movedGroupId])).toEqual([{ kind: 'FORWARD' }])
    // The HAND_BACK is announced as every timing row: its kind, never a person.
    const timed = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'production.operation_timed' AND payload ->> 'bundleId' = $1 AND payload ->> 'kind' = 'HAND_BACK'`, [basket.id])
    expect(timed).toHaveLength(1)
    expect(JSON.stringify(timed[0]!.payload)).not.toMatch(/worker|station|minutes/i)

    // The round goes on at sew (reported before the REDO move too); its START passes, so the cut stretch no longer runs (else OTHER_RUNNING).
    const atSew = await start('worker', basket.id, A.sew)
    expect(atSew.statusCode, atSew.body).toBe(201)
    const doneSew = await scan('worker', { code: basket.code, good: 2, clientScanId: clientId(), workOrderOperationId: A.sew })
    expect(doneSew.statusCode, doneSew.body).toBe(201)
    expect(doneSew.json()).toMatchObject({ moved: true, to: A.qc })

    // The Owner: the redo round adds no pay and no cost — no earnings, no cost entry, no count row, no scan event.
    expect(await money(basket.id)).toEqual(before)
  })

  it('the database alone lets the START pass after a REDO move (no API in front)', async () => {
    const basket = await reportedBasket()
    await back(basket.id, 'REDO')
    await expect(startRow(basket.id, A.cut)).resolves.toBeUndefined()
    await expect(startRow(basket.id, A.sew)).resolves.toBeUndefined()
  })
})

describe('what keeps today\'s refusal', () => {
  it('"Moved by mistake": the API answers ALREADY_REPORTED and the database refuses the row', async () => {
    const basket = await reportedBasket()
    await back(basket.id, 'MISTAKE')
    const refused = await start('worker', basket.id, A.cut)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ALREADY_REPORTED')
    await expect(startRow(basket.id, A.cut)).rejects.toThrow(REFUSED_BY_THE_DATABASE)
  })

  it('"Other" (with its words): refused the same way', async () => {
    const basket = await reportedBasket()
    await back(basket.id, 'OTHER')
    const refused = await start('worker', basket.id, A.cut)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ALREADY_REPORTED')
    await expect(startRow(basket.id, A.cut)).rejects.toThrow(REFUSED_BY_THE_DATABASE)
  })

  it('the Undo of the REDO move brings back today\'s refusal', async () => {
    const basket = await reportedBasket()
    const groupId = await back(basket.id, 'REDO')
    const undone = await move('lead', `/production/baskets/moves/${groupId}/undo`, { clientEventId: clientId() })
    expect(undone.statusCode, undone.body).toBe(201)
    expect(undone.json()).toMatchObject({ undone: 1, stay: 0 })
    const refused = await start('worker', basket.id, A.cut)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ALREADY_REPORTED')
    await expect(startRow(basket.id, A.cut)).rejects.toThrow(REFUSED_BY_THE_DATABASE)
  })

  it('a report newer than the REDO move still refuses the START (an older one at a later step does not)', async () => {
    const basket = await reportedBasket()
    await back(basket.id, 'REDO')
    await replica(`UPDATE "OperationScan" SET "serverTime" = now() + interval '1 day' WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [basket.id, A.cut])
    const refused = await start('worker', basket.id, A.cut)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ALREADY_REPORTED')
    await expect(startRow(basket.id, A.cut)).rejects.toThrow(REFUSED_BY_THE_DATABASE)
    await expect(startRow(basket.id, A.sew)).resolves.toBeUndefined()
  })

  it('no move at all: a reported step does not start again (today\'s rule, unchanged)', async () => {
    const basket = await reportedBasket()
    const refused = await start('worker', basket.id, A.cut)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ALREADY_REPORTED')
    await expect(startRow(basket.id, A.cut)).rejects.toThrow(REFUSED_BY_THE_DATABASE)
  })
})
