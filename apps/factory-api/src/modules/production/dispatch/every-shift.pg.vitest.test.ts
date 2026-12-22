import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { REST_CARD, namedCardKey, wholeCardKey } from '@nexus/factory-domain/production/dispatch/rules'
import { UNDO_WINDOW_MS } from '@nexus/factory-domain/production/scans/rules'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCalendar } from '../../../../../../packages/factory-db/seed/calendar'
import { seed as seedPeople } from '../../../../../../packages/factory-db/seed/people'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seed as seedSkills } from '../../../../../../packages/factory-db/seed/skills'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
// ---- B-W2b-F53: this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * Dispatch every shift (B-W2b-49; MES-022, -023, -025 … -028, -031, -032, -033) through the app's real routes on a throwaway
 * PostgreSQL 17 database from the migrations (runtime and floor logins, row-level security and the …_floor_work_w2b_guards
 * triggers real), on the factory-db seeds' plant A1: v1 published (SEED-WO-0001 sewn on line L1 on the 17th), its people and
 * skills. The clock is fixed at Tuesday 17 Nov 2026 09:00 UTC (10:00 at the plant). Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/dispatch`.
 */

const NOW = new Date('2026-11-17T09:00:00.000Z')
const DAY = '2026-11-17'
const NS = 'w2b49-dispatch'
const idOf = (key: string) => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const siteA1 = idOf('site:A1')
const siteA2 = newId()
const lineL1 = idOf('site:A1:line:L1')
const lineL2 = newId()
const sew1 = idOf('site:A1:station:SEW-01')
const sew2 = idOf('site:A1:station:SEW-02')
const sew3 = newId()
const qc1 = idOf('site:A1:station:QC-01')
const operator = idOf('worker:A1:operator')
const lead = idOf('worker:A1:lead')
const sewingTablet = newId()
const secondTablet = newId()

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let sewing: string
let cutting: string
let packing: string
let inspection: string

const OFFICE: Permission[] = ['production.dispatch.view', 'production.dispatch.manage', 'production.dispatch.handover', 'workorders.view']
const FLOOR: Permission[] = ['floor.work', 'floor.lead', 'production.dispatch.view', 'production.dispatch.manage', 'production.dispatch.handover']
const grant = (permissions: Permission[], sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies: 'all', sites, parties: 'all' })
const floorGrant = (permissions: Permission[]): Grant[] => [{ permissions, companies: [companyA], sites: [siteA1], parties: 'all' }]
const SESSIONS: Record<string, SessionContext> = {
  supervisor: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(OFFICE)] },
  viewer: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(['production.dispatch.view', 'workorders.view'])] },
  elsewhere: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(OFFICE, [siteA2])] },
  noRight: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(['workorders.view'])] },
  operatorTablet: { audience: 'floor', tenantId: T, actorId: operator, siteId: siteA1, deviceId: sewingTablet, grants: floorGrant(['floor.work']) },
  secondStation: { audience: 'floor', tenantId: T, actorId: lead, siteId: siteA1, deviceId: secondTablet, grants: floorGrant(['floor.work']) },
  leadTablet: { audience: 'floor', tenantId: T, actorId: lead, siteId: siteA1, deviceId: sewingTablet, grants: floorGrant(FLOOR) },
  // owr-s5-2 step 2: the team leader's phone that may take back its own give, and the same person on another phone.
  leadTakesBack: { audience: 'floor', tenantId: T, actorId: lead, siteId: siteA1, deviceId: sewingTablet, grants: floorGrant([...FLOOR, 'production.baskets.takeBackOwn']) },
  leadOtherPhone: { audience: 'floor', tenantId: T, actorId: lead, siteId: siteA1, deviceId: secondTablet, grants: floorGrant([...FLOOR, 'production.baskets.takeBackOwn']) },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const run = randomBytes(4).toString('hex')
let keys = 0
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await db.admin.query(sql, values)).rows as Row[]
const call = (session: string, method: Method, url: string, payload?: unknown, key?: string) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'POST' ? { 'idempotency-key': key ?? `dispatch-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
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
const paths = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.path))
const board = (session = 'supervisor', query = '') => ok(session, 'GET', `/production/dispatch/board?siteId=${siteA1}${query}`)
const stationOf = (answer: Json, id: string): Json => answer.lines.flatMap((line: Json) => line.stations).concat(answer.otherStations).find((station: Json) => station.id === id)
const loadOf = (answer: Json, id = lineL1): Json => answer.lines.find((line: Json) => line.id === id).load
const operationCard = (answer: Json, operationId: string): Json | undefined => [...answer.notAssigned, ...answer.lines.flatMap((line: Json) => line.stations.flatMap((station: Json) => station.cards)), ...answer.otherStations.flatMap((station: Json) => station.cards)].find((card: Json) => card.operation.id === operationId)
const assign = (body: Json, session = 'supervisor', status = 201) => ok(session, 'POST', '/production/dispatch/assignments', { date: DAY, ...body }, status)
const move = (body: Json, session = 'supervisor') => ok(session, 'POST', '/production/dispatch/moves', { date: DAY, ...body })
const rowsOfDay = () => admin(`SELECT * FROM "DispatchAssignment" WHERE "tenantId" = $1 AND "workDate" = $2::date`, [T, DAY])
/** The day's rows go: each scenario starts from the plan alone. */
const clearDay = () => admin(`DELETE FROM "DispatchAssignment" WHERE "tenantId" = $1`, [T])
const outbox = (type: string) => admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id', [T, type])
const audits = (action: string) => admin<{ recordId: string; reason: string | null; after: Json }>('SELECT "recordId", reason, after FROM "AuditLog" WHERE "tenantId" = $1 AND action = $2 ORDER BY at, id', [T, action])
const setRule = (rule: 'FREE' | 'WARN' | 'STRICT') => admin(`UPDATE "ProductionSettings" SET "skippedOperationRule" = $1::"FloorRuleMode" WHERE id = $2`, [rule, siteA1])

async function employeeOf(workerId: string): Promise<string> {
  return (await admin<{ employeeId: string }>('SELECT "employeeId" FROM "Worker" WHERE id = $1', [workerId]))[0]!.employeeId
}

async function clockEvent(employeeId: string, workerId: string | null, kind: 'IN' | 'OUT', at: Date, source: 'OFFLINE' | 'MANUAL' = 'OFFLINE'): Promise<void> {
  const manual = source === 'MANUAL'
  await admin(
    `INSERT INTO "ClockEvent" (id, "tenantId", "companyId", "siteId", "employeeId", "workerId", "deviceId", kind, source, "occurredAt", "deviceTime", "receivedAt", flags, "clientEventId", reason, "createdById")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::"ClockEventKind", $9::"ClockEventSource", $10, $11, $10, '{}', $12, $13, $14)`,
    [newId(), T, companyA, siteA1, employeeId, workerId, manual ? null : sewingTablet, kind, source, at, manual ? null : at, manual ? null : `clock-${run}-${++keys}`, manual ? 'Forgot to clock out' : null, manual ? newId() : null],
  )
}

async function openAttendance(): Promise<void> {
  const notice = (await admin<{ id: string }>(`SELECT id FROM "PrivacyNotice" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'WORKER_FLOOR' AND status = 'PUBLISHED'`, [T, companyA]))[0]!.id
  const dpia = (await admin<{ id: string }>(`SELECT id FROM "PrivacyDpia" WHERE "tenantId" = $1 AND "companyId" = $2 AND status = 'STORED'`, [T, companyA]))[0]!.id
  await admin(
    `INSERT INTO "PeopleLegalGate" (id, "tenantId", "companyId", "siteId", purpose, basis, "basisReference", "noticeId", "dpiaId", "switchedOnAt", "switchedOnById", "updatedAt")
     VALUES ($1, $2, $3, $4, 'ATTENDANCE', 'NOT_REQUIRED', 'SAMPLE - made-up counsel opinion (art. 4 c.2)', $5, $6, $7, $8, now())`,
    [newId(), T, companyA, siteA1, notice, dpia, new Date('2026-11-01T00:00:00.000Z'), newId()],
  )
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  db = await migratedDatabase('dispatch_shift')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: NS })
  await seedCalendar({ db: database, namespace: NS })
  await seedSchedule({ db: database, namespace: NS })
  await seedPeople({ db: database, namespace: NS })
  await seedSkills({ db: database, namespace: NS })
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'Sewing tablet 1', 'TABLET', 'ACTIVE', now())`, [sewingTablet, T, companyA, siteA1, sew1])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'Sewing tablet 2', 'TABLET', 'ACTIVE', now())`, [secondTablet, T, companyA, siteA1, sew2])
  // A second line with a sewing station, for moves between lines.
  const centre = (await admin<{ workCentreId: string }>('SELECT "workCentreId" FROM "Station" WHERE id = $1', [sew1]))[0]!.workCentreId
  await admin(`INSERT INTO "Line" (id, "tenantId", "companyId", "siteId", code, name, status, "updatedAt") VALUES ($1, $2, $3, $4, 'L2', 'Made-up line two', 'ACTIVE', now())`, [lineL2, T, companyA, siteA1])
  await admin(`INSERT INTO "Station" (id, "tenantId", "companyId", "siteId", "lineId", "workCentreId", code, name, status, "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 'SEW-03', 'Made-up station', 'ACTIVE', now())`, [sew3, T, companyA, siteA1, lineL2, centre])
  const postBed = (await admin<{ id: string }>(`SELECT id FROM "MachineClass" WHERE "tenantId" = $1 AND code = 'POST_BED'`, [T]))[0]!.id
  // The post-bed asks an authorisation, as the office says (B-W2b-139: MachineClass.authorisationRequired; the seed's
  // authorisation of E1 on it no longer keeps the class at A1).
  await admin(`UPDATE "MachineClass" SET "authorisationRequired" = true, version = version + 1, "updatedAt" = now() WHERE id = $1`, [postBed])
  await admin(`INSERT INTO "Machine" (id, "tenantId", "companyId", "siteId", "stationId", "classId", "assetNumber", status, "statusSince", "updatedAt") SELECT $1, "tenantId", "companyId", "siteId", $2, $3, 'MADE-UP-PB-01', 'RUNNING', now(), now() FROM "Station" WHERE id = $2`, [newId(), sew3, postBed])
  const operations = await admin<{ id: string; code: string; workOrderId: string }>(`SELECT o.id, o.code, o."workOrderId" FROM "WorkOrderOperation" o JOIN "WorkOrder" w ON w.id = o."workOrderId" WHERE o."tenantId" = $1 AND w.number = 'SEED-WO-0001' ORDER BY o.seq`, [T])
  sewing = operations.find((row) => row.code === 'SEED-SEW-ASM')!.id
  cutting = operations.find((row) => row.code === 'SEED-CUT-LEA')!.id
  packing = operations.at(-1)!.id
  inspection = operations.find((row) => row.code === 'SEED-FIN-QC')!.id
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
  vi.useRealTimers()
}, 60_000)

describe('the board (MES-023, MES-031; design production.dispatch)', () => {
  it('shows the published work with no station yet, the rules, and the load from the planned people while attendance is off', async () => {
    const answer = await board()
    expect(answer).toMatchObject({ day: DAY, today: DAY, past: false, version: { number: 1 }, rules: { sequence: 'WARN', scanSubject: 'WORKER', namesWorkers: true }, attendance: { open: false }, mayManage: true, mayWriteHandover: true, words: null })
    const card = operationCard(answer, sewing)!
    expect(card).toMatchObject({ key: REST_CARD, stationId: null, lineId: lineL1, workOrder: { number: 'SEED-WO-0001', rush: false }, whole: false, operators: [] })
    expect(card.pieces).toBeGreaterThan(0)
    expect(Number(card.minutes)).toBeCloseTo(card.pieces * Number(card.standardMinutes), 1)
    expect(['IN_STOCK', 'ON_THE_WAY', 'MISSING', 'NOT_KNOWN']).toContain(card.material.state)
    // B-W2b-88: the seed's BOM ties the lining and the protector to sewing, so the flag is sewing's own material.
    expect(card.material.scope).toBe('OPERATION')
    expect(card.material.words).toMatch(/this operation uses/)
    expect(card.parallel).toBeNull()
    const load = loadOf(answer)
    expect(load).toMatchObject({ source: 'PLANNED', sourceWords: 'Planned people: clock-in is not switched on at this site.', absent: null })
    expect(load.queuedMinutes).toBe(Math.round(Number(card.minutes)))
    expect(load.words).toContain('Queued ')
    expect(stationOf(answer, sew1)).toMatchObject({ code: 'SEW-01', cards: [], operators: [] })
  })

  it('refuses a line of no site, what the caller may not reach, and any filter by person', async () => {
    expect((await call('noRight', 'GET', `/production/dispatch/board?siteId=${siteA1}`)).statusCode).toBe(403)
    expect((await call('elsewhere', 'GET', `/production/dispatch/board?siteId=${siteA1}`)).statusCode).toBe(404)
    expect((await call('operatorTablet', 'GET', `/production/dispatch/board?siteId=${siteA1}`)).statusCode).toBe(403)
    expect((await call('supervisor', 'GET', `/production/dispatch/board?siteId=${siteA1}&workerId=${operator}`)).statusCode).toBe(400)
    expect((await call('supervisor', 'GET', `/production/dispatch/board?siteId=${siteA1}&lineId=${newId()}`)).statusCode).toBe(400)
  })
})

describe('assigning (MES-023: the qualification check, Owner rule W1)', () => {
  it('puts an operator on a station, in one command with its audit and event, and the board names them with their level', async () => {
    await clearDay()
    await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })
    const before = (await outbox('dispatch.assignment_changed')).length
    const { assignment, overridden } = await assign({ workerId: operator, stationId: sew1 }, 'supervisor')
    expect(assignment).toMatchObject({ kind: 'STATION_OPERATOR', stationId: sew1, lineId: lineL1, workerId: operator, day: DAY, version: 1 })
    expect(overridden).toBe(false)
    const rows = await rowsOfDay()
    expect(rows.find((row) => row.id === assignment.id)).toMatchObject({ employeeId: await employeeOf(operator), overrideReason: null, sequence: null })
    const events = await outbox('dispatch.assignment_changed')
    expect(events).toHaveLength(before + 1)
    expect(events.at(-1)!.payload).toEqual({ siteId: siteA1, workDate: DAY, change: 'ASSIGNED', assignmentIds: [assignment.id], lineIds: [lineL1], stationIds: [sew1], workOrderId: null, workOrderOperationId: null })
    expect((await audits('production.assignOperator')).at(-1)).toMatchObject({ recordId: assignment.id })
    const lane = stationOf(await board(), sew1)
    expect(lane.operators).toEqual([expect.objectContaining({ workerId: operator, name: expect.any(String), level: 'CAN_DO', levelLabel: 'Can do', trainee: false, presence: 'UNKNOWN', reassign: false })])
    expect(lane.cards[0].operators).toEqual([expect.objectContaining({ workerId: operator, level: 'CAN_DO' })])
    // Nothing about a person's work beside the name.
    expect(Object.keys(lane.operators[0]).sort()).toEqual(['assignmentId', 'kind', 'level', 'levelLabel', 'name', 'overridden', 'presence', 'reassign', 'trainee', 'version', 'words', 'workerId'])
  })

  it('answers a repeated key from its receipt and refuses the same person twice', async () => {
    await clearDay()
    const key = `dispatch-${run}-repeat`
    const first = await call('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: sew2 }, key)
    expect(first.statusCode, first.body).toBe(201)
    const again = await call('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: sew2 }, key)
    expect(again.statusCode, again.body).toBe(201)
    expect(again.json().assignment.id).toBe(first.json().assignment.id)
    expect(await rowsOfDay()).toHaveLength(1)
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: sew2 }, 409))).toContain('refusal/ALREADY_ASSIGNED')
  })

  it('asks a reason for a missing skill, keeps it with who decided, and holds an authorisation whatever the reason', async () => {
    await clearDay()
    // The team lead keeps no cutting skill: at a WARN site (the default) a reason lets it go on.
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, workOrderOperationId: cutting }, 409))).toContain('refusal/OVERRIDE_REASON_NEEDED')
    const { assignment, overridden } = await assign({ workerId: lead, workOrderOperationId: cutting, overrideReason: 'Covering for the morning' })
    expect(overridden).toBe(true)
    expect((await rowsOfDay()).find((entry) => entry.id === assignment.id)).toMatchObject({ overrideReason: 'Covering for the morning', overrideById: (SESSIONS.supervisor as { actorId: string }).actorId })
    expect((await audits('production.assignOperator')).at(-1)).toMatchObject({ reason: 'Covering for the morning' })
    // A post-bed machine at SEW-03: that class asks an authorisation, and the lead holds none.
    const held = await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, stationId: sew3, overrideReason: 'Covering for the morning' }, 409)
    expect(paths(held)).toContain('refusal/NOT_AUTHORISED')
    expect((await assign({ workerId: operator, stationId: sew3 })).overridden).toBe(false)
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew3, workerId: lead } }, 409))).toContain('refusal/NOT_AUTHORISED')
    // The picker says the same before anyone drops anything.
    const picker = await ok('supervisor', 'GET', `/production/dispatch/operators?siteId=${siteA1}&stationId=${sew3}`)
    expect(picker.operators.find((person: Json) => person.workerId === lead)).toMatchObject({ decision: 'HOLD', overridable: false })
    expect(picker.operators.find((person: Json) => person.workerId === operator)).toMatchObject({ decision: 'ALLOW', words: null })
  })

  it('refuses a day that is over, another work centre, a station not of the site, a work order not released', async () => {
    await clearDay()
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: '2026-11-16', workerId: operator, stationId: sew1 }, 409))).toContain('refusal/PAST_DAY')
    // owr-s5-ov-c4 (pin moved; C49): another work centre is the override kit's warning now — passed with a reason (the C49 case below).
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: qc1, workOrderOperationId: sewing }, 409))).toContain('override/WRONG_WORK_CENTRE')
    expect((await call('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: newId() })).statusCode).toBe(404)
    expect((await call('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator })).statusCode).toBe(400)
    const draft = (await admin<{ id: string }>(`SELECT o.id FROM "WorkOrderOperation" o JOIN "WorkOrder" w ON w.id = o."workOrderId" WHERE o."tenantId" = $1 AND w.status = 'DRAFT' LIMIT 1`, [T]))[0]
    if (draft) expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, workOrderOperationId: draft.id }, 409))).toContain('refusal/NOT_RELEASED')
    expect((await call('viewer', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: sew1 })).statusCode).toBe(403)
  })

  it('names nobody at a site whose floor records name the station', async () => {
    await clearDay()
    await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'STATION' WHERE id = $1`, [siteA1])
    try {
      expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: operator, stationId: sew1 }, 409))).toContain('refusal/SITE_NAMES_NO_WORKERS')
      expect(paths(await no('supervisor', 'GET', `/production/dispatch/operators?siteId=${siteA1}&stationId=${sew1}`, undefined, 409))).toContain('refusal/SITE_NAMES_NO_WORKERS')
      expect((await board()).rules).toMatchObject({ scanSubject: 'STATION', namesWorkers: false })
      expect((await ok('operatorTablet', 'GET', '/production/dispatch/mine')).entries).toEqual([])
      // Work can still be placed at a station.
      expect((await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })).moved.stationId).toBe(sew1)
    } finally {
      await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'WORKER' WHERE id = $1`, [siteA1])
    }
  })
})

describe('moving work (MES-027: every move has Undo; design floor.mywork "shows the new order of work")', () => {
  it('moves a card to another station, the two stations\' lists follow at once, and the answer puts it back', async () => {
    await clearDay()
    const toFirst = await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })
    expect(toFirst).toMatchObject({ moved: { key: wholeCardKey(`station:${sew1}`), whole: true, stationId: sew1, lineId: lineL1 }, warnings: [] })
    expect((await ok('operatorTablet', 'GET', '/production/dispatch/station')).entries.map((entry: Json) => entry.operation.id)).toEqual([sewing])
    const moved = await move({ workOrderOperationId: sewing, from: toFirst.moved.key, to: { stationId: sew2 } })
    expect(moved.undo).toMatchObject({ from: wholeCardKey(`station:${sew2}`), to: { stationId: sew1, unplaced: false } })
    expect((await ok('operatorTablet', 'GET', '/production/dispatch/station')).entries).toEqual([])
    const second = await ok('secondStation', 'GET', '/production/dispatch/station')
    expect(second.entries.map((entry: Json) => entry.operation.id)).toEqual([sewing])
    expect(second.entries[0]).toMatchObject({ sequence: expect.objectContaining({ rule: 'WARN' }) })
    const { date: _date, ...undo } = moved.undo
    await move(undo)
    expect(stationOf(await board(), sew1).cards.map((card: Json) => card.operation.id)).toEqual([sewing])
    const off = await move({ workOrderOperationId: sewing, from: wholeCardKey(`station:${sew1}`), to: { unplaced: true } })
    expect(off.moved.key).toBe(REST_CARD)
    expect(await rowsOfDay()).toEqual([])
    expect(operationCard(await board(), sewing)).toMatchObject({ key: REST_CARD, lineId: lineL1 })
  })

  it('moves to another line through its station, and the load follows the work', async () => {
    await clearDay()
    const before = await board()
    const minutes = loadOf(before).queuedMinutes
    const moved = await move({ workOrderOperationId: sewing, from: REST_CARD, to: { lineId: lineL2 } })
    expect(moved.moved).toMatchObject({ stationId: sew3, lineId: lineL2 })
    const after = await board()
    expect(loadOf(after).queuedMinutes).toBe(0)
    expect(loadOf(after, lineL2).queuedMinutes).toBe(minutes)
    expect(stationOf(after, sew3).cards).toHaveLength(1)
    expect(Math.round(Number(stationOf(after, sew3).queuedMinutes))).toBe(minutes)
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: inspection, from: REST_CARD, to: { lineId: lineL2 } }, 409))).toContain('refusal/LINE_DOES_NOT_DO')
  })

  it('moves some bundles of a card and they come back with the undo', async () => {
    await clearDay()
    const whole = await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })
    const card = stationOf(await board(), sew1).cards[0]
    expect(card.bundles.length).toBeGreaterThan(0)
    const bundle = card.bundles[0]
    const moved = await move({ workOrderOperationId: sewing, from: whole.moved.key, bundleIds: [bundle.id], to: { stationId: sew2 } })
    expect(moved.moved).toMatchObject({ key: namedCardKey(`station:${sew2}`, null), bundleIds: [bundle.id] })
    const answer = await board()
    expect(stationOf(answer, sew2).cards[0]).toMatchObject({ whole: false, bundles: [expect.objectContaining({ id: bundle.id })], pieces: bundle.garments })
    expect(stationOf(answer, sew2).cards[0].pieces + stationOf(answer, sew1).cards.reduce((sum: number, entry: Json) => sum + entry.pieces, 0)).toBe(card.pieces)
    const { date: _date, ...undo } = moved.undo
    await move(undo)
    const back = await board()
    expect(stationOf(back, sew2).cards).toEqual([])
    expect(stationOf(back, sew1).cards[0]).toMatchObject({ pieces: card.pieces })
    expect(await rowsOfDay()).toHaveLength(1)
  })

  it('shows a card back in Not assigned when its station is switched off', async () => {
    await clearDay()
    await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew2 } })
    await admin(`UPDATE "Station" SET status = 'ARCHIVED' WHERE id = $1`, [sew2])
    try {
      const answer = await board()
      expect(stationOf(answer, sew2)).toBeUndefined()
      expect(answer.notAssigned.find((card: Json) => card.operation.id === sewing)).toMatchObject({ key: wholeCardKey(`station:${sew2}`), lineId: lineL1 })
    } finally {
      await admin(`UPDATE "Station" SET status = 'ACTIVE' WHERE id = $1`, [sew2])
    }
  })

  it('refuses a card that changed since it was read, another work centre, a reassign at an old version', async () => {
    await clearDay()
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: sewing, from: wholeCardKey(`station:${sew1}`), to: { stationId: sew2 } }, 409))).toContain('refusal/MOVED_ALREADY')
    // owr-s5-ov-c4 (pin moved; C49): another work centre is the override kit's warning now — passed with a reason (the C49 case below).
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: sewing, from: REST_CARD, to: { stationId: qc1 } }, 409))).toContain('override/WRONG_WORK_CENTRE')
    expect((await call('supervisor', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: sewing, from: REST_CARD, to: {} })).statusCode).toBe(400)
    expect((await call('leadTablet', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })).statusCode).toBe(403)
    const { assignment } = await assign({ workerId: operator, stationId: sew1 })
    expect(paths(await no('supervisor', 'POST', `/production/dispatch/assignments/${assignment.id}/reassign`, { version: 9, workerId: lead }, 409))).toContain('refusal/STALE')
  })
})

describe('sequence rules (MES-025)', () => {
  it("says on each entry what the site's rule makes of work that has not arrived", async () => {
    await clearDay()
    const tomorrow = '&date=2026-11-18'
    await setRule('STRICT')
    const held = operationCard(await board('supervisor', tomorrow), packing)!
    await setRule('WARN')
    const warned = operationCard(await board('supervisor', tomorrow), packing)!
    await setRule('FREE')
    const free = operationCard(await board('supervisor', tomorrow), packing)!
    await setRule('WARN')
    expect(held.state).toBe('WAITING_FOR_PREVIOUS')
    expect(held.sequence).toMatchObject({ rule: 'STRICT', state: 'HELD' })
    expect(held.sequence.words).toContain('strict sequence')
    expect(warned.sequence).toMatchObject({ rule: 'WARN', state: 'WARN' })
    expect(free.sequence).toMatchObject({ rule: 'FREE', state: 'CLEAR', words: null })
  })

  it('refuses a lane that puts an operation before the one it follows at a strict site, and warns at a warn site', async () => {
    await clearDay()
    const centre = (await admin<{ workCentreId: string }>('SELECT "workCentreId" FROM "Station" WHERE id = $1', [sew1]))[0]!.workCentreId
    const own = (await admin<{ workCentreId: string }>('SELECT "workCentreId" FROM "WorkOrderOperation" WHERE id = $1', [inspection]))[0]!.workCentreId
    // Two operations of one work order at one work centre (a frozen routing never gives the seeds that: the triggers step aside here).
    const centreOf = (value: string) => db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "WorkOrderOperation" SET "workCentreId" = '${value}' WHERE id = '${inspection}'; COMMIT`)
    await centreOf(centre)
    try {
      const sewn = await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })
      expect(sewn.warnings).toEqual([])
      const later = await move({ workOrderOperationId: inspection, from: REST_CARD, to: { stationId: sew1 } })
      expect(later.warnings).toEqual([])
      await setRule('STRICT')
      const refused = await no('supervisor', 'POST', '/production/dispatch/moves', { date: DAY, workOrderOperationId: inspection, from: later.moved.key, to: { stationId: sew1 }, position: 1 }, 409)
      expect(paths(refused)).toContain('refusal/SEQUENCE_ORDER')
      expect(stationOf(await board(), sew1).cards.map((card: Json) => card.operation.id)).toEqual([sewing, inspection])
      await setRule('WARN')
      const warned = await move({ workOrderOperationId: inspection, from: later.moved.key, to: { stationId: sew1 }, position: 1 })
      expect(warned.warnings).toHaveLength(1)
      expect(stationOf(await board(), sew1).cards.map((card: Json) => card.operation.id)).toEqual([inspection, sewing])
      // The station's own list follows the lane.
      expect((await ok('operatorTablet', 'GET', '/production/dispatch/station')).entries.map((entry: Json) => entry.operation.id)).toEqual([inspection, sewing])
      await setRule('FREE')
      expect((await move({ workOrderOperationId: inspection, from: later.moved.key, to: { stationId: sew1 }, position: 2 })).warnings).toEqual([])
    } finally {
      await setRule('WARN')
      await centreOf(own)
    }
  })
})

describe('My work (MES-022) and the material flag (MES-026)', () => {
  it('lists what the day names them for across stations, and nobody else\'s', async () => {
    await clearDay()
    expect((await ok('operatorTablet', 'GET', '/production/dispatch/mine'))).toMatchObject({ entries: [], next: null, words: 'Nothing is assigned to you today. Scan a bundle to work on it.' })
    // The operator of a station has what the plan queues there, with no card moved.
    await assign({ workerId: operator, stationId: sew1 })
    const planned = await ok('operatorTablet', 'GET', '/production/dispatch/mine')
    expect(planned.entries.map((entry: Json) => [entry.operation.id, entry.station.id])).toEqual([[sewing, sew1]])
    await clearDay()
    await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew2 } })
    await assign({ workerId: operator, stationId: sew2 })
    const mine = await ok('operatorTablet', 'GET', '/production/dispatch/mine')
    expect(mine.entries.map((entry: Json) => [entry.operation.id, entry.station.id])).toEqual([[sewing, sew2]])
    expect(mine.entries[0]).toMatchObject({ current: false, material: expect.objectContaining({ state: expect.any(String), icon: expect.any(String) }), sequence: expect.objectContaining({ rule: 'WARN' }) })
    expect(mine.words).toBeNull()
    expect((await ok('secondStation', 'GET', '/production/dispatch/mine')).entries).toEqual([])
  })

  it('carries the flag and the rule on the W2a lists too', async () => {
    await clearDay()
    const list = await ok('operatorTablet', 'GET', '/production/dispatch/station')
    expect(list.entries[0]).toMatchObject({ workOrder: { number: 'SEED-WO-0001' }, material: expect.objectContaining({ word: expect.any(String) }), sequence: expect.objectContaining({ rule: 'WARN' }) })
    const office = await ok('supervisor', 'GET', `/production/dispatch?lineId=${lineL1}`)
    expect(office.entries[0].material).toEqual(list.entries[0].material)
  })
})

describe('absence-aware dispatch and the load from the clock (MES-028, MES-031, the legal gate)', () => {
  it('reads nothing of the clock while the ATTENDANCE gate is off', async () => {
    await clearDay()
    await assign({ workerId: operator, stationId: sew1 })
    const answer = await board()
    expect(stationOf(answer, sew1).operators[0]).toMatchObject({ presence: 'UNKNOWN', reassign: false, words: null })
    expect(answer.attendance.open).toBe(false)
    const picker = await ok('supervisor', 'GET', `/production/dispatch/operators?siteId=${siteA1}&stationId=${sew1}`)
    expect(picker).toMatchObject({ clockedOnly: false, attendance: { open: false } })
    expect(picker.operators.every((person: Json) => person.clockedIn === null && person.onBreak === null)).toBe(true)
  })

  it('flags work whose operator is not clocked in, offers it for reassignment, and the viewer sees no one\'s standing', async () => {
    await openAttendance()
    await clockEvent(await employeeOf(lead), lead, 'IN', new Date('2026-11-17T07:00:00.000Z'))
    const answer = await board()
    const lane = stationOf(answer, sew1)
    expect(lane.operators[0]).toMatchObject({ workerId: operator, presence: 'NOT_IN', reassign: true, words: 'Not clocked in: reassign this work.' })
    expect(lane.reassign).toBe(true)
    expect(stationOf(await board('viewer'), sew1).operators[0]).toMatchObject({ presence: null, reassign: false, words: null })
  })

  it('lists only the people clocked in, with their level and no output, and hides a line too small to count', async () => {
    const picker = await ok('supervisor', 'GET', `/production/dispatch/operators?siteId=${siteA1}&stationId=${sew1}&workOrderOperationId=${sewing}`)
    expect(picker).toMatchObject({ clockedOnly: true, attendance: { open: true } })
    expect(picker.operators.map((person: Json) => person.workerId)).toEqual([lead])
    expect(Object.keys(picker.operators[0]).sort()).toEqual(['clockedIn', 'decision', 'level', 'levelLabel', 'name', 'onBreak', 'onThisLine', 'overridable', 'trainee', 'words', 'workerId'])
    expect(picker.operators[0]).toMatchObject({ clockedIn: true, onBreak: false, onThisLine: true })
    // One person in on the line: under the minimum group, no count and no minutes from the clock.
    expect(loadOf(await board())).toMatchObject({ source: 'PLANNED', people: null, sourceWords: 'Planned people: too few are in on this line to show a count.' })
  })

  it('counts the minutes of the people clocked in once they are a group, and a clock-out typed in by HR names no worker', async () => {
    const operatorEmployee = await employeeOf(operator)
    await clockEvent(operatorEmployee, operator, 'IN', new Date('2026-11-17T07:05:00.000Z'))
    const third = (await admin<{ id: string }>(`SELECT id FROM "Employee" WHERE "tenantId" = $1 AND "siteId" = $2 AND status = 'ACTIVE' AND id NOT IN ($3, $4) ORDER BY id LIMIT 1`, [T, siteA1, operatorEmployee, await employeeOf(lead)]))[0]!.id
    await admin(`UPDATE "Employee" SET "homeLineId" = $1 WHERE id = $2`, [lineL1, third])
    await clockEvent(third, null, 'IN', new Date('2026-11-17T07:10:00.000Z'), 'MANUAL')
    const answer = await board()
    expect(stationOf(answer, sew1).operators[0]).toMatchObject({ presence: 'IN', reassign: false, words: null })
    const load = loadOf(answer)
    expect(load).toMatchObject({ source: 'CLOCKED_IN', people: 3, sourceWords: null })
    expect(load.availableMinutes).toBeGreaterThan(0)
    // HR types the clock-out: no worker id on the event, and the person is out all the same.
    await clockEvent(operatorEmployee, null, 'OUT', new Date('2026-11-17T08:30:00.000Z'), 'MANUAL')
    const after = await board()
    expect(stationOf(after, sew1).operators[0]).toMatchObject({ presence: 'NOT_IN', reassign: true })
    expect(loadOf(after)).toMatchObject({ source: 'PLANNED', people: null })
  })

  it("shows the team leader the station's Reassign with no name, and takes the reassign on the tablet", async () => {
    const line = await ok('leadTablet', 'GET', '/production/dispatch/floor/line')
    expect(line).toMatchObject({ line: { id: lineL1 }, day: DAY, mayManage: true, mayWriteHandover: true })
    expect(line.shift.length).toBeGreaterThan(0)
    const station = line.stations.find((entry: Json) => entry.id === sew1)
    // Owner answer F2: "nobody signed in", as a yes or no per station; this test's sessions have no row, so nobody is in.
    expect(line.stations.map((entry: Json) => entry.signedIn)).toEqual(line.stations.map(() => false))
    expect(station.reassign).toEqual([expect.objectContaining({ kind: 'STATION_OPERATOR', words: 'Not clocked in: reassign this work.' })])
    const names = (await admin<{ name: string }>('SELECT "displayName" AS name FROM "Worker" WHERE "tenantId" = $1', [T])).map((row) => row.name)
    const text = JSON.stringify(line)
    for (const name of names) expect(text).not.toContain(name)
    expect(text).not.toMatch(/workerId|employeeId|cost|price|margin|wage/i)
    const picker = await ok('leadTablet', 'GET', `/production/dispatch/operators?assignmentId=${station.reassign[0].assignmentId}`)
    expect(picker.operators.map((person: Json) => person.workerId)).toEqual([lead])
    const done = await ok('leadTablet', 'POST', `/production/dispatch/assignments/${station.reassign[0].assignmentId}/reassign`, { version: station.reassign[0].version, workerId: lead, overrideReason: 'Covering for the morning' })
    expect(done.assignment.workerId).toBe(lead)
    const row = (await rowsOfDay()).find((entry) => entry.id === done.assignment.id)!
    expect(row.employeeId).toBe(await employeeOf(lead))
    expect((await audits('production.reassignOperator')).at(-1)).toMatchObject({ recordId: done.assignment.id })
    const after = await ok('leadTablet', 'GET', '/production/dispatch/floor/line')
    expect(after.stations.find((entry: Json) => entry.id === sew1).reassign).toEqual([])
    expect((await outbox('dispatch.assignment_changed')).at(-1)!.payload.change).toBe('REASSIGNED')
    expect((await call('leadTablet', 'POST', `/production/dispatch/assignments/${done.assignment.id}/remove`, { version: done.assignment.version })).statusCode).toBe(403)
    expect((await call('operatorTablet', 'GET', '/production/dispatch/floor/line')).statusCode).toBe(403)
  })
})

describe('handover notes (MES-033)', () => {
  it('keeps one note per line and shift, edits it at its version, and never shows who wrote it', async () => {
    const first = await ok('leadTablet', 'POST', '/production/dispatch/handover', { lineId: lineL1, topics: ['MACHINES', 'HALF_DONE_BUNDLES'], text: 'Needle 3 bent; bundle 2 half done.' })
    expect(first).toMatchObject({ created: true, note: { lineId: lineL1, shiftDate: DAY, text: 'Needle 3 bent; bundle 2 half done.', version: 1 } })
    expect(first.note.topics.map((topic: Json) => topic.topic)).toEqual(['MACHINES', 'HALF_DONE_BUNDLES'])
    const again = await ok('supervisor', 'POST', '/production/dispatch/handover', { lineId: lineL1, shiftLabel: first.note.shiftLabel, topics: ['MACHINES'], text: 'Needle 3 replaced.', version: 1 })
    expect(again).toMatchObject({ created: false, note: { id: first.note.id, version: 2, text: 'Needle 3 replaced.' } })
    expect(paths(await no('leadTablet', 'POST', '/production/dispatch/handover', { lineId: lineL1, shiftLabel: first.note.shiftLabel, topics: ['OTHER'], version: 1 }, 409))).toContain('refusal/STALE')
    expect((await call('leadTablet', 'POST', '/production/dispatch/handover', { lineId: lineL1, topics: [] })).statusCode).toBe(400)
    expect((await call('operatorTablet', 'POST', '/production/dispatch/handover', { lineId: lineL1, topics: ['OTHER'] })).statusCode).toBe(403)
    const stored = (await admin('SELECT "deviceId", "createdById" FROM "HandoverNote" WHERE id = $1', [first.note.id]))[0]!
    expect(stored).toMatchObject({ deviceId: sewingTablet, createdById: lead })
    const list = await ok('supervisor', 'GET', `/production/dispatch/handover?lineId=${lineL1}`)
    expect(list).toMatchObject({ line: { id: lineL1 }, shift: first.note.shiftLabel, current: { id: first.note.id }, mayWrite: true })
    expect(JSON.stringify(list)).not.toContain(lead)
    expect((await outbox('dispatch.handover_written')).at(-1)!.payload).toEqual({ noteId: first.note.id, siteId: siteA1, lineId: lineL1, teamId: null, shiftDate: DAY, shiftLabel: first.note.shiftLabel, topics: ['MACHINES'], by: 'OFFICE' })
  })

  it('shows the next person what is new since their last session, not their own note', async () => {
    const fresh = await ok('operatorTablet', 'GET', '/production/dispatch/handover/new')
    expect(fresh.line).toMatchObject({ id: lineL1 })
    expect(fresh.notes.map((note: Json) => note.text)).toEqual(['Needle 3 replaced.'])
    expect((await ok('leadTablet', 'GET', '/production/dispatch/handover/new')).notes).toEqual([])
  })

  it('takes a note kept offline through the queue, once', async () => {
    const event = { clientEventId: `handover-${run}`, kind: 'andon.handover.write', seq: 1, occurredAt: '2026-11-17T08:00:00.000Z', payload: { lineId: lineL2, shiftLabel: 'A', topics: ['MATERIAL'], text: 'Thread on the way.' } }
    const first = await call('leadTablet', 'POST', '/floor/sync', { events: [event] })
    expect(first.statusCode, first.body).toBe(200)
    expect(first.json().events[0]).toMatchObject({ clientEventId: event.clientEventId, status: 'accepted' })
    const repeat = await call('leadTablet', 'POST', '/floor/sync', { events: [event] })
    expect(repeat.json().events[0].status).toBe('duplicate')
    expect((await admin('SELECT text FROM "HandoverNote" WHERE "lineId" = $1', [lineL2]))).toEqual([{ text: 'Thread on the way.' }])
  })
})

describe('the printed list (MES-032)', () => {
  it('prints a line and a station, in words and as a PDF, for those who see the board', async () => {
    await clearDay()
    await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1 } })
    await assign({ workerId: lead, stationId: sew1, overrideReason: 'Covering for the morning' })
    const paper = await ok('supervisor', 'GET', `/production/dispatch/print/paper?lineId=${lineL1}&language=en`)
    expect(paper).toMatchObject({ title: 'Dispatch list', heading: expect.stringContaining('Line'), empty: null })
    expect(paper.sections[0].title).toContain('SEW-01')
    expect(paper.sections[0].operators).toContain('Operators: ')
    expect(paper.sections[0].rows[0].cells[1]).toBe('SEED-WO-0001')
    const pdf = await call('supervisor', 'GET', `/production/dispatch/print?stationId=${sew1}`)
    expect(pdf.statusCode, pdf.body.slice(0, 300)).toBe(200)
    expect(pdf.headers['content-type']).toContain('application/pdf')
    expect(pdf.headers['cache-control']).toBe('no-store')
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect((await call('leadTablet', 'GET', `/production/dispatch/print?lineId=${lineL1}`)).statusCode).toBe(200)
    expect((await call('noRight', 'GET', `/production/dispatch/print?lineId=${lineL1}`)).statusCode).toBe(403)
    expect((await call('supervisor', 'GET', '/production/dispatch/print')).statusCode).toBe(400)
    expect((await call('supervisor', 'GET', `/production/dispatch/print?lineId=${lineL1}&stationId=${sew1}`)).statusCode).toBe(400)
  })
})

// ---- owr-s5-2 step 2 (lane owr-, S5 the floor; design § 5zg "3. Undo", P/fsteps.js undoLast `l.give`; D11 line 3) -----------------------
describe('owr-s5-2 — the floor takes back the give it just made (POST /production/dispatch/assignments/:id/take-back)', () => {
  /** Give to… on the team leader's phone: a person who held nothing gets the work (today's command, as the floor). */
  const give = async (session = 'leadTakesBack') => (await assign({ workerId: operator, stationId: sew2 }, session)).assignment as Json
  const takeBack = (session: string, id: string, version: number) => call(session, 'POST', `/production/dispatch/assignments/${id}/take-back`, { version })
  const stays = async (id: string) => expect((await rowsOfDay()).some((row) => row.id === id)).toBe(true)

  it('the phone that gave it, right after: the row goes, audited with the worker and the device, today\'s REMOVED change', async () => {
    await clearDay()
    const given = await give()
    expect(given.version).toBe(1)
    const changes = (await outbox('dispatch.assignment_changed')).length
    const response = await takeBack('leadTakesBack', given.id, given.version)
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json()).toEqual({ removed: given.id })
    expect((await rowsOfDay()).some((row) => row.id === given.id)).toBe(false)
    expect((await audits('production.takeBackGive')).at(-1)).toMatchObject({ recordId: given.id, after: { takenBack: true, byWorkerId: lead, deviceId: sewingTablet } })
    const after = await outbox('dispatch.assignment_changed')
    expect(after).toHaveLength(changes + 1)
    expect(after.at(-1)!.payload).toMatchObject({ change: 'REMOVED', assignmentIds: [given.id], siteId: siteA1 })
    // A second tap answers from the first one's receipt: nothing more happens.
    const again = await takeBack('leadTakesBack', given.id, given.version)
    expect(again.statusCode, again.body).toBe(200)
    expect(await outbox('dispatch.assignment_changed')).toHaveLength(changes + 1)
  })

  it('WALL: another phone (even the same person\'s) is refused in words, and the give stays', async () => {
    await clearDay()
    const given = await give()
    const refused = await takeBack('leadOtherPhone', given.id, given.version)
    expect(refused.statusCode, refused.body).toBe(409)
    expect(paths(refused.json().error)).toEqual(expect.arrayContaining(['refusal/NOT_YOURS', 'fix']))
    await stays(given.id)
  })

  it('WALL: a give the office made is never the floor\'s to take back', async () => {
    await clearDay()
    const given = (await assign({ workerId: operator, stationId: sew2 }, 'supervisor')).assignment as Json
    expect(paths((await takeBack('leadTakesBack', given.id, given.version)).json().error)).toContain('refusal/NOT_YOURS')
    await stays(given.id)
  })

  it('WALL: after the Undo time it is too late, and the give stays', async () => {
    await clearDay()
    const given = await give()
    vi.setSystemTime(new Date(NOW.getTime() + UNDO_WINDOW_MS + 1_000))
    try {
      const late = await takeBack('leadTakesBack', given.id, given.version)
      expect(late.statusCode, late.body).toBe(409)
      expect(paths(late.json().error)).toContain('refusal/TOO_LATE')
    } finally {
      vi.setSystemTime(NOW)
    }
    await stays(given.id)
  })

  it('a give somebody changed since (its version moved) stays as it is', async () => {
    await clearDay()
    const given = await give()
    await admin('UPDATE "DispatchAssignment" SET version = version + 1, "updatedAt" = now() WHERE id = $1', [given.id])
    expect(paths((await takeBack('leadTakesBack', given.id, 1)).json().error)).toContain('refusal/CHANGED')
    expect(paths((await takeBack('leadTakesBack', given.id, 2)).json().error)).toContain('refusal/CHANGED')
    await stays(given.id)
  })

  it('who may: the floor right only (a phone without it 403; the office 403; another site\'s row 404)', async () => {
    await clearDay()
    const given = await give()
    expect((await takeBack('leadTablet', given.id, given.version)).statusCode).toBe(403)
    expect((await takeBack('supervisor', given.id, given.version)).statusCode).toBe(403)
    expect((await takeBack('leadTakesBack', newId(), 1)).statusCode).toBe(404)
    await stays(given.id)
  })
})
// ---- end owr-s5-2 step 2

// ---- owr-s5-ov-c1 (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C48, a BUG) -------------------------------------------------------
// Give to… a basket already given to someone else today was refused BUNDLE_TAKEN ("move the bundle instead"); the floor's Give window
// has no move. The give is a REASSIGN of it now (the same right, production.dispatch.manage): the earlier assignment ends for the
// basket, the new one starts, both audited; the floor's Undo (today's reassign back) still gives it back. KEEP: an authorisation is
// never overridden.
describe('owr-s5-ov-c1 (C48) — Give to… a basket someone else holds today is a reassign of it', () => {
  /** The basket open at sewing (the board's Not assigned card), on a day with no rows. */
  const openBasket = async (): Promise<string> => {
    await clearDay()
    const card = operationCard(await board(), sewing)
    expect(card?.bundles.length).toBeGreaterThan(0)
    return String(card!.bundles[0].id)
  }

  it("the team leader gives the operator's basket to themself on the tablet (before: 409 BUNDLE_TAKEN); both audited; the Undo gives it back", async () => {
    const basket = await openBasket()
    const held = (await assign({ workerId: operator, workOrderOperationId: sewing, bundleIds: [basket] })).assignment as Json
    const before = (await outbox('dispatch.assignment_changed')).length
    const given = await assign({ workerId: lead, workOrderOperationId: sewing, bundleIds: [basket], overrideReason: 'Covering for the morning' }, 'leadTablet')
    // The operator's row ends for the basket: reassigned in place to the team leader (the floor role deletes no row).
    expect(given.assignment).toMatchObject({ id: held.id, workerId: lead, bundleIds: [basket], version: 2 })
    const rows = (await rowsOfDay()).filter((row) => (row.bundleIds as string[]).includes(basket))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ workerId: lead, employeeId: await employeeOf(lead) })
    expect((await audits('production.reassignOperator')).at(-1)).toMatchObject({ recordId: held.id, after: { workerId: lead, given: true, bundleIds: [basket] } })
    const events = await outbox('dispatch.assignment_changed')
    expect(events).toHaveLength(before + 1)
    expect(events.at(-1)!.payload).toMatchObject({ change: 'REASSIGNED', assignmentIds: [held.id], workOrderOperationId: sewing })
    // The floor's Undo of the give (FloorApp giveBack): today's reassign of the answered row back to who held it.
    const back = await ok('leadTablet', 'POST', `/production/dispatch/assignments/${held.id}/reassign`, { version: given.assignment.version, workerId: operator })
    expect(back.assignment).toMatchObject({ id: held.id, workerId: operator, bundleIds: [basket] })
  })

  it('a row of several baskets keeps the others: only the basket given leaves it, a new row gives it; both audited', async () => {
    const basket = await openBasket()
    const workOrderId = (await admin<{ workOrderId: string }>('SELECT "workOrderId" FROM "WorkOrderOperation" WHERE id = $1', [sewing]))[0]!.workOrderId
    const other = (await admin<{ id: string }>(`SELECT id FROM "Bundle" WHERE "workOrderId" = $1 AND status = 'ACTIVE' AND id <> $2 ORDER BY id LIMIT 1`, [workOrderId, basket]))[0]!.id
    // The office's row of the day naming both (written as it stands: the other basket's own place does not matter here).
    const both = newId()
    await admin(
      `INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "workOrderOperationId", "bundleIds", "workerId", "employeeId", "createdAt", "updatedAt", "createdById") VALUES ($1, $2, $3, $4::date, $5, $6, ARRAY[$7::uuid, $8::uuid], $9, $10, now(), now(), $11)`,
      [both, T, siteA1, DAY, workOrderId, sewing, basket, other, operator, await employeeOf(operator), newId()],
    )
    const given = await assign({ workerId: lead, workOrderOperationId: sewing, bundleIds: [basket], overrideReason: 'Covering for the morning' }, 'leadTablet')
    expect(given.assignment).toMatchObject({ workerId: lead, bundleIds: [basket], version: 1 })
    expect(given.assignment.id).not.toBe(both)
    expect((await rowsOfDay()).find((row) => row.id === both)).toMatchObject({ workerId: operator, bundleIds: [other], version: 2 })
    expect((await audits('production.reassignOperator')).at(-1)).toMatchObject({ recordId: both, after: { bundleIds: [other], moved: [basket], givenTo: lead } })
    expect((await audits('production.assignOperator')).at(-1)).toMatchObject({ recordId: given.assignment.id, after: { bundleIds: [basket], workerId: lead } })
  })

  it('KEEP: an authorisation is never overridden — a give at the post-bed station is refused and the earlier row stays', async () => {
    const basket = await openBasket()
    const held = (await assign({ workerId: operator, workOrderOperationId: sewing, bundleIds: [basket] })).assignment as Json
    const refused = await no('leadTablet', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, workOrderOperationId: sewing, stationId: sew3, bundleIds: [basket], overrideReason: 'Covering for the morning' }, 409)
    expect(paths(refused)).toContain('refusal/NOT_AUTHORISED')
    expect((await rowsOfDay()).find((row) => row.id === held.id)).toMatchObject({ workerId: operator, bundleIds: [basket], version: 1 })
  })
})

// ---- owr-s5-ov-c4 (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C45, C49; the Owner's override rule of 12-03/04) ----------------
// A person HELD by a missing skill alone (a STRICT site) and a station of another work centre are warnings the person who dispatches
// (production.dispatch.manage) passes with a reason — the override kit's `override/NOT_QUALIFIED`, `override/WRONG_WORK_CENTRE`; the
// row keeps the reason with who decided, every audit row of the act `overridden`. KEEP: an authorisation (refusal/NOT_AUTHORISED).
// Each case starts from a clear day and puts the site back to WARN.
describe('owr-s5-ov-c4 — a skill hold (C45) and a station of another work centre (C49), passed with a reason', () => {
  const REASON = 'Made-up: covering another line this morning'
  const pass = (...codes: string[]) => ({ reason: REASON, codes })
  const supervisorId = (SESSIONS.supervisor as { actorId: string }).actorId
  async function strict<Result>(work: () => Promise<Result>): Promise<Result> {
    await admin(`UPDATE "ProductionSettings" SET "qualificationRule" = 'STRICT'::"FloorRuleMode" WHERE id = $1`, [siteA1])
    try {
      return await work()
    } finally {
      await admin(`UPDATE "ProductionSettings" SET "qualificationRule" = 'WARN'::"FloorRuleMode" WHERE id = $1`, [siteA1])
    }
  }

  it('C45: the give of a person held by a missing skill — 409 override/NOT_QUALIFIED (the WARN reason passes no hold), nothing written; with a reason, given and kept on the row', async () => {
    await clearDay()
    await strict(async () => {
      expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, workOrderOperationId: cutting }, 409))).toEqual(['override/NOT_QUALIFIED'])
      expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, workOrderOperationId: cutting, overrideReason: REASON }, 409))).toEqual(['override/NOT_QUALIFIED'])
      expect(await rowsOfDay()).toHaveLength(0)
      const { assignment, overridden } = await assign({ workerId: lead, workOrderOperationId: cutting, override: pass('NOT_QUALIFIED') })
      expect(overridden).toBe(true)
      expect(assignment).toMatchObject({ workerId: lead, overridden: true })
      expect((await rowsOfDay()).find((row) => row.id === assignment.id)).toMatchObject({ overrideReason: REASON, overrideById: supervisorId })
      const logged = (await audits('production.assignOperator')).at(-1)!
      expect(logged).toMatchObject({ recordId: assignment.id, reason: REASON, after: { overridden: { codes: ['NOT_QUALIFIED'], reason: REASON } } })
      expect(logged.after.override.codes.length).toBeGreaterThan(0)
    })
  })

  it('C45: the team leader on the tablet (the floor\'s give) and a reassign pass the same hold with a reason', async () => {
    // The team lead keeps the sewing skill but no cutting skill (seed/skills.ts): the give is of the cutting work.
    await clearDay()
    await strict(async () => {
      expect(paths(await no('leadTablet', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, workOrderOperationId: cutting }, 409))).toEqual(['override/NOT_QUALIFIED'])
      const given = await assign({ workerId: lead, workOrderOperationId: cutting, override: pass('NOT_QUALIFIED') }, 'leadTablet')
      expect((await rowsOfDay()).find((row) => row.id === given.assignment.id)).toMatchObject({ workerId: lead, overrideReason: REASON })
      // Back to the operator (qualified: nothing to pass), then a reassign to the team leader: the same warning.
      const back = await ok('supervisor', 'POST', `/production/dispatch/assignments/${given.assignment.id}/reassign`, { version: given.assignment.version, workerId: operator })
      expect((await rowsOfDay()).find((row) => row.id === given.assignment.id)).toMatchObject({ workerId: operator, overrideReason: null })
      expect(paths(await no('supervisor', 'POST', `/production/dispatch/assignments/${given.assignment.id}/reassign`, { version: back.assignment.version, workerId: lead }, 409))).toEqual(['override/NOT_QUALIFIED'])
      const again = await ok('supervisor', 'POST', `/production/dispatch/assignments/${given.assignment.id}/reassign`, { version: back.assignment.version, workerId: lead, override: pass('NOT_QUALIFIED') })
      expect(again).toMatchObject({ overridden: true, assignment: { workerId: lead, overridden: true } })
      expect((await audits('production.reassignOperator')).at(-1)).toMatchObject({ recordId: given.assignment.id, reason: REASON, after: { overridden: { codes: ['NOT_QUALIFIED'], reason: REASON } } })
    })
  })

  it('KEEP (C45): an authorisation is never passed — the post-bed station refuses refusal/NOT_AUTHORISED, whatever the override', async () => {
    await clearDay()
    await strict(async () => {
      const refused = await no('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: lead, stationId: sew3, override: pass('NOT_QUALIFIED', 'NOT_AUTHORISED') }, 409)
      expect(paths(refused)).toContain('refusal/NOT_AUTHORISED')
      expect(await rowsOfDay()).toHaveLength(0)
    })
  })

  it('C49: a move and a give to a station of another work centre — 409 override/WRONG_WORK_CENTRE, nothing written; with a reason, placed there, kept on the rows', async () => {
    // The board's move of the operation's work there (a clear day: all of it is Not assigned).
    await clearDay()
    const moveBody = { date: DAY, workOrderOperationId: sewing, from: REST_CARD, to: { stationId: qc1 } }
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/moves', moveBody, 409))).toEqual(['override/WRONG_WORK_CENTRE'])
    expect(await rowsOfDay()).toHaveLength(0)
    const moved = await move({ ...moveBody, override: pass('WRONG_WORK_CENTRE') })
    expect(moved.moved).toMatchObject({ stationId: qc1 })
    const placedRows = await rowsOfDay()
    expect(placedRows.length).toBeGreaterThan(0)
    expect(placedRows.every((row) => row.stationId === qc1 && row.overrideReason === REASON && row.overrideById === supervisorId)).toBe(true)
    expect((await audits('production.moveDispatchWork')).at(-1)).toMatchObject({ reason: REASON, after: { override: { codes: ['WRONG_WORK_CENTRE'] }, overridden: { codes: ['WRONG_WORK_CENTRE'], reason: REASON } } })
    // A give of an operator to the operation there.
    await clearDay()
    const body = { date: DAY, workerId: operator, stationId: qc1, workOrderOperationId: sewing }
    expect(paths(await no('supervisor', 'POST', '/production/dispatch/assignments', body, 409))).toEqual(['override/WRONG_WORK_CENTRE'])
    expect(await rowsOfDay()).toHaveLength(0)
    const { assignment } = await assign({ ...body, override: pass('WRONG_WORK_CENTRE') })
    expect(assignment).toMatchObject({ stationId: qc1, workerId: operator, overridden: true })
    expect((await audits('production.assignOperator')).at(-1)).toMatchObject({ recordId: assignment.id, reason: REASON, after: { override: { codes: ['WRONG_WORK_CENTRE'] }, overridden: { codes: ['WRONG_WORK_CENTRE'], reason: REASON } } })
    // KEEP: a station of no site is not found, whatever the override.
    expect((await call('supervisor', 'POST', '/production/dispatch/assignments', { ...body, stationId: newId(), override: pass('WRONG_WORK_CENTRE') })).statusCode).toBe(404)
  })
})

// ---- S5 N26 (owner round 2026-12-17; session-5 plan.md § 2 N26, § 3; Owner Q2 = A) ------------------------------------------------------
// Every hand act of dispatch writes who had which basket (BasketTrack, append-only) in the act's own command: a give, a reassign, the
// office's remove, the floor's give and its take back, the office board's drag. The office reads it at GET /production/history in its
// walls: a worker named only while the site's PERFORMANCE gate is open (A1 names workers), the `person` term refused while it is
// closed, a person limited to some customers reads only theirs, the floor reads nothing. The rows of earlier cases stay (append-only):
// each case reads its own rows by their source (the dispatch row). Written, not run (the lead runs the PG tests once at the end).
describe('S5 N26 — who had which basket: the dispatch acts write it, the office reads it in its walls', () => {
  const REASON = 'Covering for the morning'
  const supervisorId = (SESSIONS.supervisor as { actorId: string }).actorId
  const openBasket = async (): Promise<string> => {
    await clearDay()
    const card = operationCard(await board(), sewing)
    expect(card?.bundles.length).toBeGreaterThan(0)
    return String(card!.bundles[0].id)
  }
  const tracksOf = (sourceIds: readonly string[]) =>
    admin<Json>(
      `SELECT id::text AS id, act::text AS act, "bundleId"::text AS basket, "operationId"::text AS step, "workerId"::text AS "to", "fromWorkerId"::text AS "from",
              "byUserId"::text AS "byUser", "byWorkerId"::text AS "byWorker", "deviceId"::text AS device, "endsId"::text AS ends, "sourceType", "sourceId"::text AS source
         FROM "BasketTrack" WHERE "sourceId" = ANY($1::uuid[]) ORDER BY at, id`,
      [sourceIds],
    )
  /** The order and the customer the history files a basket under (the basket's cell's order line's order; its work order's customer). */
  const filedUnder = async (bundleId: string) =>
    (
      await admin<{ order: string | null; party: string | null }>(
        `SELECT l."orderId"::text AS "order", w."partyId"::text AS party FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId"
           LEFT JOIN "WorkOrderSize" s ON s.id = b."workOrderSizeId" LEFT JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE b.id = $1`,
        [bundleId],
      )
    )[0]!
  let officeBasket = ''
  let officeRows: Json[] = []

  it('the office: a give (GIVEN), a reassign (PASSED_ON, ending it), a remove (REMOVED, ending that) — three NEW rows, filed under the order and its customer', async () => {
    officeBasket = await openBasket()
    const given = (await assign({ workerId: operator, workOrderOperationId: sewing, bundleIds: [officeBasket] })).assignment as Json
    const passed = await ok('supervisor', 'POST', `/production/dispatch/assignments/${given.id}/reassign`, { version: given.version, workerId: lead, overrideReason: REASON })
    await ok('supervisor', 'POST', `/production/dispatch/assignments/${given.id}/remove`, { version: passed.assignment.version })
    officeRows = await tracksOf([given.id])
    const same = { basket: officeBasket, step: sewing, byUser: supervisorId, byWorker: null, device: null, sourceType: 'DispatchAssignment', source: given.id }
    expect(officeRows.map(({ id: _id, ...rest }) => rest)).toEqual([
      { ...same, act: 'GIVEN', to: operator, from: null, ends: null },
      { ...same, act: 'PASSED_ON', to: lead, from: operator, ends: officeRows[0]!.id },
      { ...same, act: 'REMOVED', to: null, from: lead, ends: officeRows[1]!.id },
    ])
    const { order, party } = await filedUnder(officeBasket)
    expect(party, 'SEED-WO-0001 is made for one customer').not.toBeNull()
    const keys = await admin('SELECT DISTINCT "salesOrderId"::text AS "order", "partyId"::text AS party, "companyId"::text AS company, "siteId"::text AS site FROM "BasketTrack" WHERE "sourceId" = $1', [given.id])
    expect(keys).toEqual([{ order, party, company: companyA, site: siteA1 }])
  })

  it('the floor: the team leader gives on the phone (the floor role inserts the row) and takes it back — a NEW row TAKEN_BACK ending the give, by the leader on that phone', async () => {
    const basket = await openBasket()
    const given = (await assign({ workerId: operator, workOrderOperationId: sewing, bundleIds: [basket] }, 'leadTakesBack')).assignment as Json
    const back = await call('leadTakesBack', 'POST', `/production/dispatch/assignments/${given.id}/take-back`, { version: given.version })
    expect(back.statusCode, back.body).toBe(200)
    const rows = await tracksOf([given.id])
    const same = { basket, step: sewing, byUser: null, byWorker: lead, device: sewingTablet, sourceType: 'DispatchAssignment', source: given.id }
    expect(rows.map(({ id: _id, ...rest }) => rest)).toEqual([
      { ...same, act: 'GIVEN', to: operator, from: null, ends: null },
      { ...same, act: 'TAKEN_BACK', to: null, from: operator, ends: rows[0]!.id },
    ])
    // The give row itself is gone (the plan), the history keeps both.
    expect((await rowsOfDay()).some((row) => row.id === given.id)).toBe(false)
  })

  it("the office board's drag: a whole card to a person (GIVEN, the whole step), one basket of it to another person (PASSED_ON, that basket only)", async () => {
    await clearDay()
    const first = await move({ workOrderOperationId: sewing, from: REST_CARD, to: { stationId: sew1, workerId: operator }, overrideReason: REASON })
    const card = stationOf(await board(), sew1).cards[0]
    const basket = String(card.bundles[0].id)
    await move({ workOrderOperationId: sewing, from: first.moved.key, bundleIds: [basket], to: { stationId: sew2, workerId: lead }, overrideReason: REASON })
    const rows = await tracksOf((await rowsOfDay()).map((row) => String(row.id)))
    expect(rows.map(({ act, basket: bundleId, to, from, byUser, step }) => ({ act, basket: bundleId, to, from, byUser, step }))).toEqual([
      { act: 'GIVEN', basket: null, to: operator, from: null, byUser: supervisorId, step: sewing },
      { act: 'PASSED_ON', basket, to: lead, from: operator, byUser: supervisorId, step: sewing },
    ])
  })

  it('GET /production/history: the gate closed (the default) keeps the worker back — no name, no id, `workerHidden`; `person` refused (403); the office person named', async () => {
    const read = await ok('supervisor', 'GET', `/production/history?site=${siteA1}&basket=${officeBasket}`)
    const mine = (read.rows as Json[]).filter((row) => officeRows.some((entry) => entry.id === row.id))
    // Newest first.
    expect(mine.map((row) => row.act)).toEqual(['REMOVED', 'PASSED_ON', 'GIVEN'])
    const hidden = { kind: 'WORKER', id: null, name: null, hidden: true }
    expect(mine.find((row) => row.act === 'GIVEN')).toMatchObject({ basket: { id: officeBasket }, to: hidden, from: null, by: { kind: 'OFFICE', id: supervisorId, hidden: false }, workerHidden: true })
    expect(mine.find((row) => row.act === 'PASSED_ON')).toMatchObject({ to: hidden, from: hidden, workerHidden: true })
    // "Given 10:02 → 10:40": the give's row says until when it was held (the pass on ended it).
    expect(mine.find((row) => row.act === 'GIVEN')!.held).toEqual({ from: expect.any(String), to: expect.any(String) })
    const text = JSON.stringify(read)
    const names = (await admin<{ name: string }>('SELECT "displayName" AS name FROM "Worker" WHERE id = ANY($1::uuid[])', [[operator, lead]])).map((row) => row.name)
    for (const secret of [operator, lead, ...names]) expect(text).not.toContain(secret)
    expect((await call('supervisor', 'GET', `/production/history?person=${operator}`)).statusCode).toBe(403)
    // The search by a worker's name finds nothing while the gate keeps the name back (an order number or a basket code would).
    const byName = await ok('supervisor', 'GET', `/production/history?q=${encodeURIComponent(names[0]!)}`)
    expect((byName.rows as Json[]).filter((row) => officeRows.some((entry) => entry.id === row.id))).toEqual([])
    // A basket's code finds its rows through the row itself (no limit), and nothing was cut.
    const code = (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [officeBasket]))[0]!.code
    const byCode = await ok('supervisor', 'GET', `/production/history?q=${encodeURIComponent(code)}`)
    expect((byCode.rows as Json[]).map((row) => row.id)).toEqual(expect.arrayContaining(officeRows.map((row) => row.id)))
    expect(byCode.searchCut).toBe(false)
  })

  it('the PERFORMANCE gate open at A1: the worker named (to, from), the `person` term finds their rows; closed again: kept back again', async () => {
    const gateId = newId()
    const notice = (await admin<{ id: string }>(`SELECT id FROM "PrivacyNotice" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'WORKER_FLOOR' AND status = 'PUBLISHED'`, [T, companyA]))[0]!.id
    const dpia = (await admin<{ id: string }>(`SELECT id FROM "PrivacyDpia" WHERE "tenantId" = $1 AND "companyId" = $2 AND status = 'STORED'`, [T, companyA]))[0]!.id
    await admin(
      `INSERT INTO "PeopleLegalGate" (id, "tenantId", "companyId", "siteId", purpose, basis, "basisReference", "noticeId", "dpiaId", "switchedOnAt", "switchedOnById", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PERFORMANCE', 'UNION_AGREEMENT', 'SAMPLE - made-up agreement for the test', $5, $6, $7, $8, now())`,
      [gateId, T, companyA, siteA1, notice, dpia, new Date('2026-11-01T00:00:00.000Z'), newId()],
    )
    try {
      const operatorName = (await admin<{ name: string }>('SELECT "displayName" AS name FROM "Worker" WHERE id = $1', [operator]))[0]!.name
      const read = await ok('supervisor', 'GET', `/production/history?site=${siteA1}&basket=${officeBasket}`)
      const passedOn = (read.rows as Json[]).find((row) => row.id === officeRows[1]!.id)!
      expect(passedOn).toMatchObject({ act: 'PASSED_ON', to: { kind: 'WORKER', id: lead, hidden: false }, from: { kind: 'WORKER', id: operator, name: operatorName, hidden: false }, workerHidden: false })
      const theirs = await ok('supervisor', 'GET', `/production/history?person=${operator}`)
      const ids = (theirs.rows as Json[]).map((row) => row.id)
      expect(ids).toEqual(expect.arrayContaining([officeRows[0]!.id, officeRows[1]!.id]))
      expect(ids).not.toContain(officeRows[2]!.id)
    } finally {
      await admin(`UPDATE "PeopleLegalGate" SET "switchedOffAt" = now(), "switchedOffById" = $2, "switchOffReason" = 'Made-up test' WHERE id = $1`, [gateId, newId()])
    }
    expect((await call('supervisor', 'GET', `/production/history?person=${operator}`)).statusCode).toBe(403)
  })

  it('the brand wall: an office person limited to the customer reads its rows; one limited to another customer reads none of them; the floor and a person without the right: 403', async () => {
    const { party } = await filedUnder(officeBasket)
    const limited = (parties: string[]): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: ['production.dispatch.view'], companies: 'all', sites: 'all', parties }] })
    SESSIONS.n26BrandA = limited([party!])
    SESSIONS.n26BrandB = limited([newId()])
    const seen = async (session: string, query: string) => ((await ok(session, 'GET', `/production/history?${query}`)).rows as Json[]).map((row) => row.id)
    expect(await seen('n26BrandA', `basket=${officeBasket}`)).toEqual(expect.arrayContaining(officeRows.map((row) => row.id)))
    expect(await seen('n26BrandB', `basket=${officeBasket}`)).toEqual([])
    expect(await seen('n26BrandB', `customer=${party}`)).toEqual([])
    expect(await seen('n26BrandB', '')).toEqual([])
    expect((await call('leadTablet', 'GET', '/production/history')).statusCode).toBe(403)
    expect((await call('noRight', 'GET', '/production/history')).statusCode).toBe(403)
  })
})
// ---- end S5 N26
