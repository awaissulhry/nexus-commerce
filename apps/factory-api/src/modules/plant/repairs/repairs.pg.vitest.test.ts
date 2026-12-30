import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedAndon, type AndonSeed } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedPlant, type PlantSeed } from '../../../../../../packages/factory-db/seed/plant'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { switchOnPerformance } from '../../people/privacy/testing/performance-gate'
import { systemContext } from '../../../platform/outbox/system'

/**
 * A repair is one record from "broken" to "works again" on the local stack with the app's real routes: a throwaway PostgreSQL 17
 * database from the migrations (row-level security and the guards are real), made-up machines, workers and tablets, and a real
 * maintenance lead with two-factor for the signature. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/plant/repairs`.
 */

let h: Harness
let app: FastifyInstance
let plant: PlantSeed
let andon: AndonSeed

const ns = 'plant-repairs'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  actor: idOf('actor'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  sew1Station: idOf('site:A1:station:SEW-01'),
  sew2Station: idOf('site:A1:station:SEW-02'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  e2: idOf('people:employee:A1:2'),
  e3: idOf('people:employee:A1:3'),
  teamL1A: idOf('people:team:A1:L1-A'),
  sewTablet: newId(),
  techTablet: newId(),
}
const TENANT: TestTenant = { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'A' }] }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: A.actor, grants: [grant(permissions)] })
const floor = (permissions: Permission[], actorId: string, deviceId: string): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const TECHNICIAN: Permission[] = ['plant.view', 'plant.machines.manage', 'plant.report', 'plant.requests.triage', 'plant.jobs.manage', 'plant.jobs.work', 'production.calls.view', 'production.calls.answer', 'purchasing.requests.ask']
const SESSIONS: Record<string, SessionContext> = {
  tech: office(TECHNICIAN),
  other: { ...office(TECHNICIAN), actorId: newId() } as SessionContext,
  leader: office(['plant.view', 'plant.report', 'plant.requests.triage']),
  noCalls: office(TECHNICIAN.filter((permission) => !permission.startsWith('production.calls'))),
  viewer: office(['plant.view']),
  techToday: office([...TECHNICIAN, 'home.view']),
  leaderToday: office(['home.view', 'plant.view', 'plant.requests.triage', 'production.calls.view']),
  leaderNoCalls: office(['home.view', 'plant.view', 'plant.requests.triage']),
  station: floor(['floor.work', 'plant.report'], idOf('worker:A1:operator'), A.sewTablet),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `d-${run}-${++keys}`
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const refusalOf = (error: Json): string => String(error.issues?.[0]?.path ?? '')
const requestRow = async (id: string) => (await admin('SELECT status::text AS status, "acknowledgedAt", "onTheWayAt", "onTheWayById", "confirmedWorksAt", "reportedById", "reportedByWorkerId", "stationId", "jobId" FROM "MaintenanceRequest" WHERE id = $1', [id]))[0]!
const jobRow = async (id: string) => (await admin('SELECT status::text AS status, "startedAt", "handedBackAt", "closedAt", "workDone", "failureCode", "minutesSpent", "assigneeId", "waitsFor", "partRequestId" FROM "MaintenanceJob" WHERE id = $1', [id]))[0]!
const machineStatus = async (id: string) => (await admin('SELECT status::text AS status, "statusReason" FROM "Machine" WHERE id = $1', [id]))[0]!
const outbox = (type: string, subject: string) => admin(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 AND subject = $3 ORDER BY "occurredAt", id`, [A.tenant, type, subject])

let sewMachine: string
let pressMachine: string
let maintenance: { browser: Browser; secret: string }

beforeAll(async () => {
  h = await startHarness('plant_repairs')
  await seedCore({ db: h.database, namespace: ns })
  await seedPrivacy({ db: h.database, namespace: ns })
  await seedProduction({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  andon = await seedAndon({ db: h.database, namespace: ns })
  plant = await seedPlant({ db: h.database, namespace: ns })
  ;[sewMachine, pressMachine] = plant.machineIds
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'Sewing tablet 1', 'TABLET', 'ACTIVE', now())`, [A.sewTablet, A.tenant, A.companyA, A.siteA1, A.sew1Station])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'Maintenance tablet', 'TABLET', 'ACTIVE', now())`, [A.techTablet, A.tenant, A.companyA, A.siteA1, A.sew2Station])
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  const user = await addUser(h, TENANT, { email: `maintenance-${run}@example.test`, role: 'maintenance' })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(TENANT.slug, user.email, user.password)
  if (signed.body.status !== 'signed_in') throw new Error(`sign-in: ${signed.status} ${JSON.stringify(signed.body)}`)
  maintenance = { browser, secret: await enrolTotp(h, browser) }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const list = async (session = 'tech', query = '') => (await ok(session, 'GET', `/plant/repairs${query}`)) as { repairs: Json[]; tiles: Json; may: Json }
const rowOf = async (id: string, session = 'tech') => (await list(session)).repairs.find((row) => row.id === id || row.requestId === id || row.callId === id)!
const press = (id: string, act: string, body: Json = {}, session = 'tech') => ok(session, 'POST', `/plant/repairs/${id}/${act}`, body)
const refusedPress = async (id: string, act: string, body: Json = {}, session = 'tech', status = 409) => refusalOf(await no(session, 'POST', `/plant/repairs/${id}/${act}`, body, status))
const reportSewing = async (words: string, more: Json = {}) => (await ok('station', 'POST', '/plant/requests', { machineId: sewMachine, description: words, down: false, ...more }, 201)).request.id as string

describe('one row from broken to works again', () => {
  let request: string

  it('lists the reports, the job and the call for help, the machine that is not safe first', async () => {
    const { repairs, tiles, may } = await list()
    expect(repairs[0]).toMatchObject({ notSafe: true, machine: { id: pressMachine } })
    request = plant.requestIds[0]
    expect(repairs.find((row) => row.requestId === request)).toMatchObject({ state: 'REPORTED', machine: { id: sewMachine }, job: null, acts: ['GO', 'WORKS', 'WAIT'] })
    expect(repairs.find((row) => row.callId === andon.callIds[1])).toMatchObject({ state: 'CALLED', machine: null, acts: ['GO'] })
    expect(tiles).toMatchObject({ locked: 1 })
    expect(may).toEqual({ askToBuy: true, report: true })
  })

  it('names a worker only where the site may name workers', async () => {
    const before = await rowOf(request)
    expect(before).toMatchObject({ workerHidden: true })
    expect(before.reportedBy).toMatch(/SEW-01/)
    const off = await switchOnPerformance(async (sql, values) => admin(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
    const named = await rowOf(request)
    expect(named.workerHidden).toBe(false)
    expect(named.reportedBy).not.toMatch(/SEW-01/)
    await off()
  })

  it('leaves the calls out for one who may not see calls, and shows no press to one who does not repair', async () => {
    expect((await list('noCalls')).repairs.some((row) => row.state === 'CALLED')).toBe(false)
    expect((await list('leader')).repairs.every((row) => row.acts.length === 0)).toBe(true)
    await no('leader', 'POST', `/plant/repairs/${request}/go`, {}, 403)
    await no('viewer', 'POST', `/plant/repairs/${request}/works-again`, { found: 'REPAIRED' }, 403)
  })

  it('on Today who only sorts the reports has a machine until a job is made of it; who repairs has it until somebody goes', async () => {
    const rows = async (session: string) => ((await ok(session, 'GET', '/home/today?limit=200&kind=MACHINE_BROKEN')).items as Json[]).map((row) => row.record.id as string)
    const withJob = (await list()).repairs.filter((row) => row.job !== null && row.requestId !== null && row.state === 'REPORTED').map((row) => row.requestId as string)
    expect(withJob.length).toBeGreaterThan(0)
    expect(await rows('techToday')).toEqual(expect.arrayContaining([request, ...withJob]))
    const leader = await rows('leaderToday')
    expect(leader).toContain(request)
    for (const id of withJob) expect(leader).not.toContain(id)
    // Nobody of the office repairs here any more: the machine stays with who sorts, and is never nobody's.
    const status = (to: string) => admin(`UPDATE "User" u SET status = $2::text::"UserStatus" FROM "RoleAssignment" r JOIN "Role" o ON o.id = r."roleId" WHERE r."userId" = u.id AND u."tenantId" = $1 AND o.key = 'maintenance'`, [A.tenant, to])
    await status('SUSPENDED')
    expect(await rows('leaderToday')).toEqual(expect.arrayContaining([request, ...withJob]))
    await status('ACTIVE')
    expect(await rows('leaderToday')).toEqual(leader)
    // A call for help is only for who may see the calls.
    expect(leader).toContain(andon.callIds[1])
    expect(await rows('leaderNoCalls')).not.toContain(andon.callIds[1])
  })

  it('"I go" says seen and on the way in one press; taking it back leaves the report as nobody had touched it', async () => {
    await press(request, 'go')
    expect(await requestRow(request)).toMatchObject({ status: 'ACKNOWLEDGED', onTheWayById: A.actor })
    expect(await rowOf(request)).toMatchObject({ state: 'GOING', mine: true, acts: ['WORKS', 'WAIT', 'NOT_GOING'] })
    expect(await refusedPress(request, 'go')).toBe('refusal/REPAIR_NOT_NOW')
    expect(await refusedPress(request, 'not-going', {}, 'other')).toBe('refusal/REPAIR_NOT_YOURS')
    await press(request, 'not-going')
    expect(await requestRow(request)).toMatchObject({ status: 'NEW', acknowledgedAt: null, onTheWayAt: null, onTheWayById: null })
    expect((await outbox('maintenance_request.progressed', request)).at(-1)!.payload).toMatchObject({ step: 'NOT_ON_THE_WAY' })
  })

  it('waits for a part in words, the part comes, and it works again: one job, closed, its minutes counted from "I go"', async () => {
    await press(request, 'go')
    await admin(`UPDATE "MaintenanceRequest" SET "onTheWayAt" = NULL, "onTheWayById" = NULL WHERE id = $1`, [request])
    await admin(`UPDATE "MaintenanceRequest" SET "onTheWayAt" = now() - interval '25 minutes', "onTheWayById" = $2 WHERE id = $1`, [request, A.actor])
    const waiting = await press(request, 'wait', { part: 'Needle bar' })
    expect(await jobRow(waiting.repairId)).toMatchObject({ status: 'WAITING_PARTS', waitsFor: 'Needle bar', assigneeId: A.actor })
    expect(await rowOf(request)).toMatchObject({ id: waiting.repairId, state: 'WAITS', waitsFor: { part: 'Needle bar', asked: null }, acts: ['PART_HERE', 'WORKS'] })
    // The part is asked of the buyers while the repair waits: the row says what became of the request.
    const [item] = await admin(`SELECT id, "baseUom"::text AS uom FROM "Item" WHERE "tenantId" = $1 LIMIT 1`, [A.tenant])
    const asked = newId()
    expect(item).toBeDefined()
    await admin(`INSERT INTO "PurchaseRequest" (id, "tenantId", "companyId", "siteId", "requestedById", "requestedAt", "itemId", quantity, uom, "needDate", reason, "updatedAt") VALUES ($1, $2, $3, $4, $5, now(), $6, 1, $7::"Uom", current_date + 3, 'A made-up part', now())`, [asked, A.tenant, A.companyA, A.siteA1, A.actor, item!.id, item!.uom])
    await no('tech', 'POST', `/plant/repairs/${request}/wait`, { part: 'Needle bar', partRequestId: newId() }, 400)
    await press(request, 'wait', { part: 'Needle bar, long', partRequestId: asked })
    expect(await rowOf(request)).toMatchObject({ state: 'WAITS', waitsFor: { part: 'Needle bar, long', asked: { status: 'OPEN', comesOn: null } } })
    // The id the page read before the job was made still finds the repair.
    await press(request, 'part-here')
    await press(request, 'works-again', { found: 'REPAIRED', done: 'New needle bar' })
    const job = await jobRow(waiting.repairId)
    expect(job).toMatchObject({ status: 'CLOSED', workDone: 'New needle bar', failureCode: null })
    expect(job.minutesSpent).toBeGreaterThanOrEqual(24)
    expect(await machineStatus(sewMachine)).toMatchObject({ status: 'RUNNING' })
    expect(await rowOf(request)).toMatchObject({ state: 'WORKS', done: { words: 'New needle bar', nothingFound: false }, acts: ['OPEN_AGAIN'] })
  })

  it('opens the same repair again after it was closed, and never a job by hand', async () => {
    const row = await rowOf(request)
    await ok('station', 'POST', `/plant/floor/requests/${request}/works`, {})
    expect((await requestRow(request)).confirmedWorksAt).not.toBeNull()
    await press(row.id, 'open-again')
    expect(await jobRow(row.id)).toMatchObject({ status: 'IN_PROGRESS', closedAt: null, handedBackAt: null, workDone: null })
    expect((await requestRow(request)).confirmedWorksAt).toBeNull()
    expect(await machineStatus(sewMachine)).toMatchObject({ status: 'UNDER_MAINTENANCE' })
    // The database itself: a closed job takes nothing else with the opening, and stays closed for the floor role.
    await press(row.id, 'works-again', { found: 'NOTHING_FOUND' })
    expect(await jobRow(row.id)).toMatchObject({ status: 'CLOSED', failureCode: 'NOTHING_FOUND', workDone: 'Nothing found, we watch it.' })
    await expect(admin(`UPDATE "MaintenanceJob" SET problem = 'Another story', status = 'IN_PROGRESS', "closedAt" = NULL, "closedById" = NULL, "handedBackAt" = NULL, "handedBackById" = NULL, "workDone" = NULL, "machineAfter" = NULL, "failureCode" = NULL, "minutesSpent" = NULL WHERE id = $1`, [row.id])).rejects.toThrow(/opens again with its own facts/)
    await expect(admin(`UPDATE "MaintenanceJob" SET problem = 'Another story' WHERE id = $1`, [row.id])).rejects.toThrow(/never changes/)
    await admin(`UPDATE "Machine" SET note = 'x' WHERE id = $1`, [sewMachine])
  })

  it('a job somebody planned: "I go" starts it, taking it back gives the machine its old state and reason', async () => {
    await ok('tech', 'POST', '/plant/requests', { machineId: sewMachine, description: 'It stops', down: true }, 201)
    const down = await machineStatus(sewMachine)
    expect(down).toMatchObject({ status: 'DOWN' })
    const id = (await list()).repairs.find((row) => row.words === 'It stops')!.requestId
    const planned = (await ok('leader', 'POST', `/plant/requests/${id}/job`, { version: 1, plan: true }, 201)).job
    await press(planned.id, 'go')
    expect(await jobRow(planned.id)).toMatchObject({ status: 'IN_PROGRESS', assigneeId: A.actor })
    expect(await machineStatus(sewMachine)).toMatchObject({ status: 'UNDER_MAINTENANCE' })
    await press(planned.id, 'not-going')
    expect(await jobRow(planned.id)).toMatchObject({ status: 'PLANNED', startedAt: null, assigneeId: null })
    expect(await machineStatus(sewMachine)).toEqual(down)
    await press(planned.id, 'works-again', { found: 'REPAIRED' })
    expect(await jobRow(planned.id)).toMatchObject({ status: 'CLOSED', workDone: 'Repaired.' })
  })
})

describe('a machine that was marked unsafe', () => {
  it('works again only with a technician who signs, with a fresh code and what they checked', async () => {
    const repair = await rowOf(plant.requestIds[1])
    expect(repair.notSafe).toBe(true)
    // `tech` here holds every right but the signature.
    expect(repair.acts).not.toContain('WORKS')
    await no('tech', 'POST', `/plant/repairs/${repair.id}/works-again`, { found: 'REPAIRED', checked: 'The guard is back' }, 403)
    const url = `/plant/repairs/${repair.id}/works-again`
    const noWords = await maintenance.browser.post(url, { found: 'REPAIRED' })
    expect(noWords.status, JSON.stringify(noWords.body)).toBe(400)
    const noCode = await maintenance.browser.post(url, { found: 'REPAIRED', checked: 'The guard is back and holds' })
    expect(noCode.status, JSON.stringify(noCode.body)).toBeGreaterThanOrEqual(400)
    expect(await machineStatus(pressMachine)).toMatchObject({ status: 'DO_NOT_USE' })
    await stepUp(h, maintenance.browser, maintenance.secret)
    const signed = await maintenance.browser.post(url, { found: 'REPAIRED', checked: 'The guard is back and holds' })
    expect(signed.status, JSON.stringify(signed.body)).toBe(200)
    expect(await machineStatus(pressMachine)).toMatchObject({ status: 'RUNNING' })
    const [row] = await admin('SELECT "signedSafeById", "signedSafeNote" FROM "MaintenanceRequest" WHERE id = $1', [plant.requestIds[1]])
    expect(row).toMatchObject({ signedSafeNote: 'The guard is back and holds' })
    expect(row!.signedSafeById).not.toBeNull()
  })
})

describe('a call for help about a machine', () => {
  it('becomes the report of its machine when somebody goes, and is solved when the machine works', async () => {
    const type = (await admin(`SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'MACHINE'`, [A.siteA1]))[0]!.id
    const sent = await ok('station', 'POST', '/production/calls/station', { typeId: type, clientEventId: newId(), note: 'The needle breaks' }, 201)
    const callId = sent.call.id as string
    const row = await rowOf(callId)
    expect(row).toMatchObject({ state: 'CALLED', words: 'The needle breaks', machinesThere: [{ id: sewMachine }] })
    await no('noCalls', 'POST', `/plant/repairs/${callId}/go`, {}, 404)
    await press(callId, 'go')
    const [call] = await admin('SELECT status::text AS status, "outcomeRecordType", "outcomeRecordId" FROM "HelpCall" WHERE id = $1', [callId])
    expect(call).toMatchObject({ status: 'ON_THE_WAY', outcomeRecordType: 'MaintenanceRequest' })
    const report = await requestRow(call!.outcomeRecordId)
    // The one who called reported it, not the technician who answers.
    expect(report).toMatchObject({ status: 'ACKNOWLEDGED', reportedById: null, onTheWayById: A.actor, stationId: A.sew1Station })
    expect((await list()).repairs.filter((one) => one.callId === callId || one.words === 'The needle breaks')).toHaveLength(1)
    await press(callId, 'works-again', { found: 'REPAIRED' })
    const [after] = await admin('SELECT status::text AS status, "resolutionCode" FROM "HelpCall" WHERE id = $1', [callId])
    expect(after).toEqual({ status: 'SOLVED', resolutionCode: 'FIXED' })
  })

  it('asks which machine when the bench has none or more than one, and joins the repair the machine has already', async () => {
    const callId = andon.callIds[1]
    expect((await rowOf(callId)).machinesThere).toHaveLength(0)
    expect(await refusedPress(callId, 'go')).toBe('refusal/REPAIR_WHICH_MACHINE')
    const open = await reportSewing('It is loud')
    await press(callId, 'go', { machineId: sewMachine })
    const [call] = await admin('SELECT "outcomeRecordId" FROM "HelpCall" WHERE id = $1', [callId])
    expect(call!.outcomeRecordId).toBe(open)
    expect((await list()).repairs.filter((row) => row.machine?.id === sewMachine && row.state === 'GOING')).toHaveLength(1)
  })
})

describe('a retired machine', () => {
  it('comes back in use with its number and history, never past a lock, and only by who keeps the machines', async () => {
    const [table] = await admin(`SELECT id, version FROM "Machine" WHERE id = $1`, [plant.machineIds[2]])
    const retired = (await ok('tech', 'POST', `/plant/machines/${table!.id}/retire`, { version: table!.version, reason: 'Sold' })).machine
    await no('leader', 'POST', `/plant/machines/${table!.id}/back-in-use`, { version: retired.version }, 403)
    await expect(admin(`UPDATE "Machine" SET status = 'RUNNING', make = 'Another' WHERE id = $1`, [table!.id])).rejects.toThrow(/takes it back in use, running, and changes nothing else/)
    await expect(admin(`UPDATE "Machine" SET status = 'DOWN' WHERE id = $1`, [table!.id])).rejects.toThrow(/takes it back in use, running/)
    const back = await ok('tech', 'POST', `/plant/machines/${table!.id}/back-in-use`, { version: retired.version })
    expect(back).toMatchObject({ machine: { status: 'RUNNING', assetNumber: retired.assetNumber, statusReason: null }, endedPlans: 0 })
    await no('tech', 'POST', `/plant/machines/${table!.id}/back-in-use`, { version: back.machine.version }, 409)
  })
})

describe('who is told', () => {
  it('tells the office person who reported it that the machine works, and not the technician about their own answer', async () => {
    const reporter = await addUser(h, TENANT, { email: `reporter-${run}@example.test`, role: 'floor_supervisor' })
    SESSIONS.reporter = { ...office(['plant.view', 'plant.report']), actorId: reporter.id } as SessionContext
    const id = (await ok('reporter', 'POST', '/plant/requests', { machineId: pressMachine, description: 'It smells burnt', down: false }, 201)).request.id
    const done = await press(id, 'works-again', { found: 'REPAIRED' })
    const [event] = await admin(`SELECT id, type, "tenantId", "companyId", "siteId", subject, payload FROM "OutboxEvent" WHERE type = 'maintenance_job.moved' AND subject = $1 AND payload->>'move' = 'handBack'`, [done.repairId])
    await fanOut(callerFor(h.database, systemContext(A.tenant, `test-${event!.id}`)), { eventId: event!.id, type: event!.type, tenantId: event!.tenantId, companyId: event!.companyId, siteId: event!.siteId, subject: event!.subject, payload: event!.payload } as never)
    const notices = await admin(`SELECT "userId", "messageKey" FROM "Notification" WHERE "tenantId" = $1 AND "messageKey" = 'notifications.plant.worksAgain'`, [A.tenant])
    expect(notices).toEqual([{ userId: reporter.id, messageKey: 'notifications.plant.worksAgain' }])
  })
})

describe('a symptom that was tapped, nothing typed', () => {
  it('stands on Today in the language of who reads, with the factory’s own word for it', async () => {
    const id = (await ok('station', 'POST', '/plant/requests', { machineId: sewMachine, symptomId: plant.symptomIds['THREAD_BREAKS'], down: false }, 201)).request.id as string
    const [breaks] = await admin(`SELECT "labelIt", "labelEn" FROM "MachineSymptom" WHERE id = $1`, [plant.symptomIds['THREAD_BREAKS']])
    const row = async () => JSON.stringify(((await ok('techToday', 'GET', '/home/today?limit=200&kind=MACHINE_BROKEN')).items as Json[]).find((item) => item.record.id === id))
    const italian = await row()
    expect([italian.includes(breaks!.labelIt), italian.includes(breaks!.labelEn)]).toEqual([true, false])
  })
})
