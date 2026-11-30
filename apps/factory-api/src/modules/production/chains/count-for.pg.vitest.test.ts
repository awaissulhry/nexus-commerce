import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { UNDO_WINDOW_MS } from '@nexus/factory-domain/production/scans/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedLabour } from '../../../../../../packages/factory-db/seed/labour'
import { seed as seedPrivacy } from '../../../../../../packages/factory-db/seed/privacy'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedSkills } from '../../../../../../packages/factory-db/seed/skills'
import { seed as seedTime } from '../../../../../../packages/factory-db/seed/time'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owb-fl-lm16 (S5, the closing feature; LF look/S5.md row 30; P/lines.js chainSelBar; lead 88's yes of 2026-11-29) — the office counts
 * at a chain's cell on someone's behalf, through the app's real routes on a throwaway PostgreSQL 17 database from the migrations (the
 * runtime logins, row-level security, the grants and every trigger are real), on the factory-db seeds: plant A1 names workers (its
 * operator acknowledged the worker notice), SEED-WO-0001 IN_PROGRESS on line L1 here, routing 10 cut, 20 sew, 30 final inspection,
 * 40 pack; each test counts made-up bundles of 5 garments in a cell of its own. Every name and value is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/chains/count-for`.
 *
 * What it holds: a person with production.scan.behalf counts ON BEHALF through today's REPORT — the row names the person (or, at a
 * site that records the station, the station) and the office person as who entered it, with the office's mark; a resend counts
 * nothing again; "All done" counts every bundle left and stops at the first refusal; a person without the right is refused (no tap
 * on the page: the read of who a count may name answers 403); a held lot is refused; another brand's lot is unknown (404).
 */

let h: Harness
let app: FastifyInstance

const NS = 'lm16-chain-count'
const idOf = (key: string) => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')
const siteA1 = idOf('site:A1')
const lineL1 = idOf('site:A1:line:L1')
const p2 = idOf('party:P2')
const operator = idOf('worker:A1:operator')
const notAcknowledged = newId()
const officeSelf = newId()
const counterUser = newId()
const MARK = 'Entered in the office: counted on the chain'

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (actorId: string, permissions: Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions, parties)] })
const SESSIONS: Record<string, SessionContext> = {
  counter: office(counterUser, ['workorders.view', 'production.scan.behalf']),
  viewer: office(newId(), ['workorders.view']),
  otherBrand: office(newId(), ['workorders.view', 'production.scan.behalf'], [p2]),
  // owr-s5-2 step 4: another office person who may count on the chain too.
  counter2: office(newId(), ['workorders.view', 'production.scan.behalf']),
}

type Json = Record<string, any>
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const run = randomBytes(4).toString('hex')
let serial = 0
const sendId = (name: string) => `lm16-${run}-${name}-${++serial}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const refusalOf = (error: Json): string => String(error.issues?.[0]?.path ?? '')
const scanRow = async (id: string) => (await admin('SELECT kind::text AS kind, "bundleId", "workOrderOperationId", "workerId", "stationId", "deviceId", "createdById", reason, "goodQuantity", "clientScanId" FROM "OperationScan" WHERE id = $1', [id]))[0]!
const scansOf = async (bundleIds: readonly string[]) => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "OperationScan" WHERE "bundleId" = ANY($1::uuid[])', [bundleIds]))[0]!.n

let wo: string
const ops: Record<'cut' | 'sew' | 'qc' | 'pack', string> = { cut: '', sew: '', qc: '', pack: '' }
const used = new Set<string>()
/** The cells two tests share: the "+12" test's (its second step is the STATION site's), the refusals' (nothing is written there). */
let first: { readonly cell: string; readonly bundles: string[] }
let quiet: { readonly cell: string; readonly bundles: string[] }

/**
 * A NEW cell of WO-0001 of its own, with `count` made-up bundles of 5 garments, the oldest first. owr-s5-20 (check red 5): the seed has
 * too few cells with no bundle for every test, so each test makes its own — a copy of WO-0001's first cell (its order line too) under a
 * new id and a made-up size (the cell's unique key), room for its bundles — by hand, the triggers off for the one statement (as this file
 * plants rows).
 */
async function freshCell(count: number): Promise<{ readonly cell: string; readonly bundles: string[] }> {
  const source = (await admin<{ id: string }>('SELECT id FROM "WorkOrderSize" WHERE "workOrderId" = $1 ORDER BY id LIMIT 1', [wo]))[0]
  expect(source, 'WO-0001 has a cell to copy (seed/production.ts)').toBeDefined()
  const cell = { id: newId() }
  await admin('BEGIN')
  try {
    await admin("SET LOCAL session_replication_role = 'replica'")
    await admin(
      `INSERT INTO "WorkOrderSize" SELECT (jsonb_populate_record(s, jsonb_build_object('id', $2::text, 'size', $3::text, 'quantity', GREATEST(s.quantity, $4::int)))).* FROM "WorkOrderSize" s WHERE s.id = $1`,
      [source!.id, cell.id, `LM16-${++serial}`, 5 * count],
    )
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
  used.add(cell.id)
  const bundles: string[] = []
  for (let n = 0; n < count; n++) {
    const id = newId()
    await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 5, now() - make_interval(mins => $7), now())`, [id, T, siteA1, wo, cell!.id, `LM16-BN-${++serial}-${run}`, 60 - n])
    bundles.push(id)
  }
  return { cell: cell!.id, bundles }
}

const body = (cell: string, operationId: string, extra: Json = {}) => ({ lineId: lineL1, operationId, workOrderSizeId: cell, workerId: operator, clientEventId: sendId('count'), ...extra })
const COUNT = '/production/chains/report-on-behalf'

beforeAll(async () => {
  h = await startHarness('lm16_count')
  h.clock.set(new Date())
  for (const seed of [seedCore, seedPrivacy, seedTime, seedLabour, seedReasons, seedSkills]) await seed({ db: h.database, namespace: NS })
  const worker = (id: string, name: string, userId: string | null = null) =>
    admin(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale, "employeeCode", status, "userId") VALUES ($1, $2, $3, $4, $5, 'it', $6, 'ACTIVE', $7)`, [id, T, companyA, siteA1, name, `LM16-${name}`, userId])
  await worker(notAcknowledged, 'No Notice')
  await admin('INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, \'ACTIVE\')', [counterUser, T, `lm16-${run}@example.com`, 'Made-up Office Person'])
  // The office person is also a worker of A1 (a team leader with an office account), who acknowledged the notice.
  await worker(officeSelf, 'Office Self', counterUser)
  await admin(
    `INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime", "createdById")
     SELECT $1, "tenantId", "siteId", $2, "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", now(), now(), $2 FROM "WorkerNoticeAck" WHERE "workerId" = $3 LIMIT 1`,
    [newId(), officeSelf, operator],
  )
  wo = (await admin<{ id: string }>('SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 AND number = $2', [T, 'SEED-WO-0001']))[0]!.id
  for (const row of await admin<{ id: string; seq: number }>('SELECT id, seq FROM "WorkOrderOperation" WHERE "workOrderId" = $1', [wo])) ops[({ 10: 'cut', 20: 'sew', 30: 'qc', 40: 'pack' } as const)[row.seq as 10]] = row.id
  // WO-0001 runs on line L1 (its chain).
  await admin('UPDATE "WorkOrder" SET "lineId" = $2 WHERE id = $1', [wo, lineL1])
  await admin(`UPDATE "ProductionSettings" SET "skippedOperationRule" = 'FREE', "quantityGuard" = 'FREE' WHERE id = $1`, [siteA1])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('owb-fl-lm16 — who the office may count for', () => {
  it('the site\'s people who may be named (its own worker and anyone before the notice left out); without the right: 403, so the page draws no tap', async () => {
    const who = await ok('counter', 'GET', `/production/chains/${lineL1}/on-behalf`)
    expect(who.subject).toBe('WORKER')
    const ids = (who.who as Json[]).map((row) => row.id)
    expect(ids).toContain(operator)
    expect(ids).not.toContain(officeSelf)
    expect(ids).not.toContain(notAcknowledged)
    expect((await call('viewer', 'GET', `/production/chains/${lineL1}/on-behalf`)).statusCode).toBe(403)
    expect((await call('counter', 'GET', `/production/chains/${newId()}/on-behalf`)).statusCode).toBe(404)
  })
})

describe('owb-fl-lm16 — "+12 (a bundle)" on someone\'s behalf', () => {
  it('reports the cell\'s next bundle through today\'s REPORT: the row names the person and the office person who entered it, with the office\'s mark; a resend counts nothing again', async () => {
    first = await freshCell(2)
    const { cell, bundles } = first
    const send = body(cell, ops.cut)
    const answer = await ok('counter', 'POST', COUNT, send, 201)
    expect(answer).toMatchObject({ replayed: false, stopped: null, pieces: 5 })
    expect(answer.reports).toHaveLength(1)
    expect(answer.reports[0].bundle).toMatchObject({ id: bundles[0], quantity: 5 })
    const row = await scanRow(answer.reports[0].scan.id)
    expect(row).toEqual({ kind: 'REPORT', bundleId: bundles[0], workOrderOperationId: ops.cut, workerId: operator, stationId: null, deviceId: null, createdById: counterUser, reason: MARK, goodQuantity: 5, clientScanId: send.clientEventId })
    // Who entered it and for whom, kept as the floor's entries on behalf keep it; the event is the office's.
    const [audit] = await admin('SELECT "actorId", reason, after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3', ['OperationScan', answer.reports[0].scan.id, 'production.scanEnteredOnBehalf'])
    expect(audit).toMatchObject({ actorId: counterUser, reason: MARK })
    expect(audit!.after).toMatchObject({ workerId: operator, stationId: null, reasonCode: 'OTHER' })
    const [event] = await admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 AND payload->>\'scanId\' = $3', [T, 'production.scan_recorded', answer.reports[0].scan.id])
    expect(event!.payload).toMatchObject({ kind: 'REPORT', postedBy: 'OFFICE', bundleId: bundles[0] })
    expect(JSON.stringify(event!.payload)).not.toContain(operator)
    // A resend: the first count, nothing written again.
    const again = await ok('counter', 'POST', COUNT, send, 200)
    expect(again).toMatchObject({ replayed: true, pieces: 5, reports: [{ scan: { id: answer.reports[0].scan.id }, bundle: { id: bundles[0] } }] })
    expect(await scansOf(bundles)).toBe(1)
  })

  it('a site that records the station: the chain\'s stations to pick, the row names the station and nobody; a station of another kind of work is the floor\'s refusal', async () => {
    // The "+12" test's cell: its first bundle reached the sewing step (reported at cutting above).
    const { cell, bundles } = first
    const stations = await admin<{ id: string; name: string; kind: string }>(`SELECT s.id, s.name, w.kind::text AS kind FROM "Station" s JOIN "WorkCentre" w ON w.id = s."workCentreId" WHERE s."siteId" = $1 AND s."lineId" = $2 AND s.status = 'ACTIVE' ORDER BY s.code, s.id`, [siteA1, lineL1])
    const sewing = stations.find((station) => station.kind === 'SEWING')
    expect(sewing, 'line L1 has a sewing station (seed/_core.ts)').toBeDefined()
    await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'STATION' WHERE id = $1`, [siteA1])
    try {
      expect(await ok('counter', 'GET', `/production/chains/${lineL1}/on-behalf`)).toEqual({ subject: 'STATION', who: stations.map(({ id, name }) => ({ id, name })) })
      expect(refusalOf(await no('counter', COUNT, body(cell, ops.sew, { stationId: sewing!.id }), 409))).toBe('refusal/BEHALF_NAMES_NOBODY')
      expect(refusalOf(await no('counter', COUNT, body(cell, ops.sew, { workerId: undefined }), 409))).toBe('refusal/BEHALF_STATION_UNKNOWN')
      expect(refusalOf(await no('counter', COUNT, body(cell, ops.sew, { workerId: undefined, stationId: newId() }), 409))).toBe('refusal/BEHALF_STATION_UNKNOWN')
      const other = stations.find((station) => station.kind !== 'SEWING')
      if (other) expect(refusalOf(await no('counter', COUNT, body(cell, ops.sew, { workerId: undefined, stationId: other.id }), 409))).toBe('refusal/OTHER_KIND')
      const answer = await ok('counter', 'POST', COUNT, body(cell, ops.sew, { workerId: undefined, stationId: sewing!.id }), 201)
      expect(await scanRow(answer.reports[0].scan.id)).toMatchObject({ bundleId: bundles[0], workOrderOperationId: ops.sew, workerId: null, stationId: sewing!.id, deviceId: null, createdById: null, reason: MARK })
    } finally {
      await admin(`UPDATE "ProductionSettings" SET "scanSubject" = 'WORKER' WHERE id = $1`, [siteA1])
    }
  })

  it('refuses in words, writing nothing: no person, oneself, someone not here, someone before the notice', async () => {
    quiet = await freshCell(1)
    const { cell, bundles } = quiet
    expect(refusalOf(await no('counter', COUNT, body(cell, ops.cut, { workerId: undefined }), 409))).toBe('refusal/BEHALF_PERSON_NEEDED')
    expect(refusalOf(await no('counter', COUNT, body(cell, ops.cut, { workerId: officeSelf }), 409))).toBe('refusal/BEHALF_SELF')
    expect(refusalOf(await no('counter', COUNT, body(cell, ops.cut, { workerId: newId() }), 409))).toBe('refusal/BEHALF_PERSON_UNKNOWN')
    const notice = await no('counter', COUNT, body(cell, ops.cut, { workerId: notAcknowledged }), 409)
    expect(refusalOf(notice)).toBe('refusal/BEHALF_NO_NOTICE')
    expect(notice.message).not.toContain('No Notice')
    expect(await scansOf(bundles)).toBe(0)
  })

  it('a person without production.scan.behalf is refused (403); another brand\'s lot, or a step of another line, is unknown (404)', async () => {
    const { cell, bundles } = quiet
    expect((await call('viewer', 'POST', COUNT, body(cell, ops.cut))).statusCode).toBe(403)
    expect((await call('otherBrand', 'POST', COUNT, body(cell, ops.cut))).statusCode).toBe(404)
    expect((await call('counter', 'POST', COUNT, body(cell, ops.cut, { lineId: newId() }))).statusCode).toBe(404)
    expect((await call('counter', 'POST', COUNT, body(newId(), ops.cut))).statusCode).toBe(404)
    expect(await scansOf(bundles)).toBe(0)
  })
})

describe('owb-fl-lm16 — "All done" on someone\'s behalf', () => {
  it('counts every bundle left, one report each; a resend counts nothing again; then nothing is left', async () => {
    const { cell, bundles } = await freshCell(3)
    const send = body(cell, ops.cut, { all: true })
    const answer = await ok('counter', 'POST', COUNT, send, 201)
    expect(answer).toMatchObject({ replayed: false, stopped: null, pieces: 15 })
    expect((answer.reports as Json[]).map((report) => report.bundle.id)).toEqual(bundles)
    for (const [n, report] of (answer.reports as Json[]).entries()) expect(await scanRow(report.scan.id)).toMatchObject({ workerId: operator, createdById: counterUser, deviceId: null, reason: MARK, clientScanId: `${send.clientEventId}.${n + 1}` })
    const again = await ok('counter', 'POST', COUNT, send, 200)
    expect(again).toMatchObject({ replayed: true, pieces: 15 })
    expect((again.reports as Json[]).map((report) => report.scan.id)).toEqual((answer.reports as Json[]).map((report) => report.scan.id))
    expect(await scansOf(bundles)).toBe(3)
    expect(refusalOf(await no('counter', COUNT, body(cell, ops.cut), 409))).toBe('refusal/NOTHING_LEFT')
  })

  it('a held lot is refused: "All done" counts the bundles before it and says why it stopped; "+12" at the held bundle is the 409', async () => {
    const { cell, bundles } = await freshCell(2)
    await admin(
      `INSERT INTO "QualityHold" (id, "tenantId", "companyId", "siteId", "subjectType", "subjectIds", "reasonCode", "reasonNote", "placedAt", "placedById", "createdById", "number")
       VALUES ($1, $2, $3, $4, 'Bundle', ARRAY[$5]::uuid[], 'QUALITY_CHECK', 'A stain found (made up).', now(), $6, $6, 'HLD-LM16-' || gen_random_uuid())`,
      [newId(), T, companyA, siteA1, bundles[1], newId()],
    )
    const answer = await ok('counter', 'POST', COUNT, body(cell, ops.cut, { all: true }), 201)
    expect((answer.reports as Json[]).map((report) => report.bundle.id)).toEqual([bundles[0]])
    expect(answer).toMatchObject({ pieces: 5, replayed: false, stopped: { code: 'ON_HOLD' } })
    expect(refusalOf(await no('counter', COUNT, body(cell, ops.cut), 409))).toBe('refusal/ON_HOLD')
    expect(await scansOf([bundles[1]!])).toBe(0)
  })
})

// ---- owr-s5-2 step 4 (lane owr-, S5 the floor; R6 D1; look S5 row 30; P/lines.js chainSelBar "−12") -------------------------------------
describe('owr-s5-2 — "−12": the office takes back its OWN count, right after it', () => {
  const TAKE_BACK = '/production/chains/take-back-on-behalf'
  const NOTE = 'Taken back in the office right after the count.'
  const back = (scanId: string, extra: Json = {}) => ({ lineId: lineL1, scanId, clientEventId: sendId('back'), ...extra })
  const undoOf = async (scanId: string) => admin('SELECT id, kind::text AS kind, "workerId", "stationId", "deviceId", "createdById", reason, "goodQuantity" FROM "OperationScan" WHERE "correctsId" = $1', [scanId])
  /** "+12 (a bundle)" for the operator at the step: the count's scan id. */
  const count = async (cell: string, operationId: string) => (await ok('counter', 'POST', COUNT, body(cell, operationId), 201)).reports[0].scan.id as string

  it('voids the count with an UNDO row (the count stays): the count\'s worker, no device, the office person, the office\'s words; the event is the office\'s; a resend does nothing again', async () => {
    const { cell, bundles } = await freshCell(2)
    const scanId = await count(cell, ops.cut)
    const send = back(scanId)
    const answer = await ok('counter', 'POST', TAKE_BACK, send, 201)
    expect(answer).toMatchObject({ undoes: scanId, replayed: false })
    const [undo, ...more] = await undoOf(scanId)
    expect(more).toEqual([])
    expect(undo).toMatchObject({ id: answer.scan.id, kind: 'UNDO', workerId: operator, stationId: null, deviceId: null, createdById: counterUser, reason: NOTE, goodQuantity: 0 })
    expect((await scanRow(scanId)).kind).toBe('REPORT')
    const [event] = await admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 AND payload->>\'scanId\' = $3', [T, 'production.scan_recorded', answer.scan.id])
    expect(event!.payload).toMatchObject({ kind: 'UNDO', postedBy: 'OFFICE', correctsId: scanId, bundleId: bundles[0] })
    const [audit] = await admin('SELECT "actorId", reason FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND action = $3', ['OperationScan', answer.scan.id, 'production.takeBackChainCount'])
    expect(audit).toMatchObject({ actorId: counterUser, reason: NOTE })
    // A resend: the first answer, nothing written again.
    expect(await ok('counter', 'POST', TAKE_BACK, send, 200)).toMatchObject({ scan: { id: answer.scan.id }, undoes: scanId, replayed: true })
    expect(await scansOf(bundles)).toBe(2)
    // The bundle counts again: "+12" picks it once more.
    expect((await ok('counter', 'POST', COUNT, body(cell, ops.cut), 201)).reports[0].bundle.id).toBe(bundles[0])
  })

  it('WALL: another office person\'s count is never theirs to take back; a taken-back count is not taken back twice', async () => {
    const { cell, bundles } = await freshCell(1)
    const scanId = await count(cell, ops.cut)
    expect(refusalOf(await no('counter2', TAKE_BACK, back(scanId), 409))).toBe('refusal/NOT_YOURS')
    expect(await undoOf(scanId)).toEqual([])
    await ok('counter', 'POST', TAKE_BACK, back(scanId), 201)
    expect(refusalOf(await no('counter', TAKE_BACK, back(scanId), 409))).toBe('refusal/VOIDED_ALREADY')
    expect(await scansOf(bundles)).toBe(2)
  })

  it('WALL (KEEP: piece pay): a worker\'s own count on the floor is never the office\'s to take back', async () => {
    const { bundles } = await freshCell(1)
    const device = newId()
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'Made-up tablet', 'TABLET', 'ACTIVE', now())`, [device, T, companyA, siteA1])
    const scanId = newId()
    // The worker's own REPORT on their tablet (the floor's command writes it; here by hand, the triggers off for the one statement).
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(
        `INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "goodQuantity", "workerId", "deviceId", "clientScanId", "serverTime") VALUES ($1, $2, $3, $4, $5, $6, 'REPORT', 5, $7, $8, $9, now())`,
        [scanId, T, siteA1, wo, ops.cut, bundles[0], operator, device, sendId('floor')],
      )
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    expect(refusalOf(await no('counter', TAKE_BACK, back(scanId), 409))).toBe('refusal/NOT_YOURS')
    expect(await undoOf(scanId)).toEqual([])
  })

  it('WALL: after the Undo time it is too late, and the count stays', async () => {
    const { cell } = await freshCell(1)
    const scanId = await count(cell, ops.cut)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + UNDO_WINDOW_MS + 5_000 })
    try {
      expect(refusalOf(await no('counter', TAKE_BACK, back(scanId), 409))).toBe('refusal/UNDO_TOO_LATE')
    } finally {
      vi.useRealTimers()
    }
    expect(await undoOf(scanId)).toEqual([])
  })

  it('a later step took the bundle: refused while it stands; once that count is taken back, this one may go too', async () => {
    const { cell } = await freshCell(1)
    const cut = await count(cell, ops.cut)
    const sew = await count(cell, ops.sew)
    expect(refusalOf(await no('counter', TAKE_BACK, back(cut), 409))).toBe('refusal/NEXT_REPORTED')
    await ok('counter', 'POST', TAKE_BACK, back(sew), 201)
    await ok('counter', 'POST', TAKE_BACK, back(cut), 201)
  })

  it('who may: without production.scan.behalf 403; another brand\'s count, another line, or no count 404', async () => {
    const { cell } = await freshCell(1)
    const scanId = await count(cell, ops.cut)
    expect((await call('viewer', 'POST', TAKE_BACK, back(scanId))).statusCode).toBe(403)
    expect((await call('otherBrand', 'POST', TAKE_BACK, back(scanId))).statusCode).toBe(404)
    expect((await call('counter', 'POST', TAKE_BACK, back(scanId, { lineId: newId() }))).statusCode).toBe(404)
    expect((await call('counter', 'POST', TAKE_BACK, back(newId()))).statusCode).toBe(404)
    expect(await undoOf(scanId)).toEqual([])
  })
})
// ---- end owr-s5-2 step 4
