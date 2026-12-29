import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { NO_REASON_PAUSE } from '@nexus/factory-domain/production/events'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedLabour } from '../../../../../../packages/factory-db/seed/labour'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedSkills } from '../../../../../../packages/factory-db/seed/skills'
import { seed as seedTime } from '../../../../../../packages/factory-db/seed/time'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { systemContext } from '../../../platform/outbox/system'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { pauseAtClockOut } from './clock-out'

/**
 * Operation timing on the tablet (B-W2b-40; MES-087 start, MES-088 pause with a reason, MES-089 resume, MES-091 hand back,
 * MES-092 pieces done so far, MES-094 team operation, MES-117 open work paused at clock-out) through the app's real routes
 * on a throwaway PostgreSQL 17 database from the migrations (runtime and floor logins: row-level security, the grants and
 * the …_floor_work_w2b_guards timing trigger are real), on the factory-db seeds up to people, time, skills and floor work:
 * plant A1 names workers (its operator acknowledged the worker notice; its team leader acknowledges it here), plant A1's
 * SEED-WO-0001 IN_PROGRESS with its routing 10 cut, 20 sew, 30 final inspection, 40 pack; made-up bundles of 20 garments
 * of its BLK 52 cell, made-up tablets at SEW-01, SEW-02 and CUT-01. Every name and value is made up.
 *
 * The law the tests name: Statuto dei Lavoratori (L. 300/1970) art. 4 — minutes per operation are records of work, never a
 * ranking: no worker or station in an event, another person's work is "another person", the office's minutes per
 * operation name nobody. Owner answer F3 — finishing is one tap: a REPORT needs no START.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/terminal`.
 */

let h: Harness
let app: FastifyInstance

const NS = 'w2b40-timing'
const idOf = (key: string) => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const siteA1 = idOf('site:A1')
const sew1 = idOf('site:A1:station:SEW-01')
const sew2 = idOf('site:A1:station:SEW-02')
const cut1 = idOf('site:A1:station:CUT-01')
const operator = idOf('worker:A1:operator')
const lead = idOf('worker:A1:lead')
const tablets = { sew: newId(), sew2: newId(), cut: newId() }

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies, sites, parties: 'all' })
const floor = (deviceId: string, actorId: string): SessionContext => ({
  audience: 'floor',
  tenantId: T,
  actorId,
  siteId: siteA1,
  deviceId,
  grants: [{ permissions: ['production.scan', 'floor.work'], companies: [companyA], sites: [siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  op: floor(tablets.sew, operator),
  lead: floor(tablets.sew2, lead),
  opCut: floor(tablets.cut, operator),
  leadCut: floor(tablets.cut, lead),
  office: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(['workorders.view'])] },
  noRight: { audience: 'office', tenantId: T, actorId: newId(), grants: [grant(['production.offstandard.view'])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const run = randomBytes(4).toString('hex')
let serial = 0
const cid = (name: string) => `t-${run}-${name}-${++serial}`
const call = (session: string, method: Method, url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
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
const outbox = async (type: string, subject: string) => admin('SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 AND subject = $3 ORDER BY "occurredAt", id', [T, type, subject])
const rowsOf = async (bundleId: string) => admin('SELECT id, kind::text AS kind, "pauseReasonCode", "workerId", "stationId", "deviceId", "goodQuantity", "deviceTime", "serverTime" FROM "OperationScan" WHERE "bundleId" = $1 ORDER BY "serverTime", id', [bundleId])

let wo1: string
const ops: Record<'cut' | 'sew' | 'qc' | 'pack', string> = { cut: '', sew: '', qc: '', pack: '' }
const bundles: string[] = []

async function bundle(code: string, quantity = 20): Promise<string> {
  const cell = (await admin<{ id: string }>(`SELECT s.id FROM "WorkOrderSize" s JOIN "Colourway" c ON c.id = s."colourwayId" WHERE s."workOrderId" = $1 AND c.code = 'BLK' AND s.size = '52'`, [wo1]))[0]!.id
  const id = newId()
  await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now())`, [id, T, siteA1, wo1, cell, code, quantity])
  return id
}

beforeAll(async () => {
  h = await startHarness('terminal')
  h.clock.set(new Date())
  for (const seed of [seedCore, seedPrivacy, seedTime, seedLabour, seedReasons, seedSkills]) await seed({ db: h.database, namespace: NS })
  const device = (id: string, station: string, name: string) =>
    admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, $6, 'TABLET', 'ACTIVE', now())`, [id, T, companyA, siteA1, station, name])
  await device(tablets.sew, sew1, 'Sewing tablet W2B40-1')
  await device(tablets.sew2, sew2, 'Sewing tablet W2B40-2')
  await device(tablets.cut, cut1, 'Cutting tablet W2B40-3')
  // The team leader acknowledges the worker notice in force, as on a tablet (a copy of the operator's acknowledgement).
  await admin(
    `INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime", "createdById")
     SELECT $1, "tenantId", "siteId", $2, "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", now(), now(), $2 FROM "WorkerNoticeAck" WHERE "workerId" = $3 LIMIT 1`,
    [newId(), lead, operator],
  )
  wo1 = (await admin<{ id: string }>('SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 AND number = $2', [T, 'SEED-WO-0001']))[0]!.id
  for (const row of await admin<{ id: string; seq: number }>('SELECT id, seq FROM "WorkOrderOperation" WHERE "workOrderId" = $1', [wo1])) ops[({ 10: 'cut', 20: 'sew', 30: 'qc', 40: 'pack' } as const)[row.seq as 10]] = row.id
  for (let n = 1; n <= 6; n += 1) bundles.push(await bundle(`W2B40-BN-${n}-${run}`))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('start, pause with a reason, resume (MES-087, MES-088, MES-089)', () => {
  it('starts the bundle at the operation the station does next, once; a resend answers the first; the same id for another action is refused', async () => {
    const clientScanId = cid('start')
    const started = await ok('op', 'POST', '/production/terminal/start', { clientScanId, bundleId: bundles[0] }, 201)
    expect(started.scan).toMatchObject({ kind: 'START', bundleId: bundles[0], operation: { id: ops.sew, seq: 20 }, team: 0, stationId: sew1, deviceId: tablets.sew })
    expect(started.timing).toMatchObject({ state: 'RUNNING', mine: true, secondsBefore: 0, actions: ['PAUSE', 'PARTIAL', 'HAND_BACK'] })
    expect(started.words).toMatch(/^Started W2B40-BN-1-.* at Op 20\.$/)
    const again = await ok('op', 'POST', '/production/terminal/start', { clientScanId, bundleId: bundles[0] }, 200)
    expect(again.scan.id).toBe(started.scan.id)
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { clientScanId, bundleId: bundles[0], reasonCode: 'MATERIAL_WAIT' }, 409))).toBe('refusal/CLIENT_ID_REUSED')
    const rows = await rowsOf(bundles[0]!)
    expect(rows.map((row) => [row.kind, row.workerId, row.stationId])).toEqual([['START', operator, sew1]])
    // The event names the work, never the person or the station (Statuto art. 4).
    const [event] = await outbox('production.operation_timed', wo1)
    expect(event!.payload).toEqual({ workOrderId: wo1, number: 'SEED-WO-0001', siteId: siteA1, bundleId: bundles[0], scanId: started.scan.id, operationId: ops.sew, operationSeq: 20, kind: 'START', pauseReasonCode: null, pieces: 0, team: 0, postedBy: 'FLOOR' })
  })

  it('refuses a second start of running work, and another bundle while one runs (one job at a time)', async () => {
    expect(refusalOf(await no('op', 'POST', '/production/terminal/start', { clientScanId: cid('start2'), bundleId: bundles[0] }, 409))).toBe('refusal/ALREADY_RUNNING')
    const other = await no('op', 'POST', '/production/terminal/start', { clientScanId: cid('start-other'), bundleId: bundles[1] }, 409)
    // owr-s5-ov-c3 (pin moved; C22): one bundle at a time is the override kit's warning now — passed with a reason (see the end).
    expect(refusalOf(other)).toBe('override/OTHER_RUNNING')
    expect(other.message).toContain('pause it and start this?')
  })

  it('pauses only with an active code of the PAUSE list, never the system’s own; then resumes', async () => {
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { clientScanId: cid('p-unknown'), bundleId: bundles[0], reasonCode: 'NO_SUCH_REASON' }, 409))).toBe('refusal/PAUSE_REASON_UNKNOWN')
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { clientScanId: cid('p-system'), bundleId: bundles[0], reasonCode: 'CLOCK_OUT' }, 409))).toBe('refusal/PAUSE_REASON_SYSTEM')
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { clientScanId: cid('p-other'), bundleId: bundles[0], reasonCode: 'OTHER' }, 409))).toBe('refusal/NOTE_NEEDED')
    const paused = await ok('op', 'POST', '/production/terminal/pause', { clientScanId: cid('pause'), bundleId: bundles[0], reasonCode: 'MATERIAL_WAIT' }, 201)
    expect(paused.scan).toMatchObject({ kind: 'PAUSE', pauseReasonCode: 'MATERIAL_WAIT', operation: { seq: 20 } })
    expect(paused.timing).toMatchObject({ state: 'PAUSED', pauseReasonCode: 'MATERIAL_WAIT', pausedAtClockOut: false, actions: ['RESUME', 'PARTIAL', 'HAND_BACK'] })
    expect(paused.words).toMatch(/ at Op 20 paused\.$/)
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { clientScanId: cid('p-twice'), bundleId: bundles[0], reasonCode: 'MATERIAL_WAIT' }, 409))).toBe('refusal/ALREADY_PAUSED')
    const state = await ok('op', 'GET', `/production/terminal/state?bundleId=${bundles[0]}`)
    expect(state).toMatchObject({ operation: { id: ops.sew }, timing: { state: 'PAUSED', mine: true } })
    const resumed = await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('resume'), bundleId: bundles[0] }, 201)
    expect(resumed.timing).toMatchObject({ state: 'RUNNING', mine: true })
    expect(refusalOf(await no('op', 'POST', '/production/terminal/resume', { clientScanId: cid('r-twice'), bundleId: bundles[0] }, 409))).toBe('refusal/ALREADY_RUNNING')
  })
})

describe('pieces so far, hand back and the one-tap finish (MES-092, MES-091; F3)', () => {
  it('another person’s open work is "another person" — never a name', async () => {
    const error = await no('lead', 'POST', '/production/terminal/pause', { clientScanId: cid('lead-pause'), bundleId: bundles[0], workOrderOperationId: ops.sew, reasonCode: 'BREAK' }, 409)
    expect(refusalOf(error)).toBe('refusal/OPEN_BY_OTHER')
    expect(error.message).toContain('Another person')
    expect(JSON.stringify(error)).not.toContain('Seed Worker')
    expect(refusalOf(await no('lead', 'POST', '/production/terminal/start', { clientScanId: cid('lead-start'), bundleId: bundles[0] }, 409))).toBe('refusal/OPEN_BY_OTHER')
    const seen = await ok('lead', 'GET', `/production/terminal/state?bundleId=${bundles[0]}&workOrderOperationId=${ops.sew}`)
    expect(seen.timing).toMatchObject({ state: 'RUNNING', mine: false, actions: [] })
  })

  it('reports the pieces done so far: the stretch closes and another person continues the bundle', async () => {
    const partial = await ok('op', 'POST', '/production/terminal/partial', { clientScanId: cid('partial'), bundleId: bundles[0], pieces: 8 }, 201)
    expect(partial.scan).toMatchObject({ kind: 'PARTIAL', pieces: 8 })
    expect(partial.timing).toMatchObject({ state: 'NOT_STARTED', piecesSoFar: 8, actions: ['START'] })
    // The lead takes the bundle on at the other sewing station.
    expect((await ok('lead', 'POST', '/production/terminal/start', { clientScanId: cid('lead-start2'), bundleId: bundles[0] }, 201)).timing).toMatchObject({ state: 'RUNNING', mine: true, piecesSoFar: 8 })
    expect(refusalOf(await no('lead', 'POST', '/production/terminal/partial', { clientScanId: cid('lead-partial'), bundleId: bundles[0], pieces: 12 }, 409))).toBe('refusal/PIECES_TOO_MANY')
    const handed = await ok('lead', 'POST', '/production/terminal/hand-back', { clientScanId: cid('hand-back'), bundleId: bundles[0] }, 201)
    expect(handed.scan.kind).toBe('HAND_BACK')
    expect(handed.words).toContain('the time is kept')
    expect(handed.timing).toMatchObject({ state: 'NOT_STARTED' })
  })

  it('finishing stays one tap (POST /production/scans): it ends the running stretch; a reported bundle starts no more', async () => {
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('start-again'), bundleId: bundles[0] }, 201)
    const report = await ok('op', 'POST', '/production/scans', { clientScanId: cid('report'), bundleId: bundles[0], good: 20 }, 201)
    expect(report.scan).toMatchObject({ kind: 'REPORT', goodQuantity: 20, operation: { seq: 20 } })
    expect((await ok('op', 'GET', `/production/terminal/state?bundleId=${bundles[0]}&workOrderOperationId=${ops.sew}`)).timing).toMatchObject({ state: 'REPORTED', actions: [] })
    expect(refusalOf(await no('op', 'POST', '/production/terminal/start', { clientScanId: cid('start-reported'), bundleId: bundles[0], workOrderOperationId: ops.sew }, 409))).toBe('refusal/ALREADY_REPORTED')
    // A bundle never started reports with one tap too.
    expect((await ok('op', 'POST', '/production/scans', { clientScanId: cid('report-direct'), bundleId: bundles[5], good: 20 }, 201)).scan.kind).toBe('REPORT')
  })

  it('the count readers leave the timing rows out: mine, the work order’s scans, WIP', async () => {
    const mine = await ok('op', 'GET', '/production/scans/mine')
    expect(JSON.stringify(mine)).not.toMatch(/"kind":"(START|PAUSE|RESUME|HAND_BACK|PARTIAL)"/)
    const scans = await ok('office', 'GET', `/production/scans/work-orders/${wo1}/scans?bundleId=${bundles[0]}`)
    expect(JSON.stringify(scans)).not.toMatch(/"kind":"(START|PAUSE|RESUME|HAND_BACK|PARTIAL)"/)
    expect(JSON.stringify(scans)).toContain('"kind":"REPORT"')
    await ok('office', 'GET', `/production/scans/work-orders/${wo1}/wip`)
  })

  it('the office reads minutes per operation of the work order, never per person', async () => {
    const answer = await ok('office', 'GET', `/production/terminal/work-orders/${wo1}/timing`)
    const sew = answer.operations.find((entry: Json) => entry.operation.seq === 20)
    expect(sew).toMatchObject({ stretches: 3, handedBack: 1, partials: 1, piecesSoFar: 8, running: 0, paused: 0 })
    expect(sew.pauses).toEqual([{ code: 'MATERIAL_WAIT', count: 1, minutes: expect.stringMatching(/^\d+\.\d{2}$/) }])
    expect(sew.timedMinutes).toMatch(/^\d+\.\d{2}$/)
    expect(JSON.stringify(answer)).not.toContain(operator)
    expect(JSON.stringify(answer)).not.toContain(lead)
    await no('noRight', 'GET', `/production/terminal/work-orders/${wo1}/timing`, undefined, 403)
  })
})

describe('a team operation from the tablet’s crew (MES-094)', () => {
  it('names the crew members asked on the start, and the report names the team', async () => {
    const crew = newId()
    await admin(`INSERT INTO "CrewSession" (id, "tenantId", "siteId", "deviceId", "startedAt", "updatedAt") VALUES ($1, $2, $3, $4, now() - interval '5 minutes', now())`, [crew, T, siteA1, tablets.sew])
    for (const [workerId, active] of [[operator, true], [lead, false]] as const) {
      await admin(`INSERT INTO "CrewMember" (id, "tenantId", "siteId", "crewSessionId", "workerId", "employeeId", active, "joinedAt", "updatedAt") SELECT $1, $2, $3, $4, $5, w."employeeId", $6, now() - interval '4 minutes', now() FROM "Worker" w WHERE w.id = $5`, [newId(), T, siteA1, crew, workerId, active])
    }
    expect(refusalOf(await no('op', 'POST', '/production/terminal/start', { clientScanId: cid('team-stranger'), bundleId: bundles[2], memberIds: [newId()] }, 409))).toBe('refusal/TEAM_NOT_IN_CREW')
    const started = await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('team-start'), bundleId: bundles[2], memberIds: [lead] }, 201)
    expect(started.scan.team).toBe(2)
    expect(started.timing.people).toBe(2)
    const members = await admin<{ workerId: string; employeeId: string | null }>('SELECT "workerId", "employeeId" FROM "OperationScanMember" WHERE "scanId" = $1 ORDER BY "workerId"', [started.scan.id])
    expect(members.map((row) => row.workerId).sort()).toEqual([lead, operator].sort())
    expect(members.every((row) => row.employeeId !== null)).toBe(true)
    const report = await ok('op', 'POST', '/production/scans', { clientScanId: cid('team-report'), bundleId: bundles[2], good: 20 }, 201)
    expect((await admin('SELECT "workerId" FROM "OperationScanMember" WHERE "scanId" = $1', [report.scan.id])).map((row) => row.workerId).sort()).toEqual([lead, operator].sort())
    await admin(`UPDATE "CrewMember" SET active = false, "leftAt" = now(), "updatedAt" = now() WHERE "crewSessionId" = $1`, [crew])
    await admin(`UPDATE "CrewSession" SET "endedAt" = now(), "endReason" = 'SIGNED_OUT', "updatedAt" = now() WHERE id = $1`, [crew])
  })
})

describe('the qualification check at the start (B-W2b-39; MES-024, MES-246)', () => {
  it('an authorisation missing on a kept machine class holds the start, never lifted; a skill missing only warns', async () => {
    // The cutting table asks an authorisation, as the office says (B-W2b-139: MachineClass.authorisationRequired; an
    // authorisation of the class at the site no longer keeps it): the team leader is authorised on it (made up).
    const tableClass = (await admin<{ id: string }>(`SELECT c.id FROM "Machine" m JOIN "MachineClass" c ON c.id = m."classId" WHERE m."tenantId" = $1 AND m."stationId" = $2 AND c.code = 'CUTTING_TABLE'`, [T, cut1]))[0]!.id
    await admin(`UPDATE "MachineClass" SET "authorisationRequired" = true, version = version + 1, "updatedAt" = now() WHERE id = $1`, [tableClass])
    const leadEmployee = (await admin<{ id: string }>('SELECT "employeeId" AS id FROM "Worker" WHERE id = $1', [lead]))[0]!.id
    await admin(`INSERT INTO "MachineAuthorisation" (id, "tenantId", "siteId", "employeeId", "machineClassId", "authorisedOn", "authorisedById", "createdAt", "updatedAt", "createdById") VALUES ($1, $2, $3, $4, $5, current_date - 30, $6, now(), now(), $6)`, [newId(), T, siteA1, leadEmployee, tableClass, idOf('actor')])
    const held = await no('opCut', 'POST', '/production/terminal/start', { clientScanId: cid('cut-held'), bundleId: bundles[3] }, 409)
    expect(refusalOf(held)).toBe('refusal/NOT_AUTHORISED')
    expect(await rowsOf(bundles[3]!)).toEqual([])
    const warned = await ok('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('cut-warned'), bundleId: bundles[3] }, 201)
    expect(warned.scan.operation.seq).toBe(10)
    expect(warned.qualification).toMatchObject({ mode: 'WARN' })
    await ok('leadCut', 'POST', '/production/terminal/hand-back', { clientScanId: cid('cut-back'), bundleId: bundles[3] }, 201)
  })

  it('the rule is the site\'s (B-W2b-81): STRICT holds that same missing skill for a team leader, in words; nothing is written; FREE checks nothing', async () => {
    const setRule = (mode: string) => admin(`UPDATE "ProductionSettings" SET "qualificationRule" = $1::"FloorRuleMode" WHERE id = $2`, [mode, siteA1])
    const before = (await rowsOf(bundles[3]!)).length
    await setRule('STRICT')
    const held = await no('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('cut-strict'), bundleId: bundles[3] }, 409)
    expect(refusalOf(held)).toBe('refusal/NOT_QUALIFIED')
    expect(held.message).toMatch(/A team leader may override it with their PIN and a reason\.$/)
    expect(await rowsOf(bundles[3]!)).toHaveLength(before)
    await setRule('FREE')
    const free = await ok('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('cut-free'), bundleId: bundles[3] }, 201)
    expect(free.qualification ?? null).toBeNull()
    await ok('leadCut', 'POST', '/production/terminal/hand-back', { clientScanId: cid('cut-free-back'), bundleId: bundles[3] }, 201)
    await setRule('WARN')
  })
})

describe('open work paused at clock-out, and the next sign-in offers to continue (MES-117)', () => {
  it('pauses the person’s running work at the clock-out’s moment, once', async () => {
    // Times from the database's clock (the clock-out is a badge sent online: it counts at the server's time; a VM clock
    // that lags the host under load must not make the start look later than the clock-out).
    const dbNow = (await admin<{ now: Date }>('SELECT now() AS now'))[0]!.now
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('before-out'), bundleId: bundles[4], occurredAt: new Date(dbNow.getTime() - 10 * 60_000).toISOString() }, 201)
    const open = await ok('op', 'GET', '/production/terminal/open')
    expect(open.clockOutWarning).toMatch(/^Your open bundle W2B40-BN-5-.* will be paused\.$/)
    const employee = (await admin<{ id: string }>('SELECT "employeeId" AS id FROM "Worker" WHERE id = $1', [operator]))[0]!.id
    const clockEventId = newId()
    const [{ outAt }] = (await admin<{ outAt: Date }>(
      `INSERT INTO "ClockEvent" (id, "tenantId", "companyId", "siteId", "employeeId", "workerId", "deviceId", kind, source, "occurredAt", "deviceTime", "clientEventId", "createdById")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'OUT', 'BADGE', now(), now(), $8, $6) RETURNING "occurredAt" AS "outAt"`,
      [clockEventId, T, companyA, siteA1, employee, operator, tablets.sew, `t-${run}-clock-out`],
    )) as [{ outAt: Date }]
    const caller = callerFor(h.database, systemContext(T, newId()))
    const payload = { clockEventId, siteId: siteA1, employeeId: employee, workerId: operator, source: 'BADGE' }
    expect(await pauseAtClockOut(caller, payload)).toEqual({ paused: 1, skipped: 0 })
    // Safe to repeat (the worker retries a job): nothing runs any more, nothing is written again.
    expect(await pauseAtClockOut(caller, payload)).toEqual({ paused: 0, skipped: 0 })
    const rows = await rowsOf(bundles[4]!)
    expect(rows.map((row) => [row.kind, row.pauseReasonCode, row.workerId, row.deviceId])).toEqual([
      ['START', null, operator, tablets.sew],
      ['PAUSE', 'CLOCK_OUT', operator, null],
    ])
    expect(new Date(rows[1]!.deviceTime).toISOString()).toBe(outAt.toISOString())
    const events = await outbox('production.operation_timed', wo1)
    expect(events.at(-1)!.payload).toMatchObject({ kind: 'PAUSE', pauseReasonCode: 'CLOCK_OUT', postedBy: 'SYSTEM', team: 0 })
  })

  it('the next sign-in offers "Continue bundle … at Op 20?"; continuing is a resume', async () => {
    const open = await ok('op', 'GET', '/production/terminal/open')
    expect(open.offer).toMatchObject({ bundleId: bundles[4], workOrderOperationId: ops.sew, words: expect.stringMatching(/^Continue bundle W2B40-BN-5-.* at Op 20\?$/) })
    expect(open.items).toEqual([expect.objectContaining({ bundleId: bundles[4], state: 'PAUSED', pausedAtClockOut: true })])
    expect(open.clockOutWarning).toBeNull()
    expect((await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('continue'), bundleId: bundles[4] }, 201)).timing).toMatchObject({ state: 'RUNNING', mine: true })
  })
})

describe('offline: the timing kinds in the floor queue', () => {
  it('applies a queued pause with the tablet’s time and refuses one that does not fit, in words', async () => {
    const pausedAt = new Date(Date.now() - 30_000).toISOString()
    const answer = await ok('op', 'POST', '/floor/sync', {
      events: [
        { clientEventId: cid('q-pause'), seq: 1, kind: 'production.scan.pause', occurredAt: pausedAt, workerId: operator, payload: { bundleId: bundles[4], reasonCode: 'BREAK' } },
        { clientEventId: cid('q-pause2'), seq: 2, kind: 'production.scan.pause', occurredAt: pausedAt, workerId: operator, payload: { bundleId: bundles[4], reasonCode: 'BREAK' } },
      ],
    })
    expect(answer.events.map((event: Json) => event.status)).toEqual(['accepted', 'refused'])
    expect(answer.events[1].refusal).toMatchObject({ code: 'ALREADY_PAUSED', final: true })
    const pause = (await rowsOf(bundles[4]!)).at(-1)!
    expect(pause).toMatchObject({ kind: 'PAUSE', pauseReasonCode: 'BREAK', deviceId: tablets.sew })
    expect(new Date(pause.deviceTime).toISOString()).toBe(pausedAt)
  })
})

describe('an answer lost on its way back (B-W2b-77): the online try and its retry are one action', () => {
  const retry = (clientEventId: string, kind: string, payload: Json) => ok('op', 'POST', '/floor/sync', { events: [{ clientEventId, seq: 1, kind, occurredAt: new Date().toISOString(), workerId: operator, payload }] })
  const refusals = () => admin('SELECT code FROM "FloorRefusedAction" WHERE "tenantId" = $1 AND "deviceId" = $2', [T, tablets.sew])
  const timed = async (scanId: string) => (await outbox('production.operation_timed', wo1)).filter((row) => row.payload.scanId === scanId)
  let free: string

  beforeAll(async () => {
    // The operator's open work of the tests above is given back: the cases below start clean.
    await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('clean'), bundleId: bundles[4] }, 201)
    free = await bundle(`W2B40-BN-LOST-${run}`)
  })

  it('a Start the office recorded, retried from the queue under its id: one START, no ALREADY_RUNNING; the same for Pause and Resume', async () => {
    const before = (await refusals()).length
    const start = cid('lost-start')
    const started = await ok('op', 'POST', '/production/terminal/start', { clientScanId: start, bundleId: free }, 201)
    const first = await retry(start, 'production.scan.start', { bundleId: free })
    expect(first.events[0]).toMatchObject({ status: 'duplicate', refusal: null, result: { type: 'OperationScan', id: started.scan.id } })
    const pause = cid('lost-pause')
    await ok('op', 'POST', '/production/terminal/pause', { clientScanId: pause, bundleId: free, reasonCode: 'MATERIAL_WAIT' }, 201)
    expect((await retry(pause, 'production.scan.pause', { bundleId: free, reasonCode: 'MATERIAL_WAIT' })).events[0]).toMatchObject({ status: 'duplicate', refusal: null })
    const resume = cid('lost-resume')
    await ok('op', 'POST', '/production/terminal/resume', { clientScanId: resume, bundleId: free }, 201)
    expect((await retry(resume, 'production.scan.resume', { bundleId: free })).events[0]).toMatchObject({ status: 'duplicate', refusal: null })
    expect((await rowsOf(free)).map((row) => row.kind)).toEqual(['START', 'PAUSE', 'RESUME'])
    expect(await timed(started.scan.id)).toHaveLength(1)
    expect(await refusals()).toHaveLength(before)
    await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('done'), bundleId: free }, 201)
  })

  it('the retry may be read while the try still runs: whichever comes first records, neither is refused, one START', async () => {
    for (let round = 0; round < 4; round += 1) {
      const raced = await bundle(`W2B40-BN-RACE-${round}-${run}`)
      const id = cid('raced')
      const [online, queued] = await Promise.all([call('op', 'POST', '/production/terminal/start', { clientScanId: id, bundleId: raced }), retry(id, 'production.scan.start', { bundleId: raced })])
      expect([200, 201], online.body).toContain(online.statusCode)
      expect(queued.events[0], JSON.stringify(queued)).toMatchObject({ refusal: null, result: { type: 'OperationScan' } })
      expect((await rowsOf(raced)).map((row) => row.kind)).toEqual(['START'])
      await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('done'), bundleId: raced }, 201)
    }
  })
})

describe('owr-s5-10 (lead 14’s decision C): Pause is one tap — no reason, and the server writes NO_REASON_PAUSE', () => {
  // The basket page's Pause (design core.js:574, fplus.js:134) sends the basket's code and its step, never a reason; the
  // …_floor_work_w2b_guards timing trigger stays as it is (a PAUSE has a code with no space; the reasons table is not asked).
  const code = `W2B40-BN-NR-${run.toUpperCase()}`
  const onePause = (clientScanId: string) => ({ clientScanId, code, workOrderOperationId: ops.sew })
  const scanRow = async (id: string) => (await admin<{ pauseReasonCode: string | null; reason: string | null }>('SELECT "pauseReasonCode", reason FROM "OperationScan" WHERE id = $1', [id]))[0]
  let quiet: string

  beforeAll(async () => {
    quiet = await bundle(code)
  })

  it('a Pause with no reasonCode → 201: the scan keeps the constant and no note, the event carries it, and a Resume after it works', async () => {
    expect(NO_REASON_PAUSE).toBe('NO_REASON_GIVEN')
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('nr-start'), bundleId: quiet }, 201)
    const paused = await ok('op', 'POST', '/production/terminal/pause', onePause(cid('nr-pause')), 201)
    expect(paused.scan).toMatchObject({ kind: 'PAUSE', bundleId: quiet, pauseReasonCode: NO_REASON_PAUSE, operation: { id: ops.sew, seq: 20 } })
    expect(paused.timing).toMatchObject({ state: 'PAUSED', mine: true, pauseReasonCode: NO_REASON_PAUSE, pausedAtClockOut: false, actions: ['RESUME', 'PARTIAL', 'HAND_BACK'] })
    expect(paused.words).toMatch(/ at Op 20 paused\.$/)
    expect(await scanRow(paused.scan.id)).toEqual({ pauseReasonCode: NO_REASON_PAUSE, reason: null })
    const [event] = (await outbox('production.operation_timed', wo1)).filter((row) => row.payload.scanId === paused.scan.id)
    expect(event!.payload).toMatchObject({ kind: 'PAUSE', bundleId: quiet, pauseReasonCode: NO_REASON_PAUSE, postedBy: 'FLOOR', team: 0 })
    const resumed = await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('nr-resume'), bundleId: quiet }, 201)
    expect(resumed.timing).toMatchObject({ state: 'RUNNING', mine: true, pauseReasonCode: null })
    // A note sent without a code is not kept: a reasonless Pause has no words.
    const noted = await ok('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-noted')), note: 'Made-up words' }, 201)
    expect(await scanRow(noted.scan.id)).toEqual({ pauseReasonCode: NO_REASON_PAUSE, reason: null })
    await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('nr-resume2'), bundleId: quiet }, 201)
  })

  it('a Pause WITH a code stays exactly as before; a wrong code is still refused, the constant picked by hand too', async () => {
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-unknown')), reasonCode: 'NO_SUCH_REASON' }, 409))).toBe('refusal/PAUSE_REASON_UNKNOWN')
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-system')), reasonCode: 'CLOCK_OUT' }, 409))).toBe('refusal/PAUSE_REASON_SYSTEM')
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-other')), reasonCode: 'OTHER' }, 409))).toBe('refusal/NOTE_NEEDED')
    // The constant is no row of the reasons table: sent as a pick, it is an unknown code like any other.
    expect(refusalOf(await no('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-picked')), reasonCode: NO_REASON_PAUSE }, 409))).toBe('refusal/PAUSE_REASON_UNKNOWN')
    // A code that is no code at all is still the request's own mistake.
    await no('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-bad')), reasonCode: 'not a code' }, 400)
    const picked = await ok('op', 'POST', '/production/terminal/pause', { ...onePause(cid('nr-material')), reasonCode: 'MATERIAL_WAIT' }, 201)
    expect(picked.scan.pauseReasonCode).toBe('MATERIAL_WAIT')
    expect(picked.timing).toMatchObject({ state: 'PAUSED', pauseReasonCode: 'MATERIAL_WAIT' })
    await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('nr-resume3'), bundleId: quiet }, 201)
  })

  it('offline: a queued Pause with no reasonCode (the basket page’s payload) replays and succeeds with the tablet’s time', async () => {
    const pausedAt = new Date(Date.now() - 20_000).toISOString()
    const answer = await ok('op', 'POST', '/floor/sync', {
      events: [{ clientEventId: cid('nr-q-pause'), seq: 1, kind: 'production.scan.pause', occurredAt: pausedAt, workerId: operator, payload: { code, workOrderOperationId: ops.sew } }],
    })
    expect(answer.events[0]).toMatchObject({ status: 'accepted', refusal: null, result: { type: 'OperationScan' } })
    const pause = (await rowsOf(quiet)).at(-1)!
    expect(pause).toMatchObject({ kind: 'PAUSE', pauseReasonCode: NO_REASON_PAUSE, deviceId: tablets.sew })
    expect(new Date(pause.deviceTime).toISOString()).toBe(pausedAt)
    await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('nr-resume4'), bundleId: quiet }, 201)
  })

  it('an answer lost (B-W2b-77): the online try (Idempotency-Key = clientScanId) and its queued retry under the same id are ONE Pause', async () => {
    const before = (await rowsOf(quiet)).length
    const id = cid('nr-lost')
    const online = await app.inject({ method: 'POST', url: '/production/terminal/pause', headers: { 'x-test-session': 'op', 'idempotency-key': id }, payload: onePause(id) })
    expect(online.statusCode, online.body).toBe(201)
    const retried = await ok('op', 'POST', '/floor/sync', { events: [{ clientEventId: id, seq: 1, kind: 'production.scan.pause', occurredAt: new Date().toISOString(), workerId: operator, payload: { code, workOrderOperationId: ops.sew } }] })
    expect(retried.events[0]).toMatchObject({ status: 'duplicate', refusal: null, result: { type: 'OperationScan', id: online.json().scan.id } })
    const rows = await rowsOf(quiet)
    expect(rows).toHaveLength(before + 1)
    expect(rows.at(-1)).toMatchObject({ kind: 'PAUSE', pauseReasonCode: NO_REASON_PAUSE })
    await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('nr-clean'), bundleId: quiet }, 201)
  })
})

describe('owr-s5-16 (look W-14; design core.js remember/undoLast, walk 14 "press Undo: it is back"): the Undo of a Done gives the work back as it was', () => {
  // The basket page's Done is the scans' one tap (POST /production/scans); its Undo the scans' own undo of that report. The basket
  // page reads the same timing (baskets/read.ts work: timingViewOf) as GET /production/terminal/state.
  const state = async (bundleId: string) => (await ok('op', 'GET', `/production/terminal/state?bundleId=${bundleId}&workOrderOperationId=${ops.sew}`)).timing
  const done = async (bundleId: string) => (await ok('op', 'POST', '/production/scans', { clientScanId: cid('w14-done'), bundleId, good: 20 }, 201)).scan.id as string
  const undoDone = (scanId: string) => ok('op', 'POST', `/production/scans/${scanId}/undo`, { clientScanId: cid('w14-undo') }, 201)
  const timed = async (scanId: string) => (await outbox('production.operation_timed', wo1)).filter((row) => row.payload.scanId === scanId)
  const W14 = { running: '', paused: '', oneTap: '', first: '', second: '' }

  beforeAll(async () => {
    for (const key of Object.keys(W14) as (keyof typeof W14)[]) W14[key] = await bundle(`W2B40-BN-W14-${key.toUpperCase()}-${run}`)
  })

  it('Working → Done → Undo: Working again, the same worker, at once (no Start); the stretch the Done closed keeps its minutes', async () => {
    const started = await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('w14-start'), bundleId: W14.running }, 201)
    expect(started.timing).toMatchObject({ state: 'RUNNING', mine: true })
    const reportId = await done(W14.running)
    expect(await state(W14.running)).toMatchObject({ state: 'REPORTED', actions: [] })
    const undone = await undoDone(reportId)
    expect(undone.scan).toMatchObject({ kind: 'UNDO', correctsId: reportId })
    expect(await state(W14.running)).toMatchObject({ state: 'RUNNING', mine: true, actions: ['PAUSE', 'PARTIAL', 'HAND_BACK'] })
    const rows = await rowsOf(W14.running)
    expect(rows.map((row) => [row.kind, row.workerId, row.stationId, row.deviceId])).toEqual([
      ['START', operator, sew1, tablets.sew],
      ['REPORT', operator, sew1, tablets.sew],
      ['UNDO', operator, sew1, tablets.sew],
      ['START', operator, sew1, tablets.sew],
    ])
    // The restored START is a START like any other: its event names the work, never the person or the station (Statuto art. 4).
    const back = rows.at(-1)!
    const [event] = await timed(back.id)
    expect(event!.payload).toEqual({ workOrderId: wo1, number: 'SEED-WO-0001', siteId: siteA1, bundleId: W14.running, scanId: back.id, operationId: ops.sew, operationSeq: 20, kind: 'START', pauseReasonCode: null, pieces: 0, team: 0, postedBy: 'FLOOR' })
    // A resend of the same Undo answers the first: nothing is given back twice.
    const again = await ok('op', 'POST', `/production/scans/${reportId}/undo`, { clientScanId: undone.scan.clientScanId }, 200)
    expect(again.scan.id).toBe(undone.scan.id)
    expect(await rowsOf(W14.running)).toHaveLength(4)
    // Done again works (the work runs), and its Undo gives it back once more.
    const secondReport = await done(W14.running)
    await undoDone(secondReport)
    expect(await state(W14.running)).toMatchObject({ state: 'RUNNING', mine: true })
    expect((await rowsOf(W14.running)).map((row) => row.kind)).toEqual(['START', 'REPORT', 'UNDO', 'START', 'REPORT', 'UNDO', 'START'])
    await done(W14.running)
  })

  it('Paused → Done → Undo: Paused again, with the same reason; Resume then works', async () => {
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('w14-p-start'), bundleId: W14.paused }, 201)
    await ok('op', 'POST', '/production/terminal/pause', { clientScanId: cid('w14-p-pause'), bundleId: W14.paused, reasonCode: 'MATERIAL_WAIT' }, 201)
    await undoDone(await done(W14.paused))
    expect(await state(W14.paused)).toMatchObject({ state: 'PAUSED', mine: true, pauseReasonCode: 'MATERIAL_WAIT', actions: ['RESUME', 'PARTIAL', 'HAND_BACK'] })
    const rows = await rowsOf(W14.paused)
    expect(rows.map((row) => [row.kind, row.pauseReasonCode, row.workerId])).toEqual([
      ['START', null, operator],
      ['PAUSE', 'MATERIAL_WAIT', operator],
      ['REPORT', null, operator],
      ['UNDO', null, operator],
      ['START', null, operator],
      ['PAUSE', 'MATERIAL_WAIT', operator],
    ])
    expect((await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('w14-p-resume'), bundleId: W14.paused }, 201)).timing).toMatchObject({ state: 'RUNNING', mine: true })
    await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('w14-p-clean'), bundleId: W14.paused }, 201)
  })

  it('a one-tap Done (nothing started, F3) → Undo: the basket waits as it did — no START is invented', async () => {
    await undoDone(await done(W14.oneTap))
    expect(await state(W14.oneTap)).toMatchObject({ state: 'NOT_STARTED', actions: ['START'] })
    expect((await rowsOf(W14.oneTap)).map((row) => row.kind)).toEqual(['REPORT', 'UNDO'])
  })

  it('one bundle at a time: Done, then another basket started, then the Undo — the first comes back waiting, the second keeps running', async () => {
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('w14-1-start'), bundleId: W14.first }, 201)
    const reportId = await done(W14.first)
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('w14-2-start'), bundleId: W14.second }, 201)
    // The Undo itself still goes (only the device's count scans are "the last one"): it never fails for the work it cannot give back.
    await undoDone(reportId)
    expect(await state(W14.first)).toMatchObject({ state: 'NOT_STARTED', actions: ['START'] })
    expect((await rowsOf(W14.first)).map((row) => row.kind)).toEqual(['START', 'REPORT', 'UNDO'])
    expect(await state(W14.second)).toMatchObject({ state: 'RUNNING', mine: true })
    await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('w14-2-clean'), bundleId: W14.second }, 201)
  })
})

describe('owr-s5-16 (look W-6; design fplus.js:134 floorDock, core.js:574 pause): the team leader pauses another worker\'s basket, for them', () => {
  let held: string

  beforeAll(async () => {
    // The team leader's phone: the floor's rights and floor.lead (made up; the plain 'lead' session has no floor.lead).
    SESSIONS.leader = { ...floor(tablets.sew2, lead), grants: [{ permissions: ['production.scan', 'floor.work', 'floor.lead'], companies: [companyA], sites: [siteA1], parties: 'all' }] }
    // Upper case: the basket page sends the code as scanned, and a code is read in capitals (as the owr-s5-10 cases above).
    held = await bundle(`W2B40-BN-W6-${run.toUpperCase()}`)
  })

  it('the basket page\'s Pause (code + step, no reason) on Omar\'s running work: 201, the row names Omar and his station, the leader only entered it', async () => {
    await ok('op', 'POST', '/production/terminal/start', { clientScanId: cid('w6-start'), bundleId: held }, 201)
    const code = (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [held]))[0]!.code
    const paused = await ok('leader', 'POST', '/production/terminal/pause', { clientScanId: cid('w6-pause'), code, workOrderOperationId: ops.sew }, 201)
    expect(paused.scan).toMatchObject({ kind: 'PAUSE', bundleId: held, pauseReasonCode: NO_REASON_PAUSE, stationId: sew1, deviceId: tablets.sew2 })
    expect(paused.timing).toMatchObject({ state: 'PAUSED', mine: false, actions: [] })
    const [row] = await admin<{ workerId: string; stationId: string; createdById: string }>('SELECT "workerId", "stationId", "createdById" FROM "OperationScan" WHERE id = $1', [paused.scan.id])
    expect(row).toEqual({ workerId: operator, stationId: sew1, createdById: lead })
    // Omar's own phone: his work is paused, and his Start (a resume) goes on with it.
    expect(await ok('op', 'GET', `/production/terminal/state?bundleId=${held}&workOrderOperationId=${ops.sew}`)).toMatchObject({ timing: { state: 'PAUSED', mine: true, actions: ['RESUME', 'PARTIAL', 'HAND_BACK'] } })
    expect((await ok('op', 'POST', '/production/terminal/resume', { clientScanId: cid('w6-resume'), bundleId: held }, 201)).timing).toMatchObject({ state: 'RUNNING', mine: true })
    // The event names the work, never the person or the station (Statuto art. 4).
    const [event] = (await outbox('production.operation_timed', wo1)).filter((one) => one.payload.scanId === paused.scan.id)
    expect(event!.payload).toMatchObject({ kind: 'PAUSE', bundleId: held, postedBy: 'FLOOR', team: 0 })
    expect(JSON.stringify(event!.payload)).not.toContain(operator)
  })

  it('only a Pause, only a team leader: without floor.lead it stays "another person"; a resume of another\'s work stays the person\'s own', async () => {
    expect(refusalOf(await no('lead', 'POST', '/production/terminal/pause', { clientScanId: cid('w6-nolead'), bundleId: held, workOrderOperationId: ops.sew }, 409))).toBe('refusal/OPEN_BY_OTHER')
    await ok('leader', 'POST', '/production/terminal/pause', { clientScanId: cid('w6-pause2'), bundleId: held, workOrderOperationId: ops.sew }, 201)
    expect(refusalOf(await no('leader', 'POST', '/production/terminal/resume', { clientScanId: cid('w6-resume-lead'), bundleId: held, workOrderOperationId: ops.sew }, 409))).toBe('refusal/OPEN_BY_OTHER')
    // A paused one is not paused twice: the leader is told it is paused already.
    expect(refusalOf(await no('leader', 'POST', '/production/terminal/pause', { clientScanId: cid('w6-pause3'), bundleId: held, workOrderOperationId: ops.sew }, 409))).toBe('refusal/ALREADY_PAUSED')
    await ok('op', 'POST', '/production/terminal/hand-back', { clientScanId: cid('w6-clean'), bundleId: held }, 201)
  })
})

describe('owr-s5-ov-c3 (BLOCKS.md C22): "B-1 runs: pause it and start this?" — the worker\'s own act, with a reason', () => {
  const OVERRIDE = { reason: 'The other basket waits for thread.', codes: ['OTHER_RUNNING'] }
  let x = ''
  let y = ''

  beforeAll(async () => {
    x = await bundle(`W2B40-BN-C22X-${run}`.toUpperCase())
    y = await bundle(`W2B40-BN-C22Y-${run}`.toUpperCase())
    // The team leader on the cutting tablet starts X (anything of theirs still running is paused by the same rule).
    await ok('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('c22-x'), bundleId: x, override: OVERRIDE }, 201)
  })

  it('START of Y while X runs: the warning (nothing written); with a reason: X paused (their own PAUSE) and Y started, both audited with the override', async () => {
    const warned = await no('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('c22-y-no'), bundleId: y }, 409)
    expect(warned.issues).toEqual([{ path: 'override/OTHER_RUNNING', message: expect.stringMatching(/^You run bundle W2B40-BN-C22X-.* at Op 10 .*: pause it and start this\?$/), words: { en: expect.any(String), it: expect.stringContaining('Cut leather panels: lo metti in pausa e inizi questo?') } }])
    expect(await rowsOf(y)).toEqual([])
    const short = await call('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('c22-y-short'), bundleId: y, override: { reason: 'no', codes: ['OTHER_RUNNING'] } })
    expect(short.statusCode, short.body).toBe(400)

    const started = await ok('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('c22-y'), bundleId: y, override: OVERRIDE }, 201)
    expect(started.scan).toMatchObject({ kind: 'START', bundleId: y, operation: { id: ops.cut } })
    expect(started.words).toMatch(/^W2B40-BN-C22X-.* at Op 10 paused\. Started W2B40-BN-C22Y-.* at Op 10\.$/)
    const xRows = await rowsOf(x)
    expect(xRows.map((row) => [row.kind, row.pauseReasonCode, row.workerId, row.deviceId])).toEqual([
      ['START', null, lead, tablets.cut],
      ['PAUSE', NO_REASON_PAUSE, lead, tablets.cut],
    ])
    const pauseId = xRows[1]!.id as string
    const audits = await admin<{ action: string; after: Json; reason: string | null }>('SELECT action, after, reason FROM "AuditLog" WHERE "recordId" IN ($1, $2) ORDER BY at, id', [pauseId, started.scan.id])
    expect(audits.map((row) => row.action).sort()).toEqual(['production.pauseOperation', 'production.startOperation'])
    for (const row of audits) expect(row.after.overridden).toEqual({ codes: ['OTHER_RUNNING'], reason: OVERRIDE.reason })
    const pause = audits.find((row) => row.action === 'production.pauseOperation')!
    expect(pause.after).toMatchObject({ bundleId: x, kind: 'PAUSE', switchedTo: { bundleId: y, scanId: started.scan.id } })
    expect(pause.reason).toMatch(/^Paused to start W2B40-BN-C22Y-.* at Op 10\.$/)
    // The events name the work, never the person (Statuto art. 4): X's PAUSE, then Y's START.
    const timed = (await outbox('production.operation_timed', wo1)).filter((one) => one.payload.scanId === pauseId || one.payload.scanId === started.scan.id)
    expect(timed.map((one) => one.payload.kind)).toEqual(['PAUSE', 'START'])
    for (const one of timed) expect(JSON.stringify(one.payload)).not.toContain(lead)
  })

  it('RESUME of X while Y runs: the same warning; with a reason Y is paused and X goes on', async () => {
    expect(refusalOf(await no('leadCut', 'POST', '/production/terminal/resume', { clientScanId: cid('c22-rx-no'), bundleId: x }, 409))).toBe('override/OTHER_RUNNING')
    const resumed = await ok('leadCut', 'POST', '/production/terminal/resume', { clientScanId: cid('c22-rx'), bundleId: x, override: OVERRIDE }, 201)
    expect(resumed.timing).toMatchObject({ state: 'RUNNING', mine: true })
    expect((await rowsOf(y)).map((row) => row.kind)).toEqual(['START', 'PAUSE'])
  })

  it('KEEP: the basket that runs is not started twice (ALREADY_RUNNING, never passable); the queue\'s resend answers its receipt', async () => {
    const twice = await no('leadCut', 'POST', '/production/terminal/start', { clientScanId: cid('c22-x2'), bundleId: x, override: OVERRIDE }, 409)
    expect(refusalOf(twice)).toBe('refusal/ALREADY_RUNNING')
    // Clean up: nothing of the leader's runs or waits after this file.
    await ok('leadCut', 'POST', '/production/terminal/hand-back', { clientScanId: cid('c22-hx'), bundleId: x }, 201)
    await ok('leadCut', 'POST', '/production/terminal/hand-back', { clientScanId: cid('c22-hy'), bundleId: y }, 201)
  })
})
