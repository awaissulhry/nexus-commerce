import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import type { Clock } from '@nexus/factory-domain/core/time'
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
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { runCallEscalation } from '../calls/escalation'
import { applyBasketSignal } from './queued'
import { missingTodayOf } from './team-day-read'

/**
 * owb-fl-lm4 (S5 LM round) — the team leader's Team card writes and the office's line of them, on the local stack with the app's
 * real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security and the
 * …_floor_team_day guards are real) and the factory-db seeds up to the line's signals (plant A1: team L1-A on line L1, its lead E2
 * behind A1's team leader sign-in; the three team ask types on A1 and B1). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/baskets/team-day`.
 *
 *   People missing today   POST /production/baskets/team/missing: 0..9 (10 → 400), one row per team and day, the last tap stands;
 *                          the team read shows it in place of the counted number (`missingSet`); a resent tap changes nothing;
 *                          the offline queue takes it; a worker who leads no team → 409 NO_TEAM; not a leader → 403
 *   Ask the office         POST /production/baskets/team/ask: ONE help call of the team ask type at a station of the team's
 *                          line, naming the team; a second while it is open → 409 "The office is told."; never escalated; never a
 *                          tile of a station's help screen, nor sendable from it
 *   The office             GET /production/baskets/team-asks (production.calls.view): the open asks, team · kind · when, Done only
 *                          for production.calls.answer; Done (today's POST /production/calls/:callId/solve) frees the leader's
 *                          button
 * Walls: another company's office person reads none of A1's asks (another brand's team = unknown); the floor writes only its own
 * team at its own site (the team comes from the sign-in, never from the body).
 */

let h: Harness
let app: FastifyInstance

const ns = 'team-day'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  lineL1: idOf('site:A1:line:L1'),
  teamA: idOf('people:team:A1:L1-A'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  leadTablet: newId(),
  operatorTablet: newId(),
}

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan']),
  // floor.lead given, but the operator leads no team.
  noTeam: floorAt(A.operatorTablet, A.operator, ['floor.work', 'floor.lead', 'production.scan']),
  worker: floorAt(A.operatorTablet, A.operator, ['floor.work', 'production.scan']),
  manager: office([grant(['production.calls.view', 'production.calls.answer', 'production.calls.manage'])]),
  viewer: office([grant(['production.calls.view'])]),
  companyB: office([grant(['production.calls.view', 'production.calls.answer'], [A.companyB])]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `tdm-${run}-${++keys}`
let cid = 0
const clientId = () => `evt-${run}-${String(++cid).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = freshKey()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** The refusal of an error answer (`{ error: { code, message, issues } }`): its `refusal/<CODE>` path. */
const refusalOf = (body: Json): string | undefined => (body.error?.issues as { path: string }[] | undefined)?.find((issue) => issue.path.startsWith('refusal/'))?.path
const at = (date: Date): Clock => ({ now: () => date }) as Clock
const quiet = { info() {}, warn() {}, error() {} } as never

beforeAll(async () => {
  h = await startHarness('team_day')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // Two tablets at no station: the leader's ask goes to the first active station of the team's line (L1).
  for (const [id, name] of [[A.leadTablet, 'Leader tablet'], [A.operatorTablet, 'Operator tablet']] as const) {
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', $5, 'TABLET', 'ACTIVE', now())`, [id, A.tenant, A.companyA, A.siteA1, name])
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('People missing today (floor.lead)', () => {
  it('REFUSED: not a leader (403), a worker who leads no team (409 NO_TEAM), 10 or -1 (400)', async () => {
    expect((await call('worker', 'POST', '/production/baskets/team/missing', { missing: 1, clientEventId: clientId() })).statusCode).toBe(403)
    const none = await call('noTeam', 'POST', '/production/baskets/team/missing', { missing: 1, clientEventId: clientId() })
    expect(none.statusCode).toBe(409)
    expect(refusalOf(none.json())).toBe('refusal/NO_TEAM')
    expect((await call('lead', 'POST', '/production/baskets/team/missing', { missing: 10, clientEventId: clientId() })).statusCode).toBe(400)
    expect((await call('lead', 'POST', '/production/baskets/team/missing', { missing: -1, clientEventId: clientId() })).statusCode).toBe(400)
    // The team comes from the sign-in, never from the body.
    expect((await call('lead', 'POST', '/production/baskets/team/missing', { missing: 1, teamId: newId(), clientEventId: clientId() })).statusCode).toBe(400)
  })

  it('sets the number of today: one row per team and day, the last tap stands; the team read shows it instead of the counted one', async () => {
    const before = await ok('lead', 'GET', '/production/baskets/team')
    expect(before).toMatchObject({ team: { id: A.teamA }, missingSet: false, ask: null })
    const first = await ok('lead', 'POST', '/production/baskets/team/missing', { missing: 2, clientEventId: clientId() })
    expect(first).toMatchObject({ teamId: A.teamA, missing: 2, missingSet: true, replayed: false })
    const second = await ok('lead', 'POST', '/production/baskets/team/missing', { missing: 3, clientEventId: clientId() })
    expect(second).toMatchObject({ missing: 3, day: first.day })
    const rows = await admin('SELECT missing, version, "deviceId"::text AS device, day::text AS day FROM "TeamDayMissing" WHERE "teamId" = $1', [A.teamA])
    expect(rows).toEqual([{ missing: 3, version: 2, device: A.leadTablet, day: first.day }])
    expect(await ok('lead', 'GET', '/production/baskets/team')).toMatchObject({ missing: 3, missingSet: true })
    // The reader S3's Teams board calls.
    const read = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => missingTodayOf(client, [A.teamA, newId()], first.day))
    expect([...read.entries()]).toEqual([[A.teamA, 3]])
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE action = 'production.setTeamMissing' AND "recordType" = 'TeamDayMissing' ORDER BY at DESC LIMIT 1`)
    expect(audit[0]!.after).toMatchObject({ teamId: A.teamA, missing: 3, deviceId: A.leadTablet })
  })

  it('a resent tap changes nothing; the offline queue takes a tap and answers its resend as a duplicate', async () => {
    const event = clientId()
    const key = freshKey()
    const once = await call('lead', 'POST', '/production/baskets/team/missing', { missing: 0, clientEventId: event }, key)
    expect(once.statusCode).toBe(200)
    const again = await call('lead', 'POST', '/production/baskets/team/missing', { missing: 0, clientEventId: event }, key)
    expect(again.json()).toMatchObject({ missing: 0, replayed: true })
    const caller = callerFor(h.database, { ...(SESSIONS.lead as SessionContext), requestId: `tdm-${run}` } as RequestContext)
    const queued = clientId()
    expect(await applyBasketSignal(caller, { kind: 'production.team.missing', clientEventId: queued, payload: { missing: 4 } }, `${A.leadTablet}.${queued}`)).toMatchObject({ status: 'accepted', result: { type: 'TeamDayMissing' } })
    expect((await applyBasketSignal(caller, { kind: 'production.team.missing', clientEventId: queued, payload: { missing: 4 } }, `${A.leadTablet}.${queued}`)).status).toBe('duplicate')
    expect((await ok('lead', 'GET', '/production/baskets/team')).missing).toBe(4)
  })
})

describe('Ask the office for help (floor.lead) and the office line', () => {
  let callId: string

  it('REFUSED: not a leader (403), a kind not offered (400), a worker who leads no team (409 NO_TEAM)', async () => {
    expect((await call('worker', 'POST', '/production/baskets/team/ask', { kind: 'PEOPLE', clientEventId: clientId() })).statusCode).toBe(403)
    expect((await call('lead', 'POST', '/production/baskets/team/ask', { kind: 'SALES', clientEventId: clientId() })).statusCode).toBe(400)
    expect(refusalOf((await call('noTeam', 'POST', '/production/baskets/team/ask', { kind: 'PEOPLE', clientEventId: clientId() })).json())).toBe('refusal/NO_TEAM')
  })

  it('sends ONE help call of the team ask type at a station of the team line, naming the team; the team read says it is open', async () => {
    const answer = await ok('lead', 'POST', '/production/baskets/team/ask', { kind: 'PEOPLE', clientEventId: clientId() }, 201)
    expect(answer).toMatchObject({ ask: { kind: 'PEOPLE' }, replayed: false })
    callId = answer.ask.callId
    const row = (await admin(`SELECT c."teamId"::text AS team, c.status::text AS status, t.code, s."lineId"::text AS line, c."lineId"::text AS "callLine" FROM "HelpCall" c JOIN "HelpCallType" t ON t.id = c."typeId" JOIN "Station" s ON s.id = c."stationId" WHERE c.id = $1`, [callId]))[0]
    expect(row).toEqual({ team: A.teamA, status: 'SENT', code: 'TEAM_PEOPLE', line: A.lineL1, callLine: A.lineL1 })
    expect((await ok('lead', 'GET', '/production/baskets/team')).ask).toMatchObject({ kind: 'PEOPLE', at: answer.ask.at })
    expect((await admin(`SELECT type FROM "OutboxEvent" WHERE subject = $1`, [callId])).map((event) => event.type)).toContain('help_call.raised')
  })

  it('a second ask while one is open → 409 "The office is told." (any of the three kinds)', async () => {
    const second = await call('lead', 'POST', '/production/baskets/team/ask', { kind: 'LESS', clientEventId: clientId() })
    expect(second.statusCode).toBe(409)
    expect(refusalOf(second.json())).toBe('refusal/ASK_OPEN')
    expect(second.json().error.message).toBe('The office is told.')
  })

  it('never escalates, whatever minutes its type names; never a tile of a station help screen, nor sent from it', async () => {
    await admin(`UPDATE "HelpCallType" SET "escalateAfterMinutes" = 10 WHERE "siteId" = $1 AND code = 'TEAM_PEOPLE'`, [A.siteA1])
    await runCallEscalation({ database: h.database, log: quiet, clock: at(new Date(Date.now() + 30 * 60_000)) })
    expect((await admin('SELECT "escalatedAt" FROM "HelpCall" WHERE id = $1', [callId]))[0]).toEqual({ escalatedAt: null })
    await admin(`UPDATE "HelpCallType" SET "escalateAfterMinutes" = NULL WHERE "siteId" = $1 AND code = 'TEAM_PEOPLE'`, [A.siteA1])
    const station = await ok('lead', 'GET', '/production/calls/station')
    expect(station.tiles.map((tile: Json) => tile.type.code).filter((code: string) => code.startsWith('TEAM_') && code !== 'TEAM_LEADER')).toEqual([])
    const type = (await admin<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'TEAM_LESS_WORK'`, [A.siteA1]))[0]!.id
    const direct = await call('lead', 'POST', '/production/calls/station', { typeId: type, stationId: (await admin<{ id: string }>(`SELECT id FROM "Station" WHERE "siteId" = $1 AND "lineId" = $2 ORDER BY code LIMIT 1`, [A.siteA1, A.lineL1]))[0]!.id, clientEventId: clientId() })
    expect(direct.statusCode).toBe(409)
    expect(refusalOf(direct.json())).toBe('refusal/NOT_A_STATION_CALL')
  })

  it('the office reads the open asks: team · kind · when; Done only with production.calls.answer; another company reads none', async () => {
    const manager = await ok('manager', 'GET', `/production/baskets/team-asks?siteId=${A.siteA1}`)
    expect(manager.asks).toHaveLength(1)
    expect(manager.asks[0]).toMatchObject({ callId, siteId: A.siteA1, team: { id: A.teamA, name: 'Line 1 team' }, kind: 'PEOPLE', canDone: true })
    expect(manager.asks[0].by === null || typeof manager.asks[0].by === 'string').toBe(true)
    expect((await ok('viewer', 'GET', '/production/baskets/team-asks')).asks[0]).toMatchObject({ callId, canDone: false })
    expect((await ok('companyB', 'GET', '/production/baskets/team-asks')).asks).toEqual([])
    expect((await ok('companyB', 'GET', `/production/baskets/team-asks?siteId=${A.siteA1}`)).asks).toEqual([])
    expect((await call('lead', 'GET', '/production/baskets/team-asks')).statusCode).toBe(403)
  })

  it('Done (today’s solve) closes the ask: the leader may ask again', async () => {
    expect((await call('viewer', 'POST', `/production/calls/${callId}/solve`, {})).statusCode).toBe(403)
    await ok('manager', 'POST', `/production/calls/${callId}/solve`, {})
    expect((await ok('manager', 'GET', '/production/baskets/team-asks')).asks).toEqual([])
    expect((await ok('lead', 'GET', '/production/baskets/team')).ask).toBeNull()
    const caller = callerFor(h.database, { ...(SESSIONS.lead as SessionContext), requestId: `tdm-ask-${run}` } as RequestContext)
    const queued = clientId()
    const again = await applyBasketSignal(caller, { kind: 'production.team.ask', clientEventId: queued, payload: { kind: 'TEAM' } }, `${A.leadTablet}.${queued}`)
    expect(again).toMatchObject({ status: 'accepted', result: { type: 'HelpCall' } })
    expect((await ok('lead', 'GET', '/production/baskets/team')).ask).toMatchObject({ kind: 'TEAM' })
  })
})
