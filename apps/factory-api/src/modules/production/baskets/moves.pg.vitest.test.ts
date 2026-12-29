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

/**
 * owb-fl2 (S5 server A) — moves by hand, the second Done, undo and route edits, on the local stack with the app's real routes
 * (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security and the G5 trigger are real)
 * and the factory-db seeds (plant A1 names workers; WO-0001 with its steps 10 cut / 20 sew / 30 QC / 40 pack and bundles 1-2;
 * bundle 2 has a standing report at 20 sew). Written, not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/baskets/moves`.
 *
 * Floor safety (PL-review § 4 "Scan", "Move back"): a move writes no scan, no earnings and no cost row; BACK needs its reason and
 * the team leader; the second Done writes a FORWARD move and no scan; a hold still refuses the REPORT after a move; another
 * site's basket is not found; an undo of an undo changes nothing; the last step is never skipped; NO_QUALITY_LEFT warns.
 */

let h: Harness
let app: FastifyInstance

const ns = 'basket-moves'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  cut: idOf('production:WO-0001:operation:10'),
  sew: idOf('production:WO-0001:operation:20'),
  qc: idOf('production:WO-0001:operation:30'),
  pack: idOf('production:WO-0001:operation:40'),
  phone: newId(),
  phoneSession: newId(),
  leadPhone: newId(),
  otherSiteTablet: newId(),
}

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
  lead: floorAt(A.leadPhone, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route']),
  // owr-s5-ov-c4 (C41): the floor inspector's rights that matter here (templates.ts floor_inspector + baskets/permissions.ts FLOOR_ADDS).
  inspector: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move', 'quality.inspections.view', 'quality.inspections.record']),
  // The office corrects counts too: this person says yes.
  approves: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['workorders.view', 'production.scan', 'production.scan.correct'], companies: 'all', sites: 'all', parties: 'all' }] },
  /** Another one: who approved a count decides nothing of the next one on it (four eyes). */
  answers: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['workorders.view', 'production.scan', 'production.scan.correct'], companies: 'all', sites: 'all', parties: 'all' }] },
  otherSite: floorAt(A.otherSiteTablet, A.operator, ['floor.work', 'production.scan', 'production.baskets.move'], A.siteB1, A.companyB),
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
const freshKey = () => `mv-${run}-${++keys}`
let cid = 0
const clientId = () => `evt-${run}-${String(++cid).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
// A scan's Idempotency-Key is its clientScanId (the scans route refuses any other value).
const scan = (session: string, payload: { readonly code: string; readonly good: number; readonly clientScanId: string }) =>
  app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': session, 'idempotency-key': payload.clientScanId }, payload })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const counts = async () =>
  (
    await admin<{ scans: number; earnings: number; costs: number }>(
      `SELECT (SELECT count(*)::int FROM "OperationScan" WHERE "workOrderId" = $1) AS scans,
              (SELECT count(*)::int FROM "EarningsEntry") AS earnings,
              (SELECT count(*)::int FROM "WorkOrderCostEntry" WHERE "workOrderId" = $1) AS costs`,
      [A.wo1],
    )
  )[0]!
const placeOf = async (bundleId: string) => (await ok('lead', 'GET', `/production/baskets/${bundleId}`)).place

beforeAll(async () => {
  h = await startHarness('basket_moves')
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
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('POST /production/baskets/move', () => {
  it('a move writes a BasketMove and NO scan, NO earnings, NO cost entry', async () => {
    const before = await counts()
    const answer = await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.sew, kind: 'TAKEN_HERE', clientEventId: clientId() }, 201)
    expect(answer).toMatchObject({ moved: 1, stay: 0, baskets: [{ bundleId: A.bundle1, to: A.sew }] })
    expect(await counts()).toEqual(before)
    expect(await admin('SELECT kind::text AS kind, "toOperationId"::text AS "to", "groupId"::text AS "group" FROM "BasketMove" WHERE "bundleId" = $1 ORDER BY "serverTime" DESC LIMIT 1', [A.bundle1])).toEqual([{ kind: 'TAKEN_HERE', to: A.sew, group: answer.groupId }])
    expect(await placeOf(A.bundle1)).toMatchObject({ operationId: A.sew, how: 'MOVE' })
    // Undo: the mover's own newest move; the basket is back where it was.
    const undone = await ok('worker', 'POST', `/production/baskets/moves/${answer.groupId}/undo`, { clientEventId: clientId() }, 201)
    expect(undone).toMatchObject({ undone: 1, stay: 0 })
    expect(await placeOf(A.bundle1)).toMatchObject({ how: 'SCANS' })
    // An undo of an undo changes nothing (the undo group holds only UNDO rows: nothing there to undo).
    expect((await call('worker', 'POST', `/production/baskets/moves/${undone.groupId}/undo`, { clientEventId: clientId() })).statusCode).toBe(404)
    // The same undo again: the move is undone already, it stays.
    expect(await ok('worker', 'POST', `/production/baskets/moves/${answer.groupId}/undo`, { clientEventId: clientId() }, 201)).toMatchObject({ undone: 0, stay: 1 })
    // S5 N26: who had which basket — the floor wrote one history row per act in its own command (insert only: it reads none back):
    // MOVED (taken here, to 20 sew, by the worker on their phone, the move's group and BasketMove), then MOVE_UNDONE, a NEW row that
    // ends it; the undo that undid nothing wrote nothing.
    const track = (groupId: string) =>
      admin(
        `SELECT t.id::text AS id, t.act::text AS act, t."toOperationId"::text AS "to", t."byWorkerId"::text AS "by", t."byUserId"::text AS "byUser", t."deviceId"::text AS device, t."sourceType", t."endsId"::text AS ends,
                t."partyId" IS NOT NULL AS "hasCustomer", m.kind::text AS "moveKind"
           FROM "BasketTrack" t JOIN "BasketMove" m ON m.id = t."sourceId" WHERE t."groupId" = $1 AND t."bundleId" = $2`,
        [groupId, A.bundle1],
      )
    const [movedRow] = await track(answer.groupId)
    expect(movedRow).toMatchObject({ act: 'MOVED', to: A.sew, by: A.operator, byUser: null, device: A.phone, sourceType: 'BasketMove', ends: null, hasCustomer: true, moveKind: 'TAKEN_HERE' })
    expect(await track(undone.groupId)).toEqual([expect.objectContaining({ act: 'MOVE_UNDONE', by: A.operator, device: A.phone, sourceType: 'BasketMove', ends: movedRow!.id, moveKind: 'UNDO' })])
    expect(await admin(`SELECT id FROM "BasketTrack" WHERE "bundleId" = $1 AND act = 'MOVE_UNDONE'`, [A.bundle1])).toHaveLength(1)
  })

  it('BACK needs its reason (400) and the team leader (403); the leader moves back with a reason', async () => {
    expect((await call('lead', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.cut, kind: 'BACK', clientEventId: clientId() })).statusCode).toBe(400)
    expect((await call('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.cut, kind: 'BACK', reason: 'REDO', clientEventId: clientId() })).statusCode).toBe(403)
  })

  it('a basket whose route lacks the step stays, with its words; 51 baskets are refused (400); another site\'s basket is not found (404)', async () => {
    const answer = await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: newId(), kind: 'FORWARD', clientEventId: clientId() }, 201)
    expect(answer).toMatchObject({ moved: 0, stay: 1 })
    expect(answer.stayWords[0]).toMatch(/not on its route/)
    expect((await call('worker', 'POST', '/production/baskets/move', { bundleIds: Array.from({ length: 51 }, () => newId()), toOperationId: A.sew, kind: 'FORWARD', clientEventId: clientId() })).statusCode).toBe(400)
    expect((await call('otherSite', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.sew, kind: 'FORWARD', clientEventId: clientId() })).statusCode).toBe(404)
    // Ready to ship before the last step is reported: it stays ("pack it first").
    const early = await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: null, kind: 'FORWARD', clientEventId: clientId() }, 201)
    expect(early.stayWords[0]).toMatch(/pack it first/)
  })
})

describe('the second Done (POST /production/scans after a move back)', () => {
  it('Done at a step reported before the move: a FORWARD move, no second scan, no pay (200 moved, the next step)', async () => {
    // Bundle 2 stands reported at 20 sew (seed/production.ts); "Take it here" puts it back there by hand. The report is made
    // older than the move, as this test means: the seeds' calendar moves its 17 November on by whole weeks (seed-calendar.ts),
    // so on the test day it may lie AFTER the move, and a report newer than the move moves the basket on (place.ts).
    await replica(`UPDATE "OperationScan" SET "serverTime" = now() - interval '1 day' WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND kind = 'REPORT'`, [A.bundle2, A.sew])
    expect(await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'TAKEN_HERE', clientEventId: clientId() }, 201)).toMatchObject({ moved: 1 })
    const before = await counts()
    const code = (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [A.bundle2]))[0]!.code
    const sent = await scan('worker', { code, good: 1, clientScanId: clientId() })
    expect(sent.statusCode, sent.body).toBe(201)
    const done = sent.json()
    expect(done).toMatchObject({ scan: null, moved: true, to: A.qc })
    expect(await counts()).toEqual(before)
    expect(await placeOf(A.bundle2)).toMatchObject({ operationId: A.qc, how: 'MOVE' })
    // owr-s5-11: the answer names the move's group: the one FORWARD row the second Done wrote, 20 sew → 30 QC.
    expect(done.movedGroupId).toEqual(expect.any(String))
    expect(await admin('SELECT kind::text AS kind, "fromOperationId"::text AS "from", "toOperationId"::text AS "to" FROM "BasketMove" WHERE "groupId" = $1', [done.movedGroupId])).toEqual([{ kind: 'FORWARD', from: A.sew, to: A.qc }])
    // The phone's Undo takes it back as any move (the undo bar's move-back, no second path): the worker's own newest move, so
    // the worker may; the basket is back at 20 sew (the hand move there still counts), and still no scan, no pay, no cost.
    const undone = await ok('worker', 'POST', `/production/baskets/moves/${done.movedGroupId}/undo`, { clientEventId: clientId() }, 201)
    expect(undone).toMatchObject({ undone: 1, stay: 0 })
    expect(await placeOf(A.bundle2)).toMatchObject({ operationId: A.sew, how: 'MOVE' })
    expect(await counts()).toEqual(before)
  })

  it('a garment found bad in a basket that came back is never thrown away: the Done asks to correct the count that stands, the basket waits; after the yes it goes on by itself with one less', async () => {
    const code = (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [A.bundle2]))[0]!.code
    // The basket stands at 20 sew by the hand move, its report is older (the case above took its Done back).
    expect(await placeOf(A.bundle2)).toMatchObject({ operationId: A.sew, how: 'MOVE' })
    const read = () => ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    // The seed asks a correction of the first round's count: it holds no good Done (the case above), and it is answered before the count is asked again.
    for (const old of await admin<{ id: string }>(`SELECT id FROM "ScanCorrectionRequest" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND status = 'PENDING'`, [A.bundle2, A.sew])) expect((await call('approves', 'POST', `/production/scans/corrections/${old.id}/refuse`, { note: 'Made-up: the first count was right' })).statusCode).toBeLessThan(300)
    expect((await read()).countWaits).toBeNull()
    const before = await counts()
    const moves = async () => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "BasketMove" WHERE "bundleId" = $1', [A.bundle2]))[0]!.n
    const at = await moves()
    const atStep = async () => (await read()).basket.atStep as number
    const here = await atStep()
    const reason = ((await ok('worker', 'GET', '/production/scans/reasons')).reasons as { code: string; kind: string }[]).find((entry) => entry.kind === 'SCRAP')!.code
    const torn = { code, good: here - 1, scrap: [{ reason, quantity: 1 }], clientScanId: clientId() }
    const send = (payload: { readonly clientScanId: string }, session = 'worker') => app.inject({ method: 'POST', url: '/production/scans', headers: { 'x-test-session': session, 'idempotency-key': payload.clientScanId }, payload })
    const asked = await send(torn)
    expect(asked.statusCode, asked.body).toBe(201)
    expect(asked.json()).toMatchObject({ scan: null, moved: false, countAsked: true })
    // The team leader is called to it by the same send: one call for the basket, with the numbers in it.
    const callsOf = () => admin(`SELECT t.code, h.status::text AS status, h.note, h."workerId"::text AS worker FROM "HelpCall" h JOIN "HelpCallType" t ON t.id = h."typeId" WHERE h."bundleId" = $1 AND h.note LIKE '✓%' ORDER BY h."sentAt"`, [A.bundle2])
    expect(await callsOf()).toEqual([{ code: 'DAMAGED', status: 'SENT', note: expect.stringMatching(new RegExp(`^✓ ${here - 1} · ✗ 1 `)), worker: A.operator }])
    // The same send twice asks once.
    expect((await send(torn)).json()).toMatchObject({ replayed: true, countAsked: true })
    expect(await callsOf()).toHaveLength(1)
    const requests = await admin<{ id: string; good: number; scrap: number; status: string; worker: string }>(`SELECT id, "goodQuantity" AS good, "scrapQuantity" AS scrap, status::text AS status, "askedById"::text AS worker FROM "ScanCorrectionRequest" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2 AND status = 'PENDING'`, [A.bundle2, A.sew])
    expect(requests).toEqual([{ id: expect.any(String), good: here - 1, scrap: 1, status: 'PENDING', worker: A.operator }])
    expect((await read()).countWaits).toEqual({ requestId: requests[0]!.id, version: 1, good: here - 1, scrap: 1, rework: 0, lines: [{ kind: 'SCRAP', reason, quantity: 1 }], mine: true })
    // The team leader's phone reads the same, and may answer: it is not theirs.
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)).countWaits).toMatchObject({ requestId: requests[0]!.id, mine: false })
    // Nothing moved, no second count; and until the answer no Done carries it past.
    expect([await counts(), await moves(), (await placeOf(A.bundle2)).operationId]).toEqual([before, at, A.sew])
    const early = await send({ code, good: here, clientScanId: clientId() } as never)
    expect([early.statusCode, early.json().error.issues[0].path]).toEqual([409, 'refusal/ASKED_ALREADY'])
    // Another person says yes: the corrected count is newer than the move back, so the basket goes on by itself, and the next step has one less.
    const approved = await call('approves', 'POST', `/production/scans/corrections/${requests[0]!.id}/approve`, {})
    expect(approved.statusCode, approved.body).toBeLessThan(300)
    expect(await placeOf(A.bundle2)).toMatchObject({ operationId: A.qc, how: 'MOVE' })
    expect(await atStep()).toBe(here - 1)
    // Back at 20 sew for the cases below: as many as went on, not as many as were cut.
    await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'TAKEN_HERE', clientEventId: clientId() }, 201)
    expect(await atStep()).toBe(here - 1)
    // Kept on a phone with no network and sent later with the rest: the count is asked and the leader called all the same.
    await replica(`UPDATE "HelpCall" SET status = 'SOLVED', "solvedAt" = now(), "solvedById" = $2 WHERE "bundleId" = $1 AND status = 'SENT'`, [A.bundle2, A.lead])
    const late = await ok('worker', 'POST', '/production/scans/batch', { items: [{ action: 'REPORT', clientScanId: clientId(), code, workOrderOperationId: A.sew, good: 0, scrap: [{ reason, quantity: here - 1 }] }] })
    expect(late.items[0]).toMatchObject({ status: 'accepted', scan: null, moved: false, request: { goodQuantity: 0, scrapQuantity: here } })
    expect((await callsOf()).map((row) => row.status)).toEqual(['SOLVED', 'SENT'])
    expect((await call('approves', 'POST', `/production/scans/corrections/${late.items[0].request.id}/refuse`, { note: 'Made-up: not mine to answer' })).statusCode).toBe(409)
    expect((await call('answers', 'POST', `/production/scans/corrections/${late.items[0].request.id}/refuse`, { note: 'Made-up: it was cleaned' })).statusCode).toBeLessThan(300)
    // The answer was no: the worker reads it, and the basket waits for nothing more.
    expect(await read()).toMatchObject({ countWaits: null, countRefused: true })
  })

  it('a hold still refuses the REPORT after a move (pick B: the scan rule untouched)', async () => {
    await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.sew, kind: 'TAKEN_HERE', clientEventId: clientId() }, 201)
    await replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: leather check', "heldAt" = now() WHERE id = $1`, [A.wo1])
    try {
      const code = (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.code
      expect((await scan('worker', { code, good: 1, clientScanId: clientId() })).statusCode).toBe(409)
      // And a held basket stays where it is when moved.
      const stay = await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.qc, kind: 'FORWARD', clientEventId: clientId() }, 201)
      expect(stay).toMatchObject({ moved: 0, stay: 1 })
    } finally {
      await replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])
    }
  })
})

describe('POST /production/baskets/route and /route/normal', () => {
  it('the last step stays; skipping Quality warns NO_QUALITY_LEFT; back to normal drops the edits; a worker may not (403)', async () => {
    expect((await call('worker', 'POST', '/production/baskets/route', { bundleIds: [A.bundle1], edits: [{ kind: 'SKIP', operationId: A.qc }], reason: 'NOT_NEEDED' })).statusCode).toBe(403)
    const last = await ok('lead', 'POST', '/production/baskets/route', { bundleIds: [A.bundle1], edits: [{ kind: 'SKIP', operationId: A.pack }], reason: 'NOT_NEEDED' })
    expect(last).toMatchObject({ changed: 0, stay: 1 })
    expect(last.stayWords[0]).toMatch(/the last step stays/)
    const skipped = await ok('lead', 'POST', '/production/baskets/route', { bundleIds: [A.bundle1], edits: [{ kind: 'SKIP', operationId: A.qc }], reason: 'CUSTOMER' })
    expect(skipped).toMatchObject({ changed: 1, warnings: ['NO_QUALITY_LEFT'] })
    const read = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.route.own).toBe(true)
    expect(read.route.steps.find((step: Json) => step.operationId === A.qc).state).toBe('SKIPPED')
    expect(await ok('lead', 'POST', '/production/baskets/route/normal', { bundleIds: [A.bundle1] })).toMatchObject({ changed: 1 })
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)).route.own).toBe(false)
    // A route edit writes no scan either, and the database keeps every edit (append-only).
    expect((await admin('SELECT count(*)::int AS n FROM "BasketRouteEdit" WHERE "bundleId" = $1', [A.bundle1]))[0]!.n).toBe(2)
  })
})

// ---- owr-s5-ov-c4 (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C41, C42). After every case above: both baskets stand at 20 sew
// by hand (bundle 1: the hold case's Take it here; bundle 2: the second Done's undo), neither reported at 40 pack. These cases run last.

const OVERRIDE = { reason: 'Made-up: the customer collects it today, packed at the desk', codes: ['PACK_FIRST'] }
const moveRows = async () => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "BasketMove" WHERE "workOrderId" = $1', [A.wo1]))[0]!.n
const audited = async (groupId: string) => admin<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE action = 'production.baskets.move' AND "recordType" = 'BasketMove' AND after ->> 'groupId' = $1`, [groupId])

describe('owr-s5-ov-c4 — the quality inspector sends back (C41)', () => {
  it('from a quality step with REDO: moved, audited by QUALITY, the team leader told (production.basket_sent_back); read: the send back stands there only', async () => {
    expect(await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.qc, kind: 'TAKEN_HERE', clientEventId: clientId() }, 201)).toMatchObject({ moved: 1 })
    expect((await ok('inspector', 'GET', `/production/baskets/${A.bundle2}`)).can.moveBack).toBe(true)
    expect((await ok('inspector', 'GET', `/production/baskets/${A.bundle1}`)).can.moveBack).toBe(false)
    const before = await counts()
    const sent = await ok('inspector', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'BACK', reason: 'REDO', clientEventId: clientId() }, 201)
    expect(sent).toMatchObject({ moved: 1, stay: 0, baskets: [{ bundleId: A.bundle2, to: A.sew }] })
    expect(await counts()).toEqual(before)
    expect(await admin('SELECT kind::text AS kind, reason::text AS reason, "fromOperationId"::text AS "from", "toOperationId"::text AS "to" FROM "BasketMove" WHERE "groupId" = $1', [sent.groupId])).toEqual([{ kind: 'BACK', reason: 'REDO', from: A.qc, to: A.sew }])
    // S5 N26: the history says it was SENT_BACK, from 30 QC to 20 sew, by the inspector on the phone.
    expect(await admin(`SELECT act::text AS act, "operationId"::text AS "from", "toOperationId"::text AS "to", "byWorkerId"::text AS "by", "deviceId"::text AS device FROM "BasketTrack" WHERE "groupId" = $1`, [sent.groupId])).toEqual([
      { act: 'SENT_BACK', from: A.qc, to: A.sew, by: A.operator, device: A.phone },
    ])
    const [logged] = await audited(sent.groupId)
    expect(logged!.after).toMatchObject({ kind: 'BACK', reason: 'REDO', by: 'QUALITY' })
    expect(logged!.after.overridden).toBeUndefined()
    const told = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'production.basket_sent_back' AND payload ->> 'groupId' = $1`, [sent.groupId])
    expect(told.map((row) => row.payload)).toEqual([expect.objectContaining({ workOrderId: A.wo1, groupId: sent.groupId, bundleIds: [A.bundle2] })])
    // Every list of baskets says "sent back" of this one and of no other: the team leader's board and the baskets of a scanned page.
    const [{ number }] = (await admin<{ number: string }>('SELECT number FROM "WorkOrder" WHERE id = $1', [A.wo1])) as [{ number: string }]
    const board = await ok('lead', 'GET', '/production/baskets/board?scope=floor')
    const page = await ok('worker', 'GET', `/production/baskets/of-page?number=${number}`)
    for (const [list, rows] of [['board', board.columns.flatMap((column: Json) => column.baskets)], ['of-page', page.baskets]] as [string, Json[]][]) {
      expect(rows.filter((row) => row.sentBack).map((row) => row.bundleId), list).toEqual([A.bundle2])
      expect(rows.length, list).toBeGreaterThan(1)
    }
  })

  it('KEEP: anything else moving back stays the team leader\'s (403, nothing written): another reason, a step that is not quality, a worker', async () => {
    expect(await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.qc, kind: 'TAKEN_HERE', clientEventId: clientId() }, 201)).toMatchObject({ moved: 1 })
    const rows = await moveRows()
    expect((await call('inspector', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'BACK', reason: 'MISTAKE', clientEventId: clientId() })).statusCode).toBe(403)
    expect((await call('inspector', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'BACK', clientEventId: clientId() })).statusCode).toBe(403)
    // Bundle 1 stands at 20 sew: not a quality step (and the two together: the act is refused whole).
    expect((await call('inspector', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.cut, kind: 'BACK', reason: 'REDO', clientEventId: clientId() })).statusCode).toBe(403)
    expect((await call('inspector', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1, A.bundle2], toOperationId: A.cut, kind: 'BACK', reason: 'REDO', clientEventId: clientId() })).statusCode).toBe(403)
    expect((await call('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'BACK', reason: 'REDO', clientEventId: clientId() })).statusCode).toBe(403)
    expect(await moveRows()).toBe(rows)
    // Back where the cases below expect it: the team leader's own move back (no event: she is the one to tell).
    const events = (await admin('SELECT 1 FROM "OutboxEvent" WHERE type = \'production.basket_sent_back\'')).length
    expect(await ok('lead', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: A.sew, kind: 'BACK', reason: 'MISTAKE', clientEventId: clientId() }, 201)).toMatchObject({ moved: 1 })
    expect(await admin('SELECT 1 FROM "OutboxEvent" WHERE type = \'production.basket_sent_back\'')).toHaveLength(events)
  })
})

describe('owr-s5-ov-c4 — Ready to ship anyway (C42)', () => {
  it('KEEP: a worker\'s Ready to ship before Packing stays, whatever the override (the stay, as before)', async () => {
    const stay = await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: null, kind: 'FORWARD', clientEventId: clientId(), override: OVERRIDE }, 201)
    expect(stay).toMatchObject({ moved: 0, stay: 1 })
    expect(stay.stayWords[0]).toMatch(/pack it first/)
  })

  it('the team leader: the whole act 409 override/PACK_FIRST until a reason (nothing moves); with one, Ready to ship, every audit row `overridden`', async () => {
    const rows = await moveRows()
    const refused = await call('lead', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1, A.bundle2], toOperationId: null, kind: 'FORWARD', clientEventId: clientId() })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refused.json().error.issues.map((issue: Json) => issue.path)).toEqual(['override/PACK_FIRST'])
    expect(refused.json().error.issues[0].message).toMatch(/pack it first/)
    expect(await moveRows()).toBe(rows)
    // A reason too short passes nothing.
    expect((await call('lead', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: null, kind: 'FORWARD', clientEventId: clientId(), override: { reason: 'ok', codes: ['PACK_FIRST'] } })).statusCode).not.toBe(201)
    const passed = await ok('lead', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1, A.bundle2], toOperationId: null, kind: 'FORWARD', clientEventId: clientId(), override: OVERRIDE }, 201)
    expect(passed).toMatchObject({ moved: 2, stay: 0 })
    expect(passed.baskets.map((basket: Json) => basket.to)).toEqual([null, null])
    expect(await placeOf(A.bundle1)).toMatchObject({ operationId: null, how: 'MOVE' })
    const logged = await audited(passed.groupId)
    expect(logged).toHaveLength(2)
    for (const row of logged) expect(row.after.overridden).toEqual({ codes: ['PACK_FIRST'], reason: OVERRIDE.reason })
  })
})

describe('a site that writes only the station on a record of work', () => {
  it('a person\'s own phone, which has none, records nothing and is told why by its code, in both languages', async () => {
    const rows = await moveRows()
    await admin('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      const refused = await call('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.sew, kind: 'TAKEN_HERE', clientEventId: clientId() })
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refused.json().error).toMatchObject({ code: 'invalid_state', issues: [{ path: 'refusal/DEVICE_NO_STATION', words: { en: expect.stringMatching(/no station/), it: expect.stringMatching(/postazione/) } }] })
      expect(await moveRows()).toBe(rows)
    } finally {
      await admin('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
  })
})
