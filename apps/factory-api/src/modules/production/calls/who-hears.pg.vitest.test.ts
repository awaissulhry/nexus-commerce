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
/** Who has the call in the bell, after the office's worker ran. */
async function bellsOf(callId: string): Promise<string[]> {
  for (const row of await admin(`SELECT * FROM "OutboxEvent" WHERE subject = $1 AND type IN ('help_call.raised', 'help_call.escalated') ORDER BY "occurredAt", id`, [callId])) {
    await fanOut(callerFor(h.database, systemContext(A.tenant, `bell-${row.id}`)), { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, occurredAt: row.occurredAt.toISOString(), payload: row.payload } as never)
  }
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
    await admin('UPDATE "FloorSession" SET "stationId" = NULL, "departmentId" = $2 WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker, department!.id])
    const sent = await send('caller', 'MATERIAL')
    const [station] = await active()
    expect(station).toMatchObject({ id: sent.station.id, kind: department!.kind })
    expect(department!.names).toContain(station!.name)
    expect(department!.names).toContain(sent.saidPlace.name)
    // It is written down like every station the office makes.
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1`, [station!.id])).toEqual([{ action: 'org.createStation' }])
    await admin('UPDATE "FloorSession" SET "departmentId" = NULL WHERE "workerId" = $1 AND "endedAt" IS NULL', [P.caller.worker])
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

  it('"I am coming": it stays with who comes, leaves the others, and the caller reads who; solved it is gone', async () => {
    await onShift('red', 'line', 'green')
    const sent = await send('caller', SAFETY_CODE)
    // A double tap: both at one moment, then once more. The person comes once, and no tap is refused.
    const said = await Promise.all([call('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {}), call('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})])
    for (const answer of [...said, await call('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})]) expect(answer.statusCode, answer.body).toBe(200)
    expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.comeToCall'`, [sent.id])).toEqual([{ n: 1 }])
    expect((await call('green', 'POST', `/production/calls/${sent.id}/on-the-way`, {})).statusCode).toBe(409)
    expect(await screensOf(sent.id)).toEqual(['line'])
    expect((await ok('line', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ mine: true, status: 'ON_THE_WAY' })
    expect((await ok('caller', 'GET', '/production/calls/station')).open.find((row: Json) => row.id === sent.id)).toMatchObject({ coming: { step: 'ON_THE_WAY', by: { name: 'Seed Line' } } })
    await ok('line', 'POST', `/production/calls/${sent.id}/solve`, {})
    expect(await screensOf(sent.id)).toEqual([])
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
    expect((await ok('green', 'GET', '/production/calls/for-me')).calls[0]).toMatchObject({ escalated: true })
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
    expect(await screensOf(hurt.id)).toEqual([])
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
    expect(await ok('aider', 'GET', '/production/calls/for-me')).toEqual({ calls: [] })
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
