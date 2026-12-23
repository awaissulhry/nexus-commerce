import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Clock } from '@nexus/factory-domain/core/time'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon, type AndonSeed } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seedDepartmentId } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type OfficeContext, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { answerAsk, openDesignerAsks, openDesignerProblems, takeAsk } from './asks'
// owr-s5-7 step 2: the Design desk's "Design not clear" problem.
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { callWall } from './access'
import { runCallEscalation } from './escalation'
import { NOT_FOR_THE_FLOOR } from '../../../platform/files/floor-view' // owr-f1-wall3
import { fileStateOf, officeOnlyFile, uploadBody } from '../../../platform/files/testing/office-only' // owr-f1-wall3

/**
 * owb-fl3 (S5 server B; order workflow pick C) — problems and asks on a phone, on the local stack with the app's real routes: a
 * throwaway PostgreSQL 17 database from the migrations (the runtime logins, row-level security and the help-call guards are
 * real), the factory-db seeds up to the line's signals (plant A1 names workers; its help-call types include the floor's problems
 * MATERIAL, DAMAGED, UNCLEAR, MACHINE, PAPER and asks ASK_LOGO … ASK_OTHER, escalating after 10 minutes; plant B1 has PAPER only),
 * and a made-up PHONE of A1's operator whose session's department pick is set by hand (POST /floor/session/department is fl1's).
 * Written, not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/calls/floor-calls`.
 *
 * owr-s5-ov-c1 (pin moved; C51): a phone call without a department pick (or with a department of no station) goes to the site's team
 * leaders by the basket's own team's line — no longer NO_STATION; a basket of another team never goes to the caller's team.
 * Walls: a call of another site's type → 404; a file on someone
 * else's call refused; escalation sets escalatedAt once and never for SOLVED / CANCELLED; the floor's read of a basket's calls
 * carries no person and no office note beyond the answer; another customer's basket is not found in the office.
 */

let h: Harness
let app: FastifyInstance
let andon: AndonSeed | undefined

const ns = { a: 'calls-floor-a', b: 'calls-floor-b' } as const
const idOf = (namespace: string, key: string) => seedUuid(namespace, key)
const A = {
  tenant: idOf(ns.a, 'tenant'),
  actor: idOf(ns.a, 'actor'),
  companyA: idOf(ns.a, 'company:A'),
  companyB: idOf(ns.a, 'company:B'),
  siteA1: idOf(ns.a, 'site:A1'),
  siteB1: idOf(ns.a, 'site:B1'),
  sew1: idOf(ns.a, 'site:A1:station:SEW-01'),
  sew2: idOf(ns.a, 'site:A1:station:SEW-02'),
  operator: idOf(ns.a, 'worker:A1:operator'),
  lead: idOf(ns.a, 'worker:A1:lead'),
  wo1: idOf(ns.a, 'production:work-order:WO-0001'),
  bundle1: idOf(ns.a, 'production:bundle:WO-0001:1'),
  // owr-s5-2 step 5a: a second basket of WO-0001 (seed/production.ts).
  bundle2: idOf(ns.a, 'production:bundle:WO-0001:2'),
  // owr-s5-ov-c1 (C51): the line team L1-A on line L1 (seed/people.ts).
  teamA: idOf(ns.a, 'people:team:A1:L1-A'),
  lineL1: idOf(ns.a, 'site:A1:line:L1'),
  sewing: seedDepartmentId(ns.a, 4),
  molding: seedDepartmentId(ns.a, 8),
  phone: newId(),
  phoneSession: newId(),
  sew2Tablet: newId(),
  otherPhone: newId(),
}

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (grants: Grant[], actorId: string = newId()): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId, grants })
const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  manager: office([grant(['production.calls.view', 'production.calls.answer', 'production.calls.manage'])], A.actor),
  companyB: office([grant(['production.calls.view', 'production.calls.answer'], [A.companyB])]),
  phone: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  sew2: floorAt(A.sew2Tablet, A.lead, ['floor.work']),
  otherPhone: floorAt(A.otherPhone, A.lead, ['floor.work']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `fl3-${run}-${++keys}`
let cid = 0
const clientId = () => `call-${run}-${++cid}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: 'GET' | 'POST', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const refusalOf = (error: Json): string => String(error.issues?.[0]?.path ?? '')
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...keysOf(item)]) : []
const PERSON_KEYS = /^(workerId|employeeId|caller|seenBy|seenById|onTheWayById|solvedById|cancelledById|createdById|userId|name|note)$/
const at = (date: Date): Clock => ({ now: () => date }) as Clock
const quiet = { info() {}, warn() {}, error() {} } as never
const typeOf = async (code: string, siteId = A.siteA1) => (await admin<{ id: string }>('SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND code = $2', [siteId, code]))[0]!.id
/** `told` false: taken over from their last session, not said today. */
const pick = async (departmentId: string | null, stationId: string | null, told = departmentId !== null) => admin('UPDATE "FloorSession" SET "departmentId" = $2, "stationId" = $3, "placeToldAt" = CASE WHEN $4 THEN now() END WHERE id = $1', [A.phoneSession, departmentId, stationId, told])
const callRow = async (id: string) => (await admin('SELECT status::text AS status, "stationId", "escalatedAt", "resolutionNote", spot FROM "HelpCall" WHERE id = $1', [id]))[0]!
/** owr-s5-ov-c1 (C51): the owner, with every trigger off for one statement (a fact the test sets: the team of an order). */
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
/** owr-s5-ov-c1 (C51): WO-0001's order is with this team (in charge) alone from now on. */
async function basketWith(teamId: string): Promise<void> {
  const [order] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle1],
  )
  expect(order, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [order!.id])
  await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order!.companyId, order!.partyId, A.siteA1, order!.id, teamId])
}

beforeAll(async () => {
  h = await startHarness('calls_floor')
  for (const namespace of [ns.a, ns.b]) {
    await seedCore({ db: h.database, namespace })
    await seedReasons({ db: h.database, namespace })
    const seeded = await seedAndon({ db: h.database, namespace })
    await seedNumbering({ db: h.database, namespace })
    if (namespace === ns.a) andon = seeded
  }
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // The operator's own phone (PHONE mode, their personal device) with a live session; a tablet at SEW-02.
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'STATION', 'Sewing tablet 2', 'TABLET', 'ACTIVE', now())`, [A.sew2Tablet, A.tenant, A.companyA, A.siteA1, A.sew2])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Leader phone', 'HANDHELD', 'ACTIVE', now())`, [A.otherPhone, A.tenant, A.companyA, A.siteA1, A.lead])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

let problemCallId: string
let askCallId: string

describe('the windows’ tiles: problems and asks are help-call types by code (settle 5)', () => {
  it('lists the site’s ACTIVE problem types in its order, and the asks with who answers them', async () => {
    const problems = await ok('phone', 'GET', '/production/calls/station/types?for=PROBLEM')
    expect(problems.types.map((type: Json) => type.code)).toEqual(['MATERIAL', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER'])
    expect(problems.types.every((type: Json) => type.to === null && type.active === true && type.escalateAfterMinutes === 10)).toBe(true)
    expect(problems.none).toBeNull()
    const asks = await ok('phone', 'GET', '/production/calls/station/types?for=ASK')
    expect(asks.types.map((type: Json) => [type.code, type.to])).toEqual([
      ['ASK_LOGO', 'DESIGNER'],
      ['ASK_PATCH', 'DESIGNER'],
      ['ASK_TO_PATCH', 'TEAM_LEADER'],
      ['ASK_UNCLEAR', 'DESIGNER'],
      ['ASK_OTHER', 'TEAM_LEADER'],
    ])
    // BASE-LANDED "known red" closed: the codes are in the HELP_CALL reason list now (words, not the bare code).
    expect(asks.types[0]).toMatchObject({ labelEn: 'Ask: logo missing', labelIt: 'Domanda: manca il logo' })
  })

  it('a switched-off type is not shown; none left → a sentence, never an empty box', async () => {
    await admin('UPDATE "HelpCallType" SET active = false WHERE "siteId" = $1 AND code LIKE $2', [A.siteA1, 'ASK_%'])
    const asks = await ok('phone', 'GET', '/production/calls/station/types?for=ASK')
    expect(asks.types).toEqual([])
    expect(asks.none).toMatch(/no ask tiles/)
    await admin('UPDATE "HelpCallType" SET active = true WHERE "siteId" = $1 AND code LIKE $2', [A.siteA1, 'ASK_%'])
  })
})

describe('a phone raises a problem at its department pick (settles 2–4)', () => {
  // owr-s5-ov-c1 (pin moved; design/finish-audit-2026-12-03/BLOCKS.md § 2 row C51, a BUG): these two were REFUSED NO_STATION ("Pick your
  // department first." / "This department has no station at this site. Ask the office to add one."). An andon call always reaches someone
  // now: it goes to the site's team leaders, by the first station of the basket's OWN team's line (calls/routed-station.ts).
  it('owr-s5-ov-c1 (C51): without a pick the call goes to the line of the basket’s team; no waiting is booked; the phone cancels it', async () => {
    await pick(null, null)
    await basketWith(A.teamA)
    const sent = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('DAMAGED'), clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
    // It hangs on a station of that team's line and says where to go: to the basket (no place is known), never that station or its line.
    expect(sent).toMatchObject({ existing: false, call: { status: 'SENT', station: { id: A.sew1, code: expect.stringMatching(/^B-/) }, saidPlace: { name: null }, line: null, bundle: { id: A.bundle1 } } })
    expect(await admin('SELECT id FROM "OffStandardEntry" WHERE "helpCallId" = $1', [sent.call.id])).toEqual([])
    expect((await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})).call).toMatchObject({ status: 'CANCELLED' })
  })

  it('owr-s5-ov-c1 (C51): a department with no station — who may see holds: another team’s basket goes to THAT team’s line, never the caller’s', async () => {
    await pick(A.molding, null)
    // A made-up "Night team" on a made-up line with one station of its own; the basket's order is with it now.
    const night = { team: newId(), line: newId(), station: newId() }
    const centre = (await admin<{ workCentreId: string }>('SELECT "workCentreId" FROM "Station" WHERE id = $1', [A.sew1]))[0]!.workCentreId
    await admin(`INSERT INTO "Line" (id, "tenantId", "companyId", "siteId", code, name, status, "updatedAt") VALUES ($1, $2, $3, $4, $5, 'Made-up night line', 'ACTIVE', now())`, [night.line, A.tenant, A.companyA, A.siteA1, `NL-${run}`])
    await admin(`INSERT INTO "Station" (id, "tenantId", "companyId", "siteId", "lineId", "workCentreId", code, name, status, "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'Made-up night station', 'ACTIVE', now())`, [night.station, A.tenant, A.companyA, A.siteA1, night.line, centre, `NT-${run}`])
    await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", "lineId", code, name) VALUES ($1, $2, $3, $4, $5, $6, 'Night team')`, [night.team, A.tenant, A.companyA, A.siteA1, night.line, `NT-${run}`])
    await basketWith(night.team)
    try {
      const sent = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('DAMAGED'), clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
      // The department the phone picked is the place it says.
      expect(sent.call).toMatchObject({ station: { id: night.station }, saidPlace: { name: expect.any(String) }, line: null })
      expect((await admin<{ lineId: string }>('SELECT "lineId" FROM "HelpCall" WHERE id = $1', [sent.call.id]))[0]!.lineId).toBe(night.line)
      expect((await callRow(sent.call.id)).stationId).not.toBe(A.sew1)
      await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
      // A call about no basket: the site's team leaders by the caller's own team (or the first team with a lead): line L1.
      const general = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('MACHINE'), clientEventId: clientId(), workOrderId: A.wo1 }, 201)
      // It hangs there and says the place it knows: the department the phone picked, never that station or its line.
      expect(general.call).toMatchObject({ station: { id: A.sew1 }, saidPlace: { name: expect.any(String) }, line: null, note: null })
      await ok('phone', 'POST', `/production/calls/station/${general.call.id}/cancel`, {})
    } finally {
      await basketWith(A.teamA)
    }
  })

  it('with the pick the call goes to its station; no waiting is booked for a phone; a second tap answers the open call', async () => {
    await pick(A.sewing, A.sew1)
    const sent = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('DAMAGED'), clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
    problemCallId = sent.call.id
    expect(sent.call).toMatchObject({ station: { id: A.sew1 }, bundle: { id: A.bundle1 }, status: 'SENT' })
    expect((await callRow(problemCallId)).stationId).toBe(A.sew1)
    expect(await admin('SELECT id FROM "OffStandardEntry" WHERE "helpCallId" = $1', [problemCallId])).toEqual([])
    // owr-s5-2 step 5a (D5): moved to the new truth — the open call answers a second tap of the SAME basket (per station + type + basket).
    const again = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('DAMAGED'), clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 200)
    expect(again).toMatchObject({ existing: true, call: { id: problemCallId, bundle: { id: A.bundle1 } } })
  })

  it('a type of another site is not found', async () => {
    expect((await call('phone', 'POST', '/production/calls/station', { typeId: await typeOf('PAPER', A.siteB1), clientEventId: clientId() })).statusCode).toBe(404)
  })
})

describe('a photo, a voice note and the spot on the caller’s own open call', () => {
  const photo = { originalName: 'damage.jpg', contentType: 'image/jpeg', sizeBytes: 2048, sha256: 'a'.repeat(64) }
  it('announces a PHOTO of the HelpCall shared with the site’s floor', async () => {
    const answer = await ok('phone', 'POST', `/production/calls/${problemCallId}/files`, photo, 201)
    expect(answer.file).toMatchObject({ recordType: 'HelpCall', recordId: problemCallId, kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: A.siteA1 })
    expect(answer.upload.method).toBe('PUT')
    // owr-s5-9: a photo never takes a length.
    expect((await admin<{ seconds: number | null }>('SELECT "durationSeconds" AS seconds FROM "StoredFile" WHERE id = $1', [answer.file.id]))[0]!.seconds).toBeNull()
  })
  // owr-s5-9 step 2 (design chat.js:90 "Voice · 0:06"): a floor voice note keeps its length.
  it('announces an AUDIO voice note of the HelpCall: it keeps the phone’s length in whole seconds (StoredFile.durationSeconds), once', async () => {
    const voice = { originalName: 'say.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: 'b'.repeat(64), durationSeconds: 11.6 }
    const answer = await ok('phone', 'POST', `/production/calls/${problemCallId}/files`, voice, 201)
    expect(answer.file).toMatchObject({ recordType: 'HelpCall', recordId: problemCallId, kind: 'AUDIO' })
    expect((await admin<{ seconds: number | null }>('SELECT "durationSeconds" AS seconds FROM "StoredFile" WHERE id = $1', [answer.file.id]))[0]!.seconds).toBe(12)
    expect(await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = 'StoredFile' AND "recordId" = $1 AND action = 'files.voiceLength'`, [answer.file.id])).toEqual([{ after: { durationSeconds: 12 } }])
  })
  it('REFUSED: a voice note without its length, a video, and a file on someone else’s call', async () => {
    expect(refusalOf(await no('phone', 'POST', `/production/calls/${problemCallId}/files`, { ...photo, originalName: 'say.webm', contentType: 'audio/webm' }, 400))).toBe('body/durationSeconds')
    expect(refusalOf(await no('phone', 'POST', `/production/calls/${problemCallId}/files`, { ...photo, originalName: 'clip.mp4', contentType: 'video/mp4' }, 400))).toBe('body/contentType')
    expect(refusalOf(await no('sew2', 'POST', `/production/calls/${problemCallId}/files`, photo, 409))).toBe('refusal/NOT_YOUR_CALL')
  })

  // ---- owr-f1-wall3 (the floor file walls, row 4): the phone completes only a file shared with ITS floor -----------------------------
  // Before: the complete asked id, the call and PHOTO/AUDIO only, through the site's SYSTEM uploader, and answered the office view (a help
  // call is no module-owned record: the office may file its own files on it).
  it('owr-f1-wall3: the phone and an OFFICE-ONLY file of its call (available or pending) → 404 as an unknown id, unnamed, unchanged; its own photo the floor view', async () => {
    const companyId = (await admin<{ companyId: string }>('SELECT s."companyId"::text AS "companyId" FROM "HelpCall" c JOIN "Site" s ON s.id = c."siteId" WHERE c.id = $1', [problemCallId]))[0]!.companyId
    const url = `/production/calls/${problemCallId}/files`
    const query = (sql: string, values: unknown[]) => admin(sql, values)
    const spec = { tenantId: A.tenant, companyId, recordType: 'HelpCall', recordId: problemCallId, kind: 'PHOTO' } as const
    const unknown = await call('phone', 'POST', `${url}/${newId()}/complete`)
    expect(unknown.statusCode).toBe(404)
    for (const status of ['AVAILABLE', 'PENDING_UPLOAD'] as const) {
      const office = await officeOnlyFile(query, { ...spec, status })
      const before = await fileStateOf(query, office.id)
      const refusedNow = await call('phone', 'POST', `${url}/${office.id}/complete`)
      expect(refusedNow.statusCode, `${status}: ${refusedNow.body}`).toBe(404)
      expect(refusedNow.json().error.message, status).toBe(unknown.json().error.message)
      for (const secret of [office.name, office.sha]) expect(refusedNow.body, status).not.toContain(secret)
      expect(await fileStateOf(query, office.id), status).toEqual(before)
    }
    const { bytes, body } = uploadBody('damage-2.jpg', 'image/jpeg')
    const announced = await ok('phone', 'POST', url, body, 201)
    expect((await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })).statusCode).toBe(200)
    const own = (await ok('phone', 'POST', `${url}/${announced.file.id}/complete`)).file
    expect(own).toMatchObject({ status: 'AVAILABLE', visibility: ['OFFICE', 'FLOOR'] })
    for (const column of NOT_FOR_THE_FLOOR) expect(own, column).not.toHaveProperty(column)
  })
  // ---- end owr-f1-wall3
  it('sets the spot 0–8 while the call is open', async () => {
    expect((await ok('phone', 'POST', `/production/calls/${problemCallId}/spot`, { spot: 4 })).spot).toBe(4)
    expect((await callRow(problemCallId)).spot).toBe(4)
    expect((await call('phone', 'POST', `/production/calls/${problemCallId}/spot`, { spot: 9 })).statusCode).toBe(400)
  })
})

describe('the escalation after the type’s minutes (R53)', () => {
  it('sets escalatedAt once, with its event; never again, never for a solved call', async () => {
    const sentAt = new Date((await admin<{ sentAt: Date }>('SELECT "sentAt" FROM "HelpCall" WHERE id = $1', [problemCallId]))[0]!.sentAt)
    expect((await runCallEscalation({ database: h.database, log: quiet, clock: at(new Date(sentAt.getTime() + 9 * 60_000)) })).escalated).toBe(0)
    const first = await runCallEscalation({ database: h.database, log: quiet, clock: at(new Date(sentAt.getTime() + 11 * 60_000)) })
    expect(first.escalated).toBeGreaterThanOrEqual(1)
    const escalatedAt = (await callRow(problemCallId)).escalatedAt
    expect(escalatedAt).not.toBeNull()
    const events = await admin('SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2', ['help_call.escalated', problemCallId])
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toMatchObject({ callId: problemCallId, code: 'DAMAGED', bundleId: A.bundle1, minutes: 11 })
    await runCallEscalation({ database: h.database, log: quiet, clock: at(new Date(sentAt.getTime() + 30 * 60_000)) })
    expect((await callRow(problemCallId)).escalatedAt).toEqual(escalatedAt)
    expect(await admin('SELECT id FROM "OutboxEvent" WHERE type = $1 AND subject = $2', ['help_call.escalated', problemCallId])).toHaveLength(1)
  })

  it('a SOLVED or CANCELLED call is never escalated', async () => {
    const sent = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('MACHINE'), clientEventId: clientId(), workOrderId: A.wo1 }, 201)
    await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/solve`, {})
    await runCallEscalation({ database: h.database, log: quiet, clock: at(new Date(Date.now() + 60 * 60_000)) })
    expect((await callRow(sent.call.id)).escalatedAt).toBeNull()
  })
})

describe('the floor’s asks to the designer (S2’s Design desk) and "An answer for you"', () => {
  it('an ask to the designer is listed ASKED, taken, answered; the basket reads the answer and nobody', async () => {
    const sent = await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('ASK_LOGO'), clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
    askCallId = sent.call.id
    await ok('phone', 'POST', '/production/calls/station', { typeId: await typeOf('ASK_OTHER'), clientEventId: clientId(), workOrderId: A.wo1 }, 201)
    const managerCaller = callerFor(h.database, { ...(SESSIONS.manager as SessionContext), requestId: `fl3-${run}` } as RequestContext)
    const listed = await managerCaller.withClient((db) => openDesignerAsks(db, { companyId: A.companyA }))
    expect(listed.map((ask) => ask.typeCode)).toEqual(['ASK_LOGO'])
    expect(listed[0]).toMatchObject({ callId: askCallId, to: 'DESIGNER', state: 'ASKED', bundleId: A.bundle1, workOrderId: A.wo1 })
    expect(keysOf(listed).filter((key) => PERSON_KEYS.test(key))).toEqual([])

    await takeAsk(managerCaller, askCallId, freshKey())
    expect((await managerCaller.withClient((db) => openDesignerAsks(db, { companyId: A.companyA })))[0]!.state).toBe('TAKEN')
    // owr-s5-f1 (FLOOR finish audit rows 1-2): the basket's department now, and WITH_CUSTOMER once the office passed it to the customer
    // (the order page's ask-customer step writes these two columns; here by the admin, as the test's other set-ups).
    const taken = (await managerCaller.withClient((db) => openDesignerAsks(db, { companyId: A.companyA })))[0]!
    expect(taken.customerAskedAt).toBeNull()
    expect(taken.department === null || typeof taken.department.shortName === 'string').toBe(true)
    await admin('UPDATE "HelpCall" SET "customerAskedAt" = now(), "customerAskedById" = $2 WHERE id = $1', [askCallId, A.actor])
    const relayed = (await managerCaller.withClient((db) => openDesignerAsks(db, { companyId: A.companyA })))[0]!
    expect(relayed).toMatchObject({ callId: askCallId, state: 'WITH_CUSTOMER' })
    expect(typeof relayed.customerAskedAt).toBe('string')
    expect(keysOf(relayed).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    await answerAsk(managerCaller, askCallId, 'The logo is on page 2 of the design.', freshKey())
    expect((await callRow(askCallId))).toMatchObject({ status: 'SOLVED', resolutionNote: 'The logo is on page 2 of the design.' })
    expect(await managerCaller.withClient((db) => openDesignerAsks(db, { companyId: A.companyA }))).toEqual([])

    const read = await ok('phone', 'GET', `/production/baskets/${A.bundle1}/calls`)
    const answered = read.calls.find((entry: Json) => entry.id === askCallId)
    expect(answered).toMatchObject({ typeCode: 'ASK_LOGO', group: 'ASK', to: 'DESIGNER', state: 'SOLVED', open: false, answer: 'The logo is on page 2 of the design.' })
    // The floor's read names nobody and carries no office note beyond the answer.
    expect(keysOf(read).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    const problem = read.calls.find((entry: Json) => entry.id === problemCallId)
    expect(problem).toMatchObject({ group: 'PROBLEM', open: true, escalated: true, answer: null, spot: 4 })
  })

  it('REFUSED: taking an ask that is not the designer’s; another customer’s basket is not found in the office', async () => {
    const managerCaller = callerFor(h.database, { ...(SESSIONS.manager as SessionContext), requestId: `fl3-${run}-2` } as RequestContext)
    await expect(takeAsk(managerCaller, problemCallId, freshKey())).rejects.toMatchObject({ issues: [{ path: 'refusal/NOT_AN_ASK' }, { path: 'fix' }] })
    expect((await call('companyB', 'GET', `/production/baskets/${A.bundle1}/calls`)).statusCode).toBe(404)
    expect((await call('manager', 'GET', `/production/baskets/${A.bundle1}/calls`)).statusCode).toBe(200)
  })
})

void andon

// ---- owr-s5-2 step 5a (lane owr-, S5 the floor; D5, the Owner's yes; BASE owr-b-8; P/fplus.js: every basket its own red card) -------------
describe('owr-s5-2 — one open help call per station + type + BASKET', () => {
  const OPEN = ['SENT', 'SEEN', 'ON_THE_WAY']
  const openAt = async (typeId: string) =>
    admin<{ id: string; bundleId: string | null }>('SELECT id, "bundleId" FROM "HelpCall" WHERE "stationId" = $1 AND "typeId" = $2 AND status::text = ANY($3::text[]) ORDER BY "sentAt", id', [A.sew1, typeId, OPEN])
  const raise = (typeId: string, bundleId: string | null, status: number) =>
    ok('phone', 'POST', '/production/calls/station', { typeId, clientEventId: clientId(), workOrderId: A.wo1, ...(bundleId ? { bundleId } : {}) }, status)

  it('two baskets of one department are two open calls (two red cards); the same basket again answers its own call ("Already told")', async () => {
    await pick(A.sewing, A.sew1)
    const type = await typeOf('UNCLEAR')
    const first = await raise(type, A.bundle1, 201)
    const second = await raise(type, A.bundle2, 201)
    expect(second).toMatchObject({ existing: false, call: { station: { id: A.sew1 }, bundle: { id: A.bundle2 } } })
    expect(second.call.id).not.toBe(first.call.id)
    expect((await openAt(type)).map((row) => row.bundleId).sort()).toEqual([A.bundle1, A.bundle2].sort())
    // The same basket again: its open call, nothing new (the phone says "Already told for <its code>").
    const again = await raise(type, A.bundle1, 200)
    expect(again).toMatchObject({ existing: true, call: { id: first.call.id, bundle: { id: A.bundle1 } } })
    expect(await openAt(type)).toHaveLength(2)
  })

  it('a call about no basket keeps one per station + type, beside the baskets\' calls', async () => {
    const type = await typeOf('UNCLEAR')
    const none = await raise(type, null, 201)
    expect(none.call.bundle ?? null).toBeNull()
    const noneAgain = await raise(type, null, 200)
    expect(noneAgain).toMatchObject({ existing: true, call: { id: none.call.id } })
    expect(await openAt(type)).toHaveLength(3)
  })

  it('each basket\'s call escalates on its own: one escalation and one event per call', async () => {
    const type = await typeOf('UNCLEAR')
    const calls = (await openAt(type)).filter((row) => row.bundleId !== null)
    expect(calls).toHaveLength(2)
    const latest = Math.max(...(await admin<{ sentAt: Date }>('SELECT "sentAt" FROM "HelpCall" WHERE id = ANY($1::uuid[])', [calls.map((row) => row.id)])).map((row) => new Date(row.sentAt).getTime()))
    await runCallEscalation({ database: h.database, log: quiet, clock: at(new Date(latest + 11 * 60_000)) })
    for (const row of calls) {
      expect((await callRow(row.id)).escalatedAt, row.bundleId!).not.toBeNull()
      const events = await admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2', ['help_call.escalated', row.id])
      expect(events).toHaveLength(1)
      expect(events[0]!.payload).toMatchObject({ callId: row.id, bundleId: row.bundleId })
    }
  })
})
// ---- end owr-s5-2 step 5a

// ---- owr-s5-7 step 2 (lane owr-, S5; LF2 shared-asks 2026-11-30 06:18; prototype office.js:79 + :91, the red card "Design not clear") ----
describe('owr-s5-7 — the Design desk reads the floor\'s "Design not clear" problem; "It is clear now" closes it', () => {
  const OPEN = ['SENT', 'SEEN', 'ON_THE_WAY']
  let unclearCallId: string
  const managerCaller = () => callerFor(h.database, { ...(SESSIONS.manager as SessionContext), requestId: `s5-7-${run}-${++keys}` } as RequestContext)
  const problemsOf = (input: Parameters<typeof openDesignerProblems>[1]) => managerCaller().withClient((db) => openDesignerProblems(db, input))
  const openUnclear = async () =>
    (await admin<{ id: string }>(`SELECT c.id FROM "HelpCall" c JOIN "HelpCallType" t ON t.id = c."typeId" WHERE c."tenantId" = $1 AND t.code = 'UNCLEAR' AND c.status::text = ANY($2::text[]) ORDER BY c.id`, [A.tenant, OPEN])).map((row) => row.id)
  const orderOfBundle = async (bundleId: string) =>
    (await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1', [bundleId]))[0]!.id
  /** A person of the office limited to some customers (the brand wall), with the answer right. */
  const limitedTo = (parties: string[]): OfficeContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), requestId: `s5-7-${run}-limited`, grants: [{ permissions: ['production.calls.answer'], companies: 'all', sites: 'all', parties }] }) as unknown as OfficeContext

  beforeAll(() => {
    // The real Factory designer template (it holds production.calls.answer for the floor's asks); one limited to another customer.
    SESSIONS.designer = office([grant(templateOf('designer')!.permissions as Permission[])])
    SESSIONS.designerOther = office([{ permissions: ['production.calls.answer'], companies: 'all', sites: 'all', parties: [newId()] }])
  })

  it('lists the open UNCLEAR problems of the company as kind PROBLEM, oldest first; never another problem, never an ask; nobody named', async () => {
    await pick(A.sewing, A.sew1)
    const sent = await call('phone', 'POST', '/production/calls/station', { typeId: await typeOf('UNCLEAR'), clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 })
    expect([200, 201], sent.body).toContain(sent.statusCode)
    unclearCallId = sent.json().call.id
    const listed = await problemsOf({ companyId: A.companyA })
    expect(listed.map((problem) => problem.callId).sort()).toEqual((await openUnclear()).sort())
    expect(listed.every((problem) => problem.kind === 'PROBLEM' && problem.typeCode === 'UNCLEAR' && problem.to === 'DESIGNER')).toBe(true)
    expect(listed.find((problem) => problem.callId === unclearCallId)).toMatchObject({ bundleId: A.bundle1, workOrderId: A.wo1, basketCode: expect.any(String), salesOrderId: await orderOfBundle(A.bundle1), state: 'ASKED' })
    const sinces = listed.map((problem) => problem.since)
    expect(sinces).toEqual([...sinces].sort())
    // The DAMAGED problem is the team leader's, an ask is the ask card's (openDesignerAsks), never here — and the asks never list a problem.
    expect(listed.map((problem) => problem.callId)).not.toContain(problemCallId)
    expect(listed.map((problem) => problem.callId)).not.toContain(askCallId)
    expect((await managerCaller().withClient((db) => openDesignerAsks(db, { companyId: A.companyA }))).map((ask) => ask.callId)).not.toContain(unclearCallId)
    expect(keysOf(listed).filter((key) => PERSON_KEYS.test(key))).toEqual([])
  })

  it('the walls: only the orders given (none given: none), only the company, the brand wall (another customer\'s calls are left out)', async () => {
    const order = await orderOfBundle(A.bundle1)
    expect(await problemsOf({ companyId: A.companyA, orderIds: [] })).toEqual([])
    expect(await problemsOf({ companyId: A.companyA, orderIds: [newId()] })).toEqual([])
    expect((await problemsOf({ companyId: A.companyA, orderIds: [order] })).map((problem) => problem.callId)).toContain(unclearCallId)
    expect(await problemsOf({ companyId: A.companyB })).toEqual([])
    expect(await problemsOf({ companyId: A.companyA, wall: callWall(limitedTo([newId()]), 'production.calls.answer') })).toEqual([])
    const party = (await admin<{ partyId: string }>('SELECT "partyId"::text AS "partyId" FROM "WorkOrder" WHERE id = $1', [A.wo1]))[0]!.partyId
    expect((await problemsOf({ companyId: A.companyA, wall: callWall(limitedTo([party]), 'production.calls.answer') })).map((problem) => problem.callId)).toContain(unclearCallId)
  })

  it('REFUSED: "It is clear now" on another code (409 refusal/NOT_UNCLEAR, the call stays as it was); another customer\'s or an unknown call → 404; the floor has no such door', async () => {
    expect(refusalOf(await no('designer', 'POST', `/production/calls/${problemCallId}/clear-now`, {}, 409))).toBe('refusal/NOT_UNCLEAR')
    expect((await callRow(problemCallId)).status).not.toBe('SOLVED')
    expect(refusalOf(await no('designer', 'POST', `/production/calls/${askCallId}/clear-now`, {}, 409))).toBe('refusal/NOT_UNCLEAR')
    expect((await no('designerOther', 'POST', `/production/calls/${unclearCallId}/clear-now`, {}, 404)).message).toBe('Call not found.')
    expect((await no('companyB', 'POST', `/production/calls/${unclearCallId}/clear-now`, {}, 404)).message).toBe('Call not found.')
    await no('designer', 'POST', `/production/calls/${newId()}/clear-now`, {}, 404)
    expect([401, 403]).toContain((await call('phone', 'POST', `/production/calls/${unclearCallId}/clear-now`, {})).statusCode)
    expect(OPEN).toContain((await callRow(unclearCallId)).status)
  })

  it('"It is clear now" (the designer): SOLVED with CLEAR_NOW and no words; it leaves the desk; the worker\'s basket reads it Solved; again → refused', async () => {
    await ok('designer', 'POST', `/production/calls/${unclearCallId}/clear-now`, {})
    const [row] = await admin('SELECT status::text AS status, "resolutionCode", "resolutionNote" FROM "HelpCall" WHERE id = $1', [unclearCallId])
    expect(row).toEqual({ status: 'SOLVED', resolutionCode: 'CLEAR_NOW', resolutionNote: null })
    expect((await problemsOf({ companyId: A.companyA })).map((problem) => problem.callId)).not.toContain(unclearCallId)
    const read = await ok('phone', 'GET', `/production/baskets/${A.bundle1}/calls`)
    expect(read.calls.find((entry: Json) => entry.id === unclearCallId)).toMatchObject({ typeCode: 'UNCLEAR', group: 'PROBLEM', state: 'SOLVED', open: false, answer: null })
    expect(keysOf(read).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    await no('designer', 'POST', `/production/calls/${unclearCallId}/clear-now`, {}, 409)
  })
})
// ---- end owr-s5-7 step 2

describe('a call for help goes out at once from an own phone where no department is picked', () => {
  const NOT_KNOWN = ['Place not known', 'Luogo non noto']

  it('sends, says that the place is not known, shows the sender their call, and never answers one person with the call of another', async () => {
    await pick(null, null)
    const typeId = await typeOf('MACHINE')
    const before = await ok('phone', 'GET', '/production/calls/station')
    expect(before.station).toBeNull()
    expect(before.tiles.length).toBeGreaterThan(0)

    const sent = await ok('phone', 'POST', '/production/calls/station', { typeId, clientEventId: clientId() }, 201)
    expect(sent).toMatchObject({ existing: false, call: { status: 'SENT', saidPlace: { name: null }, line: null, note: null } })
    expect(NOT_KNOWN).toContain(sent.call.station.code)

    // The sender reads their call, on its tile too; a second tap shows it.
    const after = await ok('phone', 'GET', '/production/calls/station')
    // What they called for from the department they had picked before stays theirs.
    expect(after.open.map((row: Json) => row.id)).toEqual([...before.open.map((row: Json) => row.id), sent.call.id])
    expect(after.tiles.find((tile: Json) => tile.type.id === typeId).open.id).toBe(sent.call.id)
    expect(await ok('phone', 'POST', '/production/calls/station', { typeId, clientEventId: clientId() })).toMatchObject({ existing: true, call: { id: sent.call.id } })

    // Another person, also at no station, calls for the same help: a call of their own.
    const other = await ok('otherPhone', 'POST', '/production/calls/station', { typeId, clientEventId: clientId() }, 201)
    expect(other.existing).toBe(false)
    expect(other.call.id).not.toBe(sent.call.id)
    expect((await ok('otherPhone', 'GET', '/production/calls/station')).open.map((row: Json) => row.id)).toEqual([other.call.id])
    await ok('otherPhone', 'POST', `/production/calls/station/${other.call.id}/cancel`, {})

    // Where they are is told after the call went out; the office reads that place, and words added later do not take it away.
    const told = await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/details`, { departmentId: A.sewing })
    const place = told.call.saidPlace.name as string
    expect(place).toBeTruthy()
    const words = await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/details`, { note: 'Made-up: the belt is loose' })
    expect(words.call).toMatchObject({ saidPlace: { name: place }, note: 'Made-up: the belt is loose', station: { code: place } })
    const office = await ok('manager', 'GET', `/production/calls/${sent.call.id}`)
    expect(office.call).toMatchObject({ saidPlace: { name: place }, station: { code: place }, note: 'Made-up: the belt is loose' })
    await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
  })

  it('the next morning the phone knows where they stood yesterday: no call names it, a person hurt least of all; it is asked, and what they say counts from then on', async () => {
    await pick(A.sewing, A.sew1, false)
    try {
      const read = await ok('phone', 'GET', '/production/calls/station')
      expect([read.station, read.stoodAt]).toEqual([null, A.sewing])
      for (const body of [{ code: 'SAFETY' }, { typeId: await typeOf('MACHINE') }]) {
        const sent = await ok('phone', 'POST', '/production/calls/station', { ...body, clientEventId: clientId() }, 201)
        // Out at once; whoever comes reads that the place is not known, never the station of yesterday.
        expect(sent.call).toMatchObject({ status: 'SENT', saidPlace: { name: null } })
        expect(NOT_KNOWN).toContain(sent.call.station.code)
        await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
      }
      // Said today ("Still at Stitching? Yes", or a pick): it is their place again, and nobody asks once more.
      await ok('phone', 'POST', '/floor/session/department', { departmentId: A.sewing, stationId: A.sew1 })
      expect(await ok('phone', 'GET', '/production/calls/station')).toMatchObject({ station: null, stoodAt: null, place: expect.anything() })
      // A department is said in words: the call names it, whatever station it hangs on.
      const now = await ok('phone', 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: clientId() }, 201)
      expect(now.call.saidPlace).toEqual({ name: expect.any(String) })
      await ok('phone', 'POST', `/production/calls/station/${now.call.id}/cancel`, {})
    } finally {
      await pick(null, null)
    }
  })

  it('a call from a station says its station; telling it a place is refused', async () => {
    const sent = await ok('sew2', 'POST', '/production/calls/station', { typeId: await typeOf('MACHINE'), clientEventId: clientId() }, 201)
    expect(sent.call).toMatchObject({ station: { id: A.sew2 }, saidPlace: null })
    await no('sew2', 'POST', `/production/calls/station/${sent.call.id}/details`, { departmentId: A.sewing }, 400)
    await ok('sew2', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
  })
})
