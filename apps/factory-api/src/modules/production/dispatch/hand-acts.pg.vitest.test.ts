import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { DONE_UNDONE_REASON, OFFICE_HAND_MARK } from '@nexus/factory-domain/production/onbehalf/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * S5 N25 + the server part of N27 (owner round 2026-12-17; session-5 plan.md § 2): the team leader gives, takes back, starts and
 * finishes by hand, with no scan — on the local stack with the app's real routes (a throwaway PostgreSQL 17 database from the
 * migrations: the runtime logins, row-level security, the timing and history triggers are real) and the factory-db seeds (plant A1 names
 * workers; WO-0001 with its steps 10 cut / 20 sew / 30 QC / 40 pack and its order, given to team L1-A here). The operator is of L1-A, a
 * second made-up worker too; a made-up "Line Two" is the other team. Each case takes made-up baskets of its own at cut. Every name is
 * made up. Written, not run (Owner rule: checks at the end). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/dispatch/hand-acts`.
 *
 *   start for / done for   the row names the person, the leader is createdById, the mark; the same key answers once; STARTED_FOR and
 *                          DONE_FOR in the history; no notice → BEHALF_NO_NOTICE, nothing written; the office's mark is not the leader's
 *                          a Start for undone ends its own row only: a give of the basket stays open in the history and the team read
 *                          the office's Undo of a Done for: the report (the work back as it was) or a second Done's move; who entered it,
 *                          in the Undo time, with no right to move baskets; then the step may start and be given again
 *   take back              any time today (no two minutes): one basket of several, then the rest; TAKEN_BACK ends the GIVEN row;
 *                          a whole step: the answer names no basket, its Undo gives the whole step again
 *   pause and give         a running basket: TAKE_OVER_RUNNING without a reason, with one the stretch is closed and the basket given;
 *                          `backTo` names who had it
 *   whole order            one command, one group, one Undo; and the matching take back (a whole step shared with another order stays)
 *   a repeat               the same key after a lost answer: the same answer, one act (give an order, take back a give, an order)
 *   own team (G8)          another team's basket or person: a warning passed with a reason; another team's restricted order: refused
 *   restricted             a give opens a restricted basket only while it is open and of today
 *   the reads              the worker home puts today's gives first; the team read says who was given what, never a count of a person
 *   the office's read      who has what (a basket, a team), names only with the site's legal gate open; another brand: 404
 *   walls                  no money, no customer name on a floor answer; another brand's office user: 404 / 403; another site: 404
 */

let h: Harness
let app: FastifyInstance

const ns = 'hand-acts'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  second: newId(),
  secondEmployee: newId(),
  teamA: idOf('people:team:A1:L1-A'),
  teamB: newId(),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  cut: idOf('production:WO-0001:operation:10'),
  qc: idOf('production:WO-0001:operation:30'),
  phone: newId(),
  phoneSession: newId(),
  leadPhone: newId(),
  otherSiteTablet: newId(),
}

const LEAD_RIGHTS: Permission[] = ['floor.work', 'floor.lead', 'production.scan', 'production.scan.behalf', 'production.dispatch.manage', 'production.baskets.move']
const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const office = (permissions: Permission[], parties: Grant['parties'] = 'all', sites: Grant['sites'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions, companies: 'all', sites, parties }] })
const OFFICE_RIGHTS: Permission[] = ['workorders.view', 'orders.view', 'production.dispatch.manage', 'production.scan.behalf']
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  lead: floorAt(A.leadPhone, A.lead, LEAD_RIGHTS),
  otherSite: floorAt(A.otherSiteTablet, A.lead, LEAD_RIGHTS, A.siteB1, A.companyB),
  supervisor: office(OFFICE_RIGHTS),
  // The same rights: another person, and one of the other site only. Then who may move a basket back.
  colleague: office(OFFICE_RIGHTS),
  supervisorB1: office(OFFICE_RIGHTS, 'all', [A.siteB1]),
  // As the roles that move baskets in the office hold them: both rights. Then the second one alone.
  mover: office([...OFFICE_RIGHTS, 'production.baskets.move', 'production.baskets.route']),
  backOnly: office([...OFFICE_RIGHTS, 'production.baskets.route']),
  otherBrandMover: office([...OFFICE_RIGHTS, 'production.baskets.route'], [idOf('party:P2')]),
  routeReader: office([...OFFICE_RIGHTS, 'production.bundles.view']),
  // Production › Who had what.
  reader: office(['production.dispatch.view']),
  readerOtherBrand: office(['production.dispatch.view'], [idOf('party:P2')]),
  // The brand wall: every right, limited to another customer.
  otherBrand: office(OFFICE_RIGHTS, [idOf('party:P2')]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only time or another module reaches). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let events = 0
const eventId = () => `hand-${run}-${String(++events).padStart(4, '0')}`
/** An act that carries its own client id is sent under it (onbehalf/routes.ts sameKey). */
const keyOf = (payload: unknown): string => (payload as { readonly clientScanId?: string } | undefined)?.clientScanId ?? eventId()
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = keyOf(payload)) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** The codes of a refusal or of the override kit's warnings (`refusal/<CODE>`, `override/<CODE>`), sorted. */
async function no(session: string, url: string, payload: unknown, status = 409): Promise<string[]> {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return ((response.json() as Json).error?.issues as { path: string }[] | undefined)?.map((issue) => issue.path).filter((path) => /^(refusal|override)\//.test(path)).sort() ?? []
}
const REASON = 'Agreed with the other team leader'
const pass = (...codes: string[]) => ({ reason: REASON, codes })
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i
const CUSTOMER_NAME = /Seed Customer One|Seed Racing/
/** A floor answer: no money, no customer name. */
function floorSafe(body: string): void {
  expect(body).not.toMatch(PRICE_KEY)
  expect(body).not.toMatch(CUSTOMER_NAME)
}

let orderId = ''
let order: { id: string; companyId: string; partyId: string }
let baskets = 0
/** A made-up basket of WO-0001's first cell (2 garments), waiting at cut. */
async function basket(): Promise<{ readonly id: string; readonly code: string }> {
  const cell = (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [A.bundle1]))[0]!.cell
  const id = newId()
  const code = `HAND-BN-${++baskets}-${run}`.toUpperCase()
  await admin(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 2, now(), now())`, [id, A.tenant, A.siteA1, A.wo1, cell, code])
  return { id, code }
}
interface Track {
  readonly id: string
  readonly act: string
  readonly to: string | null
  readonly from: string | null
  readonly by: string | null
  readonly byUser: string | null
  readonly ends: string | null
  readonly group: string
  readonly sourceType: string
  readonly reason: string | null
}
/** A basket's history rows, oldest first. */
const tracks = (bundleId: string) =>
  admin<Track>(
    `SELECT id::text AS id, act::text AS act, "workerId"::text AS "to", "fromWorkerId"::text AS "from", "byWorkerId"::text AS "by", "byUserId"::text AS "byUser", "endsId"::text AS ends, "groupId"::text AS "group", "sourceType", reason FROM "BasketTrack" WHERE "bundleId" = $1 ORDER BY at, id`,
    [bundleId],
  )
const scans = (bundleId: string) =>
  admin<{ kind: string; workerId: string | null; createdById: string | null; reason: string | null }>('SELECT kind::text AS kind, "workerId"::text AS "workerId", "createdById"::text AS "createdById", reason FROM "OperationScan" WHERE "bundleId" = $1 ORDER BY "serverTime", id', [bundleId])
const gives = (bundleId: string) => admin<{ id: string; workerId: string }>('SELECT id::text AS id, "workerId"::text AS "workerId" FROM "DispatchAssignment" WHERE $1 = ANY("bundleIds")', [bundleId])

/** Give to…: the second worker is not set up for cut, so a give to them carries the skill warning's pass. */
const give = (session: string, workerId: string, bundleIds: string[], codes: string[] = []) =>
  ok(session, 'POST', '/production/dispatch/assignments', { workerId, bundleIds, ...(workerId === A.operator && codes.length === 0 ? {} : { override: pass(...(workerId === A.operator ? [] : ['NOT_QUALIFIED']), ...codes) }) }, 201)
async function withRestricted(work: () => Promise<void>): Promise<void> {
  await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
  try {
    await work()
  } finally {
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
  }
}
async function withOrderOfTeam(teamId: string, work: () => Promise<void>): Promise<void> {
  await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, teamId])
  try {
    await work()
  } finally {
    await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamA])
  }
}
const acknowledge = (workerId: string) =>
  admin('INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2', [workerId, A.operator])

beforeAll(async () => {
  h = await startHarness('hand_acts')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await acknowledge(A.lead)
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Leader phone', 'HANDHELD', 'ACTIVE', now())`, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])

  // A second worker of L1-A: a copy of the operator's rows under a made-up name (no notice acknowledged, no qualification).
  const copy = async (table: 'Employee' | 'Worker', from: string, changes: Record<string, string>) => {
    const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND is_generated = 'NEVER'`, [table])).map((row) => row.name)
    const values = columns.map((name) => (name in changes ? `'${changes[name]}'` : `"${name}"`))
    await replica(`INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(', ')}) SELECT ${values.join(', ')} FROM "${table}" WHERE id = $1`, [from])
  }
  const [operator] = await admin<{ employeeId: string }>('SELECT "employeeId"::text AS "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
  await copy('Employee', operator!.employeeId, { id: A.secondEmployee, ...(await namesOf('Employee')) })
  await copy('Worker', A.operator, { id: A.second, employeeId: A.secondEmployee, ...(await namesOf('Worker')) })
  await replica('DELETE FROM "TeamMember" WHERE "employeeId" = ANY($1::uuid[])', [[operator!.employeeId, A.secondEmployee]])
  for (const employeeId of [operator!.employeeId, A.secondEmployee])
    await replica(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, false, current_date - 30)`, [newId(), A.tenant, A.siteA1, A.teamA, employeeId])
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L2-${run}', 'Line Two')`, [A.teamB, A.tenant, A.companyA, A.siteA1])

  const [found] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle1],
  )
  expect(found, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  order = found!
  orderId = order.id
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
  await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, orderId, A.teamA])

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

/** The columns of a person's copy that must not repeat: a made-up name, and any badge, code or number of their own. */
async function namesOf(table: 'Employee' | 'Worker'): Promise<Record<string, string>> {
  const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND data_type = 'text'`, [table])).map((row) => row.name)
  return Object.fromEntries(columns.filter((name) => /^(code|number|badgeCode|employeeCode|employeeNumber|displayName|name|fullName)$/.test(name)).map((name) => [name, /name/i.test(name) ? 'Second Person' : `S2-${run}`]))
}

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('Start for and Done for a person (N25)', () => {
  it('at Quality a Done for a person asks why nobody looked at the garment; with a reason it goes through, and the record keeps it', async () => {
    const one = await basket()
    const moved = await call('mover', 'POST', '/production/baskets/move', { bundleIds: [one.id], toOperationId: A.qc, kind: 'FORWARD', clientEventId: eventId() })
    expect(moved.json(), moved.body).toMatchObject({ moved: 1 })
    const options = await ok('lead', 'GET', '/production/on-behalf/options')
    const send = (more: Json = {}) => call('lead', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.qc, good: 2, stationId: options.stations.find((station: Json) => station.code === 'QC-01').id, workerId: A.operator, reasonCode: 'FORGOT_TO_SCAN', ...more })
    const asked = await send()
    expect([asked.statusCode, asked.json().error.issues.map((issue: Json) => issue.path)]).toEqual([409, ['override/CHECK_POINTS_NOT_TICKED']])
    const reason = 'The tablet at Quality was off; I saw the garment on the table (made up).'
    const done = await send({ override: { reason, codes: ['CHECK_POINTS_NOT_TICKED'] } })
    expect(done.statusCode, done.body).toBe(201)
    const [kept] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE after->'overridden'->'codes' ? 'CHECK_POINTS_NOT_TICKED' ORDER BY at DESC LIMIT 1`)
    expect(kept!.after.overridden).toMatchObject({ reason })
  })

  it('the leader starts and finishes a basket for the operator: their row, the leader as who entered it, STARTED_FOR and DONE_FOR; once per key', async () => {
    const one = await basket()
    const options = await ok('lead', 'GET', '/production/on-behalf/options')
    const stationId = options.stations[0].id as string
    const body = { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, stationId, workerId: A.operator, reasonCode: 'FORGOT_TO_SCAN' }
    const started = await call('lead', 'POST', '/production/on-behalf/start', body)
    expect(started.statusCode, started.body).toBe(201)
    floorSafe(started.body)
    expect((await call('lead', 'POST', '/production/on-behalf/start', body)).statusCode).toBe(200)

    const done = await call('lead', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, good: 2, stationId, workerId: A.operator, reasonCode: 'FORGOT_TO_SCAN' })
    expect(done.statusCode, done.body).toBe(201)
    floorSafe(done.body)

    const rows = await scans(one.id)
    expect(rows.map((row) => [row.kind, row.workerId, row.createdById])).toEqual([
      ['START', A.operator, A.lead],
      ['REPORT', A.operator, A.lead],
    ])
    for (const row of rows) expect(row.reason).toBeTruthy()
    expect((await tracks(one.id)).map((row) => [row.act, row.to, row.by, row.sourceType])).toEqual([
      ['STARTED_FOR', A.operator, A.lead, 'OperationScan'],
      ['DONE_FOR', A.operator, A.lead, 'OperationScan'],
    ])
  })

  it('a Start for is undone once by the one who entered it: the stretch closes (time kept), the history says taken back; then nothing is left to undo', async () => {
    const one = await basket()
    const stationId = (await ok('lead', 'GET', '/production/on-behalf/options')).stations[0].id
    const started = await ok('lead', 'POST', '/production/on-behalf/start', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, stationId, workerId: A.operator, reasonCode: 'FORGOT_TO_SCAN' }, 201)
    const url = `/production/on-behalf/start/${started.scan.id}/undo`
    expect((await call('worker', 'POST', url, { clientScanId: eventId() })).statusCode).toBe(403)
    const key = eventId()
    const undone = await ok('lead', 'POST', url, { clientScanId: key })
    expect(undone).toMatchObject({ bundleId: one.id, replayed: false })
    expect(await ok('lead', 'POST', url, { clientScanId: key })).toMatchObject({ undone: undone.undone, replayed: true })
    expect((await scans(one.id)).map((row) => [row.kind, row.workerId, row.createdById])).toEqual([
      ['START', A.operator, A.lead],
      ['HAND_BACK', A.operator, A.lead],
    ])
    expect((await tracks(one.id)).map((row) => row.act)).toEqual(['STARTED_FOR', 'TAKEN_BACK'])
    expect(await no('lead', url, { clientScanId: eventId() })).toEqual(['refusal/NOT_LAST'])
  })

  it('a Start for undone on a basket also given to them: only the start ends; the give stays open in the history, and the team read still says who has it', async () => {
    const stationId = (await ok('lead', 'GET', '/production/on-behalf/options')).stations[0].id
    for (const giveFirst of [true, false]) {
      const one = await basket()
      if (giveFirst) await give('lead', A.operator, [one.id])
      const started = await ok('lead', 'POST', '/production/on-behalf/start', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, stationId, workerId: A.operator, reasonCode: 'FORGOT_TO_SCAN' }, 201)
      if (!giveFirst) await give('lead', A.operator, [one.id])
      await ok('lead', 'POST', `/production/on-behalf/start/${started.scan.id}/undo`, { clientScanId: eventId() })

      const history = await tracks(one.id)
      expect(history.map((row) => row.act)).toEqual([...(giveFirst ? ['GIVEN', 'STARTED_FOR'] : ['STARTED_FOR', 'GIVEN']), 'TAKEN_BACK'])
      const idOfAct = (act: string) => history.find((row) => row.act === act)!.id
      expect(history.at(-1)!.ends).toBe(idOfAct('STARTED_FOR'))
      const read = (await ok('reader', 'GET', `/production/history?basket=${one.id}`)).rows as Json[]
      expect(read.find((row) => row.id === idOfAct('GIVEN'))!.held.to).toBeNull()
      expect(read.find((row) => row.id === idOfAct('STARTED_FOR'))!.held.to).not.toBeNull()
      const team = await ok('lead', 'GET', '/production/baskets/team')
      const shown = (team.orders as Json[]).flatMap((entry) => entry.baskets as Json[]).find((row) => row.bundleId === one.id)
      expect(shown).toMatchObject({ state: 'WAITING', givenTo: { assignmentId: (await gives(one.id))[0]!.id } })
    }
  })

  it('a person without the notice in force: BEHALF_NO_NOTICE, nothing written', async () => {
    const one = await basket()
    const stationId = (await ok('lead', 'GET', '/production/on-behalf/options')).stations[0].id
    expect(await no('lead', '/production/on-behalf/start', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, stationId, workerId: A.second, reasonCode: 'TABLET_DOWN' })).toEqual(['refusal/BEHALF_NO_NOTICE'])
    expect(await scans(one.id)).toEqual([])
    expect(await tracks(one.id)).toEqual([])
  })

  it('the office starts for the operator: the same rule, its own mark, the user as who did it', async () => {
    const one = await basket()
    const stationId = (await ok('supervisor', 'GET', `/production/on-behalf/options?siteId=${A.siteA1}`)).stations[0].id
    await ok('supervisor', 'POST', '/production/on-behalf/start', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, stationId, workerId: A.operator, reasonCode: 'TABLET_DOWN' }, 201)
    const [row] = await scans(one.id)
    expect(row).toMatchObject({ kind: 'START', workerId: A.operator })
    expect(row!.reason).toContain(OFFICE_HAND_MARK)
    expect(await tracks(one.id)).toEqual([expect.objectContaining({ act: 'STARTED_FOR', to: A.operator, by: null, byUser: (SESSIONS.supervisor as { actorId: string }).actorId })])
    await ok('supervisor', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, good: 2, stationId, workerId: A.operator, reasonCode: 'TABLET_DOWN' }, 201)
    expect((await tracks(one.id)).map((track) => track.act)).toEqual(['STARTED_FOR', 'DONE_FOR'])
  })
})

describe('the office’s Undo of a Done for (N25)', () => {
  const userOf = (session: string) => (SESSIONS[session] as { actorId: string }).actorId
  const entry = (bundleId: string) => ({ clientScanId: eventId(), bundleId, workOrderOperationId: A.cut, workerId: A.operator, reasonCode: 'TABLET_DOWN' })
  const startFor = (bundleId: string) => ok('supervisor', 'POST', '/production/on-behalf/start', entry(bundleId), 201)
  const doneFor = (bundleId: string, good = 2) => ok('supervisor', 'POST', '/production/on-behalf/report', { ...entry(bundleId), good }, 201)
  const undoOf = (doneId: string) => `/production/on-behalf/report/${doneId}/undo`
  const undo = (doneId: string, session = 'supervisor') => ok(session, 'POST', undoOf(doneId), { clientScanId: eventId() })

  it('undone once: an UNDO row voids it, one history row says so, the give of before stays open; then Start for and Give work again at this step', async () => {
    const one = await basket()
    await give('supervisor', A.operator, [one.id])
    const done = await doneFor(one.id)
    const key = eventId()
    const undone = await ok('supervisor', 'POST', undoOf(done.scan.id), { clientScanId: key })
    expect(undone).toMatchObject({ bundleId: one.id, replayed: false })
    expect(await ok('supervisor', 'POST', undoOf(done.scan.id), { clientScanId: key })).toMatchObject({ undone: undone.undone, replayed: true })
    expect((await scans(one.id)).map((row) => [row.kind, row.workerId, row.createdById])).toEqual([
      ['REPORT', A.operator, userOf('supervisor')],
      ['UNDO', A.operator, userOf('supervisor')],
    ])
    const history = await tracks(one.id)
    expect(history.map((row) => [row.act, row.ends])).toEqual([['GIVEN', null], ['DONE_FOR', null], ['TAKEN_BACK', null]])
    expect(history.at(-1)).toMatchObject({ from: A.operator, by: null, byUser: userOf('supervisor'), sourceType: 'OperationScan', reason: DONE_UNDONE_REASON })
    const read = (await ok('reader', 'GET', `/production/history?basket=${one.id}`)).rows as Json[]
    expect(read.find((row) => row.act === 'GIVEN')!.held.to).toBeNull()
    // Undone already: nothing is left to undo.
    expect(await no('supervisor', undoOf(done.scan.id), { clientScanId: eventId() })).toEqual(['refusal/VOIDED_ALREADY'])

    const started = await startFor(one.id)
    await ok('supervisor', 'POST', `/production/on-behalf/start/${started.scan.id}/undo`, { clientScanId: eventId() })
    const two = await basket()
    await undo((await doneFor(two.id)).scan.id)
    await give('supervisor', A.second, [two.id])
    expect((await gives(two.id)).map((row) => row.workerId)).toEqual([A.second])
  })

  it('a Done for that closed running work, with a part of the pieces: undone, the work runs again, entered by the office', async () => {
    const one = await basket()
    await startFor(one.id)
    await undo((await doneFor(one.id, 1)).scan.id)
    expect((await scans(one.id)).map((row) => row.kind)).toEqual(['START', 'REPORT', 'UNDO', 'START'])
    expect((await scans(one.id)).every((row) => row.workerId === A.operator)).toBe(true)
    await doneFor(one.id) // Nobody is left running for the cases below.
  })

  it('a second Done only moved the basket on: the same Undo takes the move back, with no right to move baskets', async () => {
    const one = await basket()
    await doneFor(one.id)
    await ok('mover', 'POST', '/production/baskets/move', { bundleIds: [one.id], toOperationId: A.cut, kind: 'BACK', reason: 'MISTAKE', clientEventId: eventId() }, 201)
    const again = await doneFor(one.id)
    expect(again).toMatchObject({ scan: null, moved: true })
    expect(await no('colleague', undoOf(again.movedGroupId), { clientScanId: eventId() })).toEqual(['refusal/NOT_YOURS'])
    await undo(again.movedGroupId)
    expect((await admin<{ kind: string }>('SELECT kind::text AS kind FROM "BasketMove" WHERE "bundleId" = $1 ORDER BY "serverTime", id', [one.id])).map((row) => row.kind)).toEqual(['BACK', 'FORWARD', 'UNDO'])
    expect((await tracks(one.id)).map((row) => row.act)).toEqual(['DONE_FOR', 'SENT_BACK', 'DONE_FOR', 'MOVE_UNDONE'])
    expect(await no('supervisor', undoOf(again.movedGroupId), { clientScanId: eventId() })).toEqual(['refusal/VOIDED_ALREADY'])
  })

  it('too late, another person, a worker’s own scan, a team leader’s entry: refused in true words; another site, another brand, the floor: not theirs', async () => {
    const late = await basket()
    const done = await doneFor(late.id)
    expect(await no('colleague', undoOf(done.scan.id), { clientScanId: eventId() })).toEqual(['refusal/NOT_YOURS'])
    for (const session of ['supervisorB1', 'otherBrand']) expect((await call(session, 'POST', undoOf(done.scan.id), { clientScanId: eventId() })).statusCode).toBe(404)
    for (const session of ['lead', 'worker']) expect((await call(session, 'POST', undoOf(done.scan.id), { clientScanId: eventId() })).statusCode).toBe(403)
    expect((await call('supervisor', 'POST', undoOf(newId()), { clientScanId: eventId() })).statusCode).toBe(404)
    await replica(`UPDATE "OperationScan" SET "serverTime" = "serverTime" - interval '3 minutes' WHERE id = $1`, [done.scan.id])
    expect(await no('supervisor', undoOf(done.scan.id), { clientScanId: eventId() })).toEqual(['refusal/UNDO_TOO_LATE'])

    const own = await basket()
    const theirs = await ok('worker', 'POST', '/production/scans', { clientScanId: eventId(), bundleId: own.id, workOrderOperationId: A.cut, good: 2 }, 201)
    expect(await no('supervisor', undoOf(theirs.scan.id), { clientScanId: eventId() })).toEqual(['refusal/NOT_YOURS'])
    const led = await basket()
    const entered = await ok('lead', 'POST', '/production/on-behalf/report', { ...entry(led.id), good: 2 }, 201)
    expect(await no('supervisor', undoOf(entered.scan.id), { clientScanId: eventId() })).toEqual(['refusal/NOT_YOURS'])
    for (const bundleId of [late.id, own.id, led.id]) expect((await scans(bundleId)).map((row) => row.kind)).toEqual(['REPORT'])
  })
})

describe('take back any time (N25)', () => {
  it('one basket of two, long after the give, then the rest: each TAKEN_BACK ends its GIVEN row; a stale version is refused', async () => {
    const [one, two] = [await basket(), await basket()]
    const given = await give('lead', A.operator, [one.id, two.id])
    await replica(`UPDATE "DispatchAssignment" SET "createdAt" = now() - interval '3 hours' WHERE id = $1`, [given.assignment.id])
    const url = `/production/dispatch/assignments/${given.assignment.id}/withdraw`
    expect(await no('lead', url, { version: 99 })).toEqual(['refusal/STALE'])
    const first = await ok('lead', 'POST', url, { version: given.assignment.version, bundleIds: [one.id], reason: 'They go home' })
    expect(first).toMatchObject({ removed: null, takenBack: [one.id], assignment: { bundleIds: [two.id] } })
    const rest = await ok('supervisor', 'POST', url, { version: first.assignment.version })
    expect(rest).toMatchObject({ removed: given.assignment.id, assignment: null, takenBack: [two.id] })
    expect(await gives(one.id)).toEqual([])
    for (const [bundle, by] of [[one, A.lead], [two, null]] as const) {
      const [start, end] = await tracks(bundle.id)
      expect(start).toMatchObject({ act: 'GIVEN', to: A.operator })
      expect(end).toMatchObject({ act: 'TAKEN_BACK', from: A.operator, by, ends: start!.id })
    }
    // Gone: there is nothing to take back again.
    expect((await call('lead', 'POST', url, { version: 1 })).statusCode).toBe(404)
  })

  it('a give with a Start for of the same person after it: the take back ends the give’s own row, the start’s row is not ended', async () => {
    const one = await basket()
    const given = await give('lead', A.operator, [one.id])
    const stationId = (await ok('lead', 'GET', '/production/on-behalf/options')).stations[0].id
    const entry = () => ({ clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut, stationId, workerId: A.operator, reasonCode: 'FORGOT_TO_SCAN' })
    await ok('lead', 'POST', '/production/on-behalf/start', entry(), 201)
    await ok('lead', 'POST', `/production/dispatch/assignments/${given.assignment.id}/withdraw`, { version: given.assignment.version })
    const history = await tracks(one.id)
    expect(history.map((row) => row.act)).toEqual(['GIVEN', 'STARTED_FOR', 'TAKEN_BACK'])
    expect(history.at(-1)).toMatchObject({ from: A.operator, ends: history[0]!.id })
    await ok('lead', 'POST', '/production/on-behalf/report', { ...entry(), good: 2 }, 201) // Nobody is left running for the cases below.
  })
})

describe('a whole step taken back (N25)', () => {
  it('the answer names no basket; its Undo — the whole step given again — puts back one give with no basket named', async () => {
    const clear = () => replica('DELETE FROM "DispatchAssignment" WHERE "workerId" = $1', [A.operator])
    const steps = () => admin<{ operation: string; baskets: number }>('SELECT "workOrderOperationId"::text AS operation, cardinality("bundleIds") AS baskets FROM "DispatchAssignment" WHERE "workerId" = $1', [A.operator])
    await clear()
    await basket()
    const body = { workerId: A.operator, workOrderOperationId: A.cut }
    const whole = await ok('lead', 'POST', '/production/dispatch/assignments', body, 201)
    const back = await ok('lead', 'POST', `/production/dispatch/assignments/${whole.assignment.id}/withdraw`, { version: whole.assignment.version })
    expect(back).toEqual({ removed: whole.assignment.id, assignment: null, takenBack: [] })
    expect(await steps()).toEqual([])
    await ok('lead', 'POST', '/production/dispatch/assignments', body, 201)
    expect(await steps()).toEqual([{ operation: A.cut, baskets: 0 }])
    await clear()
  })
})

describe('"Pause for ‹name› and give" (G3)', () => {
  it('a running basket: a warning, then one command closes the stretch and gives it; `backTo` names who had it', async () => {
    await acknowledge(A.second)
    const one = await basket()
    await give('lead', A.operator, [one.id])
    await ok('worker', 'POST', '/production/terminal/start', { clientScanId: eventId(), bundleId: one.id, workOrderOperationId: A.cut }, 201)
    // A1 holds no skill for cut (the give's skill check finds none to hold), so the one warning is the running work.
    expect(await no('lead', '/production/dispatch/assignments', { workerId: A.second, bundleIds: [one.id] })).toEqual(['override/TAKE_OVER_RUNNING'])
    expect((await scans(one.id)).map((row) => row.kind)).toEqual(['START'])

    const given = await give('lead', A.second, [one.id], ['TAKE_OVER_RUNNING'])
    expect(given.backTo).toBe(A.operator)
    expect((await scans(one.id)).map((row) => [row.kind, row.workerId])).toEqual([
      ['START', A.operator],
      ['HAND_BACK', A.operator],
    ])
    expect((await gives(one.id)).map((row) => row.workerId)).toEqual([A.second])
    const history = await tracks(one.id)
    expect(history.map((row) => row.act)).toEqual(['GIVEN', 'PASSED_ON'])
    expect(history[1]).toMatchObject({ to: A.second, from: A.operator, by: A.lead, ends: history[0]!.id })

    // The Undo of a give over a give gives it back to who had it.
    await ok('lead', 'POST', `/production/dispatch/assignments/${given.assignment.id}/reassign`, { version: given.assignment.version, workerId: given.backTo })
    expect((await gives(one.id)).map((row) => row.workerId)).toEqual([A.operator])
  })
})

describe('a whole order in one command (G6)', () => {
  it('every open basket of the order goes to one person under one group; ONE Undo puts each back, but one done since stays', async () => {
    const [one, two, done] = [await basket(), await basket(), await basket()]
    await give('lead', A.second, [two.id])
    // S5 end check: a basket reported at cut and sent back there stands at cut with no open work: left out and named, never a refusal.
    const back = await basket()
    await ok('supervisor', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: back.id, workOrderOperationId: A.cut, workerId: A.operator, reasonCode: 'TABLET_DOWN', good: 2 }, 201)
    await ok('mover', 'POST', '/production/baskets/move', { bundleIds: [back.id], toOperationId: A.cut, kind: 'BACK', reason: 'MISTAKE', clientEventId: eventId() }, 201)
    const answer = await ok('lead', 'POST', `/production/dispatch/orders/${orderId}/give`, { workerId: A.operator, override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') }, 201)
    floorSafe(JSON.stringify(answer))
    const given = (answer.gives as Json[]).flatMap((row) => row.bundleIds as string[])
    expect(given).toEqual(expect.arrayContaining([one.id, two.id, done.id]))
    expect(given).not.toContain(back.id)
    expect(answer.doneHere).toContain(back.id)
    const groups = new Set((await admin<{ group: string }>(`SELECT DISTINCT "groupId"::text AS "group" FROM "BasketTrack" WHERE "bundleId" = ANY($1::uuid[]) AND act IN ('GIVEN', 'PASSED_ON') AND "workerId" = $2 AND "groupId" = $3`, [given, A.operator, answer.groupId])).map((row) => row.group))
    expect([...groups]).toEqual([answer.groupId])

    // Nothing left at these steps: the same give again is refused in words.
    expect(await no('lead', `/production/dispatch/orders/${orderId}/give`, { workerId: A.operator, override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') })).toEqual(['refusal/NOTHING_TO_GIVE'])

    const stationId = (await ok('lead', 'GET', '/production/on-behalf/options')).stations[0].id
    await ok('lead', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: done.id, workOrderOperationId: A.cut, good: 2, stationId, workerId: A.operator, reasonCode: 'CALLED_AWAY' }, 201)

    const undone = await ok('lead', 'POST', `/production/dispatch/give-groups/${answer.groupId}/undo`)
    expect([...undone.undone].sort()).toEqual(given.filter((bundleId) => bundleId !== done.id).sort())
    expect(undone.changed).toEqual([done.id])
    expect(await gives(one.id)).toEqual([])
    expect((await gives(two.id)).map((row) => row.workerId)).toEqual([A.second])
    expect(await no('lead', `/production/dispatch/give-groups/${answer.groupId}/undo`, {})).toEqual(['refusal/GROUP_UNKNOWN'])
  })

  it('the matching take back: everything of the order the person has today, one group', async () => {
    const one = await basket()
    await ok('lead', 'POST', `/production/dispatch/orders/${orderId}/give`, { workerId: A.operator, override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') }, 201)
    const back = await ok('lead', 'POST', `/production/dispatch/orders/${orderId}/withdraw`, { workerId: A.operator })
    expect(back.takenBack).toContain(one.id)
    expect((await tracks(one.id)).at(-1)).toMatchObject({ act: 'TAKEN_BACK', from: A.operator, group: back.groupId })
    expect(await no('lead', `/production/dispatch/orders/${orderId}/withdraw`, { workerId: A.operator })).toEqual(['refusal/NOTHING_TO_TAKE_BACK'])
  })
})

describe('a repeat after a lost answer (the same key): the same answer, one act', () => {
  const twice = async (url: string, payload: unknown, status: number): Promise<Json> => {
    const key = eventId()
    const first = await call('lead', 'POST', url, payload, key)
    expect(first.statusCode, first.body).toBe(status)
    const again = await call('lead', 'POST', url, payload, key)
    expect(again.statusCode, again.body).toBe(status)
    expect(again.json()).toEqual(first.json())
    return first.json()
  }

  it('take back of a give: the give is gone by then, the answer is the first one', async () => {
    const one = await basket()
    const given = await give('lead', A.operator, [one.id])
    const url = `/production/dispatch/assignments/${given.assignment.id}/withdraw`
    expect((await twice(url, { version: given.assignment.version }, 200)).takenBack).toEqual([one.id])
    expect((await tracks(one.id)).map((row) => row.act)).toEqual(['GIVEN', 'TAKEN_BACK'])
    // Another key is another act: nothing is there any more.
    expect((await call('lead', 'POST', url, { version: given.assignment.version })).statusCode).toBe(404)
  })

  it('a whole order given, then taken back: nothing is left to give or to take back by then, the answers are the first ones', async () => {
    const one = await basket()
    await twice(`/production/dispatch/orders/${orderId}/give`, { workerId: A.operator, override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') }, 201)
    await twice(`/production/dispatch/orders/${orderId}/withdraw`, { workerId: A.operator }, 200)
    expect((await tracks(one.id)).map((row) => row.act)).toEqual(['GIVEN', 'TAKEN_BACK'])
  })
})

describe('a whole order taken back: what stays is said', () => {
  const clear = () => replica('DELETE FROM "DispatchAssignment" WHERE "workerId" = $1', [A.operator])
  /** One cell of WO-0001 made another order's (no line of this order) with a basket of its own, put back after. */
  async function withOtherOrder(work: () => Promise<void>): Promise<void> {
    const [cell] = await admin<{ id: string; line: string; party: string }>(
      `SELECT c.id::text AS id, c."salesOrderLineId"::text AS line, c."partyId"::text AS party FROM "WorkOrderSize" c WHERE c."workOrderId" = $1 AND NOT EXISTS (SELECT 1 FROM "Bundle" b WHERE b."workOrderSizeId" = c.id) LIMIT 1`,
      [A.wo1],
    )
    const other = newId()
    await replica('UPDATE "WorkOrderSize" SET "salesOrderLineId" = NULL, "partyId" = NULL WHERE id = $1', [cell!.id])
    await replica(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 2, now(), now())`, [other, A.tenant, A.siteA1, A.wo1, cell!.id, `HAND-OTHER-${run}`.toUpperCase()])
    try {
      await work()
    } finally {
      await replica('DELETE FROM "Bundle" WHERE id = $1', [other])
      await replica('UPDATE "WorkOrderSize" SET "salesOrderLineId" = $2, "partyId" = $3 WHERE id = $1', [cell!.id, cell!.line, cell!.party])
    }
  }

  it('a whole step that also holds another order stays: alone it is refused in its own words, beside another give the answer names it', async () => {
    await clear()
    const one = await basket()
    await withOtherOrder(async () => {
      const whole = await ok('supervisor', 'POST', '/production/dispatch/assignments', { workerId: A.operator, workOrderOperationId: A.cut, override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') }, 201)
      expect(await no('supervisor', `/production/dispatch/orders/${orderId}/withdraw`, { workerId: A.operator })).toEqual(['refusal/WHOLE_STEP_SHARED'])
      await replica(
        `INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "stationId", "workOrderId", "workOrderOperationId", "bundleIds", "workerId", "employeeId", "createdAt", "updatedAt")
         SELECT $2, "tenantId", "siteId", "workDate", "stationId", "workOrderId", "workOrderOperationId", ARRAY[$3]::uuid[], "workerId", "employeeId", now(), now() FROM "DispatchAssignment" WHERE id = $1`,
        [whole.assignment.id, newId(), one.id],
      )
      const back = await ok('supervisor', 'POST', `/production/dispatch/orders/${orderId}/withdraw`, { workerId: A.operator })
      expect(back.takenBack).toEqual([one.id])
      expect(back.left).toEqual([whole.assignment.id])
    })
    await clear()
  })

  it('a whole step with another team’s basket in it: the leader is warned before it is taken back', async () => {
    await clear()
    await basket()
    await ok('supervisor', 'POST', '/production/dispatch/assignments', { workerId: A.operator, workOrderOperationId: A.cut, override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') }, 201)
    const mine = await basket()
    // The leader's team has this one basket of the order; the rest of the step is Line Two's.
    // A basket no team names is held by the team in charge (baskets/store basketTeamsOf): Line Two is in charge here, not the leader's team.
    const inCharge = await admin<{ id: string; inCharge: boolean }>('SELECT id::text AS id, "inCharge" FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
    await replica('UPDATE "OrderTeam" SET "bundleIds" = ARRAY[$2]::uuid[], "inCharge" = false WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, mine.id])
    const theirs = newId()
    await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [theirs, A.tenant, order.companyId, order.partyId, A.siteA1, orderId, A.teamB])
    try {
      const url = `/production/dispatch/orders/${orderId}/withdraw`
      expect(await no('lead', url, { workerId: A.operator })).toEqual(['override/BASKET_OTHER_TEAM'])
      expect((await ok('lead', 'POST', url, { workerId: A.operator, override: pass('BASKET_OTHER_TEAM') })).removed).toHaveLength(1)
    } finally {
      await replica('DELETE FROM "OrderTeam" WHERE id = $1', [theirs])
      await replica(`UPDATE "OrderTeam" SET "bundleIds" = '{}' WHERE "salesOrderId" = $1 AND "endedAt" IS NULL`, [orderId])
      for (const row of inCharge) await replica('UPDATE "OrderTeam" SET "inCharge" = $2 WHERE id = $1::uuid', [row.id, row.inCharge])
    }
    await clear()
  })

  it('a person who leads no team today: said so, not "nothing left"', async () => {
    const open = await basket()
    const led = await admin<{ id: string }>(`SELECT m.id::text AS id FROM "TeamMember" m JOIN "Worker" w ON w."employeeId" = m."employeeId" WHERE w.id = $1 AND m."isLead"`, [A.lead])
    const ids = led.map((row) => row.id)
    await replica('UPDATE "TeamMember" SET "isLead" = false WHERE id = ANY($1::uuid[])', [ids])
    try {
      for (const act of ['give', 'withdraw']) expect(await no('lead', `/production/dispatch/orders/${orderId}/${act}`, { workerId: A.operator })).toEqual(['refusal/NO_TEAM'])
      expect(await tracks(open.id)).toEqual([])
    } finally {
      await replica('UPDATE "TeamMember" SET "isLead" = true WHERE id = ANY($1::uuid[])', [ids])
    }
  })
})

describe('the own team (G8)', () => {
  it('another team’s basket: a warning, passed with a reason; the office is not asked', async () => {
    const [one, two] = [await basket(), await basket()]
    await withOrderOfTeam(A.teamB, async () => {
      expect(await no('lead', '/production/dispatch/assignments', { workerId: A.operator, bundleIds: [one.id] })).toEqual(['override/BASKET_OTHER_TEAM'])
      expect(await tracks(one.id)).toEqual([])
      await give('lead', A.operator, [one.id], ['BASKET_OTHER_TEAM'])
      await give('supervisor', A.operator, [two.id])
      const audit = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'production.assignOperator' AND after::text LIKE '%' || $1 || '%'`, [one.id])
      expect(JSON.stringify(audit)).toContain(REASON)
    })
  })

  it('another team’s restricted order: refused, with or without a reason', async () => {
    const one = await basket()
    await withOrderOfTeam(A.teamB, () =>
      withRestricted(async () => {
        for (const override of [undefined, pass('BASKET_OTHER_TEAM')]) {
          expect(await no('lead', '/production/dispatch/assignments', { workerId: A.operator, bundleIds: [one.id], ...(override ? { override } : {}) })).toEqual(['refusal/RESTRICTED_OTHER_TEAM'])
        }
        expect(await gives(one.id)).toEqual([])
      }),
    )
  })
})

describe('a give opens a restricted basket only while it is open', () => {
  it('not given: closed; given: open; another day’s give or taken back: closed again', async () => {
    const one = await basket()
    await withRestricted(async () => {
      const restricted = async () => (await ok('worker', 'GET', `/production/baskets/${one.id}`)).restricted
      expect(await restricted()).toBe('RESTRICTED')
      const given = await give('lead', A.operator, [one.id])
      expect(await restricted()).toBeNull()
      await replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 1 WHERE id = $1`, [given.assignment.id])
      expect(await restricted()).toBe('RESTRICTED')
      await replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" + 1 WHERE id = $1`, [given.assignment.id])
      await ok('lead', 'POST', `/production/dispatch/assignments/${given.assignment.id}/withdraw`, { version: given.assignment.version })
      expect(await restricted()).toBe('RESTRICTED')
    })
  })
})

describe('the reads (N25 G1, G7; N27)', () => {
  it('the worker home: today’s gives first, marked; the team read: who was given what, the five tiles, never a count of a person', async () => {
    const one = await basket()
    const given = await give('lead', A.operator, [one.id])

    const home = await call('worker', 'GET', '/production/baskets/home')
    expect(home.statusCode, home.body).toBe(200)
    floorSafe(home.body)
    const rows = home.json().given as Json[]
    expect(rows.map((row) => row.bundleId)).toContain(one.id)
    expect(rows.every((row) => row.givenToYou === true)).toBe(true)

    const read = await call('lead', 'GET', '/production/baskets/team')
    expect(read.statusCode, read.body).toBe(200)
    floorSafe(read.body)
    for (const workerId of [A.operator, A.second, A.lead]) expect(read.body).not.toContain(`"workerId":"${workerId}"`)
    const team = read.json()
    expect(Object.keys(team.numbers).sort()).toEqual(['given', 'late', 'problem', 'waiting', 'working'])
    const all = (team.orders as Json[]).flatMap((entry) => entry.baskets as Json[])
    const row = all.find((entry) => entry.bundleId === one.id)
    expect(row?.givenTo).toEqual({ name: expect.any(String), mine: false, assignmentId: given.assignment.id, version: given.assignment.version, wholeStep: false, at: expect.any(String), by: expect.any(String) })
    expect(team.numbers.given).toBe(all.filter((entry) => entry.givenTo !== null && entry.state !== 'WORKING').length)
    const person = (team.people as Json[]).find((entry) => entry.name === row!.givenTo.name)
    expect(person).toMatchObject({ given: expect.arrayContaining([one.code]), signedIn: true })
    expect(person).toHaveProperty('signedInAt')
    // Statuto art. 4: no number about one person, anywhere in their entry.
    for (const entry of team.people as Json[]) expect(Object.values(entry).filter((value) => typeof value === 'number')).toEqual([])
  })
})

describe('who has what, for the office (N25: GET /production/baskets/hands)', () => {
  /** The site's PERFORMANCE legal gate, open only inside `work`. */
  const withNames = async (work: () => Promise<void>) => {
    const notice = (await admin<{ id: string }>(`SELECT id FROM "PrivacyNotice" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'WORKER_FLOOR' AND status = 'PUBLISHED' LIMIT 1`, [A.tenant, A.companyA]))[0]
    const dpia = (await admin<{ id: string }>(`SELECT id FROM "PrivacyDpia" WHERE "tenantId" = $1 AND "companyId" = $2 AND status = 'STORED' LIMIT 1`, [A.tenant, A.companyA]))[0]
    const id = newId()
    await replica(
      `INSERT INTO "PeopleLegalGate" (id, "tenantId", "companyId", "siteId", purpose, basis, "basisReference", "noticeId", "dpiaId", "switchedOnAt", "switchedOnById", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PERFORMANCE', 'NOT_REQUIRED', 'SAMPLE - made-up counsel opinion (art. 4 c.2)', $5, $6, now(), $7, now())`,
      [id, A.tenant, A.companyA, A.siteA1, notice?.id ?? newId(), dpia?.id ?? newId(), newId()],
    )
    try {
      await work()
    } finally {
      await replica('DELETE FROM "PeopleLegalGate" WHERE id = $1', [id])
    }
  }

  it('a basket: its site’s people with their state, who was given it, when and by whom; a team: its people and their baskets; no number of a person', async () => {
    const one = await basket()
    const given = await give('supervisor', A.operator, [one.id])
    await withNames(async () => {
      const read = await ok('reader', 'GET', `/production/baskets/hands?bundleId=${one.id}`)
      expect(read.named).toBe(true)
      const rows = (read.orders as Json[]).flatMap((entry) => entry.baskets as Json[])
      expect(rows.map((row) => row.bundleId)).toEqual([one.id])
      // Given in the office: no worker gave it.
      expect(rows[0]!.givenTo).toMatchObject({ assignmentId: given.assignment.id, version: given.assignment.version, wholeStep: false, at: expect.any(String), by: null })
      expect((read.people as Json[]).find((person) => person.key === A.operator)).toMatchObject({ given: [one.code], working: [] })
      for (const person of read.people as Json[]) expect(Object.values(person).filter((value) => typeof value === 'number')).toEqual([])
      expect(JSON.stringify(read)).not.toMatch(PRICE_KEY)

      const team = await ok('reader', 'GET', `/production/baskets/hands?teamId=${A.teamA}`)
      const keys = (team.people as Json[]).map((person) => person.key)
      expect(keys).toContain(A.operator)
      expect(keys).toContain(A.second)
      expect((team.people as Json[]).find((person) => person.key === A.operator)?.given).toContain(one.code)
    })
  })

  it('the legal gate closed: no person and no basket; another brand’s user: 404; no right: 403; both or none named: 400', async () => {
    const one = await basket()
    expect(await ok('reader', 'GET', `/production/baskets/hands?bundleId=${one.id}`)).toMatchObject({ named: false, people: [], orders: [] })
    expect((await call('readerOtherBrand', 'GET', `/production/baskets/hands?bundleId=${one.id}`)).statusCode).toBe(404)
    expect((await call('lead', 'GET', `/production/baskets/hands?bundleId=${one.id}`)).statusCode).toBe(403)
    expect((await call('reader', 'GET', '/production/baskets/hands')).statusCode).toBe(400)
    expect((await call('reader', 'GET', `/production/baskets/hands?bundleId=${one.id}&teamId=${A.teamA}`)).statusCode).toBe(400)
  })
})

describe('one press for baskets of several work orders and steps (the office’s Production page)', () => {
  /** WO-0002 (the seed's draft) released, with a basket at its first step; and a basket of WO-0001 at sew. */
  async function mixed(): Promise<{ readonly atCut: { id: string; code: string }; readonly atSew: { id: string; code: string }; readonly ofOther: string }> {
    const [other] = await admin<{ id: string; cell: string }>(`SELECT w.id::text AS id, c.id::text AS cell FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id WHERE w.number = 'SEED-WO-0002' AND w."tenantId" = $1 LIMIT 1`, [A.tenant])
    await replica(`UPDATE "WorkOrder" SET status = 'RELEASED', "releasedAt" = now() WHERE id = $1`, [other!.id])
    const ofOther = newId()
    await replica(`INSERT INTO "Bundle" (id, "tenantId", "siteId", "workOrderId", "workOrderSizeId", code, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 1, now(), now())`, [ofOther, A.tenant, A.siteA1, other!.id, other!.cell, `HAND-WO2-${++baskets}-${run}`.toUpperCase()])
    const [atCut, atSew] = [await basket(), await basket()]
    await ok('supervisor', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: atSew.id, workOrderOperationId: A.cut, workerId: A.operator, reasonCode: 'TABLET_DOWN', good: 2 }, 201)
    return { atCut, atSew, ofOther }
  }
  const give3 = { override: pass('NOT_QUALIFIED', 'TAKE_OVER_RUNNING') }

  /** A share out: each person with their baskets. */
  const share = (gives: readonly (readonly [string, readonly string[]])[], more: Json = {}): Json => ({ gives: gives.map(([workerId, bundleIds]) => ({ workerId, bundleIds })), ...more })
  /** The baskets that stopped a press: "TAKEN:B-…". */
  const stopped = async (session: string, body: Json): Promise<string[]> => {
    const response = await call(session, 'POST', '/production/dispatch/give', body)
    expect(response.statusCode, response.body).toBe(409)
    return ((response.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path)
  }

  it('gives them all in one group, each at the step it stands at; ONE Undo takes them all back', async () => {
    const { atCut, atSew, ofOther } = await mixed()
    const wanted = [atCut.id, atSew.id, ofOther]
    // A give of single baskets refuses them together; this one takes them.
    expect((await call('supervisor', 'POST', '/production/dispatch/assignments', { workerId: A.operator, bundleIds: wanted })).statusCode).toBe(400)
    const key = eventId()
    const body = share([[A.operator, wanted]], give3)
    const answer = (await call('supervisor', 'POST', '/production/dispatch/give', body, key)).json() as Json
    expect(answer.gives).toHaveLength(3)
    expect((answer.gives as Json[]).flatMap((row) => row.bundleIds as string[]).sort()).toEqual([...wanted].sort())
    // A lost answer sent again: the same answer, one act.
    expect(((await call('supervisor', 'POST', '/production/dispatch/give', body, key)).json() as Json).groupId).toBe(answer.groupId)
    for (const bundleId of wanted) {
      expect((await gives(bundleId)).map((row) => row.workerId)).toEqual([A.operator])
      expect((await tracks(bundleId)).at(-1)).toMatchObject({ act: 'GIVEN', to: A.operator, group: answer.groupId })
    }
    expect(await no('supervisor', '/production/dispatch/give', body)).toEqual(['refusal/NOTHING_TO_GIVE'])
    const undone = await ok('supervisor', 'POST', `/production/dispatch/give-groups/${answer.groupId}/undo`)
    expect([...undone.undone].sort()).toEqual([...wanted].sort())
    for (const bundleId of wanted) expect(await gives(bundleId)).toEqual([])
  })

  it('several people in one press, from the team leader’s phone too: one group, and its ONE Undo takes all of it back', async () => {
    const [one, two, three] = [await basket(), await basket(), await basket()]
    const answer = await ok('lead', 'POST', '/production/dispatch/give', share([[A.operator, [one.id, two.id]], [A.second, [three.id]]], give3), 201)
    floorSafe(JSON.stringify(answer))
    expect((await gives(two.id)).map((row) => row.workerId)).toEqual([A.operator])
    expect((await gives(three.id)).map((row) => row.workerId)).toEqual([A.second])
    for (const bundleId of [one.id, two.id, three.id]) expect((await tracks(bundleId)).map((row) => row.group)).toEqual([answer.groupId])
    const undone = await ok('lead', 'POST', `/production/dispatch/give-groups/${answer.groupId}/undo`)
    expect([...undone.undone].sort()).toEqual([one.id, two.id, three.id].sort())
    for (const bundleId of [one.id, two.id, three.id]) expect(await gives(bundleId)).toEqual([])
  })

  it('ALL OR NOTHING: a basket taken meanwhile stops the press and is named; nothing is given; shown as somebody’s, it goes on to the new person', async () => {
    const [one, two] = [await basket(), await basket()]
    await give('supervisor', A.second, [two.id])
    expect(await stopped('lead', share([[A.operator, [one.id, two.id]]], give3))).toEqual([`basket/TAKEN/${two.id}`])
    expect(await gives(one.id)).toEqual([])
    expect((await gives(two.id)).map((row) => row.workerId)).toEqual([A.second])
    const passed = await ok('lead', 'POST', '/production/dispatch/give', share([[A.operator, [one.id, two.id]]], { ...give3, passOn: [two.id] }), 201)
    expect((await gives(two.id)).map((row) => row.workerId)).toEqual([A.operator])
    // Its Undo gives that one back to the person who had it.
    await ok('lead', 'POST', `/production/dispatch/give-groups/${passed.groupId}/undo`)
    expect((await gives(two.id)).map((row) => row.workerId)).toEqual([A.second])
    expect(await gives(one.id)).toEqual([])
  })

  it('one basket in two gives is refused in words, one that is done at its step too; what the person has already is said, not refused', async () => {
    const [one, two] = [await basket(), await basket()]
    expect(await stopped('supervisor', share([[A.operator, [one.id]], [A.second, [one.id, two.id]]], give3))).toEqual([`basket/TWICE/${one.id}`])
    expect(await gives(two.id)).toEqual([])
    const back = await basket()
    await ok('supervisor', 'POST', '/production/on-behalf/report', { clientScanId: eventId(), bundleId: back.id, workOrderOperationId: A.cut, workerId: A.operator, reasonCode: 'TABLET_DOWN', good: 2 }, 201)
    await ok('mover', 'POST', '/production/baskets/move', { bundleIds: [back.id], toOperationId: A.cut, kind: 'BACK', reason: 'MISTAKE', clientEventId: eventId() }, 201)
    expect(await stopped('supervisor', share([[A.operator, [one.id, back.id]]], give3))).toEqual([`basket/DONE_HERE/${back.id}`])
    await give('lead', A.operator, [one.id])
    const answer = await ok('lead', 'POST', '/production/dispatch/give', share([[A.operator, [one.id, two.id]]], give3), 201)
    expect(answer.already).toEqual([one.id])
    expect((answer.gives as Json[]).flatMap((row) => row.bundleIds)).toEqual([two.id])
  })

  it('every warning of the press at once, each with its person: a reason never passes a missing skill nobody was told of', async () => {
    const [one, two] = [await basket(), await basket()]
    // Cutting asks a skill on this site, and only the operator has it.
    const [skill, held] = [newId(), newId()]
    const [cut] = await admin<{ operationId: string }>('SELECT o.id::text AS "operationId" FROM "WorkOrderOperation" s JOIN "Operation" o ON o."tenantId" = s."tenantId" AND o.code = s.code WHERE s.id = $1', [A.cut])
    const [operator] = await admin<{ employeeId: string }>('SELECT "employeeId"::text AS "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
    const rule = (mode: string) => replica(`UPDATE "ProductionSettings" SET "qualificationRule" = $2::"FloorRuleMode" WHERE "siteId" = $1`, [A.siteA1, mode])
    await replica(`INSERT INTO "Skill" (id, "tenantId", code, name, kind, "operationId", "updatedAt") VALUES ($1, $2, $3, 'Made-up cutting skill', 'OPERATION', $4, now())`, [skill, A.tenant, `HAND-${run}`.toUpperCase(), cut!.operationId])
    await replica(`INSERT INTO "EmployeeSkill" (id, "tenantId", "siteId", "employeeId", "skillId", level, since, "assessedAt", "assessedById", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'CAN_DO', current_date - 30, now(), $6, now())`, [held, A.tenant, A.siteA1, operator!.employeeId, skill, newId()])
    await rule('STRICT')
    try {
      const response = await call('lead', 'POST', '/production/dispatch/give', share([[A.operator, [one.id]], [A.second, [two.id]]]))
      expect(response.statusCode, response.body).toBe(409)
      const issues = (response.json() as Json).error.issues as { path: string; label?: string }[]
      // The operator is set up for cut, the second person is not.
      expect(issues.map((issue) => [issue.path, issue.label])).toEqual([['override/NOT_QUALIFIED', 'Second Person']])
      expect(await gives(one.id)).toEqual([])
      expect(await gives(two.id)).toEqual([])
      // The office of a site that shows no names is told the warning without the name.
      const office = (await call('supervisor', 'POST', '/production/dispatch/give', share([[A.second, [two.id]]]))).json() as Json
      expect(office.error.issues.map((issue: Json) => issue.label ?? null)).toEqual([null])
    } finally {
      await rule('WARN')
      await replica('DELETE FROM "EmployeeSkill" WHERE id = $1', [held])
      await replica('DELETE FROM "Skill" WHERE id = $1', [skill])
    }
  })

  it('WALLS: another customer’s office user, another site’s device, a worker, an unknown basket or person: nothing is written', async () => {
    const one = await basket()
    const body = share([[A.operator, [one.id]]])
    expect((await call('otherBrand', 'POST', '/production/dispatch/give', body)).statusCode).toBe(403)
    expect((await call('otherSite', 'POST', '/production/dispatch/give', body)).statusCode).toBe(404)
    expect((await call('worker', 'POST', '/production/dispatch/give', body)).statusCode).toBe(403)
    expect((await call('supervisor', 'POST', '/production/dispatch/give', share([[A.operator, [one.id, newId()]]]))).statusCode).toBe(404)
    expect((await call('supervisor', 'POST', '/production/dispatch/give', share([[A.operator, [one.id]], [newId(), [one.id]]]))).statusCode).toBe(404)
    expect((await call('supervisor', 'POST', '/production/dispatch/give', share([[A.operator, [one.id]], [A.operator, [one.id]]]))).statusCode).toBe(400)
    expect(await gives(one.id)).toEqual([])
  })

  it('moves them to one department in one group, each on its own route, forward and back; ONE Undo', async () => {
    const { atCut, atSew, ofOther } = await mixed()
    const departmentAt = async (bundleId: string) => (((await ok('mover', 'GET', '/production/baskets/board')).columns as Json[]).find((column) => (column.baskets as Json[]).some((card) => card.bundleId === bundleId))?.department.id as string | undefined) ?? null
    const [cutDepartment, sewDepartment] = [await departmentAt(atCut.id), await departmentAt(atSew.id)]
    expect(cutDepartment).not.toBe(sewDepartment)
    const moved = await ok('mover', 'POST', '/production/baskets/move', { bundleIds: [atCut.id, ofOther, atSew.id], toOperationId: null, toDepartmentId: sewDepartment, kind: 'BACK', reason: 'MISTAKE', clientEventId: eventId() }, 201)
    // Two go forward; the one that stands there stays, and is said.
    expect(moved).toMatchObject({ moved: 2, stay: 1 })
    expect(await departmentAt(ofOther)).toBe(sewDepartment)
    expect(await ok('mover', 'POST', `/production/baskets/moves/${moved.groupId}/undo`, { clientEventId: eventId() }, 201)).toMatchObject({ undone: 2, stay: 0 })
    expect(await departmentAt(atCut.id)).toBe(cutDepartment)
    expect(await departmentAt(ofOther)).not.toBe(sewDepartment)
    // Who may only send back never moves a basket forward by naming a department, and takes back what they sent back themselves.
    expect((await call('backOnly', 'POST', '/production/baskets/move', { bundleIds: [atCut.id], toOperationId: null, toDepartmentId: sewDepartment, kind: 'BACK', reason: 'MISTAKE', clientEventId: eventId() })).statusCode).toBe(403)
    const sent = await ok('backOnly', 'POST', '/production/baskets/move', { bundleIds: [atSew.id], toOperationId: null, toDepartmentId: cutDepartment, kind: 'BACK', reason: 'REDO', clientEventId: eventId() }, 201)
    expect(await ok('backOnly', 'POST', `/production/baskets/moves/${sent.groupId}/undo`, { clientEventId: eventId() }, 201)).toMatchObject({ undone: 1, stay: 0 })
    expect(await departmentAt(atSew.id)).toBe(sewDepartment)
    const back = await ok('mover', 'POST', '/production/baskets/move', { bundleIds: [atSew.id], toOperationId: null, toDepartmentId: cutDepartment, kind: 'BACK', reason: 'REDO', clientEventId: eventId() }, 201)
    expect(back.moved).toBe(1)
    expect(await departmentAt(atSew.id)).toBe(cutDepartment)
    expect((await call('mover', 'POST', '/production/baskets/move', { bundleIds: [atSew.id], toOperationId: A.cut, toDepartmentId: cutDepartment, kind: 'FORWARD', clientEventId: eventId() })).statusCode).toBe(400)
  })

  it('a route change has ONE Undo: the route is what it was, also when it had a change of its own before; changed since: it stays and is said', async () => {
    const { atCut, ofOther } = await mixed()
    const routeOf = async (bundleId: string) => ((await ok('routeReader', 'GET', `/production/baskets/${bundleId}`)).route.steps as Json[]).map((step) => `${step.seq}:${step.state === 'SKIPPED' ? 'out' : 'in'}`)
    const steps = async (bundleId: string) => (await ok('routeReader', 'GET', `/production/baskets/${bundleId}`)).route.steps as Json[]
    const sew = (await steps(atCut.id)).find((step) => step.state === 'NEXT')!
    const qc = (await steps(atCut.id)).find((step) => step.state === 'TODO')!
    // Its own change first: quality is left out.
    await ok('mover', 'POST', '/production/baskets/route', { bundleIds: [atCut.id], edits: [{ kind: 'SKIP', operationId: qc.operationId, departmentId: qc.department.id }], reason: 'NOT_NEEDED' })
    const before = [await routeOf(atCut.id), await routeOf(ofOther)]
    const change = await ok('mover', 'POST', '/production/baskets/route', { bundleIds: [atCut.id, ofOther], edits: [{ kind: 'SKIP', departmentId: sew.department.id }], reason: 'CUSTOMER' })
    expect(change.changed).toBe(2)
    expect(await ok('mover', 'POST', `/production/baskets/route/${change.groupId}/undo`)).toMatchObject({ undone: 2, stay: 0 })
    expect([await routeOf(atCut.id), await routeOf(ofOther)]).toEqual(before)
    // Back to the normal route, and that taken back: its own change is there again.
    const normal = await ok('mover', 'POST', '/production/baskets/route/normal', { bundleIds: [atCut.id] })
    expect(await routeOf(atCut.id)).not.toEqual(before[0])
    await ok('mover', 'POST', `/production/baskets/route/${normal.groupId}/undo`)
    expect(await routeOf(atCut.id)).toEqual(before[0])
    // Changed since: the older act is not taken back over it.
    expect(await ok('mover', 'POST', `/production/baskets/route/${change.groupId}/undo`)).toMatchObject({ undone: 0, stay: 2 })
    expect((await call('supervisor', 'POST', `/production/baskets/route/${change.groupId}/undo`)).statusCode).toBe(403)
    expect((await call('otherBrandMover', 'POST', `/production/baskets/route/${change.groupId}/undo`)).statusCode).toBe(404)
  })
})

describe('the walls', () => {
  it('another brand’s office user (404 on a give, 403 in words on an order) and another site’s device (404) reach none of it, nothing written', async () => {
    const one = await basket()
    const given = await give('lead', A.operator, [one.id])
    const before = (await tracks(one.id)).length
    // B-PR-07: dispatch mixes brands, so it needs every customer (403 in words that name none); a record not reached is not found.
    for (const [session, status] of [['otherBrand', 403], ['otherSite', 404]] as const) {
      expect((await call(session, 'POST', `/production/dispatch/assignments/${given.assignment.id}/withdraw`, { version: given.assignment.version })).statusCode).toBe(404)
      expect((await call(session, 'POST', `/production/dispatch/orders/${orderId}/give`, { workerId: A.operator })).statusCode).toBe(status)
      expect((await call(session, 'POST', `/production/dispatch/orders/${orderId}/withdraw`, { workerId: A.operator })).statusCode).toBe(status)
    }
    expect((await tracks(one.id)).length).toBe(before)
    expect((await gives(one.id)).length).toBe(1)
  })

  it('a worker without the right: 403 on every hand act', async () => {
    for (const url of [`/production/dispatch/orders/${orderId}/give`, `/production/dispatch/orders/${orderId}/withdraw`, `/production/dispatch/give-groups/${newId()}/undo`, `/production/dispatch/assignments/${newId()}/withdraw`]) {
      expect((await call('worker', 'POST', url, url.endsWith('undo') ? undefined : url.includes('/orders/') ? { workerId: A.second } : { version: 1 })).statusCode).toBe(403)
    }
  })
})
