import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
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
import { forgetNights } from '../dispatch/gives'

/**
 * The team leader's day (./leader-day.ts, a part of GET /production/baskets/team) and the share-out from the phone, on a throwaway PostgreSQL
 * 17 with the app's real routes. The world is the one of the hand acts' test (plant A1 names workers; WO-0001's order belongs to team L1-A;
 * the leader, an operator and a second made-up worker). Every name is made up.
 *
 *   the read     the moment of the shift, who is here, the proposal (never somebody who is not here, never a basket somebody has), what a
 *                missing person has offered to the others, what may be late, the office's answer; not a leader: 403; another site: nothing
 *   the press    the proposal goes through POST /production/dispatch/give; the same tap twice is one act; two leaders at once: one wins and
 *                the other hears it; one Undo for all; a worker and another site may not
 *   the queue    pressed with no network: the same command; sent twice it is one act; its group is its Undo; of another day: refused
 */


let h: Harness
let app: FastifyInstance

const ns = 'leader-day'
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
  checker: floorAt(A.phone, A.second, ['floor.work', 'production.scan', 'quality.inspections.view', 'quality.inspections.record', 'quality.garments.release', 'quality.inprocess.view', 'quality.inprocess.record', 'production.instructions.view']),
  otherLead: floorAt(A.phone, A.second, ['floor.work', 'floor.lead', 'production.scan', 'quality.inspections.view', 'quality.inspections.record', 'quality.inprocess.view', 'quality.inprocess.record']),
  otherSite: floorAt(A.otherSiteTablet, A.lead, LEAD_RIGHTS, A.siteB1, A.companyB),
  supervisor: office(OFFICE_RIGHTS),
  salesOffice: office(['orders.manage', 'workorders.view']),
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
const gives = (bundleId: string) => admin<{ id: string; workerId: string }>('SELECT id::text AS id, "workerId"::text AS "workerId" FROM "DispatchAssignment" WHERE $1 = ANY("bundleIds")', [bundleId])

/** Give to…: the second worker is not set up for cut, so a give to them carries the skill warning's pass. */
const give = (session: string, workerId: string, bundleIds: string[], codes: string[] = []) =>
  ok(session, 'POST', '/production/dispatch/assignments', { workerId, bundleIds, ...(workerId === A.operator && codes.length === 0 ? {} : { override: pass(...(workerId === A.operator ? [] : ['NOT_QUALIFIED']), ...codes) }) }, 201)
const acknowledge = (workerId: string) =>
  admin('INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2', [workerId, A.operator])

beforeAll(async () => {
  h = await startHarness('leader_day')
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

const TEAM = '/production/baskets/team'
const SHARE = '/production/dispatch/give'
const day = async (session = 'lead'): Promise<Json> => (await ok(session, 'GET', TEAM)).day
const holderOf = async (bundleId: string) => (await gives(bundleId)).map((row) => row.workerId)
/** Every basket of the site but these stands on hold for this case: the proposal holds one phone screen only. */
async function only(ids: readonly string[], work: () => Promise<void>): Promise<void> {
  await replica(`UPDATE "Bundle" SET status = 'VOID' WHERE "siteId" = $1 AND status = 'ACTIVE' AND NOT (id = ANY($2::uuid[]))`, [A.siteA1, [...ids]])
  try {
    await work()
  } finally {
    await replica(`UPDATE "Bundle" SET status = 'ACTIVE' WHERE "siteId" = $1 AND status = 'VOID'`, [A.siteA1])
  }
}
const signIn = async (workerId: string, id = newId()) => {
  await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt", "endReason") SELECT $1, "tenantId", "siteId", "deviceId", $2, $3, now(), now(), now(), now() + interval '8 hours', now(), 'SIGNED_OUT' FROM "FloorSession" WHERE id = $4`, [id, workerId, randomBytes(32).toString('hex'), A.phoneSession])
  return id
}

describe('the leader’s day: the read', () => {
  it('is the leader’s: 403 for a worker; the other site shows none of it', async () => {
    expect((await call('worker', 'GET', TEAM)).statusCode).toBe(403)
    expect(await day('otherSite')).toBeNull()
  })

  it('says the moment, who is here and who is missing: numbers of the team', async () => {
    const read = await day()
    expect(['START', 'MIDDLE', 'END']).toContain(read.moment)
    expect(read).toMatchObject({ here: 1, plan: { done: expect.any(Number), open: expect.any(Number) } })
    const people = (await ok('lead', 'GET', TEAM)).people as Json[]
    expect(read.here + read.missing).toBe(people.length)
    const session = await signIn(A.second)
    expect(await day()).toMatchObject({ here: 2, missing: people.length - 2 })
    await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
  })

  it('proposes what waits to people who are here; never what somebody has, is on hold or has a problem', async () => {
    const [free, given] = [await basket(), await basket()]
    await give('lead', A.operator, [given.id])
    await only([free.id, given.id], async () => {
      const response = await call('lead', 'GET', TEAM)
      floorSafe(response.body)
      const read = (response.json() as Json).day as Json
      expect(read.shares).toEqual([{ bundleId: free.id, key: A.operator, unfit: false }])
      expect(read.waits).toBe(1)
      await replica(`UPDATE "WorkOrder" SET status = 'ON_HOLD' WHERE id = $1`, [A.wo1])
      expect((await day()).shares).toEqual([])
      await replica(`UPDATE "WorkOrder" SET status = 'IN_PROGRESS' WHERE id = $1`, [A.wo1])
    })
  })

  it('need to know: a restricted order of the team is offered inside it, one that no team has is offered to nobody', async () => {
    const one = await basket()
    await only([one.id], async () => {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
      expect((await day()).shares).toMatchObject([{ bundleId: one.id }])
      const [open] = await admin<{ id: string }>('SELECT id::text AS id FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
      await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE id = $1', [open!.id])
      expect((await day()).shares).toEqual([])
      await replica('UPDATE "OrderTeam" SET "endedAt" = NULL WHERE id = $1', [open!.id])
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
    })
  })

  it('a restricted basket at its final check: the leader names who of Quality checks it; only they open it, and only for the day', async () => {
    const [qc] = await admin<{ id: string }>(`SELECT o.id::text AS id FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c.id = o."workCentreId" WHERE o."workOrderId" = $1 AND c.kind = 'INSPECTION' ORDER BY o.seq LIMIT 1`, [A.wo1])
    const [one, early] = [await basket(), await basket()]
    await ok('lead', 'POST', '/production/baskets/move', { bundleIds: [one.id], toOperationId: qc!.id, kind: 'TAKEN_HERE', clientEventId: eventId() }, 201)
    const [session, role] = [newId(), newId()]
    const toName = async () => (await day()).toName as Json[]
    const restricted = (on: boolean) => replica(`UPDATE "SalesOrder" SET "floorRestricted" = $2, "floorRestrictedAt" = CASE WHEN $2 THEN now() END WHERE id = $1`, [orderId, on])
    await only([one.id, early.id], async () => {
      try {
        // No restricted order: nothing to name.
        expect(await toName()).toEqual([])
        await restricted(true)
        // Nobody of Quality is signed in: the row stands all the same; no team mate is proposed for it, and one at another step is shared out as before.
        expect(await day()).toMatchObject({ toName: [{ bundleId: one.id, code: one.code, people: [] }], shares: [{ bundleId: early.id }] })
        // Somebody of ANOTHER team who checks and releases comes in.
        await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamB])
        await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'floor_inspector'`, [role, A.tenant, A.siteA1, A.second, newId()])
        await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`, [session, A.tenant, A.siteA1, A.leadPhone, A.second, randomBytes(32).toString('hex')])
        expect(await toName()).toEqual([{ kind: 'CHECK', bundleId: one.id, code: one.code, operationId: qc!.id, people: [{ key: A.second, name: expect.any(String) }] }])
        // The wall: until they are named they read that only a named person opens it.
        expect(await ok('checker', 'GET', `/production/baskets/${one.id}`)).toMatchObject({ restricted: 'RESTRICTED', picture: null })
        // The final check of the whole order asks the same question: no row in the list, not opened, not started, and it says who names them.
        const closed = { statusCode: 409, codes: ['refusal/NAMED_ONLY', 'fix'] }
        const said = async (method: 'GET' | 'POST', url: string, body?: Json) => {
          const response = await call('checker', method, url, body)
          return { statusCode: response.statusCode, codes: ((response.json() as Json).error?.issues ?? []).map((issue: Json) => issue.path) }
        }
        const start = { workOrderId: A.wo1, lotSize: 2, basketIds: [one.id], sampleSize: 2, inspectionLevel: 'II', aqlMajor: '2.5', aqlMinor: '4.0', acceptMajor: 0, acceptMinor: 0 }
        const list = async () => (await ok('checker', 'GET', '/quality/final/work-orders')) as Json
        expect(await list()).toMatchObject({ workOrders: [], onlyNamed: 1 })
        expect(await said('GET', `/quality/final/work-orders/${A.wo1}`)).toEqual(closed)
        expect(await said('POST', '/quality/inspections', start)).toEqual(closed)
        const number = (await admin<{ number: string }>('SELECT number FROM "WorkOrder" WHERE id = $1', [A.wo1]))[0]!.number
        const scanned = await ok('checker', 'GET', `/quality/queue/scan?code=${encodeURIComponent(number)}`)
        expect(JSON.stringify(scanned)).toContain('riservato')
        // A site whose records name no worker: nobody can be named there, so the leader is not asked and the order's check opens as it did.
        const namesWorkers = (on: boolean) => replica('UPDATE "ProductionSettings" SET "scanSubject" = $2::"ScanSubject" WHERE id = $1', [A.siteA1, on ? 'WORKER' : 'STATION'])
        await namesWorkers(false)
        try {
          expect((await call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, bundleIds: [one.id] })).body).toContain('SITE_NAMES_NO_WORKERS')
          expect(await toName()).toEqual([])
          expect(await list()).toMatchObject({ workOrders: [{ id: A.wo1 }], onlyNamed: 0 })
          expect((await said('GET', `/quality/final/work-orders/${A.wo1}`)).statusCode).toBe(200)
        } finally {
          await namesWorkers(true)
        }
        expect(await said('GET', `/quality/final/work-orders/${A.wo1}`)).toEqual(closed)
        // A give to a team mate who checks nothing names nobody.
        await give('lead', A.operator, [one.id], ['NOT_QUALIFIED'])
        expect(await toName()).toHaveLength(1)
        // Named: no question about their team. The same person for a basket at another step is still asked about.
        const answer = await call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, bundleIds: [one.id] })
        expect(answer.body).not.toContain('PERSON_OTHER_TEAM')
        if (answer.statusCode !== 201) await give('lead', A.second, [one.id])
        expect((await call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, bundleIds: [early.id] })).body).toContain('PERSON_OTHER_TEAM')
        expect(await toName()).toEqual([])
        expect((await ok('checker', 'GET', `/production/baskets/${one.id}`)).restricted).toBeNull()
        expect((await ok('checker', 'GET', `/production/baskets/${early.id}`)).restricted).toBe('RESTRICTED')
        // Named, the order's check opens and an inspection starts.
        expect((await list()).workOrders).toMatchObject([{ id: A.wo1 }])
        expect((await said('GET', `/quality/final/work-orders/${A.wo1}`)).statusCode).toBe(200)
        const begun = await call('checker', 'POST', '/quality/inspections', start)
        expect(begun.statusCode, begun.body).toBe(201)
        const inspectionId = (begun.json() as Json).inspection.id as string
        // The name was for the day: on the next one the leader is asked again.
        await replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 3 WHERE $1 = ANY("bundleIds")`, [one.id])
        expect(await toName()).toHaveLength(1)
        expect((await ok('checker', 'GET', `/production/baskets/${one.id}`)).restricted).toBe('RESTRICTED')
        // Also for the inspection that is open already: it is neither read nor signed until the leader names somebody, with the one press.
        expect(await said('GET', `/quality/inspections/${inspectionId}`)).toEqual(closed)
        expect(await said('POST', `/quality/inspections/${inspectionId}/decide`, { result: 'PASS', version: 1 })).toEqual(closed)
        await give('lead', A.second, [one.id])
        expect((await said('GET', `/quality/inspections/${inspectionId}`)).statusCode).toBe(200)
        expect(await toName()).toEqual([])
        // Another team's leader hears nothing of it.
        expect(await day('otherSite')).toBeNull()
      } finally {
        await restricted(false)
        await replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 6 WHERE "workerId" = $1`, [A.second])
        await replica('DELETE FROM "WorkerRole" WHERE id = $1', [role])
        await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
        await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamA])
      }
    })
  })

  it('one name a day: the quality step, given whole, covers the checks on the line and the final one, takes no basket from anybody, and is taken back whole', async () => {
    const [qc] = await admin<{ id: string }>(`SELECT o.id::text AS id FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c.id = o."workCentreId" WHERE o."workOrderId" = $1 AND c.kind = 'INSPECTION' ORDER BY o.seq LIMIT 1`, [A.wo1])
    const one = await basket()
    const [session, role] = [newId(), newId()]
    const said = async (who: 'checker' | 'otherLead', method: 'GET' | 'POST', url: string, body?: Json) => {
      const response = await call(who, method, url, body)
      return { statusCode: response.statusCode, codes: ((response.json() as Json).error?.issues ?? []).map((issue: Json) => issue.path) }
    }
    const closed = { statusCode: 409, codes: ['refusal/NAMED_ONLY', 'fix'] }
    const name = async (operationId: string, body: Json = {}) => call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, workOrderOperationId: operationId, ...body })
    await only([one.id], async () => {
      try {
        await replica(`UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1`, [orderId])
        await give('lead', A.operator, [one.id])
        // Nothing waits at the check and nobody of Quality is here: the leader reads nothing.
        expect((await day()).toName).toEqual([])
        await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamB])
        await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'floor_inspector'`, [role, A.tenant, A.siteA1, A.second, newId()])
        await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`, [session, A.tenant, A.siteA1, A.leadPhone, A.second, randomBytes(32).toString('hex')])
        expect((await day()).toName).toEqual([{ kind: 'IN_LINE', bundleId: one.id, code: one.code, operationId: qc!.id, people: [{ key: A.second, name: expect.any(String) }] }])
        // Not named: no check on the line is opened, in no way, and the lists say a number. Nor by a leader who leads none of its teams.
        const roving = { kind: 'CUTTING', workOrderId: A.wo1, decision: { outcome: 'PASS', pieces: 1 } }
        expect(await said('checker', 'POST', '/quality/inprocess/checks', roving)).toEqual(closed)
        expect(await said('otherLead', 'POST', '/quality/inprocess/checks', roving)).toEqual(closed)
        expect(await said('otherLead', 'GET', `/quality/final/work-orders/${A.wo1}`)).toEqual(closed)
        // The work papers ask as the design page does.
        expect((await said('checker', 'GET', `/production/instructions/floor/spec?bundleId=${one.id}`)).statusCode).toBe(403)
        expect((await said('checker', 'GET', `/production/baskets/${one.id}/design`)).statusCode).toBe(403)

        // One press: no question about their team, and the basket stays with who has it.
        const holds = async () => (await admin<{ worker: string }>(`SELECT "workerId"::text AS worker FROM "DispatchAssignment" WHERE $1 = ANY("bundleIds")`, [one.id])).map((row) => row.worker)
        const first = await name(qc!.id)
        expect(first.body).not.toContain('PERSON_OTHER_TEAM')
        const given = first.statusCode === 201 ? first : await name(qc!.id, { overrideReason: 'Made-up: checks it today.' })
        expect(given.statusCode, given.body).toBe(201)
        expect(await holds()).toEqual([A.operator])
        expect((await day()).toName).toEqual([])
        const check = await call('checker', 'POST', '/quality/inprocess/checks', roving)
        expect(check.statusCode, check.body).toBe(201)
        const checkId = (check.json() as Json).check.id as string
        expect((await ok('checker', 'GET', '/quality/inprocess/checks')).checks.map((row: Json) => row.id)).toContain(checkId)
        // It comes to the check later in the day: the same name opens it, and the leader is not asked again.
        await ok('lead', 'POST', '/production/baskets/move', { bundleIds: [one.id], toOperationId: qc!.id, kind: 'TAKEN_HERE', clientEventId: eventId() }, 201)
        expect((await day()).toName).toEqual([])
        expect((await ok('checker', 'GET', `/production/baskets/${one.id}`)).restricted).toBeNull()

        // Who was named goes home. Alone, nobody else could be named: no row. With somebody else of Quality here the row comes back, for them.
        await replica('UPDATE "FloorSession" SET "endedAt" = now() WHERE id = $1', [session])
        expect((await day()).toName).toEqual([])
        const [chen, otherSession, otherRole] = [newId(), newId(), newId()]
        await replica(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", locale) VALUES ($1, $2, $3, $4, 'Chen Made-up', 'it')`, [chen, A.tenant, A.companyA, A.siteA1])
        await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'floor_inspector'`, [otherRole, A.tenant, A.siteA1, chen, newId()])
        await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`, [otherSession, A.tenant, A.siteA1, A.leadPhone, chen, randomBytes(32).toString('hex')])
        expect((await day()).toName).toEqual([{ kind: 'CHECK', away: true, bundleId: one.id, code: one.code, operationId: qc!.id, people: [{ key: chen, name: expect.stringContaining('Chen') }] }])
        // They still may, when they come back: a name is for the day.
        expect((await ok('checker', 'GET', `/production/baskets/${one.id}`)).restricted).toBeNull()
        await replica('DELETE FROM "WorkerRole" WHERE id = $1', [otherRole])
        await replica('DELETE FROM "FloorSession" WHERE id = $1', [otherSession])
        await replica('DELETE FROM "Worker" WHERE id = $1', [chen])
        await replica('UPDATE "FloorSession" SET "endedAt" = NULL WHERE id = $1', [session])
        expect((await day()).toName).toEqual([])

        // Taken back whole: closed again, the check that was made too.
        const { id, version } = (given.json() as Json).assignment
        const back = await call('lead', 'POST', `/production/dispatch/assignments/${id}/withdraw`, { version })
        expect(back.statusCode, back.body).toBeLessThan(300)
        expect((await day()).toName).toMatchObject([{ kind: 'CHECK', bundleId: one.id }])
        expect(await said('checker', 'GET', `/quality/inprocess/checks/${checkId}`)).toEqual(closed)
        const after = await ok('checker', 'GET', '/quality/inprocess/checks')
        expect(after.onlyNamed).toBe(1)
        expect(after.checks.map((row: Json) => row.id)).not.toContain(checkId)
        expect((await ok('checker', 'GET', '/quality/queue')).onlyNamed).toBe(1)
        // An order no team has: any leader hands it out, so the leader reads its row and names somebody, with no question about their team.
        const teams = (await admin<{ id: string }>('SELECT id::text AS id FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])).map((row) => row.id)
        await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE id = ANY($1::uuid[])', [teams])
        try {
          expect((await day()).toName).toMatchObject([{ kind: 'CHECK', bundleId: one.id, people: [{ key: A.second }] }])
          // Delivered, and a garment of it that came back is mended here; or partly shipped: what counts is that work is left.
          const [was] = await admin<{ status: string }>('SELECT status::text AS status FROM "SalesOrder" WHERE id = $1', [orderId])
          const seen: unknown[] = []
          for (const status of ['PARTLY_SHIPPED', 'DELIVERED', 'CANCELLED', was!.status]) {
            await replica('UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1', [orderId, status])
            seen.push(((await day()).toName as Json[]).length)
          }
          expect(seen).toEqual([1, 1, 0, 1])
          const nobodys = await name(qc!.id)
          expect(nobodys.statusCode, nobodys.body).toBe(201)
          expect((await day()).toName).toEqual([])
          expect((await said('checker', 'GET', `/quality/final/work-orders/${A.wo1}`)).statusCode).toBe(200)
          const made = (nobodys.json() as Json).assignment
          expect((await call('lead', 'POST', `/production/dispatch/assignments/${made.id}/withdraw`, { version: made.version })).statusCode).toBeLessThan(300)
        } finally {
          await replica('UPDATE "OrderTeam" SET "endedAt" = NULL WHERE id = ANY($1::uuid[])', [teams])
        }
        // Another team's restricted order: its quality step is given to nobody, also while no basket stands there.
        const [team] = await admin<{ id: string; teamId: string }>('SELECT id::text AS id, "teamId"::text AS "teamId" FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL LIMIT 1', [orderId])
        await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE id = $1', [team!.id, A.teamB])
        expect((await name(qc!.id)).body).toContain('RESTRICTED_OTHER_TEAM')
        await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE id = $1', [team!.id, team!.teamId])
      } finally {
        await replica(`UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1`, [orderId])
        await replica('DELETE FROM "WorkerRole" WHERE id = $1', [role])
        await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
        await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamA])
      }
    })
  })

  it('who is named: also before the first basket is cut; a basket of nobody’s order names nobody; of two quality steps the leader is asked for each', async () => {
    const [qc] = await admin<{ id: string; seq: number }>(`SELECT o.id::text AS id, o.seq FROM "WorkOrderOperation" o JOIN "WorkCentre" c ON c.id = o."workCentreId" WHERE o."workOrderId" = $1 AND c.kind = 'INSPECTION' ORDER BY o.seq LIMIT 1`, [A.wo1])
    const [one, stock] = [await basket(), await basket()]
    const [session, role, cell, earlier] = [newId(), newId(), newId(), newId()]
    const copyOf = async (table: string, id: string, changes: Record<string, string>) => {
      const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND is_generated = 'NEVER'`, [table])).map((row) => row.name)
      await replica(`INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(', ')}) SELECT ${columns.map((name) => changes[name] ?? `"${name}"`).join(', ')} FROM "${table}" WHERE id = $1`, [id])
    }
    const final = async (who: string) => (await call(who, 'GET', `/quality/final/work-orders/${A.wo1}`)).statusCode
    const toName = async () => (await day()).toName as Json[]
    const nameFor = async (body: Json) => ok('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, override: pass('NOT_QUALIFIED', 'PERSON_OTHER_TEAM'), ...body }, 201)
    const takeBack = () => replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 6 WHERE "workerId" = $1`, [A.second])
    SESSIONS.ownLead = floorAt(A.leadPhone, A.lead, [...LEAD_RIGHTS, 'quality.inspections.view'])
    try {
      await takeBack()
      await replica(`UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1`, [orderId])
      await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamB])
      await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'floor_inspector'`, [role, A.tenant, A.siteA1, A.second, newId()])
      await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`, [session, A.tenant, A.siteA1, A.leadPhone, A.second, randomBytes(32).toString('hex')])
      // Nothing is cut yet: the order's own leader is not shut out of it, and reads who may check the cutting.
      await only([], async () => {
        expect([await final('ownLead'), await final('otherLead'), await final('checker')]).toEqual([200, 409, 409])
        const [row] = await toName()
        expect(row).toMatchObject({ kind: 'IN_LINE', uncut: true, bundleId: A.wo1, operationId: qc!.id, people: [{ key: A.second }] })
        await nameFor({ workOrderOperationId: row!.operationId })
        expect(await toName()).toEqual([])
        expect((await call('checker', 'POST', '/quality/inprocess/checks', { kind: 'CUTTING', workOrderId: A.wo1, decision: { outcome: 'PASS', pieces: 1 } })).statusCode).toBe(201)
        await takeBack()
        expect(await final('checker')).toBe(409)
      })
      // The same work order also makes a garment for no restricted order: who has that basket is not named for the restricted one.
      await copyOf('WorkOrderSize', (await admin<{ cell: string }>('SELECT "workOrderSizeId"::text AS cell FROM "Bundle" WHERE id = $1', [stock.id]))[0]!.cell, { id: `'${cell}'`, salesOrderLineId: 'NULL', size: "'99'" })
      await replica('UPDATE "Bundle" SET "workOrderSizeId" = $2 WHERE id = $1', [stock.id, cell])
      await only([one.id, stock.id], async () => {
        await nameFor({ bundleIds: [stock.id] })
        expect(await final('checker')).toBe(409)
        expect(await toName()).toMatchObject([{ kind: 'IN_LINE' }])
        await nameFor({ bundleIds: [one.id] })
        expect(await final('checker')).toBe(200)
        await takeBack()
      })
      // Two quality steps: named for the last one, the basket at the first is asked for.
      await copyOf('WorkOrderOperation', qc!.id, { id: `'${earlier}'`, seq: String(Number(qc!.seq) - 1) })
      await only([one.id], async () => {
        await nameFor({ workOrderOperationId: qc!.id })
        expect(await toName()).toEqual([])
        await ok('lead', 'POST', '/production/baskets/move', { bundleIds: [one.id], toOperationId: earlier, kind: 'TAKEN_HERE', clientEventId: eventId() }, 201)
        expect(await toName()).toMatchObject([{ kind: 'CHECK', bundleId: one.id, operationId: earlier }])
        await nameFor({ workOrderOperationId: earlier })
        expect(await toName()).toEqual([])
        expect((await ok('checker', 'GET', `/production/baskets/${one.id}`)).restricted).toBeNull()
      })
    } finally {
      await takeBack()
      await replica(`UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1`, [orderId])
      await replica('DELETE FROM "WorkerRole" WHERE id = $1', [role])
      await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
      await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamA])
      await replica('UPDATE "Bundle" SET status = $2::"BundleStatus" WHERE id = ANY($1::uuid[])', [[one.id, stock.id], 'VOID'])
      await replica('DELETE FROM "WorkOrderOperation" WHERE id = $1', [earlier])
    }
  })

  it('the open box of a restricted order: the leader names who packs it, a ready basket by its name; it takes nothing, and nothing else that is ready is given', async () => {
    const [last] = await admin<{ id: string }>('SELECT id::text AS id FROM "WorkOrderOperation" WHERE "workOrderId" = $1 ORDER BY seq DESC LIMIT 1', [A.wo1])
    const [one, early] = [await basket(), await basket()]
    const [session, role, shipment] = [newId(), newId(), newId()]
    const row = async () => ((await day()).toName as Json[]).filter((entry) => entry.kind === 'PACK')
    const name = (bundleId: string) => call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, bundleIds: [bundleId] })
    const restricted = (on: boolean) => replica(`UPDATE "SalesOrder" SET "floorRestricted" = $2, "floorRestrictedAt" = CASE WHEN $2 THEN now() END WHERE id = $1`, [orderId, on])
    await only([one.id, early.id], async () => {
      try {
        // Past its last step: no press moves a basket past its check, so the row is written as it stands after it.
        await replica(`INSERT INTO "BasketMove" (id, "tenantId", "siteId", "workOrderId", "bundleId", "fromOperationId", "toOperationId", kind, "groupId", "workerId") SELECT $1, b."tenantId", b."siteId", b."workOrderId", b.id, $3, NULL, 'FORWARD', $1, $4 FROM "Bundle" b WHERE b.id = $2`, [newId(), one.id, last!.id, A.lead])
        await replica(
          `INSERT INTO "Shipment" (id, "tenantId", "companyId", "siteId", "partyId", "salesOrderId", number, "shipTo", "transportBy") SELECT $1, o."tenantId", o."companyId", $2, o."partyId", o.id, 'SH-MADE-UP', '{}'::jsonb, 'SENDER' FROM "SalesOrder" o WHERE o.id = $3`,
          [shipment, A.siteA1, orderId],
        )
        await replica(
          `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity) SELECT gen_random_uuid(), b."tenantId", b."siteId", o."partyId", $1, b."workOrderId", b."workOrderSizeId", l.id, c.size, 1 FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $2`,
          [shipment, one.id],
        )
        await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamB])
        await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`, [session, A.tenant, A.siteA1, A.leadPhone, A.second, randomBytes(32).toString('hex')])
        await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'operator'`, [role, A.tenant, A.siteA1, A.second, newId()])
        // Not restricted: nobody is named, and a ready basket is given to nobody, as before.
        expect(await row()).toEqual([])
        const before = await name(one.id)
        expect(before.statusCode, before.body).toBe(400)
        await restricted(true)
        // Every worker of the floor packs, by their role.
        const waits = await row()
        expect(waits).toMatchObject([{ bundleId: one.id, code: one.code }])
        expect(waits[0]!.people.map((person: Json) => person.key)).toContain(A.second)
        expect(waits[0]).not.toHaveProperty('operationId')
        // The work order makes for another order too: who has a basket of that one today can be named here all the same.
        const other = newId()
        await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "workOrderOperationId", "bundleIds", "workerId") VALUES ($1, $2, $3, (now() AT TIME ZONE 'Europe/Rome')::date, $4, $5, ARRAY[$1]::uuid[], $6)`, [other, A.tenant, A.siteA1, A.wo1, last!.id, A.second])
        const beside = await row()
        await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [other])
        expect(beside[0]!.people.map((person: Json) => person.key)).toContain(A.second)
        // The work order is finished by then: named all the same, and nothing else of it is given.
        const status = (await admin<{ status: string }>('SELECT status::text AS status FROM "WorkOrder" WHERE id = $1', [A.wo1]))[0]!.status
        await replica(`UPDATE "WorkOrder" SET status = 'COMPLETED' WHERE id = $1`, [A.wo1])
        const stepOf = await call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, workOrderOperationId: last!.id })
        const given = await name(one.id)
        await replica('UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1', [A.wo1, status])
        expect(stepOf.statusCode).toBe(409)
        expect(given.statusCode, given.body).toBe(201)
        expect((given.json() as Json).assignment).toMatchObject({ workerId: A.second })
        expect(await row()).toEqual([])
        // It is no work: nothing of it stands on their page as given, and the step it names is not theirs.
        expect((await admin<{ op: string }>('SELECT "workOrderOperationId"::text AS op FROM "DispatchAssignment" WHERE $1 = ANY("bundleIds")', [one.id])).map((entry) => entry.op)).toEqual([last!.id])
        // A basket still in work is given as before, with every question.
        expect((await name(early.id)).body).toContain('PERSON_OTHER_TEAM')
        const { id, version } = (given.json() as Json).assignment
        const back = await call('lead', 'POST', `/production/dispatch/assignments/${id}/withdraw`, { version, bundleIds: [one.id] })
        expect(back.statusCode, back.body).toBeLessThan(300)
        expect(await row()).toHaveLength(1)
        // The same while it still stands at the packing step: the ordinary give, with no question about their team.
        await replica('UPDATE "BasketMove" SET "toOperationId" = $2 WHERE "bundleId" = $1', [one.id, last!.id])
        expect(await row()).toMatchObject([{ bundleId: one.id }])
        const atPacking = await name(one.id)
        expect(atPacking.body).not.toContain('PERSON_OTHER_TEAM')
        const there = atPacking.statusCode === 201 ? atPacking : await call('lead', 'POST', '/production/dispatch/assignments', { workerId: A.second, bundleIds: [one.id], override: pass('NOT_QUALIFIED') })
        expect(there.statusCode, there.body).toBe(201)
        expect(await row()).toEqual([])
        await replica('UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 6 WHERE $1 = ANY("bundleIds")', [one.id])
        // Another team's restricted order is given to nobody by this leader.
        const [team] = await admin<{ id: string; teamId: string }>('SELECT id::text AS id, "teamId"::text AS "teamId" FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL LIMIT 1', [orderId])
        await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE id = $1', [team!.id, A.teamB])
        try {
          expect(await row()).toEqual([])
          expect((await name(one.id)).body).toContain('RESTRICTED_OTHER_TEAM')
        } finally {
          await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE id = $1', [team!.id, team!.teamId])
        }
      } finally {
        await restricted(false)
        await replica('DELETE FROM "ShipmentLine" WHERE "shipmentId" = $1', [shipment])
        await replica('DELETE FROM "Shipment" WHERE id = $1', [shipment])
        await replica('DELETE FROM "WorkerRole" WHERE id = $1', [role])
        await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
        await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE "employeeId" = $1', [A.secondEmployee, A.teamA])
      }
    })
  })

  it('a person who is missing: their baskets are offered to the others, theirs alone', async () => {
    const mine = await basket()
    await give('lead', A.second, [mine.id])
    await only([mine.id], async () => {
      const read = await day()
      expect(read.offers).toEqual([{ key: A.second, away: true, shares: [{ bundleId: mine.id, key: A.operator, unfit: false }] }])
      expect(read.shares).toEqual([])
      // Not here today: an absence the office knows of changes no word of the answer (no kind, no reason, not that there is one).
      const leave = newId()
      await replica(`INSERT INTO "AbsenceEntry" (id, "tenantId", "companyId", "employeeId", date, "codeId", minutes) SELECT $1, $2, $3, $4, current_date, gen_random_uuid(), 480`, [leave, A.tenant, A.companyA, A.secondEmployee])
      expect(await day()).toEqual(read)
      await replica('DELETE FROM "AbsenceEntry" WHERE id = $1', [leave])
      // They came after all: the offer stays for "goes home", and is not called missing any more.
      const session = await signIn(A.second)
      expect((await day()).offers).toMatchObject([{ key: A.second, away: false }])
      await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
    })
  })

  it('a site that names no workers: no proposal, and still how many baskets wait', async () => {
    const one = await basket()
    await only([one.id], async () => {
      const [settings] = await admin('SELECT id FROM "ProductionSettings" WHERE id = $1', [A.siteA1])
      if (settings) await replica(`UPDATE "ProductionSettings" SET "scanSubject" = 'STATION' WHERE id = $1`, [A.siteA1])
      else await replica(`INSERT INTO "ProductionSettings" (id, "tenantId", "companyId", "siteId", "scanSubject") VALUES ($1, $2, $3, $1, 'STATION')`, [A.siteA1, A.tenant, A.companyA])
      try {
        expect(await day()).toMatchObject({ shares: [], offers: [], waits: 1 })
      } finally {
        await replica(`UPDATE "ProductionSettings" SET "scanSubject" = 'WORKER' WHERE id = $1`, [A.siteA1])
      }
    })
  })

  it('what may be late says why; told, it is not said again; the office’s answer comes back with the day', async () => {
    const one = await basket()
    await only([one.id], async () => {
      await replica('UPDATE "SalesOrder" SET "promiseDate" = current_date - 2 WHERE id = $1', [orderId])
      const before = await day()
      expect(before.mayBeLate).toMatchObject([{ bundleId: one.id, why: 'DAY_OVER' }])
      expect(before.mayBeLate[0].then.length).toBeGreaterThan(0)
      const told = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [one.id], days: 1, reason: 'MATERIAL', clientEventId: eventId() }, 201)
      const waiting = await day()
      expect(waiting.mayBeLate).toEqual([])
      expect(waiting.late).toMatchObject([{ id: told.warnings[0].id, bundleId: one.id, state: 'OPEN', answeredAt: null }])
      await ok('salesOffice', 'POST', `/production/baskets/late/${told.warnings[0].id}/answer`, { state: 'KEPT' })
      const answered = await day()
      expect(answered.late).toMatchObject([{ state: 'KEPT', answeredAt: expect.any(String), day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }])
      expect(answered.mayBeLate).toEqual([])
    })
  })
})

describe('“Will be late” taken back', () => {
  const tell = async (bundleId: string, session = 'lead') => (await ok(session, 'POST', '/production/baskets/late', { bundleIds: [bundleId], days: 1, reason: 'MACHINE', clientEventId: eventId() }, 201)).warnings[0].id as string
  const back = (id: string, session = 'lead', key = eventId()) => call(session, 'POST', `/production/baskets/late/${id}/take-back`, {}, key)

  it('by who told it, while the office has not answered; the same tap twice is one act; nobody reads it any more', async () => {
    const one = await basket()
    const id = await tell(one.id)
    const key = eventId()
    expect((await back(id, 'lead', key)).json()).toMatchObject({ late: { id, state: 'TAKEN_BACK' }, replayed: false })
    expect((await back(id, 'lead', key)).json()).toMatchObject({ replayed: true })
    expect((await day()).late.map((row: Json) => row.id)).not.toContain(id)
    expect((await call('salesOffice', 'POST', `/production/baskets/late/${id}/answer`, { state: 'KEPT' })).statusCode).toBe(409)
    // Written by the tenant's system (the floor's role changes no warning), with who took it back.
    expect((await admin(`SELECT after FROM "AuditLog" WHERE action = 'production.takeLateBack' AND after->>'lateId' = $1 ORDER BY at DESC LIMIT 1`, [id]))[0]!.after).toMatchObject({ workerId: A.lead, deviceId: A.leadPhone })
    // Told again, it is another warning.
    expect(await tell(one.id)).not.toBe(id)
  })

  it('REFUSED: an answered one (409), another leader’s (409), a worker (403), another site (404)', async () => {
    const one = await basket()
    const id = await tell(one.id)
    expect((await back(id, 'worker')).statusCode).toBe(403)
    expect((await back(id, 'otherSite')).statusCode).toBe(404)
    await replica('UPDATE "FloorLateWarning" SET "workerId" = $2 WHERE id = $1', [id, A.second])
    expect((await back(id)).statusCode).toBe(409)
    await replica('UPDATE "FloorLateWarning" SET "workerId" = $2 WHERE id = $1', [id, A.lead])
    await ok('salesOffice', 'POST', `/production/baskets/late/${id}/answer`, { state: 'CHANGED' })
    const refused = await back(id)
    expect(refused.statusCode).toBe(409)
    expect(refused.body).toContain('LATE_ANSWERED')
  })
})

describe('share out: one press, one act, one Undo', () => {
  it('the proposal goes as it stands; the same tap twice is one act; one Undo takes all of it back', async () => {
    const pair = [await basket(), await basket()]
    await only(pair.map((one) => one.id), async () => {
      const read = await day()
      expect((read.shares as Json[]).map((one) => one.key)).toEqual([A.operator, A.operator])
      const body = { gives: [{ workerId: A.operator, bundleIds: (read.shares as Json[]).map((one) => one.bundleId) }] }
      const key = eventId()
      const first = await call('lead', 'POST', SHARE, body, key)
      expect(first.statusCode, first.body).toBe(201)
      expect((await call('lead', 'POST', SHARE, body, key)).json()).toEqual(first.json())
      for (const one of pair) expect(await holderOf(one.id)).toEqual([A.operator])
      expect((await day()).shares).toEqual([])
      const undone = await ok('lead', 'POST', `/production/dispatch/give-groups/${(first.json() as Json).groupId}/undo`, {})
      expect([...undone.undone].sort()).toEqual(pair.map((one) => one.id).sort())
      for (const one of pair) expect(await holderOf(one.id)).toEqual([])
      expect((await day()).shares).toHaveLength(2)
    })
  })

  it('two leaders at once: one basket goes to one person, the other press gives nothing and names it', async () => {
    const [shared, other] = [await basket(), await basket()]
    const answers = await Promise.all([
      call('lead', 'POST', SHARE, { gives: [{ workerId: A.operator, bundleIds: [shared.id] }] }),
      call('lead', 'POST', SHARE, { gives: [{ workerId: A.second, bundleIds: [shared.id, other.id] }], override: pass('NOT_QUALIFIED') }),
    ])
    expect(answers.map((one) => one.statusCode).sort()).toEqual([201, 409])
    expect(await holderOf(shared.id)).toHaveLength(1)
    const lost = answers.find((one) => one.statusCode === 409)!.json() as Json
    expect((lost.error.issues as Json[]).map((issue) => issue.path)).toContain(`basket/TAKEN/${shared.id}`)
    expect(await holderOf(other.id)).toEqual(answers[1]!.statusCode === 201 ? [A.second] : [])
  })

  it('a missing person’s basket goes on only when the page showed who has it; its Undo gives it back to them', async () => {
    const mine = await basket()
    await give('lead', A.second, [mine.id])
    const body = { gives: [{ workerId: A.operator, bundleIds: [mine.id] }] }
    expect((await call('lead', 'POST', SHARE, body)).statusCode).toBe(409)
    const moved = await ok('lead', 'POST', SHARE, { ...body, passOn: [mine.id] }, 201)
    expect(await holderOf(mine.id)).toEqual([A.operator])
    await ok('lead', 'POST', `/production/dispatch/give-groups/${moved.groupId}/undo`, {})
    expect(await holderOf(mine.id)).toEqual([A.second])
  })

  it('a window that is old takes no basket from somebody else: it goes on only from the person it showed', async () => {
    const mine = await basket()
    await give('lead', A.second, [mine.id])
    // The window showed it with the second person; meanwhile another leader passed it to the leader of this team.
    await replica('UPDATE "DispatchAssignment" SET "workerId" = $2 WHERE $1 = ANY("bundleIds")', [mine.id, A.lead])
    const body = { gives: [{ workerId: A.operator, bundleIds: [mine.id] }] }
    const old = await call('lead', 'POST', SHARE, { ...body, passOn: [{ bundleId: mine.id, workerId: A.second }] })
    expect(old.statusCode).toBe(409)
    expect((old.json() as Json).error.issues[0].path).toBe(`basket/TAKEN/${mine.id}`)
    expect(await holderOf(mine.id)).toEqual([A.lead])
    await ok('lead', 'POST', SHARE, { ...body, passOn: [{ bundleId: mine.id, workerId: A.lead }] }, 201)
    expect(await holderOf(mine.id)).toEqual([A.operator])
  })

  it('Undo of two when one was given further since: one comes back, the other is named', async () => {
    const [one, two] = [await basket(), await basket()]
    const given = await ok('lead', 'POST', SHARE, { gives: [{ workerId: A.operator, bundleIds: [one.id, two.id] }] }, 201)
    await ok('lead', 'POST', SHARE, { gives: [{ workerId: A.lead, bundleIds: [two.id] }], passOn: [{ bundleId: two.id, workerId: A.operator }], override: pass('NOT_QUALIFIED') }, 201)
    expect(await ok('lead', 'POST', `/production/dispatch/give-groups/${given.groupId}/undo`, {})).toEqual({ undone: [one.id], changed: [two.id] })
    expect([await holderOf(one.id), await holderOf(two.id)]).toEqual([[], [A.lead]])
  })

  it('REFUSED: a worker (403), the leader of another site (404)', async () => {
    const one = await basket()
    const body = { gives: [{ workerId: A.operator, bundleIds: [one.id] }] }
    expect((await call('worker', 'POST', SHARE, body)).statusCode).toBe(403)
    expect((await call('otherSite', 'POST', SHARE, body)).statusCode).toBe(404)
    expect(await holderOf(one.id)).toEqual([])
  })
})

describe('pressed with no network (production.dispatch.give)', () => {
  // The phone's real send: the queue's ledger, the rights of the person who is signed in, then the command.
  const send = async (clientEventId: string, payload: Json, occurredAt = new Date().toISOString()): Promise<Json> =>
    (await ok('lead', 'POST', '/floor/sync', { events: [{ clientEventId, seq: ++seq, kind: 'production.dispatch.give', occurredAt, payload }] })).events[0]
  let seq = 0

  it('goes through the same command; sent twice it is one act; its answer is the group of its one Undo', async () => {
    const one = await basket()
    const event = eventId()
    const payload = { gives: [{ workerId: A.operator, bundleIds: [one.id] }] }
    const first = await send(event, payload)
    expect(first).toMatchObject({ status: 'accepted', result: { type: 'GiveGroup' } })
    expect(await send(event, payload)).toMatchObject({ result: (first as Json).result })
    expect(await holderOf(one.id)).toEqual([A.operator])
    await ok('lead', 'POST', `/production/dispatch/give-groups/${(first as Json).result.id}/undo`, {})
    expect(await holderOf(one.id)).toEqual([])
  })

  it('the try whose answer was lost answers the replay: nothing is given twice', async () => {
    const one = await basket()
    const event = eventId()
    const payload = { gives: [{ workerId: A.operator, bundleIds: [one.id] }] }
    const tried = await call('lead', 'POST', SHARE, payload, event)
    expect(await send(event, payload)).toMatchObject({ status: 'duplicate', result: { type: 'GiveGroup', id: (tried.json() as Json).groupId } })
    expect(await gives(one.id)).toHaveLength(1)
  })

  it('REFUSED in words: somebody has the basket by now, a person who needs a reason, a press of another day', async () => {
    const [taken, free] = [await basket(), await basket()]
    await give('lead', A.operator, [taken.id])
    expect(await send(eventId(), { gives: [{ workerId: A.second, bundleIds: [taken.id, free.id] }] })).toMatchObject({ status: 'refused', refusal: { code: 'SHARE_STOPPED', final: true } })
    // Of another team today: at the phone the leader is asked for a reason; nobody can be asked when it comes from the queue.
    await replica('UPDATE "TeamMember" SET "teamId" = $1 WHERE "employeeId" = $2', [A.teamB, A.secondEmployee])
    const other = { gives: [{ workerId: A.second, bundleIds: [free.id] }] }
    expect((await call('lead', 'POST', SHARE, other)).statusCode).toBe(409)
    expect(await send(eventId(), other)).toMatchObject({ status: 'refused', refusal: { code: 'SHARE_ASKS', final: true } })
    await replica('UPDATE "TeamMember" SET "teamId" = $1 WHERE "employeeId" = $2', [A.teamA, A.secondEmployee])
    expect(await send(eventId(), { gives: [{ workerId: A.operator, bundleIds: [free.id] }] }, new Date(Date.now() - 2 * 86_400_000).toISOString())).toMatchObject({ status: 'refused', refusal: { code: 'GIVE_OF_ANOTHER_DAY' } })
    expect(await holderOf(free.id)).toEqual([])
  })
})

describe('a night shift is one day', () => {
  // It is 1 o'clock at night at the site, in a shift from 22:00 to 6:00: a zone without summer time where it is so now.
  const hour = new Date().getUTCHours()
  const east = (((1 - hour) % 24) + 24) % 24
  const zone = east <= 12 ? `Etc/GMT-${east}` : `Etc/GMT+${24 - east}`
  const night = zone
  const ids = { pattern: newId(), calendar: newId() }
  let before = { zone: '' }

  beforeAll(async () => {
    before = (await admin<{ zone: string }>('SELECT timezone AS zone FROM "Site" WHERE id = $1', [A.siteA1]))[0]!
    await replica('UPDATE "Site" SET timezone = $2 WHERE id = $1', [A.siteA1, zone])
    await replica(`UPDATE "WorkCalendar" SET status = 'ARCHIVED' WHERE scope IN ('SITE', 'LINE') AND "siteId" = $1`, [A.siteA1])
    await replica(`INSERT INTO "ShiftPattern" (id, "tenantId", code, name) VALUES ($1, $2, 'NIGHT-${run}', 'Night')`, [ids.pattern, A.tenant])
    for (const weekday of [1, 2, 3, 4, 5, 6, 7]) await replica(`INSERT INTO "ShiftSegment" (id, "tenantId", "patternId", weekday, kind, label, "startMinute", "endMinute") VALUES ($1, $2, $3, $4, 'SHIFT', 'Night', 1320, 1800)`, [newId(), A.tenant, ids.pattern, weekday])
    await replica(`INSERT INTO "WorkCalendar" (id, "tenantId", scope, "companyId", "siteId", name, "workingWeekdays", "shiftPatternId") VALUES ($1, $2, 'SITE', $3, $4, 'Night calendar', '{1,2,3,4,5,6,7}', $5)`, [ids.calendar, A.tenant, A.companyA, A.siteA1, ids.pattern])
    for (const back of [0, 1]) await replica(`INSERT INTO "CalendarDay" (id, "tenantId", "calendarId", date, kind, name) VALUES ($1, $2, $3, (now() AT TIME ZONE '${zone}')::date - $4::int, 'WORKING', 'A made-up working day')`, [newId(), A.tenant, ids.calendar, back])
    forgetNights()
  })
  afterAll(async () => {
    await replica('DELETE FROM "CalendarDay" WHERE "calendarId" = $1', [ids.calendar])
    await replica('DELETE FROM "WorkCalendar" WHERE id = $1', [ids.calendar])
    await replica(`UPDATE "WorkCalendar" SET status = 'ACTIVE' WHERE scope IN ('SITE', 'LINE') AND "siteId" = $1`, [A.siteA1])
    await replica('UPDATE "Site" SET timezone = $2 WHERE id = $1', [A.siteA1, before.zone])
    forgetNights()
  })

  it('who signed out before midnight is not missing, and what was given before it is not proposed or given again', async () => {
    const mine = await basket()
    await give('lead', A.operator, [mine.id])
    const session = await signIn(A.second)
    await replica(`UPDATE "FloorSession" SET "startedAt" = now() - interval '150 minutes', "endedAt" = now() - interval '110 minutes' WHERE id = $1`, [session])
    await replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 1 WHERE $1 = ANY("bundleIds")`, [mine.id])
    await only([mine.id], async () => {
      const read = await day()
      expect(new Date(read.shift.start).getTime()).toBeLessThan(Date.now() - 2 * 3_600_000)
      expect(read.missing).toBe((await admin('SELECT 1 FROM "FloorSession" WHERE "workerId" = $1', [A.lead])).length > 0 ? 0 : 1)
      expect(read.shares).toEqual([])
      expect(read.offers).toMatchObject([{ key: A.operator, away: false }])
      const body = { gives: [{ workerId: A.lead, bundleIds: [mine.id] }], override: pass('NOT_QUALIFIED') }
      const taken = await call('lead', 'POST', SHARE, body)
      expect(taken.statusCode).toBe(409)
      expect((taken.json() as Json).error.issues[0].path).toBe(`basket/TAKEN/${mine.id}`)
      await ok('lead', 'POST', SHARE, { ...body, passOn: [{ bundleId: mine.id, workerId: A.operator }] }, 201)
    })
    await replica('DELETE FROM "FloorSession" WHERE id = $1', [session])
  })

  it('at midnight no basket gets lost: it stays on the worker’s page, and Undo, a take back and a give to another still reach it', async () => {
    const [one, two, three] = [await basket(), await basket(), await basket()]
    const given = await ok('lead', 'POST', SHARE, { gives: [{ workerId: A.operator, bundleIds: [one.id, two.id] }] }, 201)
    const single = await give('lead', A.operator, [three.id])
    const evening = () => replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 1 WHERE "bundleIds" && $1::uuid[]`, [[one.id, two.id, three.id]])
    await evening()
    const home = async () => ((await ok('worker', 'GET', '/production/baskets/home')).given as Json[]).map((row) => row.bundleId)
    expect(await home()).toEqual(expect.arrayContaining([one.id, two.id, three.id]))
    expect(await ok('lead', 'POST', `/production/dispatch/give-groups/${given.groupId}/undo`, {})).toMatchObject({ changed: [] })
    expect([await holderOf(one.id), await holderOf(two.id)]).toEqual([[], []])
    await ok('lead', 'POST', `/production/dispatch/assignments/${single.assignment.id}/withdraw`, { version: single.assignment.version })
    expect(await home()).not.toContain(three.id)
    // Given on after midnight, alone or in a share-out, a basket has ONE person: the first one's page no longer lists it.
    const [alone, shared] = [await basket(), await basket()]
    for (const each of [alone, shared]) await give('lead', A.operator, [each.id])
    await replica(`UPDATE "DispatchAssignment" SET "workDate" = "workDate" - 1 WHERE "bundleIds" && $1::uuid[]`, [[alone.id, shared.id]])
    await give('lead', A.second, [alone.id])
    await ok('lead', 'POST', SHARE, { gives: [{ workerId: A.second, bundleIds: [shared.id] }], passOn: [{ bundleId: shared.id, workerId: A.operator }], override: pass('NOT_QUALIFIED') }, 201)
    expect([await holderOf(alone.id), await holderOf(shared.id)]).toEqual([[A.second], [A.second]])
    expect(await home()).not.toEqual(expect.arrayContaining([alone.id]))
    expect(await home()).not.toEqual(expect.arrayContaining([shared.id]))
    // It is a give of today now: it stays with the new person when the night is over.
    expect(await admin('SELECT DISTINCT ("workDate" = (now() AT TIME ZONE $2)::date) AS today FROM "DispatchAssignment" WHERE "bundleIds" && $1::uuid[]', [[alone.id, shared.id], zone])).toEqual([{ today: true }])
    // Two days ago is over, also at night.
    const old = await give('lead', A.operator, [three.id])
    await evening()
    await evening()
    expect(await home()).not.toContain(three.id)
    expect((await call('lead', 'POST', `/production/dispatch/assignments/${old.assignment.id}/withdraw`, { version: old.assignment.version })).statusCode).toBe(409)
  })

  // Fourteen hours before and eleven behind: at every hour the day at one of the two is not the day in Italy.
  it.each(['Etc/GMT-14', 'Etc/GMT+11'])('at a plant on the clock %s what was promised for yesterday is late, and for today is not, whatever day it is in Italy', async (zone) => {
    await replica('UPDATE "Site" SET timezone = $2 WHERE id = $1', [A.siteA1, zone])
    const one = await basket()
    const [was] = await admin<{ day: string | null; due: string | null }>('SELECT o."promiseDate"::text AS day, w."dueDate"::text AS due FROM "SalesOrder" o, "WorkOrder" w WHERE o.id = $1 AND w.id = $2', [orderId, A.wo1])
    // The office's page of the teams of the same plant says the same, on the order and in the team's number.
    const teamsPage = async () => {
      const board = await ok('salesOffice', 'GET', `/production/teams/board?siteId=${A.siteA1}`)
      return (board.columns as Json[]).flatMap((column) => column.orders as Json[]).find((order) => order.orderId === orderId)!.late
    }
    // Production now over all plants, and the board's own "late": another plant's day is another one.
    const nowPage = async () => ((await ok('salesOffice', 'GET', '/production/now')).rows as Json[]).find((row) => row.orderId === orderId)!.late !== null
    const boardLate = async () => ((await ok('salesOffice', 'GET', '/production/baskets/board?f=due%3Alate')).columns as Json[]).flatMap((column) => column.baskets as Json[]).some((row) => row.bundleId === one.id)
    const overviewLate = async () => ((await ok('salesOffice', 'GET', '/production/overview')).mostUrgent.items as Json[]).some((row) => row.id === A.wo1 && row.daysLate > 0)
    const lateWhenPromised = async (daysAgo: number) => {
      await replica(`UPDATE "SalesOrder" SET "promiseDate" = (now() AT TIME ZONE $2)::date - $3::int WHERE id = $1`, [orderId, zone, daysAgo])
      await replica(`UPDATE "WorkOrder" SET "dueDate" = (now() AT TIME ZONE $2)::date - $3::int WHERE id = $1`, [A.wo1, zone, daysAgo])
      const read = await ok('lead', 'GET', '/production/baskets/team')
      return [(read.orders as Json[]).flatMap((order) => order.baskets as Json[]).find((row) => row.bundleId === one.id)!.flags.late, read.numbers.late, read.day.today, await teamsPage(), await nowPage(), await boardLate(), await overviewLate()] as const
    }
    try {
      await only([one.id], async () => {
        const [plantDay] = await admin<{ day: string }>('SELECT ((now() AT TIME ZONE $1)::date)::text AS day', [zone])
        expect(await lateWhenPromised(0)).toEqual([false, 0, plantDay!.day, false, false, false, false])
        expect(await lateWhenPromised(1)).toEqual([true, 1, plantDay!.day, true, true, true, true])
      })
    } finally {
      await replica('UPDATE "Site" SET timezone = $2 WHERE id = $1', [A.siteA1, night])
      await replica('UPDATE "SalesOrder" SET "promiseDate" = $2::date WHERE id = $1', [orderId, was!.day])
      await replica('UPDATE "WorkOrder" SET "dueDate" = $2::date WHERE id = $1', [A.wo1, was!.due])
    }
  })

  it('a press that waited on the phone over midnight is of its shift; one of the evening before is not', async () => {
    const one = await basket()
    const send = async (hoursAgo: number): Promise<Json> => (await ok('lead', 'POST', '/floor/sync', { events: [{ clientEventId: eventId(), seq: 900 + hoursAgo, kind: 'production.dispatch.give', occurredAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), payload: { gives: [{ workerId: A.operator, bundleIds: [one.id] }] } }] })).events[0]
    expect(await send(8)).toMatchObject({ status: 'refused', refusal: { code: 'GIVE_OF_ANOTHER_DAY' } })
    expect(await send(2)).toMatchObject({ status: 'accepted' })
  })
})

it('a count somebody asked to correct: the leader finds the yes on the page of the basket their home leads to; to a worker nothing waits', async () => {
  const [asked] = await admin<{ id: string; bundleId: string; good: number }>(`SELECT id::text, "bundleId"::text AS "bundleId", "goodQuantity" AS good FROM "ScanCorrectionRequest" WHERE status = 'PENDING' AND "siteId" = $1 LIMIT 1`, [A.siteA1])
  expect(asked, 'a made-up ask of the seed').toBeDefined()
  expect((await ok('lead', 'GET', `/production/baskets/${asked!.bundleId}`)).countWaits).toMatchObject({ requestId: asked!.id, good: asked!.good, mine: false })
  expect((await ok('worker', 'GET', `/production/baskets/${asked!.bundleId}`)).countWaits).toBeNull()
})
