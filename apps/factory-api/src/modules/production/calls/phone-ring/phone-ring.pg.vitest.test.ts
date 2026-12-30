import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { USUAL_CALLS } from '@nexus/factory-domain/production/calls/usual'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../../packages/factory-db/src/seeding'
import { webPushHttpAdapter } from '../../../../adapters/web-push/http'
import { buildApp } from '../../../../core/app'
import { callerFor } from '../../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../../platform/auth/roles/system-roles'
import { addRole, startHarness, type Harness, type TestTenant } from '../../../../platform/auth/sessions/testing/harness'
import { createGateway } from '../../../../platform/gateway/gateway'
import { fanOut } from '../../../../platform/notifications/fan-out'
import { createPushRuntime, usePush, type PushRuntime } from '../../../../platform/notifications/push/service'
import { testBrowser, testVapid, type TestBrowser } from '../../../../platform/notifications/push/testing'
import { gatewayPushTransport } from '../../../../platform/notifications/push/transport'
import { systemContext } from '../../../../platform/outbox/system'
import { testRedis, type TestRedis } from '../../../../platform/outbox/testing'
import { useSecrets } from '../../../../platform/secrets/service'
import { runCallEscalation } from '../escalation'
import { ringAgain } from './again'
import { tendCaller } from './caller'
import { callerRingHandler, callRingHandler } from './handler'

/**
 * The alarm on the phones that sleep, on the real app, a throwaway database and a stand-in for the push services (no message leaves the
 * machine): every push goes the whole way of staging and production, through the gateway and the adapter, and is opened here as the phone
 * itself would open it. Two businesses; in the first one two companies. Every name is made up.
 *
 *   Red team: the caller and its leader "red" · "line" leads the seed's team of line 1 · "inspector" · "aider": an operator whose role
 *   answers no call, a first aider of the site · the office: "manager" keeps the site's help calls.
 */

let h: Harness
let app: FastifyInstance
let redis: TestRedis
let push: PushRuntime
let muted: PushRuntime
const ns = 'ring-a'
const other = 'ring-b'
const idOf = (key: string, space = ns) => seedUuid(space, key)
const A = { tenant: idOf('tenant'), actor: newId(), member: idOf('user:member'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), siteB1: idOf('site:B1'), sew1: idOf('site:A1:station:SEW-01'), operator: idOf('worker:A1:operator'), lead: idOf('worker:A1:lead') }
const OTHER = { tenant: idOf('tenant', other), companyA: idOf('company:A', other), siteA1: idOf('site:A1', other), operator: idOf('worker:A1:operator', other), lead: idOf('worker:A1:lead', other), phone: newId(), leadPhone: newId() }
const TENANT: TestTenant = { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'A' }, { id: A.companyB, code: 'B' }] }
type Who = 'caller' | 'red' | 'line' | 'inspector' | 'aider'
const P: Record<Who, { worker: string; phone: string }> = { caller: { worker: newId(), phone: newId() }, red: { worker: newId(), phone: newId() }, line: { worker: A.lead, phone: newId() }, inspector: { worker: newId(), phone: newId() }, aider: { worker: newId(), phone: newId() } }
const PEOPLE = Object.keys(P) as Who[]
const NAMES: Record<Who, string> = { caller: 'Seed Caller', red: 'Seed Red', line: 'Seed Line', inspector: 'Seed Inspector', aider: 'Seed Aider' }
const tablet = newId()
const redTeam = newId()
const department = newId()

const WORKS: Permission[] = ['floor.work', 'production.scan']
const ANSWERS: Permission[] = [...WORKS, 'production.calls.view', 'production.calls.answer']
const RIGHTS: Record<Who, Permission[]> = { caller: WORKS, red: [...ANSWERS, 'floor.lead'], line: [...ANSWERS, 'floor.lead'], inspector: ANSWERS, aider: WORKS }
const floorAt = (deviceId: string, actorId: string, permissions: Permission[], at = { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1 }): SessionContext => ({ audience: 'floor', tenantId: at.tenantId, actorId, siteId: at.siteId, deviceId, grants: [{ permissions, companies: [at.companyId], sites: [at.siteId], parties: 'all' }] })
const elsewhere = { tenantId: OTHER.tenant, companyId: OTHER.companyA, siteId: OTHER.siteA1 }
const office = (actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  ...Object.fromEntries(PEOPLE.map((who) => [who, floorAt(P[who].phone, P[who].worker, RIGHTS[who])])),
  tablet: floorAt(tablet, P.red.worker, RIGHTS.red),
  callerAtTablet: floorAt(tablet, P.caller.worker, RIGHTS.caller),
  otherCaller: floorAt(OTHER.phone, OTHER.operator, WORKS, elsewhere),
  otherLead: floorAt(OTHER.leadPhone, OTHER.lead, [...ANSWERS, 'floor.lead'], elsewhere),
  manager: office(A.actor, ['home.view', 'production.calls.view', 'production.calls.answer', 'production.calls.manage']),
  viewer: office(newId(), ['home.view', 'production.calls.view']),
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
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
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `r-${run}-${++count}` }) }, ...(payload ? { payload } : {}) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: object): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect([200, 201], `${method} ${url} ${response.body}`).toContain(response.statusCode)
  return response.json()
}

// ---- the stand-in push service: what each phone got, opened with its own keys ---------------------------------------------------------------

interface Got {
  readonly at: string
  readonly urgency: string
  readonly ttl: number
  readonly message: Json
}
const phones = new Map<string, { readonly owner: string; readonly browser: TestBrowser; answer: number; hangs?: boolean; readonly got: Got[] }>()
const standIn = (async (url: string | URL | Request, init?: RequestInit) => {
  const phone = phones.get(String(url))
  if (!phone) return new Response(null, { status: 404 })
  // Its push service takes the call and never answers: until the caller gives up.
  if (phone.hangs) await new Promise((_, no) => init!.signal!.addEventListener('abort', () => no(init!.signal!.reason)))
  const headers = init!.headers as Record<string, string>
  if (phone.answer < 300) phone.got.push({ at: String(url), urgency: headers.urgency!, ttl: Number(headers.ttl), message: phone.browser.open(init!.body as Uint8Array) as Json })
  return new Response(null, { status: phone.answer })
}) as typeof fetch
let made = 0
const newPhone = (owner: string, at = 'https://fcm.googleapis.com/fcm/send') => {
  const endpoint = `${at}/made-up-${run}-${++made}`
  const browser = testBrowser()
  phones.set(endpoint, { owner, browser, answer: 201, got: [] })
  return { endpoint, keys: browser.keys }
}
const endpointOf: Record<string, string> = {}
/** Turns the alarm on, on this person's phone. */
async function turnOn(session: string, test = false): Promise<Json> {
  const phone = newPhone(session)
  const answer = await ok(session, 'POST', '/production/calls/phone/on', { ...phone, test })
  endpointOf[session] = phone.endpoint
  return answer
}
const gotOf = (session: string): Got[] => phones.get(endpointOf[session]!)!.got
/** What rang since the last look, by person: the title of each push, in order. Who called hears no call of their own; what their phone says instead has its own cases below. */
const rangSince = (): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  for (const phone of phones.values()) for (const one of phone.got.splice(0)) out[phone.owner] = [...(out[phone.owner] ?? []), one.message.title as string]
  const { caller, ...others } = out
  expect(caller ?? []).not.toContain('Someone is hurt')
  return others
}

// ---- the worker and the clock, by hand ------------------------------------------------------------------------------------------------------

const done = new Set<string>()
const envelopeOf = (row: Json) => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload }) as never
/** The worker runs the events of the calls that it has not run: the phones first, then the bell (and with it the phones of the office). */
async function work(options: { bell?: boolean; attempt?: number; again?: string } = {}): Promise<void> {
  for (const row of await admin(`SELECT * FROM "OutboxEvent" WHERE type LIKE 'help_call.%' ORDER BY "occurredAt", id`)) {
    if (options.again ? row.subject !== options.again : done.has(row.id)) continue
    done.add(row.id)
    const caller = callerFor(h.database, systemContext(row.tenantId, `work-${row.id}`))
    await callRingHandler().handle(envelopeOf(row), { caller, attempt: options.attempt ?? 1, log: silent as never })
    if (callerRingHandler().events.includes(row.type)) await callerRingHandler().handle(envelopeOf(row), { caller, attempt: 1, log: silent as never })
    if (options.bell) await fanOut(caller, envelopeOf(row))
  }
}
let offset = 0
const clock = { now: () => new Date(Date.now() + offset) }
const silent: { info(): void; warn(): void; error: (...words: never[]) => void } = { info() {}, warn() {}, error: () => undefined }
/** The clock that rings again, `seconds` from now. */
const tick = async (seconds: number) => {
  offset = seconds * 1000
  try {
    return await ringAgain({ database: h.database, log: silent, clock, runtime: push })
  } finally {
    offset = 0
  }
}

let kinds: Record<string, string> = {}
const send = async (session: string, code: string, extra: object = {}): Promise<Json> => (await ok(session, 'POST', '/production/calls/station', { ...(code === SAFETY_CODE ? { code } : { typeId: kinds[code] }), clientEventId: `ring-${run}-${++count}`, ...extra })).call
/** An answer as the phone's own queue sends it. */
const queued = async (session: string, step: string, callId: string): Promise<void> => {
  const event = { clientEventId: `ring-${run}-${++count}`, seq: count, kind: 'andon.call.answer', occurredAt: new Date().toISOString(), payload: { callId, step } }
  expect((await ok(session, 'POST', '/floor/sync', { events: [event] })).events[0]).toMatchObject({ status: 'accepted' })
}
/** This much later, for the call, who comes and its alarm: the database takes no time of the future. */
const older = async (callId: string, seconds: number): Promise<void> => {
  const back = (...columns: string[]) => columns.map((column) => `"${column}" = "${column}" - make_interval(secs => $2)`).join(', ')
  await replica(`UPDATE "HelpCall" SET ${back('sentAt', 'createdAt', 'updatedAt', 'seenAt', 'rungAt', 'pressedAgainAt')} WHERE id = $1`, [callId, seconds])
  await replica(`UPDATE "HelpCallComer" SET ${back('comingAt', 'hereAt', 'createdAt')} WHERE "callId" = $1`, [callId, seconds])
  await replica(`UPDATE "CallAlarm" SET ${back('startedAt', 'lastRoundAt', 'nextRoundAt', 'endedAt')} WHERE "callId" = $1`, [callId, seconds])
  await replica(`UPDATE "CallRing" SET ${back('lastSentAt')} WHERE "alarmId" = (SELECT id FROM "CallAlarm" WHERE "callId" = $1)`, [callId, seconds])
}
/** The clock of the calls themselves (every minute: is it time to call everybody anew?), and the worker after it. */
const clockOfCalls = async (): Promise<void> => {
  await runCallEscalation({ database: h.database, log: silent })
  await work()
}
const saidTo = async (session: string, callId: string): Promise<Json> => (await ok(session, 'GET', '/production/calls/station')).open.find((row: Json) => row.id === callId)?.heard
/** What the office's list says of the phones: whether no phone of the floor has the call. */
const noPhoneOf = async (callId: string): Promise<boolean | undefined> => (await ok('manager', 'GET', '/production/calls?view=open&limit=20')).calls.find((row: Json) => row.id === callId)?.ring?.noPhone
const signIn = (who: Who, minutes = { idle: 120, shift: 480 }) =>
  admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + make_interval(mins => $7), now() + make_interval(mins => $8))`, [newId(), A.tenant, A.siteA1, P[who].phone, P[who].worker, randomBytes(32).toString('hex'), minutes.idle, minutes.shift])
const signOut = (reason: string, ...people: Who[]) => admin(`UPDATE "FloorSession" SET "endedAt" = now(), "endReason" = $2::"FloorSessionEndReason" WHERE "workerId" = ANY($1::uuid[]) AND "endedAt" IS NULL`, [people.map((who) => P[who].worker), reason])
const alarmOf = async (who: Who) => (await admin(`SELECT p.state::text AS state, p.endpoint, p."keysSecretId", p."lastShownAt", (SELECT count(*)::int FROM "SecretValue" s WHERE s.id = p."keysSecretId") AS keys FROM "PhoneAlarm" p WHERE p."deviceId" = $1`, [P[who].phone]))[0]

beforeAll(async () => {
  h = await startHarness('ring')
  h.clock.set(new Date())
  useSecrets(h.secrets)
  redis = testRedis()
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets: h.secrets, sleep: async () => {}, log: silent })
  const vapid = testVapid()
  const transport = gatewayPushTransport({ gateway, adapter: webPushHttpAdapter({ fetch: standIn }) })
  push = createPushRuntime({ vapid, transport })
  muted = createPushRuntime({ vapid, transport, quiet: async () => true })
  usePush(push)
  for (const space of [ns, other]) {
    await seedCore({ db: h.database, namespace: space })
    await seedReasons({ db: h.database, namespace: space })
    await seedAndon({ db: h.database, namespace: space })
    await seedNumbering({ db: h.database, namespace: space })
    await h.database.withScope({ audience: 'office', tenantId: idOf('tenant', space), actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  }
  await replica(`INSERT INTO "User" SELECT (jsonb_populate_record(u, jsonb_build_object('id', $2::text, 'email', $3::text, 'displayName', 'Seed Manager', 'locale', 'en'))).* FROM "User" u WHERE u.id = $1`, [A.member, A.actor, `manager-${run}@example.test`])
  await addRole(h, TENANT, A.actor, 'production_manager')
  const roleOf: Record<Who, string> = { caller: 'operator', red: 'team_leader', line: 'team_leader', inspector: 'floor_inspector', aider: 'operator' }
  const [like] = await admin<{ employeeId: string }>('SELECT "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, $5, 'Red team')`, [redTeam, A.tenant, A.companyA, A.siteA1, `RED-${run}`])
  await replica(`INSERT INTO "Department" SELECT (jsonb_populate_record(d, jsonb_build_object('id', $2::text, 'number', 990, 'name', 'Cucitura prova', 'shortName', 'Cuc. prova', 'nameI18n', '{"en": "Stitching test", "it": "Cucitura prova"}'::jsonb))).* FROM "Department" d WHERE d."tenantId" = $1 LIMIT 1`, [A.tenant, department])
  const phone = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`
  for (const who of PEOPLE) {
    if (who !== 'line') {
      const employeeId = newId()
      await replica(`INSERT INTO "Employee" SELECT (jsonb_populate_record(e, jsonb_build_object('id', $2::text, 'employeeCode', $3::text, 'userId', null))).* FROM "Employee" e WHERE e.id = $1`, [like!.employeeId, employeeId, `R-${who}-${run}`.slice(0, 30)])
      await replica(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale, "employeeCode", "employeeId", status) VALUES ($1, $2, $3, $4, $5, 'en', $6, $7, 'ACTIVE')`, [P[who].worker, A.tenant, A.companyA, A.siteA1, NAMES[who], `R-${who}-${run}`.slice(0, 30), employeeId])
      if (who === 'caller' || who === 'red') await replica(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, $6, current_date - 30)`, [newId(), A.tenant, A.siteA1, redTeam, employeeId, who === 'red'])
      if (who === 'aider') await replica(`INSERT INTO "SafetyAppointment" (id, "tenantId", "companyId", "siteId", role, "employeeId", "fromDate") VALUES ($1, $2, $3, $4, 'FIRST_AID', $5, current_date - 30)`, [newId(), A.tenant, A.companyA, A.siteA1, employeeId])
    }
    await admin(`UPDATE "Worker" SET "displayName" = $2, locale = 'en' WHERE id = $1`, [P[who].worker, NAMES[who]])
    await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $6 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = $5 LIMIT 1`, [newId(), A.tenant, A.siteA1, P[who].worker, roleOf[who], A.actor])
    await admin(phone, [P[who].phone, A.tenant, A.companyA, A.siteA1, P[who].worker, `${NAMES[who]} phone`])
  }
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'STATION', 'Sewing tablet', 'TABLET', 'ACTIVE', now())`, [tablet, A.tenant, A.companyA, A.siteA1, A.sew1])
  // The caller read the notice in force, so a call names them.
  await replica(`INSERT INTO "WorkerNoticeAck" SELECT (jsonb_populate_record(a, jsonb_build_object('id', $2::text, 'workerId', $3::text))).* FROM "WorkerNoticeAck" a WHERE a."workerId" = $1 LIMIT 1`, [A.operator, newId(), P.caller.worker])
  // The second business: its own caller and leader, each with a phone.
  await admin(phone, [OTHER.phone, OTHER.tenant, OTHER.companyA, OTHER.siteA1, OTHER.operator, 'Other phone'])
  await admin(phone, [OTHER.leadPhone, OTHER.tenant, OTHER.companyA, OTHER.siteA1, OTHER.lead, 'Other leader phone'])
  await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'team_leader' AND NOT EXISTS (SELECT 1 FROM "WorkerRole" w WHERE w."workerId" = $4 AND w."roleId" = r.id AND w."endedAt" IS NULL) LIMIT 1`, [newId(), OTHER.tenant, OTHER.siteA1, OTHER.lead, newId()])
  for (const [device, worker] of [[OTHER.phone, OTHER.operator], [OTHER.leadPhone, OTHER.lead]]) await admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '2 hours', now() + interval '8 hours')`, [newId(), OTHER.tenant, OTHER.siteA1, device, worker, randomBytes(32).toString('hex')])

  const have = new Set((await admin<{ code: string }>('SELECT code FROM "HelpCallType" WHERE "siteId" = $1', [A.siteA1])).map((row) => row.code))
  for (const [index, usual] of USUAL_CALLS.entries()) if (!have.has(usual.code) && usual.code !== SAFETY_CODE) await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind, "escalateAfterMinutes", "sortOrder", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6::"HelpCallKind", $7, $8, now(), now())`, [newId(), A.tenant, A.companyA, A.siteA1, usual.code, usual.kind, usual.escalateAfterMinutes, 300 + index])
  await admin('UPDATE "HelpCallType" SET "offStandardCodeId" = NULL, "responderTeamId" = NULL WHERE "siteId" = $1', [A.siteA1])
  kinds = Object.fromEntries((await admin<{ id: string; code: string }>('SELECT id, code FROM "HelpCallType" WHERE "siteId" = $1', [A.siteA1])).map((row) => [row.code, row.id]))
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database: h.database, routesRoot: fileURLToPath(new URL('../../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) })
  for (const who of PEOPLE) await signIn(who)
}, 600_000)

afterAll(async () => {
  usePush(undefined)
  useSecrets(undefined)
  await app?.close()
  await redis?.cleanup()
  await h?.close()
}, 60_000)

// Each case starts with a quiet hall and everybody at work.
beforeEach(async () => {
  await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE status IN ('SENT', 'SEEN', 'ON_THE_WAY')`, [])
  await replica(`UPDATE "CallAlarm" SET "nextRoundAt" = NULL WHERE "nextRoundAt" IS NOT NULL`, [])
  await work()
  await signOut('SIGNED_OUT', ...PEOPLE)
  for (const who of PEOPLE) await signIn(who)
  usePush(push)
  rangSince()
})

describe('a person turns the alarm on, on their own phone', () => {
  it('one press: the keys are sealed, the phone rings at once, and says itself that it did', async () => {
    expect(await ok('red', 'GET', '/production/calls/phone')).toMatchObject({ ready: true, own: true, called: true, alarm: null })
    const on = await turnOn('red', true)
    expect(on).toMatchObject({ alarm: { state: 'ON', lastShownAt: null }, test: { outcome: 'SENT' } })
    const [test] = gotOf('red')
    expect(test).toMatchObject({ urgency: 'high', message: { v: 1, title: 'This phone rings', url: '/floor', again: true } })
    expect(await alarmOf('red')).toMatchObject({ state: 'ON', keys: 1 })
    // No session, no cookie: the closed page's worker sends back the word of the push.
    const shown = await app.inject({ method: 'POST', url: '/production/calls/phone/shown', payload: { shown: test!.message.shown } })
    expect(shown.statusCode, shown.body).toBe(200)
    const after = await ok('red', 'GET', '/production/calls/phone')
    expect(after.alarm.lastShownAt >= on.test.sentAt).toBe(true)
    // The gateway's ledger names the push service, never the phone's address.
    const [entry] = await admin(`SELECT operation, provider::text AS provider, status::text AS status, "requestSummary"::text AS asked FROM "IntegrationCall" WHERE provider = 'WEB_PUSH' ORDER BY "startedAt" LIMIT 1`)
    expect(entry).toMatchObject({ operation: 'push.send', status: 'SUCCEEDED' })
    expect(entry!.asked).toContain('fcm.googleapis.com')
    expect(entry!.asked).not.toContain('made-up')
    expect(await admin(`SELECT mode::text AS mode, status::text AS status FROM "IntegrationAccount" WHERE provider = 'WEB_PUSH' AND "tenantId" = $1`, [A.tenant])).toEqual([{ mode: 'LIVE', status: 'ACTIVE' }])
  })

  it('the same address again changes nothing; a new one replaces it and its keys', async () => {
    const first = newPhone('red')
    await ok('red', 'POST', '/production/calls/phone/on', { ...first, test: false })
    const before = await alarmOf('red')
    await ok('red', 'POST', '/production/calls/phone/on', { ...first, test: false })
    expect(await alarmOf('red')).toEqual(before)
    await turnOn('red')
    expect((await alarmOf('red'))!.endpoint).toBe(endpointOf.red)
    expect(await admin(`SELECT id FROM "SecretValue" WHERE id = $1`, [before!.keysSecretId])).toEqual([])
  })

  it('REFUSED: a shared tablet; an address that is no push service', async () => {
    expect(await ok('tablet', 'GET', '/production/calls/phone')).toMatchObject({ own: false, called: false, alarm: null })
    expect((await call('tablet', 'POST', '/production/calls/phone/on', { ...newPhone('tablet'), test: false })).statusCode).toBe(409)
    expect((await call('red', 'POST', '/production/calls/phone/on', { ...newPhone('red'), endpoint: 'https://internal.example.com/x', test: false })).statusCode).toBe(400)
  })

  it('a word that is not ours changes nothing', async () => {
    await turnOn('red', true)
    const real = gotOf('red')[0]!.message.shown as string
    for (const word of ['x', `${real}x`, real.replace('PHONE', 'RING'), `${A.tenant}.PHONE.${newId()}.${real.split('.')[3]}`]) expect((await app.inject({ method: 'POST', url: '/production/calls/phone/shown', payload: { shown: word } })).statusCode).toBe(200)
    expect((await alarmOf('red'))!.lastShownAt).toBeNull()
  })
})

describe('a call for help rings', () => {
  beforeAll(async () => {
    for (const who of PEOPLE) await turnOn(who)
    await turnOn('otherLead')
  })

  it('a person is hurt: the leaders and the first aider, never the caller, never another business; the lock screen says the kind and the place only', async () => {
    const sent = await send('caller', SAFETY_CODE, { note: 'Seed Caller is bleeding' })
    await ok('caller', 'POST', `/production/calls/station/${sent.id}/details`, { departmentId: department })
    await work()
    const rang = Object.fromEntries(PEOPLE.map((who) => [who, gotOf(who).map((one) => one.message)]))
    expect(rang.caller).toEqual([])
    expect(gotOf('otherLead')).toEqual([])
    for (const who of ['red', 'line', 'aider'] as const) {
      expect(rang[who], who).toHaveLength(1)
      expect(rang[who]![0]).toMatchObject({ title: 'Someone is hurt', body: 'Stitching test', url: `/floor?call=${sent.id}`, tag: `call:${sent.id}`, again: true, stay: true })
      expect(JSON.stringify(rang[who])).not.toMatch(/Seed|bleeding/)
      expect(gotOf(who)[0]).toMatchObject({ urgency: 'high', ttl: 120 })
    }
    // What the caller reads: sent to three phones; one of them says that it rang.
    expect((await saidTo('caller', sent.id))!.phones).toEqual({ sent: 3, shown: 0, office: 0, nobody: false })
    await app.inject({ method: 'POST', url: '/production/calls/phone/shown', payload: { shown: rang.red![0]!.shown } })
    expect((await saidTo('caller', sent.id))!.phones).toEqual({ sent: 3, shown: 1, office: 0, nobody: false })
  })

  it('again and again until somebody says "I am coming"; then the others are told without a sound, and it is quiet', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    expect(rangSince()).toEqual({ red: ['Someone is hurt'], line: ['Someone is hurt'], aider: ['Someone is hurt'] })
    await tick(5)
    expect(rangSince()).toEqual({})
    await tick(11)
    expect(Object.keys(rangSince()).sort()).toEqual(['aider', 'line', 'red'])
    await tick(22)
    expect(Object.keys(rangSince()).sort()).toEqual(['aider', 'line', 'red'])
    // The first aider, whose role answers no call, comes.
    await queued('aider', 'ON_THE_WAY', sent.id)
    await work()
    const quiet = Object.fromEntries((['red', 'line', 'aider'] as const).map((who) => [who, gotOf(who).map((one) => one.message)]))
    expect(quiet.aider).toEqual([])
    for (const who of ['red', 'line'] as const) {
      expect(quiet[who]).toMatchObject([{ title: 'Someone is coming', quiet: true, tag: `call:${sent.id}` }])
      expect(quiet[who]![0]).not.toHaveProperty('shown')
      expect(JSON.stringify(quiet[who])).not.toContain('Seed')
    }
    rangSince()
    await tick(60)
    expect(rangSince()).toEqual({})
    // Inside the page, where the site names its workers, the name is said; a phone it never rang on reads nothing.
    expect(await ok('red', 'GET', `/production/calls/phone/opened/${sent.id}`)).toMatchObject({ call: { status: 'ON_THE_WAY', comes: 'Seed Aider', mine: false, hurt: true, replaced: false } })
    expect(await ok('inspector', 'GET', `/production/calls/phone/opened/${sent.id}`)).toEqual({ call: null })
  })

  it('somebody said that they come and nobody is there two minutes later: it rings everybody once more, and is quiet again until the next word', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    await ok('red', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await work()
    rangSince()
    await clockOfCalls()
    expect(rangSince()).toEqual({})
    await older(sent.id, 125)
    await clockOfCalls()
    const again = Object.fromEntries((['red', 'line', 'aider'] as const).map((who) => [who, gotOf(who).map((one) => one.message)]))
    for (const who of ['red', 'line', 'aider'] as const) expect(again[who], who).toMatchObject([{ title: 'Someone is hurt', body: expect.stringContaining('Nobody is there yet'), again: true }])
    // Whoever may answer is asked by now, not only the leaders and first aiders.
    expect(rangSince().inspector).toEqual(['Someone is hurt'])
    await tick(60)
    await clockOfCalls()
    expect(rangSince()).toEqual({})
    // Another one comes after that ring: that is news for the phones. A third one is not.
    await queued('aider', 'ON_THE_WAY', sent.id)
    await work()
    expect(rangSince()).toEqual({ red: ['Someone is coming'], line: ['Someone is coming'], inspector: ['Someone is coming'] })
    await ok('line', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await work()
    expect(rangSince()).toEqual({})
    await ok('red', 'POST', `/production/calls/${sent.id}/solve`, {})
    await work()
    await tick(200)
    expect(rangSince()).toEqual({})
  })

  it('"I am here" is told without a sound and it rings no more by itself; a new press of the person rings everybody who may answer', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    rangSince()
    await ok('red', 'POST', `/production/calls/${sent.id}/here`, {})
    await work()
    expect(rangSince()).toEqual({ line: ['Someone is there'], aider: ['Someone is there'] })
    await older(sent.id, 125)
    await clockOfCalls()
    expect(rangSince()).toEqual({})
    const pressed = await send('caller', SAFETY_CODE)
    expect(pressed.id).toBe(sent.id)
    await work()
    // Nobody is there after all: everybody who may answer is asked, also the inspector, whom the first ring left alone.
    expect(rangSince()).toEqual({ red: ['Someone is hurt'], line: ['Someone is hurt'], aider: ['Someone is hurt'], inspector: ['Someone is hurt'] })
    await tick(30)
    expect(rangSince()).toEqual({})
  })

  it('T3: "I am here", then the person calls again: it rings everybody, and again after two minutes until somebody says it anew', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    await ok('red', 'POST', `/production/calls/${sent.id}/here`, {})
    await work()
    await older(sent.id, 60)
    rangSince()
    await send('caller', SAFETY_CODE)
    await work()
    expect(rangSince().red).toEqual(['Someone is hurt'])
    await older(sent.id, 125)
    await clockOfCalls()
    expect(rangSince().red).toEqual(['Someone is hurt'])
    await ok('red', 'POST', `/production/calls/${sent.id}/here`, {})
    await work()
    expect(rangSince()).toMatchObject({ line: ['Someone is there'] })
    await older(sent.id, 125)
    await clockOfCalls()
    expect(rangSince()).toEqual({})
  })

  it('who called walks to another department: the line keeps the place of the hurt person and says beside it where who called is; two calls are two lines; the same person: one line, no second tone, never "It is over"', async () => {
    const [packing] = await admin<{ id: string; name: string }>(`SELECT id, COALESCE("nameI18n"->>'en', name) AS name FROM "Department" WHERE "tenantId" = $1 AND number = 6`, [A.tenant])
    await admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '2 hours', now() + interval '8 hours')`, [newId(), A.tenant, A.siteA1, tablet, P.caller.worker, randomBytes(32).toString('hex')])
    const first = await send('callerAtTablet', SAFETY_CODE)
    await work()
    const before = gotOf('red').at(-1)!.message
    expect(before).toMatchObject({ tag: `call:${first.id}`, again: true })
    // They run for bandages and say on their phone where they are now.
    await admin(`UPDATE "Device" SET "currentSessionId" = (SELECT id FROM "FloorSession" WHERE "deviceId" = $1 AND "endedAt" IS NULL) WHERE id = $1`, [P.caller.phone])
    await older(first.id, 60)
    await ok('caller', 'POST', '/floor/session/department', { departmentId: packing!.id })
    expect(await admin(`SELECT id FROM "HelpCall" WHERE "workerId" = $1 AND status = 'SENT'`, [P.caller.worker])).toEqual([{ id: first.id }])
    rangSince()
    // Pressed there: a call of its own, with a line of its own; the first one keeps its line and its place.
    const second = await send('caller', SAFETY_CODE)
    expect(second.id).not.toBe(first.id)
    await work()
    const both = gotOf('red').map((one) => one.message)
    expect(both.filter((message) => message.tag === `call:${second.id}`)).toMatchObject([{ body: packing!.name, again: true, url: `/floor?call=${second.id}` }])
    expect(both.every((message) => [`call:${first.id}`, `call:${second.id}`].includes(message.tag))).toBe(true)
    if (!both.some((message) => message.tag === `call:${first.id}`)) await tick(11)
    const firstAgain = gotOf('red').map((one) => one.message).find((message) => message.tag === `call:${first.id}`)!
    expect(firstAgain.body).toBe(`${before.body}\nWho called is near ${packing!.name} now`)
    rangSince()
    // "They are still there": the first one rings again, and the line of the newer one goes away on every phone.
    await ok('caller', 'POST', `/production/calls/station/${second.id}/same`, { earlierId: first.id, answer: 'STILL_THERE' })
    await work()
    const lines = gotOf('red').map((one) => one.message)
    expect(lines.every((message) => message.tag === `call:${first.id}`)).toBe(true)
    expect(lines.filter((message) => message.instead === `call:${second.id}`)).toMatchObject([{ title: 'Someone is hurt', quiet: true, stay: true, url: `/floor?call=${first.id}` }])
    expect(JSON.stringify(lines)).not.toMatch(/over|taken back/i)
    await admin(`UPDATE "FloorSession" SET "endedAt" = now(), "endReason" = 'SIGNED_OUT' WHERE "deviceId" = $1 AND "endedAt" IS NULL`, [tablet])
  })

  it('called at a station, and "Call again" on a phone whose department was picked before: the phones say both places; the red button there is a call of its own', async () => {
    const [packing] = await admin<{ id: string; name: string }>(`SELECT id, COALESCE("nameI18n"->>'en', name) AS name FROM "Department" WHERE "tenantId" = $1 AND number = 6`, [A.tenant])
    await admin(`UPDATE "Device" SET "currentSessionId" = (SELECT id FROM "FloorSession" WHERE "deviceId" = $1 AND "endedAt" IS NULL) WHERE id = $1`, [P.caller.phone])
    await ok('caller', 'POST', '/floor/session/department', { departmentId: packing!.id })
    await admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '2 hours', now() + interval '8 hours')`, [newId(), A.tenant, A.siteA1, tablet, P.caller.worker, randomBytes(32).toString('hex')])
    const sent = await send('callerAtTablet', SAFETY_CODE)
    await work()
    const at = gotOf('red').at(-1)!.message
    expect(at.body).toMatch(/^SEW-01 · /)
    await older(sent.id, 60)
    await replica(`UPDATE "AuditLog" SET at = at - interval '2 minutes' WHERE action = 'floor.session.pickDepartment' AND "tenantId" = $1`, [A.tenant])
    rangSince()
    expect((await send('caller', SAFETY_CODE, { again: true })).id).toBe(sent.id)
    await work()
    expect(gotOf('red').at(-1)!.message.body).toBe(`${at.body}\nWho called is near ${packing!.name} now`)
    // It may be somebody else: every phone rings anew, and says where this one is.
    const own = await send('caller', SAFETY_CODE)
    expect(own.id).not.toBe(sent.id)
    await work()
    expect(gotOf('red').at(-1)!.message).toMatchObject({ tag: `call:${own.id}`, body: expect.stringContaining(packing!.name) })
    expect(gotOf('red').at(-1)!.message.body).not.toContain('SEW-01')
    await admin(`UPDATE "FloorSession" SET "endedAt" = now(), "endReason" = 'SIGNED_OUT' WHERE "deviceId" = $1 AND "endedAt" IS NULL`, [tablet])
  })

  it('the only one who came cannot come: it rings everybody from the start, again and again', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    await ok('red', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await work()
    rangSince()
    await ok('red', 'POST', `/production/calls/${sent.id}/not-coming`, {})
    await work()
    expect(rangSince()).toEqual({ red: ['Someone is hurt'], line: ['Someone is hurt'], aider: ['Someone is hurt'] })
    await tick(11)
    expect(Object.keys(rangSince()).sort()).toEqual(['aider', 'line', 'red'])
  })

  it('an old call and the press of today: two calls, each with its own line; none says that the other one is over', async () => {
    const old = await send('caller', SAFETY_CODE)
    await work()
    rangSince()
    await older(old.id, 40 * 60)
    const fresh = await send('caller', SAFETY_CODE)
    expect(fresh.id).not.toBe(old.id)
    await work()
    const lines = gotOf('red').map((one) => one.message)
    expect(lines.find((message) => message.tag === `call:${fresh.id}`)).toMatchObject({ title: 'Someone is hurt', again: true, url: `/floor?call=${fresh.id}` })
    for (const message of lines) expect(message).not.toHaveProperty('instead')
    expect(await ok('red', 'GET', `/production/calls/phone/opened/${old.id}`)).toMatchObject({ call: { replaced: false } })
    await ok('caller', 'POST', `/production/calls/station/${old.id}/cancel`, {})
  })

  it('after ten minutes it rings more slowly, and a late "I am coming" silences the phones', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    rangSince()
    // The database takes no time of the future: the call and its alarm grow older instead.
    await older(sent.id, 585)
    const ALL = ['aider', 'inspector', 'line', 'red']
    await tick(31)
    expect(Object.keys(rangSince()).sort()).toEqual(ALL)
    await tick(70)
    expect(rangSince()).toEqual({})
    await tick(155)
    expect(Object.keys(rangSince()).sort()).toEqual(ALL)
    await ok('red', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await work()
    expect(rangSince()).toEqual({ line: ['Someone is coming'], aider: ['Someone is coming'], inspector: ['Someone is coming'] })
  })

  it('somebody is on the way, everybody is called anew, and the worker is down: the clock rings the phones', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    await ok('red', 'POST', `/production/calls/${sent.id}/on-the-way`, {})
    await work()
    await older(sent.id, 125)
    rangSince()
    await tick(0)
    expect(rangSince()).toEqual({})
    // The clock of the calls writes down that it rang anew; no worker takes the event.
    await runCallEscalation({ database: h.database, log: silent })
    await tick(0)
    expect(rangSince().red).toEqual(['Someone is hurt'])
    await tick(1)
    expect(rangSince()).toEqual({})
    // It rang anew, and somebody is there before the clock looks: no phone says "Someone is hurt" any more.
    await older(sent.id, 125)
    await runCallEscalation({ database: h.database, log: silent })
    await ok('red', 'POST', `/production/calls/${sent.id}/here`, {})
    await tick(0)
    expect(Object.values(rangSince()).flat()).not.toContain('Someone is hurt')
  })

  it('one moment is one ring: the worker and the clock together, a job that comes twice; a job that broke after its claim rings all the same', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await Promise.all([work(), tick(0), tick(0)])
    await work({ again: sent.id })
    expect(rangSince()).toEqual({ red: ['Someone is hurt'], line: ['Someone is hurt'], aider: ['Someone is hurt'] })
    // The job comes a second time and the phones have it: nothing. No phone has it (it broke on its way): it rings.
    await work({ again: sent.id, attempt: 2 })
    expect(rangSince()).toEqual({})
    await replica(`UPDATE "CallRing" SET "lastSentAt" = NULL, outcome = 'FAILED' WHERE "alarmId" = (SELECT id FROM "CallAlarm" WHERE "callId" = $1)`, [sent.id])
    await work({ again: sent.id, attempt: 2 })
    expect(rangSince().red).toEqual(['Someone is hurt'])
    expect((await saidTo('caller', sent.id))!.phones).toMatchObject({ sent: 3 })
  })

  it('the worker is down: the clock rings a person who is hurt', async () => {
    await send('caller', SAFETY_CODE)
    await tick(0)
    expect(Object.keys(rangSince()).sort()).toEqual(['aider', 'line', 'red'])
  })

  it('any other call rings once, for who hears it; once more when nobody came; a question waits on the screen until then', async () => {
    const machine = await send('caller', 'QUALITY')
    await work()
    expect(rangSince()).toEqual({ red: ['A quality question'], inspector: ['A quality question'] })
    await tick(30)
    expect(rangSince()).toEqual({})
    const ask = await send('caller', 'ASK_LOGO', { askTo: 'TEAM_LEADER' })
    await work()
    expect(rangSince()).toEqual({})
    await replica(`UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '3 hours' WHERE id = ANY($1::uuid[])`, [[machine.id, ask.id]])
    await runCallEscalation({ database: h.database, log: silent })
    await work()
    const later = Object.fromEntries((['red', 'line'] as const).map((who) => [who, gotOf(who).map((one) => one.message)]))
    expect(later.red!.map((one) => one.title).sort()).toEqual(['A quality question', 'A question waits for you'])
    expect(later.line!.map((one) => one.body)).toContainEqual(expect.stringContaining('Nobody came yet'))
    await ok('red', 'POST', `/production/calls/${machine.id}/solve`, {})
    rangSince()
    await work()
    expect(rangSince()).toMatchObject({ line: ['It is over'], inspector: ['It is over'] })
  })

  it('the words a person typed for the place stay inside: the lock screen says to open it', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await replica(`UPDATE "HelpCall" SET place = 'next to Seed Red, Brand Alpha table' WHERE id = $1`, [sent.id])
    await work()
    expect(gotOf('red')[0]!.message).toMatchObject({ title: 'Someone is hurt', body: 'Open to see where' })
  })
})

describe('the own phone of who called: nobody comes, and it lies there with a dark screen', () => {
  const TITLE = 'Nobody has come yet'
  const NOBODY = 'Nobody has answered yet'
  /** What came to the phone of who called since the last look. */
  const toCaller = (): Got[] => gotOf('caller').splice(0)
  const titles = (): string[] => toCaller().map((one) => one.message.title as string)
  /** This much later, also for the tries of their own phone. */
  const later = async (callId: string, seconds: number): Promise<void> => {
    await older(callId, seconds)
    await replica(`UPDATE "CallRing" r SET "updatedAt" = r."updatedAt" - make_interval(secs => $2) FROM "PhoneAlarm" p WHERE p.id = r."phoneAlarmId" AND p."workerId" = $3 AND r."alarmId" = (SELECT id FROM "CallAlarm" WHERE "callId" = $1)`, [callId, seconds, P.caller.worker])
  }
  const linesOf = (callId: string) => admin(`SELECT r.outcome::text AS outcome, r."lastSentAt", r."shownAt", r.rounds FROM "CallRing" r JOIN "CallAlarm" a ON a.id = r."alarmId" JOIN "PhoneAlarm" p ON p.id = r."phoneAlarmId" WHERE a."callId" = $1 AND p."workerId" = $2`, [callId, P.caller.worker])
  const coming = async (who: Who, callId: string) => {
    await ok(who, 'POST', `/production/calls/${callId}/on-the-way`, {})
    await work()
  }
  const here = async (who: Who, callId: string) => {
    await ok(who, 'POST', `/production/calls/${callId}/here`, {})
    await work()
  }
  /** Called, and "red" says that they come. */
  const called = async (session = 'caller'): Promise<string> => {
    const { id } = await send(session, SAFETY_CODE)
    await work()
    await coming('red', id)
    toCaller()
    return id
  }

  beforeEach(async () => {
    for (const who of ['caller', 'red', 'line'] as const) await turnOn(who)
    await admin(`UPDATE "Worker" SET locale = 'en' WHERE id = $1`, [P.caller.worker])
    toCaller()
  })

  it('who answers no call may turn it on too, and the test ring says what it rings for', async () => {
    expect(await ok('caller', 'GET', '/production/calls/phone')).toMatchObject({ own: true, called: false, alarm: { state: 'ON' } })
    await ok('caller', 'POST', '/production/calls/phone/test', {})
    expect(toCaller().map((one) => one.message.body)).toEqual(['It will ring like this when you called for help and nobody comes.'])
    // In no list of who is rung for help.
    const { sites } = await ok('manager', 'GET', '/production/calls/phones')
    expect(sites.flatMap((site: Json) => site.phones).find((phone: Json) => phone.deviceId === P.caller.phone)).toMatchObject({ called: false })
  })

  it('two minutes after the first "I am coming" with nobody there it rings, loudly and once; a touch opens the page of the accident', async () => {
    const id = await called()
    await later(id, 60)
    await coming('line', id)
    await later(id, 55)
    await tick(0)
    expect(titles()).toEqual([])
    // Two minutes of the FIRST one; the second one said it a minute ago.
    await later(id, 6)
    await tick(0)
    const [rang, ...more] = toCaller()
    expect(more).toEqual([])
    expect(rang).toMatchObject({ urgency: 'high', message: { v: 1, title: TITLE, body: 'Shout for help now, and call 112.', url: '/floor/incident', tag: `call:${id}`, again: true, stay: true } })
    expect(rang!.message.quiet).toBeUndefined()
    // Nothing of anybody: no name, no place.
    expect(JSON.stringify(rang!.message)).not.toMatch(/Seed|SEW-01|Red team/)
    for (const seconds of [5, 60, 125, 300]) {
      await later(id, seconds)
      await tick(0)
      await clockOfCalls()
    }
    expect(titles()).toEqual([])
    expect(await admin(`SELECT after->>'callerPhone' AS says FROM "AuditLog" WHERE "recordId" = $1 AND after ? 'callerPhone'`, [id])).toEqual([{ says: 'NOBODY_CAME' }])
  })

  it('nobody answers for half a minute: it rings once; somebody comes: said without a sound; they take it back: it rings anew at once', async () => {
    const { id } = await send('caller', SAFETY_CODE)
    await work()
    await later(id, 25)
    await tick(0)
    expect(titles()).toEqual([])
    await later(id, 6)
    await tick(0)
    const [rang, ...more] = toCaller()
    expect(more).toEqual([])
    expect(rang).toMatchObject({ urgency: 'high', message: { title: NOBODY, body: 'Shout for help now, and call 112.', url: '/floor/incident', again: true, stay: true } })
    for (const seconds of [5, 60, 125]) {
      await later(id, seconds)
      await tick(0)
    }
    await ok('line', 'POST', `/production/calls/${id}/seen`, {})
    await work()
    await tick(5)
    expect(titles()).toEqual([])
    await coming('red', id)
    expect(toCaller().map((one) => [one.message.title, one.message.quiet])).toEqual([['Someone is coming', true]])
    await later(id, 20)
    await ok('red', 'POST', `/production/calls/${id}/not-coming`, {})
    await work()
    await tick(0)
    expect(titles()).toEqual([NOBODY])
  })

  it('their phone is in no count: "no phone was reached" stays true, and their own word that it showed it changes nothing of who has the call', async () => {
    const id = await called()
    await later(id, 125)
    const before = (await saidTo('caller', id)).phones
    await tick(0)
    const [rang] = toCaller()
    expect(rang!.message.title).toBe(TITLE)
    expect((await saidTo('caller', id)).phones).toEqual(before)
    const signs = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE subject = $1 AND payload->>'change' = 'RANG'`, [id]))[0]!.n
    const were = await signs()
    expect((await app.inject({ method: 'POST', url: '/production/calls/phone/shown', payload: { shown: rang!.message.shown } })).statusCode).toBe(200)
    expect((await linesOf(id))[0]).toMatchObject({ outcome: 'SENT', shownAt: expect.any(Date) })
    expect((await saidTo('caller', id)).phones).toEqual(before)
    expect(await signs()).toBe(were)
  })

  it('somebody arrives: it never rings; after it rang, the line says without a sound that somebody is there, and that it is over', async () => {
    const early = await called()
    await later(early, 100)
    await here('red', early)
    await later(early, 60)
    await tick(0)
    expect(titles()).toEqual([])
    await ok('red', 'POST', `/production/calls/${early}/solve`, {})
    await work()
    await tick(0)
    expect(titles()).toEqual([])

    const late = await called()
    await later(late, 125)
    await tick(0)
    expect(titles()).toEqual([TITLE])
    await here('line', late)
    const [quiet, ...more] = toCaller()
    expect(more).toEqual([])
    expect(quiet!.message).toMatchObject({ title: 'Someone is there', url: '/floor/incident', tag: `call:${late}`, quiet: true })
    await tick(5)
    await work({ again: late })
    expect(titles()).toEqual([])
    await ok('red', 'POST', `/production/calls/${late}/solve`, {})
    await work()
    expect(toCaller().map((one) => [one.message.title, one.message.quiet])).toEqual([['It is over', true]])
    await later(late, 300)
    await tick(0)
    expect(titles()).toEqual([])
  })

  it('who was there leaves again: it rings anew at once; who only said that they come takes it back while it is red: nothing', async () => {
    const id = await called()
    await later(id, 125)
    await tick(0)
    await here('line', id)
    expect(titles()).toEqual([TITLE, 'Someone is there'])
    await ok('line', 'POST', `/production/calls/${id}/not-coming`, {})
    await work()
    expect(titles()).toEqual([TITLE])
    await coming('line', id)
    await ok('line', 'POST', `/production/calls/${id}/not-coming`, {})
    await work()
    await tick(0)
    expect(titles()).toEqual([])
    // Whom they waited for cannot come, and another one does: said without a sound; two minutes later it rings about that one.
    await coming('line', id)
    await ok('red', 'POST', `/production/calls/${id}/not-coming`, {})
    await work()
    expect(toCaller().map((one) => [one.message.title, one.message.quiet])).toEqual([['Someone is coming', true]])
    await later(id, 125)
    await tick(0)
    await tick(5)
    expect(titles()).toEqual([TITLE])
  })

  it('"Call again" starts it anew: quiet for two minutes, then once more', async () => {
    const id = await called()
    await later(id, 125)
    await tick(0)
    expect(titles()).toEqual([TITLE])
    await later(id, 60)
    expect((await send('caller', SAFETY_CODE)).id).toBe(id)
    await work()
    for (const seconds of [0, 60, 50]) {
      await later(id, seconds)
      await tick(0)
      expect(titles(), String(seconds)).toEqual([])
    }
    await later(id, 15)
    await tick(0)
    await tick(5)
    expect(titles()).toEqual([TITLE])
    expect(await linesOf(id)).toMatchObject([{ outcome: 'SENT', rounds: 2 }])
  })

  it('one moment is one ring: the clock twice and the worker at the same time', async () => {
    const id = await called()
    await later(id, 125)
    const caller = callerFor(h.database, systemContext(A.tenant, `side-${run}`))
    await Promise.all([tendCaller(caller, id), tendCaller(caller, id), tendCaller(caller, id), tick(0)])
    expect(titles()).toEqual([TITLE])
    // The second time its line is there already.
    await send('caller', SAFETY_CODE)
    await work()
    await later(id, 125)
    await Promise.all([tendCaller(caller, id), tendCaller(caller, id), tendCaller(caller, id), tick(0)])
    expect(titles()).toEqual([TITLE])
  })

  it('no push service took it: tried again after 5, 10 and 20 seconds until one did, and then never again; closed meanwhile: not any more', async () => {
    const id = await called()
    const phone = phones.get(endpointOf.caller!)!
    phone.answer = 503
    await later(id, 121)
    const tried: number[] = []
    const updated = async () => (await admin<{ t: Date }>(`SELECT r."updatedAt" AS t FROM "CallRing" r JOIN "CallAlarm" a ON a.id = r."alarmId" JOIN "PhoneAlarm" p ON p.id = r."phoneAlarmId" WHERE a."callId" = $1 AND p."workerId" = $2`, [id, P.caller.worker]))[0]?.t.getTime() ?? 0
    for (let second = 0; second <= 40; second += 5) {
      const was = await updated()
      await tick(0)
      if ((await updated()) !== was) tried.push(second)
      await later(id, 5)
    }
    expect(tried).toEqual([0, 5, 15, 35])
    expect(titles()).toEqual([])
    phone.answer = 201
    await later(id, 20)
    await tick(0)
    await later(id, 60)
    await tick(0)
    expect(titles()).toEqual([TITLE])

    phone.answer = 503
    const other = await send('caller', SAFETY_CODE)
    expect(other.id).toBe(id)
    await work()
    await later(id, 125)
    await tick(0)
    await ok('red', 'POST', `/production/calls/${id}/solve`, {})
    await work()
    phone.answer = 201
    toCaller()
    await later(id, 60)
    await tick(0)
    expect(titles()).toEqual([])
  })

  it('a phone that its push service does not know any more is turned off, and nothing goes there again', async () => {
    const id = await called()
    phones.get(endpointOf.caller!)!.answer = 410
    await later(id, 125)
    await tick(0)
    expect(await alarmOf('caller')).toMatchObject({ state: 'LOST', endpoint: null, keysSecretId: null })
    phones.get(endpointOf.caller!)!.answer = 201
    await later(id, 30)
    await tick(0)
    expect(titles()).toEqual([])
  })

  it('in their language, with the number of the site; called at a shared tablet it is their own phone all the same', async () => {
    await admin(`UPDATE "Worker" SET locale = 'it' WHERE id = $1`, [P.caller.worker])
    await admin(`INSERT INTO "FloorSettings" (id, "tenantId", "companyId", "siteId", "emergencyNumber") VALUES ($1, $2, $3, $1, '118') ON CONFLICT (id) DO UPDATE SET "emergencyNumber" = '118'`, [A.siteA1, A.tenant, A.companyA])
    const id = await called('callerAtTablet')
    await later(id, 125)
    await tick(0)
    expect(toCaller().map((one) => one.message)).toMatchObject([{ title: 'Non è ancora arrivato nessuno', body: 'Chiama aiuto a voce adesso e chiama il 118.' }])
    await admin(`UPDATE "FloorSettings" SET "emergencyNumber" = NULL WHERE id = $1`, [A.siteA1])
  })

  it('somebody was there for forty minutes and goes: every phone rings at once and quickly from then on, and who called still has their call', async () => {
    const id = await called()
    await here('red', id)
    await later(id, 40 * 60)
    rangSince()
    toCaller()
    await ok('red', 'POST', `/production/calls/${id}/not-coming`, {})
    await work()
    expect(rangSince()).toMatchObject({ line: ['Someone is hurt'] })
    await later(id, 11)
    await tick(0)
    expect(rangSince()).toMatchObject({ line: ['Someone is hurt'] })
    const mine = async () => (await ok('caller', 'GET', '/production/calls/for-me')).own.map((call: Json) => call.id)
    expect(await mine()).toEqual([id])
    // The next press is of this call, not a second one beside it.
    expect((await send('caller', SAFETY_CODE)).id).toBe(id)
    await work()
    // Nobody gives a sign of life for half an hour after that: then it is an old one, as before.
    await later(id, 31 * 60)
    await replica(`UPDATE "HelpCallComer" SET "endedAt" = "endedAt" - interval '31 minutes' WHERE "callId" = $1`, [id])
    expect(await mine()).toEqual([])
  })

  it('no ring: signed out by hand, the alarm turned off, any other kind of call, a call without a sign of life for half an hour; and never in the other business', async () => {
    const out = await called()
    await signOut('SIGNED_OUT', 'caller')
    await later(out, 125)
    await tick(0)
    expect(titles()).toEqual([])
    await signIn('caller')
    await tick(5)
    expect(titles()).toEqual([TITLE])
    await ok('red', 'POST', `/production/calls/${out}/solve`, {})
    await work()
    toCaller()

    await ok('caller', 'POST', '/production/calls/phone/state', { state: 'OFF' })
    const off = await called()
    await later(off, 125)
    await tick(0)
    expect(titles()).toEqual([])
    await ok('red', 'POST', `/production/calls/${off}/solve`, {})
    await work()

    await turnOn('caller')
    const material = await send('caller', 'MATERIAL')
    await work()
    await coming('red', material.id)
    await later(material.id, 125)
    await tick(0)
    expect(titles()).toEqual([])

    const forgotten = await called()
    await later(forgotten, 32 * 60)
    await tick(0)
    expect(titles()).toEqual([])
  })

  it('the only one who comes takes it back before the clock looked: it rings all the same', async () => {
    const id = await called()
    await later(id, 121)
    await ok('red', 'POST', `/production/calls/${id}/not-coming`, {})
    await work()
    await tick(5)
    expect(titles()).toEqual([NOBODY])
  })

  it('its push service takes eight seconds to answer: the next look waits for it, and it rings once; a server that died in the middle: again within half a minute', async () => {
    const id = await called()
    await later(id, 125)
    const caller = callerFor(h.database, systemContext(A.tenant, `slow-${run}`))
    let answer: (() => void) | null = null
    const slow = createPushRuntime({ vapid: push.vapid, transport: { send: (...input: Parameters<NonNullable<PushRuntime['transport']>['send']>) => new Promise((done) => (answer = () => void push.transport!.send(...input).then(done))) } })
    const out = tendCaller(caller, id, { runtime: slow })
    await expect.poll(() => answer !== null).toBe(true)
    await tick(5)
    await tick(8)
    expect(titles()).toEqual([])
    answer!()
    expect(await out).toBe('rang')
    await tick(10)
    expect(titles()).toEqual([TITLE])

    await send('caller', SAFETY_CODE)
    await work()
    await later(id, 125)
    void tendCaller(caller, id, { runtime: createPushRuntime({ vapid: push.vapid, transport: { send: () => new Promise(() => undefined) } }) })
    await expect.poll(async () => (await linesOf(id))[0]!.outcome).toBe('FAILED')
    await tick(10)
    expect(titles()).toEqual([])
    await tick(30)
    expect(titles()).toEqual([TITLE])
  })

  it('right before it goes out its moment is gone (somebody arrived): it does not ring, and when they leave again the next ring waits for no answer of it', async () => {
    const id = await called()
    await later(id, 125)
    // The clock is asked twice, as it looks and right before it goes out: the second answer is from before the moment, as if the moment were gone.
    let looked = 0
    const gone = { now: () => (looked++ === 0 ? new Date() : new Date(Date.now() - 60 * 60_000)) }
    const caller = callerFor(h.database, systemContext(A.tenant, `before-${run}`))
    expect(await tendCaller(caller, id, { runtime: push, clock: gone })).toBe('nothing')
    expect(toCaller()).toEqual([])
    await here('red', id)
    await ok('red', 'POST', `/production/calls/${id}/not-coming`, {})
    toCaller()
    expect(await tendCaller(caller, id, { runtime: push })).toBe('rang')
    expect(toCaller().map((one) => one.message.title)).toEqual(['Nobody has answered yet'])
  })

  it('somebody arrives while it is on its way to the phone: the word that they are there goes right after it', async () => {
    const id = await called()
    await later(id, 125)
    const caller = callerFor(h.database, systemContext(A.tenant, `way-${run}`))
    const slow = createPushRuntime({
      vapid: push.vapid,
      transport: {
        send: async (...input: Parameters<NonNullable<PushRuntime['transport']>['send']>) => {
          if ((await admin(`SELECT 1 FROM "HelpCallComer" WHERE "callId" = $1 AND "hereAt" IS NOT NULL`, [id])).length === 0) await ok('red', 'POST', `/production/calls/${id}/here`, {})
          return push.transport!.send(...input)
        },
      },
    })
    expect(await tendCaller(caller, id, { runtime: slow })).toBe('rang')
    expect(toCaller().map((one) => [one.message.title, one.message.quiet ?? false])).toEqual([[TITLE, false], ['Someone is there', true]])
    await work()
    expect(titles()).toEqual([])
  })
})

describe('a person is hurt after the end of the shift: the end is a time somebody typed, people stay longer', () => {
  const HURT = ['Someone is hurt']
  const hurt = async () => {
    rangSince()
    const sent = await send('caller', SAFETY_CODE)
    await work()
    return { id: sent.id as string, rang: rangSince() }
  }
  /** Their shift ended so many minutes ago; `reason`: how the sign-in was closed since (null: nobody closed it). */
  const shiftOver = async (who: Who, minutes: number, reason: string | null = null) => {
    // Their newest sign-in is the only one: an older one of this file began a moment ago.
    await replica(`DELETE FROM "FloorSession" WHERE "workerId" = $1 AND id <> (SELECT id FROM "FloorSession" WHERE "workerId" = $1 ORDER BY "startedAt" DESC, id DESC LIMIT 1)`, [P[who].worker])
    await admin(
      `UPDATE "FloorSession" SET "endsAt" = now() - make_interval(mins => $2), "idleExpiresAt" = now() - make_interval(mins => $2), "startedAt" = now() - interval '11 hours', "lastSeenAt" = now() - interval '4 hours', "endedAt" = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END, "endReason" = $3::"FloorSessionEndReason" WHERE "workerId" = $1`,
      [P[who].worker, minutes, reason],
    )
  }
  const over = () => replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE status = 'SENT'`, [])

  it('a person is hurt after the end of the shift: the phones of whose shift ended less than two hours ago ring; not later, and not who signed out by hand', async () => {
    for (const [who, minutes] of [['red', 30], ['line', 119], ['aider', 1], ['inspector', 121]] as const) await shiftOver(who, minutes)
    const first = await hurt()
    expect(first.rang).toEqual({ red: HURT, line: HURT, aider: HURT })
    // Nobody is there for all that: the caller reads that no phone here has it (so what to do, at once), no name, and those phones apart.
    expect(await saidTo('caller', first.id)).toEqual({ at: 'FLOOR', now: false, names: [], more: 0, phones: { sent: 0, shown: 0, office: 0, nobody: true, home: 3 } })
    await over()
    // The next one took the tablet, so the server closed it as the end of the shift; the other one pressed "Sign out" and went home.
    await shiftOver('red', 30, 'SHIFT_END')
    await shiftOver('line', 5, 'SIGNED_OUT')
    expect((await hurt()).rang).toEqual({ red: HURT, aider: HURT })
  })

  it('who stayed at work still hears it, and every other call ends with the shift', async () => {
    await shiftOver('red', 30)
    const { id, rang } = await hurt()
    expect(rang).toEqual({ red: HURT, line: HURT, aider: HURT })
    // Who called reads of the two at work, not of three: the third one may be at home, and is not named.
    const said = await saidTo('caller', id)
    expect(said).toMatchObject({ now: true, phones: { sent: 2, nobody: false, home: 1 } })
    expect(said!.names).toHaveLength(2)
    await over()
    for (const who of ['line', 'inspector', 'aider'] as const) await shiftOver(who, 5)
    rangSince()
    await send('caller', 'QUALITY')
    await work()
    expect(rangSince()).toEqual({})
  })

  it('one at work, one after their shift: ring after ring writes no new line in the history', async () => {
    await shiftOver('red', 30)
    for (const who of ['aider', 'inspector'] as const) await signOut('SIGNED_OUT', who)
    const { id } = await hurt()
    const lines = async () => (await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.callRang'`, [id])).length
    expect(await lines()).toBe(1)
    for (const seconds of [11, 22, 33, 44]) await tick(seconds)
    expect(rangSince()).toMatchObject({ red: [...HURT, ...HURT, ...HURT, ...HURT], line: [...HURT, ...HURT, ...HURT, ...HURT] })
    // The first ring, and that nobody came for half a minute: the same two as with the phone at work alone.
    expect(await lines()).toBe(2)
  })

  it('"I am not in the factory": this call rings no more on that phone, every other phone goes on, and the next call rings there again', async () => {
    await shiftOver('red', 30)
    const { id } = await hurt()
    await replica(`UPDATE "CallRing" r SET "awayAt" = now() FROM "PhoneAlarm" p, "CallAlarm" a WHERE p.id = r."phoneAlarmId" AND a.id = r."alarmId" AND a."callId" = $1 AND p."workerId" = $2`, [id, P.red.worker])
    await tick(11)
    expect(rangSince()).toEqual({ line: HURT, aider: HURT })
    expect((await saidTo('caller', id))!.phones).toEqual({ sent: 2, shown: 0, office: 0, nobody: false })
    // They came back and signed in: they are at work, and it rings.
    await signOut('SHIFT_END', 'red')
    await signIn('red', { idle: 30, shift: 60 })
    await tick(22)
    expect(rangSince().red).toEqual(HURT)
    await over()
    await shiftOver('red', 30)
    expect((await hurt()).rang.red).toEqual(HURT)
  })

  it('somebody comes: the phones that rang after the shift hear that too', async () => {
    await shiftOver('red', 30)
    const { id } = await hurt()
    await ok('line', 'POST', `/production/calls/${id}/on-the-way`, {})
    await work()
    expect(rangSince().red).toHaveLength(1)
  })
})

describe('only who is at work, on a phone that is theirs', () => {
  const HURT = ['Someone is hurt']
  const hurt = async () => {
    rangSince()
    const sent = await send('caller', SAFETY_CODE)
    await work()
    return { id: sent.id as string, rang: rangSince() }
  }

  it('signed out: no ring. Signed out by the site\'s idle minutes, the phone in a pocket: it rings. The shift is long over: it does not', async () => {
    await signOut('SIGNED_OUT', 'red')
    await signOut('IDLE', 'line')
    await signOut('SIGNED_OUT', 'aider')
    await signIn('aider', { idle: 1, shift: 2 })
    expect((await hurt()).rang).toEqual({ line: HURT, aider: HURT })
    await admin(`UPDATE "FloorSession" SET "endsAt" = now() - interval '3 hours', "idleExpiresAt" = now() - interval '3 hours', "startedAt" = now() - interval '9 hours', "lastSeenAt" = now() - interval '4 hours' WHERE "workerId" = $1`, [P.aider.worker])
    await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE status = 'SENT'`, [])
    // Nobody has it on a screen any more, so everybody who may answer is asked at once: a phone in a pocket is nobody who is there.
    expect((await hurt()).rang).toEqual({ line: HURT, inspector: HURT })
  })

  it('a phone the push service does not know any more is turned off, its keys go, and the others ring', async () => {
    phones.get(endpointOf.line!)!.answer = 410
    const { id, rang } = await hurt()
    expect(rang).toEqual({ red: HURT, aider: HURT })
    expect(await alarmOf('line')).toMatchObject({ state: 'LOST', endpoint: null, keysSecretId: null })
    expect((await saidTo('caller', id))!.phones).toEqual({ sent: 2, shown: 0, office: 0, nobody: false })
    await turnOn('line')
  })

  it('a push service that fails: the phone is not counted, it stays on, and the next ring tries again', async () => {
    phones.get(endpointOf.red!)!.answer = 503
    const { id } = await hurt()
    expect((await saidTo('caller', id))!.phones).toMatchObject({ sent: 2 })
    phones.get(endpointOf.red!)!.answer = 201
    await tick(11)
    expect(rangSince().red).toEqual(HURT)
    expect((await saidTo('caller', id))!.phones).toMatchObject({ sent: 3 })
  })

  /** One notice of the bell, as every other push that is no call for help. The push service does not know that phone: an answer (404), and it took its place in the line. */
  const notice = () => push.transport!.send({ endpoint: `https://fcm.googleapis.com/fcm/send/not-here-${run}`, headers: { urgency: 'normal', ttl: '60' }, body: Buffer.from('a notice') } as never, callerFor(h.database, systemContext(A.tenant, `notice-${++count}`)))
  const accounts = () => admin(`SELECT code, status::text AS status, "rateLimitPerMinute" AS minute, "rateLimitBurst" AS burst FROM "IntegrationAccount" WHERE provider = 'WEB_PUSH' AND "tenantId" = $1 ORDER BY code`, [A.tenant])
  const ALL = { red: HURT, line: HURT, aider: HURT }

  it('a call for help never stands in one line with notices: used up, paused or broken, their account takes nothing from the ring; an account of before, with the small numbers, is made wide by the first push', async () => {
    expect(await notice()).toBe(404)
    await replica(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 600, "rateLimitBurst" = 100 WHERE provider = 'WEB_PUSH' AND "tenantId" = $1`, [A.tenant])
    // A hundred and fifty notices in one moment, while a person is hurt.
    const [notices, { rang }] = await Promise.all([Promise.all(Array.from({ length: 150 }, notice)), hurt()])
    expect(notices).toHaveLength(150)
    expect(rang).toEqual(ALL)
    expect(await accounts()).toEqual([{ code: 'web-push', status: 'ACTIVE', minute: 6_000, burst: 1_000 }, { code: 'web-push-alarm', status: 'ACTIVE', minute: 6_000, burst: 1_000 }])
    // Somebody pauses the notices: a person hurt still rings.
    await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE status = 'SENT'`, [])
    await work()
    await replica(`UPDATE "IntegrationAccount" SET status = 'PAUSED' WHERE code = 'web-push' AND "tenantId" = $1`, [A.tenant])
    expect(await notice()).toBe(0)
    expect((await hurt()).rang).toEqual(ALL)
    await replica(`UPDATE "IntegrationAccount" SET status = 'ACTIVE' WHERE code = 'web-push' AND "tenantId" = $1`, [A.tenant])
  })

  it('the push service is down for twenty seconds: a round that reached nobody is no ring, so it goes again after 5, 10 and 10 seconds; the log and the caller are told, and the first moment it is back every phone rings', async () => {
    const said: unknown[][] = []
    silent.error = ((...words: unknown[]) => void said.push(words)) as never
    // Every phone of the floor and of the office.
    const all = (answer: number) => { for (const phone of phones.values()) if (phone.answer !== 410) phone.answer = answer }
    const next = async (callId: string) => Number((await admin(`SELECT round(extract(epoch FROM ("nextRoundAt" - now())))::int AS s FROM "CallAlarm" WHERE "callId" = $1`, [callId]))[0]!.s)
    try {
      all(503)
      const { id, rang } = await hurt()
      expect(rang).toEqual({})
      expect(await saidTo('caller', id)).toMatchObject({ phones: { sent: 0, shown: 0, office: 0, nobody: true } })
      expect(said).toHaveLength(1)
      expect(said[0]).toMatchObject([{ callId: id, phones: 3, answers: [503] }, 'a ring of a call for help reached no phone'])
      // Not only at the next round of its rhythm.
      expect(await next(id)).toBeLessThanOrEqual(3)
      await older(id, 5)
      await tick(0)
      expect(await next(id)).toBeGreaterThan(3)
      expect(await next(id)).toBeLessThanOrEqual(8)
      await older(id, 10)
      await tick(0)
      expect(rangSince()).toEqual({})
      expect(said).toHaveLength(3)
      // Back: the next look rings every phone, and the caller reads it.
      all(201)
      await older(id, 10)
      await tick(0)
      expect(rangSince()).toEqual(expect.objectContaining(ALL))
      expect((await saidTo('caller', id))!.phones).toMatchObject({ sent: 3, nobody: false })
      expect(said).toHaveLength(3)
      // Half an hour later, in the slow rhythm: a round that reaches nobody does not wait two or ten minutes either.
      await older(id, 31 * 60)
      all(503)
      await tick(0)
      expect(await next(id)).toBeLessThanOrEqual(3)
      expect(await saidTo('caller', id)).toMatchObject({ phones: { nobody: true } })
      // The phones are well again for the cases after this one.
      all(201)
      await older(id, 5)
      await tick(0)
      expect(rangSince()).toEqual(expect.objectContaining(ALL))
    } finally {
      all(201)
      silent.error = () => undefined
    }
  })

  it('nobody\'s phone could ring: the caller reads it', async () => {
    await signOut('SIGNED_OUT', 'red', 'line', 'inspector', 'aider')
    const { id, rang } = await hurt()
    expect(rang).toEqual({})
    expect(await saidTo('caller', id)).toMatchObject({ now: false, phones: { sent: 0, shown: 0, office: 0, nobody: true } })
    expect(await noPhoneOf(id)).toBe(true)
  })

  it('a phone took it: the office\'s pages wait their half minute. None has it: they are told as soon as the ring is known, and not any more when somebody comes', async () => {
    const heard = await send('caller', SAFETY_CODE)
    // Nothing has rung yet: nothing is known.
    expect(await noPhoneOf(heard.id)).toBe(false)
    await work()
    expect(Object.keys(rangSince())).not.toEqual([])
    expect(await noPhoneOf(heard.id)).toBe(false)
    await ok('manager', 'POST', `/production/calls/${heard.id}/cancel`, { reason: 'A drill' })
    await signOut('SIGNED_OUT', 'red', 'line', 'inspector', 'aider')
    const { id } = await hurt()
    expect(await noPhoneOf(id)).toBe(true)
    await ok('manager', 'POST', `/production/calls/${id}/on-the-way`, {})
    expect(await noPhoneOf(id)).toBe(false)
  })

  it('the office reads which phones can ring and why not; who only looks at the calls does not', async () => {
    await app.inject({ method: 'POST', url: '/production/calls/phone/shown', payload: { shown: (await turnOn('red', true), gotOf('red')[0]!.message.shown) } })
    await ok('inspector', 'POST', '/production/calls/phone/state', { state: 'BLOCKED' })
    expect(await alarmOf('inspector')).toMatchObject({ state: 'BLOCKED', endpoint: null, keysSecretId: null })
    const list = await ok('manager', 'GET', `/production/calls/phones?siteId=${A.siteA1}`)
    const byName = Object.fromEntries(list.sites[0].phones.map((phone: Json) => [phone.person, phone]))
    expect(byName['Seed Red']).toMatchObject({ called: true, readiness: 'READY' })
    expect(byName['Seed Inspector']).toMatchObject({ called: true, readiness: 'BLOCKED' })
    expect(byName['Seed Caller']).toMatchObject({ called: false, readiness: 'UNPROVEN' })
    expect(byName['Seed Aider']).toMatchObject({ called: true, readiness: 'UNPROVEN' })
    // How many ring now is a number: never who is at work.
    expect(list.sites[0].ringNow).toBe(3)
    expect(JSON.stringify(list)).not.toMatch(/fcm|made-up/)
    expect((await call('viewer', 'GET', '/production/calls/phones')).statusCode).toBe(403)
    await turnOn('inspector')
  })

  it('on their own phone the yes is free: turned off or "do not ask again" stays, whatever the phone tells later, until they turn it on themselves', async () => {
    expect(await ok('red', 'GET', '/production/calls/phone')).toMatchObject({ declined: false })
    expect(await ok('red', 'POST', '/production/calls/phone/state', { state: 'OFF', no: true })).toMatchObject({ declined: true, alarm: { state: 'OFF' } })
    // The phone tells by itself that its settings refuse it, and that they do not any more.
    expect(await ok('red', 'POST', '/production/calls/phone/state', { state: 'BLOCKED' })).toMatchObject({ declined: true })
    expect(await ok('red', 'POST', '/production/calls/phone/state', { state: 'OFF' })).toMatchObject({ declined: true })
    expect(await turnOn('red')).toMatchObject({ declined: false, alarm: { state: 'ON' } })
  })

  it('the server has another push key: the phone must make a new address, and the office reads that its page must be opened once', async () => {
    expect(await ok('red', 'GET', '/production/calls/phone')).toMatchObject({ renew: false })
    usePush(createPushRuntime({ vapid: testVapid(), transport: push.transport }))
    expect(await ok('red', 'GET', '/production/calls/phone')).toMatchObject({ renew: true })
    const readiness = async () => (await ok('manager', 'GET', `/production/calls/phones?siteId=${A.siteA1}`)).sites[0].phones.find((phone: Json) => phone.person === 'Seed Red')
    const before = await readiness()
    expect(before).toMatchObject({ readiness: 'NEW_KEY' })
    // Whose phone, and why it cannot ring; never when they last used it.
    expect(Object.keys(before).sort()).toEqual(['called', 'deviceId', 'deviceName', 'person', 'readiness'])
    // The same address again proves nothing; a new one does.
    const old = phones.get(endpointOf.red!)!
    expect(await ok('red', 'POST', '/production/calls/phone/on', { endpoint: endpointOf.red, keys: old.browser.keys, test: false })).toMatchObject({ renew: true })
    await turnOn('red')
    expect(await ok('red', 'GET', '/production/calls/phone')).toMatchObject({ renew: false })
    expect(await readiness()).toMatchObject({ readiness: 'UNPROVEN' })
    usePush(push)
    await turnOn('red')
  })

  it('a push service that hangs holds nobody up: the clock claims its rings and goes on', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    rangSince()
    let release: () => void = () => undefined
    const held = new Promise<void>((done) => (release = done))
    const slow = createPushRuntime({ vapid: push.vapid, transport: { send: async (...one) => (await held, push.transport!.send(...one)) } })
    offset = 11_000
    const began = Date.now()
    expect(await ringAgain({ database: h.database, log: silent, clock, runtime: slow, wait: false })).toMatchObject({ rang: 1, failed: 0 })
    offset = 0
    expect(Date.now() - began).toBeLessThan(3_000)
    expect(rangSince()).toEqual({})
    release()
    await expect.poll(() => Object.keys(rangSince()).length > 0, { timeout: 10_000 }).toBe(true)
    await ok('red', 'POST', `/production/calls/${sent.id}/solve`, {})
  })

  it('a person left, a phone was taken away: no ring, and nothing of the phone is kept', async () => {
    const { endSessions } = await import('../../../../platform/auth/floor/store')
    const { command } = await import('../../../../core/command')
    const officeCaller = callerFor(h.database, { ...SESSIONS.manager!, requestId: 'leave' } as never)
    await command(officeCaller, { name: 'floor.deactivateWorker', input: {} }, async ({ tx, audit, now }) => {
      await tx.worker.update({ where: { id: P.aider.worker }, data: { status: 'INACTIVE' }, select: { id: true } })
      await endSessions(tx, { workerId: P.aider.worker }, 'WORKER_DEACTIVATED', now)
      await tx.device.update({ where: { id: P.line.phone }, data: { status: 'REVOKED', tokenHash: null, revokedAt: now }, select: { id: true } })
      await endSessions(tx, { deviceId: P.line.phone }, 'DEVICE_REVOKED', now)
      audit({ recordType: 'Worker', recordId: P.aider.worker, after: { status: 'INACTIVE' } })
      return null
    })
    for (const who of ['aider', 'line'] as const) expect(await alarmOf(who), who).toMatchObject({ state: 'OFF', endpoint: null, keysSecretId: null })
    expect((await hurt()).rang).toEqual({ red: HURT })
  })
})

describe('the office, and a server without keys', () => {
  it('who keeps the help calls hears a hurt person on their phone again and again, without a name; at night only when no floor phone could be told', async () => {
    const phone = newPhone('manager')
    await ok('manager', 'POST', '/notifications/push/devices', { label: 'Phone', ...phone })
    endpointOf.manager = phone.endpoint
    const sent = await send('caller', SAFETY_CODE)
    await work({ bell: true })
    expect(gotOf('manager').map((one) => one.message)).toMatchObject([{ title: 'Someone is hurt', url: `/w/SCA/production/calls?open=${sent.id}`, again: true }])
    expect(JSON.stringify(gotOf('manager'))).not.toContain('Seed')
    expect(await admin(`SELECT channel::text AS channel, outcome::text AS outcome FROM "NotificationDelivery" d JOIN "Notification" n ON n.id = d."notificationId" WHERE n."recordId" = $1 AND channel = 'PUSH'`, [sent.id])).toEqual([{ channel: 'PUSH', outcome: 'SENT' }])
    rangSince()
    await tick(11)
    expect(rangSince().manager).toEqual(['Someone is hurt'])
    // Everybody is called anew: the bell and the alarm come in the same moment, and the device rings once.
    await older(sent.id, 125)
    await runCallEscalation({ database: h.database, log: silent })
    await work({ bell: true })
    expect(rangSince()).toEqual({ red: ['Someone is hurt'], inspector: ['Someone is hurt'], manager: ['Someone is hurt'] })
    await ok('manager', 'POST', `/production/calls/${sent.id}/cancel`, { reason: 'A drill' })
    await work({ bell: true })
    expect(rangSince()).toEqual({ red: ['The call was taken back'], inspector: ['The call was taken back'] })

    // Night: the bell has it, the phone is quiet, as long as a phone of the floor could be told.
    usePush(muted)
    await send('caller', SAFETY_CODE)
    await work({ bell: true })
    expect(rangSince()).toEqual({ red: ['Someone is hurt'] })
    await ringAgain({ database: h.database, log: silent, clock: { now: () => new Date(Date.now() + 11_000) }, runtime: muted })
    expect(rangSince().manager).toBeUndefined()
    await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE status = 'SENT'`, [])
    await signOut('SIGNED_OUT', 'red', 'inspector')
    await send('caller', SAFETY_CODE)
    await work({ bell: true })
    expect(rangSince()).toEqual({})
    await ringAgain({ database: h.database, log: silent, clock: { now: () => new Date(Date.now() + 11_000) }, runtime: muted })
    expect(rangSince()).toEqual({ manager: ['Someone is hurt'] })
  })

  it('T1: at night one phone of the floor takes the push and never shows it: after half a minute the office rings, and everybody who may answer has the call', async () => {
    const phone = newPhone('manager')
    await ok('manager', 'POST', '/notifications/push/devices', { label: 'Phone', ...phone })
    // At work: the leader of the caller, with a phone in a drawer; and an inspector with the page open, whom a person hurt is not for at first.
    await turnOn('red')
    await turnOn('inspector')
    await signOut('IDLE', 'red')
    await signOut('SIGNED_OUT', 'line', 'aider')
    await admin(`UPDATE "PhoneAlarm" SET state = 'OFF', endpoint = NULL, "keysSecretId" = NULL WHERE "deviceId" = $1`, [P.inspector.phone])
    usePush(muted)
    const night = async (seconds: number) => {
      await ringAgain({ database: h.database, log: silent, clock: { now: () => new Date(Date.now() + seconds * 1000) }, runtime: muted })
      return rangSince()
    }
    const sent = await send('caller', SAFETY_CODE)
    await work({ bell: true })
    expect(rangSince()).toEqual({ red: ['Someone is hurt'] })
    expect((await night(11)).manager).toBeUndefined()
    await older(sent.id, 31)
    expect(new Set((await night(1)).manager)).toEqual(new Set(['Someone is hurt']))
    expect((await ok('inspector', 'GET', '/production/calls/for-me')).calls.map((row: Json) => row.id)).toContain(sent.id)
    // Not one of the floor has it on a screen, and the caller reads no comfort that is not true.
    expect(await saidTo('caller', sent.id)).toMatchObject({ phones: { shown: 0 } })
  })

  it('T2: a person hurt whom nobody answers does not go silent: at minute 15 and at minute 45 it rings', async () => {
    usePush(push)
    await turnOn('red')
    const sent = await send('caller', SAFETY_CODE)
    await work({ bell: true })
    for (const minutes of [9, 6, 30]) {
      await older(sent.id, minutes * 60)
      rangSince()
      await tick(0)
      expect(Object.keys(rangSince())).toContain('red')
      // And again two minutes later at the latest; after half an hour without a sign of life ten.
      // Ten minutes go by for the call, not for the clock: the database refuses what happened more than five minutes in the future.
      if (minutes === 30) await older(sent.id, 605)
      await tick(minutes === 30 ? 0 : 125)
      expect(Object.keys(rangSince())).toContain('red')
      await replica(`UPDATE "CallAlarm" SET "lastRoundAt" = now(), "nextRoundAt" = LEAST("nextRoundAt", now() + interval '2 minutes') WHERE "callId" = $1`, [sent.id])
    }
  })

  it('nobody closes it: after half an hour without a sign of life it rings every ten minutes, a shift after the press no more; a new press begins anew', async () => {
    const sent = await send('caller', SAFETY_CODE)
    await work()
    const aged = async (minutes: number) => {
      await older(sent.id, minutes * 60)
      rangSince()
      await tick(1)
      return Object.keys(rangSince()).length > 0
    }
    expect(await aged(31)).toBe(true)
    const next = async () => (await admin<{ minutes: number | null }>(`SELECT EXTRACT(EPOCH FROM ("nextRoundAt" - "lastRoundAt")) / 60 AS minutes FROM "CallAlarm" WHERE "callId" = $1`, [sent.id]))[0]!.minutes
    expect(Math.round(Number(await next()))).toBe(10)
    expect(await aged(5)).toBe(false)
    expect(await aged(6)).toBe(true)
    // The last one: after it there is no next ring.
    expect(await aged(7 * 60 + 15)).toBe(true)
    expect(await next()).toBeNull()
    expect(await aged(60)).toBe(false)
    // The office still has it in its list.
    expect((await ok('manager', 'GET', `/production/calls?siteId=${A.siteA1}`)).calls.map((row: Json) => row.id)).toContain(sent.id)
    // The person presses again: a new call, and it rings as the first time.
    const fresh = await send('caller', SAFETY_CODE)
    expect(fresh.id).not.toBe(sent.id)
    await work()
    expect(rangSince().red).toEqual(['Someone is hurt'])
    await tick(11)
    expect(rangSince().red).toEqual(['Someone is hurt'])
  })

  it('no keys: nothing is sent, nothing is written, and every screen says so', async () => {
    const none = createPushRuntime({ vapid: null, transport: null })
    usePush(none)
    expect(await ok('red', 'GET', '/production/calls/phone')).toMatchObject({ ready: false, publicKey: null, own: true })
    const refused = await call('red', 'POST', '/production/calls/phone/on', { ...newPhone('red'), test: true })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error.issues[0]).toMatchObject({ path: 'push/UNAVAILABLE', message: 'Alarms on sleeping phones are not switched on yet.' })
    const sent = await send('caller', SAFETY_CODE)
    await work({ bell: true })
    await ringAgain({ database: h.database, log: silent, runtime: none })
    expect(rangSince()).toEqual({})
    expect(await admin(`SELECT id FROM "CallAlarm" WHERE "callId" = $1`, [sent.id])).toEqual([])
    expect(await saidTo('caller', sent.id)).not.toHaveProperty('phones')
    // No phone can ring at all: the office's pages do not wait.
    expect(await noPhoneOf(sent.id)).toBe(true)
    expect(await ok('manager', 'GET', '/production/calls/phones')).toMatchObject({ ready: false })
  })
})

describe('many phones, and a push service that fails', () => {
  const APPLE = 24
  const GOOGLE = 8
  const crowd = Array.from({ length: APPLE + GOOGLE }, (_, index) => ({ owner: index < APPLE ? `apple-${index}` : `google-${index}`, worker: newId(), phone: newId() }))
  const apple = crowd.slice(0, APPLE).map((one) => one.owner)
  const google = crowd.slice(APPLE).map((one) => one.owner)
  const HURT = ['Someone is hurt']
  const phoneOf = (owner: string) => phones.get(endpointOf[owner]!)!
  const every = (change: (phone: { answer: number; hangs?: boolean }) => void, owners: readonly string[]) => owners.forEach((owner) => change(phoneOf(owner)))
  const rangOnes = () => Object.keys(rangSince()).sort()
  const hurt = async () => {
    rangSince()
    const sent = await send('caller', SAFETY_CODE)
    await work()
    return { id: sent.id as string, rang: rangOnes() }
  }
  const said: Json[] = []
  const next = async (callId: string) => Number((await admin(`SELECT extract(epoch FROM ("nextRoundAt" - now()))::float8 AS s FROM "CallAlarm" WHERE "callId" = $1`, [callId]))[0]!.s)
  const atWork = (people: readonly { worker: string; phone: string }[]) =>
    Promise.all(people.map((one) => admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '2 hours', now() + interval '8 hours')`, [newId(), A.tenant, A.siteA1, one.phone, one.worker, randomBytes(32).toString('hex')])))
  const goHome = (people: readonly { worker: string }[]) => admin(`UPDATE "FloorSession" SET "endedAt" = now(), "endReason" = 'SIGNED_OUT' WHERE "workerId" = ANY($1::uuid[]) AND "endedAt" IS NULL`, [people.map((one) => one.worker)])

  // A hall of first aiders, each with a phone of their own: twenty-four of one maker, whose push service is asked first, and eight of the other.
  beforeAll(async () => {
    usePush(push)
    const [like] = await admin<{ employeeId: string }>('SELECT "employeeId" FROM "Worker" WHERE id = $1', [P.aider.worker])
    for (const [index, one] of crowd.entries()) {
      const employeeId = newId()
      const code = `C-${index}-${run}`
      await replica(`INSERT INTO "Employee" SELECT (jsonb_populate_record(e, jsonb_build_object('id', $2::text, 'employeeCode', $3::text, 'userId', null))).* FROM "Employee" e WHERE e.id = $1`, [like!.employeeId, employeeId, code])
      await replica(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale, "employeeCode", "employeeId", status) VALUES ($1, $2, $3, $4, $5, 'en', $6, $7, 'ACTIVE')`, [one.worker, A.tenant, A.companyA, A.siteA1, `Seed ${one.owner}`, code, employeeId])
      await replica(`INSERT INTO "SafetyAppointment" (id, "tenantId", "companyId", "siteId", role, "employeeId", "fromDate") VALUES ($1, $2, $3, $4, 'FIRST_AID', $5, current_date - 30)`, [newId(), A.tenant, A.companyA, A.siteA1, employeeId])
      await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`, [one.phone, A.tenant, A.companyA, A.siteA1, one.worker, `${one.owner} phone`])
      SESSIONS[one.owner] = floorAt(one.phone, one.worker, WORKS)
      const own = newPhone(one.owner, index < APPLE ? 'https://web.push.apple.com' : undefined)
      await ok(one.owner, 'POST', '/production/calls/phone/on', { ...own, test: false })
      endpointOf[one.owner] = own.endpoint
    }
  }, 120_000)
  beforeEach(async () => {
    // Only this hall: nobody of the cases before has a phone at work, but who calls.
    await signOut('SIGNED_OUT', 'red', 'line', 'inspector', 'aider')
    await goHome(crowd)
    await atWork(crowd)
    for (const phone of phones.values()) Object.assign(phone, { answer: phone.answer === 410 ? 410 : 201, hangs: false })
    said.length = 0
    silent.error = ((what: Json, words: string) => void said.push({ ...what, words })) as never
    rangSince()
  })
  afterEach(() => {
    silent.error = () => undefined
  })

  it('one push service is down: the phones of the other one ring in every round, none of them is refused for it', async () => {
    every((phone) => (phone.answer = 503), apple)
    const { id, rang } = await hurt()
    expect(rang).toEqual(google.toSorted())
    for (let round = 0; round < 4; round++) {
      await older(id, 11)
      await tick(0)
      expect(rangOnes(), `round ${round + 2}`).toEqual(google.toSorted())
    }
    // Somebody has it, so it is no lost ring; the others go on by themselves.
    expect(said).toEqual([])
    expect((await saidTo('caller', id))!.phones).toMatchObject({ sent: GOOGLE, nobody: false })
    expect(await admin(`SELECT "circuitFailureThreshold" AS never FROM "IntegrationAccount" WHERE code = 'web-push-alarm' AND "tenantId" = $1`, [A.tenant])).toEqual([{ never: 1_000_000 }])
  })

  it('after an outage of everything the first good round rings every phone, not one or eleven', async () => {
    every((phone) => (phone.answer = 503), crowd.map((one) => one.owner))
    const { id, rang } = await hurt()
    expect(rang).toEqual([])
    for (let round = 0; round < 3; round++) {
      await older(id, 21)
      await tick(0)
    }
    expect(said).toHaveLength(4)
    every((phone) => (phone.answer = 201), crowd.map((one) => one.owner))
    rangSince()
    await older(id, 21)
    await tick(0)
    expect(rangOnes()).toEqual(crowd.map((one) => one.owner).toSorted())
  })

  it('a push service that never answers keeps the phones of the other one not waiting: they ring at once', async () => {
    every((phone) => (phone.hangs = true), apple)
    rangSince()
    await send('caller', SAFETY_CODE)
    const began = Date.now()
    const round = work()
    await expect.poll(() => google.filter((owner) => phoneOf(owner).got.length > 0).length, { timeout: 3_000, interval: 50 }).toBe(GOOGLE)
    expect(Date.now() - began).toBeLessThan(3_000)
    await round
    expect(rangOnes()).toEqual(google.toSorted())
  }, 40_000)

  it('one phone fails while the others ring: it is tried again by itself after 5, 10 and 20 seconds, in the slow rhythm too, and nobody else rings twice', async () => {
    const [one] = google
    const { id } = await hurt()
    // Eleven minutes: from now on everybody rings every two minutes only.
    await older(id, 660)
    phoneOf(one!).answer = 503
    await tick(0)
    expect(rangOnes()).toHaveLength(APPLE + GOOGLE - 1)
    for (const [wait, most] of [[5, 8], [10, 18], [20, 18]] as const) {
      expect(await next(id)).toBeLessThanOrEqual(wait - 2)
      await older(id, wait)
      await tick(0)
      expect(rangSince()).toEqual({})
      expect(await next(id)).toBeLessThanOrEqual(most)
    }
    phoneOf(one!).answer = 201
    await older(id, 20)
    await tick(0)
    expect(rangSince()).toEqual({ [one!]: HURT })
    // Then the others, when it is their turn.
    expect(await next(id)).toBeGreaterThan(55)
    expect(said).toEqual([])
    await older(id, 65)
    await tick(0)
    expect(rangOnes()).toHaveLength(APPLE + GOOGLE - 1)
  })

  it('a computer of the office took it and no phone of the floor did: that is no ring that anybody heard', async () => {
    // (The manager has other devices from the cases before.)
    const office = newPhone('computer')
    await ok('manager', 'POST', '/notifications/push/devices', { label: 'Computer in the office', ...office })
    endpointOf.computer = office.endpoint
    every((phone) => (phone.answer = 503), crowd.map((one) => one.owner))
    const sent = await send('caller', SAFETY_CODE)
    await work({ bell: true })
    const word = phoneOf('computer').got[0]!.message.shown as string
    await app.inject({ method: 'POST', url: '/production/calls/phone/shown', payload: { shown: word } })
    expect((await saidTo('caller', sent.id))!.phones).toEqual({ sent: 0, shown: 0, office: 1, nobody: false })
    // The next round: the computer takes it once more.
    await older(sent.id, 660)
    rangSince()
    said.length = 0
    await tick(0)
    const rang = rangSince()
    expect(rang.computer).toEqual(HURT)
    expect(crowd.filter((one) => rang[one.owner])).toEqual([])
    expect(said).toMatchObject([{ callId: sent.id, phones: APPLE + GOOGLE, words: 'a ring of a call for help reached no phone' }])
    expect(await next(sent.id)).toBeLessThanOrEqual(18)
  })

  it('who rang once and went home does not count: in an outage the caller reads that no phone was reached, and the tries slow down to 20 seconds', async () => {
    const { id } = await hurt()
    await goHome(crowd.slice(1))
    phoneOf(apple[0]!).answer = 503
    await older(id, 11)
    await tick(0)
    await older(id, 11)
    await tick(0)
    expect((await saidTo('caller', id))!.phones).toMatchObject({ sent: 0, nobody: true })
    expect(said.at(-1)).toMatchObject({ callId: id, phones: 1 })
    // Late: the rhythm is slow by now, the tries are not.
    await older(id, 660)
    await tick(0)
    await older(id, 20)
    await tick(0)
    expect(await next(id)).toBeGreaterThan(12)
    expect(await next(id)).toBeLessThanOrEqual(18)
  })

  it('everybody is called anew while somebody is on the way, and that ring is lost: it is said and tried again; once it is out it is quiet', async () => {
    const [comer, ...others] = google
    const { id } = await hurt()
    await queued(comer!, 'ON_THE_WAY', id)
    await work()
    await older(id, 125)
    every((phone) => (phone.answer = 503), crowd.map((one) => one.owner))
    await clockOfCalls()
    rangSince()
    expect(said.at(-1)).toMatchObject({ callId: id, words: 'a ring of a call for help reached no phone' })
    expect(await next(id)).toBeLessThanOrEqual(3)
    every((phone) => (phone.answer = 201), crowd.map((one) => one.owner))
    await older(id, 5)
    await tick(0)
    const rang = rangSince()
    for (const owner of others) expect(rang[owner], owner).toEqual(HURT)
    expect(await admin(`SELECT "nextRoundAt" AS next, "endReason"::text AS why FROM "CallAlarm" WHERE "callId" = $1`, [id])).toEqual([{ next: null, why: 'COMING' }])
    await older(id, 30)
    await tick(0)
    expect(rangSince()).toEqual({})
  })

  it('a try for one phone never swallows a new press: tapped before it and here after it, every phone rings at once, and quickly from then on', async () => {
    const { id } = await hurt()
    phoneOf(google[0]!).answer = 503
    await older(id, 660)
    await tick(0)
    await older(id, 20)
    rangSince()
    await tick(0)
    expect(rangSince()).toEqual({})
    // The tap was a second before that try; its way to the office took longer.
    await replica(`UPDATE "HelpCall" SET "pressedAgainAt" = (SELECT "lastRoundAt" FROM "CallAlarm" WHERE "callId" = $1) - interval '1 second' WHERE id = $1`, [id])
    await work({ again: id })
    expect(rangOnes()).toHaveLength(APPLE + GOOGLE - 1)
    expect(await next(id)).toBeLessThanOrEqual(8)
    // Once: the same press is no news at the next look.
    await tick(0)
    expect(rangSince()).toEqual({})
    phoneOf(google[0]!).answer = 201
    await older(id, 11)
    await tick(0)
    expect(rangOnes()).toHaveLength(APPLE + GOOGLE)
  })

  it.each([
    ['before the ring for everybody that was lost, while its next try still waits', 'endedAt', 503],
    ['before the try that reached them', 'lastRoundAt', 201],
  ] as const)('"I am here", tapped %s, and here after it: the phones are told, and nothing waits any more', async (_, moment, answer) => {
    const comer = crowd[APPLE]!
    const { id } = await hurt()
    await queued(comer.owner, 'ON_THE_WAY', id)
    await work()
    await older(id, 125)
    every((phone) => (phone.answer = 503), crowd.map((one) => one.owner))
    await clockOfCalls()
    await older(id, 5)
    every((phone) => (phone.answer = answer), crowd.map((one) => one.owner))
    await tick(0)
    every((phone) => (phone.answer = 201), crowd.map((one) => one.owner))
    await replica(`UPDATE "HelpCallComer" SET "hereAt" = (SELECT "${moment}" FROM "CallAlarm" WHERE "callId" = $1) - interval '1 second' WHERE "callId" = $1`, [id])
    rangSince()
    await work({ again: id })
    const told = rangSince()
    expect(told[comer.owner]).toBeUndefined()
    for (const one of crowd.filter((one) => one !== comer)) expect(told[one.owner], one.owner).toEqual(['Someone is there'])
    expect(await admin(`SELECT "nextRoundAt" AS next FROM "CallAlarm" WHERE "callId" = $1`, [id])).toEqual([{ next: null }])
    await older(id, 30)
    await tick(0)
    expect(rangSince()).toEqual({})
  })

  it('the answers cannot be written down: the call still rings again within seconds', async () => {
    const { id } = await hurt()
    await older(id, 660)
    await admin(`CREATE FUNCTION test_no_answers() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the answers cannot be written'; END $$`)
    await admin(`CREATE TRIGGER test_no_answers BEFORE UPDATE OF "lastSentAt" ON "PhoneAlarm" FOR EACH ROW EXECUTE FUNCTION test_no_answers()`)
    try {
      every((phone) => (phone.answer = 503), apple)
      // The ring of the helpers, and the own phone of who called.
      expect(await tick(0)).toMatchObject({ failed: 2 })
      expect(phones.get(endpointOf.caller!)!.got.map((one) => one.message.title)).toEqual(['Nobody has answered yet'])
      expect(rangOnes()).toEqual(google.toSorted())
      expect(await next(id)).toBeLessThanOrEqual(18)
    } finally {
      await admin('DROP TRIGGER test_no_answers ON "PhoneAlarm"')
      await admin('DROP FUNCTION test_no_answers()')
    }
    every((phone) => (phone.answer = 201), apple)
    await older(id, 18)
    await tick(0)
    expect(phones.get(endpointOf.caller!)!.got).toEqual([])
    expect(rangOnes()).toEqual(expect.arrayContaining(apple))
  })

  it('the way to the phones breaks between the claim and the answers: within 20 seconds it rings again', async () => {
    const { id } = await hurt()
    await older(id, 660)
    // As a server that was switched off in the middle: claimed, and nothing after it.
    await ringAgain({ database: h.database, log: silent, clock, runtime: createPushRuntime({ vapid: push.vapid, transport: { send: () => new Promise(() => undefined) } }), wait: false })
    expect(rangSince()).toEqual({})
    expect(await next(id)).toBeLessThanOrEqual(18)
    await older(id, 18)
    await tick(0)
    expect(rangOnes()).toHaveLength(APPLE + GOOGLE)
  })
})
