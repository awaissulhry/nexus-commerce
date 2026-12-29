import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { USUAL_CALLS } from '@nexus/factory-domain/production/calls/usual'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addRole, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { applyQueued } from '../../../platform/floor-sync/kinds'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { openDesignerAsks, openDesignerProblems } from './asks'
import { runCallEscalation } from './escalation'

/**
 * Who hears a call for help: every kind a site can have, every way of calling (a tile, about a basket, the red button; an own phone with and
 * without a department, a tablet at a station and at none; at once and kept with no network), and on WHICH screen of WHOM it stands. On the real
 * app, a throwaway database and real sign-ins of the floor. No worker of this factory has an office login but the leader of line 1. Every name
 * is made up.
 *
 *   Red team     the caller and its leader "red" (the team works on no line)
 *   L1-A         the seed's team of line 1; its leader "line"
 *   Green team   its leader "green"
 *   "inspector", "technician"; "aider", an operator the site names a first aider in one case; the office: "manager" (keeps the site's help calls), who is on no floor
 */

let h: Harness
let app: FastifyInstance
const ns = 'hears-a'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  /** An office person who keeps the site's help calls and is on no floor. */
  actor: newId(),
  member: idOf('user:member'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  sew1: idOf('site:A1:station:SEW-01'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  lineTeam: idOf('people:team:A1:L1-A'),
}
const TENANT: TestTenant = { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }
type Who = 'caller' | 'red' | 'line' | 'green' | 'inspector' | 'technician' | 'aider'
const P: Record<Who, { worker: string; phone: string }> = {
  caller: { worker: newId(), phone: newId() },
  red: { worker: newId(), phone: newId() },
  line: { worker: A.lead, phone: newId() },
  green: { worker: newId(), phone: newId() },
  inspector: { worker: newId(), phone: newId() },
  technician: { worker: newId(), phone: newId() },
  /** An operator: their role answers no call. */
  aider: { worker: newId(), phone: newId() },
}
const HEARERS = ['red', 'line', 'green', 'inspector', 'technician'] as const
const T = { atStation: newId(), nowhere: newId(), redTeam: newId(), greenTeam: newId(), officeTeam: newId(), ownKind: newId() }

const ANSWERS: Permission[] = ['floor.work', 'production.scan', 'production.calls.view', 'production.calls.answer']
const RIGHTS: Record<Who, Permission[]> = { caller: ['floor.work', 'production.scan'], red: [...ANSWERS, 'floor.lead'], line: [...ANSWERS, 'floor.lead'], green: [...ANSWERS, 'floor.lead'], inspector: ANSWERS, technician: ANSWERS, aider: ['floor.work', 'production.scan'] }
const floorAt = (deviceId: string, who: Who): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId: P[who].worker, siteId: A.siteA1, deviceId, grants: [{ permissions: RIGHTS[who], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  ...Object.fromEntries((Object.keys(P) as Who[]).map((who) => [who, floorAt(P[who].phone, who)])),
  tablet: floorAt(T.atStation, 'caller'),
  loose: floorAt(T.nowhere, 'caller'),
  founder: { audience: 'office', tenantId: A.tenant, actorId: A.actor, grants: [{ permissions: ['production.departments.manage'], companies: 'all', sites: 'all', parties: 'all' }] },
  manager: { audience: 'office', tenantId: A.tenant, actorId: A.actor, grants: [{ permissions: ['production.calls.view', 'production.calls.answer', 'production.calls.manage'], companies: 'all', sites: 'all', parties: 'all' }] },
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
/** Rows the app writes with more words than a test needs: the guards off for the one statement. */
async function replica(sql: string, values: unknown[]): Promise<void> {
  await admin('BEGIN')
  try {
    await admin("SET LOCAL session_replication_role = 'replica'")
    await admin(sql, values)
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let count = 0
const clientId = () => `hears-${run}-${++count}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `w-${run}-${++count}` }) }, ...(payload ? { payload } : {}) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: object): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect([200, 201], `${method} ${url} ${response.body}`).toContain(response.statusCode)
  return response.json()
}

/** The site's kinds, by code. */
let kinds: Record<string, string> = {}
const send = async (session: string, code: string, extra: object = {}): Promise<Json> => (await ok(session, 'POST', '/production/calls/station', { ...(code === SAFETY_CODE ? { code } : { typeId: kinds[code] }), clientEventId: clientId(), ...extra })).call
const BASKET = { bundleId: A.bundle1, workOrderId: A.wo1 }

/** Whose floor screen shows the call now, whoever is signed in. */
async function screensOf(callId: string): Promise<Who[]> {
  const out: Who[] = []
  for (const who of HEARERS) if ((await ok(who, 'GET', '/production/calls/for-me')).calls.some((row: Json) => row.id === callId)) out.push(who)
  return out
}
const heardBy = async (session: string, callId: string): Promise<Json> => (await ok(session, 'GET', '/production/calls/station')).open.find((row: Json) => row.id === callId)?.heard
const inOffice = async (callId: string): Promise<boolean> => (await ok('manager', 'GET', '/production/calls?view=open&limit=200')).calls.some((row: Json) => row.id === callId)
/** The office's worker reads what happened to the call. */
async function officeReads(callId: string, types: readonly string[]): Promise<void> {
  for (const row of await admin(`SELECT * FROM "OutboxEvent" WHERE subject = $1 AND type = ANY($2::text[]) ORDER BY "occurredAt", id`, [callId, types])) {
    await fanOut(callerFor(h.database, systemContext(A.tenant, `bell-${row.id}`)), { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, occurredAt: row.occurredAt.toISOString(), payload: row.payload } as never)
  }
}
/** Who has the call in the bell, after the office's worker ran. */
async function bellsOf(callId: string): Promise<string[]> {
  await officeReads(callId, ['help_call.raised', 'help_call.escalated', 'help_call.rung'])
  return (await admin<{ userId: string }>(`SELECT DISTINCT "userId" FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1`, [callId])).map((row) => row.userId)
}
const onDesk = async (callId: string): Promise<boolean> =>
  callerFor(h.database, systemContext(A.tenant, `desk-${callId}`)).withClient(async (db) => [...(await openDesignerAsks(db as never, { companyId: A.companyA })), ...(await openDesignerProblems(db as never, { companyId: A.companyA }))].some((row) => row.callId === callId))
/** Ends every open call, so each case starts with a quiet hall. */
const quiet = () => replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE "tenantId" = $1 AND status IN ('SENT', 'SEEN', 'ON_THE_WAY')`, [A.tenant])

/** Signed in as the real sign-in does it: the device knows its session, so the department picked there is this person's place. */
const signIn = async (who: Who, deviceId = P[who].phone) => {
  const session = newId()
  await admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '2 hours', now() + interval '8 hours')`, [session, A.tenant, A.siteA1, deviceId, P[who].worker, randomBytes(32).toString('hex')])
  await admin('UPDATE "Device" SET "currentSessionId" = $2 WHERE id = $1', [deviceId, session])
}
const signOut = (...people: Who[]) => admin(`UPDATE "FloorSession" SET "endedAt" = now(), "endReason" = 'SIGNED_OUT' WHERE "workerId" = ANY($1::uuid[]) AND "endedAt" IS NULL`, [people.map((who) => P[who].worker)])
/** Only these people are signed in now (and the caller). */
const onShift = async (...people: Who[]) => {
  await signOut('red', 'line', 'green', 'inspector', 'technician', 'aider')
  for (const who of people) await signIn(who)
}

beforeAll(async () => {
  h = await startHarness('who_hears')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  // The office: one person keeps the site's help calls. The leader of line 1 has an office login too, with a role that answers calls.
  await replica(`INSERT INTO "User" SELECT (jsonb_populate_record(u, jsonb_build_object('id', $2::text, 'email', $3::text, 'displayName', 'Seed Manager'))).* FROM "User" u WHERE u.id = $1`, [A.member, A.actor, `manager-${run}@example.test`])
  await addRole(h, TENANT, A.actor, 'production_manager')
  await addRole(h, TENANT, A.member, 'floor_supervisor')

  // The people of the floor: a copy of the seed's operator with another name, a worker, a role, an own phone.
  const names: Record<Who, string> = { caller: 'Seed Caller', red: 'Seed Red', line: 'Seed Line', green: 'Seed Green', inspector: 'Seed Inspector', technician: 'Seed Technician', aider: 'Seed Aider' }
  const roleOf: Record<Who, string> = { caller: 'operator', red: 'team_leader', line: 'team_leader', green: 'team_leader', inspector: 'floor_inspector', technician: 'technician', aider: 'operator' }
  const [like] = await admin<{ employeeId: string }>('SELECT "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
  for (const [id, code, name] of [[T.redTeam, 'RED', 'Red team'], [T.greenTeam, 'GREEN', 'Green team'], [T.officeTeam, 'PEOPLE', 'People office']] as const) {
    await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, $5, $6)`, [id, A.tenant, A.companyA, A.siteA1, `${code}-${run}`, name])
  }
  const teamOf: Partial<Record<Who, readonly [string, boolean]>> = { caller: [T.redTeam, false], red: [T.redTeam, true], green: [T.greenTeam, true] }
  for (const who of Object.keys(P) as Who[]) {
    if (who !== 'line') {
      const employeeId = newId()
      await replica(`INSERT INTO "Employee" SELECT (jsonb_populate_record(e, jsonb_build_object('id', $2::text, 'employeeCode', $3::text, 'userId', null))).* FROM "Employee" e WHERE e.id = $1`, [like!.employeeId, employeeId, `H-${who}-${run}`.slice(0, 30)])
      await replica(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale, "employeeCode", "employeeId", status) VALUES ($1, $2, $3, $4, $5, 'it', $6, $7, 'ACTIVE')`, [P[who].worker, A.tenant, A.companyA, A.siteA1, names[who], `H-${who}-${run}`.slice(0, 30), employeeId])
      const team = teamOf[who]
      if (team) await replica(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, $6, current_date - 30)`, [newId(), A.tenant, A.siteA1, team[0], employeeId, team[1]])
    }
    await admin('UPDATE "Worker" SET "displayName" = $2 WHERE id = $1', [P[who].worker, names[who]])
    await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $6 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = $5 LIMIT 1`, [newId(), A.tenant, A.siteA1, P[who].worker, roleOf[who], A.actor])
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`, [P[who].phone, A.tenant, A.companyA, A.siteA1, P[who].worker, `${names[who]} phone`])
  }
  // The caller read the notice in force, so a call names them.
  await replica(`INSERT INTO "WorkerNoticeAck" SELECT (jsonb_populate_record(a, jsonb_build_object('id', $2::text, 'workerId', $3::text))).* FROM "WorkerNoticeAck" a WHERE a."workerId" = $1 LIMIT 1`, [A.operator, newId(), P.caller.worker])
  const tablet = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'STATION', $6, 'TABLET', 'ACTIVE', now())`
  await admin(tablet, [T.atStation, A.tenant, A.companyA, A.siteA1, A.sew1, 'Sewing tablet'])
  await admin(tablet, [T.nowhere, A.tenant, A.companyA, A.siteA1, null, 'Tablet at no station'])

  // Every usual kind but SAFETY (the red button makes it), and one of the site's own, answered by a team that is on no floor.
  const have = new Set((await admin<{ code: string }>('SELECT code FROM "HelpCallType" WHERE "siteId" = $1', [A.siteA1])).map((row) => row.code))
  const kind = `INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind, "responderTeamId", "escalateAfterMinutes", "sortOrder", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6::"HelpCallKind", $7, $8, $9, now(), now())`
  for (const [index, usual] of USUAL_CALLS.entries()) if (!have.has(usual.code) && usual.code !== SAFETY_CODE) await admin(kind, [newId(), A.tenant, A.companyA, A.siteA1, usual.code, usual.kind, null, usual.escalateAfterMinutes, 300 + index])
  await admin(kind, [T.ownKind, A.tenant, A.companyA, A.siteA1, 'PEOPLE_OFFICE', 'OTHER', T.officeTeam, 10, 900])
  await admin('UPDATE "HelpCallType" SET "offStandardCodeId" = NULL WHERE "siteId" = $1', [A.siteA1])
  kinds = Object.fromEntries((await admin<{ id: string; code: string }>('SELECT id, code FROM "HelpCallType" WHERE "siteId" = $1', [A.siteA1])).map((row) => [row.code, row.id]))

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  await signIn('caller')
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

beforeEach(quiet)

const noTeamNamed = () => admin('UPDATE "HelpCallType" SET "responderTeamId" = NULL WHERE "siteId" = $1 AND code <> \'PEOPLE_OFFICE\'', [A.siteA1])
/** A site that named no team for its kinds: who hears each, when everybody is signed in. */
const HEARS: Readonly<Record<string, readonly Who[]>> = {
  SAFETY: ['red', 'line', 'green'],
  TEAM_LEADER: ['red'],
  MATERIAL: ['red'],
  MACHINE: ['red', 'technician'],
  MAINTENANCE: ['red', 'technician'],
  QUALITY: ['red', 'inspector'],
  DAMAGED: ['red', 'inspector'],
  UNCLEAR: ['red'],
  PAPER: ['red'],
  ASK_LOGO: ['red'],
  ASK_PATCH: ['red'],
  ASK_TO_PATCH: ['red'],
  ASK_UNCLEAR: ['red'],
  ASK_OTHER: ['red'],
  PEOPLE_OFFICE: ['red'],
}
/** About a basket of an order: the designer's questions are on the Design desk. */
const DESK = ['ASK_LOGO', 'ASK_PATCH', 'ASK_UNCLEAR']

describe('every kind of call reaches a person, on every way of calling', () => {
  it('the table covers every kind there is', () => {
    const others = ['TEAM_PEOPLE', 'TEAM_OTHER_TEAM', 'TEAM_LESS_WORK', 'ASK_ACCESS']
    expect([...Object.keys(HEARS), ...others].sort()).toEqual([...USUAL_CALLS.map((usual) => usual.code as string), 'PEOPLE_OFFICE'].sort())
  })

  const WAYS: readonly (readonly [string, string, boolean])[] = [
    ['an own phone, no department picked', 'caller', false],
    ['an own phone, a department picked', 'caller', true],
    ['a tablet at a station', 'tablet', false],
    ['a tablet at no station', 'loose', false],
  ]
  for (const [way, session, department] of WAYS) {
    it(`${way}: each stands on the floor screen of the right people, in the office's list and in its bell; the caller reads who has it`, async () => {
      await noTeamNamed()
      await onShift('red', 'line', 'green', 'inspector', 'technician')
      await admin('UPDATE "FloorSession" SET "stationId" = $2 WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker, department ? A.sew1 : null])
      for (const [code, who] of Object.entries(HEARS)) {
        const sent = await send(session, code)
        expect(await screensOf(sent.id), `${code}: whose screen`).toEqual(HEARERS.filter((one) => who.includes(one)))
        expect(sent.heard, `${code}: what the caller reads`).toMatchObject({ at: 'FLOOR', now: true })
        expect(sent.heard.names, code).toContain('Seed Red')
        expect(await heardBy(session, sent.id), `${code}: read again`).toMatchObject({ now: true })
        expect(await inOffice(sent.id), `${code}: Help calls`).toBe(true)
        if (!code.startsWith('ASK_')) expect(await bellsOf(sent.id), `${code}: the office's bell`).toContain(A.actor)
      }
    }, 300_000)
  }

  it('about a basket: the same people; the designer\'s questions stand on the Design desk, and with no designer on the order the caller reads that the office has them', async () => {
    await noTeamNamed()
    await onShift('red', 'line', 'green', 'inspector', 'technician')
    for (const [code, who] of Object.entries(HEARS)) {
      const sent = await send('caller', code, BASKET)
      if (DESK.includes(code)) {
        expect(sent.heard, code).toEqual({ at: 'OFFICE', now: false, names: [], more: 0 })
        expect(await screensOf(sent.id), code).toEqual([])
        expect(await onDesk(sent.id), `${code}: the Design desk`).toBe(true)
        // The worker picked the team leader for the same question: it is on the floor.
        await quiet()
        const leader = await send('caller', code, { ...BASKET, askTo: 'TEAM_LEADER' })
        expect(await screensOf(leader.id), `${code} to the leader`).toEqual(['red'])
        await quiet()
        continue
      }
      expect(await screensOf(sent.id), code).toEqual(HEARERS.filter((one) => who.includes(one)))
      expect(sent.heard, code).toMatchObject({ at: 'FLOOR', now: true })
      const [row] = (await ok(who[0]!, 'GET', '/production/calls/for-me')).calls
      expect(row, code).toMatchObject({ id: sent.id, by: 'Seed Caller', basket: { id: A.bundle1 }, hurt: code === SAFETY_CODE, mine: false })
      if (code === 'UNCLEAR') expect(await onDesk(sent.id), 'the desk has the problem too').toBe(true)
      await quiet()
    }
  }, 300_000)

  it('the ask for a locked basket: the leader', async () => {
    await onShift('red', 'inspector', 'technician')
    const sent = await send('caller', 'ASK_ACCESS', BASKET)
    expect(await screensOf(sent.id)).toEqual(['red'])
    expect((await ok('red', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ group: 'ASK', type: { code: 'ASK_ACCESS' } })
  })

  it('kept with no network, by a tile and by the red button: heard the moment it arrives', async () => {
    await noTeamNamed()
    // A person hurt is on the screen of every leader, also of one who is away now: it is the first thing they see when they come.
    await onShift('red', 'line')
    for (const [payload, who] of [[{ typeId: kinds.MATERIAL }, ['red']], [{ code: SAFETY_CODE }, ['red', 'line', 'green']]] as const) {
      const event = { clientEventId: clientId(), kind: 'andon.call.send', occurredAt: new Date(Date.now() - 4 * 60_000).toISOString(), payload }
      const applied = await applyQueued(callerFor(h.database, { ...(SESSIONS.caller as SessionContext), requestId: `late-${run}` } as RequestContext), event as never, { key: `${P.caller.phone}.${event.clientEventId}` })
      expect(applied).toMatchObject({ status: 'accepted' })
      expect(await screensOf((applied as { result: { id: string } }).result.id)).toEqual([...who])
    }
  })
})

describe('a factory that has no station at all (every new one)', () => {
  let stations: string[] = []
  const none = async () => {
    await quiet()
    await admin(`UPDATE "Station" SET status = 'ARCHIVED' WHERE "siteId" = $1 AND status = 'ACTIVE'`, [A.siteA1])
  }
  const active = () => admin<{ id: string; code: string; name: string; lineId: string | null; kind: string }>(`SELECT s.id, s.code, s.name, s."lineId", c.kind::text AS kind FROM "Station" s JOIN "WorkCentre" c ON c.id = s."workCentreId" WHERE s."siteId" = $1 AND s.status = 'ACTIVE'`, [A.siteA1])
  beforeAll(async () => {
    stations = (await active()).map((station) => station.id)
  })
  afterAll(async () => {
    await quiet()
    await admin(`UPDATE "Station" SET status = CASE WHEN id = ANY($2::uuid[]) THEN 'ACTIVE' ELSE 'ARCHIVED' END::"MasterStatus" WHERE "siteId" = $1`, [A.siteA1, stations])
  })

  for (const [way, session] of [['an own phone', 'caller'], ['a tablet at no station', 'loose']] as const) {
    it(`${way}: every kind is the first one ever, and none is refused: the same people hear it, the office has it, and one station is made`, async () => {
      await noTeamNamed()
      await onShift('red', 'line', 'green', 'inspector', 'technician')
      await admin('UPDATE "FloorSession" SET "stationId" = NULL WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker])
      for (const [code, who] of Object.entries(HEARS)) {
        await none()
        const sent = await send(session, code)
        expect(await screensOf(sent.id), `${code}: whose screen`).toEqual(HEARERS.filter((one) => who.includes(one)))
        expect(sent, code).toMatchObject({ status: 'SENT', saidPlace: { name: null }, heard: { at: 'FLOOR', now: true } })
        expect(await inOffice(sent.id), `${code}: Help calls`).toBe(true)
        expect((await active()).map((station) => station.lineId), `${code}: one station, on no team's line`).toEqual([null])
      }
    }, 300_000)
  }

  it('about a basket: every problem and every question, the designer\'s on the Design desk; the ask for a locked basket; none is refused', async () => {
    await onShift('red', 'line', 'green', 'inspector', 'technician')
    for (const [code, who] of [...Object.entries(HEARS), ['ASK_ACCESS', ['red']] as const]) {
      await none()
      const sent = await send('caller', code, BASKET)
      if (DESK.includes(code)) {
        // No designer is on this order: the question is at the office, and stands on the Design desk.
        expect(sent.heard, code).toMatchObject({ at: 'OFFICE' })
        expect(await onDesk(sent.id), `${code}: the Design desk`).toBe(true)
        await none()
        const leader = await send('caller', code, { ...BASKET, askTo: 'TEAM_LEADER' })
        expect(await screensOf(leader.id), `${code} to the leader`).toEqual(['red'])
        continue
      }
      expect(await screensOf(sent.id), code).toEqual(HEARERS.filter((one) => (who as readonly Who[]).includes(one)))
    }
  }, 300_000)

  it('the person picked a department: the station is that department\'s and has its name, and the call says the place', async () => {
    const [department] = await admin<{ id: string; kind: string; names: string[] }>(`SELECT id, "workCentreKind"::text AS kind, ARRAY[name, "nameI18n"->>'en', "nameI18n"->>'it'] AS names FROM "Department" d WHERE "tenantId" = $1 AND status = 'ACTIVE' AND (SELECT count(*) FROM "Department" o WHERE o."tenantId" = d."tenantId" AND o.status = 'ACTIVE' AND o."workCentreKind" = d."workCentreKind") = 1 ORDER BY number DESC LIMIT 1`, [A.tenant])
    await none()
    await admin('UPDATE "FloorSession" SET "stationId" = NULL, "departmentId" = $2, "placeToldAt" = now() WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker, department!.id])
    const sent = await send('caller', 'MATERIAL')
    const [station] = await active()
    expect(station).toMatchObject({ id: sent.station.id, kind: department!.kind })
    expect(department!.names).toContain(station!.name)
    expect(department!.names).toContain(sent.saidPlace.name)
    // It is written down like every station the office makes.
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1`, [station!.id])).toEqual([{ action: 'org.createStation' }])
    await admin('UPDATE "FloorSession" SET "departmentId" = NULL, "placeToldAt" = NULL WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker])
  })

  it('ten people in one moment make one station; a team leader\'s ask of the office goes as well', async () => {
    await none()
    await onShift('red', 'line')
    const all = await Promise.all(Array.from({ length: 10 }, (_, index) => call(index % 2 === 0 ? 'caller' : 'line', 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId() })))
    for (const response of all) expect([200, 201], response.body).toContain(response.statusCode)
    expect(await active()).toHaveLength(1)
    await none()
    const ask = await call('red', 'POST', '/production/baskets/team/ask', { kind: 'LESS', clientEventId: clientId() })
    expect([200, 201], ask.body).toContain(ask.statusCode)
  })
})

describe('the usual things were filled in: one station for each kind of work, and two departments that do the same kind', () => {
  interface Department { id: string; kind: string; names: string[]; it: string }
  const department = async (number: number): Promise<Department> =>
    (await admin<Department>(`SELECT id, "workCentreKind"::text AS kind, ARRAY[name, "shortName", "nameI18n"->>'en', "nameI18n"->>'it'] AS names, coalesce("nameI18n"->>'it', name) AS it FROM "Department" WHERE "tenantId" = $1 AND number = $2`, [A.tenant, number]))[0]!
  const pickHere = (departmentId: string, stationId?: string, session = 'caller') => ok(session, 'POST', '/floor/session/department', { departmentId, ...(stationId ? { stationId } : {}) })
  const forMe = async (who: Who, callId: string): Promise<Json> => (await ok(who, 'GET', '/production/calls/for-me')).calls.find((row: Json) => row.id === callId)
  const officeRow = async (callId: string): Promise<Json> => (await ok('manager', 'GET', '/production/calls?view=open&limit=200')).calls.find((row: Json) => row.id === callId)
  const labelsOf = async (callId: string): Promise<string[]> => (await admin<{ label: string }>(`SELECT DISTINCT "recordLabel" AS label FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1`, [callId])).map((row) => row.label)
  let before: string[] = []
  let pattern: Department
  let cutting: Department
  let stitching: Department
  /** The station that both departments share, as the office's list has it. */
  let shared: { id: string; code: string; name: string }

  beforeAll(async () => {
    before = (await admin<{ id: string }>(`SELECT id FROM "Station" WHERE "siteId" = $1 AND status = 'ACTIVE'`, [A.siteA1])).map((row) => row.id)
    await quiet()
    await admin(`UPDATE "Station" SET status = 'ARCHIVED' WHERE "siteId" = $1 AND status = 'ACTIVE'`, [A.siteA1])
    await ok('founder', 'POST', '/admin/setup/fill', { stations: true })
    ;[pattern, cutting, stitching] = [await department(1), await department(2), await department(4)] as [Department, Department, Department]
    expect(pattern.kind).toBe(cutting.kind)
    const [station, ...more] = await admin<{ id: string; code: string; name: string }>(`SELECT s.id, s.code, s.name FROM "Station" s JOIN "WorkCentre" c ON c.id = s."workCentreId" WHERE s."siteId" = $1 AND s.status = 'ACTIVE' AND c.kind::text = $2`, [A.siteA1, pattern.kind])
    expect(more).toEqual([])
    shared = station!
    await noTeamNamed()
    await onShift('red', 'line')
    await signOut('caller')
    await signIn('caller')
  })
  afterAll(async () => {
    await quiet()
    await admin(`UPDATE "Station" SET status = CASE WHEN id = ANY($2::uuid[]) THEN 'ACTIVE' ELSE 'ARCHIVED' END::"MasterStatus" WHERE "siteId" = $1`, [A.siteA1, before])
    await signOut('caller')
    await signIn('caller')
  })

  for (const code of [SAFETY_CODE, 'MATERIAL', 'MACHINE']) {
    it(`${code}, called from the first of the two: everybody reads that department, and nobody the other one or the station they share`, async () => {
      expect((await pickHere(pattern.id)).station).toMatchObject({ id: shared.id })
      const sent = await send('caller', code)
      const state = await ok('caller', 'GET', '/production/calls/station')
      const own = state.open.find((row: Json) => row.id === sent.id)
      const leader = await forMe('red', sent.id)
      const office = await officeRow(sent.id)
      await bellsOf(sent.id)
      const bell = await labelsOf(sent.id)
      // The caller reads Italian; everybody else their own language.
      expect(sent.saidPlace.name).toBe(pattern.it)
      expect(own).toMatchObject({ saidPlace: { name: pattern.it }, station: { code: pattern.it }, line: null })
      expect(state).toMatchObject({ station: null, place: pattern.it })
      expect(leader.place).toMatchObject({ told: 'NEAR' })
      expect(pattern.names).toContain(leader.place.name)
      expect(pattern.names).toContain(office.station.code)
      expect(bell.length).toBeGreaterThan(0)
      for (const label of bell) expect(pattern.names).toContain(label)
      const read = JSON.stringify([sent, own, state.station, state.place, leader, office, bell])
      for (const wrong of [...cutting.names, shared.code, shared.name].filter(Boolean)) expect(read, wrong).not.toContain(wrong)
    })
  }

  it('who called reads on every page how their own call stands, until it is closed; nobody else reads it as theirs', async () => {
    await quiet()
    const own = async (who: string) => (await ok(who, 'GET', '/production/calls/for-me')).own as Json[]
    expect(await own('caller')).toEqual([])
    const hurt = await send('caller', SAFETY_CODE)
    const [sent] = await own('caller')
    expect(sent).toMatchObject({ id: hurt.id, status: 'SENT', comers: [], heard: { at: 'FLOOR' } })
    for (const who of ['red', 'aider']) expect(await own(who), who).toEqual([])
    await ok('red', 'POST', `/production/calls/${hurt.id}/on-the-way`, {})
    expect((await own('caller'))[0]!.comers).toEqual([{ by: expect.objectContaining({ kind: 'WORKER' }), at: expect.any(String), here: null }])
    await ok('red', 'POST', `/production/calls/${hurt.id}/here`, {})
    expect((await own('caller'))[0]!.comers[0].here).toEqual(expect.any(String))
    // Somebody else says that it was a mistake: they read who, until they press again.
    const ownClosed = async () => (await ok('caller', 'GET', '/production/calls/for-me')).ownClosed as Json | null
    expect(await ownClosed()).toBeNull()
    // Closed (not solved: a press of before it, kept on a phone, would be answered by it in the tests after this one).
    await ok('caller', 'POST', `/production/calls/station/${hurt.id}/cancel`, {})
    expect(await own('caller')).toEqual([])
    expect(await ownClosed()).toBeNull()
    const called = await send('caller', SAFETY_CODE)
    await ok('manager', 'POST', `/production/calls/${called.id}/cancel`, { reason: 'Made-up: by mistake' })
    expect([await own('caller'), await ownClosed()]).toEqual([[], { id: called.id, by: 'OFFICE' }])
    // An old one that nobody closed does not say that help is called.
    const forgotten = await send('caller', SAFETY_CODE)
    await replica(`UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '40 minutes', "createdAt" = "createdAt" - interval '40 minutes' WHERE id = $1`, [forgotten.id])
    expect(await own('caller')).toEqual([])
    // Another kind is no call for a person hurt.
    await send('caller', 'MACHINE')
    expect(await own('caller')).toEqual([])
    // Who was coming reads for five minutes that it is closed: here it was long ago, for the tests after this one.
    await replica(`UPDATE "HelpCallComer" SET "comingAt" = "comingAt" - interval '1 hour', "hereAt" = "hereAt" - interval '1 hour', "endedAt" = "endedAt" - interval '1 hour' WHERE "callId" = $1`, [hurt.id])
    await quiet()
  })

  it('who called goes to another department: the call for a person hurt stays where it was sent from, as every other one, and says beside it where who called is', async () => {
    await pickHere(pattern.id)
    const hurt = await send('caller', SAFETY_CODE)
    const machine = await send('caller', 'MACHINE')
    await ok('red', 'POST', `/production/calls/${hurt.id}/on-the-way`, {})
    await bellsOf(hurt.id)
    const bells = await labelsOf(hurt.id)
    await pickHere(stitching.id)
    const { place } = await forMe('red', hurt.id)
    expect(pattern.names).toContain(place.name)
    expect(stitching.names.some((name) => place.maybe.includes(name)), place.maybe).toBe(true)
    const office = await officeRow(hurt.id)
    expect(pattern.names).toContain(office.station.code)
    expect(stitching.names.some((name) => office.station.name.includes(name)), office.station.name).toBe(true)
    expect(pattern.names).toContain((await officeRow(machine.id)).station.code)
    // Nobody is sent to another place by the bell.
    await officeReads(hurt.id, ['help_call.changed'])
    expect(await labelsOf(hurt.id)).toEqual(bells)
    // Back at the place of the call: nothing more to say.
    await pickHere(pattern.id)
    expect((await forMe('red', hurt.id)).place.maybe).toBeNull()
  })

  it('a station stands behind the department only when it was picked by hand', async () => {
    const second = newId()
    await admin(`INSERT INTO "Station" (id, "tenantId", "companyId", "siteId", "workCentreId", code, name, status) SELECT $2, "tenantId", "companyId", "siteId", "workCentreId", $3, 'Seed second table', 'ACTIVE' FROM "Station" WHERE id = $1`, [shared.id, second, `T-${run}`])
    try {
      expect(await pickHere(pattern.id)).toMatchObject({ station: null })
      const first = await send('caller', 'MATERIAL')
      expect(first.saidPlace.name).toBe(pattern.it)
      await ok('caller', 'POST', `/production/calls/station/${first.id}/cancel`, {})
      expect(await pickHere(pattern.id, second)).toMatchObject({ station: { id: second } })
      const sent = await send('caller', 'MATERIAL')
      expect(sent).toMatchObject({ saidPlace: { name: `${pattern.it} · T-${run} · Seed second table` }, station: { id: second } })
      expect(pattern.names).toContain((await officeRow(sent.id)).station.code.split(' · ')[0])
    } finally {
      await quiet()
      await admin(`UPDATE "Station" SET status = 'ARCHIVED' WHERE id = $1`, [second])
    }
  })

  it('a tablet that stands at a station cannot stand elsewhere: whatever department is picked on it, its call is its station\'s', async () => {
    await admin(`UPDATE "Station" SET status = 'ACTIVE' WHERE id = $1`, [A.sew1])
    try {
      await signIn('caller', T.atStation)
      await pickHere(pattern.id, undefined, 'tablet')
      expect(await send('tablet', 'MATERIAL')).toMatchObject({ station: { id: A.sew1, code: 'SEW-01' }, saidPlace: null })
    } finally {
      await quiet()
      await admin(`UPDATE "Station" SET status = 'ARCHIVED' WHERE id = $1`, [A.sew1])
    }
  })
})

describe('a person hurt is never answered by an old call, and never silent while nobody is there', () => {
  const MINUTES = (minutes: number) => `now() - interval '${minutes} minutes'`
  /** The call (and who comes to it) as if it had all happened this long ago. */
  const age = async (callId: string, minutes: number) => {
    await replica(`UPDATE "HelpCallComer" SET "comingAt" = ${MINUTES(minutes)}, "hereAt" = CASE WHEN "hereAt" IS NULL THEN NULL ELSE ${MINUTES(minutes)} END WHERE "callId" = $1`, [callId])
    await replica(`UPDATE "HelpCall" SET "sentAt" = ${MINUTES(minutes)}, "createdAt" = ${MINUTES(minutes)}, "seenAt" = CASE WHEN "seenAt" IS NULL THEN NULL ELSE ${MINUTES(minutes)} END, "rungAt" = NULL, "pressedAgainAt" = NULL WHERE id = $1`, [callId])
  }
  const rings = async (callId: string) => (await admin<{ cause: string }>(`SELECT payload->>'cause' AS cause FROM "OutboxEvent" WHERE type = 'help_call.rung' AND subject = $1 ORDER BY "occurredAt", id`, [callId])).map((row) => row.cause)
  const quietLog = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never
  const minute = () => runCallEscalation({ database: h.database, log: quietLog })
  const stationCall = async (id: string) => (await ok('caller', 'GET', '/production/calls/station')).open.find((row: Json) => row.id === id)
  beforeEach(async () => {
    await onShift('red', 'line', 'green')
  })

  it('somebody was on the way four days ago and nobody closed it: today\'s press is a new call that everybody hears, and the bell rings', async () => {
    const monday = await send('caller', SAFETY_CODE)
    await ok('line', 'POST', `/production/calls/${monday.id}/on-the-way`, {})
    await age(monday.id, 4 * 24 * 60)
    // Before the press the page must not say that help is called: the old one says that it is old.
    expect(await stationCall(monday.id)).toMatchObject({ old: true })
    const today = await send('caller', SAFETY_CODE)
    expect(today.id).not.toBe(monday.id)
    expect(today).toMatchObject({ status: 'SENT', old: false, comers: [] })
    expect(await screensOf(today.id)).toEqual(['red', 'line', 'green'])
    expect(await bellsOf(today.id)).toContain(A.actor)
    // The old one stays open, and stands after the one of today.
    expect(await stands(monday.id)).toMatchObject(OPEN_STILL)
    for (const who of ['line', 'red'] as const) expect((await hurtCards(who)).map((row) => row.id), who).toEqual([today.id, monday.id])
  })

  it('pressed again while it is open: everybody hears it again, once for each press; the second tap of one press rings nothing', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await age(sent.id, 6)
    const bells = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1 AND "userId" = $2`, [sent.id, A.actor]))[0]!.n
    await bellsOf(sent.id)
    const before = await bells()
    const press = () => ok('caller', 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId() })
    expect(await press()).toMatchObject({ existing: true, call: { id: sent.id } })
    await press()
    expect(await rings(sent.id)).toEqual(['PRESSED'])
    expect((await ok('green', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ id: sent.id, rung: 1 })
    await bellsOf(sent.id)
    expect(await bells()).toBe(before + 1)
    // The same press sent twice by the phone rings once.
    await replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(1)}, "pressedAgainAt" = ${MINUTES(1)} WHERE id = $1`, [sent.id])
    const again = { code: SAFETY_CODE, clientEventId: clientId() }
    const event = { clientEventId: again.clientEventId, seq: 1, kind: 'andon.call.send', occurredAt: new Date().toISOString(), workerId: P.caller.worker, payload: { code: SAFETY_CODE } }
    for (let time = 0; time < 2; time++) expect((await ok('caller', 'POST', '/floor/sync', { sentAt: new Date().toISOString(), events: [event] })).events[0].status).toBe('duplicate')
    expect(await rings(sent.id)).toEqual(['PRESSED', 'PRESSED'])
  })

  it('nobody there after two minutes: it rings again, also when somebody is on the way, again and again; "I am here" ends it', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await minute()
    expect(await rings(sent.id)).toEqual([])
    await ok('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await age(sent.id, 3)
    await minute()
    expect(await rings(sent.id)).toEqual(['TIME'])
    expect(await stationCall(sent.id)).toMatchObject({ comers: [{ by: { name: 'Seed Line' }, here: null }] })
    expect((await ok('green', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ id: sent.id, rung: 1, comers: [{ name: 'Seed Line', minutes: 3, here: false }] })
    // Two passes in one beat ring once; two minutes later it rings again.
    await minute()
    expect(await rings(sent.id)).toEqual(['TIME'])
    await replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(2)} WHERE id = $1`, [sent.id])
    await Promise.all([minute(), minute()])
    expect(await rings(sent.id)).toEqual(['TIME', 'TIME'])
    await ok('line', 'POST', `/production/calls/${sent.id}/here`, {})
    await replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(9)} WHERE id = $1`, [sent.id])
    await minute()
    expect(await rings(sent.id)).toHaveLength(2)
    // Half an hour with no sign of life, and nobody there: they may have fainted. It rings on every ten minutes, for a shift.
    const old = await send('green', SAFETY_CODE)
    const back = (minutes: number) => replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(minutes)} WHERE id = $1`, [old.id])
    await age(old.id, 31)
    await minute()
    expect(await rings(old.id)).toEqual(['TIME'])
    await back(9)
    await minute()
    expect(await rings(old.id)).toHaveLength(1)
    await back(10)
    await minute()
    expect(await rings(old.id)).toHaveLength(2)
    expect(await screensOf(old.id)).toContain('red')
    await age(old.id, 8 * 60 + 1)
    await minute()
    expect(await rings(old.id)).toHaveLength(2)
  })

  it('a call that rings for hours is ONE notice in the bell: on top and unread at each ring, with how long it waits; one that is about the same person as another call has none', async () => {
    const openNotices = () => admin<{ recordId: string; read: boolean; title: string; key: string }>(`SELECT "recordId", "readAt" IS NOT NULL AS read, params->>'title' AS title, "messageKey" AS key FROM "Notification" WHERE "userId" = $1 AND "recordType" = 'HelpCall' AND "doneAt" IS NULL AND "recordId" = ANY(SELECT id FROM "HelpCall" WHERE status <> 'SOLVED' AND "sentAt" > now() - interval '9 hours' AND "tenantId" = $2) ORDER BY "createdAt" DESC`, [A.actor, A.tenant])
    await replica(`UPDATE "Notification" SET "doneAt" = now(), "readAt" = coalesce("readAt", now()) WHERE "tenantId" = $1 AND "doneAt" IS NULL`, [A.tenant])
    const sent = await send('caller', SAFETY_CODE)
    await bellsOf(sent.id)
    expect(await openNotices()).toMatchObject([{ recordId: sent.id, read: false }])
    for (const minutes of [3, 45, 187]) {
      // They read it, and it rings again.
      await replica(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1 AND "doneAt" IS NULL`, [sent.id])
      await age(sent.id, minutes)
      await minute()
      await officeReads(sent.id, ['help_call.rung'])
      const [one, ...more] = await openNotices()
      expect(more, `${minutes} min`).toEqual([])
      expect(one).toMatchObject({ recordId: sent.id, read: false, key: expect.stringMatching(/^notifications\.calls\.escalated/) })
      expect(one!.title).toContain(minutes < 60 ? `${minutes} min` : '3 h 7 min')
    }
    // Every ring is kept in the list of what is done.
    expect((await admin(`SELECT count(*)::int AS n FROM "Notification" WHERE "userId" = $1 AND "recordId" = $2`, [A.actor, sent.id]))[0]).toEqual({ n: 4 })
    // Today's press is a new call, and the old one may be about somebody else: both have their notice, until who called says that it is the same person.
    const today = await send('caller', SAFETY_CODE)
    expect(today.id).not.toBe(sent.id)
    await bellsOf(today.id)
    expect((await openNotices()).map((row) => row.recordId).sort()).toEqual([sent.id, today.id].sort())
    await ok('caller', 'POST', `/production/calls/station/${today.id}/same`, { earlierId: sent.id, answer: 'HERE_NOW' })
    await officeReads(sent.id, ['help_call.changed'])
    expect((await openNotices()).map((row) => row.recordId)).toEqual([today.id])
  })

  it('each person of the office reads what the call is about in their own language; solved, it leaves the bell; the notice of a person hurt stays until it is read', async () => {
    const [words] = await admin<{ it: string; en: string }>(`SELECT "labelIt" AS it, "labelEn" AS en FROM "ReasonCode" WHERE list = 'HELP_CALL' AND code = 'MACHINE'`)
    const was = await admin<{ id: string; locale: string }>('SELECT id, locale FROM "User" WHERE id = ANY($1::uuid[])', [[A.actor, A.member]])
    const speaks = (id: string, locale: string) => replica('UPDATE "User" SET locale = $2 WHERE id = $1', [id, locale])
    await speaks(A.actor, 'it')
    await speaks(A.member, 'en')
    const notices = (callId: string) => admin<{ userId: string; title: string; done: boolean; read: boolean }>(`SELECT "userId", params->>'title' AS title, "doneAt" IS NOT NULL AS done, "readAt" IS NOT NULL AS read FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1`, [callId])
    try {
      expect(words!.it).not.toBe(words!.en)
      const machine = await send('tablet', 'MACHINE')
      await bellsOf(machine.id)
      const titles = Object.fromEntries((await notices(machine.id)).map((row) => [row.userId, row.title]))
      expect(titles[A.actor]!.startsWith(words!.it)).toBe(true)
      expect(titles[A.member]!.startsWith(words!.en)).toBe(true)
      // Somebody comes: the call still waits in the bell. Solved: for nobody any more.
      await ok('manager', 'POST', `/production/calls/${machine.id}/on-the-way`, {})
      await officeReads(machine.id, ['help_call.answered'])
      expect((await notices(machine.id)).every((row) => !row.done)).toBe(true)
      await ok('manager', 'POST', `/production/calls/${machine.id}/solve`, { resolutionCode: 'FIXED' })
      await officeReads(machine.id, ['help_call.answered'])
      expect((await notices(machine.id)).every((row) => row.done && row.read)).toBe(true)
      // The press that ends the alarm of a person hurt is no end of the matter: who was away reads it.
      const hurt = await send('caller', SAFETY_CODE)
      await bellsOf(hurt.id)
      await ok('manager', 'POST', `/production/calls/${hurt.id}/solve`, { resolutionCode: 'FIXED' })
      await officeReads(hurt.id, ['help_call.answered'])
      const left = await notices(hurt.id)
      expect(left.length).toBeGreaterThan(0)
      expect(left.every((row) => !row.done && !row.read)).toBe(true)
    } finally {
      for (const row of was) await speaks(row.id, row.locale)
    }
  })

  it('"Solved" pressed by mistake and taken back: the call waits again, and stands in the bell of everybody who had it, once, whenever the office\'s worker runs', async () => {
    const notices = (callId: string) => admin<{ userId: string; done: boolean; read: boolean; title: string }>(`SELECT "userId", "doneAt" IS NOT NULL AS done, "readAt" IS NOT NULL AS read, params->>'title' AS title FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1`, [callId])
    const waiting = async (callId: string) => (await notices(callId)).filter((row) => !row.done && !row.read).map((row) => row.userId).sort()
    for (const quick of [false, true]) {
      const sent = await send('tablet', 'MACHINE')
      const had = (await bellsOf(sent.id)).sort()
      expect(had).toContain(A.actor)
      await ok('manager', 'POST', `/production/calls/${sent.id}/solve`, { resolutionCode: 'FIXED' })
      if (!quick) {
        await officeReads(sent.id, ['help_call.answered'])
        expect(await waiting(sent.id)).toEqual([])
      }
      await ok('manager', 'POST', `/production/now/calls/${sent.id}/reopen`, {})
      // Taken back before the worker ran: it reads both, in one order or the other.
      for (const types of quick ? [['help_call.changed'], ['help_call.answered']] : [['help_call.changed']]) await officeReads(sent.id, types)
      expect(await waiting(sent.id), quick ? 'quick' : 'later').toEqual(had)
      // And solved for good.
      await ok('manager', 'POST', `/production/calls/${sent.id}/solve`, { resolutionCode: 'FIXED' })
      await officeReads(sent.id, ['help_call.answered'])
      expect(await waiting(sent.id)).toEqual([])
    }
  })

  it('somebody waits with them for the ambulance: the call is not old after half an hour, and a press rings it, never "not closed by anybody"', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await ok('line', 'POST', `/production/calls/${sent.id}/here`, {})
    await age(sent.id, 45)
    expect(await stationCall(sent.id)).toMatchObject({ old: false })
    await minute()
    expect(await rings(sent.id)).toEqual([])
    expect(await pressAgain()).toMatchObject({ existing: true, call: { id: sent.id } })
    expect(await rings(sent.id)).toEqual(['PRESSED'])
  })

  it('the person calls again after somebody said "I am here": that counts no more, and it rings every two minutes until somebody says it anew', async () => {
    const sent = await send('caller', SAFETY_CODE)
    const press = () => ok('caller', 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId() })
    const rungAgo = (minutes: number) => replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(minutes)} WHERE id = $1`, [sent.id])
    const card = async (who: Who) => (await ok(who, 'GET', '/production/calls/for-me')).calls.find((row: Json) => row.id === sent.id)
    await ok('line', 'POST', `/production/calls/${sent.id}/here`, {})
    await age(sent.id, 5)
    await minute()
    expect(await rings(sent.id)).toEqual([])
    expect(await card('line')).toMatchObject({ mine: true, here: true, again: false })
    // Nobody is there after all: the person presses.
    await press()
    expect(await rings(sent.id)).toEqual(['PRESSED'])
    expect((await stationCall(sent.id)).comers).toMatchObject([{ here: null }])
    expect(await card('line')).toMatchObject({ mine: true, here: false, again: true, rung: 1 })
    expect((await card('green')).comers).toMatchObject([{ name: 'Seed Line', here: false }])
    for (let time = 2; time < 4; time++) {
      await rungAgo(2)
      await minute()
      expect(await rings(sent.id)).toHaveLength(time)
    }
    // Said anew it counts again; the time of it is the new one.
    await ok('line', 'POST', `/production/calls/${sent.id}/here`, {})
    expect(await card('line')).toMatchObject({ mine: true, here: true, again: false })
    expect((await stationCall(sent.id)).comers[0].here).not.toBeNull()
    await rungAgo(9)
    await minute()
    expect(await rings(sent.id)).toHaveLength(3)
    expect(await admin(`SELECT count(*)::int AS n FROM "HelpCallComer" WHERE "callId" = $1`, [sent.id])).toEqual([{ n: 1 }])
    // The database: "I am here" is said anew later, never taken away and never earlier.
    for (const wrong of [`NULL`, `"hereAt" - interval '1 second'`]) await expect(admin(`UPDATE "HelpCallComer" SET "hereAt" = ${wrong} WHERE "callId" = $1`, [sent.id]), wrong).rejects.toThrow(/only said anew, later/)
  })

  /** A department where no station of the tablet's kind stands. */
  const elsewhereOf = async () => (await admin<{ id: string; names: string[] }>(`SELECT id, ARRAY[name, "nameI18n"->>'en', "nameI18n"->>'it'] AS names FROM "Department" WHERE "tenantId" = $1 AND number = 6`, [A.tenant]))[0]!
  const pickHere = (departmentId: string) => ok('caller', 'POST', '/floor/session/department', { departmentId })
  const hurtCards = async (who: Who): Promise<any[]> => (await ok(who, 'GET', '/production/calls/for-me')).calls.filter((row: Json) => row.hurt)
  /** The red button once more; `again`: "Call again" on the card of the open call. */
  const pressAgain = (session = 'caller', says: { readonly again?: true } = {}) => ok(session, 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId(), ...says })
  const hurtCalls = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "HelpCall" WHERE "tenantId" = $1 AND "perPerson"`, [A.tenant]))[0]!.n

  // ---- a new press or a new place closes no call: who presses is often not who is hurt -------------------------------------------

  const stands = async (id: string) => (await admin<Json>(`SELECT status::text AS status, "lapsedAt" AS lapsed, "outcomeRecordId" AS led, place, "callerPlace" AS caller FROM "HelpCall" WHERE id = $1`, [id]))[0]!
  const OPEN_STILL = { status: expect.stringMatching(/^(SENT|SEEN)$/), lapsed: null, led: null }
  /** Not the second tap of one press any more. */
  const moment = (id: string) => replica(`UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '15 seconds', "createdAt" = "createdAt" - interval '15 seconds' WHERE id = $1`, [id])
  /** Signed in anew on the phone and at the tablet of SEW-01, with no call open. */
  const fresh = async () => {
    await quiet()
    await signOut('caller')
    await signIn('caller')
    await signIn('caller', T.atStation)
  }

  /** They call at the tablet of SEW-01, run on, and press again on their phone in this department. */
  const twoCalls = async (departmentId: string, note?: string): Promise<{ first: Json; second: Json }> => {
    await fresh()
    const first = await send('tablet', SAFETY_CODE, note ? { note } : {})
    await moment(first.id)
    await pickHere(departmentId)
    const second = await send('caller', SAFETY_CODE, note ? {} : { note: 'By the big press' })
    expect(second.id).not.toBe(first.id)
    return { first, second }
  }

  it('they call at a tablet for somebody, and pick another department on their phone: the call stays where the hurt person is, with who comes; it only says where who called is now', async () => {
    const there = await elsewhereOf()
    for (const somebodyThere of [false, true]) {
      await fresh()
      const call = await send('tablet', SAFETY_CODE, { note: 'My hand' })
      await ok('line', 'POST', `/production/calls/${call.id}/${somebodyThere ? 'here' : 'on-the-way'}`, {})
      const before = await hurtCalls()
      await pickHere(there.id)
      expect(await hurtCalls(), 'no new call').toBe(before)
      expect(await stands(call.id)).toMatchObject(OPEN_STILL)
      const [card, ...more] = await hurtCards('red')
      expect(more).toEqual([])
      expect(card).toMatchObject({ id: call.id, before: null, note: 'My hand', place: { told: 'STATION' }, comers: [{ name: 'Seed Line', here: somebodyThere }] })
      expect(card.place.name).toMatch(/^SEW-01 · /)
      if (somebodyThere) expect(card.place.maybe).toBeNull()
      else {
        expect(card.place.maybe).toMatch(/^(Who called is near .* now|Chi ha chiamato ora è vicino a .*)$/)
        expect(there.names.some((name) => card.place.maybe.includes(name)), card.place.maybe).toBe(true)
      }
    }
  })

  it('they call from no station, or nobody knows the place yet, and go to another department: the place of the call is never the one of who walks', async () => {
    const there = await elsewhereOf()
    const [first] = await admin<{ id: string; names: string[] }>(`SELECT id, ARRAY[name, "nameI18n"->>'en', "nameI18n"->>'it'] AS names FROM "Department" WHERE "tenantId" = $1 AND number = 1`, [A.tenant])
    for (const from of [first!, null]) {
      await fresh()
      if (from) await pickHere(from.id)
      const call = await send('caller', SAFETY_CODE)
      const said = (await stands(call.id)).place as string | null
      if (from) expect(from.names).toContain(said)
      else expect(said).toBeNull()
      await pickHere(there.id)
      expect(await stands(call.id)).toMatchObject({ ...OPEN_STILL, place: said })
      const [card] = await hurtCards('red')
      expect(card).toMatchObject({ id: call.id, place: { told: from ? 'NEAR' : 'UNKNOWN' } })
      if (from) expect(from.names).toContain(card.place.name)
      expect(there.names.some((name) => String(card.place.maybe).includes(name)), String(card.place.maybe)).toBe(true)
    }
  })

  it('they press again from another place: a call of its own at once, and the first one stays open with who is there; the second taken back by mistake leaves the first one ringing', async () => {
    const there = await elsewhereOf()
    await fresh()
    const first = await send('tablet', SAFETY_CODE, { note: 'The hand of the new one' })
    await ok('line', 'POST', `/production/calls/${first.id}/on-the-way`, {})
    await moment(first.id)
    await pickHere(there.id)
    const second = await pressAgain()
    expect(second).toMatchObject({ existing: false, call: { note: null } })
    expect(second.call.id).not.toBe(first.id)
    expect(await stands(first.id)).toMatchObject(OPEN_STILL)
    for (const who of ['line', 'red', 'green'] as const) expect((await hurtCards(who)).map((row) => row.id).sort(), who).toEqual([first.id, second.call.id].sort())
    expect((await hurtCards('red')).find((row) => row.id === first.id)).toMatchObject({ comers: [{ name: 'Seed Line' }], place: { told: 'STATION' } })
    expect(await bellsOf(second.call.id)).toContain(A.actor)
    // Pressed once more from there: that call, and only that one.
    await age(second.call.id, 1)
    expect(await pressAgain()).toMatchObject({ existing: true, call: { id: second.call.id } })
    expect([await rings(second.call.id), await rings(first.id)]).toEqual([['PRESSED'], []])
    await ok('caller', 'POST', `/production/calls/station/${second.call.id}/cancel`, {})
    expect(await stands(first.id)).toMatchObject(OPEN_STILL)
    await age(first.id, 3)
    await replica(`UPDATE "HelpCallComer" SET "comingAt" = "comingAt" - interval '3 minutes' WHERE "callId" = $1`, [first.id])
    await minute()
    expect(await rings(first.id)).toEqual(['TIME'])
  })

  it('"another person" is a call of its own, also at the same place and in the same minute; the second tap of one press is not', async () => {
    await fresh()
    const first = await send('tablet', SAFETY_CODE)
    await moment(first.id)
    const other = await ok('tablet', 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId(), another: true })
    expect(other.existing).toBe(false)
    expect(await ok('tablet', 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId(), another: true })).toMatchObject({ existing: true, call: { id: other.call.id } })
    // A press that does not say it, at the place of both: both of them ring.
    for (const id of [first.id, other.call.id]) await age(id, 1)
    expect(await pressAgain('tablet')).toMatchObject({ existing: true })
    expect([await rings(first.id), await rings(other.call.id)]).toEqual([['PRESSED'], ['PRESSED']])
  })

  it('the same person, still at the place of the first call: the newer one gives way, the first one rings, and who was coming to the newer one reads both places', async () => {
    const there = await elsewhereOf()
    const { first, second } = await twoCalls(there.id)
    await ok('green', 'POST', `/production/calls/${second.id}/on-the-way`, {})
    const answered = await ok('caller', 'POST', `/production/calls/station/${second.id}/same`, { earlierId: first.id, answer: 'STILL_THERE' })
    expect(answered).toMatchObject({ closedId: second.id, call: { id: first.id } })
    expect(await stands(second.id)).toMatchObject({ status: 'CANCELLED', lapsed: expect.anything(), led: first.id })
    expect([await stands(first.id), await rings(first.id)]).toEqual([expect.objectContaining(OPEN_STILL), ['PRESSED']])
    const [card, ...more] = await hurtCards('green')
    expect(more).toEqual([])
    expect(card).toMatchObject({ id: first.id, mine: false, place: { told: 'STATION' } })
    expect(there.names).toContain(card.before)
    // Not right after all: a new call for the other place, with its words; the first one stays.
    const again = await ok('caller', 'POST', `/production/calls/station/${second.id}/again`, { clientEventId: clientId() })
    expect(again.call).toMatchObject({ open: true, note: 'By the big press', saidPlace: { name: expect.any(String) } })
    expect(there.names).toContain(again.call.saidPlace.name)
    expect(await stands(first.id)).toMatchObject(OPEN_STILL)
  })

  it('the same person, who is at the place of the newer call now: the first one gives way with its words; never while somebody stands there', async () => {
    const there = await elsewhereOf()
    const { first, second } = await twoCalls(there.id, 'The hand')
    await ok('line', 'POST', `/production/calls/${first.id}/here`, {})
    const same = () => call('caller', 'POST', `/production/calls/station/${second.id}/same`, { earlierId: first.id, answer: 'HERE_NOW' })
    const refused = await same()
    expect(refused.statusCode).toBe(409)
    expect(refused.body).toContain('SOMEBODY_THERE')
    for (const id of [first.id, second.id]) expect(await stands(id), id).toMatchObject(OPEN_STILL)
    await ok('line', 'POST', `/production/calls/${first.id}/not-coming`, {})
    expect((await same()).statusCode).toBe(200)
    expect(await stands(first.id)).toMatchObject({ status: 'CANCELLED', led: second.id })
    const [card] = await hurtCards('red')
    expect(card).toMatchObject({ id: second.id, note: 'The hand' })
  })

  it('only who called says that two calls are about one person; two people who call for the same one from two places are two calls, and "I am here" at one leaves the other ringing', async () => {
    const there = await elsewhereOf()
    const { first, second } = await twoCalls(there.id)
    expect((await call('red', 'POST', `/production/calls/station/${second.id}/same`, { earlierId: first.id, answer: 'HERE_NOW' })).statusCode).toBe(404)
    await fresh()
    const one = await send('tablet', SAFETY_CODE)
    const two = await send('aider', SAFETY_CODE)
    expect((await call('caller', 'POST', `/production/calls/station/${one.id}/same`, { earlierId: two.id, answer: 'HERE_NOW' })).statusCode).toBe(404)
    await ok('line', 'POST', `/production/calls/${one.id}/here`, {})
    for (const id of [one.id, two.id]) await age(id, 3)
    await minute()
    expect([await rings(one.id), await rings(two.id)]).toEqual([[], ['TIME']])
    expect((await hurtCards('red')).map((row) => row.id).sort()).toEqual([one.id, two.id].sort())
  })

  it('they called at a tablet, found somebody else, and their phone knows no place, or only the department of that tablet: a call of its own at once, and only they say that it is the same person', async () => {
    const [own] = await admin<{ id: string; names: string[] }>(
      `SELECT d.id, ARRAY[d.name, d."nameI18n"->>'en', d."nameI18n"->>'it'] AS names FROM "Department" d WHERE d."tenantId" = $1 AND d.status = 'ACTIVE' AND d."workCentreKind" = (SELECT c.kind FROM "Station" s JOIN "WorkCentre" c ON c.id = s."workCentreId" WHERE s.id = $2)`,
      [A.tenant, A.sew1],
    )
    for (const department of [null, own!]) {
      await fresh()
      const first = await send('tablet', SAFETY_CODE)
      await ok('line', 'POST', `/production/calls/${first.id}/on-the-way`, {})
      await moment(first.id)
      if (department) await pickHere(department.id)
      const second = await pressAgain()
      expect(second).toMatchObject({ existing: false })
      // Nobody reads the first place for the second person, and nobody who comes to the first one is sent away.
      const place = (await stands(second.call.id)).place
      if (department) expect(department.names).toContain(place)
      else expect(place).toBeNull()
      for (const who of ['line', 'red', 'green'] as const) expect((await hurtCards(who)).map((row) => row.id).sort(), who).toEqual([first.id, second.call.id].sort())
      expect([await stands(first.id), await rings(first.id)]).toEqual([expect.objectContaining(OPEN_STILL), []])
      // The same person, and where they are now: still at the station (that call stays, and rings), or here, where nobody knew it yet: that one stays, asks
      // for its place, and nobody runs to the station any more.
      const here = department === null
      await ok('caller', 'POST', `/production/calls/station/${second.call.id}/same`, { earlierId: first.id, answer: here ? 'HERE_NOW' : 'STILL_THERE' })
      expect((await hurtCards('red')).map((row) => row.id)).toEqual([here ? second.call.id : first.id])
      expect(await rings(first.id)).toEqual(here ? [] : ['PRESSED'])
      if (here) {
        expect(await stands(first.id)).toMatchObject({ status: 'CANCELLED', led: second.call.id })
        expect((await hurtCards('red'))[0].place).toMatchObject({ told: 'UNKNOWN' })
        await ok('caller', 'POST', `/production/calls/station/${second.call.id}/details`, { departmentId: own!.id })
        expect(own!.names).toContain((await stands(second.call.id)).place)
      }
    }
    await signOut('caller')
    await signIn('caller')
  })

  it('on a phone that never knew a place the same press rings the same call; two phones that know nothing are two calls', async () => {
    await fresh()
    const first = await send('caller', SAFETY_CODE)
    await moment(first.id)
    expect(await pressAgain()).toMatchObject({ existing: true, call: { id: first.id } })
    // Said on its card: from then on the call has a place, and a press that knows none is not surely there.
    await ok('caller', 'POST', `/production/calls/station/${first.id}/details`, { departmentId: (await elsewhereOf()).id })
    expect(await pressAgain()).toMatchObject({ existing: false })
    expect(await stands(first.id)).toMatchObject(OPEN_STILL)
  })

  it('several calls of one person, and "Call again" from a place nobody knows: all of them ring, none is closed', async () => {
    const there = await elsewhereOf()
    await fresh()
    const first = await send('tablet', SAFETY_CODE)
    await moment(first.id)
    await pickHere(there.id)
    const second = (await pressAgain()).call
    expect(second.id).not.toBe(first.id)
    await signOut('caller')
    await signIn('caller')
    for (const id of [first.id, second.id]) await age(id, 1)
    expect(await pressAgain('caller', { again: true })).toMatchObject({ existing: true })
    for (const id of [first.id, second.id]) expect([await stands(id), await rings(id)], id).toEqual([expect.objectContaining(OPEN_STILL), ['PRESSED']])
  })

  it('a call of forty minutes ago at the same place answers no press of now: the press is a new call, the old one stays open and rings beside it', async () => {
    await fresh()
    const old = await send('tablet', SAFETY_CODE)
    await age(old.id, 40)
    const today = await pressAgain('tablet')
    expect(today.existing).toBe(false)
    expect(await stands(old.id)).toMatchObject(OPEN_STILL)
    expect(await rings(old.id)).toEqual(['TIME'])
    expect((await hurtCards('red')).map((row) => row.id).sort()).toEqual([old.id, today.call.id].sort())
  })

  it('kept with no network, and sent when a call of theirs is solved: it goes out, whatever its place; two people may be hurt at one place', async () => {
    const there = await elsewhereOf()
    await fresh()
    const kept = async (device: 'tablet' | 'caller', minutesAgo: number) =>
      (await ok(device, 'POST', '/floor/sync', { sentAt: new Date().toISOString(), events: [{ clientEventId: clientId(), seq: 1, kind: 'andon.call.send', occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), workerId: P.caller.worker, payload: { code: SAFETY_CODE } }] })).events[0]
    const solved = await send('tablet', SAFETY_CODE)
    await ok('line', 'POST', `/production/calls/${solved.id}/solve`, {})
    await pickHere(there.id)
    await replica(`UPDATE "AuditLog" SET at = at - interval '20 minutes' WHERE action = 'floor.session.pickDepartment' AND "recordId" = (SELECT "currentSessionId" FROM "Device" WHERE id = $1)`, [P.caller.phone])
    expect((await kept('tablet', 7)).status).toBe('accepted')
    expect((await kept('caller', 5)).status).toBe('accepted')
    await quiet()
    await replica(`UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '5 hours', "createdAt" = "createdAt" - interval '5 hours', "solvedAt" = "solvedAt" - interval '5 hours', "seenAt" = NULL, "onTheWayAt" = "onTheWayAt" - interval '5 hours' WHERE id = $1`, [solved.id])
    await signOut('caller')
    await signIn('caller')
  })

  /** What a phone kept with no network, sent now. */
  const kept = async (session: string, minutesAgo: number, kind: 'andon.call.send' | 'andon.call.answer', payload: object, worker = P.caller.worker): Promise<Json> =>
    (await ok(session, 'POST', '/floor/sync', { sentAt: new Date().toISOString(), events: [{ clientEventId: clientId(), seq: 1, kind, occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), workerId: worker, payload }] })).events[0]
  /** The solved calls of the cases before lie hours back: they answer no press of here. */
  const longSolved = () =>
    replica(`UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '5 hours', "createdAt" = "createdAt" - interval '5 hours', "solvedAt" = "solvedAt" - interval '5 hours', "seenAt" = NULL, "onTheWayAt" = NULL, "onTheWayById" = NULL WHERE "tenantId" = $1 AND status = 'SOLVED'`, [A.tenant])

  it('kept with no network on a phone that says no place, and a call of theirs was solved meanwhile: nobody can tell that it was about the same person, so it goes out', async () => {
    const there = await elsewhereOf()
    for (const from of ['the tablet of a station', 'a department']) {
      await longSolved()
      await fresh()
      if (from === 'a department') await pickHere(there.id)
      const first = await send(from === 'a department' ? 'caller' : 'tablet', SAFETY_CODE)
      await age(first.id, 10)
      await ok('line', 'POST', `/production/calls/${first.id}/solve`, {})
      await signOut('caller')
      await signIn('caller')
      const said = await kept('caller', 5, 'andon.call.send', { code: SAFETY_CODE })
      expect(said.status, from).toBe('accepted')
      expect(said.result.id, from).not.toBe(first.id)
      expect(await screensOf(said.result.id), from).toEqual(['red', 'line', 'green'])
    }
  })

  it('kept with no network, and a call of theirs is open: only one of the very same station answers it. No place, or a department: a call of its own that rings, also when somebody is with the first one or it rang by itself since', async () => {
    const there = await elsewhereOf()
    for (const [place, since] of [['no place', 'somebody is there'], ['no place', 'it rang by itself'], ['the same department', 'it rang by itself']] as const) {
      const why = `${place}, ${since}`
      await fresh()
      if (place === 'the same department') await pickHere(there.id)
      const first = await send(place === 'the same department' ? 'caller' : 'tablet', SAFETY_CODE)
      await age(first.id, 10)
      if (since === 'somebody is there') await ok('line', 'POST', `/production/calls/${first.id}/here`, {})
      else {
        await minute()
        expect(await rings(first.id), why).toEqual(['TIME'])
      }
      const said = await kept('caller', 5, 'andon.call.send', { code: SAFETY_CODE })
      expect(said.status, why).toBe('accepted')
      expect(said.result.id, why).not.toBe(first.id)
      expect(await screensOf(said.result.id), why).toEqual(['red', 'line', 'green'])
      expect(await stands(first.id), why).toMatchObject(OPEN_STILL)
    }
    // At the very same station: whoever comes there sees both. It is the call that is there, and it rings again.
    await fresh()
    const here = await send('tablet', SAFETY_CODE)
    await age(here.id, 10)
    expect(await kept('tablet', 5, 'andon.call.send', { code: SAFETY_CODE })).toMatchObject({ status: 'duplicate', result: { id: here.id } })
    expect(await rings(here.id)).toEqual(['PRESSED'])
  })

  it('kept with no network since yesterday: it says when it was pressed, not now, and rings all the same', async () => {
    await longSolved()
    await fresh()
    const said = await kept('caller', 20 * 60, 'andon.call.send', { code: SAFETY_CODE })
    const [row] = await admin<{ ago: number }>(`SELECT round(extract(epoch FROM now() - "sentAt") / 60)::int AS ago FROM "HelpCall" WHERE id = $1`, [said.result.id])
    expect(row!.ago).toBe(20 * 60)
    expect(await screensOf(said.result.id)).toEqual(['red', 'line', 'green'])
    expect((await hurtCards('red'))[0]).toMatchObject({ id: said.result.id })
  })

  it('kept with no network, and "I am at the warehouse" said since: nobody knows where it was', async () => {
    await fresh()
    await replica(`UPDATE "FloorSession" SET "atWarehouse" = true, "departmentId" = NULL WHERE id = (SELECT "currentSessionId" FROM "Device" WHERE id = $1)`, [P.caller.phone])
    await replica(`INSERT INTO "AuditLog" SELECT (jsonb_populate_record(a, jsonb_build_object('id', $2::text, 'action', 'floor.session.atWarehouse', 'recordType', 'FloorSession', 'recordId', (SELECT "currentSessionId"::text FROM "Device" WHERE id = $1), 'at', now()))).* FROM "AuditLog" a WHERE a."tenantId" = $3 LIMIT 1`, [P.caller.phone, newId(), A.tenant])
    const said = await kept('caller', 5, 'andon.call.send', { code: SAFETY_CODE })
    expect(await stands(said.result.id)).toMatchObject({ place: null })
  })

  it('where who called is goes with the health of the call: its history says only that it was told', async () => {
    const there = await elsewhereOf()
    await fresh()
    const first = await send('tablet', SAFETY_CODE)
    await pickHere(there.id)
    expect(there.names).toContain((await stands(first.id)).caller)
    const history = (await admin<Json>(`SELECT before::text AS b, after::text AS a FROM "AuditLog" WHERE "recordId" = $1`, [first.id])).map((row) => `${row.b} ${row.a}`).join(' ')
    expect(history).toContain('"callerPlace": "told"')
    for (const name of there.names) expect(history).not.toContain(name)
  })

  it('kept with no network, and another department picked since: the call never says the wrong place, it says that nobody knows it yet', async () => {
    const there = await elsewhereOf()
    await fresh()
    await pickHere(there.id)
    const said = await kept('caller', 5, 'andon.call.send', { code: SAFETY_CODE })
    expect(await stands(said.result.id)).toMatchObject({ status: 'SENT', place: null })
    expect((await hurtCards('red'))[0]).toMatchObject({ id: said.result.id, place: { told: 'UNKNOWN' } })
  })

  it('two presses kept with no network, the second for another person: two calls', async () => {
    await longSolved()
    await fresh()
    const first = await kept('caller', 6, 'andon.call.send', { code: SAFETY_CODE })
    const second = await kept('caller', 5, 'andon.call.send', { code: SAFETY_CODE, another: true })
    expect([first.status, second.status]).toEqual(['accepted', 'accepted'])
    expect((await hurtCards('red')).map((row) => row.id).sort()).toEqual([first.result.id, second.result.id].sort())
  })

  it('"Solved" or "By mistake" kept with no network, and they called again since: it ends nothing, says why, and the call rings on; said anew it ends the call', async () => {
    for (const [session, step] of [['caller', 'CANCELLED'], ['caller', 'SOLVED'], ['line', 'SOLVED']] as const) {
      await longSolved()
      await fresh()
      const call = await send('tablet', SAFETY_CODE)
      await ok('line', 'POST', `/production/calls/${call.id}/on-the-way`, {})
      await age(call.id, 10)
      // Who came said it a moment after the call, as it is in life.
      await replica(`UPDATE "HelpCallComer" SET "comingAt" = "comingAt" + interval '2 seconds' WHERE "callId" = $1`, [call.id])
      expect(await pressAgain('tablet')).toMatchObject({ existing: true, call: { id: call.id } })
      const late = await kept(session, 5, 'andon.call.answer', { callId: call.id, step }, P[session].worker)
      expect(late, `${session} ${step}`).toMatchObject({ status: 'refused', refusal: { code: 'CALLED_AGAIN' } })
      expect((await stands(call.id)).status, `${session} ${step}`).toMatch(/^(SENT|SEEN)$/)
      await replica(`UPDATE "HelpCall" SET "rungAt" = "rungAt" - interval '3 minutes', "pressedAgainAt" = "pressedAgainAt" - interval '3 minutes' WHERE id = $1`, [call.id])
      await minute()
      expect(await rings(call.id), `${session} ${step}`).toEqual(['PRESSED', 'TIME'])
      const now = await kept(session, 0, 'andon.call.answer', { callId: call.id, step }, P[session].worker)
      expect(now.status, `${session} ${step}`).toBe('accepted')
      expect((await stands(call.id)).status, `${session} ${step}`).toBe(step)
    }
  })

  it('"Solved" on a screen that did not know yet that they called again: it ends nothing; the screen of now ends it, also after a ring of the clock', async () => {
    await longSolved()
    await fresh()
    const first = await send('tablet', SAFETY_CODE)
    await age(first.id, 3)
    const old = (await hurtCards('line'))[0]
    expect(old.pressedAt).toBe((await stationCall(first.id)).pressedAt)
    await pressAgain('tablet')
    const early = await call('line', 'POST', `/production/calls/${first.id}/solve`, { sawPressAt: old.pressedAt })
    expect(early.statusCode).toBe(409)
    expect(early.body).toContain('CALLED_AGAIN')
    const mistake = await call('caller', 'POST', `/production/calls/station/${first.id}/cancel`, { sawPressAt: old.pressedAt })
    expect(mistake.body).toContain('CALLED_AGAIN')
    const fresher = (await hurtCards('line'))[0]
    expect(fresher.pressedAt > old.pressedAt).toBe(true)
    await replica(`UPDATE "HelpCall" SET "rungAt" = "rungAt" - interval '3 minutes' WHERE id = $1`, [first.id])
    await minute()
    await ok('line', 'POST', `/production/calls/${first.id}/solve`, { sawPressAt: fresher.pressedAt })
    expect((await stands(first.id)).status).toBe('SOLVED')
  })

  it('a press a moment after a ring of the clock is written down as every other one: a "Solved" of before it ends nothing', async () => {
    await longSolved()
    await fresh()
    const first = await send('tablet', SAFETY_CODE)
    await age(first.id, 10)
    await minute()
    expect(await rings(first.id)).toEqual(['TIME'])
    expect(await pressAgain('tablet')).toMatchObject({ existing: true, call: { id: first.id } })
    expect(await rings(first.id)).toEqual(['TIME', 'PRESSED'])
    expect(await kept('line', 5, 'andon.call.answer', { callId: first.id, step: 'SOLVED' }, P.line.worker)).toMatchObject({ status: 'refused', refusal: { code: 'CALLED_AGAIN' } })
    // The second tap of that press still rings nobody.
    await pressAgain('tablet')
    expect(await rings(first.id)).toEqual(['TIME', 'PRESSED'])
  })

  it('five calls that nobody ever closed do not hide the call of now from who made it', async () => {
    await fresh()
    for (let day = 1; day <= 5; day += 1) await age((await send('caller', SAFETY_CODE)).id, day * 24 * 60)
    const now = await send('caller', SAFETY_CODE)
    expect((await ok('caller', 'GET', '/production/calls/for-me')).own.map((row: Json) => row.id)).toEqual([now.id])
  })

  it('helped five hours ago and nobody closed it: the person picks another department to work, and no call is made and no bell rings', async () => {
    const there = await elsewhereOf()
    await signIn('caller', T.atStation)
    for (const session of ['tablet', 'caller']) {
      await quiet()
      const old = await send(session, SAFETY_CODE)
      await bellsOf(old.id)
      await age(old.id, 5 * 60)
      const [calls, bells] = [await hurtCalls(), await admin(`SELECT id FROM "Notification" WHERE "recordType" = 'HelpCall'`)]
      await pickHere(there.id)
      await officeReads(old.id, ['help_call.changed', 'help_call.rung'])
      expect(await hurtCalls(), session).toBe(calls)
      expect(await admin(`SELECT id FROM "Notification" WHERE "recordType" = 'HelpCall'`), session).toHaveLength(bells.length)
      expect(await rings(old.id), session).toEqual([])
      expect((await hurtCards('red')).map((row) => row.id), session).toEqual([old.id])
      await signOut('caller')
      await signIn('caller')
      await signIn('caller', T.atStation)
    }
  })

  it('a department picked before the press at a tablet says nothing sure: "Call again" on that phone, everybody still reads the station, and both; at the tablet again only the station', async () => {
    const there = await elsewhereOf()
    await signOut('caller')
    await signIn('caller')
    await pickHere(there.id)
    // In the morning.
    await replica(`UPDATE "AuditLog" SET at = at - interval '3 hours' WHERE action = 'floor.session.pickDepartment' AND "recordId" = (SELECT "currentSessionId" FROM "Device" WHERE id = $1)`, [P.caller.phone])
    await signIn('caller', T.atStation)
    const sent = await send('tablet', SAFETY_CODE)
    await ok('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await age(sent.id, 1)
    const again = await pressAgain('caller', { again: true })
    expect(again).toMatchObject({ existing: true, call: { id: sent.id, station: { code: 'SEW-01' }, saidPlace: null, comers: [{ by: { name: 'Seed Line' } }] } })
    expect(await rings(sent.id)).toEqual(['PRESSED'])
    const both = (words: string) => {
      expect(words).toMatch(/SEW-01|Sewing 1|Cucitura 1/)
      expect(there.names.some((name) => words.includes(name)), words).toBe(true)
      expect(words).toMatch(/who called is near|chi ha chiamato ora è vicino/i)
    }
    both(`${again.call.station.code} ${again.call.station.name}`)
    for (const who of ['line', 'red', 'green'] as const) {
      const [card] = await hurtCards(who)
      expect(card).toMatchObject({ id: sent.id, before: null, place: { told: 'STATION' } })
      expect(card.place.name).toMatch(/^SEW-01 · /)
      both(`${card.place.name} ${card.place.maybe}`)
    }
    const office = (await ok('manager', 'GET', '/production/calls?view=open&limit=200')).calls.find((row: Json) => row.id === sent.id)
    expect(office.station.code).toBe('SEW-01')
    both(`${office.station.code} ${office.station.name}`)
    await officeReads(sent.id, ['help_call.rung'])
    const labels = (await admin<{ label: string }>(`SELECT DISTINCT "recordLabel" AS label FROM "Notification" WHERE "recordId" = $1`, [sent.id])).map((row) => row.label)
    expect(labels).toHaveLength(1)
    both(labels[0]!)
    // Pressed at the tablet again: they are there.
    await replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(1)} WHERE id = $1`, [sent.id])
    expect(await pressAgain('tablet')).toMatchObject({ existing: true, call: { id: sent.id } })
    expect((await hurtCards('red'))[0].place).toMatchObject({ told: 'STATION', maybe: null })
    await signOut('caller')
    await signIn('caller')
  })

  it('"I am here" said with no network before the person called again, and sent after it, does not silence the call; the clock of the phone is put right', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await age(sent.id, 6)
    await pressAgain()
    // Said four minutes ago, on a phone whose clock is an hour fast.
    const fast = (minutesAgo: number) => new Date(Date.now() + 60 * 60_000 - minutesAgo * 60_000).toISOString()
    const said = (minutesAgo: number) => ok('green', 'POST', '/floor/sync', { sentAt: fast(0), events: [{ clientEventId: clientId(), seq: 1, kind: 'andon.call.answer', occurredAt: fast(minutesAgo), workerId: P.green.worker, payload: { callId: sent.id, step: 'HERE' } }] })
    expect((await said(4)).events[0].status).toBe('accepted')
    expect((await hurtCards('green'))[0]).toMatchObject({ mine: true, here: false, again: true })
    await replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(2)} WHERE id = $1`, [sent.id])
    await minute()
    expect(await rings(sent.id)).toEqual(['PRESSED', 'TIME'])
    // The clock rang this moment and somebody says "I am here": a press right after it is not swallowed.
    expect((await said(0)).events[0].status).toBe('accepted')
    expect((await hurtCards('green'))[0]).toMatchObject({ here: true })
    await pressAgain()
    expect(await rings(sent.id)).toEqual(['PRESSED', 'TIME', 'PRESSED'])
    expect((await hurtCards('green'))[0]).toMatchObject({ here: false, again: true })
  })

  it('the same answer sent again because the first one got no answer back is that answer, never refused, whatever the clock says at each send', async () => {
    const sent = await send('caller', SAFETY_CODE)
    for (const step of ['ON_THE_WAY', 'HERE', 'NOT_COMING'] as const) {
      const event = { clientEventId: clientId(), seq: 1, kind: 'andon.call.answer', occurredAt: new Date(Date.now() - 5_000).toISOString(), workerId: P.green.worker, payload: { callId: sent.id, step } }
      const again = async (sentAt: number) => (await ok('green', 'POST', '/floor/sync', { sentAt: new Date(sentAt).toISOString(), events: [event] })).events[0]
      expect(await again(Date.now())).toMatchObject({ status: 'accepted' })
      // The office had done it, and the line of the queue's own list was not written yet.
      await replica(`DELETE FROM "FloorSyncEvent" WHERE "clientEventId" = $1`, [event.clientEventId])
      await replica(`DELETE FROM "IdempotencyReceipt" WHERE key = $1`, [`fs.e.${P.green.phone}.${event.clientEventId}`])
      expect(await again(Date.now() + 8_000), step).toMatchObject({ status: 'duplicate', result: { id: sent.id } })
    }
    expect(await admin(`SELECT count(*)::int AS n FROM "FloorRefusedAction" WHERE "deviceId" = $1`, [P.green.phone])).toEqual([{ n: 0 }])
  })

  it('called at a tablet, and "Call again" on a phone that says the department of that tablet: nothing new of the place, so the same call stays there, and rings again', async () => {
    const [own] = await admin<{ id: string }>(
      `SELECT d.id FROM "Department" d WHERE d."tenantId" = $1 AND d.status = 'ACTIVE' AND d."workCentreKind" = (SELECT c.kind FROM "Station" s JOIN "WorkCentre" c ON c.id = s."workCentreId" WHERE s.id = $2)`,
      [A.tenant, A.sew1],
    )
    await signIn('caller', T.atStation)
    const sent = await send('tablet', SAFETY_CODE)
    await ok('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await ok('caller', 'POST', '/floor/session/department', { departmentId: own!.id })
    await age(sent.id, 1)
    const again = await pressAgain('caller', { again: true })
    expect(again).toMatchObject({ existing: true, call: { id: sent.id, station: { code: 'SEW-01' }, saidPlace: null, comers: [{ by: { name: 'Seed Line' } }] } })
    expect(await rings(sent.id)).toEqual(['PRESSED'])
    await signOut('caller')
    await signIn('caller')
  })

  it('kept on the phone for forty minutes with no network: once it is there it rings every two minutes as every other one, and the office is told', async () => {
    const event = { clientEventId: clientId(), seq: 1, kind: 'andon.call.send', occurredAt: new Date(Date.now() - 40 * 60_000).toISOString(), workerId: P.caller.worker, payload: { code: SAFETY_CODE } }
    const [answer] = (await ok('caller', 'POST', '/floor/sync', { sentAt: new Date().toISOString(), events: [event] })).events
    expect(answer.status).toBe('accepted')
    const id = answer.result.id as string
    expect(await stationCall(id)).toMatchObject({ old: false })
    expect(await bellsOf(id)).toContain(A.actor)
    await minute()
    expect(await rings(id)).toEqual([])
    for (let time = 1; time < 4; time++) {
      await replica(`UPDATE "HelpCall" SET "createdAt" = "createdAt" - interval '2 minutes', "rungAt" = "rungAt" - interval '2 minutes' WHERE id = $1`, [id])
      await minute()
      expect(await rings(id)).toHaveLength(time)
    }
    expect((await admin(`SELECT "escalatedAt" IS NOT NULL AS told FROM "HelpCall" WHERE id = $1`, [id]))[0]).toEqual({ told: true })
    // Pressed again now: it is theirs, never closed for a new one.
    await replica(`UPDATE "HelpCall" SET "rungAt" = ${MINUTES(1)} WHERE id = $1`, [id])
    expect(await ok('caller', 'POST', '/production/calls/station', { code: SAFETY_CODE, clientEventId: clientId() })).toMatchObject({ existing: true, call: { id } })
  })

  it('"I cannot come": the last one who came takes it back, and everybody hears it again at once; another one still comes: quiet', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await ok('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await ok('green', 'POST', `/production/calls/${sent.id}/here`, {})
    await ok('green', 'POST', `/production/calls/${sent.id}/not-coming`, {})
    expect(await rings(sent.id)).toEqual([])
    await ok('line', 'POST', `/production/calls/${sent.id}/not-coming`, {})
    expect(await rings(sent.id)).toEqual(['WITHDREW'])
    expect(await stationCall(sent.id)).toMatchObject({ status: 'SEEN', comers: [], heard: { now: true } })
    // Said when they were not coming: nothing happens; and they may come after all.
    await ok('line', 'POST', `/production/calls/${sent.id}/not-coming`, {})
    expect(await rings(sent.id)).toHaveLength(1)
    await ok('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    expect(await stationCall(sent.id)).toMatchObject({ status: 'ON_THE_WAY' })
    // Another kind of call has no such words.
    const material = await send('caller', 'MATERIAL')
    expect((await call('red', 'POST', `/production/calls/${material.id}/here`, {})).statusCode).toBe(409)
  })

  it('no setting makes it slower, and the office cannot switch the ringing off', async () => {
    const types = (await ok('manager', 'GET', `/production/calls/types?siteId=${A.siteA1}`)).types
    const safety = types.find((type: Json) => type.code === SAFETY_CODE)
    expect(safety.escalateAfterMinutes).toBe(2)
    const change = (minutes: number | null) => app.inject({ method: 'PATCH', url: `/production/calls/types/${safety.id}`, headers: { 'x-test-session': 'manager', 'idempotency-key': clientId() }, payload: { version: safety.version, escalateAfterMinutes: minutes } })
    for (const minutes of [null, 240]) expect((await change(minutes)).body).toContain('SAFETY_MINUTES')
  })

  it('the station picked on a phone was closed since: the call for a person hurt goes out all the same, and hangs elsewhere', async () => {
    const [closed] = await admin<{ id: string }>(`INSERT INTO "Station" (id, "tenantId", "companyId", "siteId", "workCentreId", code, name, status) SELECT $2, "tenantId", "companyId", "siteId", "workCentreId", $3, 'Seed closed', 'ACTIVE' FROM "Station" WHERE id = $1 RETURNING id`, [A.sew1, newId(), `X-${run}`])
    await signOut('caller')
    await signIn('caller')
    await admin(`UPDATE "FloorSession" SET "stationId" = $2 WHERE "workerId" = $1 AND "endedAt" IS NULL`, [P.caller.worker, closed!.id])
    await admin(`UPDATE "Station" SET status = 'ARCHIVED' WHERE id = $1`, [closed!.id])
    for (const code of [SAFETY_CODE, 'MATERIAL']) expect((await send('caller', code)).station.id, code).not.toBe(closed!.id)
    await admin(`UPDATE "FloorSession" SET "stationId" = NULL WHERE "workerId" = $1 AND "endedAt" IS NULL`, [P.caller.worker])
  })

  it('the bell of the office: the safety officer and a first aider of the office hear a person hurt, and no other call', async () => {
    const users = { officer: newId(), aider: newId(), nobody: newId() }
    for (const [name, id] of Object.entries(users)) await replica(`INSERT INTO "User" SELECT (jsonb_populate_record(u, jsonb_build_object('id', $2::text, 'email', $3::text, 'displayName', $4::text))).* FROM "User" u WHERE u.id = $1`, [A.member, id, `${name}-${run}@example.test`, `Seed ${name}`])
    await addRole(h, TENANT, users.officer, 'safety_officer')
    await addRole(h, TENANT, users.aider, 'sales')
    await addRole(h, TENANT, users.nobody, 'sales')
    const [like] = await admin<{ employeeId: string }>('SELECT "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
    const employeeId = newId()
    await replica(`INSERT INTO "Employee" SELECT (jsonb_populate_record(e, jsonb_build_object('id', $2::text, 'employeeCode', $3::text, 'userId', $4::text))).* FROM "Employee" e WHERE e.id = $1`, [like!.employeeId, employeeId, `O-${run}`, users.aider])
    await replica(`INSERT INTO "SafetyAppointment" (id, "tenantId", "companyId", "siteId", role, "employeeId", "fromDate") VALUES ($1, $2, $3, $4, 'FIRST_AID', $5, current_date - 1)`, [newId(), A.tenant, A.companyA, A.siteA1, employeeId])
    const hurt = await bellsOf((await send('caller', SAFETY_CODE)).id)
    expect(hurt).toEqual(expect.arrayContaining([users.officer, users.aider, A.actor]))
    expect(hurt).not.toContain(users.nobody)
    const material = await bellsOf((await send('caller', 'MATERIAL')).id)
    for (const id of Object.values(users)) expect(material).not.toContain(id)
    // To hear it is no right to answer it.
  })
})

describe('who is here decides who hears it', () => {
  const leaderCall = () => send('caller', 'TEAM_LEADER')

  it('the own leader is away: the leader of the place hears it too; then every leader; then who may answer at all. The own leader finds it when they sign in', async () => {
    await noTeamNamed()
    await admin('UPDATE "FloorSession" SET "stationId" = $2 WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker, A.sew1])
    await onShift('line', 'green')
    const sent = await leaderCall()
    expect(await screensOf(sent.id)).toEqual(['red', 'line'])
    expect(sent.heard).toEqual({ at: 'FLOOR', now: true, names: ['Seed Line'], more: 0 })
    await onShift('green')
    expect(await screensOf(sent.id)).toEqual(['red', 'line', 'green'])
    await onShift('technician')
    expect(await screensOf(sent.id)).toEqual(['red', 'line', 'green', 'inspector', 'technician'])
    expect(await heardBy('caller', sent.id)).toEqual({ at: 'FLOOR', now: true, names: ['Seed Technician'], more: 0 })
    await onShift('red', 'technician')
    expect(await screensOf(sent.id)).toEqual(['red'])
  })

  it('nobody is signed in: the caller reads that nobody has it, never only "sent"; the office has its bell', async () => {
    await onShift()
    for (const code of ['TEAM_LEADER', 'MATERIAL', SAFETY_CODE]) {
      const sent = await send('caller', code)
      expect(sent.heard, code).toEqual({ at: 'FLOOR', now: false, names: [], more: 0 })
      expect(await heardBy('caller', sent.id), code).toEqual({ at: 'FLOOR', now: false, names: [], more: 0 })
      expect(await bellsOf(sent.id), code).toContain(A.actor)
    }
    // A question about a basket that nobody of the floor has rings in the office at once as well.
    const ask = await send('caller', 'ASK_OTHER', BASKET)
    expect(ask.heard).toMatchObject({ now: false })
    expect(await bellsOf(ask.id)).toContain(A.actor)
  })

  it('a team the site named: its leader; that team is away: the caller\'s own leader too', async () => {
    await admin('UPDATE "HelpCallType" SET "responderTeamId" = $2 WHERE id = $1', [kinds.MATERIAL, A.lineTeam])
    await onShift('red', 'line', 'green')
    const sent = await send('caller', 'MATERIAL')
    expect(await screensOf(sent.id)).toEqual(['line'])
    expect(sent.heard.names).toEqual(['Seed Line'])
    await onShift('red', 'green')
    expect(await screensOf(sent.id)).toEqual(['red', 'line'])
    await noTeamNamed()
  })

  it('"I am coming" to a person hurt: said once however often it is tapped, others may come too, it stays on every screen until it is solved', async () => {
    await onShift('red', 'line', 'green')
    const sent = await send('caller', SAFETY_CODE)
    // A double tap: both at one moment, then once more. The person comes once, and no tap is refused.
    const said = await Promise.all([call('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {}), call('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})])
    for (const answer of [...said, await call('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})]) expect(answer.statusCode, answer.body).toBe(200)
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.comeToCall'`, [sent.id])).toEqual([{ n: 1 }])
    expect(await screensOf(sent.id)).toEqual(['red', 'line', 'green'])
    await ok('green', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    expect((await ok('red', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ mine: false, here: false, comers: [{ name: 'Seed Line', here: false }, { name: 'Seed Green', here: false }] })
    expect((await ok('line', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ mine: true, status: 'ON_THE_WAY' })
    expect((await ok('caller', 'GET', '/production/calls/station')).open.find((row: Json) => row.id === sent.id)).toMatchObject({ status: 'ON_THE_WAY', coming: { step: 'ON_THE_WAY', by: { name: 'Seed Line' } }, comers: [{ by: { name: 'Seed Line' }, here: null }, { by: { name: 'Seed Green' }, here: null }] })
    await ok('line', 'POST', `/production/calls/${sent.id}/here`, {})
    await ok('line', 'POST', `/production/calls/${sent.id}/solve`, {})
    // Who solved it has nothing left; the other one who was coming reads for a moment that it is closed, and by whom.
    expect(await screensOf(sent.id)).toEqual(['green'])
    expect((await ok('green', 'GET', '/production/calls/for-me')).calls).toMatchObject([{ id: sent.id, status: 'SOLVED', closed: 'LEADER' }])
    expect(await admin(`SELECT "onTheWayById" AS first, status::text AS status FROM "HelpCall" WHERE id = $1`, [sent.id])).toEqual([{ first: P.line.worker, status: 'SOLVED' }])
    expect(await admin(`SELECT ended::text AS ended, "hereAt" IS NOT NULL AS here FROM "HelpCallComer" WHERE "callId" = $1 ORDER BY "comingAt"`, [sent.id])).toEqual([{ ended: 'CLOSED', here: true }, { ended: 'CLOSED', here: false }])
  })

  it('the number to call is the one of the site of the call, on every phone that hears it: the country\'s, else the one the office typed; another kind of call brings none', async () => {
    await onShift('red', 'green')
    const numbers = async (id: string) => Promise.all((['red', 'green'] as const).map(async (who) => (await ok(who, 'GET', '/production/calls/for-me')).calls.find((row: Json) => row.id === id)?.emergency))
    const caller = async () => (await ok('caller', 'GET', '/production/calls/station')).emergency
    const [before] = await admin<{ address: unknown }>('SELECT address FROM "Site" WHERE id = $1', [A.siteA1])
    try {
      // A site in Pakistan. No leader has opened a page of Help: the number comes with the call.
      await replica(`UPDATE "Site" SET address = '{"country":"PK"}'::jsonb WHERE id = $1`, [A.siteA1])
      const sent = await send('caller', SAFETY_CODE)
      expect([await numbers(sent.id), await caller()]).toEqual([['1122', '1122'], '1122'])
      await replica(`INSERT INTO "FloorSettings" (id, "siteId", "tenantId", "companyId", "emergencyNumber") VALUES ($1, $1, $2, $3, '115') ON CONFLICT (id) DO UPDATE SET "emergencyNumber" = '115'`, [A.siteA1, A.tenant, A.companyA])
      expect([await numbers(sent.id), await caller()]).toEqual([['115', '115'], '115'])
      const material = await send('caller', 'MATERIAL')
      // Only the team leader hears it, and it brings no number.
      expect((await numbers(material.id)).filter((number) => number !== undefined)).toEqual([null])
    } finally {
      await replica('UPDATE "Site" SET address = $2::jsonb WHERE id = $1', [A.siteA1, before!.address === null ? null : JSON.stringify(before!.address)])
      await replica('UPDATE "FloorSettings" SET "emergencyNumber" = NULL WHERE id = $1', [A.siteA1])
    }
  })

  it('somebody closed the call of a person hurt: its caller reads who, as a role; closed by themself, or open again: nothing', async () => {
    await admin(`UPDATE "Worker" SET locale = 'en' WHERE id = $1`, [P.caller.worker])
    await onShift('red', 'line', 'aider')
    const closed = async () => (await ok('caller', 'GET', '/production/calls/station')).closedHurt
    for (const [session, by] of [['line', 'LEADER'], ['manager', 'OFFICE']] as const) {
      const sent = await send('caller', SAFETY_CODE)
      expect(await closed(), 'an open one').toBeNull()
      await ok(session, 'POST', `/production/calls/${sent.id}/solve`, {})
      expect(await closed(), session).toEqual({ id: sent.id, by })
    }
    const own = await send('caller', SAFETY_CODE)
    await ok('caller', 'POST', `/production/calls/station/${own.id}/solve`, {})
    expect(await closed()).toEqual({ id: own.id, by: 'YOU' })
    // Half an hour later it is told no more. Every closed call goes back in time: the newest one that was closed is the one told, and calls
    // of the tests before were closed a moment ago too.
    const back = ['sentAt', 'seenAt', 'onTheWayAt', 'solvedAt', 'cancelledAt'].map((column) => `"${column}" = "${column}" - interval '31 minutes'`).join(', ')
    await replica(`UPDATE "HelpCall" SET ${back} WHERE "tenantId" = $1 AND status IN ('SOLVED', 'CANCELLED')`, [A.tenant])
    expect(await closed()).toBeNull()
  })

  it('nobody came in its minutes: every leader has it', async () => {
    await onShift('red', 'line', 'green')
    const sent = await send('caller', 'PAPER')
    expect(await screensOf(sent.id)).toEqual(['red'])
    await replica(`UPDATE "HelpCall" SET "sentAt" = now() - interval '11 minutes', "escalatedAt" = now() WHERE id = $1`, [sent.id])
    expect(await screensOf(sent.id)).toEqual(['red', 'line', 'green'])
    expect((await ok('green', 'GET', '/production/calls/for-me')).calls.find((row: Json) => row.id === sent.id)).toMatchObject({ escalated: true })
  })

  it('a person hurt stands before every other call; a leader never hears their own call', async () => {
    await onShift('red', 'line')
    await send('caller', 'MATERIAL')
    await send('caller', 'PAPER')
    const hurt = await send('caller', SAFETY_CODE)
    expect((await ok('red', 'GET', '/production/calls/for-me')).calls.map((row: Json) => row.id)[0]).toBe(hurt.id)
    await quiet()
    const own = await send('red', 'TEAM_LEADER')
    expect(await screensOf(own.id)).toEqual(['line'])
  })
})

describe('a person hurt: the first aiders of the site', () => {
  const forMe = async (who: Who) => (await ok(who, 'GET', '/production/calls/for-me')).calls as Json[]
  /** As the phone's queue sends it. */
  const queued = async (who: Who, step: string, callId: string): Promise<Json> => {
    const event = { clientEventId: clientId(), seq: count, kind: 'andon.call.answer', occurredAt: new Date().toISOString(), payload: { callId, step } }
    return (await ok(who, 'POST', '/floor/sync', { events: [event] })).events[0]
  }

  it('they hear it whatever their role, first in the words of the caller, and say that they come; no other call reaches them; when the naming ended it is over', async () => {
    const appointment = newId()
    await replica(`INSERT INTO "SafetyAppointment" (id, "tenantId", "companyId", "siteId", role, "employeeId", "fromDate") SELECT $1, w."tenantId", w."companyId", w."siteId", 'FIRST_AID', w."employeeId", current_date - 10 FROM "Worker" w WHERE w.id = $2`, [appointment, P.aider.worker])
    await onShift('red', 'line', 'green', 'aider')
    const hurt = await send('caller', SAFETY_CODE)
    const material = await send('caller', 'MATERIAL')
    expect(await screensOf(hurt.id)).toEqual(['red', 'line', 'green'])
    expect(await forMe('aider')).toMatchObject([{ id: hurt.id, hurt: true, by: 'Seed Caller', mine: false }])
    expect(await heardBy('caller', hurt.id)).toEqual({ at: 'FLOOR', now: true, names: ['Seed Aider', 'Seed Red', 'Seed Line'], more: 1 })

    // REFUSED: a call that is not for a person hurt, and to cancel somebody's call for help.
    expect(await queued('aider', 'ON_THE_WAY', material.id)).toMatchObject({ status: 'refused' })
    expect(await queued('aider', 'CANCELLED', hurt.id)).toMatchObject({ status: 'refused' })
    // "I am coming", then "Solved", from their phone's queue; the caller reads who.
    expect(await queued('aider', 'ON_THE_WAY', hurt.id)).toMatchObject({ status: 'accepted' })
    expect(await forMe('aider')).toMatchObject([{ id: hurt.id, mine: true }])
    expect(await screensOf(hurt.id)).toEqual(['red', 'line', 'green'])
    expect((await ok('caller', 'GET', '/production/calls/station')).open.find((row: Json) => row.id === hurt.id)).toMatchObject({ coming: { by: { name: 'Seed Aider' } } })
    expect(await queued('aider', 'SOLVED', hurt.id)).toMatchObject({ status: 'accepted' })

    // Only the first aider is here: somebody has it, and nobody reads that nobody has.
    await onShift('aider')
    const again = await send('caller', SAFETY_CODE)
    expect(again.heard).toEqual({ at: 'FLOOR', now: true, names: ['Seed Aider'], more: 0 })
    await replica(`UPDATE "SafetyAppointment" SET "untilDate" = current_date - 1 WHERE id = $1`, [appointment])
    expect(await forMe('aider')).toEqual([])
    expect(await queued('aider', 'ON_THE_WAY', again.id)).toMatchObject({ status: 'refused' })
    expect(await heardBy('caller', again.id)).toMatchObject({ now: false })
  })
})

describe('the office reads it in its own words', () => {
  it('two people hurt are read as two in the list: a person hurt names who calls; every other kind names nobody', async () => {
    await onShift('red', 'line')
    const mine = await send('caller', SAFETY_CODE)
    const other = await send('line', SAFETY_CODE)
    const material = await send('caller', 'MATERIAL')
    const rows = (await ok('manager', 'GET', '/production/calls?view=open&limit=200')).calls as Json[]
    const called = (id: string) => rows.find((row) => row.id === id)!.calledBy
    expect(called(mine.id)).toBe('Seed Caller')
    // This leader has not read the worker notice, so no record names them.
    expect(called(other.id)).toBeNull()
    expect(called(material.id)).toBeNull()
  })

  it('the bell says the place in the language of each person', async () => {
    const [place] = await admin<{ id: string; en: string; it: string }>(`SELECT id, "nameI18n"->>'en' AS en, "nameI18n"->>'it' AS it FROM "Department" WHERE "tenantId" = $1 AND "nameI18n"->>'en' <> "nameI18n"->>'it' ORDER BY number LIMIT 1`, [A.tenant])
    await admin(`UPDATE "User" SET locale = CASE id WHEN $1 THEN 'en' ELSE 'it' END WHERE id IN ($1, $2)`, [A.actor, A.member])
    await admin('UPDATE "FloorSession" SET "stationId" = NULL WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker])
    const sent = await send('caller', 'TEAM_LEADER')
    await ok('caller', 'POST', `/production/calls/station/${sent.id}/details`, { departmentId: place!.id })
    expect(await bellsOf(sent.id)).toEqual(expect.arrayContaining([A.actor, A.member]))
    const labels = Object.fromEntries((await admin<{ userId: string; label: string }>(`SELECT "userId", "recordLabel" AS label FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'notifications.calls.raisedNear'`, [sent.id])).map((row) => [row.userId, row.label]))
    expect(labels).toEqual({ [A.actor]: place!.en, [A.member]: place!.it })
  })
})

describe('the walls', () => {
  it('a person whose role answers no call reads none, also not for a person hurt; the office has its own page (403)', async () => {
    await onShift('red', 'aider')
    await send('caller', SAFETY_CODE)
    await send('red', 'MATERIAL')
    expect(await ok('aider', 'GET', '/production/calls/for-me')).toEqual({ calls: [], own: [], ownClosed: null })
    expect((await call('manager', 'GET', '/production/calls/for-me')).statusCode).toBe(403)
  })

  it('a site that names no worker: no name goes out, not of the caller and not of who has it', async () => {
    await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'STATION' WHERE id = $1`, [A.siteA1])
    try {
      await onShift('red', 'line')
      const sent = await send('caller', 'TEAM_LEADER')
      expect(sent.heard).toEqual({ at: 'FLOOR', now: true, names: [], more: 0 })
      expect(await screensOf(sent.id)).toContain('red')
      expect(JSON.stringify(await ok('red', 'GET', '/production/calls/for-me'))).not.toContain('Seed Caller')
    } finally {
      await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'WORKER' WHERE id = $1`, [A.siteA1])
    }
  })

  it('a team leader\'s ask of the Team card is the office\'s: no floor screen shows it as a call for help', async () => {
    await onShift('red', 'line')
    const answer = await call('red', 'POST', '/production/baskets/team/ask', { kind: 'PEOPLE', clientEventId: clientId() })
    expect([200, 201], answer.body).toContain(answer.statusCode)
    const [row] = await admin<{ id: string }>(`SELECT h.id FROM "HelpCall" h JOIN "HelpCallType" t ON t.id = h."typeId" WHERE t.code = 'TEAM_PEOPLE' AND h.status = 'SENT' AND h."siteId" = $1`, [A.siteA1])
    expect(await screensOf(row!.id)).toEqual([])
    expect(await bellsOf(row!.id)).toContain(A.actor)
  })
})
