import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPeople } from '../../../../../../packages/factory-db/seed/people'
import { seed as seedPlant } from '../../../../../../packages/factory-db/seed/plant'
import { seed as seedSafety } from '../../../../../../packages/factory-db/seed/safety'
import { seed as seedHealth } from '../../../../../../packages/factory-db/seed/health'
import { seed as seedPlantCare } from '../../../../../../packages/factory-db/seed/plantcare'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import type { FilesRuntime } from '../../../platform/files/service'
import { ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { removeHurtCallFiles } from '../../../platform/privacy/requests/purge'
import { retentionTypeOf } from '../../../platform/privacy/retention/rules/index'
import { hurtReports } from '../../insights/sources/hurt-reports'
import { opensHealthOfCall, readsHealthOfCall } from './call-health'
import { hurtCallClosed } from './hurt-calls'
import { INCIDENT_RULES } from './notices'

/**
 * From the call for a hurt person to the accident's report, on the local stack with the app's real routes and a throwaway PostgreSQL 17
 * (row-level security and the guards are real): a solved call waits until a report is made of it, a report names it, or somebody says why
 * there is none, each with its way back; the bells; who reads the health in it; and its health erased after its term. Every name is made up.
 */

let h: Harness
let database: Harness['database']
let app: FastifyInstance

const NS = 'hurt-calls'
const idOf = (key: string): string => seedUuid(NS, key)
const T = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  tablet: idOf('device:A1:cutting'),
  cutStation: idOf('site:A1:station:CUT-01'),
  otherTablet: newId(),
}
const OFFICER_ID = newId()
const HR_ID = newId()
const VIEWER_ID = newId()
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies, sites, parties: 'all' })
const floor = (workerId: string, deviceId: string): SessionContext => ({ audience: 'floor', tenantId: T.tenant, actorId: workerId, siteId: T.siteA1, deviceId, grants: [grant(['floor.work'], [T.companyA], [T.siteA1])] })
const OFFICER: Permission[] = ['safety.incidents.view', 'safety.incidents.report', 'safety.incidents.manage', 'safety.incidents.people', 'plant.view', 'plant.report', 'files.read', 'files.upload']
const SESSIONS: Record<string, SessionContext> = {
  officer: { audience: 'office', tenantId: T.tenant, actorId: OFFICER_ID, grants: [grant(OFFICER)] },
  hr: { audience: 'office', tenantId: T.tenant, actorId: HR_ID, grants: [grant(['safety.incidents.view', 'safety.incidents.report', 'safety.incidents.people'])] },
  viewer: { audience: 'office', tenantId: T.tenant, actorId: VIEWER_ID, grants: [grant(['safety.incidents.view', 'safety.incidents.report', 'files.read', 'files.upload'])] },
  companyB: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(OFFICER, [T.companyB])] },
  sales: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['quotes.view', 'files.read'])] },
  tablet: floor(T.operator, T.tablet),
  other: floor(T.lead, T.otherTablet),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const run = randomBytes(4).toString('hex')
let keys = 0
const fresh = () => `t-${run}-${++keys}`
const call_ = (session: string, method: Method, url: string, payload?: unknown, key: string = fresh()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call_(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<string[]> {
  const response = await call_(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json().error.issues ?? []).map((issue: Json) => String(issue.path))
}
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

beforeAll(async () => {
  h = await startHarness('hurt_calls')
  database = h.database
  await seedCore({ db: database, namespace: NS })
  await seedAuth({ db: database, namespace: NS })
  await seedRoles({ db: database, namespace: NS })
  await seedFiles({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  await seedPeople({ db: database, namespace: NS })
  await seedPlant({ db: database, namespace: NS })
  await seedSafety({ db: database, namespace: NS })
  await seedHealth({ db: database, namespace: NS })
  await seedPlantCare({ db: database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T.tenant])
  for (const [id, name] of [[OFFICER_ID, 'Made-up Officer'], [HR_ID, 'Made-up HR'], [VIEWER_ID, 'Made-up Viewer']] as const) {
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, T.tenant, `${id}@example.test`, name])
  }
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'Made-up other tablet', 'TABLET', 'ACTIVE', now())`, [T.otherTablet, T.tenant, T.companyA, T.siteA1])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)


let TYPE: string
let OTHER_TYPE: string
/** A call as the floor leaves it (the times lie in the past: written past the triggers, test data only). */
async function callOf(over: { status?: string; hours?: number; note?: string | null; elsewhere?: string | null; type?: string } = {}): Promise<string> {
  const id = newId()
  const status = over.status ?? 'SOLVED'
  const sent = new Date(Date.now() - (over.hours ?? 2) * 3_600_000)
  const closed = new Date(sent.getTime() + 600_000).toISOString()
  await admin(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "standsElsewhere", place, "perPerson", "workerId", "employeeId", note, status, "sentAt", "solvedAt", "solvedById", "resolutionNote", "updatedAt")
    VALUES ('${id}', '${T.tenant}', '${T.siteA1}', '${over.type ?? TYPE}', '${T.cutStation}', ${over.elsewhere !== undefined}, ${over.elsewhere ? `'${over.elsewhere}'` : 'NULL'}, true, '${T.operator}', '${EMPLOYEE}', ${over.note === null ? 'NULL' : `'${over.note ?? 'Made-up cut on the hand'}'`},
      '${status}', '${sent.toISOString()}', ${status === 'SOLVED' ? `'${closed}'` : 'NULL'}, ${status === 'SOLVED' ? `'${OFFICER_ID}'` : 'NULL'}, ${status === 'SOLVED' ? `'Made-up answer'` : 'NULL'}, now());
  END $$`)
  return id
}
let EMPLOYEE: string
/** The one open call of this person (a person has one at a time), sent long ago. */
let OPEN: string
const waiting = async (session = 'officer'): Promise<Json[]> => (await ok(session, 'GET', '/safety/incidents/calls')).calls
const waits = async (id: string) => (await waiting()).some((call) => call.id === id)
const bells = async (id: string) => admin(`SELECT "timerKey" AS key, status::text AS status FROM "DueTimer" WHERE "recordType" = 'HelpCall' AND "recordId" = $1 ORDER BY "fireAt"`, [id])
const pending = async (id: string) => (await bells(id)).filter((bell) => bell.status === 'PENDING').map((bell) => bell.key)
const system = () => callerFor(database, systemContext(T.tenant, newId()))

beforeAll(async () => {
  EMPLOYEE = (await admin<{ employeeId: string }>(`SELECT "employeeId" FROM "Worker" WHERE id = $1`, [T.operator]))[0]!.employeeId
  TYPE = newId()
  OTHER_TYPE = newId()
  for (const [id, code, kind] of [[TYPE, 'SAFETY', 'OTHER'], [OTHER_TYPE, 'SEED_MACHINE', 'MACHINE']] as const) {
    await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind, "escalateAfterMinutes", "sortOrder", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6::"HelpCallKind", 2, 90, now())`, [id, T.tenant, T.companyA, T.siteA1, code, kind])
  }
  OPEN = await callOf({ status: 'SENT', hours: 24 * 400 })
})

describe('a solved call for a hurt person waits for its report', () => {
  it('rings the bells once, and the list says when, where and until when: never who, never a word of the call', async () => {
    const id = await callOf()
    expect(await hurtCallClosed(system(), { callId: id })).toBe(true)
    expect(await hurtCallClosed(system(), { callId: id })).toBe(true)
    expect(await pending(id)).toEqual(['HURT_CALL_REPORT:-24h', 'HURT_CALL_REPORT:-4h', 'HURT_CALL_REPORT'])
    const call = (await waiting()).find((row) => row.id === id)!
    expect(call).toMatchObject({ station: { id: T.cutStation }, place: null, law: 'DPR 1124/1965 art. 53', callerKnown: true, canReport: true, canAnswer: true })
    expect(new Date(call.dueAt).getTime() - new Date(call.calledAt).getTime()).toBe(24 * 3_600_000)
    expect(JSON.stringify(call)).not.toMatch(/Made-up cut|Made-up answer/)
    // Who only reads the incidents sees it and has no button but the report; another company sees nothing; without the right no list.
    expect((await waiting('viewer')).find((row) => row.id === id)).toMatchObject({ canReport: true, canAnswer: false })
    expect(await waiting('companyB')).toEqual([])
    expect((await call_('sales', 'GET', '/safety/incidents/calls')).statusCode).toBe(403)
    // An open call, a call taken back and another kind of call are no report's.
    for (const other of [OPEN, await callOf({ type: OTHER_TYPE })]) {
      expect(await waits(other)).toBe(false)
      expect(await hurtCallClosed(system(), { callId: other })).toBe(false)
    }
  })

  it('the bell tells the safety people where it was, never who called', async () => {
    const id = await callOf()
    await hurtCallClosed(system(), { callId: id })
    const [timer] = await admin(`SELECT id, "dueAt" FROM "DueTimer" WHERE "recordId" = $1 AND "timerKey" = 'HURT_CALL_REPORT:-24h'`, [id])
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "DueTimer" SET status = 'FIRED', "firedAt" = now() WHERE id = '${timer!.id}'; END $$`)
    const rule = INCIDENT_RULES.find((entry) => entry.name === 'safety.hurtCallReport')!
    const drafts = await system().withClient((client) => client.$transaction((tx) => rule.drafts(ruleContext(tx, T.tenant, new Date()), { timerId: timer!.id, timerKey: 'HURT_CALL_REPORT:-24h', ruleId: null, recordType: 'HelpCall', recordId: id })))
    expect(drafts.length).toBeGreaterThan(0)
    for (const draft of drafts) expect(draft).toMatchObject({ category: 'ALERT', messageKey: 'notifications.safety.hurtCallReport', anchor: `hurt-call:${id}`, record: { type: 'HelpCall', id } })
    expect(drafts[0]!.record.label).not.toMatch(/Worker|Made-up/)
  })
})

describe('a call that was stopped as a mistake', () => {
  /** Closed as a mistake: by whom, and whether the call names who called. */
  const stopped = async (caller: string | null, by: string | null, elsewhere: string | null = null) => {
    const id = await callOf({ elsewhere })
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = "solvedAt", "cancelledById" = ${by ? `'${by}'` : 'NULL'}, "solvedAt" = NULL, "solvedById" = NULL, "resolutionNote" = NULL, "workerId" = ${caller ? `'${caller}'` : 'NULL'}${caller ? '' : ', "employeeId" = NULL'} WHERE id = '${id}';
    END $$`)
    return id
  }
  const sentenceOf = async (id: string) => {
    const { candidates } = await hurtReports({ caller: callerFor(database, { ...SESSIONS.officer!, requestId: 't-officer' }) } as never)
    const row = candidates.find((candidate) => candidate.record.id === id)
    return row ? [row.sentence.key, row.severity] : null
  }
  const bellOf = async (id: string, key = 'HURT_CALL_REPORT:-24h') => {
    await hurtCallClosed(system(), { callId: id })
    const [timer] = await admin(`SELECT id FROM "DueTimer" WHERE "recordId" = $1 AND "timerKey" = $2`, [id, key])
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "DueTimer" SET status = 'FIRED', "firedAt" = now() WHERE id = '${timer!.id}'; END $$`)
    const rule = INCIDENT_RULES.find((entry) => entry.name === 'safety.hurtCallReport')!
    return system().withClient((client) => client.$transaction((tx) => rule.drafts(ruleContext(tx, T.tenant, new Date()), { timerId: timer!.id, timerKey: key, ruleId: null, recordType: 'HelpCall', recordId: id } as never)))
  }

  it('by the caller, as far as anybody can tell: the question is whether it was one, never "make the report"; one press answers it. By somebody else than the caller: the report', async () => {
    // Who called and took it back themself: nothing is asked.
    expect(await waits(await stopped(T.operator, T.operator))).toBe(false)
    // A tablet nobody was signed in on: who stopped it stood there, and nobody can tell more.
    const nobody = await stopped(null, null)
    expect((await waiting()).find((row) => row.id === nobody)).toMatchObject({ mistake: true, callerKnown: false })
    expect(await sentenceOf(nobody)).toEqual(['HURT_REPORT.CALLED_OFF', 'MEDIUM'])
    for (const draft of await bellOf(nobody)) expect(draft.messageKey).toBe('notifications.safety.hurtCallMistake')
    const late = await bellOf(nobody, 'HURT_CALL_REPORT')
    expect([late.length > 0, ...new Set(late.map((draft) => draft.messageKey))]).toEqual([true, 'notifications.safety.hurtCallMistakeLate'])
    // Nobody is named who called, but somebody of the office or a team leader called it off: they are not the caller. The report.
    const leader = await stopped(null, T.lead)
    expect((await waiting()).find((row) => row.id === leader)).toMatchObject({ mistake: false, calledOff: true })
    expect(await sentenceOf(leader)).toEqual(['HURT_REPORT.WAITS', 'HIGH'])
    await ok('officer', 'POST', `/safety/incidents/calls/${nobody}/no-report`, { reason: 'BY_MISTAKE' })
    expect([await waits(nobody), await sentenceOf(nobody), await pending(nobody)]).toEqual([false, null, []])
    const another = await stopped(T.operator, T.lead)
    expect((await waiting()).find((row) => row.id === another)).toMatchObject({ mistake: false, calledOff: true })
    expect(await sentenceOf(another)).toEqual(['HURT_REPORT.WAITS', 'HIGH'])
    const bells = await bellOf(another)
    expect(bells.length).toBeGreaterThan(0)
    for (const draft of bells) expect(draft.messageKey).toBe('notifications.safety.hurtCallReport')
    await ok('officer', 'POST', `/safety/incidents/calls/${another}/no-report`, { reason: 'NOBODY_HURT' })
  })

  it('its place, a department, is said in the language of who reads: on the page, on Today and in the bell', async () => {
    await admin(`INSERT INTO "Department" (id, "tenantId", number, name, "shortName", tone, icon, "workCentreKind", seq, "nameI18n", "updatedAt") VALUES ($1, $2, 971, 'Taglio prova', 'Taglio pr.', 'orange', 'scissors', 'CUTTING', 971, '{"en": "Cutting test", "it": "Taglio prova"}', now())`, [newId(), T.tenant])
    const id = await callOf({ elsewhere: 'Taglio prova' })
    const reads = async (locale: string) => {
      await admin(`UPDATE "User" SET locale = $2 WHERE id = $1`, [OFFICER_ID, locale])
      const { candidates } = await hurtReports({ caller: callerFor(database, { ...SESSIONS.officer!, requestId: 't-officer' }) } as never)
      return [(await waiting()).find((row) => row.id === id)!.place, candidates.find((candidate) => candidate.record.id === id)!.record.label]
    }
    expect(await reads('it')).toEqual(['Taglio prova', 'Taglio prova'])
    expect(await reads('en')).toEqual(['Cutting test', 'Cutting test'])
    expect((await bellOf(id)).find((draft) => draft.userId === OFFICER_ID)?.record.label ?? 'Cutting test').toBe('Cutting test')
  })
})

describe('three ways on, each with its way back', () => {
  it('a report made of the call takes its time, place and who called; one of a call; taken back as a mistake the call waits again', async () => {
    const id = await callOf()
    await hurtCallClosed(system(), { callId: id })
    const calledAt = (await waiting()).find((row) => row.id === id)!.calledAt
    const body = { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: calledAt, what: 'Made-up cut at the table', helpCallId: id, callerHurt: true }
    const made = (await ok('officer', 'POST', '/safety/incidents', body, 201)).incident
    expect(await waits(id)).toBe(false)
    expect(await pending(id)).toEqual([])
    const record = (await ok('officer', 'GET', `/safety/incidents/${made.id}`)).incident
    expect(record).toMatchObject({ fromCall: { id, calledAt }, station: { id: T.cutStation }, people: { count: 1, injured: 1 } })
    expect(await admin(`SELECT "employeeId", involvement::text AS involvement FROM "IncidentPerson" WHERE "incidentId" = $1`, [made.id])).toEqual([{ employeeId: EMPLOYEE, involvement: 'INJURED' }])
    expect(await no('officer', 'POST', '/safety/incidents', body, 409)).toContain('refusal/CALL_HAS_REPORT')
    expect(await no('officer', 'POST', `/safety/incidents/calls/${id}/no-report`, { reason: 'NOBODY_HURT' }, 409)).toContain('refusal/CALL_HAS_REPORT')

    await ok('officer', 'POST', `/safety/incidents/${made.id}/cancel`, { version: record.version, reason: 'Made-up mistake' })
    expect(await waits(id)).toBe(true)
    expect((await pending(id)).length).toBeGreaterThan(0)
    await ok('officer', 'POST', '/safety/incidents', body, 201)
    expect(await waits(id)).toBe(false)
  })

  it('a call that said no place asks for one, in words', async () => {
    const id = await callOf({ elsewhere: null })
    const body = { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(2), what: 'Made-up fall', helpCallId: id }
    expect(await no('officer', 'POST', '/safety/incidents', body, 409)).toContain('refusal/WHERE_MISSING')
    const said = await callOf({ elsewhere: 'Seed yard' })
    const made = (await ok('officer', 'POST', '/safety/incidents', { ...body, helpCallId: said }, 201)).incident
    expect((await ok('officer', 'GET', `/safety/incidents/${made.id}`)).incident).toMatchObject({ place: 'Seed yard', station: null })
  })

  it('"It is this one": a report the tablet sent near that time takes the call in one press, and lets it go again', async () => {
    const id = await callOf()
    const sent = (await ok('tablet', 'POST', '/safety/floor/incidents', { kind: 'INJURY', here: true, language: 'en', people: [{ who: 'ME', involvement: 'INJURED', bodyParts: ['HAND'] }] }, 201)).incident
    const near = (await waiting()).find((row) => row.id === id)!.reports.find((report: Json) => report.id === sent.id)
    expect(near).toMatchObject({ number: sent.number, kind: 'INJURY' })
    expect((await call_('viewer', 'POST', `/safety/incidents/${sent.id}/from-call`, { version: near.version, callId: id })).statusCode).toBe(403)
    const linked = (await ok('officer', 'POST', `/safety/incidents/${sent.id}/from-call`, { version: near.version, callId: id })).incident
    expect(await waits(id)).toBe(false)
    expect(await no('officer', 'POST', `/safety/incidents/${sent.id}/from-call`, { version: linked.version, callId: await callOf() }, 409)).toContain('refusal/HAS_OTHER_CALL')
    await ok('officer', 'POST', `/safety/incidents/${sent.id}/from-call`, { version: linked.version, callId: null })
    expect(await waits(id)).toBe(true)
  })

  it('no report: one of four reasons, kept with who said it; the way back asks for one again; the bells follow', async () => {
    const id = await callOf()
    await hurtCallClosed(system(), { callId: id })
    expect((await call_('viewer', 'POST', `/safety/incidents/calls/${id}/no-report`, { reason: 'NOBODY_HURT' })).statusCode).toBe(403)
    expect((await call_('officer', 'POST', `/safety/incidents/calls/${id}/no-report`, { reason: 'Felt ill' })).statusCode).toBe(400)
    await ok('officer', 'POST', `/safety/incidents/calls/${id}/no-report`, { reason: 'NOBODY_HURT' })
    expect(await waits(id)).toBe(false)
    expect(await pending(id)).toEqual([])
    expect(await admin(`SELECT "actorId", after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'safety.noReportOfCall'`, [id])).toEqual([{ actorId: OFFICER_ID, after: { reason: 'NOBODY_HURT' } }])
    await ok('officer', 'POST', `/safety/incidents/calls/${id}/no-report/take-back`)
    expect(await waits(id)).toBe(true)
    expect((await pending(id)).length).toBeGreaterThan(0)
    expect(await no('officer', 'POST', `/safety/incidents/calls/${OPEN}/no-report`, { reason: 'BY_MISTAKE' }, 409)).toContain('refusal/CALL_OPEN')
    expect((await call_('officer', 'POST', `/safety/incidents/calls/${await callOf({ type: OTHER_TYPE })}/no-report`, { reason: 'BY_MISTAKE' })).statusCode).toBe(404)
  })
})

/** The rule that says how long such a call keeps its health; null: none in force. */
const termOf = (months: number | null) =>
  admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
    DELETE FROM "RetentionRule" WHERE "tenantId" = '${T.tenant}' AND "recordType" = 'HelpCall';
    ${months === null ? '' : `INSERT INTO "RetentionRule" (id, "tenantId", key, "recordType", "keepMonths", "thenAction", "legalReason", active, "updatedAt") VALUES (gen_random_uuid(), '${T.tenant}', 'made-up-hurt-calls', 'HelpCall', ${months}, 'ANONYMISE', 'Made-up', true, now());`}
    END $$`)

describe('the health in such a call', () => {
  const place = { companyId: T.companyA, siteId: T.siteA1 }
  const actor = (session: string) => {
    const context = SESSIONS[session] as SessionContext & { grants: Grant[]; actorId: string }
    return { audience: context.audience, tenantId: T.tenant, userId: context.actorId, grants: context.grants } as never
  }
  it('is read by everybody who hears it while it is open, then by the one who called; the safety people open it through their door', () => {
    expect(readsHealthOfCall(actor('viewer'), { typeCode: 'SAFETY', status: 'SENT' })).toBe(true)
    expect(readsHealthOfCall(actor('viewer'), { typeCode: 'SAFETY', status: 'SOLVED' })).toBe(false)
    // The safety people have one door for it, which writes down who looked: here they read as little as everybody else.
    expect(readsHealthOfCall(actor('hr'), { typeCode: 'SAFETY', status: 'SOLVED' })).toBe(false)
    expect([opensHealthOfCall(actor('hr'), place), opensHealthOfCall(actor('viewer'), place), opensHealthOfCall(actor('companyB'), place), opensHealthOfCall(actor('tablet'), place)]).toEqual([true, false, false, false])
    expect(readsHealthOfCall(actor('tablet'), { typeCode: 'SAFETY', status: 'SOLVED' })).toBe(false)
    expect(readsHealthOfCall(actor('tablet'), { typeCode: 'SAFETY', status: 'SOLVED' }, true)).toBe(true)
    expect(readsHealthOfCall(actor('viewer'), { typeCode: 'SEED_MACHINE', status: 'SOLVED' })).toBe(true)
  })

  it('goes for good after its term: who called, the words, the files; the call stays; no other call loses anything', async () => {
    const type = retentionTypeOf('HelpCall')!
    const old = await callOf({ hours: 24 * 400 })
    const recent = await callOf()
    const machine = await callOf({ hours: 24 * 400, type: OTHER_TYPE })
    // One an accident report was made of is kept with the report.
    const reported = await callOf({ hours: 24 * 400 })
    await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(24 * 400), what: 'Made-up old cut', helpCallId: reported }, 201)
    const fileId = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "storeAccountId", "storageKey", kind, "contentType", "sizeBytes", sha256, "originalName", "recordType", "recordId", visibility, "floorSiteId", status, "availableAt")
      SELECT '${fileId}', '${T.tenant}', '${T.companyA}', (SELECT id FROM "IntegrationAccount" WHERE "tenantId" = '${T.tenant}' AND provider = 'R2' LIMIT 1), 'made-up/${fileId}', 'PHOTO', 'image/jpeg', 3, repeat('a', 64), 'photo.jpg', 'HelpCall', '${old}', '{OFFICE,FLOOR}', '${T.siteA1}', 'AVAILABLE', now();
      END $$`)
    // What else names the person: the row's maker, the device and its press, the basket's work, where they went, who closed it (themself), the pause.
    const blockId = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      UPDATE "HelpCall" SET "createdById" = "workerId", "deviceId" = '${T.tablet}', "clientEventId" = 'made-up-press', "solvedById" = "workerId", "standsElsewhere" = true, place = 'Made-up hall', "callerPlace" = 'Made-up yard' WHERE id = '${old}';
      INSERT INTO "OffStandardEntry" (id, "tenantId", "companyId", "siteId", "stationId", "workerId", "employeeId", "codeId", source, "helpCallId", "workDate", "startedAt", "endedAt", status, "approvedAt", "updatedAt")
      VALUES ('${blockId}', '${T.tenant}', '${T.companyA}', '${T.siteA1}', '${T.cutStation}', '${T.operator}', '${EMPLOYEE}', gen_random_uuid(), 'HELP_CALL', '${old}', now() - interval '400 days', now() - interval '400 days', now() - interval '400 days' + interval '10 minutes', 'APPROVED', now(), now());
      END $$`)
    // One with a file on legal hold is kept whole, and is due again when the hold ends.
    const onHold = await callOf({ hours: 24 * 400 })
    const heldFile = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "storeAccountId", "storageKey", kind, "contentType", "sizeBytes", sha256, "originalName", "recordType", "recordId", visibility, "floorSiteId", status, "availableAt", "legalHold")
      SELECT '${heldFile}', "tenantId", "companyId", "storeAccountId", 'made-up/${heldFile}', kind, "contentType", "sizeBytes", sha256, "originalName", "recordType", '${onHold}', visibility, "floorSiteId", status, "availableAt", true FROM "StoredFile" WHERE id = '${fileId}';
      END $$`)
    // The person called twice, and the report is of the last call: the first one stays with it as long.
    const first = await callOf({ hours: 24 * 401 })
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "HelpCall" SET "outcomeRecordType" = 'HelpCall', "outcomeRecordId" = '${reported}' WHERE id = '${first}'; END $$`)
    // One that never arrived goes whole after the same term, whether somebody closed it or not; an answer goes with the call it answers, whatever
    // its own state says. A young one, an answer to a young call and one of another kind stay.
    const refused = { old: newId(), answer: newId(), open: newId(), answerOpen: newId(), young: newId(), openYoung: newId(), answerYoung: newId(), machine: newId(), report: newId(), reportYoung: newId(), oil: newId() }
    const refusal = (id: string, kind: string, payload: object, status: string, days: number) => `
      INSERT INTO "FloorRefusedAction" (id, "tenantId", "companyId", "siteId", "deviceId", "clientEventId", kind, "deviceSeq", code, message, fix, final, summary, payload, "workerId", "serverTime", status, "discardedAt", "discardedBy", "discardReason", "updatedAt")
      VALUES ('${id}', '${T.tenant}', '${T.companyA}', '${T.siteA1}', '${T.tablet}', '${id}', '${kind}', 1, 'MADE_UP', 'Made-up refusal', 'Ask your leader', true, '{}', '${JSON.stringify(payload)}', '${T.operator}', now() - interval '${days + 1} days', '${status}', ${status === 'OPEN' ? 'NULL, NULL, NULL' : `now() - interval '${days} days', 'OFFICE', 'Made-up reason'`}, now());`
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      ${refusal(refused.old, 'andon.call.send', { code: 'SAFETY' }, 'DISCARDED', 400)}
      ${refusal(refused.answer, 'andon.call.answer', { callId: old, step: 'SOLVE', resolutionNote: 'Made-up words' }, 'DISCARDED', 400)}
      ${refusal(refused.open, 'andon.call.send', { typeId: TYPE }, 'OPEN', 400)}
      ${refusal(refused.answerOpen, 'andon.call.answer', { callId: old, step: 'SOLVE' }, 'OPEN', 3)}
      ${refusal(refused.young, 'andon.call.send', { code: 'SAFETY' }, 'DISCARDED', 3)}
      ${refusal(refused.openYoung, 'andon.call.send', { code: 'SAFETY' }, 'OPEN', 3)}
      ${refusal(refused.answerYoung, 'andon.call.answer', { callId: recent, step: 'SOLVE' }, 'DISCARDED', 400)}
      ${refusal(refused.machine, 'andon.call.send', { typeId: OTHER_TYPE }, 'DISCARDED', 400)}
      ${refusal(refused.report, 'safety.incident.report', { kind: 'NEAR_MISS', people: [{ who: 'COLLEAGUE', outsideName: 'Made-up', involvement: 'INVOLVED' }] }, 'OPEN', 400)}
      ${refusal(refused.reportYoung, 'safety.incident.report', { kind: 'INJURY', what: 'Made-up words' }, 'DISCARDED', 3)}
      ${refusal(refused.oil, 'safety.incident.report', { kind: 'HAZARD', what: 'Made-up: oil on the floor' }, 'DISCARDED', 400)}
      END $$`)
    await termOf(12)
    const day = new Date(Date.now() - 365 * 86_400_000)
    const scope = { companyId: T.companyA, exceptCompanies: [] }
    const { result } = await command(system(), { name: 'test.sweep', input: {} }, async (tools) => {
      const due = await type.due(tools.tx as never, scope as never, { instant: day, day }, tools.now, 100)
      expect([...due.ids].sort()).toEqual([old, refused.old, refused.answer, refused.open, refused.report, refused.oil].sort())
      // Another company's rule and a rule for all companies but this one find nothing here.
      expect((await type.due(tools.tx as never, { companyId: T.companyB, exceptCompanies: [] } as never, { instant: day, day }, tools.now, 100)).total).toBe(0)
      expect((await type.due(tools.tx as never, { companyId: null, exceptCompanies: [T.companyA] } as never, { instant: day, day }, tools.now, 100)).total).toBe(0)
      tools.audit({ recordType: 'RetentionSweep', recordId: newId(), after: { due: due.total } })
      return type.apply(tools.tx, 'ANONYMISE', due.ids, tools.now)
    })
    expect(result.applied).toBe(6)
    expect((await admin<{ id: string }>(`SELECT id FROM "FloorRefusedAction" WHERE id = ANY($1::uuid[])`, [Object.values(refused)])).map((row) => row.id).sort()).toEqual([refused.answerOpen, refused.young, refused.openYoung, refused.answerYoung, refused.machine, refused.reportYoung].sort())
    // The database itself refuses every other one, whoever asks.
    for (const id of [refused.young, refused.openYoung, refused.answerYoung, refused.machine, refused.reportYoung]) await expect(admin(`DELETE FROM "FloorRefusedAction" WHERE id = $1`, [id])).rejects.toThrow(/never deleted/)
    await expect(admin(`UPDATE "HelpCall" SET "workerId" = NULL, "employeeId" = NULL, "createdById" = NULL, note = NULL, "resolutionNote" = NULL, "healthErasedAt" = now() WHERE id = $1`, [first])).rejects.toThrow(/report/)
    const read = async (id: string) => (await admin(`SELECT "workerId", "employeeId", note, "resolutionNote", "createdById", "deviceId", "clientEventId", "solvedById", place, "callerPlace", "healthErasedAt" IS NOT NULL AS erased, status::text AS status, "stationId" FROM "HelpCall" WHERE id = $1`, [id]))[0]
    expect(await read(old)).toEqual({ workerId: null, employeeId: null, note: null, resolutionNote: null, createdById: null, deviceId: null, clientEventId: null, solvedById: null, place: null, callerPlace: null, erased: true, status: 'SOLVED', stationId: T.cutStation })
    // Their pause stays as paid time and says nothing of the call. An erased call asks for no report any more.
    expect((await admin(`SELECT source::text AS source, "helpCallId", "workerId" FROM "OffStandardEntry" WHERE id = $1`, [blockId]))[0]).toEqual({ source: 'SYSTEM', helpCallId: null, workerId: T.operator })
    expect(await waits(old)).toBe(false)
    for (const id of [recent, OPEN, machine, reported, first, onHold]) expect(await read(id)).toMatchObject({ workerId: T.operator, erased: false })
    expect((await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [fileId]))[0]!.status).toBe('DELETED')
    expect((await admin(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [heldFile]))[0]!.status).toBe('AVAILABLE')
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET "legalHold" = false WHERE id = '${heldFile}'; END $$`)
    await command(system(), { name: 'test.sweep', input: {} }, async (tools) => {
      const again = await type.due(tools.tx as never, scope as never, { instant: day, day }, tools.now, 100)
      expect(again.ids).toEqual([onHold])
      tools.audit({ recordType: 'RetentionSweep', recordId: newId(), after: { due: again.total } })
      return type.apply(tools.tx, 'ANONYMISE', again.ids, tools.now)
    })

    // The hourly purge takes them out of the store, more than one page of them and however long ago; one that the store keeps back holds up no other,
    // is said, and is asked again; one that is gone is never asked again.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "storeAccountId", "storageKey", kind, "contentType", "sizeBytes", sha256, "originalName", "recordType", "recordId", visibility, "floorSiteId", status, "deletedAt")
      SELECT gen_random_uuid(), "tenantId", "companyId", "storeAccountId", 'made-up/more-' || n, kind, "contentType", "sizeBytes", sha256, "originalName", "recordType", "recordId", visibility, "floorSiteId", 'DELETED', now() - interval '90 days' FROM "StoredFile", generate_series(1, 450) n WHERE id = '${fileId}';
      END $$`)
    const asked: string[] = []
    const stuck = new Set([`made-up/${fileId}`])
    const said: unknown[] = []
    const store = { storage: { remove: async (_caller: unknown, _account: string, object: { key: string }) => { asked.push(object.key); if (stuck.has(object.key)) throw new Error('made-up: the store does not answer') } } } as unknown as FilesRuntime
    const log = { error: (what: unknown) => void said.push(what) }
    expect(await removeHurtCallFiles(system(), store, new Date(), log)).toBe(451)
    expect(asked).toHaveLength(452)
    expect(said).toHaveLength(1)
    stuck.clear()
    asked.length = 0
    expect(await removeHurtCallFiles(system(), store, new Date(), log)).toBe(1)
    expect(asked).toEqual([`made-up/${fileId}`])
    expect(await removeHurtCallFiles(system(), store, new Date(), log)).toBe(0)
  })

  it('the database erases only a closed call of this kind whose term has passed, all at once, once, and never puts it back', async () => {
    const erase = (id: string, set = '') => database.withScope({ audience: 'office', tenantId: T.tenant, actorId: OFFICER_ID } as never, (db) => (db as { $executeRawUnsafe(sql: string): Promise<number> }).$executeRawUnsafe(`UPDATE "HelpCall" SET "healthErasedAt" = now(), "workerId" = NULL, "employeeId" = NULL, note = NULL, "resolutionNote" = NULL${set} WHERE id = '${id}'`))
    await termOf(12)
    const id = await callOf({ hours: 24 * 400 })
    await expect(erase(await callOf())).rejects.toThrow(/until the term of a retention rule has passed/)
    await expect(erase(OPEN)).rejects.toThrow(/only a closed call for a hurt person/)
    await expect(erase(await callOf({ type: OTHER_TYPE }))).rejects.toThrow(/only a closed call for a hurt person/)
    await expect(erase(id, `, "stationId" = gen_random_uuid()`)).rejects.toThrow(/changes nothing else/)
    // Who closed it goes only where it is the person who called.
    await expect(erase(id, `, "solvedById" = NULL`)).rejects.toThrow(/only where it is the person who called/)
    // One with a report is kept with it; without an active rule nothing is ever erased.
    const reported = await callOf({ hours: 24 * 400 })
    await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(24 * 400), what: 'Made-up old burn', helpCallId: reported }, 201)
    await expect(erase(reported)).rejects.toThrow(/kept with the accident report/)
    await termOf(null)
    await expect(erase(id)).rejects.toThrow(/until the term of a retention rule has passed/)
    await termOf(12)
    expect(await erase(id)).toBe(1)
    await expect(erase(id)).rejects.toThrow(/once/)
    await expect(database.withScope({ audience: 'office', tenantId: T.tenant, actorId: OFFICER_ID } as never, (db) => (db as { $executeRawUnsafe(sql: string): Promise<number> }).$executeRawUnsafe(`UPDATE "HelpCall" SET note = 'Made-up again' WHERE id = '${id}'`))).rejects.toThrow(/HelpCall_health_erased|check constraint/)
    // As before: who called never changes on a call that is not erased.
    await expect(database.withScope({ audience: 'office', tenantId: T.tenant, actorId: OFFICER_ID } as never, async (db) => (db as { $executeRawUnsafe(sql: string): Promise<number> }).$executeRawUnsafe(`UPDATE "HelpCall" SET "workerId" = NULL WHERE id = '${await callOf()}'`))).rejects.toThrow(/never change/)
  })
})
