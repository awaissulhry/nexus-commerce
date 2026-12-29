import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon, type AndonSeed } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPlant } from '../../../../../../packages/factory-db/seed/plant'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addRole, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { applyQueued } from '../../../platform/floor-sync/kinds'
import { stationStates } from '../boards/facts'
import { runCallEscalation } from './escalation'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'

/**
 * Help calls (B-W2b-35; MES-142, MES-143, MES-144, MES-145, MES-147, MES-137) on the local stack with the app's real
 * routes: a throwaway PostgreSQL 17 database from the migrations (the runtime logins: row-level security, the column grants
 * and the …_floor_work_w2b_guards triggers on HelpCallType and HelpCall are real), the factory-db seeds of two tenants up to
 * the line's signals (plant A1 names workers and its operator acknowledged the notice, its team leader did not; B1 names
 * stations; A1's help-call types MATERIAL and MAINTENANCE answered by the line team L1-A, TEAM_LEADER by the site's team
 * leaders, all booking the waiting to WAIT_HELP; a SOLVED material call with its waiting block and an open maintenance call
 * at SEW-02), the standard reason lists, the plant (a maintenance job at A1), and made-up tablets at SEW-01, SEW-02, B1's
 * SEW-01 and a line tablet of L1 (no station). Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/calls`.
 */

let h: Harness
let app: FastifyInstance
let andon: AndonSeed

const ns = { a: 'calls-a', b: 'calls-b' } as const
const idOf = (namespace: string, key: string) => seedUuid(namespace, key)
const A = {
  tenant: idOf(ns.a, 'tenant'),
  actor: idOf(ns.a, 'actor'),
  member: idOf(ns.a, 'user:member'),
  companyA: idOf(ns.a, 'company:A'),
  companyB: idOf(ns.a, 'company:B'),
  siteA1: idOf(ns.a, 'site:A1'),
  siteB1: idOf(ns.a, 'site:B1'),
  lineL1: idOf(ns.a, 'site:A1:line:L1'),
  sew1: idOf(ns.a, 'site:A1:station:SEW-01'),
  sew2: idOf(ns.a, 'site:A1:station:SEW-02'),
  b1Sew1: idOf(ns.a, 'site:B1:station:SEW-01'),
  operator: idOf(ns.a, 'worker:A1:operator'),
  lead: idOf(ns.a, 'worker:A1:lead'),
  b1Operator: idOf(ns.a, 'worker:B1:operator'),
  wo1: idOf(ns.a, 'production:work-order:WO-0001'),
  bundle1: idOf(ns.a, 'production:bundle:WO-0001:1'),
  teamA: idOf(ns.a, 'people:team:A1:L1-A'),
  teamB: idOf(ns.a, 'people:team:B1:L1-B'),
  sewTablet: newId(),
  sew2Tablet: newId(),
  lineTablet: newId(),
  b1Tablet: newId(),
  phone: newId(),
  otherPhone: newId(),
}
const B = { tenant: idOf(ns.b, 'tenant') }
const TENANT: TestTenant = { id: A.tenant, slug: ns.a, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (tenantId: string, grants: Grant[], actorId: string = newId()): SessionContext => ({ audience: 'office', tenantId, actorId, grants })
const floorAt = (deviceId: string, actorId: string, permissions: Permission[], site = { companyId: A.companyA, siteId: A.siteA1 }): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: site.siteId,
  deviceId,
  grants: [{ permissions, companies: [site.companyId], sites: [site.siteId], parties: 'all' }],
})
const ALL: Permission[] = ['production.calls.view', 'production.calls.answer', 'production.calls.manage']
const RESPONDER: Permission[] = ['floor.work', 'floor.lead', 'production.calls.view', 'production.calls.answer']
const SESSIONS: Record<string, SessionContext> = {
  manager: office(A.tenant, [grant(ALL)], A.actor),
  // A person with an account, so with a language of their own.
  account: office(A.tenant, [grant(['production.calls.view'])], A.member),
  memberHome: office(A.tenant, [grant(['home.view', 'production.calls.view'])], A.member),
  viewer: office(A.tenant, [grant(['production.calls.view'])]),
  floorNow: office(A.tenant, [grant(['workorders.view'])]),
  companyB: office(A.tenant, [grant(ALL, [A.companyB])]),
  otherTenant: office(B.tenant, [grant(ALL)]),
  operator: floorAt(A.sewTablet, A.operator, ['floor.work']),
  operatorAtSew2: floorAt(A.sew2Tablet, A.operator, ['floor.work']),
  operatorOnLine: floorAt(A.lineTablet, A.operator, ['floor.work']),
  lead: floorAt(A.lineTablet, A.lead, RESPONDER),
  // Two own phones where no department is picked: their people stand at no station.
  phone: floorAt(A.phone, A.operator, ['floor.work']),
  otherPhone: floorAt(A.otherPhone, A.lead, ['floor.work']),
  // Another person on the tablet of SEW-01.
  leadAtSew: floorAt(A.sewTablet, A.lead, ['floor.work']),
  b1Operator: floorAt(A.b1Tablet, A.b1Operator, ['floor.work'], { companyId: A.companyB, siteId: A.siteB1 }),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `t-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key ?? freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const refusalOf = (error: Json): string => String(error.issues?.[0]?.path ?? '')
const keysOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...keysOf(item)]) : []
const callRow = async (id: string) => (await admin('SELECT status::text AS status, "workerId", "employeeId", "lineId", "seenAt", "seenById", "onTheWayAt", "onTheWayById", "solvedAt", "solvedById", "cancelledById", "resolutionCode", "outcomeRecordType", note, version FROM "HelpCall" WHERE id = $1', [id]))[0]!
const eventsOf = async (type: string, subject: string) => admin('SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id', [type, subject])
const waitingOf = async (callId: string) => admin('SELECT b.status::text AS status, b.source::text AS source, b."workerId", b."stationId", b."startedAt", b."endedAt", b."workOrderId", c.code FROM "OffStandardEntry" b JOIN "OffStandardCode" c ON c.id = b."codeId" WHERE b."helpCallId" = $1 ORDER BY b."startedAt"', [callId])
const auditOf = async (recordId: string) => admin('SELECT action, before, after, reason FROM "AuditLog" WHERE "recordId" = $1 ORDER BY "at", id', [recordId])
let cid = 0
const clientId = () => `call-${run}-${++cid}`
/** Person words that must never travel in a list, a board, a count or an event. */
const PERSON_KEYS = /^(workerId|employeeId|caller|seenById|onTheWayById|solvedById|cancelledById|createdById|userId)$/

/** The worker's fan-out over the outbox rows of these types written since the mark; how many notifications it made. */
let mark = new Date(0)
async function fanOutSince(types: readonly string[]): Promise<number> {
  const rows = await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = ANY($2) AND "occurredAt" >= $3 ORDER BY "occurredAt", id`, [A.tenant, types, mark])
  let made = 0
  for (const row of rows) {
    const envelope = { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload }
    made += await fanOut(callerFor(h.database, systemContext(A.tenant, `test-${row.id}`)), envelope)
  }
  mark = new Date()
  return made
}

const floorCaller = (session: string) => callerFor(h.database, { ...(SESSIONS[session] as SessionContext), requestId: `test-${run}-${session}` } as RequestContext)

let SAID: Record<string, string> = {}

beforeAll(async () => {
  h = await startHarness('calls')
  for (const namespace of [ns.a, ns.b]) {
    await seedCore({ db: h.database, namespace })
    await seedReasons({ db: h.database, namespace })
    const seeded = await seedAndon({ db: h.database, namespace })
    await seedNumbering({ db: h.database, namespace })
    await seedPlant({ db: h.database, namespace })
    if (namespace === ns.a) andon = seeded
  }
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // The line team's lead (E2) answers from the office too: their account gets the floor supervisor's role.
  await addRole(h, TENANT, A.member, 'floor_supervisor')
  const device = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", "lineId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, $6, $7::"DeviceMode", $8, 'TABLET', 'ACTIVE', now())`
  await admin(device, [A.sewTablet, A.tenant, A.companyA, A.siteA1, A.sew1, null, 'STATION', 'Sewing tablet 1'])
  await admin(device, [A.sew2Tablet, A.tenant, A.companyA, A.siteA1, A.sew2, null, 'STATION', 'Sewing tablet 2'])
  await admin(device, [A.lineTablet, A.tenant, A.companyA, A.siteA1, null, A.lineL1, 'LINE', 'Line 1 tablet'])
  const phone = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`
  await admin(phone, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator, 'Operator phone'])
  await admin(phone, [A.otherPhone, A.tenant, A.companyA, A.siteA1, A.lead, 'Leader phone'])
  await admin(device, [A.b1Tablet, A.tenant, A.companyB, A.siteB1, A.b1Sew1, null, 'STATION', 'B1 sewing tablet'])
  // The office people of the seed read Italian: a notice says the kind of the call in the language of who reads it.
  SAID = Object.fromEntries((await admin<{ code: string; word: string }>(`SELECT code, "labelIt" AS word FROM "ReasonCode" WHERE "tenantId" = $1 AND list = 'HELP_CALL'`, [A.tenant])).map((row) => [row.code, row.word]))
  mark = new Date()
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

let qualityTypeId: string
let materialCallId: string
let leadCallId: string

describe('the help-call types and who answers them (MES-144; production.settings "Help-call routing")', () => {
  it('lists the site’s types with their words, team (or the site’s team leaders), members, waiting code and use', async () => {
    const answer = await ok('manager', 'GET', `/production/calls/types?siteId=${A.siteA1}`)
    expect(answer.canManage).toBe(true)
    // owb-b1 (order workflow seed): after the three W2b types, the floor's problems (sortOrder 40-70) and asks (110-150).
    // owb-fl-lm4: the team leader's asks between them (80-100); the office's routing lists them, a station never shows them.
    expect(answer.types.map((type: Json) => type.code)).toEqual(['MATERIAL', 'MAINTENANCE', 'TEAM_LEADER', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER', 'TEAM_PEOPLE', 'TEAM_OTHER_TEAM', 'TEAM_LESS_WORK', 'ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'])
    const [material, maintenance, teamLeader] = answer.types
    expect(material).toMatchObject({ kind: 'MATERIAL', labelEn: 'Material', labelIt: 'Materiale', icon: 'package', codeListed: true, responder: { kind: 'TEAM', team: { code: 'L1-A' }, members: 3 }, escalateAfterMinutes: 10, waitingCode: { code: 'WAIT_HELP' }, usedCount: 1, openCount: 0 })
    expect(maintenance).toMatchObject({ openCount: 1, responder: { kind: 'TEAM' } })
    expect(teamLeader).toMatchObject({ kind: 'SUPERVISOR', responder: { kind: 'TEAM_LEADERS', team: null, members: 1 }, escalateAfterMinutes: null })
    expect((await ok('viewer', 'GET', `/production/calls/types?siteId=${A.siteA1}`)).canManage).toBe(false)
    expect((await call('companyB', 'GET', `/production/calls/types?siteId=${A.siteA1}`)).statusCode).toBe(404)
  })

  it('adds a type from an active help-call code; REFUSED: the same code twice, a code not in the list, a team of another site, an indirect waiting code, 300 minutes', async () => {
    const created = await ok('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'quality', kind: 'QUALITY', responderTeamId: A.teamA, escalateAfterMinutes: 15 }, 201)
    qualityTypeId = created.type.id
    // owb-b1: added after the seeded ASK_OTHER (sortOrder 150).
    expect(created.type).toMatchObject({ code: 'QUALITY', kind: 'QUALITY', sortOrder: 160, active: true, responder: { kind: 'TEAM', members: 3 }, labelEn: 'Quality' })
    expect((await eventsOf('help_call_type.changed', qualityTypeId))[0]!.payload).toEqual({ typeId: qualityTypeId, code: 'QUALITY', kind: 'QUALITY', change: 'ADDED', fields: [] })
    expect(refusalOf(await no('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'QUALITY', kind: 'QUALITY' }, 409))).toBe('refusal/CODE_TAKEN')
    expect(refusalOf(await no('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'NOT_LISTED', kind: 'OTHER' }, 409))).toBe('refusal/CODE_NOT_LISTED')
    expect(refusalOf(await no('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'SAFETY', kind: 'OTHER', responderTeamId: A.teamB }, 409))).toBe('refusal/TEAM_NOT_ACTIVE')
    expect(refusalOf(await no('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'SAFETY', kind: 'OTHER', offStandardCodeId: andon.codeIds.CLEANING }, 409))).toBe('refusal/WAITING_CODE')
    expect(refusalOf(await no('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'SAFETY', kind: 'OTHER', escalateAfterMinutes: 300 }, 400))).toBe('body/escalateAfterMinutes')
    expect((await call('viewer', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'SAFETY', kind: 'OTHER' })).statusCode).toBe(403)
  })

  it('changes a type’s routing at its version and switches it off; REFUSED: its kind, a stale version', async () => {
    expect(refusalOf(await no('manager', 'PATCH', `/production/calls/types/${qualityTypeId}`, { version: 1, kind: 'MACHINE' }, 409))).toBe('refusal/KIND_FIXED')
    const changed = await ok('manager', 'PATCH', `/production/calls/types/${qualityTypeId}`, { version: 1, escalateAfterMinutes: 20, offStandardCodeId: andon.codeIds.WAIT_HELP })
    expect(changed.type).toMatchObject({ version: 2, escalateAfterMinutes: 20, waitingCode: { code: 'WAIT_HELP' } })
    const audit = (await auditOf(qualityTypeId)).at(-1)!
    expect(audit).toMatchObject({ action: 'production.changeCallType', before: { escalateAfterMinutes: 15, offStandardCodeId: null }, after: { escalateAfterMinutes: 20, offStandardCodeId: andon.codeIds.WAIT_HELP } })
    expect((await call('manager', 'PATCH', `/production/calls/types/${qualityTypeId}`, { version: 1, sortOrder: 5 })).statusCode).toBe(409)
    const off = await ok('manager', 'PATCH', `/production/calls/types/${qualityTypeId}`, { version: 2, active: false })
    expect(off.type).toMatchObject({ active: false, version: 3 })
    expect((await eventsOf('help_call_type.changed', qualityTypeId)).at(-1)!.payload).toMatchObject({ change: 'SWITCHED_OFF', fields: ['active'] })
  })
})

describe('one tap from the station (MES-142, MES-143, MES-137)', () => {
  it('shows the tablet’s station, the site’s active types as tiles and no open call', async () => {
    const state = await ok('operator', 'GET', '/production/calls/station')
    expect(state).toMatchObject({ subject: 'WORKER', station: { id: A.sew1, code: 'SEW-01', line: { id: A.lineL1 } }, open: [] })
    // owb-b1: the seeded problems and asks are active tiles too (QUALITY, switched off above, is not). owb-fl-lm4: the team
    // leader's asks (TEAM_PEOPLE, TEAM_OTHER_TEAM, TEAM_LESS_WORK) never are.
    expect(state.tiles.map((tile: Json) => tile.type.code)).toEqual(['MATERIAL', 'MAINTENANCE', 'TEAM_LEADER', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER', 'ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'])
    expect(state.tiles.every((tile: Json) => tile.open === null)).toBe(true)
  })

  it('sends a material call naming the work order, the bundle and what is missing; the caller and line are known', async () => {
    const sent = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1, note: 'Lining for size 52: two metres.' }, 201)
    materialCallId = sent.call.id
    expect(sent).toMatchObject({ existing: false, replayed: false, call: { status: 'SENT', station: { code: 'SEW-01' }, line: { code: 'L1' }, workOrder: { number: 'SEED-WO-0001' }, responderTeam: { code: 'L1-A' }, caller: { kind: 'WORKER', name: 'Seed Worker A1-1' }, bookWaiting: true, coming: null } })
    const [operator] = await admin('SELECT "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
    expect(operator!.employeeId).toEqual(expect.any(String))
    expect(await callRow(materialCallId)).toMatchObject({ status: 'SENT', workerId: A.operator, employeeId: operator!.employeeId, lineId: A.lineL1 })
    const [raised] = await eventsOf('help_call.raised', materialCallId)
    expect(raised!.payload).toMatchObject({ callId: materialCallId, kind: 'MATERIAL', code: 'MATERIAL', stationId: A.sew1, lineId: A.lineL1, workOrderId: A.wo1, bundleId: A.bundle1, by: 'FLOOR' })
    expect(keysOf(raised!.payload).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    expect((await auditOf(materialCallId))[0]).toMatchObject({ action: 'production.sendCall', after: { stationId: A.sew1, workerId: A.operator } })
    // MES-148: the station's waiting books to the type's off-standard code (WAIT_HELP) while the call is open.
    expect(await waitingOf(materialCallId)).toMatchObject([{ status: 'OPEN', source: 'HELP_CALL', workerId: A.operator, stationId: A.sew1, code: 'WAIT_HELP', endedAt: null, workOrderId: A.wo1 }])
    expect(sent.call).toMatchObject({ waitingBooked: true, waiting: { code: 'WAIT_HELP', status: 'OPEN', endedAt: null } })
    expect((await eventsOf('production.off_standard_started', (await admin('SELECT id FROM "OffStandardEntry" WHERE "helpCallId" = $1', [materialCallId]))[0]!.id))).toHaveLength(1)
  })

  it('a second tap shows the open call, never a second one; a queued call sent again is made once', async () => {
    // owr-s5-2 step 5a (D5; BASE owr-b-8): moved to the new truth — one open call per station + type + BASKET: the second tap names
    // the same basket (a tap about no basket would be a call of its own).
    const again = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 200)
    expect(again).toMatchObject({ existing: true, replayed: false, call: { id: materialCallId } })
    const id = clientId()
    const first = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.teamLeader, clientEventId: id }, 201)
    const resent = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.teamLeader, clientEventId: id }, 200)
    expect(resent).toMatchObject({ replayed: true, call: { id: first.call.id } })
    expect((await admin('SELECT count(*)::int AS n FROM "HelpCall" WHERE "stationId" = $1 AND status::text IN (\'SENT\', \'SEEN\', \'ON_THE_WAY\')', [A.sew1]))[0]!.n).toBe(2)
    // The station cancels the team-leader call it did not mean.
    const cancelled = await ok('operator', 'POST', `/production/calls/station/${first.call.id}/cancel`, {})
    expect(cancelled.call).toMatchObject({ status: 'CANCELLED', timeline: [{ step: 'SENT' }, { step: 'CANCELLED', by: { kind: 'WORKER', name: 'Seed Worker A1-1' } }] })
    // The operator already waits on the material call: that block covers the time, no second one.
    expect(await waitingOf(first.call.id)).toEqual([])
  })

  it('REFUSED: a switched-off type, another station without being the team leader, a bundle of another work order', async () => {
    expect(refusalOf(await no('operator', 'POST', '/production/calls/station', { typeId: qualityTypeId, clientEventId: clientId() }, 409))).toBe('refusal/TYPE_INACTIVE')
    // owr-s5-ov-c1 (pin moved; BLOCKS.md C51): a tablet at no station (the line tablet) was refused NO_STATION; an andon call always reaches
    // someone now — the site's team leaders, by the first station of the caller's team's line (L1-A on L1: SEW-01), no waiting booked.
    const routed = await ok('operatorOnLine', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId() }, 201)
    // It hangs on the first station of the team's line, and says the place it knows: the tablet's own line, never that station.
    expect(routed.call).toMatchObject({ station: { id: A.sew1 }, saidPlace: { name: expect.any(String) }, line: null, note: null })
    expect(routed.call.station.code).toBe(routed.call.saidPlace.name)
    expect(await waitingOf(routed.call.id)).toEqual([])
    expect((await ok('operatorOnLine', 'POST', `/production/calls/station/${routed.call.id}/cancel`, {})).call).toMatchObject({ status: 'CANCELLED' })
    // owr-ov-c5 (pin moved; BLOCKS.md C52): another station without being the team leader is the kit's passable warning (no longer a
    // refusal): the reason is asked; nothing is sent without it.
    expect(refusalOf(await no('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId(), stationId: A.sew2 }, 409))).toBe('override/OTHER_STATION')
    expect(refusalOf(await no('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.maintenance, clientEventId: clientId(), bundleId: A.bundle1 }, 400))).toBe('body/workOrderId')
    expect((await call('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: 'has spaces' })).statusCode).toBe(400)
  })

  // owr-ov-c5 (BLOCKS.md C52; the Owner's override rule of 12-03/04): anyone may call for another station, with a reason.
  it('owr-ov-c5: a worker calls for another station with a reason: sent there, its audit row says where it was sent from and keeps the reason', async () => {
    const reason = 'SEW-02 ran out of thread and nobody there has seen it.'
    const sent = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId(), stationId: A.sew2, override: { reason, codes: ['OTHER_STATION'] } }, 201)
    expect(sent.call).toMatchObject({ station: { id: A.sew2 }, status: 'SENT' })
    const [audit] = await auditOf(sent.call.id)
    expect(audit).toMatchObject({ action: 'production.sendCall', after: { stationId: A.sew2, sentFromStationId: A.sew1, overridden: { codes: ['OTHER_STATION'], reason } } })
    // Whose waiting it is at SEW-02 is not known: nothing is booked (only a tablet's own station books it).
    expect(await waitingOf(sent.call.id)).toEqual([])
    // The tablet that sent it cancels it (the rest of this file counts SEW-02's open calls).
    expect((await ok('operator', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})).call).toMatchObject({ status: 'CANCELLED' })
  })

  it('the team leader calls for another station of the line (MES-137: the lead requests extra material); a worker who has not acknowledged the notice is not named', async () => {
    const sent = await ok('lead', 'POST', '/production/calls/station', { typeId: andon.typeIds.teamLeader, clientEventId: clientId(), stationId: A.sew2, note: 'Recut needed at SEW-02.' }, 201)
    leadCallId = sent.call.id
    expect(sent.call).toMatchObject({ station: { code: 'SEW-02' }, caller: null, responderTeam: null })
    expect(await callRow(leadCallId)).toMatchObject({ workerId: null, employeeId: null })
    // Whose waiting it is at SEW-02 is not known: nothing is booked.
    expect(await waitingOf(leadCallId)).toEqual([])
  })

  it('adds words to the open call at its station; REFUSED: from another station', async () => {
    const answer = await ok('operator', 'POST', `/production/calls/station/${materialCallId}/details`, { note: 'Lining for size 52: three metres.' })
    expect(answer.call.note).toBe('Lining for size 52: three metres.')
    expect((await eventsOf('help_call.changed', materialCallId))[0]!.payload).toMatchObject({ change: 'DETAILS', outcomeRecordType: null })
    expect(refusalOf(await no('operatorAtSew2', 'POST', `/production/calls/station/${materialCallId}/details`, { note: 'x' }, 409))).toBe('refusal/NOT_THIS_STATION')
  })

  it('tells the responder team’s office people (ALERT), never the caller; the site’s team leaders for a type with no team', async () => {
    const made = await fanOutSince(['help_call.raised'])
    expect(made).toBeGreaterThanOrEqual(2)
    const told = await admin('SELECT "userId", category::text AS category, "messageKey", "recordType", "recordId", "recordLabel" FROM "Notification" WHERE "recordType" = \'HelpCall\' ORDER BY "createdAt", id')
    expect(told.find((row) => row.recordId === materialCallId)).toMatchObject({ userId: A.member, category: 'ALERT', messageKey: 'notifications.calls.raised', recordLabel: 'SEW-01' })
    expect(told.find((row) => row.recordId === leadCallId)).toMatchObject({ userId: A.member, recordLabel: 'SEW-02' })
    expect(told.every((row) => row.userId === A.member)).toBe(true)
  })
})

describe('the line view and the line TV (MES-147)', () => {
  it('shows each station of the line by its call state, no name and no output; the line tablet reads its own line', async () => {
    const board = await ok('lead', 'GET', '/production/calls/board')
    expect(board.line).toMatchObject({ id: A.lineL1, code: 'L1' })
    const byCode = Object.fromEntries(board.stations.map((station: Json) => [station.code, station]))
    expect(byCode['SEW-01']).toMatchObject({ state: 'CALLING', material: true })
    expect(byCode['SEW-02']).toMatchObject({ state: 'CALLING', material: false })
    expect(byCode['SEW-02'].calls.map((row: Json) => row.code).sort()).toEqual(['MAINTENANCE', 'TEAM_LEADER'])
    expect(board.canAnswer).toBe(true)
    expect(keysOf(board).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    expect((await ok('manager', 'GET', `/production/calls/board?lineId=${A.lineL1}`)).stations).toHaveLength(2)
    // B-W2b-66: Floor now's line card counts the same open calls.
    expect((await ok('floorNow', 'GET', `/production/reports/lines?siteId=${A.siteA1}`)).lines.find((line: Json) => line.id === A.lineL1).openCalls).toBe(board.calls.length)
    expect((await call('manager', 'GET', '/production/calls/board')).statusCode).toBe(400)
    expect((await call('operator', 'GET', '/production/calls/board')).statusCode).toBe(403)
  })
})

describe('Sent → Seen → On the way → Solved, with times (MES-145)', () => {
  it('the team leader is on the way: the call is seen at the same moment, by them; REFUSED: seen again, an operator answering', async () => {
    const answer = await ok('lead', 'POST', `/production/calls/${materialCallId}/on-the-way`, {})
    expect(answer.call).toMatchObject({ status: 'ON_THE_WAY', coming: { step: 'ON_THE_WAY', by: { kind: 'WORKER', name: 'Seed Worker A1-2' }, team: { code: 'L1-A' } } })
    const row = await callRow(materialCallId)
    expect(row).toMatchObject({ status: 'ON_THE_WAY', seenById: A.lead, onTheWayById: A.lead })
    expect(row.seenAt).toEqual(row.onTheWayAt)
    expect((await eventsOf('help_call.answered', materialCallId))[0]!.payload).toMatchObject({ step: 'ON_THE_WAY', status: 'ON_THE_WAY', actor: 'RESPONDER', by: 'FLOOR' })
    expect(refusalOf(await no('lead', 'POST', `/production/calls/${materialCallId}/seen`, {}, 409))).toBe('refusal/ALREADY_ON_THE_WAY')
    expect((await call('operator', 'POST', `/production/calls/${materialCallId}/seen`, {})).statusCode).toBe(403)
  })

  it('the station sees who is coming, and closes its own call: "It’s solved"; REFUSED: solved again', async () => {
    const state = await ok('operator', 'GET', '/production/calls/station')
    expect(state.tiles.find((tile: Json) => tile.type.code === 'MATERIAL').open).toMatchObject({ id: materialCallId, coming: { by: { name: 'Seed Worker A1-2' } } })
    const solved = await ok('operator', 'POST', `/production/calls/station/${materialCallId}/solve`, {})
    expect(solved.call).toMatchObject({ status: 'SOLVED', open: false, openSeconds: null })
    expect(solved.call.timeline.map((step: Json) => step.step)).toEqual(['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED'])
    expect(solved.call.times.resolveSeconds).toBeGreaterThanOrEqual(0)
    expect(await callRow(materialCallId)).toMatchObject({ status: 'SOLVED', solvedById: A.operator })
    // The waiting ends with the call: WAIT_HELP needs no approval, so it is approved as it ends.
    const [waited] = await waitingOf(materialCallId)
    expect(waited).toMatchObject({ status: 'APPROVED', source: 'HELP_CALL' })
    expect(new Date(waited!.endedAt).toISOString()).toBe(solved.call.solvedAt)
    expect(refusalOf(await no('operator', 'POST', `/production/calls/station/${materialCallId}/solve`, {}, 409))).toBe('refusal/SOLVED')
  })

  it('the office sees the maintenance call and solves it with how; cancels the team-leader call with the reason; REFUSED: a solved call cancelled', async () => {
    const maintenance = andon.callIds[1]
    const seen = await ok('manager', 'POST', `/production/calls/${maintenance}/seen`, { version: 1 })
    expect(seen.call).toMatchObject({ status: 'SEEN', seenBy: { kind: 'USER' } })
    expect(await callRow(maintenance)).toMatchObject({ seenById: A.actor })
    expect((await call('manager', 'POST', `/production/calls/${maintenance}/solve`, { version: 1, resolutionCode: 'FIXED' })).statusCode).toBe(409)
    const solved = await ok('manager', 'POST', `/production/calls/${maintenance}/solve`, { version: 2, resolutionCode: 'FIXED', resolutionNote: 'Needle plate tightened.' })
    expect(solved.call).toMatchObject({ status: 'SOLVED', resolutionCode: 'FIXED', resolutionNote: 'Needle plate tightened.' })
    expect(refusalOf(await no('manager', 'POST', `/production/calls/${maintenance}/cancel`, { reason: 'Sent by mistake.' }, 409))).toBe('refusal/SOLVED')
    const cancelled = await ok('manager', 'POST', `/production/calls/${leadCallId}/cancel`, { reason: 'Recut done already.' })
    expect(cancelled.call.status).toBe('CANCELLED')
    expect((await auditOf(leadCallId)).at(-1)).toMatchObject({ action: 'production.cancelCall', reason: 'Recut done already.' })
  })

  it('names what a call led to once (a maintenance job of the site); REFUSED: twice, a record that is not of the site', async () => {
    const [job] = await admin<{ id: string }>('SELECT id::text FROM "MaintenanceJob" WHERE "siteId" = $1 ORDER BY id LIMIT 1', [A.siteA1])
    expect(refusalOf(await no('manager', 'POST', `/production/calls/${andon.callIds[1]}/outcome`, { recordType: 'MaintenanceJob', recordId: newId() }, 400))).toBe('body/recordId')
    const named = await ok('manager', 'POST', `/production/calls/${andon.callIds[1]}/outcome`, { recordType: 'MaintenanceJob', recordId: job!.id })
    expect(named.call.outcome).toEqual({ recordType: 'MaintenanceJob', recordId: job!.id })
    expect(refusalOf(await no('manager', 'POST', `/production/calls/${andon.callIds[1]}/outcome`, { recordType: 'MaintenanceJob', recordId: job!.id }, 409))).toBe('refusal/OUTCOME_NAMED')
  })
})

describe('the office’s Help calls (production.calls SCR-142): per call and line, never per person', () => {
  it('lists the calls without naming a floor worker; a call’s record names the caller and who took each step', async () => {
    const all = await ok('manager', 'GET', `/production/calls?siteId=${A.siteA1}&view=all`)
    expect(all.calls.length).toBeGreaterThanOrEqual(5)
    expect(keysOf(all).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    const material = all.calls.find((row: Json) => row.id === materialCallId)
    expect(material).toMatchObject({ status: 'SOLVED', seenBy: { kind: 'WORKER', name: null }, times: { responseSeconds: expect.any(Number) } })
    expect((await ok('manager', 'GET', `/production/calls?siteId=${A.siteA1}`)).calls.every((row: Json) => row.open)).toBe(true)
    expect((await ok('manager', 'GET', `/production/calls?kind=MATERIAL&view=all`)).calls.every((row: Json) => row.type.kind === 'MATERIAL')).toBe(true)
    expect((await ok('companyB', 'GET', `/production/calls?view=all`)).calls.filter((row: Json) => row.siteId === A.siteA1)).toEqual([])
    const record = await ok('manager', 'GET', `/production/calls/${materialCallId}`)
    expect(record).toMatchObject({ canAnswer: true, call: { caller: { kind: 'WORKER', name: 'Seed Worker A1-1' }, timeline: [{ step: 'SENT', by: null }, { step: 'SEEN', by: { name: 'Seed Worker A1-2' } }, { step: 'ON_THE_WAY' }, { step: 'SOLVED', by: { name: 'Seed Worker A1-1' } }] } })
    const seeded = await ok('manager', 'GET', `/production/calls/${andon.callIds[0]}`)
    expect(seeded.call).toMatchObject({ waitingBooked: true, waiting: { code: 'WAIT_HELP', status: 'APPROVED' } })
    expect((await call('otherTenant', 'GET', `/production/calls/${materialCallId}`)).statusCode).toBe(404)
  })

  it('counts the tiles and today’s median response time; calls by hour by kind and line', async () => {
    const counts = await ok('manager', 'GET', `/production/calls/counts?siteId=${A.siteA1}`)
    expect(counts.tiles.OPEN).toBe(0)
    expect(counts.tiles.ANSWERED_TODAY).toBe(1)
    expect(counts.medianResponseSeconds).toEqual(expect.any(Number))
    expect(counts.waitingMinutes).toBe(5)
    const day = await ok('manager', 'GET', `/production/calls/by-hour?siteId=${A.siteA1}`)
    expect(day.hours).toHaveLength(24)
    // owr-s5-ov-c1 (pin moved; C51): the line tablet's routed MATERIAL call (cancelled, never answered) is one more call of the day.
    // owr-ov-c5 (pin moved; C52): the operator's MATERIAL call for SEW-02 with a reason (cancelled, never answered) is one more.
    expect(day.hours.reduce((sum: number, hour: Json) => sum + hour.calls, 0)).toBe(5)
    expect(day.byKind.find((row: Json) => row.kind === 'MATERIAL')).toMatchObject({ calls: 3, answered: 1 })
    expect(day.lines).toEqual([{ id: A.lineL1, code: 'L1', name: expect.any(String) }])
    expect(keysOf(day).filter((key) => PERSON_KEYS.test(key))).toEqual([])
  })
})

describe('a site that records stations, and the floor’s queue', () => {
  it('B1 names nobody: neither the caller nor who closed it at the station', async () => {
    const type = await ok('manager', 'POST', '/production/calls/types', { siteId: A.siteB1, code: 'SAFETY', kind: 'OTHER' }, 201)
    expect(type.type.responder).toMatchObject({ kind: 'TEAM_LEADERS' })
    const sent = await ok('b1Operator', 'POST', '/production/calls/station', { typeId: type.type.id, clientEventId: clientId() }, 201)
    expect(sent.call.caller).toBeNull()
    await ok('b1Operator', 'POST', `/production/calls/station/${sent.call.id}/solve`, {})
    expect(await callRow(sent.call.id)).toMatchObject({ status: 'SOLVED', workerId: null, solvedById: null })
  })

  it('applies a queued call with the tablet’s time once, and queued steps: a responder’s, then the station’s own close', async () => {
    const occurredAt = new Date(Date.now() - 10 * 60_000).toISOString()
    const event = { clientEventId: clientId(), kind: 'andon.call.send' as const, occurredAt, payload: { typeId: andon.typeIds.material } }
    const sent = await applyQueued(floorCaller('operatorAtSew2'), event, { key: `${A.sew2Tablet}.${event.clientEventId}` })
    expect(sent).toMatchObject({ status: 'accepted', result: { type: 'HelpCall' } })
    const id = (sent as { result: { id: string } }).result.id
    expect((await admin('SELECT "sentAt" FROM "HelpCall" WHERE id = $1', [id]))[0]!.sentAt.toISOString()).toBe(occurredAt)
    expect(await applyQueued(floorCaller('operatorAtSew2'), event, { key: `${A.sew2Tablet}.${event.clientEventId}` })).toMatchObject({ status: 'duplicate', result: { id } })
    const comes = { clientEventId: clientId(), kind: 'andon.call.answer' as const, payload: { callId: id, step: 'ON_THE_WAY' } }
    expect(await applyQueued(floorCaller('lead'), comes, { key: `${A.lineTablet}.${comes.clientEventId}` })).toMatchObject({ status: 'accepted' })
    const close = { clientEventId: clientId(), kind: 'andon.call.answer' as const, payload: { callId: id, step: 'CANCELLED' } }
    expect(await applyQueued(floorCaller('operatorAtSew2'), close, { key: `${A.sew2Tablet}.${close.clientEventId}` })).toMatchObject({ status: 'accepted' })
    expect(await callRow(id)).toMatchObject({ status: 'CANCELLED', onTheWayById: A.lead, cancelledById: A.operator })
    expect(await waitingOf(id)).toMatchObject([{ status: 'APPROVED', workerId: A.operator, stationId: A.sew2 }])
    const refused = { clientEventId: clientId(), kind: 'andon.call.answer' as const, payload: { callId: id, step: 'SOLVED' } }
    expect(await applyQueued(floorCaller('operatorAtSew2'), refused, { key: `${A.sew2Tablet}.${refused.clientEventId}` })).toMatchObject({ status: 'refused', refusal: { code: 'CANCELLED' } })
  })
})

describe('what a material call asks (B-W2b-81; MES-137)', () => {
  const details = (session: string, id: string, body: Json, status = 200) => ok(session, 'POST', `/production/calls/station/${id}/details`, body, status)

  it('told when it is sent: the row, the audit, the tablet, the line view and Help calls all read it; a queued call too', async () => {
    const sent = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId(), reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' }, 201)
    expect(sent.call).toMatchObject({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' })
    const id = sent.call.id as string
    expect((await auditOf(id))[0]).toMatchObject({ action: 'production.sendCall', after: { reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' } })
    expect((await ok('operator', 'GET', '/production/calls/station')).open.find((row: Json) => row.id === id)).toMatchObject({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' })
    expect((await ok('lead', 'GET', '/production/calls/board')).calls.find((row: Json) => row.id === id)).toMatchObject({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' })
    expect((await ok('manager', 'GET', '/production/calls?view=open')).calls.find((row: Json) => row.id === id)).toMatchObject({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' })
    expect((await ok('manager', 'GET', `/production/calls/${id}`)).call).toMatchObject({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' })
    await ok('operator', 'POST', `/production/calls/station/${id}/solve`, {})
  })

  it('told after the one tap, once; REFUSED: another value, Other with no words, on another kind of call, on a closed call, with nothing to say', async () => {
    const sent = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId() }, 201)
    const id = sent.call.id as string
    expect(sent.call).toMatchObject({ reasonCode: null, requestedQuantity: null })
    expect(refusalOf(await no('operator', 'POST', `/production/calls/station/${id}/details`, { reasonCode: 'OTHER' }, 409))).toBe('refusal/REQUEST_WORDS')
    expect((await details('operator', id, { reasonCode: 'MATERIAL_DAMAGED', requestedQuantity: '2.5' })).call).toMatchObject({ reasonCode: 'MATERIAL_DAMAGED', requestedQuantity: '2.5' })
    expect((await details('operator', id, { reasonCode: 'MATERIAL_DAMAGED', requestedQuantity: '2.5' })).call.requestedQuantity).toBe('2.5')
    expect(refusalOf(await no('operator', 'POST', `/production/calls/station/${id}/details`, { reasonCode: 'MATERIAL_WRONG' }, 409))).toBe('refusal/REQUEST_SET')
    expect(refusalOf(await no('operator', 'POST', `/production/calls/station/${id}/details`, { requestedQuantity: '3' }, 409))).toBe('refusal/REQUEST_SET')
    expect((await details('operator', id, { note: 'The lining tore on the rack.' })).call).toMatchObject({ note: 'The lining tore on the rack.', reasonCode: 'MATERIAL_DAMAGED' })
    await no('operator', 'POST', `/production/calls/station/${id}/details`, {}, 400)
    await no('operator', 'POST', `/production/calls/station/${id}/details`, { requestedQuantity: '0' }, 400)
    await no('operator', 'POST', `/production/calls/station/${id}/details`, { reasonCode: 'NOT_A_TILE' }, 400)
    await ok('operator', 'POST', `/production/calls/station/${id}/solve`, {})
    expect(refusalOf(await no('operator', 'POST', `/production/calls/station/${id}/details`, { note: 'Too late.' }, 409))).toBe('refusal/SOLVED')
    const other = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.maintenance, clientEventId: clientId() }, 201)
    expect(refusalOf(await no('operator', 'POST', `/production/calls/station/${other.call.id}/details`, { reasonCode: 'MATERIAL_SHORT' }, 409))).toBe('refusal/NOT_MATERIAL')
    expect(refusalOf(await no('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.teamLeader, clientEventId: clientId(), requestedQuantity: '1' }, 409))).toBe('refusal/NOT_MATERIAL')
    await ok('operator', 'POST', `/production/calls/station/${other.call.id}/solve`, {})
  })

  it('a call naming a draft work order goes out all the same; its waiting names no work order', async () => {
    const [draft] = await admin<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 AND "siteId" = $2 AND status = 'DRAFT' LIMIT 1`, [A.tenant, A.siteA1])
    const sent = await ok('operator', 'POST', '/production/calls/station', { typeId: andon.typeIds.material, clientEventId: clientId(), workOrderId: draft!.id }, 201)
    expect(await waitingOf(sent.call.id)).toMatchObject([{ status: 'OPEN', workOrderId: null }])
    await ok('operator', 'POST', `/production/calls/station/${sent.call.id}/solve`, {})
  })

  it('a queued call carries them too', async () => {
    const event = { clientEventId: clientId(), kind: 'andon.call.send' as const, payload: { typeId: andon.typeIds.material, reasonCode: 'MATERIAL_RECUT', requestedQuantity: '1' } }
    const queued = await applyQueued(floorCaller('operator'), event, { key: `${A.sewTablet}.${event.clientEventId}` })
    expect(queued).toMatchObject({ status: 'accepted' })
    const id = (queued as { result: { id: string } }).result.id
    expect((await ok('operator', 'GET', '/production/calls/station')).open.find((row: Json) => row.id === id)).toMatchObject({ reasonCode: 'MATERIAL_RECUT', requestedQuantity: '1' })
    await ok('operator', 'POST', `/production/calls/station/${id}/solve`, {})
  })
})

describe('a call for help is never refused, never waits behind another person\'s call, and names the right place', () => {
  const NOT_KNOWN = /^(Place not known|Luogo non noto)$/
  const send = (session: string, typeId: string, status = 201) => ok(session, 'POST', '/production/calls/station', { typeId, clientEventId: clientId() }, status)
  const cancel = (session: string, id: string) => ok(session, 'POST', `/production/calls/station/${id}/cancel`, {})
  const solve = (session: string, id: string) => ok(session, 'POST', `/production/calls/station/${id}/solve`, {})
  const kept = async (id: string) => (await admin<Json>('SELECT "stationId", "standsElsewhere", place, note, "workerId", "perPerson" FROM "HelpCall" WHERE id = $1', [id]))[0]!
  const toldOf = (id: string) => admin<{ messageKey: string; recordLabel: string; title: string }>(`SELECT DISTINCT "messageKey", "recordLabel", params->>'title' AS title FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1 ORDER BY "messageKey"`, [id])
  let safetyTypeId = ''

  beforeAll(async () => {
    safetyTypeId = (await ok('manager', 'POST', '/production/calls/types', { siteId: A.siteA1, code: 'SAFETY', kind: 'OTHER', responderTeamId: A.teamA, escalateAfterMinutes: 2 }, 201)).type.id
  })

  it('the office reads a person who is hurt first, then the newest, page by page; every place is in the language of who reads it', async () => {
    const speaks = (locale: string) => admin('UPDATE "User" SET locale = $2 WHERE id = $1', [A.member, locale])
    const [before] = await admin<{ locale: string }>('SELECT locale FROM "User" WHERE id = $1', [A.member])
    const read = async (query = '') => (await ok('account', 'GET', `/production/calls?siteId=${A.siteA1}&view=open${query}`)) as { calls: Json[]; nextCursor: string | null }
    const [stitching] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND number = 4`, [A.tenant])
    const first = await send('operator', andon.typeIds.maintenance)
    const hurt = await send('phone', safetyTypeId)
    const later = await send('otherPhone', andon.typeIds.material)
    // The phone's person reads Italian.
    expect((await ok('phone', 'POST', `/production/calls/station/${hurt.call.id}/details`, { departmentId: stitching!.id })).call).toMatchObject({ saidPlace: { name: 'Cucitura' }, station: { code: 'Cucitura', name: 'Detto dalla persona' } })

    await speaks('en')
    const { calls } = await read()
    expect(calls.slice(0, 3).map((row) => row.id)).toEqual([hurt.call.id, later.call.id, first.call.id])
    const times = calls.slice(1).map((row) => row.sentAt as string)
    expect(times.length).toBeGreaterThan(1)
    expect(times).toEqual([...times].sort().reverse())
    expect(calls[0]).toMatchObject({ type: { code: 'SAFETY' }, saidPlace: { name: 'Stitching' }, station: { code: 'Stitching', name: 'Said by the person' } })
    expect(calls[1]).toMatchObject({ saidPlace: { name: null }, station: { code: 'Place not known', name: 'Ask the person' } })
    expect(keysOf(calls).filter((key) => PERSON_KEYS.test(key))).toEqual([])
    const paged: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page = await read(`&limit=1${cursor ? `&cursor=${cursor}` : ''}`)
      paged.push(...page.calls.map((row) => row.id as string))
      cursor = page.nextCursor
    }
    expect(paged).toEqual(calls.map((row) => row.id))
    // The words a person reads find the call, in either language.
    for (const typed of ['stitch', 'cucit']) expect((await read(`&q=${typed}`)).calls.map((row) => row.id), typed).toContain(hurt.call.id)

    await speaks('it')
    const italian = (await read()).calls
    expect(italian[0]).toMatchObject({ saidPlace: { name: 'Cucitura' }, station: { code: 'Cucitura', name: 'Detto dalla persona' } })
    expect(italian[1]).toMatchObject({ station: { code: 'Luogo non noto', name: 'Chiedi alla persona' } })
    await speaks(before!.locale)
    await cancel('operator', first.call.id)
    await cancel('phone', hurt.call.id)
    await cancel('otherPhone', later.call.id)
  })

  it('whoever stands at that station gets an own call when they press the same help; the board and the notices name the right place', async () => {
    const typeId = andon.typeIds.material
    await fanOutSince([])
    const lost = await send('phone', typeId)
    expect(lost.call).toMatchObject({ saidPlace: { name: null }, line: null, note: null })
    expect(lost.call.station.code).toMatch(NOT_KNOWN)
    expect(await kept(lost.call.id)).toMatchObject({ stationId: A.sew1, standsElsewhere: true, place: null, note: null })

    // At SEW-01 nothing is open: the tile is free, and one tap sends a call of its own, from there.
    const seen = await ok('operator', 'GET', '/production/calls/station')
    expect(seen.open.map((row: Json) => row.id)).not.toContain(lost.call.id)
    expect(seen.tiles.find((tile: Json) => tile.type.id === typeId).open).toBeNull()
    const real = await send('operator', typeId)
    expect(real).toMatchObject({ existing: false, call: { station: { id: A.sew1, code: 'SEW-01' }, line: { code: 'L1' }, saidPlace: null, waitingBooked: true } })
    expect(real.call.id).not.toBe(lost.call.id)
    expect(await kept(real.call.id)).toMatchObject({ stationId: A.sew1, standsElsewhere: false })
    // Each second tap shows the own call; nobody but its sender closes the one from no station here.
    expect(await send('operator', typeId, 200)).toMatchObject({ existing: true, call: { id: real.call.id } })
    expect(await send('phone', typeId, 200)).toMatchObject({ existing: true, call: { id: lost.call.id } })
    expect(refusalOf(await no('leadAtSew', 'POST', `/production/calls/station/${lost.call.id}/solve`, {}, 409))).toBe('refusal/NOT_THIS_STATION')

    // The line's board and the TV: SEW-01 calls once; the list has both calls.
    const board = await ok('manager', 'GET', `/production/calls/board?lineId=${A.lineL1}`)
    const states = Object.fromEntries(board.stations.map((station: Json) => [station.code, [station.state, station.calls.length]]))
    expect(states).toMatchObject({ 'SEW-01': ['CALLING', 1], 'SEW-02': ['CLEAR', 0] })
    expect(board.calls.map((row: Json) => row.id)).toEqual(expect.arrayContaining([lost.call.id, real.call.id]))
    const tv = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => stationStates(client, A.lineL1))
    expect(Object.fromEntries(tv.map((station) => [station.code, station.call]))).toMatchObject({ 'SEW-01': 'CALLING', 'SEW-02': 'CLEAR' })
    expect((await ok('manager', 'GET', `/production/calls?siteId=${A.siteA1}&stationId=${A.sew1}&view=open`)).calls.map((row: Json) => row.id)).toEqual([real.call.id])

    // The bell, the mail and the push say one text: the place, never the station a call hangs on, and no line with it.
    await fanOutSince(['help_call.raised'])
    const [unknown] = await toldOf(lost.call.id)
    expect(unknown).toMatchObject({ messageKey: 'notifications.calls.raisedUnknown', title: `${SAID.MATERIAL} · Seed Worker A1-1` })
    expect(unknown!.recordLabel).toMatch(NOT_KNOWN)
    expect(await toldOf(real.call.id)).toEqual([{ messageKey: 'notifications.calls.raised', recordLabel: 'SEW-01', title: `${SAID.MATERIAL} · L1` }])

    // The place said later is what the office hears when nobody came.
    const [cutting] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND number = 2`, [A.tenant])
    const near = (await ok('phone', 'POST', `/production/calls/station/${lost.call.id}/details`, { departmentId: cutting!.id })).call.saidPlace.name
    await runCallEscalation({ database: h.database, log: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never, clock: { now: () => new Date(Date.now() + 11 * 60_000) } })
    await fanOutSince(['help_call.escalated'])
    expect(await toldOf(lost.call.id)).toEqual(expect.arrayContaining([{ messageKey: 'notifications.calls.escalatedNear', recordLabel: near, title: expect.stringMatching(new RegExp(`^${SAID.MATERIAL} · Seed Worker A1-1 · \\d+ min$`)) }]))
    expect(await toldOf(real.call.id)).toEqual(expect.arrayContaining([{ messageKey: 'notifications.calls.escalated', recordLabel: 'SEW-01', title: expect.stringMatching(new RegExp(`^${SAID.MATERIAL} · L1 · \\d+ min$`)) }]))
    await cancel('phone', lost.call.id)
    await cancel('operator', real.call.id)
  })

  it('people at no station in the same moment all get through; two taps of one person are one call', async () => {
    const typeId = andon.typeIds.maintenance
    const [one, two] = await Promise.all([send('phone', typeId), send('otherPhone', typeId)])
    expect([one!.existing, two!.existing]).toEqual([false, false])
    expect(one!.call.id).not.toBe(two!.call.id)
    await cancel('phone', one!.call.id)
    await cancel('otherPhone', two!.call.id)
    const twice = await Promise.all([0, 1].map(() => call('phone', 'POST', '/production/calls/station', { typeId, clientEventId: clientId() })))
    expect(twice.map((response) => response.statusCode).sort()).toEqual([200, 201])
    expect(new Set(twice.map((response) => response.json().call.id)).size).toBe(1)
    await cancel('phone', twice[0]!.json().call.id)
  })

  // ---- a call kept on the device with no network, and sent when somebody else is signed in ----------------------------------------------
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)
  const pressed = (typeId: string, occurredAt: Date, extra: Json = {}) => ({ clientEventId: clientId(), seq: 1, kind: 'andon.call.send', occurredAt: occurredAt.toISOString(), workerId: A.operator, payload: { typeId }, ...extra })
  const sync = async (session: string, events: Json[], sentAt?: Date) => (await ok(session, 'POST', '/floor/sync', { ...(sentAt ? { sentAt: sentAt.toISOString() } : {}), events })).events as Json[]
  /** A saved press of the operator, sent while the team leader is signed in on the same tablet; the id of the call that answers it. */
  const saved = async (typeId: string, occurredAt: Date, sentAt?: Date, status = 'accepted') => {
    const [answer] = await sync('leadAtSew', [pressed(typeId, occurredAt)], sentAt)
    expect(answer).toMatchObject({ status, result: { type: 'HelpCall' } })
    return answer!.result.id as string
  }
  /** The operator was signed in on the tablet of SEW-01 from 120 to 60 minutes ago. */
  const signedInThere = async () => {
    const session = newId()
    await admin(
      `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt", "endReason")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $8, 'SIGNED_OUT')`,
      [session, A.tenant, A.siteA1, A.sewTablet, A.operator, `made-up-${session}`, minutesAgo(120), minutesAgo(60), minutesAgo(-300)],
    )
  }
  const clockAt = async (at: Date) => {
    const [site] = await admin<{ timezone: string }>('SELECT timezone FROM "Site" WHERE id = $1', [A.siteA1])
    return new Intl.DateTimeFormat('en-GB', { timeZone: site!.timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
  }

  it('a SAFETY call saved with no network goes when anybody is signed in: as the call of who pressed only if they were signed in there then', async () => {
    const own = await send('leadAtSew', safetyTypeId)
    await signedInThere()
    await fanOutSince([])
    // They were signed in 90 minutes ago: their call, not the one of who is signed in now; the audit says who sent it for whom.
    const at = minutesAgo(90)
    const theirs = await saved(safetyTypeId, at)
    expect(theirs).not.toBe(own.call.id)
    expect(await kept(theirs)).toMatchObject({ workerId: A.operator, stationId: A.sew1 })
    expect((await admin<Json>(`SELECT "actorId", after FROM "AuditLog" WHERE "recordType" = 'HelpCall' AND "recordId" = $1 ORDER BY at LIMIT 1`, [theirs]))[0]).toMatchObject({ actorId: A.lead, after: { named: true, savedByAnother: true } })
    // Its notice says that it came late and when it was pressed.
    await fanOutSince(['help_call.raised'])
    const [told] = await admin<Json>(`SELECT "messageKey", params FROM "Notification" WHERE "recordType" = 'HelpCall' AND "recordId" = $1`, [theirs])
    expect(told).toMatchObject({ messageKey: 'notifications.calls.raisedLate', params: { title: `${SAID.SAFETY} · L1`, hurt: true } })
    expect(told!.params.time).toContain(await clockAt(at))
    await cancel('operator', theirs)
    // The device's clock is three hours behind: the same moment, by the server's clock.
    const paper = (await ok('leadAtSew', 'GET', '/production/calls/station')).tiles.find((tile: Json) => tile.type.code === 'PAPER').type.id as string
    const slow = await saved(paper, minutesAgo(90 + 180), minutesAgo(180))
    expect(await kept(slow)).toMatchObject({ workerId: A.operator })
    const [row] = await admin<{ sentAt: Date }>('SELECT "sentAt" FROM "HelpCall" WHERE id = $1', [slow])
    expect(Math.abs(row!.sentAt.getTime() - minutesAgo(90).getTime())).toBeLessThan(60_000)
    await cancel('operator', slow)
    // A name the device cannot show a sign-in for: the call goes out and names nobody.
    const claimed = await saved(safetyTypeId, minutesAgo(20))
    expect(claimed).not.toBe(own.call.id)
    expect(await kept(claimed)).toMatchObject({ workerId: null, stationId: A.sew1, perPerson: true })
    await cancel('leadAtSew', claimed)
    await cancel('leadAtSew', own.call.id)
  })

  it('SAFETY, at one station: two people hurt are two calls; the same person pressing again is one, on any device; the notice says who', async () => {
    await fanOutSince([])
    const first = await send('operator', safetyTypeId)
    expect(first).toMatchObject({ existing: false, call: { station: { code: 'SEW-01' }, caller: { name: 'Seed Worker A1-1' } } })
    // Another person signs in on the same tablet: the tile is free for them, and the first call is not theirs to close.
    const seen = await ok('leadAtSew', 'GET', '/production/calls/station')
    expect(seen.tiles.find((tile: Json) => tile.type.id === safetyTypeId).open).toBeNull()
    const second = await send('leadAtSew', safetyTypeId)
    expect(second.existing).toBe(false)
    expect(second.call.id).not.toBe(first.call.id)
    expect(refusalOf(await no('leadAtSew', 'POST', `/production/calls/station/${first.call.id}/cancel`, {}, 409))).toBe('refusal/NOT_THIS_STATION')
    // Again: each their own, the first person also from their phone.
    expect(await send('operator', safetyTypeId, 200)).toMatchObject({ existing: true, call: { id: first.call.id } })
    expect(await send('phone', safetyTypeId, 200)).toMatchObject({ existing: true, call: { id: first.call.id } })
    expect(await send('leadAtSew', safetyTypeId, 200)).toMatchObject({ existing: true, call: { id: second.call.id } })
    await fanOutSince(['help_call.raised'])
    expect(await toldOf(first.call.id)).toEqual([{ messageKey: 'notifications.calls.raised', recordLabel: 'SEW-01', title: `${SAID.SAFETY} · L1` }])
    // The bell says who while the call is open; the notice keeps no name, and says none once it is closed.
    const titles = async () => ((await ok('memberHome', 'GET', '/notifications?state=ALL&limit=100')).items as Json[]).filter((item) => item.record.id === first.call.id).map((item) => item.params.title)
    expect(await titles()).toEqual([`${SAID.SAFETY} · L1 · Seed Worker A1-1`])
    await cancel('operator', first.call.id)
    expect(await titles()).toEqual([`${SAID.SAFETY} · L1`])
    await cancel('leadAtSew', second.call.id)
  })

  it('SAFETY, "Call again" at a station says where who called is; the place of the hurt person stays "not said yet": it may be another one', async () => {
    const lost = await send('phone', safetyTypeId)
    expect(lost.call.saidPlace).toEqual({ name: null })
    const again = await ok('operator', 'POST', '/production/calls/station', { typeId: safetyTypeId, clientEventId: clientId(), again: true }, 200)
    expect(again).toMatchObject({ existing: true, call: { id: lost.call.id, saidPlace: { name: null }, station: { name: expect.stringMatching(/ora è vicino a SEW-01 · |is near SEW-01 · /) } } })
    // Only the question on the card tells the place itself.
    const [cutting] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND number = 2`, [A.tenant])
    expect((await ok('phone', 'POST', `/production/calls/station/${lost.call.id}/details`, { departmentId: cutting!.id })).call.saidPlace.name).toEqual(expect.any(String))
    await cancel('phone', lost.call.id)
  })

  it('a saved press for a person hurt always goes out, also when the same person called again another way and that call was solved: it was perhaps another person', async () => {
    await signedInThere()
    // Called again and taken back.
    const back = await send('phone', safetyTypeId)
    await cancel('phone', back.call.id)
    const still = await saved(safetyTypeId, minutesAgo(85))
    expect(still).not.toBe(back.call.id)
    await cancel('operator', still)
    const again = await send('phone', safetyTypeId)
    await solve('phone', again.call.id)
    await fanOutSince([])
    const before = Number((await admin<{ n: string }>('SELECT count(*) AS n FROM "HelpCall"'))[0]!.n)
    const late = await saved(safetyTypeId, minutesAgo(80))
    expect(late).not.toBe(again.call.id)
    expect(Number((await admin<{ n: string }>('SELECT count(*) AS n FROM "HelpCall"'))[0]!.n)).toBe(before + 1)
    expect(await fanOutSince(['help_call.raised'])).toBeGreaterThan(0)
    await cancel('operator', late)
    // Pressed now, after it was solved: a new call.
    const [now] = await sync('operator', [pressed(safetyTypeId, new Date())])
    expect(now).toMatchObject({ status: 'accepted' })
    expect(now!.result.id).not.toBe(again.call.id)
    await cancel('operator', now!.result.id)
  })

  it('for every kind but SAFETY only help at the same place answers a saved press: another machine that was mended is no help for this one', async () => {
    await signedInThere()
    const typeId = (await ok('operator', 'GET', '/production/calls/station')).tiles.find((tile: Json) => tile.type.code === 'UNCLEAR').type.id as string
    const count = async () => Number((await admin<{ n: string }>('SELECT count(*) AS n FROM "HelpCall" WHERE "typeId" = $1', [typeId]))[0]!.n)
    // Called and solved at SEW-02 since: the press at SEW-01 still goes out.
    const there = await send('operatorAtSew2', typeId)
    await solve('operatorAtSew2', there.call.id)
    const here = await saved(typeId, minutesAgo(80))
    expect(here).not.toBe(there.call.id)
    expect(await kept(here)).toMatchObject({ stationId: A.sew1, standsElsewhere: false, workerId: A.operator })
    await solve('operator', here)
    // Solved at SEW-01 since: an older press of the same place rings nobody.
    const before = await count()
    expect(await saved(typeId, minutesAgo(75), undefined, 'duplicate')).toBe(here)
    expect(await count()).toBe(before)
  })

  it('only a "Call again" of now says where who called is: a saved one speaks of then, and is a call of its own beside one that says no place', async () => {
    await signedInThere()
    const lost = await send('phone', safetyTypeId)
    const late = await saved(safetyTypeId, minutesAgo(70))
    expect(late).not.toBe(lost.call.id)
    expect(await kept(late)).toMatchObject({ stationId: A.sew1, standsElsewhere: false })
    await cancel('operator', late)
    expect(await kept(lost.call.id)).toMatchObject({ standsElsewhere: true, place: null })
    // The same tablet, now, through its queue as every tap goes.
    const [now] = await sync('operator', [pressed(safetyTypeId, new Date(), { payload: { typeId: safetyTypeId, again: true } })])
    expect(now).toMatchObject({ status: 'duplicate', result: { id: lost.call.id } })
    expect((await admin(`SELECT place, "callerPlace" AS caller FROM "HelpCall" WHERE id = $1`, [lost.call.id]))[0]).toEqual({ place: null, caller: expect.stringMatching(/^SEW-01 · /) })
    await cancel('phone', lost.call.id)
  })

  it('who read "place not known" is told the place once it is known, once', async () => {
    await fanOutSince([])
    const lost = await send('phone', andon.typeIds.material)
    await fanOutSince(['help_call.raised'])
    const [cutting] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND number = 2`, [A.tenant])
    const near = (await ok('phone', 'POST', `/production/calls/station/${lost.call.id}/details`, { departmentId: cutting!.id })).call.saidPlace.name
    expect(await fanOutSince(['help_call.changed'])).toBe(1)
    expect(await toldOf(lost.call.id)).toEqual(expect.arrayContaining([{ messageKey: 'notifications.calls.placeTold', recordLabel: near, title: `${SAID.MATERIAL} · Seed Worker A1-1` }]))
    await ok('phone', 'POST', `/production/calls/station/${lost.call.id}/details`, { note: 'Made-up: the blue thread.' })
    expect(await fanOutSince(['help_call.changed'])).toBe(0)
    await cancel('phone', lost.call.id)
  })

  it('with no name on the record a second tap of the minute is one call, a later press is another; the notice names the device', async () => {
    await fanOutSince([])
    // The team leader has not read the notice: their calls name nobody.
    const early = await ok('leadAtSew', 'POST', '/floor/sync', { events: [{ ...pressed(safetyTypeId, minutesAgo(5)), workerId: A.lead }] })
    const first = early.events[0].result.id as string
    expect(await kept(first)).toMatchObject({ workerId: null, perPerson: true })
    // The tile is free for whoever stands there now; the call is still in the list.
    const seen = await ok('leadAtSew', 'GET', '/production/calls/station')
    expect(seen.tiles.find((tile: Json) => tile.type.id === safetyTypeId).open).toBeNull()
    expect(seen.open.map((row: Json) => row.id)).toContain(first)
    const second = await send('leadAtSew', safetyTypeId)
    expect(second).toMatchObject({ existing: false })
    expect(second.call.id).not.toBe(first)
    expect(await send('leadAtSew', safetyTypeId, 200)).toMatchObject({ existing: true, call: { id: second.call.id } })
    await fanOutSince(['help_call.raised'])
    expect(await toldOf(second.call.id)).toEqual([{ messageKey: 'notifications.calls.raised', recordLabel: 'SEW-01', title: `${SAID.SAFETY} · L1` }])
    await cancel('leadAtSew', first)
    await cancel('leadAtSew', second.call.id)
  })

  it('a saved call that is refused is told to who pressed, never to who is signed in; the office is told; one that names nobody to whoever is there', async () => {
    await signedInThere()
    // QUALITY was switched off above, after the press was made.
    await fanOutSince([])
    const [refused] = await sync('leadAtSew', [pressed(qualityTypeId, minutesAgo(85))])
    expect(refused).toMatchObject({ status: 'refused', refusal: { code: 'TYPE_INACTIVE' } })
    const mineOf = async (session: string) => (await ok(session, 'GET', '/floor/sync')).refused.map((row: Json) => row.id)
    expect(await mineOf('operator')).toContain(refused!.refusal.id)
    expect(await mineOf('leadAtSew')).not.toContain(refused!.refusal.id)
    expect(await fanOutSince(['floor.action_refused'])).toBeGreaterThanOrEqual(1)
    const told = await admin<Json>(`SELECT "userId", "messageKey", "recordLabel", params->>'title' AS title FROM "Notification" WHERE "recordType" = 'FloorRefusedAction' AND "recordId" = $1`, [refused!.refusal.id])
    expect(told).toEqual(expect.arrayContaining([{ userId: A.member, messageKey: 'notifications.calls.notSent', recordLabel: 'Sewing tablet 1', title: `${SAID.QUALITY} · SEW-01 · Seed Worker A1-1` }]))
    // Not signed in there at that moment: nobody's, so whoever is at the tablet reads it.
    const [nobodys] = await sync('leadAtSew', [pressed(qualityTypeId, minutesAgo(20))])
    expect(await mineOf('leadAtSew')).toContain(nobodys!.refusal.id)
  })

  it('an action before it that fails does not stop a call: it is out, and the send is safe to send again', async () => {
    await admin(`CREATE FUNCTION test_refused_fails() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made-up failure' USING ERRCODE = 'internal_error'; END $$`)
    await admin(`CREATE TRIGGER test_refused_fails BEFORE INSERT ON "FloorRefusedAction" FOR EACH ROW EXECUTE FUNCTION test_refused_fails()`)
    const bad = { clientEventId: clientId(), seq: 1, kind: 'made.up.kind', occurredAt: new Date().toISOString(), workerId: A.operator, payload: {} }
    const help = pressed(safetyTypeId, new Date(), { seq: 2 })
    try {
      expect((await call('operator', 'POST', '/floor/sync', { events: [bad, help] })).statusCode).toBeGreaterThanOrEqual(500)
      expect(await admin('SELECT status::text AS status FROM "HelpCall" WHERE "clientEventId" = $1', [help.clientEventId])).toEqual([{ status: 'SENT' }])
    } finally {
      await admin('DROP TRIGGER test_refused_fails ON "FloorRefusedAction"')
      await admin('DROP FUNCTION test_refused_fails()')
    }
    const after = await sync('operator', [bad, help])
    expect(after.map((event) => [event.seq, event.status])).toEqual([[1, 'refused'], [2, 'duplicate']])
    await cancel('operator', after[1]!.result.id)
  })

  it('a site with no station at all sends as every other: its first call makes the first station', async () => {
    const stations = await admin<{ id: string }>(`UPDATE "Station" SET status = 'ARCHIVED' WHERE "siteId" = $1 AND status = 'ACTIVE' RETURNING id`, [A.siteA1])
    try {
      const sent = await ok('phone', 'POST', '/production/calls/station', { typeId: safetyTypeId, clientEventId: clientId() }, 201)
      expect(sent.call).toMatchObject({ status: 'SENT', saidPlace: { name: null } })
      const made = await admin<{ id: string; lineId: string | null }>(`SELECT id, "lineId" FROM "Station" WHERE "siteId" = $1 AND status = 'ACTIVE'`, [A.siteA1])
      expect(made).toEqual([{ id: sent.call.station.id, lineId: null }])
      await ok('phone', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
    } finally {
      await admin(`UPDATE "Station" SET status = CASE WHEN id = ANY($2::uuid[]) THEN 'ACTIVE' ELSE 'ARCHIVED' END::"MasterStatus" WHERE "siteId" = $1`, [A.siteA1, stations.map((station) => station.id)])
    }
  })
})
