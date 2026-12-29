import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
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
import { HELP_TAKE_ACTION, HELP_TAKE_NOTE } from './help-take-contract'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * owr-s5-6 step 1 (F2; design R44 (a)) — "Help: take it": another team's basket, on the local stack with the app's real routes (a
 * throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security and the guards are real) and the
 * factory-db seeds (plant A1 names workers; WO-0001 with its bundles and an order; team L1-A led by A1's team leader). Written, not run
 * (Owner rule: checks at the end). Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/help-take`.
 *
 *   the take     the operator (made-up team "Helpers B") stands in the basket's department; the basket's order is with team L1-A: the
 *                read says OTHER_TEAM; one take → 201, the basket opens for them (`restricted` null: given by name), ONE logged line
 *                (the assignment's audit row and the order's log line, no price), the history says HELPED_OTHER_TEAM
 *   once         the same key → 200 with the first answer; a new key → `already`, no second assignment, no second log line
 *   refused      a restricted order (RESTRICTED keeps "Ask the team leader"), another department, the own team, another site (404)
 *   walls        no price, no customer name, no person id in the answer
 */

let h: Harness
let app: FastifyInstance

const ns = 'help-take'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  teamA: idOf('people:team:A1:L1-A'),
  teamB: newId(),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  phone: newId(),
  phoneSession: newId(),
  leadTablet: newId(),
  otherSiteTablet: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.dispatch.manage']),
  otherSite: floorAt(A.otherSiteTablet, A.operator, ['floor.work', 'production.scan'], A.siteB1, A.companyB),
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
const eventId = () => `help-${run}-${String(++events).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = eventId()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** The refusal of an error answer (`{ error: { code, message, issues } }`): its `refusal/<CODE>` path. */
const refusalOf = (body: Json): string | undefined => (body.error?.issues as { path: string }[] | undefined)?.find((issue) => issue.path.startsWith('refusal/'))?.path
const take = (session: string, key = eventId()) => call(session, 'POST', `/production/baskets/${A.bundle1}/help-take`, { clientEventId: key }, key)
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i
const CUSTOMER_NAME = /Seed Customer One|Seed Racing/

let orderId = ''
let basketDepartment = ''
let otherDepartment = ''

beforeAll(async () => {
  h = await startHarness('help_take')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Helper phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])

  // The basket's order is with team L1-A (in charge); the operator works in a made-up second team, "Helpers B", of the same site.
  const [order] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle1],
  )
  expect(order, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  orderId = order!.id
  const [operator] = await admin<{ employeeId: string }>('SELECT "employeeId"::text AS "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
  expect(operator?.employeeId, 'the operator has an employee (seed/_core.ts)').toBeTruthy()
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
  await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order!.companyId, order!.partyId, A.siteA1, orderId, A.teamA])
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'HB-${run}', 'Helpers B')`, [A.teamB, A.tenant, A.companyA, A.siteA1])
  await replica('DELETE FROM "TeamMember" WHERE "employeeId" = $1', [operator!.employeeId])
  await replica(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, false, current_date - 30)`, [newId(), A.tenant, A.siteA1, A.teamB, operator!.employeeId])

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )

  // The phone stands in the basket's department (its step now), as the department pick leaves it.
  const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
  const step = (lead.route.steps as Json[]).find((one) => one.state === 'HERE')
  expect(step?.department?.id, 'bundle 1 stands at a step of a department').toBeTruthy()
  basketDepartment = step!.department.id
  otherDepartment = (await admin<{ id: string }>('SELECT id::text AS id FROM "Department" WHERE "tenantId" = $1 AND id <> $2 ORDER BY number LIMIT 1', [A.tenant, basketDepartment]))[0]!.id
  await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, basketDepartment])
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('POST /production/baskets/:bundleId/help-take — refused in words', () => {
  it('another team\'s basket reads OTHER_TEAM for the operator (the card the phone draws)', async () => {
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.restricted).toBe('OTHER_TEAM')
    expect(read.basket.team).toMatchObject({ id: A.teamA })
  })

  it('a restricted order: RESTRICTED (the basket keeps "Ask the team leader"), nothing written', async () => {
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
    try {
      expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).restricted).toBe('RESTRICTED')
      const refused = await take('worker')
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/RESTRICTED')
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
    }
  })

  it('another department: OTHER_DEPARTMENT', async () => {
    await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, otherDepartment])
    try {
      const refused = await take('worker')
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/OTHER_DEPARTMENT')
    } finally {
      await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, basketDepartment])
    }
  })

  it('the own team: NOT_OTHER_TEAM (the basket opens anyway)', async () => {
    await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamB])
    try {
      const refused = await take('worker')
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/NOT_OTHER_TEAM')
    } finally {
      await replica('UPDATE "OrderTeam" SET "teamId" = $2 WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId, A.teamA])
    }
  })

  it('another site: the basket is unknown (404)', async () => {
    expect((await take('otherSite')).statusCode).toBe(404)
  })

  it('nothing was written by the refusals', async () => {
    expect(await admin('SELECT id FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])).toEqual([])
    expect(await admin('SELECT id FROM "AuditLog" WHERE action = $1', [HELP_TAKE_ACTION])).toEqual([])
  })
})

describe('"Help this team today"', () => {
  const read = () => ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
  const home = () => ok('worker', 'GET', '/production/baskets/home')
  const listed = (lists: Json) => (lists.here as Json[]).some((row) => row.bundleId === A.bundle1)
  const helps = (key = eventId()) => call('worker', 'POST', `/production/baskets/${A.bundle1}/help-team`, { clientEventId: key }, key)

  it('one press: every basket of that team in the own department opens and is listed; one line in the log, no basket is given to anybody', async () => {
    const before = await home()
    expect([listed(before), before.helpsTeam]).toEqual([false, null])
    const response = await helps()
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json()).toEqual({ team: { id: A.teamA, name: expect.any(String) } })
    expect(await read()).toMatchObject({ restricted: null, helpsTeam: true })
    const lists = await home()
    expect([listed(lists), lists.helpsTeam?.id, lists.otherTeam]).toEqual([true, A.teamA, 0])
    expect(await admin('SELECT id FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])).toEqual([])
    expect(await admin<Json>(`SELECT after FROM "AuditLog" WHERE action = 'production.baskets.helpTeam'`)).toEqual([{ after: expect.objectContaining({ helpTeamId: A.teamA }) }])
  })

  it('the newest word of the day counts, whichever session is newer: another device signed in later does not bring the team back', async () => {
    // A tablet, signed in after the phone, where they had said the same team before.
    const [tablet, session] = [newId(), newId()]
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Second tablet', 'TABLET', 'ACTIVE', now())`, [tablet, A.tenant, A.companyA, A.siteA1])
    await admin(
      `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "helpTeamId", "helpDay", "helpSaidAt")
       SELECT $1, "tenantId", "siteId", $2, "workerId", $3, now() + interval '1 minute', now() + interval '1 minute', "idleExpiresAt" + interval '1 hour', "endsAt" + interval '1 hour', "helpTeamId", "helpDay", "helpSaidAt" - interval '1 minute' FROM "FloorSession" WHERE id = $4`,
      [session, tablet, randomBytes(32).toString('hex'), A.phoneSession],
    )
    const key = eventId()
    expect((await call('worker', 'POST', '/production/baskets/help-team/stop', { clientEventId: key }, key)).statusCode).toBe(200)
    expect((await read()).restricted).toBe('OTHER_TEAM')
    await admin('DELETE FROM "FloorSession" WHERE id = $1', [session]).catch(() => replica('DELETE FROM "FloorSession" WHERE id = $1', [session]))
    expect((await helps()).statusCode).toBe(200)
  })

  it('a restricted order stays shut for who only helps', async () => {
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
    try {
      expect((await read()).restricted).toBe('RESTRICTED')
      expect(refusalOf((await helps()).json())).toBe('refusal/RESTRICTED')
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
    }
  })

  it('it is the word of one day: said yesterday, it is over', async () => {
    await admin('UPDATE "FloorSession" SET "helpDay" = "helpDay" - 1 WHERE id = $1', [A.phoneSession])
    expect((await read()).restricted).toBe('OTHER_TEAM')
    await admin('UPDATE "FloorSession" SET "helpDay" = "helpDay" + 1 WHERE id = $1', [A.phoneSession])
    expect((await read()).restricted).toBeNull()
  })

  it('"Stop helping": the baskets are the other team’s again; the database keeps no team without its day', async () => {
    const key = eventId()
    const stopped = await call('worker', 'POST', '/production/baskets/help-team/stop', { clientEventId: key }, key)
    expect(stopped.statusCode, stopped.body).toBe(200)
    expect(await read()).toMatchObject({ restricted: 'OTHER_TEAM', helpsTeam: false })
    expect(await home()).toMatchObject({ helpsTeam: null })
    await expect(admin('UPDATE "FloorSession" SET "helpTeamId" = $2, "helpDay" = NULL WHERE id = $1', [A.phoneSession, A.teamA])).rejects.toThrow(/FloorSession_help_team/)
  })

  it('the own team, another department and another site are refused as the take is', async () => {
    await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, otherDepartment])
    try {
      expect(refusalOf((await helps()).json())).toBe('refusal/OTHER_DEPARTMENT')
    } finally {
      await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, basketDepartment])
    }
    const key = eventId()
    expect((await call('otherSite', 'POST', `/production/baskets/${A.bundle1}/help-team`, { clientEventId: key }, key)).statusCode).toBe(404)
  })
})

describe('POST /production/baskets/:bundleId/help-take — the take', () => {
  const key = `help-${run}-first`

  it('one take: given (the basket opens for them), ONE logged line, the history says HELPED_OTHER_TEAM', async () => {
    const response = await take('worker', key)
    expect(response.statusCode, response.body).toBe(201)
    const answer = response.json()
    expect(answer).toEqual({ bundleId: A.bundle1, code: expect.any(String), already: false })
    // Walls: no price, no customer name, no person id in the floor's answer.
    expect(response.body).not.toMatch(PRICE_KEY)
    expect(response.body).not.toMatch(CUSTOMER_NAME)
    expect(response.body).not.toContain(A.operator)

    const rows = await admin<{ workerId: string; bundleIds: string[]; note: string }>('SELECT "workerId"::text AS "workerId", "bundleIds"::text[] AS "bundleIds", note FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])
    expect(rows).toEqual([{ workerId: A.operator, bundleIds: [A.bundle1], note: HELP_TAKE_NOTE }])
    const logged = await admin<{ recordType: string; after: Json }>('SELECT "recordType", after FROM "AuditLog" WHERE action = $1 ORDER BY "recordType"', [HELP_TAKE_ACTION])
    expect(logged.map((row) => row.recordType)).toEqual(['DispatchAssignment', 'SalesOrder'])
    for (const row of logged) {
      expect(row.after).toMatchObject({ bundleId: A.bundle1, help: true, teamId: A.teamA, helperTeamId: A.teamB })
      expect(JSON.stringify(row.after)).not.toMatch(PRICE_KEY)
    }

    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.restricted).toBeNull()
    expect((read.history as Json[]).filter((line) => line.what === 'HELPED_OTHER_TEAM')).toEqual([expect.objectContaining({ who: expect.objectContaining({ face: 'YOU' }) })])

    // S5 N26: who had which basket — ONE history row, written by the floor in the take's command: taken to help, to the operator, by
    // the operator on their phone, the basket's team (L1-A, not the helper's), the step's department, the order, the customer.
    const assignment = (await admin<{ id: string }>('SELECT id::text AS id FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE]))[0]!.id
    const track = await admin(
      `SELECT act::text AS act, "bundleId"::text AS basket, "salesOrderId"::text AS "order", "teamId"::text AS team, "departmentId"::text AS department, "workerId"::text AS "to", "byWorkerId"::text AS "by", "byUserId"::text AS "byUser", "deviceId"::text AS device, "sourceType", "sourceId"::text AS source, "partyId" IS NOT NULL AS "hasCustomer" FROM "BasketTrack" WHERE "bundleId" = $1`,
      [A.bundle1],
    )
    expect(track).toEqual([{ act: 'HELP_TAKEN', basket: A.bundle1, order: orderId, team: A.teamA, department: basketDepartment, to: A.operator, by: A.operator, byUser: null, device: A.phone, sourceType: 'DispatchAssignment', source: assignment, hasCustomer: true }])
  })

  it('the same key answers the first take; a new key writes nothing new (`already`): logged once', async () => {
    const again = await take('worker', key)
    expect(again.statusCode, again.body).toBe(200)
    expect(again.json()).toMatchObject({ bundleId: A.bundle1, already: false })
    const second = await take('worker')
    expect(second.statusCode, second.body).toBe(201)
    expect(second.json()).toMatchObject({ bundleId: A.bundle1, already: true })
    expect(await admin('SELECT id FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])).toHaveLength(1)
    expect(await admin(`SELECT id FROM "AuditLog" WHERE action = $1 AND "recordType" = 'SalesOrder'`, [HELP_TAKE_ACTION])).toHaveLength(1)
    // S5 N26: nothing new taken, nothing new in the history.
    expect(await admin(`SELECT id FROM "BasketTrack" WHERE "bundleId" = $1 AND act = 'HELP_TAKEN'`, [A.bundle1])).toHaveLength(1)
  })

  it('the team leader reads the history line as a department (never a name)', async () => {
    const read = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    const line = (read.history as Json[]).find((one) => one.what === 'HELPED_OTHER_TEAM')
    expect(line?.who.face).toBe('DEPARTMENT')
    expect(JSON.stringify(read)).not.toMatch(CUSTOMER_NAME)
  })
})

describe('owr-s5-6 step 4 (F4, F5) — the chips the reads carry: Photos n, Restricted, On hold', () => {
  it('Photos n: a photo the Photo button sent about the basket counts on its read (a number only, no file id)', async () => {
    const before = (await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).basket.photos as number
    const photo = madeUpJpeg(`made-up basket photo ${run}`)
    const sha256 = createHash('sha256').update(photo).digest('hex')
    const announced = await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}/files`, { originalName: 'basket.jpg', contentType: 'image/jpeg', sizeBytes: photo.length, sha256 }, 201)
    const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: photo })
    expect(sent.statusCode, sent.body).toBeLessThan(300)
    await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}/files/${announced.file.id}/complete`)
    const note = await call('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}`, { clientEventId: eventId(), tileCode: 'OTHER', fileIds: [announced.file.id], bundleId: A.bundle1 })
    expect(note.statusCode, note.body).toBeLessThan(300)
    const after = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(after.basket.photos).toBe(before + 1)
    expect(JSON.stringify(after.basket)).not.toContain(announced.file.id)
    // owr-s5-24 step 1 (look S5-3 (5)): the note's words name the basket by its NAME ("Other (B-…)"), never its card code; it still counts.
    const code = after.basket.code as string
    const [message] = await admin<{ bodyText: string }>('SELECT "bodyText" FROM "Message" WHERE id = $1', [JSON.parse(note.body).messageId])
    expect(message!.bodyText).toBe(`Other (B-${code.split('-')[2]})`)
    expect(message!.bodyText).not.toContain(code)
  })

  it('Restricted: the head\'s chip for who may see it (the team leader, the worker it was given to); the rows carry it', async () => {
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)).basket.restricted).toBe(false)
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
    try {
      const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
      expect(lead).toMatchObject({ restricted: null, basket: { restricted: true } })
      // The worker took it (given by name): it opens for them, with the chip.
      const worker = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(worker).toMatchObject({ restricted: null, basket: { restricted: true } })
      const team = await ok('lead', 'GET', '/production/baskets/team')
      const row = (team.orders as Json[]).flatMap((order) => order.baskets as Json[]).find((one) => one.bundleId === A.bundle1)
      expect(row).toMatchObject({ restricted: true, onHold: false })
      const home = await ok('worker', 'GET', '/production/baskets/home')
      expect((home.here as Json[]).find((one) => one.bundleId === A.bundle1)).toMatchObject({ restricted: true })
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [orderId])
    }
  })

  it('On hold: a held work order\'s basket stays in the lists with `onHold` (ONE chip in the place of the state) and still cannot be worked', async () => {
    await replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: leather check', "heldAt" = now() WHERE id = $1`, [A.wo1])
    try {
      const home = await ok('worker', 'GET', '/production/baskets/home')
      expect((home.here as Json[]).find((one) => one.bundleId === A.bundle1)).toMatchObject({ onHold: true })
      const team = await ok('lead', 'GET', '/production/baskets/team')
      const row = (team.orders as Json[]).flatMap((order) => order.baskets as Json[]).find((one) => one.bundleId === A.bundle1)
      expect(row).toMatchObject({ onHold: true })
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read.hold).toMatchObject({ kind: 'HOLD' })
      expect(read.can.start).toBe(false)
    } finally {
      await replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])
    }
  })
})

// owr-s5-f3 (look18 N2; P fsteps.js:145 whoHas; the lead 12-03 (a)): the operator (team "Helpers B") took and works bundle 1 of team
// L1-A's order. For Helpers B's leader the operator is not "Free": `elsewhere`, and bundle 1 is never named (no code, no id). Helpers B
// gets a leader for this block only: A1's team leader's lead row moves to it and back (the last block of the file).
describe('owr-s5-f3 — Who has what: a team member at work on ANOTHER team\'s basket', () => {
  it('free before the Start; after it `elsewhere`, no basket of theirs, and nothing of bundle 1 in the answer', async () => {
    const [lead] = await admin<{ employeeId: string }>('SELECT "employeeId"::text AS "employeeId" FROM "Worker" WHERE id = $1', [A.lead])
    const moved = await admin<{ id: string }>(`SELECT id::text AS id FROM "TeamMember" WHERE "employeeId" = $1 AND "isLead" AND "teamId" = $2`, [lead!.employeeId, A.teamA])
    expect(moved.length, "A1's team leader leads L1-A (seed/_core.ts)").toBeGreaterThan(0)
    await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE id = ANY($1::uuid[])', [moved.map((row) => row.id), A.teamB])
    // Helpers B's own share of the order: another basket of WO-0001 (a team with no order reads no people at all).
    const [own] = await admin<{ id: string }>('SELECT id::text AS id FROM "Bundle" WHERE "workOrderId" = $1 AND id <> $2 AND status = \'ACTIVE\' ORDER BY code LIMIT 1', [A.wo1, A.bundle1])
    expect(own, 'WO-0001 has a second basket (seed/production.ts)').toBeDefined()
    const share = newId()
    const [order] = await admin<{ companyId: string; partyId: string }>('SELECT "companyId"::text AS "companyId", "partyId"::text AS "partyId" FROM "SalesOrder" WHERE id = $1', [orderId])
    await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge", "bundleIds") VALUES ($1, $2, $3, $4, $5, $6, $7, false, ARRAY[$8]::uuid[])`, [share, A.tenant, order!.companyId, order!.partyId, A.siteA1, orderId, A.teamB, own!.id])
    try {
      const personOf = (team: Json) => (team.people as Json[]).find((person) => person.key === A.operator)
      const before = await ok('lead', 'GET', '/production/baskets/team')
      expect(before.team?.id).toBe(A.teamB)
      expect(personOf(before)).toMatchObject({ holds: null, elsewhere: false })

      const here = (await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).place.operationId as string
      expect(here, 'bundle 1 stands at a step').toBeTruthy()
      const scanId = eventId()
      const started = await call('worker', 'POST', '/production/terminal/start', { clientScanId: scanId, bundleId: A.bundle1, workOrderOperationId: here }, scanId)
      expect(started.statusCode, started.body).toBe(201)

      const response = await call('lead', 'GET', '/production/baskets/team')
      expect(response.statusCode, response.body).toBe(200)
      const after = response.json()
      expect(personOf(after)).toMatchObject({ holds: null, elsewhere: true })
      // The other team's basket stays its own: neither its id nor its card code reaches Helpers B's leader.
      const [bundle] = await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [A.bundle1])
      expect(response.body).not.toContain(A.bundle1)
      expect(response.body).not.toContain(bundle!.code)
      expect(response.body).not.toMatch(CUSTOMER_NAME)
    } finally {
      await replica('DELETE FROM "OrderTeam" WHERE id = $1', [share])
      await replica('UPDATE "TeamMember" SET "teamId" = $2 WHERE id = ANY($1::uuid[])', [moved.map((row) => row.id), A.teamA])
    }
  })
})

// owr-s5-ov-c1 (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C47, a BUG): "Help: take it" refused on a mere skill WARNING — it passed
// no reason to THE person check (`checkPerson(…, null, …)`) and offered no reason field. It takes the worker's reason now, as Give to…
// does, kept on the assignment (overrideReason, overrideById) and in its audit row. KEEP: a hold (the site's STRICT rule) is refused
// whatever the reason (an authorisation is a machine's: a help-take names no station, so none arises here).
describe('owr-s5-ov-c1 (C47) — Help: take it on a skill warning takes a reason, as Give to… does', () => {
  const codes = `C47-${run}`
  const takeWith = (overrideReason?: string) => {
    const key = eventId()
    return call('worker', 'POST', `/production/baskets/${A.bundle1}/help-take`, { clientEventId: key, ...(overrideReason ? { overrideReason } : {}) }, key)
  }

  beforeAll(async () => {
    // From no take again: the earlier describes' take goes (the owner, triggers off: the test's own fact, not the app's).
    await replica('DELETE FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])
    // A made-up skill on every operation of WO-0001, which the operator does not hold: at the site's default WARN rule, a warning.
    await replica(
      `INSERT INTO "Skill" (id, "tenantId", code, name, kind, "operationId")
       SELECT gen_random_uuid(), $1, $2 || '-' || row_number() OVER (), 'Made-up stitching skill', 'OPERATION', ops.op
         FROM (SELECT DISTINCT COALESCE(ro."operationId", w."operationId") AS op FROM "WorkOrderOperation" w
                 LEFT JOIN "RoutingOperation" ro ON ro."tenantId" = w."tenantId" AND ro."revisionId" = w."styleRevisionId" AND ro.seq = w."routingSeq"
                WHERE w."workOrderId" = $3) ops
        WHERE ops.op IS NOT NULL`,
      [A.tenant, codes, A.wo1],
    )
  })

  afterAll(async () => {
    await replica('DELETE FROM "Skill" WHERE code LIKE $1', [`${codes}-%`])
  })

  it('without a reason: 409 OVERRIDE_REASON_NEEDED (the phone asks it), nothing written', async () => {
    const response = await takeWith()
    expect(response.statusCode, response.body).toBe(409)
    expect(refusalOf(response.json())).toBe('refusal/OVERRIDE_REASON_NEEDED')
    expect(await admin('SELECT id FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])).toEqual([])
  })

  it('KEEP: at a STRICT site the missing skill holds it, whatever the reason', async () => {
    await replica(`UPDATE "ProductionSettings" SET "qualificationRule" = 'STRICT' WHERE id = $1`, [A.siteA1])
    try {
      const response = await takeWith('The team is short today.')
      expect(response.statusCode, response.body).toBe(409)
      expect(refusalOf(response.json())).toBe('refusal/NOT_QUALIFIED')
    } finally {
      await replica(`UPDATE "ProductionSettings" SET "qualificationRule" = 'WARN' WHERE id = $1`, [A.siteA1])
    }
    expect(await admin('SELECT id FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])).toEqual([])
  })

  it('with a reason: given; the reason stays on the assignment with who decided (the worker), and in its audit row with the codes', async () => {
    const response = await takeWith('The team is short today.')
    expect(response.statusCode, response.body).toBe(201)
    expect(response.json()).toMatchObject({ bundleId: A.bundle1, already: false })
    const rows = await admin<{ id: string; overrideReason: string | null; overrideById: string | null }>('SELECT id::text AS id, "overrideReason", "overrideById"::text AS "overrideById" FROM "DispatchAssignment" WHERE note = $1', [HELP_TAKE_NOTE])
    expect(rows).toEqual([{ id: expect.any(String), overrideReason: 'The team is short today.', overrideById: A.operator }])
    const [logged] = await admin<{ reason: string | null; after: Json }>(`SELECT reason, after FROM "AuditLog" WHERE action = $1 AND "recordType" = 'DispatchAssignment' AND "recordId" = $2`, [HELP_TAKE_ACTION, rows[0]!.id])
    expect(logged).toMatchObject({ reason: 'The team is short today.', after: { help: true, override: { codes: expect.arrayContaining([expect.any(String)]) } } })
    // The order's log line carries no reason (the office's log, never a person's words about their skills).
    const [line] = await admin<{ reason: string | null }>(`SELECT reason FROM "AuditLog" WHERE action = $1 AND "recordType" = 'SalesOrder' ORDER BY at DESC LIMIT 1`, [HELP_TAKE_ACTION])
    expect(line?.reason ?? null).toBeNull()
  })
})
