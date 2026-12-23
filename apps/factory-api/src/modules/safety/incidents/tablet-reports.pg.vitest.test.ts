import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { DEVICE_COOKIE } from '../../../platform/auth/floor/cookies'
import { floorHash, mintSiteToken } from '../../../platform/auth/floor/tokens'
import { Browser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { incidentHandlers } from './handlers'
import { INCIDENT_RULES } from './notices'

/**
 * One tablet, many people: the report of an accident that waited on it. Anna presses while it is offline, Ben is signed in when it arrives. It
 * never waits for Anna to come back, it names Anna and never Ben, on a site that names workers and on one that does not; and one press makes one
 * incident, whatever happened on its way. On the real app and a throwaway database. Every name is made up.
 */

let h: Harness
let app: FastifyInstance
const ns = 'tablet-reports'
const idOf = (key: string) => seedUuid(ns, key)
let deviceToken = ''
const A = { tenant: idOf('tenant'), company: idOf('company:A'), site: idOf('site:A1'), anna: idOf('worker:A1:operator'), ben: idOf('worker:A1:lead'), tablet: newId() }
const floorAs = (actorId: string): SessionContext =>
  ({ audience: 'floor', tenantId: A.tenant, actorId, siteId: A.site, deviceId: A.tablet, grants: [{ permissions: ['floor.work'] as Permission[], companies: [A.company], sites: [A.site], parties: 'all' }] }) as SessionContext
const OFFICE = new Map(['hr', 'safety_officer', 'production_manager'].map((key) => [key, newId()]))
const SESSIONS: Record<string, SessionContext> = { anna: floorAs(A.anna), ben: floorAs(A.ben) }
for (const [key, id] of OFFICE) {
  const role = SYSTEM_ROLE_TEMPLATES.find((entry) => entry.key === key)!
  SESSIONS[key] = { audience: 'office', tenantId: A.tenant, actorId: id, grants: [{ permissions: role.permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' }] } as SessionContext
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const replica = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
const run = randomBytes(4).toString('hex')
let count = 0
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `t-${run}-${++count}` }) }, ...(payload ? { payload } : {}) })
const ok = async (session: string, method: 'GET' | 'POST', url: string, payload?: object): Promise<Json> => {
  const response = await call(session, method, url, payload)
  expect([200, 201], `${session} ${url} ${response.body}`).toContain(response.statusCode)
  return response.json()
}
const system = () => callerFor(h.database, systemContext(A.tenant, newId()))
const names = async (id: string) => (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "Worker" WHERE id = $1`, [id]))[0]!.name
const siteNames = (subject: 'WORKER' | 'STATION') => replica(`DELETE FROM "ProductionSettings" WHERE id = '${A.site}' OR "siteId" = '${A.site}';
  INSERT INTO "ProductionSettings" (id, "tenantId", "companyId", "siteId", "scanSubject", "updatedAt") VALUES ('${A.site}', '${A.tenant}', '${A.company}', '${A.site}', '${subject}', now())`)

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
/** Who was signed in on the tablet, from so many minutes ago until so many. */
const signedIn = (worker: string, from: number, until: number | null) =>
  replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt", "endReason")
    VALUES ('${newId()}', '${A.tenant}', '${A.site}', '${A.tablet}', '${worker}', '${randomBytes(32).toString('hex')}', now() - interval '${from} minutes', now(), now() + interval '2 hours', now() + interval '8 hours', ${until === null ? 'NULL, NULL' : `now() - interval '${until} minutes', 'SIGNED_OUT'`})`)
let seq = 0
interface Sent { readonly clientEventId: string; readonly seq: number; readonly kind: string; readonly occurredAt: string; readonly workerId?: string; readonly payload: object }
const reportOf = (payload: object, extra: Partial<Sent> = {}): Sent => ({ clientEventId: `rep-${run}-${++count}`, seq: ++seq, kind: 'safety.incident.report', occurredAt: ago(60), workerId: A.anna, payload, ...extra })
const send = async (session: string, ...events: Sent[]): Promise<Json[]> => (await ok(session, 'POST', '/floor/sync', { sentAt: new Date().toISOString(), events })).events
const HURT = { kind: 'INJURY', what: 'Made-up: a cut at the press', place: 'Made-up hall', language: 'en', people: [{ who: 'ME', involvement: 'INJURED', bodyParts: ['HAND'], nature: 'CUT' }] }
/** A place that is not there any more: the server cannot take it. */
const GONE = { ...HURT, place: undefined, machineId: newId() }

const incidentOf = async (id: string) => (await ok('safety_officer', 'GET', `/safety/incidents/${id}`)).incident as Json
const peopleOf = async (id: string) => ((await ok('hr', 'POST', `/safety/incidents/${id}/people/open`)).people as Json[]).map((person) => person.employee?.name ?? person.outsideName)
const refusedRows = (event: Sent) => admin(`SELECT id, "workerId", "createdById", payload, code FROM "FloorRefusedAction" WHERE "clientEventId" = $1 ORDER BY "serverTime", id`, [event.clientEventId])
const listed = async () => (await ok('hr', 'GET', '/safety/incidents/refused')).reports as Json[]

let ANNA: string
let BEN: string

beforeAll(async () => {
  h = await startHarness('tablet_reports')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  const token = mintSiteToken(A.tenant, A.site, A.tablet)
  deviceToken = token.value
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt", "tokenHash") VALUES ($1, $2, $3, $4, 'STATION', 'Made-up tablet of the hall', 'TABLET', 'ACTIVE', now() - interval '1 day', $5)`, [A.tablet, A.tenant, A.company, A.site, floorHash(token.value)])
  for (const [key, id] of OFFICE) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, A.tenant, `${id}@example.test`, `Made-up ${key}`])
  ;[ANNA, BEN] = [await names(A.anna), await names(A.ben)]
  // Anna worked here until half an hour ago; since then it is Ben.
  await signedIn(A.anna, 120, 30)
  await signedIn(A.ben, 25, null)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

for (const subject of ['WORKER', 'STATION'] as const) {
  describe(`two people and one tablet, on a site that ${subject === 'WORKER' ? 'names its workers' : 'keeps no names'}`, () => {
    beforeEach(() => siteNames(subject))

    it('Anna presses "I am hurt" offline, Ben is signed in when it arrives: it arrives at once, and it is Anna', async () => {
      const event = reportOf(HURT)
      const [answer] = await send('ben', event)
      expect(answer).toMatchObject({ status: 'accepted', result: { type: 'Incident' } })
      const id = answer!.result.id as string
      expect(await admin(`SELECT "reportedByWorkerId", "deviceId", "reportedVia"::text AS via FROM "Incident" WHERE id = $1`, [id])).toEqual([{ reportedByWorkerId: A.anna, deviceId: A.tablet, via: 'FLOOR' }])
      expect(await peopleOf(id)).toEqual([ANNA])
      // Ben's sign-in carried it in: the history says so, and says it was not his.
      expect(await admin(`SELECT "after" ->> 'sentByAnother' AS another FROM "AuditLog" WHERE action = 'safety.reportIncident' AND "recordId" = $1`, [id])).toEqual([{ another: 'true' }])
      // The tablet sends it again: the same incident.
      expect((await send('ben', event))[0]).toMatchObject({ status: 'duplicate', result: { id } })
      expect(await admin(`SELECT count(*)::int AS n FROM "Incident" WHERE id = $1`, [id])).toEqual([{ n: 1 }])
    })

    it('nobody can say who pressed: a colleague who is not named yet, no reporter, and never Ben', async () => {
      // Anna was not signed in at that hour; one says no person at all and is older than Ben's sign-in.
      for (const event of [reportOf(HURT, { occurredAt: ago(300) }), reportOf(HURT, { workerId: undefined })]) {
        const [answer] = await send('ben', event)
        expect(answer).toMatchObject({ status: 'accepted' })
        const id = answer!.result.id as string
        expect(await admin(`SELECT "reportedByWorkerId", "deviceId" FROM "Incident" WHERE id = $1`, [id])).toEqual([{ reportedByWorkerId: null, deviceId: A.tablet }])
        expect(await peopleOf(id)).toEqual(['A colleague'])
        expect((await incidentOf(id)).reporter).toMatchObject({ kind: 'WORKER', name: null, hidden: false, device: { id: A.tablet } })
      }
    })

    it('one that the server cannot take is kept as Anna’s, never as Ben’s; the safety people read it and make the report of it', async () => {
      const event = reportOf(GONE)
      expect((await send('ben', event))[0]).toMatchObject({ status: 'refused' })
      const [row] = await refusedRows(event)
      expect(row!.workerId).not.toBe(A.ben)
      expect(row!.createdById).not.toBe(A.ben)
      expect(row!.payload).toMatchObject({ pressedBy: A.anna })
      const { report } = await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/open`)
      expect(report).toMatchObject({ sender: ANNA, people: [{ name: ANNA, unnamed: false }] })
      expect(JSON.stringify(report)).not.toContain(BEN)
      const { incident } = await ok('safety_officer', 'POST', `/safety/incidents/refused/${row!.id}/report`)
      expect(await peopleOf(incident.id)).toEqual([ANNA])
    })

    it('Ben’s own report of now is his own', async () => {
      const [answer] = await send('ben', reportOf(HURT, { occurredAt: ago(1), workerId: A.ben }))
      expect(await peopleOf(answer!.result.id)).toEqual([BEN])
      expect(await admin(`SELECT "after" -> 'sentByAnother' AS another FROM "AuditLog" WHERE action = 'safety.reportIncident' AND "recordId" = $1`, [answer!.result.id])).toEqual([{ another: null }])
    })
  })
}

describe('one press is one report', () => {
  beforeEach(() => siteNames('WORKER'))

  it('refused, then made by the office: the tablet that sends it again gets that incident, and no second line', async () => {
    const event = reportOf(GONE)
    await send('ben', event)
    const [row] = await refusedRows(event)
    const { incident } = await ok('safety_officer', 'POST', `/safety/incidents/refused/${row!.id}/report`)
    const before = await admin(`SELECT count(*)::int AS n FROM "Incident"`)
    expect((await send('ben', event))[0]).toMatchObject({ status: 'duplicate', result: { type: 'Incident', id: incident.id } })
    expect(await admin(`SELECT count(*)::int AS n FROM "Incident"`)).toEqual(before)
    expect((await listed()).filter((report) => report.id === row!.id)).toEqual([])
  })

  it('refused for one reason and then for another: one line, one bell; put away it stays away, and is never made behind their back', async () => {
    const event = reportOf(GONE)
    await send('ben', event)
    const second = { ...event, payload: { ...HURT, machineId: newId(), place: undefined, people: [{ who: 'NOBODY' }] } }
    await send('ben', second)
    const rows = await refusedRows(event)
    expect(rows.length, 'two different refusals of one press').toBe(2)
    const mine = (await listed()).filter((report) => rows.some((row) => row.id === report.id))
    expect(mine.map((report) => report.id)).toEqual([rows[0]!.id])
    const rule = INCIDENT_RULES.find((entry) => entry.name === 'safety.reportRefused')!
    await bellReaders()
    const ring = (refusedId: string) => system().withClient((client) => client.$transaction((tx) => rule.drafts(ruleContext(tx, A.tenant, new Date()), { refusedId, deviceId: A.tablet, kind: 'safety.incident.report', code: 'INVALID', final: true })))
    expect((await ring(rows[0]!.id)).length).toBeGreaterThan(0)
    expect(await ring(rows[1]!.id)).toEqual([])
    await ok('hr', 'POST', `/safety/incidents/refused/${rows[0]!.id}/put-away`, { reason: 'MISTAKE' })
    expect((await listed()).filter((report) => rows.some((row) => row.id === report.id))).toEqual([])
    const good = { ...event, payload: HURT }
    expect((await send('ben', good))[0]).toMatchObject({ status: 'refused', refusal: { code: 'REFUSED_REPORT_DONE', final: true } })
  })

  it('made by an earlier send whose answer got lost: somebody else’s sign-in sends it again and gets that incident', async () => {
    const event = reportOf(HURT)
    const [first] = await send('anna', event)
    // As when the server stopped between the two: the incident is written, the tablet's ledger is not.
    await replica(`DELETE FROM "FloorSyncEvent" WHERE "clientEventId" = '${event.clientEventId}'; DELETE FROM "IdempotencyReceipt" WHERE scope LIKE 'floorsync.%' AND key LIKE '%${event.clientEventId}%'`)
    expect((await send('ben', event))[0]).toMatchObject({ status: 'duplicate', result: { id: first!.result.id } })
    expect(await refusedRows(event)).toEqual([])
  })

  it('the office makes the report and the tablet sends it again in the same second: one incident, every time', async () => {
    for (let turn = 0; turn < 8; turn++) {
      const event = reportOf(GONE)
      await send('ben', event)
      const [row] = await refusedRows(event)
      const before = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Incident"`))[0]!.n
      const good = { ...event, payload: HURT }
      const [made, [again]] = await Promise.all([call('safety_officer', 'POST', `/safety/incidents/refused/${row!.id}/report`), send('ben', good)])
      expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Incident"`))[0]!.n, `turn ${turn}: ${made.statusCode} ${again!.status}`).toBe(before + 1)
      expect([200, 201, 409]).toContain(made.statusCode)
      expect(['accepted', 'duplicate']).toContain(again!.status)
      expect((await listed()).some((report) => report.id === row!.id)).toBe(false)
    }
  })

  it('while the tablet waits at the lock the office makes the report: the tablet gets that one', async () => {
    const event = reportOf(GONE)
    await send('ben', event)
    const [row] = await refusedRows(event)
    // The office's command, held open between its writing and its end.
    const office = h.db.admin
    const [other] = await admin<{ id: string }>(`SELECT id FROM "Incident" ORDER BY "createdAt" LIMIT 1`)
    const before = await admin(`SELECT count(*)::int AS n FROM "Incident"`)
    try {
      await office.query('BEGIN')
      await office.query(`SELECT id FROM "FloorRefusedAction" WHERE id = $1 FOR UPDATE`, [row!.id])
      const sending = send('ben', { ...event, payload: HURT })
      let done = false
      void sending.then(() => (done = true))
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      expect(done, 'it waits at the lock').toBe(false)
      await office.query(`UPDATE "FloorRefusedAction" SET "version" = "version" WHERE id = $1`, [row!.id])
      await office.query('SET LOCAL session_replication_role = replica')
      await office.query(
        `INSERT INTO "AuditLog" SELECT (jsonb_populate_record(a, jsonb_build_object('id', $1::text, 'action', 'safety.reportFromRefused', 'recordType', 'FloorRefusedAction', 'recordId', $2::text, 'after', jsonb_build_object('incidentId', $3::text)))).* FROM "AuditLog" a WHERE a."recordType" = 'FloorRefusedAction' LIMIT 1`,
        [newId(), row!.id, other!.id],
      )
      await office.query('COMMIT')
      expect((await sending)[0]).toMatchObject({ status: 'duplicate', result: { id: other!.id } })
      expect(await admin(`SELECT count(*)::int AS n FROM "Incident"`)).toEqual(before)
    } catch (error) {
      await office.query('ROLLBACK')
      throw error
    }
  })

  it('a person named twice is one person, and the row that says they were hurt stays', async () => {
    const twice = [{ who: 'ME', involvement: 'INVOLVED' }, { who: 'WORKER', workerId: A.anna, involvement: 'INJURED', bodyParts: ['HAND'], nature: 'CUT' }]
    const staff = newId()
    await admin(`INSERT INTO "Employee" (id, "tenantId", "companyId", "siteId", "firstName", "lastName", "displayName", "startDate", "updatedAt") VALUES ($1, $2, $3, $4, 'Made-up', 'Staff', 'Made-up Staff', '2024-01-01', now())`, [staff, A.tenant, A.company, A.site])
    const [before] = await admin(`SELECT "employeeId" FROM "Worker" WHERE id = $1`, [A.anna])
    if (!before!.employeeId) await replica(`UPDATE "Worker" SET "employeeId" = '${staff}' WHERE id = '${A.anna}'`)
    const [answer] = await send('ben', reportOf({ ...HURT, people: twice }))
    expect(await admin(`SELECT involvement::text AS involvement FROM "IncidentPerson" WHERE "incidentId" = $1`, [answer!.result.id])).toEqual([{ involvement: 'INJURED' }])
  })

  it('it arrives after all: it does not wait any more', async () => {
    const event = reportOf(GONE)
    await send('ben', event)
    const [row] = await refusedRows(event)
    expect((await listed()).some((report) => report.id === row!.id)).toBe(true)
    expect((await send('ben', { ...event, payload: HURT }))[0]).toMatchObject({ status: 'accepted' })
    expect((await listed()).some((report) => report.id === row!.id)).toBe(false)
  })
})

describe('what is kept of it', () => {
  beforeEach(() => siteNames('WORKER'))

  it('one without a name keeps no sender, and nobody of the office reads the device of it', async () => {
    const event = reportOf({ kind: 'HAZARD', anonymous: true, what: 'Made-up: oil on the floor', place: 'Made-up hall' })
    expect((await send('ben', event))[0]).toMatchObject({ status: 'refused' })
    const [row] = await refusedRows(event)
    expect([row!.workerId, row!.createdById]).toEqual([null, null])
    expect(JSON.stringify(row!.payload)).not.toContain(A.anna)
    const history = JSON.stringify(await admin(`SELECT * FROM "AuditLog" WHERE "recordId" = $1`, [row!.id]))
    for (const secret of [A.anna, A.ben]) expect(history).not.toContain(secret)
    expect((await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/open`)).report.sender).toBeNull()
    for (const key of ['production_manager', 'hr']) {
      const answer = await call(key, 'GET', `/floor-sync/refused/${row!.id}`)
      if (answer.statusCode === 200) expect(answer.json().refused, key).toMatchObject({ healthHidden: true, worker: null, device: null, payload: {} })
      else expect([403, 404], key).toContain(answer.statusCode)
    }
  })

  it('who works at another site now is still named', async () => {
    const other = newId()
    await replica(`INSERT INTO "Site" SELECT (jsonb_populate_record(s, jsonb_build_object('id', '${other}', 'code', 'Z9', 'name', 'Made-up other site'))).* FROM "Site" s WHERE s.id = '${A.site}'`)
    await replica(`UPDATE "Worker" SET "siteId" = '${other}' WHERE id = '${A.anna}'`)
    try {
      const [answer] = await send('ben', reportOf(HURT))
      expect(answer).toMatchObject({ status: 'accepted' })
      expect(await peopleOf(answer!.result.id)).toEqual([ANNA])
      expect(await admin(`SELECT "reportedByWorkerId", "deviceId" FROM "Incident" WHERE id = $1`, [answer!.result.id])).toEqual([{ reportedByWorkerId: null, deviceId: A.tablet }])
      const event = reportOf(GONE)
      await send('ben', event)
      const [row] = await refusedRows(event)
      expect((await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/open`)).report).toMatchObject({ sender: ANNA, people: [{ name: ANNA }] })
    } finally {
      await replica(`UPDATE "Worker" SET "siteId" = '${A.site}' WHERE id = '${A.anna}'`)
    }
  })

  it('every refused report goes after its term, also a hazard that names nobody', async () => {
    const event = reportOf({ kind: 'HAZARD', what: 'Made-up: oil on the floor', machineId: newId() })
    await send('ben', event)
    const [row] = await refusedRows(event)
    const over = async () => (await admin<{ over: boolean }>(`SELECT "factory_refused_hurt_call_over"($1) AS over`, [row!.id]))[0]!.over
    await admin(`INSERT INTO "RetentionRule" (id, "tenantId", key, "recordType", "keepMonths", "thenAction", "legalReason", active, "updatedAt") VALUES ($1, $2, 'retention:HelpCall:all', 'HelpCall', 120, 'ANONYMISE', 'Made up', true, now())`, [newId(), A.tenant])
    expect(await over()).toBe(false)
    await replica(`UPDATE "FloorRefusedAction" SET "serverTime" = now() - interval '121 months' WHERE id = '${row!.id}'`)
    expect(await over()).toBe(true)
  })
})

/** The two of the office with a role as it stands, so the bells find them. */
let readers = false
async function bellReaders(): Promise<void> {
  if (readers) return
  readers = true
  for (const key of ['safety_officer', 'production_manager']) {
    const role = newId()
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, audience, permissions) VALUES ($1, $2, $3, 'Made up', 'OFFICE', $4::text[])`, [role, A.tenant, `tab_${key}`, SYSTEM_ROLE_TEMPLATES.find((entry) => entry.key === key)!.permissions])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom") VALUES ($1, $2, $3, $4, true, now() - interval '1 day')`, [newId(), A.tenant, OFFICE.get(key), role])
  }
}

describe('its reminders', () => {
  beforeEach(() => siteNames('WORKER'))
  const timers = (id: string) => admin<{ key: string; status: string; hours: number }>(`SELECT "timerKey" AS key, status::text AS status, round(extract(epoch FROM "fireAt" - now()) / 3600)::int AS hours FROM "DueTimer" WHERE "recordType" = 'FloorRefusedAction' AND "recordId" = $1 ORDER BY "fireAt", id`, [id])
  const pending = async (id: string) => (await timers(id)).filter((timer) => timer.status === 'PENDING').map((timer) => [timer.key, timer.hours])
  const came = async (refusedId: string) => {
    const handler = incidentHandlers().find((entry) => entry.name === 'safety.refusedReportCame')!
    await handler.handle({ eventId: newId(), payload: { refusedId, kind: 'safety.incident.report', deviceId: A.tablet, code: 'INVALID', final: true } } as never, { caller: system() } as never)
  }
  const TWO = [['REFUSED_REPORT:-4h', 20], ['REFUSED_REPORT', 24]]

  it('four hours before a day is over and when it is; gone when somebody settled it, back when it waits again', async () => {
    const event = reportOf(GONE)
    await send('ben', event)
    const [row] = await refusedRows(event)
    await came(row!.id)
    await came(row!.id)
    expect(await pending(row!.id)).toEqual(TWO)
    await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/put-away`, { reason: 'MISTAKE' })
    expect(await pending(row!.id)).toEqual([])
    await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/bring-back`)
    expect(await pending(row!.id)).toEqual(TWO)
    const { incident } = await ok('safety_officer', 'POST', `/safety/incidents/refused/${row!.id}/report`)
    expect(await pending(row!.id)).toEqual([])
    await ok('safety_officer', 'POST', `/safety/incidents/${incident.id}/cancel`, { version: (await incidentOf(incident.id)).version, reason: 'Made-up: pressed by mistake' })
    expect(await pending(row!.id)).toEqual(TWO)
  })

  it('the bell of a reminder names the site and the time only, goes to who reads who was hurt, and is still when it is settled', async () => {
    await bellReaders()
    const event = reportOf(GONE)
    await send('ben', event)
    const [row] = await refusedRows(event)
    await came(row!.id)
    const [timer] = await admin(`SELECT id, "timerKey" FROM "DueTimer" WHERE "recordId" = $1 AND "timerKey" = 'REFUSED_REPORT:-4h'`, [row!.id])
    await replica(`UPDATE "DueTimer" SET status = 'FIRED', "firedAt" = now() WHERE id = '${timer!.id}'`)
    const rule = INCIDENT_RULES.find((entry) => entry.name === 'safety.refusedReportWaits')!
    const ring = () => system().withClient((client) => client.$transaction((tx) => rule.drafts(ruleContext(tx, A.tenant, new Date()), { timerId: timer!.id, timerKey: timer!.timerKey, ruleId: null, recordType: 'FloorRefusedAction', recordId: row!.id })))
    const drafts = await ring()
    expect(drafts.map((draft) => draft.userId)).toEqual([OFFICE.get('safety_officer')])
    expect(drafts[0]).toMatchObject({ messageKey: 'notifications.safety.reportRefusedDue', anchor: `refused-report:${row!.id}`, category: 'ALERT' })
    for (const secret of [ANNA, BEN, 'tablet of the hall', 'cut at the press']) expect(JSON.stringify(drafts)).not.toContain(secret)
    await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/put-away`, { reason: 'MISTAKE' })
    expect(await ring()).toEqual([])
  })
})

/** The tablet alone: its own token through the app's real door, and nobody signed in on it. */
describe('nobody is signed in on the tablet', () => {
  beforeEach(() => siteNames('WORKER'))
  const tabletOf = async (token: string | null = deviceToken): Promise<Browser> => {
    const browser = new Browser(h.app)
    if (token) browser.cookies.set(DEVICE_COOKIE, token)
    await browser.get('/auth/csrf')
    return browser
  }
  const alone = async (event: object, tablet?: Browser) => (tablet ?? (await tabletOf())).post('/floor/sync/device', { sentAt: new Date().toISOString(), event })

  it('the report goes out by itself, at once, and names who pressed it; the answer names nobody', async () => {
    const event = reportOf(HURT)
    const answer = await alone(event)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body.event).toMatchObject({ status: 'accepted', kind: 'safety.incident.report', result: { type: 'Incident' } })
    for (const secret of [ANNA, A.anna, 'cut at the press', 'tablet of the hall']) expect(JSON.stringify(answer.body)).not.toContain(secret)
    const id = answer.body.event.result.id as string
    expect(await admin(`SELECT "reportedByWorkerId", "deviceId", "reportedVia"::text AS via, "siteId" FROM "Incident" WHERE id = $1`, [id])).toEqual([{ reportedByWorkerId: A.anna, deviceId: A.tablet, via: 'FLOOR', siteId: A.site }])
    expect(await peopleOf(id)).toEqual([ANNA])
    // Sent again, by the tablet or by who signs in after: the same one.
    expect((await alone(event)).body.event).toMatchObject({ status: 'duplicate', result: { id } })
    expect((await send('ben', event))[0]).toMatchObject({ status: 'duplicate', result: { id } })
  })

  it('nobody can say who pressed: a colleague who is not named yet', async () => {
    const answer = await alone(reportOf(HURT, { occurredAt: ago(400) }))
    const id = answer.body.event.result.id as string
    expect(await admin(`SELECT "reportedByWorkerId", "deviceId" FROM "Incident" WHERE id = $1`, [id])).toEqual([{ reportedByWorkerId: null, deviceId: A.tablet }])
    expect(await peopleOf(id)).toEqual(['A colleague'])
  })

  it('one that the server cannot take is kept as the presser’s and reaches the safety people', async () => {
    const event = reportOf(GONE)
    expect((await alone(event)).body.event).toMatchObject({ status: 'refused', refusal: { id: expect.any(String) } })
    const [row] = await refusedRows(event)
    expect(row!.payload).toMatchObject({ pressedBy: A.anna })
    expect((await listed()).some((report) => report.id === row!.id)).toBe(true)
    expect((await ok('hr', 'POST', `/safety/incidents/refused/${row!.id}/open`)).report.sender).toBe(ANNA)
  })

  it('it opens nothing else: no other kind, no second event, no other device, no request from another page', async () => {
    const tablet = await tabletOf()
    expect((await alone(reportOf({ code: 'BN-AB-000123-7', good: 1 }, { kind: 'production.scan.report' }), tablet)).status).toBe(400)
    expect((await tablet.post('/floor/sync/device', { event: reportOf(HURT), events: [reportOf(HURT)] })).status).toBe(400)
    expect((await tablet.post('/floor/sync', { events: [reportOf(HURT)] })).status).toBe(401)
    expect((await tablet.get('/floor/sync')).status).toBe(401)
    expect((await alone(reportOf(HURT), await tabletOf(null))).status).toBe(401)
    expect((await alone(reportOf(HURT), await tabletOf(mintSiteToken(A.tenant, A.site, newId()).value))).status).toBe(401)
    const bare = await h.app.inject({ method: 'POST', url: '/floor/sync/device', cookies: { [DEVICE_COOKIE]: deviceToken }, payload: { event: reportOf(HURT) } })
    expect(bare.statusCode).toBe(403)
  })

  it('the tablet alone and who signs in send it in the same second: one incident, one answer for both, and no "did not arrive"', async () => {
    for (let turn = 0; turn < 8; turn++) {
      const event = reportOf(HURT)
      const before = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Incident"`))[0]!.n
      const [one, [two]] = await Promise.all([alone(event), send('ben', event)])
      expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Incident"`))[0]!.n, `turn ${turn}`).toBe(before + 1)
      expect([one.body.event.status, two!.status].sort(), `turn ${turn}`).toEqual(['accepted', 'duplicate'])
      expect(one.body.event.result.id).toBe(two!.result.id)
      expect(await refusedRows(event)).toEqual([])
    }
  })
})
