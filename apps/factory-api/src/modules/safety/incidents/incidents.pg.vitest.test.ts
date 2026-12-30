import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lockDescription } from '@nexus/factory-domain/plant/requests/lock'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { actMark } from '@nexus/factory-domain/events/act-mark'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPeople } from '../../../../../../packages/factory-db/seed/people'
import { seed as seedPlant, type PlantSeed } from '../../../../../../packages/factory-db/seed/plant'
import { seed as seedSafety, type SafetySeed } from '../../../../../../packages/factory-db/seed/safety'
import { seed as seedHealth, type HealthSeed } from '../../../../../../packages/factory-db/seed/health'
import { seed as seedPlantCare } from '../../../../../../packages/factory-db/seed/plantcare'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID, testAuthenticator, type FloorContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { applyQueued } from '../../../platform/floor-sync/kinds'
import { ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { fileStateOf, uploadBody } from '../../../platform/files/testing/office-only' // owr-f1-wall5
import { hazardOnLock } from './handlers'
import { INCIDENT_RULES } from './notices'

/**
 * Incidents, near misses and hazards (B-W2b-125; QHS-265, QHS-268, QHS-270) on the local stack with the app's real routes: a
 * throwaway PostgreSQL 17 database from the migrations (the runtime logins: row-level security and the
 * …_protected_safety_w2b_guards triggers are real, the floor's report is written in the floor scope), the factory-db seeds of
 * one tenant up to the health pages (E1's cut from A1's cutting tablet with its INSURANCE filing DUE, the press's guard hazard,
 * a closed near miss), office and floor sessions from the test authenticator. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/safety/incidents`.
 */

let h: Harness
let database: Harness['database']
let app: FastifyInstance
let plant: PlantSeed
let safety: SafetySeed
let health: HealthSeed

const NS = 'w2b125-incidents'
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
const call = (session: string, method: Method, url: string, payload?: unknown, key: string = fresh()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<string[]> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json().error.issues ?? []).map((issue: Json) => String(issue.path))
}
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
const versionOf = async (id: string): Promise<number> => (await ok('officer', 'GET', `/safety/incidents/${id}`)).incident.version

beforeAll(async () => {
  h = await startHarness('w2b125_incidents')
  database = h.database
  await seedCore({ db: database, namespace: NS })
  await seedAuth({ db: database, namespace: NS })
  await seedRoles({ db: database, namespace: NS })
  await seedFiles({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  await seedPeople({ db: database, namespace: NS })
  plant = await seedPlant({ db: database, namespace: NS })
  safety = await seedSafety({ db: database, namespace: NS })
  health = await seedHealth({ db: database, namespace: NS })
  await seedPlantCare({ db: database, namespace: NS })
  // The operator's employee record (the people seed links worker and employee).
  E1 = (await admin<{ employeeId: string }>(`SELECT "employeeId" FROM "Worker" WHERE id = $1`, [T.operator]))[0]!.employeeId
  E2 = (await admin<{ id: string }>(`SELECT id FROM "Employee" WHERE "companyId" = $1 AND "siteId" = $2 AND status = 'ACTIVE' AND id <> $3 ORDER BY id LIMIT 1`, [T.companyA, T.siteA1, E1]))[0]!.id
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

let E1: string
let E2: string
let named: Json
let anonymous: Json

describe('reporting from a tablet in three taps (QHS-265)', () => {
  it('reports an injury with the worker and the tablet, numbered from the company’s series, the person written but never read back', async () => {
    const key = fresh()
    const answer = await ok('tablet', 'POST', '/safety/floor/incidents', { kind: 'INJURY', here: true, language: 'en', people: [{ who: 'ME', involvement: 'INJURED', bodyParts: ['HAND'], bodySide: 'LEFT', nature: 'CUT', firstAidGiven: true }] }, 201, key)
    named = answer.incident
    expect(named).toMatchObject({ number: expect.stringMatching(/^INC-\d{4}-\d{4}$/), kind: 'INJURY', status: 'OPEN', anonymous: false })
    const [row] = await admin(`SELECT "reportedVia"::text AS via, "reporterAnonymous", "reportedByWorkerId", "deviceId", "stationId", what FROM "Incident" WHERE id = $1`, [named.id])
    expect(row).toEqual({ via: 'FLOOR', reporterAnonymous: false, reportedByWorkerId: T.operator, deviceId: T.tablet, stationId: T.cutStation, what: 'Someone was hurt (reported from a tablet).' })
    expect(await admin(`SELECT "employeeId", involvement::text AS involvement FROM "IncidentPerson" WHERE "incidentId" = $1`, [named.id])).toEqual([{ employeeId: E1, involvement: 'INJURED' }])
    // The audit row names the worker and the tablet, and the people only as counts.
    const [audit] = await admin(`SELECT "actorId", "deviceId", after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'safety.reportIncident'`, [named.id])
    expect(audit).toMatchObject({ actorId: T.operator, deviceId: T.tablet, after: { people: 1, injured: 1 } })
    expect(JSON.stringify(audit!.after)).not.toContain(E1)
    // The same key answers the same report.
    expect((await ok('tablet', 'POST', '/safety/floor/incidents', { kind: 'INJURY', here: true, language: 'en', people: [{ who: 'ME', involvement: 'INJURED', bodyParts: ['HAND'], bodySide: 'LEFT', nature: 'CUT', firstAidGiven: true }] }, 200, key)).incident.id).toBe(named.id)
  })

  it('sends a hazard without a name: no worker and no tablet in any row it leaves (audit, number ledger, receipt, event)', async () => {
    const key = `${T.tablet}.${newId()}`
    const sent = await call('tablet', 'POST', '/safety/floor/incidents', { kind: 'HAZARD', anonymous: true, place: 'Made-up stairs to the mezzanine' }, key)
    expect(sent.statusCode, sent.body).toBe(201)
    anonymous = sent.json().incident
    expect(anonymous).toMatchObject({ kind: 'HAZARD', anonymous: true })
    const [row] = await admin(`SELECT "reporterAnonymous", "reportedByWorkerId", "deviceId", "createdById", "reportedVia"::text AS via FROM "Incident" WHERE id = $1`, [anonymous.id])
    expect(row).toEqual({ reporterAnonymous: true, reportedByWorkerId: null, deviceId: null, createdById: null, via: 'FLOOR' })
    const audits = await admin(`SELECT "actorId", "deviceId", "requestId", "idempotencyKey", audience::text AS audience FROM "AuditLog" WHERE "recordId" = $1`, [anonymous.id])
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ actorId: SYSTEM_ACTOR_ID, deviceId: SYSTEM_ACTOR_ID, audience: 'FLOOR', idempotencyKey: expect.stringMatching(/^anon\./) })
    expect(audits[0]!.idempotencyKey).not.toContain(T.tablet)
    const sameRequest = await admin(`SELECT "actorId", "deviceId" FROM "AuditLog" WHERE "requestId" = $1`, [audits[0]!.requestId])
    expect(sameRequest.every((other) => other.actorId !== T.operator && other.deviceId !== T.tablet)).toBe(true)
    expect(await admin(`SELECT "allocatedById" FROM "NumberAllocation" WHERE "recordId" = $1`, [anonymous.id])).toEqual([{ allocatedById: SYSTEM_ACTOR_ID }])
    const receipts = await admin(`SELECT key, "actorId", "siteId" FROM "IdempotencyReceipt" WHERE scope = 'safety.reportIncident' AND key = $1`, [audits[0]!.idempotencyKey])
    expect(receipts).toEqual([{ key: audits[0]!.idempotencyKey, actorId: SYSTEM_ACTOR_ID, siteId: T.siteA1 }])
    const [event] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'incident.reported' AND subject = $1`, [anonymous.id])
    expect(event!.payload).toEqual({ incidentId: anonymous.id, number: anonymous.number, kind: 'HAZARD', reportedVia: 'FLOOR', anonymous: true, fromRequestId: null })
    // The live line carries a mark of the request a change comes from: this one's is of a number no answer gives, so it leads to no press.
    const [hint] = await admin<{ correlationId: string }>(`SELECT "correlationId" FROM "OutboxEvent" WHERE type = 'incident.reported' AND subject = $1`, [anonymous.id])
    expect(sent.headers['x-request-id']).toEqual(expect.any(String))
    expect(actMark(hint!.correlationId)).not.toBe(actMark(String(sent.headers['x-request-id'])))
    // A resend with the same key answers from the same receipt.
    expect((await ok('tablet', 'POST', '/safety/floor/incidents', { kind: 'HAZARD', anonymous: true, place: 'Made-up stairs to the mezzanine' }, 200, key)).incident.id).toBe(anonymous.id)
  })

  it('refuses an injury without a name, a report without a name that names people, and one kept in the queue', async () => {
    expect(await no('tablet', 'POST', '/safety/floor/incidents', { kind: 'INJURY', anonymous: true, here: true }, 409)).toContain('refusal/ANONYMOUS_INJURY')
    expect(await no('tablet', 'POST', '/safety/floor/incidents', { kind: 'NEAR_MISS', anonymous: true, here: true, people: [{ who: 'OUTSIDE', outsideName: 'Made-up visitor', involvement: 'INVOLVED' }] }, 409)).toContain('refusal/ANONYMOUS_NAMES_NOBODY')
    expect(await no('tablet', 'POST', '/safety/floor/incidents', { kind: 'HAZARD' }, 409)).toContain('refusal/WHERE_MISSING')
    expect(await no('tablet', 'POST', '/safety/floor/incidents', { kind: 'HAZARD', place: 'x', people: [{ who: 'ME', involvement: 'INJURED' }] }, 409)).toContain('refusal/INJURED_NOT_INJURY')
    const caller = callerFor(database, { ...(SESSIONS.tablet as FloorContext), requestId: newId() })
    const refused = await applyQueued(caller, { clientEventId: newId(), kind: 'safety.incident.report', payload: { kind: 'HAZARD', anonymous: true, place: 'x' } }, { key: `${T.tablet}.${newId()}` })
    expect(refused).toMatchObject({ status: 'refused', refusal: { code: 'ANONYMOUS_NOT_QUEUED' } })
    const queued = await applyQueued(caller, { clientEventId: newId(), kind: 'safety.incident.report', occurredAt: hoursAgo(1), payload: { kind: 'NEAR_MISS', here: true, language: 'it' } }, { key: `${T.tablet}.${newId()}` })
    expect(queued).toMatchObject({ status: 'accepted', result: { type: 'Incident' } })
  })

  it('tells the tablet "seen by safety" for its own report only, and lets it add photos within 30 minutes', async () => {
    expect((await ok('tablet', 'GET', `/safety/floor/incidents/${named.id}`)).incident).toMatchObject({ id: named.id, seenAt: null })
    expect((await call('other', 'GET', `/safety/floor/incidents/${named.id}`)).statusCode).toBe(404)
    // A report without a name is read by its id (nothing names its tablet).
    expect((await ok('other', 'GET', `/safety/floor/incidents/${anonymous.id}`)).incident.id).toBe(anonymous.id)
    const photo = { originalName: 'made-up-guard.jpg', contentType: 'image/jpeg', sizeBytes: 1000, sha256: 'a'.repeat(64) }
    const upload = await ok('tablet', 'POST', `/safety/floor/incidents/${named.id}/photos`, photo, 201)
    const [file] = await admin(`SELECT visibility::text[] AS visibility, "floorSiteId", "recordType", status::text AS status FROM "StoredFile" WHERE id = $1`, [upload.file.id])
    expect(file).toEqual({ visibility: ['OFFICE'], floorSiteId: null, recordType: 'Incident', status: 'PENDING_UPLOAD' })
    expect((await call('other', 'POST', `/safety/floor/incidents/${named.id}/photos`, photo)).statusCode).toBe(404)
    // The seeded cut was reported two days ago: the office adds its photos now.
    expect(await no('tablet', 'POST', `/safety/floor/incidents/${health.incidentIds.cut}/photos`, photo, 409)).toContain('refusal/PHOTO_WINDOW')
    // The generic files routes never reach an incident's file.
    expect((await call('officer', 'GET', `/files/${upload.file.id}`)).statusCode).toBe(404)
    expect((await call('officer', 'POST', '/files', { companyId: T.companyA, recordType: 'Incident', recordId: named.id, kind: 'PHOTO', ...photo })).statusCode).toBe(409)
  })

  it('gives the tablet the emergency number, the first aiders in force and "here: this station"', async () => {
    const start = await ok('tablet', 'GET', '/safety/floor/incidents/start')
    expect(start.emergency.number).toBe('112')
    expect(start.emergency.firstAiders.length).toBeGreaterThan(0)
    expect(start.here.station.id).toBe(T.cutStation)
    expect(start.areas.length).toBeGreaterThan(0)
  })
})

// ---- owr-f1-wall5 (the floor file walls, row 10): the tablet confirms only a photo it sent; the office as before ---------------------
/**
 * Before: POST /safety/floor/incidents/:id/photos/:fileId/complete looked the photo up by id, incident and PHOTO only — through the
 * site's SYSTEM uploader — and answered the OFFICE's view: a tablet that sent the id of an office photo of its report confirmed it
 * (a pending one) or read its name back. An incident's file has no floor mark (the database keeps every one the office's only), so a
 * tablet's photo is now born with the category INCIDENT_FLOOR_PHOTO and the tablet confirms only those. Every office read and count
 * asks no category: what the office sees and counts does not change.
 */
describe('owr-f1-wall5 — the tablet confirms only the photos it sent; the office as before', () => {
  const NOT_FOR_THE_FLOOR_KEYS = ['partyId', 'legalHold', 'scanEngine', 'scanFinding', 'seriesId', 'sourceFileId', 'priced']
  const query = (sql: string, values: unknown[]) => admin(sql, values)
  const floorUrl = (incidentId: string) => `/safety/floor/incidents/${incidentId}/photos`
  const officeUrl = (incidentId: string) => `/safety/incidents/${incidentId}/photos`
  const refs = { floorPhoto: '', officeAvailable: '', officePending: '' }
  /** Announced through `url`, then its bytes PUT to the store; confirmed by the caller. */
  async function sent(session: string, url: string, name: string): Promise<{ id: string; name: string; sha: string }> {
    const { bytes, body } = uploadBody(name, 'image/jpeg')
    const announced = await ok(session, 'POST', url, body, 201)
    const put = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    return { id: announced.file.id, name: String(body.originalName), sha: String(body.sha256) }
  }
  const markOf = async (fileId: string) => (await admin<{ category: string | null; visibility: string[]; floorSiteId: string | null }>('SELECT category::text AS category, visibility::text[] AS visibility, "floorSiteId"::text AS "floorSiteId" FROM "StoredFile" WHERE id = $1', [fileId]))[0]!
  const auditsOf = async (fileId: string) => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1', [fileId]))[0]!.n

  it("the tablet's own photo: born with the floor's mark (still the office's only), sent, confirmed (200) in the floor's view", async () => {
    const own = await sent('tablet', floorUrl(named.id), 'made-up-floor-guard.jpg')
    expect(await markOf(own.id)).toEqual({ category: 'INCIDENT_FLOOR_PHOTO', visibility: ['OFFICE'], floorSiteId: null })
    const done = await ok('tablet', 'POST', `${floorUrl(named.id)}/${own.id}/complete`)
    expect(done.file).toMatchObject({ id: own.id, status: 'AVAILABLE', visibility: ['OFFICE'] })
    for (const key of NOT_FOR_THE_FLOOR_KEYS) expect(done.file, key).not.toHaveProperty(key)
    refs.floorPhoto = own.id
    // A report without a name: any tablet of the site adds its photo, with the same mark (the anonymous path).
    const anon = await sent('other', floorUrl(anonymous.id), 'made-up-floor-stairs.jpg')
    expect((await markOf(anon.id)).category).toBe('INCIDENT_FLOOR_PHOTO')
    expect((await ok('other', 'POST', `${floorUrl(anonymous.id)}/${anon.id}/complete`)).file).toMatchObject({ id: anon.id, status: 'AVAILABLE' })
  })

  it('an office photo of the same report, AVAILABLE and PENDING (its bytes sent) → 404 "File not found." as an unknown id; unnamed, unchanged, nothing written', async () => {
    // The office's photos, through its own route: no category.
    const available = await sent('officer', officeUrl(named.id), 'made-up-office-injury.jpg')
    await ok('officer', 'POST', `${officeUrl(named.id)}/${available.id}/complete`)
    const pending = await sent('officer', officeUrl(named.id), 'made-up-office-pending.jpg')
    for (const office of [available, pending]) expect(await markOf(office.id)).toEqual({ category: null, visibility: ['OFFICE'], floorSiteId: null })
    refs.officeAvailable = available.id
    refs.officePending = pending.id
    const unknown = await call('tablet', 'POST', `${floorUrl(named.id)}/${newId()}/complete`)
    expect(unknown.statusCode, unknown.body).toBe(404)
    expect(unknown.json().error.message).toBe('File not found.')
    for (const office of [available, pending]) {
      const before = { row: await fileStateOf(query, office.id), audits: await auditsOf(office.id) }
      const refused = await call('tablet', 'POST', `${floorUrl(named.id)}/${office.id}/complete`)
      expect(refused.statusCode, refused.body).toBe(404)
      expect(refused.json().error).toEqual({ ...unknown.json().error, requestId: expect.any(String) })
      for (const secret of [office.name, office.sha]) expect(refused.body).not.toContain(secret)
      expect(await fileStateOf(query, office.id)).toEqual(before.row)
      expect(await auditsOf(office.id)).toBe(before.audits)
    }
    expect((await fileStateOf(query, pending.id)).status).toBe('PENDING_UPLOAD')
  })

  it("the office side unchanged: the record lists every available photo (the tablet's too), the list counts them, the office downloads the tablet's and confirms its own", async () => {
    const available = async () => (await admin<{ id: string }>(`SELECT id::text AS id FROM "StoredFile" WHERE "recordType" = 'Incident' AND "recordId" = $1 AND kind = 'PHOTO' AND status = 'AVAILABLE' ORDER BY "createdAt", id`, [named.id])).map((row) => row.id)
    const record = (await ok('officer', 'GET', `/safety/incidents/${named.id}`)).incident
    expect(record.photos.map((photo: Json) => photo.id)).toEqual(await available())
    expect(record.photos.map((photo: Json) => photo.id)).toEqual(expect.arrayContaining([refs.floorPhoto, refs.officeAvailable]))
    const listed = (await ok('officer', 'GET', `/safety/incidents?companyId=${T.companyA}`)).incidents.find((row: Json) => row.id === named.id)
    expect(listed.photos).toBe((await available()).length)
    expect((await ok('officer', 'GET', `${officeUrl(named.id)}/${refs.floorPhoto}/download`)).download.url).toEqual(expect.any(String))
    const confirmed = (await ok('officer', 'POST', `${officeUrl(named.id)}/${refs.officePending}/complete`)).file
    expect(confirmed).toMatchObject({ id: refs.officePending, status: 'AVAILABLE', visibility: ['OFFICE'] })
    expect(confirmed).toHaveProperty('legalHold')
    expect((await ok('officer', 'GET', `/safety/incidents/${named.id}`)).incident.photos.map((photo: Json) => photo.id)).toEqual(await available())
    // The tablet's limit of 4 counts every photo of the report, the office's too (as before): 4 now, so a fifth is refused.
    const held = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordType" = 'Incident' AND "recordId" = $1 AND kind = 'PHOTO' AND status IN ('PENDING_UPLOAD', 'AVAILABLE', 'QUARANTINED')`, [named.id]))[0]!.n
    expect(held).toBe(4)
    expect(await no('tablet', 'POST', floorUrl(named.id), uploadBody('made-up-fifth.jpg', 'image/jpeg').body, 409)).toContain('refusal/PHOTOS_FULL')
  })
})
// ---- end owr-f1-wall5

describe('the record, anonymised, and the protected people (QHS-270)', () => {
  it('shows everyone with the view what, where and the deadlines, the people as a count, the reporter hidden while the site names no workers', async () => {
    const record = (await ok('viewer', 'GET', `/safety/incidents/${named.id}`)).incident
    expect(record).toMatchObject({ number: named.number, kind: 'INJURY', people: { count: 1, injured: 1, canOpen: false }, canManage: false, canPeople: false, reporter: { kind: 'WORKER', name: null, hidden: true } })
    expect(JSON.stringify(record)).not.toContain(E1)
    expect((await ok('viewer', 'GET', `/safety/incidents/${anonymous.id}`)).incident.reporter).toEqual({ kind: 'ANONYMOUS', name: null, hidden: false, ownPhone: false, device: null })
    expect(await no('viewer', 'POST', `/safety/incidents/${named.id}/people/open`, undefined, 403)).toEqual([])
    expect((await call('sales', 'GET', '/safety/incidents')).statusCode).toBe(403)
    expect((await ok('companyB', 'GET', '/safety/incidents')).incidents.every((row: Json) => row.companyId === T.companyB)).toBe(true)
  })

  it('records every view of the people and the filings (who, whose, when) before it shows them, and keeps no value in a receipt', async () => {
    const opened = await ok('officer', 'POST', `/safety/incidents/${named.id}/people/open`)
    expect(opened.people).toEqual([expect.objectContaining({ involvement: 'INJURED', employee: { id: E1, name: expect.any(String) }, bodyParts: ['HAND'], bodySide: 'LEFT', nature: 'CUT', firstAidGiven: true })])
    const views = await admin(`SELECT "recordType"::text AS type, "recordId", "employeeId", what::text AS what, "viewerId" FROM "ProtectedView" WHERE "viewerId" = $1`, [OFFICER_ID])
    expect(views).toEqual([{ type: 'INCIDENT_PERSON', recordId: opened.people[0].id, employeeId: E1, what: 'OPEN', viewerId: OFFICER_ID }])
    const shown = await ok('officer', 'POST', '/safety/incidents/people', { incidentIds: [named.id, health.incidentIds.cut] })
    expect(shown.incidents).toHaveLength(2)
    expect((await admin(`SELECT count(*)::int AS n FROM "ProtectedView" WHERE "viewerId" = $1 AND "recordType" = 'INCIDENT_PEOPLE_LIST'`, [OFFICER_ID]))[0]!.n).toBe(1)
    const receipts = await admin(`SELECT response::text AS response FROM "IdempotencyReceipt" WHERE scope LIKE 'safety.%'`)
    expect(receipts.some((row) => row.response.includes('HAND') || row.response.includes('"CUT"'))).toBe(false)
  })

  it('lets the safety roles correct the people while the incident is open, never a value in the answer or the audit row', async () => {
    const person = (await ok('officer', 'POST', `/safety/incidents/${named.id}/people`, { involvement: 'INVOLVED', outsideName: 'Made-up contractor' }, 201)).person
    expect(person).toEqual({ id: expect.any(String), version: 1 })
    expect(await no('officer', 'POST', `/safety/incidents/${anonymous.id}/people`, { involvement: 'INJURED', outsideName: 'Made-up visitor' }, 409)).toContain('refusal/INJURED_NOT_INJURY')
    expect(await no('officer', 'POST', `/safety/incidents/${named.id}/people`, { involvement: 'INVOLVED', employeeId: E1 }, 409)).toContain('refusal/PERSON_TWICE')
    await ok('officer', 'POST', `/safety/incidents/${named.id}/people/${person.id}/remove`, { version: 1 })
    const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'safety.addIncidentPerson'`, [person.id])
    expect(JSON.stringify(audit!.after)).not.toContain('Made-up contractor')
  })
})

describe('the INAIL deadline (QHS-268; D.Lgs. 81/2008 art. 18 c.1 r)', () => {
  let personId: string
  let statistical: Json

  it('opens the filing an absence calls for, starts the 48-hour clock at the certificate and keeps three reminders', async () => {
    personId = (await ok('officer', 'POST', `/safety/incidents/${named.id}/people/open`)).people[0].id
    expect(await no('officer', 'POST', `/safety/incidents/${named.id}/filings`, { incidentPersonId: personId, expectedAbsenceDays: 0 }, 409)).toContain('refusal/NO_FILING_NEEDED')
    const added = await ok('hr', 'POST', `/safety/incidents/${named.id}/filings`, { incidentPersonId: personId, expectedAbsenceDays: 2 }, 201)
    statistical = added.filings[0]
    expect(statistical).toMatchObject({ status: 'WAITING_CERTIFICATE', dueAt: null })
    expect(JSON.stringify(added)).not.toMatch(/STATISTICAL|INSURANCE/)
    const received = new Date().toISOString()
    const due = await ok('hr', 'PATCH', `/safety/incidents/${named.id}/filings/${statistical.id}`, { version: 1, certificateReference: 'MADE-UP-CERT-1', certificateReceivedAt: received })
    expect(due.filing).toMatchObject({ status: 'DUE', dueAt: new Date(new Date(received).getTime() + 48 * 3_600_000).toISOString() })
    const timers = await admin(`SELECT "timerKey", status::text AS status FROM "DueTimer" WHERE "recordType" = 'InailFiling' AND "recordId" = $1 ORDER BY "fireAt"`, [statistical.id])
    expect(timers).toEqual([
      { timerKey: 'INAIL_FILING_DUE:-24h', status: 'PENDING' },
      { timerKey: 'INAIL_FILING_DUE:-4h', status: 'PENDING' },
      { timerKey: 'INAIL_FILING_DUE', status: 'PENDING' },
    ])
    // The record and the tiles count down, anonymised (no type, no person).
    const record = (await ok('viewer', 'GET', `/safety/incidents/${named.id}`)).incident
    expect(record.inail.deadlines.find((deadline: Json) => deadline.id === statistical.id)).toMatchObject({ state: 'DUE', countdown: { hoursLeft: 47, under24h: false, late: false } })
    expect(record.inail.rule).toMatchObject({ law: 'D.Lgs. 81/2008 art. 18 c.1 r', statisticalFromDays: 1, insuranceAboveDays: 3, hoursAfterCertificate: 48 })
    expect((await ok('viewer', 'GET', '/safety/incidents/rules')).reminders.hoursBefore).toEqual([24, 4, 0])
    // The seeded INSURANCE filing of the cut (certificate yesterday 09:00 UTC) is the band's nearest deadline.
    const counts = await ok('viewer', 'GET', '/safety/incidents/counts')
    expect(counts.next).toMatchObject({ number: expect.any(String), countdown: { late: false } })
    expect(counts.tiles.inailOpen).toBeGreaterThanOrEqual(2)
  })

  it('adds the insurance report when the absence grows past three days; holds the close while a filing waits', async () => {
    const grown = await ok('hr', 'PATCH', `/safety/incidents/${named.id}/filings/${statistical.id}`, { version: 2, expectedAbsenceDays: 6 })
    expect(grown.added).toEqual([expect.objectContaining({ status: 'WAITING_CERTIFICATE' })])
    expect(await no('officer', 'POST', `/safety/incidents/${named.id}/close`, { version: (await ok('officer', 'GET', `/safety/incidents/${named.id}`)).incident.version }, 409)).toContain('refusal/FILING_WAITING')
    const filings = (await ok('officer', 'POST', `/safety/incidents/${named.id}/filings/open`)).filings
    expect(filings.map((filing: Json) => filing.type).sort()).toEqual(['INSURANCE', 'STATISTICAL'])
    expect((await admin(`SELECT count(*)::int AS n FROM "ProtectedView" WHERE "viewerId" = $1 AND "recordType" = 'INAIL_FILING'`, [OFFICER_ID]))[0]!.n).toBe(2)
    const insurance = filings.find((filing: Json) => filing.type === 'INSURANCE')
    await ok('hr', 'POST', `/safety/incidents/${named.id}/filings/${insurance.id}/not-needed`, { version: insurance.version })
  })

  it('records the filing sent on the INAIL portal with its protocol number; its reminders stop', async () => {
    expect(await no('hr', 'POST', `/safety/incidents/${named.id}/filings/${statistical.id}/file`, { version: 3, filedAt: new Date(Date.now() + 3_600_000).toISOString(), protocolNumber: 'MADE-UP-1' }, 409)).toContain('refusal/FILED_IN_FUTURE')
    const filed = await ok('hr', 'POST', `/safety/incidents/${named.id}/filings/${statistical.id}/file`, { version: 3, filedAt: new Date().toISOString(), protocolNumber: 'MADE-UP-PROT-1' })
    expect(filed.filing).toMatchObject({ status: 'FILED' })
    expect((await admin(`SELECT status::text AS status FROM "DueTimer" WHERE "recordId" = $1`, [statistical.id])).every((row) => row.status === 'CANCELLED')).toBe(true)
    expect(await no('hr', 'PATCH', `/safety/incidents/${named.id}/filings/${statistical.id}`, { version: 4, actualAbsenceDays: 3 }, 409)).toContain('refusal/FILING_FILED')
  })

  it('folds the passed reminders of a certificate recorded late into one that fires at once, and tells the people who keep the filings', async () => {
    // A second injury: its certificate came 45 hours ago (3 hours left): one reminder at once, one at the deadline.
    const injury = (await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(50), what: 'Made-up burn at the press.', machineId: plant.machineIds[1], people: [{ involvement: 'INJURED', employeeId: E2, bodyParts: ['ARM'], nature: 'BURN' }] }, 201)).incident
    const person = (await ok('officer', 'POST', `/safety/incidents/${injury.id}/people/open`)).people[0]
    const filing = (await ok('hr', 'POST', `/safety/incidents/${injury.id}/filings`, { incidentPersonId: person.id, expectedAbsenceDays: 2, certificateReceivedAt: hoursAgo(45) }, 201)).filings[0]
    const timers = await admin(`SELECT id, "timerKey", "fireAt" FROM "DueTimer" WHERE "recordId" = $1 ORDER BY "fireAt"`, [filing.id])
    expect(timers.map((timer) => timer.timerKey)).toEqual(['INAIL_FILING_DUE:-4h', 'INAIL_FILING_DUE'])
    expect(new Date(timers[0]!.fireAt).getTime()).toBeLessThanOrEqual(Date.now())
    // The fan-out of the fired reminder: the owner (every permission) is told, in words naming the incident and the time only.
    const systemCaller = callerFor(database, systemContext(T.tenant, newId()))
    await admin(`UPDATE "DueTimer" SET status = 'FIRED', "firedAt" = now(), version = version + 1 WHERE id = $1`, [timers[0]!.id])
    const drafts = await systemCaller.withClient((client) => client.$transaction((tx) => INCIDENT_RULES[1]!.drafts(ruleContext(tx, T.tenant, new Date()), { timerId: timers[0]!.id, timerKey: 'INAIL_FILING_DUE:-4h', ruleId: null, recordType: 'InailFiling', recordId: filing.id })))
    expect(drafts.length).toBeGreaterThan(0)
    expect(drafts[0]).toMatchObject({ category: 'ALERT', messageKey: 'notifications.safety.inailDue', record: { type: 'Incident', id: injury.id, label: injury.number } })
    expect(JSON.stringify(drafts)).not.toMatch(/STATISTICAL|ARM|BURN/)
    // Filed: nobody is told any more.
    await ok('hr', 'POST', `/safety/incidents/${injury.id}/filings/${filing.id}/file`, { version: 1, filedAt: new Date().toISOString(), protocolNumber: 'MADE-UP-PROT-2' })
    const after = await systemCaller.withClient((client) => client.$transaction((tx) => INCIDENT_RULES[1]!.drafts(ruleContext(tx, T.tenant, new Date()), { timerId: timers[0]!.id, timerKey: 'INAIL_FILING_DUE:-4h', ruleId: null, recordType: 'InailFiling', recordId: filing.id })))
    expect(after).toEqual([])
  })

  // B-W2b-GF2 (Owner G505 A): a fatal or presumed fatal accident (DPR 1124/1965 art. 53).
  it('reports a fatal accident within 24 hours of it: due at once from the accident, no absence, no certificate; the deadline follows the corrected time', async () => {
    const occurredAt = hoursAgo(6)
    const injury = (await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt, what: 'Made-up fall from the mezzanine.', place: 'Made-up mezzanine', people: [{ involvement: 'INJURED', employeeId: E2, bodyParts: ['HEAD'], nature: 'OTHER' }] }, 201)).incident
    const person = (await ok('officer', 'POST', `/safety/incidents/${injury.id}/people/open`)).people[0]
    expect(await no('hr', 'POST', `/safety/incidents/${injury.id}/filings`, { incidentPersonId: person.id, fatal: true, certificateReceivedAt: hoursAgo(1) }, 409)).toContain('refusal/FATAL_NO_CERTIFICATE')
    expect(await no('hr', 'POST', `/safety/incidents/${injury.id}/filings`, { incidentPersonId: person.id, fatal: true, expectedAbsenceDays: 30 }, 409)).toContain('refusal/FATAL_NO_CERTIFICATE')
    expect(await no('hr', 'POST', `/safety/incidents/${injury.id}/filings`, { incidentPersonId: person.id }, 400)).toContain('body/expectedAbsenceDays')
    const added = await ok('hr', 'POST', `/safety/incidents/${injury.id}/filings`, { incidentPersonId: person.id, fatal: true }, 201)
    const fatal = added.filings[0]
    expect(fatal).toMatchObject({ status: 'DUE', dueAt: new Date(new Date(occurredAt).getTime() + 24 * 3_600_000).toISOString() })
    expect(JSON.stringify(added)).not.toMatch(/FATAL/)
    expect(await no('hr', 'POST', `/safety/incidents/${injury.id}/filings`, { incidentPersonId: person.id, fatal: true }, 409)).toContain('refusal/FILING_EXISTS')
    // The 24-hour stage passed with the accident: it fires at once; then 4 hours before and at the deadline.
    const timers = await admin(`SELECT "timerKey" FROM "DueTimer" WHERE "recordType" = 'InailFiling' AND "recordId" = $1 ORDER BY "fireAt"`, [fatal.id])
    expect(timers.map((timer) => timer.timerKey)).toEqual(['INAIL_FILING_DUE:-24h', 'INAIL_FILING_DUE:-4h', 'INAIL_FILING_DUE'])
    // The critical banner: under 24 hours from the start.
    const record = (await ok('viewer', 'GET', `/safety/incidents/${injury.id}`)).incident
    expect(record.inail.deadlines.find((deadline: Json) => deadline.id === fatal.id)).toMatchObject({ state: 'DUE', countdown: { under24h: true, late: false } })
    expect(record.inail.rule).toMatchObject({ hoursAfterFatalAccident: 24 })
    const opened = (await ok('hr', 'POST', `/safety/incidents/${injury.id}/filings/open`)).filings.find((filing: Json) => filing.id === fatal.id)
    expect(opened).toMatchObject({ type: 'FATAL', certificateReceivedAt: null, expectedAbsenceDays: null })
    // No certificate or absence on it later.
    expect(await no('hr', 'PATCH', `/safety/incidents/${injury.id}/filings/${fatal.id}`, { version: 1, certificateReceivedAt: hoursAgo(1) }, 409)).toContain('refusal/FATAL_NO_CERTIFICATE')
    // The incident's time corrected: the deadline follows (24 hours after the new time), the reminders too.
    const corrected = hoursAgo(8)
    await ok('officer', 'PATCH', `/safety/incidents/${injury.id}`, { version: record.version, occurredAt: corrected })
    const [moved] = await admin(`SELECT "dueAt", version FROM "InailFiling" WHERE id = $1`, [fatal.id])
    expect(new Date(moved!.dueAt).toISOString()).toBe(new Date(new Date(corrected).getTime() + 24 * 3_600_000).toISOString())
    expect((await admin(`SELECT DISTINCT "dueAt" FROM "DueTimer" WHERE "recordId" = $1 AND status = 'PENDING'`, [fatal.id])).map((row) => new Date(row.dueAt).toISOString())).toEqual([new Date(moved!.dueAt).toISOString()])
    // The database holds the 24 hours too, for every login.
    await expect(admin(`UPDATE "InailFiling" SET "dueAt" = "dueAt" + interval '1 hour' WHERE id = $1`, [fatal.id])).rejects.toThrow(/24 hours after the incident happened/)
    await expect(admin(`UPDATE "InailFiling" SET "certificateReceivedAt" = now() WHERE id = $1`, [fatal.id])).rejects.toThrow(/fatal accident/)
    // Filed: not before the accident, not in the future.
    expect(await no('hr', 'POST', `/safety/incidents/${injury.id}/filings/${fatal.id}/file`, { version: moved!.version, filedAt: hoursAgo(9), protocolNumber: 'MADE-UP-FATAL-1' }, 409)).toContain('refusal/FILED_BEFORE_EVENT')
    const filed = await ok('hr', 'POST', `/safety/incidents/${injury.id}/filings/${fatal.id}/file`, { version: moved!.version, filedAt: hoursAgo(5), protocolNumber: 'MADE-UP-FATAL-1' })
    expect(filed.filing).toMatchObject({ status: 'FILED' })
    expect((await admin(`SELECT status::text AS status FROM "DueTimer" WHERE "recordId" = $1`, [fatal.id])).every((row) => row.status === 'CANCELLED')).toBe(true)
  })
})

describe('the worst severity starts the 24 hours by itself', () => {
  const injury = async (people: Json[]) => (await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(2), what: 'Made-up fall from a ladder.', place: 'Made-up yard', people }, 201)).incident as Json
  const setTo = async (id: string, severity: string) => {
    const { incident } = await ok('officer', 'GET', `/safety/incidents/${id}`)
    await ok('officer', 'PATCH', `/safety/incidents/${id}`, { version: incident.version, severity })
  }
  const reports = (id: string) => admin(`SELECT id, type::text, status::text, "dueAt" FROM "InailFiling" WHERE "incidentId" = $1 ORDER BY "createdAt"`, [id])
  const bells = async (id: string) => (await admin(`SELECT t."timerKey" FROM "DueTimer" t JOIN "InailFiling" f ON f.id = t."recordId" WHERE f."incidentId" = $1 AND t.status = 'PENDING'`, [id])).length

  it('the one hurt person has the report at once, with its bells; corrected, it is not needed; said again, it runs again', async () => {
    const row = await injury([{ involvement: 'INJURED', employeeId: E1 }])
    await setTo(row.id, 'FATAL')
    const [report, ...others] = await reports(row.id)
    expect([report!.type, report!.status, others.length]).toEqual(['FATAL', 'DUE', 0])
    const [{ at }] = (await admin(`SELECT "occurredAt" AS at FROM "Incident" WHERE id = $1`, [row.id])) as [{ at: string }]
    expect(new Date(report!.dueAt).getTime()).toBe(new Date(at).getTime() + 24 * 3_600_000)
    expect(await bells(row.id)).toBeGreaterThan(0)
    await setTo(row.id, 'LOST_DAYS')
    expect((await reports(row.id)).map((filing) => filing.status)).toEqual(['NOT_NEEDED'])
    expect(await bells(row.id)).toBe(0)
    await setTo(row.id, 'FATAL')
    expect((await reports(row.id)).map((filing) => [filing.id, filing.status])).toEqual([[report!.id, 'DUE']])
    // Who only sees the accidents reads the severity, never whose report it is.
    expect(JSON.stringify(await ok('viewer', 'GET', `/safety/incidents/${row.id}`))).not.toContain(E1)
  })

  it('nobody is written down yet: the report starts with the person; of two nobody is guessed; a near miss cannot be fatal', async () => {
    const row = await injury([])
    await setTo(row.id, 'FATAL')
    expect(await reports(row.id)).toEqual([])
    await ok('hr', 'POST', `/safety/incidents/${row.id}/people`, { involvement: 'INJURED', employeeId: E1 }, 201)
    expect((await reports(row.id)).map((filing) => [filing.type, filing.status])).toEqual([['FATAL', 'DUE']])
    const two = await injury([{ involvement: 'INJURED', employeeId: E1 }, { involvement: 'INJURED', employeeId: E2 }])
    await setTo(two.id, 'FATAL')
    expect(await reports(two.id)).toEqual([])
    // Nobody wrote whose it is, so there is no filing: the accident itself keeps the bells, until the report stands.
    const own = async (id: string) => (await admin(`SELECT "timerKey" FROM "DueTimer" WHERE "recordType" = 'Incident' AND "recordId" = $1 AND status = 'PENDING' ORDER BY "timerKey"`, [id])).map((timer) => timer.timerKey)
    expect(await own(two.id)).toEqual(['INAIL_FATAL_OPEN', 'INAIL_FATAL_OPEN:-24h', 'INAIL_FATAL_OPEN:-4h'])
    // It rings for who keeps the reports: the number and the time, never who is hurt.
    const [timer] = await admin(`SELECT id FROM "DueTimer" WHERE "recordId" = $1 AND "timerKey" = 'INAIL_FATAL_OPEN:-4h'`, [two.id])
    const rings = async () => {
      const rule = INCIDENT_RULES.find((entry) => entry.name === 'safety.fatalOpen')!
      return callerFor(database, systemContext(T.tenant, newId())).withClient((client) => client.$transaction((tx) => rule.drafts(ruleContext(tx, T.tenant, new Date()), { timerId: timer!.id, timerKey: 'INAIL_FATAL_OPEN:-4h', ruleId: null, recordType: 'Incident', recordId: two.id })))
    }
    expect(await rings()).toEqual([])
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "DueTimer" SET status = 'FIRED', "firedAt" = now() WHERE id = '${timer!.id}'; END $$`)
    const drafts = await rings()
    expect(drafts.length).toBeGreaterThan(0)
    for (const draft of drafts) expect(draft).toMatchObject({ category: 'ALERT', messageKey: 'notifications.safety.fatalOpen', record: { type: 'Incident', id: two.id }, params: { hoursBefore: 4 } })
    expect(JSON.stringify(drafts)).not.toMatch(new RegExp(`${E1}|${E2}`))
    expect(await no('officer', 'POST', `/safety/incidents/${two.id}/close`, { version: await versionOf(two.id) }, 409)).toContain('refusal/OWES_WHOSE')
    const [first, second] = (await ok('hr', 'POST', `/safety/incidents/${two.id}/people/open`)).people as Json[]
    await ok('hr', 'POST', `/safety/incidents/${two.id}/filings`, { incidentPersonId: first!.id, fatal: true }, 201)
    expect(await own(two.id)).toEqual([])
    // The report stands: a bell that fires late says nothing more.
    expect(await rings()).toEqual([])
    // Two reports; set back and said again: each that the severity ended runs again, none is made anew.
    await ok('hr', 'POST', `/safety/incidents/${two.id}/filings`, { incidentPersonId: second!.id, fatal: true }, 201)
    await setTo(two.id, 'FIRST_AID')
    expect((await reports(two.id)).map((filing) => filing.status)).toEqual(['NOT_NEEDED', 'NOT_NEEDED'])
    await setTo(two.id, 'FATAL')
    expect((await reports(two.id)).map((filing) => filing.status)).toEqual(['DUE', 'DUE'])
    const near = (await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'NEAR_MISS', occurredAt: hoursAgo(2), what: 'Made-up near miss.', place: 'Made-up yard', people: [] }, 201)).incident as Json
    const { incident } = await ok('officer', 'GET', `/safety/incidents/${near.id}`)
    expect(await no('officer', 'PATCH', `/safety/incidents/${near.id}`, { version: incident.version, severity: 'FATAL' }, 409)).toContain('refusal/FATAL_IS_INJURY')
  })
})

describe('one truthful answer for each hurt person', () => {
  const lostDays = async (people: Json[], severity = 'LOST_DAYS') => {
    const { incident } = await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(3), what: 'Made-up slip.', place: 'Made-up yard', people }, 201)
    await ok('officer', 'PATCH', `/safety/incidents/${incident.id}`, { version: incident.version, severity })
    return incident.id as string
  }
  const question = async (id: string) => (await ok('viewer', 'GET', `/safety/incidents/${id}`)).incident.inail.question
  const close = async (id: string, status: number) => call('officer', 'POST', `/safety/incidents/${id}/close`, { version: await versionOf(id) }).then((answer) => (expect(answer.statusCode, answer.body).toBe(status), answer.body))
  const peopleOf = async (id: string) => (await ok('hr', 'POST', `/safety/incidents/${id}/people/open`)).people as Json[]
  const days = (id: string, person: Json, address = 'no-days-report') => `/safety/incidents/${id}/people/${person.id}/${address}`

  it('one stays at home, the other has a scratch: each is asked, 0 days is an answer, and only then it closes', async () => {
    const id = await lostDays([{ involvement: 'INJURED', employeeId: E1 }, { involvement: 'INJURED', employeeId: E2 }])
    expect(await question(id)).toBe('DAYS')
    expect(await close(id, 409)).toContain('OWES_DAYS')
    const [home, scratch] = await peopleOf(id)
    const { filings } = await ok('hr', 'POST', `/safety/incidents/${id}/filings`, { incidentPersonId: home!.id, expectedAbsenceDays: 2 }, 201)
    expect(await question(id)).toBe('DAYS')
    // Only who keeps the people answers; the answer names nobody and says no health in the history.
    await no('viewer', 'POST', days(id, scratch!), { version: scratch!.version }, 403)
    await ok('hr', 'POST', days(id, scratch!), { version: scratch!.version })
    expect(await question(id)).toBeNull()
    expect((await admin(`SELECT "after" FROM "AuditLog" WHERE "recordId" = $1 AND action = 'safety.noDaysReport'`, [scratch!.id]))[0]!.after).toEqual({ incidentId: id, answered: true })
    // A person with a report by days marks that one "not needed" instead.
    expect(await no('hr', 'POST', days(id, home!), { version: home!.version }, 409)).toContain('refusal/FILING_EXISTS')
    expect(await close(id, 409)).toContain('FILING_WAITING')
    await ok('hr', 'POST', `/safety/incidents/${id}/filings/${filings[0].id}/not-needed`, { version: filings[0].version })
    // The way back: the days are asked again, and written days take the answer away.
    const answered = (await peopleOf(id)).find((person) => person.id === scratch!.id)!
    expect(answered.noDaysReport).toBe(true)
    await ok('hr', 'POST', days(id, answered, 'days-report-open'), { version: answered.version })
    expect(await question(id)).toBe('DAYS')
    await ok('hr', 'POST', days(id, scratch!), { version: (await peopleOf(id)).find((person) => person.id === scratch!.id)!.version })
    await close(id, 200)
  })

  it('a driver from outside and our worker: nothing starts by itself, and the worker\'s answer ends the question', async () => {
    const id = await lostDays([{ involvement: 'INJURED', outsideName: 'Made-up Driver' }, { involvement: 'INJURED', employeeId: E1 }], 'FATAL')
    expect(await admin(`SELECT id FROM "InailFiling" WHERE "incidentId" = $1`, [id])).toEqual([])
    expect(await question(id)).toBe('WHOSE')
    const worker = (await peopleOf(id)).find((person) => person.employee !== null)!
    await ok('hr', 'POST', days(id, worker), { version: worker.version })
    expect(await question(id)).toBeNull()
    expect(await admin(`SELECT id FROM "DueTimer" WHERE "recordId" = $1 AND status = 'PENDING'`, [id])).toEqual([])
    const driver = (await peopleOf(id)).find((person) => person.employee === null)!
    expect(await no('hr', 'POST', days(id, driver), { version: driver.version }, 409)).toContain('refusal/FILING_NOT_EMPLOYEE')
  })

  it('a colleague nobody named yet is one of ours: asked too; the name starts the report of a fatal accident and keeps the answer', async () => {
    const colleague = { involvement: 'INJURED', outsideName: 'A colleague', colleague: true }
    const fatal = await lostDays([colleague], 'FATAL')
    const filings = async (id: string) => (await admin(`SELECT type::text AS type, status::text AS status FROM "InailFiling" WHERE "incidentId" = $1`, [id])).map((row) => [row.type, row.status])
    // A report names a staff record, so nothing starts and nothing breaks; the hours ring all the same.
    expect(await filings(fatal)).toEqual([])
    expect(await question(fatal)).toBe('WHOSE')
    const name = async (id: string) => {
      const [person] = await peopleOf(id)
      await ok('hr', 'PATCH', `/safety/incidents/${id}/people/${person!.id}`, { version: person!.version, involvement: 'INJURED', employeeId: E1 })
    }
    await name(fatal)
    expect(await filings(fatal)).toEqual([['FATAL', 'DUE']])
    expect(await question(fatal)).toBeNull()

    const scratch = await lostDays([colleague])
    expect(await question(scratch)).toBe('DAYS')
    const [person] = await peopleOf(scratch)
    await ok('hr', 'POST', days(scratch, person!), { version: person!.version })
    await name(scratch)
    expect((await peopleOf(scratch))[0]).toMatchObject({ noDaysReport: true, colleague: false })
    expect(await question(scratch)).toBeNull()
  })

  it('a sent report of a fatal accident does not end it: the normal one is asked', async () => {
    const id = await lostDays([{ involvement: 'INJURED', employeeId: E2 }], 'FATAL')
    const [report] = await admin(`SELECT id, version FROM "InailFiling" WHERE "incidentId" = $1`, [id])
    await ok('hr', 'POST', `/safety/incidents/${id}/filings/${report!.id}/file`, { version: report!.version, filedAt: new Date().toISOString(), protocolNumber: 'MADE-UP-24' })
    expect(await question(id)).toBe('NORMAL')
    expect(await close(id, 409)).toContain('OWES_NORMAL')
    const [person] = await peopleOf(id)
    await ok('hr', 'POST', days(id, person!), { version: person!.version })
    await close(id, 200)
  })

  const say = async (id: string, severity: string | null) => ok('officer', 'PATCH', `/safety/incidents/${id}`, { version: await versionOf(id), severity })
  it('nobody said how serious it is: it does not close, with somebody hurt and with nobody written', async () => {
    for (const people of [[{ involvement: 'INJURED', employeeId: E1, sentToHospital: true }], []] as Json[][]) {
      const { incident } = await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(3), what: 'Made-up slip.', place: 'Made-up yard', people }, 201)
      expect(await close(incident.id, 409)).toContain('NO_SEVERITY')
      // Nobody said how serious it is and somebody went to hospital: who cancels it reads that they must look first.
      expect((await ok('hr', 'GET', `/safety/incidents/${incident.id}`)).incident.people.doubt).toBe(people.length > 0)
      await say(incident.id, 'FIRST_AID')
      const [said] = await admin(`SELECT before, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'safety.editIncident'`, [incident.id])
      expect(said).toEqual({ before: { severity: null }, after: { severity: 'FIRST_AID' } })
      // Hospital and "first aid" do not fit: only who may open the people reads that they must look, never what it is; it holds nothing.
      const read = (await ok('hr', 'GET', `/safety/incidents/${incident.id}`)).incident
      expect(read.people.doubt).toBe(people.length > 0)
      expect(JSON.stringify(read)).not.toMatch(/ospital/)
      expect((await ok('viewer', 'GET', `/safety/incidents/${incident.id}`)).incident.people.doubt).toBe(false)
      await close(incident.id, 200)
    }
  })

  it('the words of a report are nobody\'s history: changed, neither the old ones nor the new ones stand in a row that is kept; what is no free word says from what to what', async () => {
    const old = { what: 'Made-up Rita fell and broke her made-up wrist.', immediateAction: 'Made-up Rita was driven home.', place: 'Made-up bench of Rita' }
    const now = { what: 'A colleague fell near the made-up bench.', immediateAction: 'The made-up floor was dried.', place: 'Made-up corner by the door' }
    const { incident } = await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(5), what: old.what, place: old.place, people: [{ involvement: 'INJURED', employeeId: E1 }] }, 201)
    await ok('officer', 'PATCH', `/safety/incidents/${incident.id}`, { version: await versionOf(incident.id), immediateAction: old.immediateAction })
    const before = (await admin(`SELECT "occurredAt" FROM "Incident" WHERE id = $1`, [incident.id]))[0]!.occurredAt as Date
    const occurredAt = new Date(before.getTime() - 60_000).toISOString()
    // The kind is sent as it stands: what did not change is not told.
    await ok('officer', 'PATCH', `/safety/incidents/${incident.id}`, { version: await versionOf(incident.id), ...now, kind: 'INJURY', severity: 'FIRST_AID', occurredAt })
    const edits = await admin(`SELECT before, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'safety.editIncident' ORDER BY "at", id`, [incident.id])
    expect(edits).toEqual([
      { before: {}, after: { changed: ['immediateAction'] } },
      { before: { occurredAt: before.toISOString(), severity: null }, after: { occurredAt, severity: 'FIRST_AID', changed: expect.arrayContaining(['what', 'immediateAction', 'place']) } },
    ])
    // Not in any row of the history, the events or the kept answers, and not only of this report.
    const kept = JSON.stringify([await admin(`SELECT before, after, reason FROM "AuditLog"`), await admin(`SELECT payload FROM "OutboxEvent"`), await admin(`SELECT to_jsonb(r) AS row FROM "IdempotencyReceipt" r`)])
    for (const words of [...Object.values(old), ...Object.values(now)]) expect(kept).not.toContain(words)
    // The report itself has the new words, for who may read it.
    expect((await ok('officer', 'GET', `/safety/incidents/${incident.id}`)).incident).toMatchObject({ what: now.what, immediateAction: now.immediateAction })
  })

  it('nor are the words of its actions and the reasons for taking something back: the history says that they were given', async () => {
    const typed = { title: 'Speak with made-up Rosa about her fall', risk: 'Seat for made-up Rosa', next: 'Speak with the made-up colleague', note: 'Made-up Rosa agreed', gone: 'Made-up Rosa left us', twice: 'Made-up Rosa sent it twice' }
    const { incident } = await ok('officer', 'POST', '/safety/incidents', { companyId: T.companyA, siteId: T.siteA1, kind: 'INJURY', occurredAt: hoursAgo(4), what: 'Made-up stumble.', place: 'Made-up stairs', people: [] }, 201)
    const url = `/safety/incidents/${incident.id}/actions`
    const { action } = await ok('officer', 'POST', url, { title: typed.title }, 201)
    await ok('officer', 'PATCH', `${url}/${action.id}`, { version: 1, title: typed.next, evidenceNote: typed.note, dueOn: '2099-01-05' })
    await ok('officer', 'POST', `${url}/${action.id}/cancel`, { version: 2, reason: typed.gone })
    const measure = (await ok('officer', 'POST', url, { title: typed.risk, make: { into: 'RISK_MEASURE' } }, 201)).action
    await ok('officer', 'POST', `${url}/${measure.id}/cancel`, { version: 1, reason: typed.gone })
    await ok('officer', 'POST', `/safety/incidents/${incident.id}/cancel`, { version: await versionOf(incident.id), reason: typed.twice })
    const said = async (id: string) => (await admin(`SELECT action, before, after, reason FROM "AuditLog" WHERE "recordId" = $1 ORDER BY "at", id`, [id])).map(({ action: name, ...row }) => [name, row])
    expect((await said(action.id)).slice(1)).toEqual([
      ['safety.editIncidentAction', { before: null, after: { dueOn: '2099-01-05', changed: ['title', 'evidenceNote'] }, reason: null }],
      ['safety.cancelIncidentAction', { before: { status: 'OPEN' }, after: { status: 'CANCELLED', reasonGiven: true }, reason: null }],
    ])
    expect(await said(incident.id)).toContainEqual(['safety.cancelIncident', { before: { status: 'OPEN' }, after: { status: 'CANCELLED', reasonGiven: true }, reason: null }])
    const kept = JSON.stringify([await admin(`SELECT before, after, reason FROM "AuditLog"`), await admin(`SELECT payload FROM "OutboxEvent"`), await admin(`SELECT to_jsonb(r) AS row FROM "IdempotencyReceipt" r`)])
    for (const words of Object.values(typed)) expect(kept, words).not.toContain(words)
    // Who may read the report reads why it was taken back.
    expect((await ok('officer', 'GET', `/safety/incidents/${incident.id}`)).incident.cancelled).toMatchObject({ reason: typed.twice })
  })

  it('lost days stay with an injury: no near miss with lost days, neither in steps nor in one change', async () => {
    const edit = async (id: string, change: Json, status: number) => call('officer', 'PATCH', `/safety/incidents/${id}`, { version: await versionOf(id), ...change }).then((answer) => (expect(answer.statusCode, answer.body).toBe(status), answer.body))
    const id = await lostDays([])
    expect(await close(id, 409)).toContain('OWES_NOBODY')
    expect(await edit(id, { kind: 'NEAR_MISS' }, 409)).toContain('LOST_DAYS_IS_INJURY')
    expect(await edit(id, { kind: 'HAZARD', severity: 'LOST_DAYS' }, 409)).toContain('LOST_DAYS_IS_INJURY')
    // Nobody was hurt after all: both words change together, and it closes.
    await edit(id, { kind: 'NEAR_MISS', severity: 'NONE' }, 200)
    expect(await edit(id, { severity: 'LOST_DAYS' }, 409)).toContain('LOST_DAYS_IS_INJURY')
    await close(id, 200)
  })

  it('cancelling is no way round: not while it is lost days or fatal, not what INAIL holds; a true double goes with another severity', async () => {
    const cancel = async (id: string, status: number) => call('officer', 'POST', `/safety/incidents/${id}/cancel`, { version: await versionOf(id), reason: 'Made-up: written twice' }).then((answer) => (expect(answer.statusCode, answer.body).toBe(status), answer.body))
    for (const severity of ['LOST_DAYS', 'FATAL']) {
      const double = await lostDays([], severity)
      expect(await cancel(double, 409)).toContain('CANCEL_SERIOUS')
      await say(double, 'NONE')
      await cancel(double, 200)
    }
    const sent = await lostDays([{ involvement: 'INJURED', employeeId: E2 }], 'FATAL')
    const [report] = await admin(`SELECT id, version FROM "InailFiling" WHERE "incidentId" = $1`, [sent])
    await ok('hr', 'POST', `/safety/incidents/${sent}/filings/${report!.id}/file`, { version: report!.version, filedAt: new Date().toISOString(), protocolNumber: 'MADE-UP-25' })
    expect(await cancel(sent, 409)).toContain('CANCEL_INAIL_HAS_IT')
    await say(sent, 'NONE')
    expect(await cancel(sent, 409)).toContain('CANCEL_INAIL_HAS_IT')
  })
})

describe('actions become a job, a measure or a training session in one step; close and reopen', () => {
  it('makes each linked record with the incident as its source, and holds the close while an action is open', async () => {
    const guard = health.incidentIds.pressGuard
    const version = (await ok('officer', 'GET', `/safety/incidents/${guard}`)).incident.version
    const job = (await ok('officer', 'POST', `/safety/incidents/${guard}/actions`, { title: 'Refit the press guard', make: { into: 'MAINTENANCE_JOB' } }, 201)).action
    expect(job.madeInto).toBe('MAINTENANCE_JOB')
    expect(await admin(`SELECT source::text AS source, type::text AS type, "machineId" FROM "MaintenanceJob" WHERE id = $1`, [job.recordId])).toEqual([{ source: 'INCIDENT', type: 'SAFETY', machineId: plant.machineIds[1] }])
    const measure = (await ok('officer', 'POST', `/safety/incidents/${guard}/actions`, { title: 'Interlock on the press guard', make: { into: 'RISK_MEASURE', risk: 'Made-up crushing at the press' } }, 201)).action
    expect(await admin(`SELECT source::text AS source, "sourceRecordType", "sourceRecordId", "assessmentId" FROM "RiskMeasure" WHERE id = $1`, [measure.recordId])).toEqual([{ source: 'INCIDENT', sourceRecordType: 'Incident', sourceRecordId: guard, assessmentId: safety.assessmentId }])
    const plain = (await ok('officer', 'POST', `/safety/incidents/${guard}/actions`, { title: 'Brief the cutters' }, 201)).action
    const training = (await ok('officer', 'POST', `/safety/incidents/${guard}/actions/${plain.id}/make`, { version: 1, make: { into: 'TRAINING_SESSION', courseId: safety.courseIds.specificHigh, heldOn: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), hours: '2', language: 'it', trainerName: 'Made-up Trainer' } })).action
    expect(await admin(`SELECT status::text AS status, "siteId" FROM "TrainingSession" WHERE id = $1`, [training.recordId])).toEqual([{ status: 'OPEN', siteId: T.siteA1 }])
    expect(await no('officer', 'POST', `/safety/incidents/${guard}/actions/${plain.id}/make`, { version: 2, make: { into: 'RISK_MEASURE' } }, 409)).toContain('refusal/MADE_ALREADY')
    expect(await no('officer', 'POST', `/safety/incidents/${guard}/close`, { version }, 409)).toContain('refusal/ACTIONS_OPEN')
    // A technician named on the job asks plant.jobs.manage: the officer holds none.
    expect((await call('officer', 'POST', `/safety/incidents/${guard}/actions`, { title: 'x', make: { into: 'MAINTENANCE_JOB', assigneeId: OFFICER_ID } })).statusCode).toBe(403)
    for (const action of [job, measure]) await ok('officer', 'POST', `/safety/incidents/${guard}/actions/${action.id}/done`, { version: 1, evidenceNote: 'Made-up evidence' })
    await ok('officer', 'POST', `/safety/incidents/${guard}/actions/${plain.id}/cancel`, { version: 2, reason: 'Made-up: briefed at the meeting' })
    const closed = await ok('officer', 'POST', `/safety/incidents/${guard}/close`, { version })
    expect(closed.incident.status).toBe('CLOSED')
    expect(await no('officer', 'PATCH', `/safety/incidents/${guard}`, { version: closed.incident.version, severity: 'NONE' }, 409)).toContain('refusal/NOT_OPEN')
    expect((await ok('officer', 'POST', `/safety/incidents/${guard}/reopen`, { version: closed.incident.version })).incident.status).toBe('OPEN')
  })

  it('marks it seen by safety once, tells the site’s tablets, and lets only the safety roles do it', async () => {
    expect((await call('viewer', 'POST', `/safety/incidents/${named.id}/seen`)).statusCode).toBe(403)
    const seen = await ok('officer', 'POST', `/safety/incidents/${named.id}/seen`)
    expect(seen.incident.first).toBe(true)
    expect((await ok('officer', 'POST', `/safety/incidents/${named.id}/seen`)).incident).toMatchObject({ first: false, seenAt: seen.incident.seenAt })
    expect((await ok('tablet', 'GET', `/safety/floor/incidents/${named.id}`)).incident.seenAt).toBe(seen.incident.seenAt)
    expect(await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'incident.seen' AND subject = $1`, [named.id])).toHaveLength(1)
  })
})

describe('a machine locked as unsafe opens a hazard report when the site asks for one', () => {
  it('opens one hazard, from the system, linked to the request; never twice; nothing when the site does not ask', async () => {
    const reported = await ok('officer', 'POST', '/plant/requests', { machineId: plant.machineIds[2], unsafe: true, down: false, description: lockDescription('Made-up loose blade cover', null) }, 201)
    const requestId = reported.request.id
    const system = callerFor(database, systemContext(T.tenant, newId()))
    const payload = { requestId, machineId: plant.machineIds[2], assetNumber: reported.machine.assetNumber }
    expect(await hazardOnLock(system, { ...payload, hazardReport: false })).toBeNull()
    const incidentId = await hazardOnLock(system, { ...payload, hazardReport: true })
    expect(incidentId).not.toBeNull()
    const [row] = await admin(`SELECT kind::text AS kind, "reportedVia"::text AS via, "reportedById", "maintenanceRequestId", "machineId", "immediateAction", what FROM "Incident" WHERE id = $1`, [incidentId])
    expect(row).toMatchObject({ kind: 'HAZARD', via: 'OFFICE', reportedById: SYSTEM_ACTOR_ID, maintenanceRequestId: requestId, machineId: plant.machineIds[2] })
    // The lock's own sentence is English in the request; the report of an Italian company says all of it in Italian.
    expect(row!.what).toBe(`Macchina ${payload.assetNumber} bloccata perché non sicura: Bloccata come non sicura dall’ufficio dopo la segnalazione “Made-up loose blade cover”.`)
    expect(await hazardOnLock(system, { ...payload, hazardReport: true })).toBeNull()
    expect((await ok('viewer', 'GET', `/safety/incidents/${incidentId}`)).incident.reporter.kind).toBe('SYSTEM')
  })
})
