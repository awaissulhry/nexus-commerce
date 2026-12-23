import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * Production › Now on the local stack with the app's real routes (a throwaway PostgreSQL 17 from the migrations: the runtime logins,
 * row-level security and every guard are real) and the factory-db seeds (plant A1, WO-0001 of customer P1 with two baskets). Every name is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/now`.
 *
 *   the list       one row for the order, why it waits and the one next act, and the same row as the facts change: nobody has it, the floor
 *                  asks, on hold, late
 *   the walls      another customer's order is not there; no money for anybody; no worker's name while the site shows none; no call for a
 *                  reader who may not read calls; a floor device never
 *   who has what   every person with what they have, and what nobody has, only where the names are shown
 *   the acts       "Do this first" set and taken off (the phone's own mark); a solved call opened again; a card for Sales
 */

let h: Harness
let app: FastifyInstance

const ns = 'production-now'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  p1: idOf('party:P1'),
  p2: idOf('party:P2'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  tablet: newId(),
  sales: newId(),
}

/** The role as every factory gets it: the production manager, nobody more. */
const MANAGER = ROLE_TEMPLATES.find((role) => role.key === 'production_manager')!
const office = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties }] })
const floorAt = (actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'floor', tenantId: A.tenant, actorId, siteId: A.siteA1, deviceId: A.tablet, grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  manager: office(MANAGER.permissions),
  onlyP2: office(MANAGER.permissions, [A.p2]),
  noCalls: office(['workorders.view']),
  sales: office(['workorders.view', 'orders.view', 'orders.manage']),
  lead: floorAt(A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.calls.answer', 'production.calls.view']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await admin('BEGIN')
  try {
    await admin("SET LOCAL session_replication_role = 'replica'")
    await admin(sql, values)
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
}
/** The app's own day (the harness clock stands still on another one). */
const today = () => businessDate(new Date())
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `now-${run}-${String(++keys).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const pathsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(pathsOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...pathsOf(item)]) : [])
const MONEY = /price|amount|cost|money|currency|margin|total/i

let orderId = ''
const rowOf = (answer: Json, id = orderId): Json => (answer.rows as Json[]).find((row) => row.orderId === id)!
const read = (session = 'manager') => ok(session, 'GET', '/production/now')

beforeAll(async () => {
  h = await startHarness('production_now')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Made-up tablet', 'TABLET', 'ACTIVE', now())`, [A.tablet, A.tenant, A.companyA, A.siteA1])
  const [found] = await admin<{ id: string }>(`SELECT o.id::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`, [A.bundle1])
  orderId = found!.id
  // The seeds leave calls and warnings behind; the cases below make their own.
  await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE status IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "tenantId" = $1`, [A.tenant])
  await replica(`UPDATE "FloorLateWarning" SET state = 'KEPT', "answeredAt" = now() - interval '60 days', "answeredById" = $2 WHERE state = 'OPEN' AND "tenantId" = $1`, [A.tenant, newId()])
  await replica(`DELETE FROM "DispatchAssignment" WHERE "tenantId" = $1`, [A.tenant])
  await replica(`UPDATE "SalesOrder" SET "promiseDate" = current_date + 20 WHERE id = $1`, [orderId])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the list', () => {
  it('one row for the order: its baskets with their own route, the departments, and an act the server takes', async () => {
    const answer = await read()
    const row = rowOf(answer)
    expect(row).toMatchObject({ kind: 'ORDER', late: null, group: expect.any(String) })
    expect((row.baskets as Json[]).map((basket) => basket.bundleId)).toEqual(expect.arrayContaining([A.bundle1, A.bundle2]))
    for (const basket of row.baskets as Json[]) expect((basket.route as Json[]).length).toBeGreaterThan(0)
    expect((answer.departments as Json[]).reduce((sum, entry) => sum + entry.baskets, 0)).toBeGreaterThan(0)
    // Fewer than ten finished baskets: the page says nothing of how long the work takes.
    for (const entry of answer.departments as Json[]) expect(entry.work).toBeNull()
    expect(answer.holdReasons.order.length).toBeGreaterThan(0)
    expect(answer.holdReasons.basket.length).toBeGreaterThan(0)
  })

  it('work released by hand, with no print and no basket: the order still waits for its print, as its own page says', async () => {
    const bundles = await admin<{ id: string; workOrderId: string }>(`SELECT b.id::text AS id, b."workOrderId"::text AS "workOrderId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 AND b.status = 'ACTIVE'`, [orderId])
    const [order] = await admin<{ status: string }>(`SELECT status::text AS status FROM "SalesOrder" WHERE id = $1`, [orderId])
    const prints = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OrderPrint" WHERE "salesOrderId" = $1`, [orderId])
    expect(prints[0]!.n).toBe(0)
    await replica(`UPDATE "SalesOrder" SET status = 'CONFIRMED' WHERE id = $1`, [orderId])
    try {
      // Its baskets are there: the work goes on, whatever printed them.
      expect(rowOf(await read()).reason).not.toBe('TO_START')
      await replica(`UPDATE "Bundle" SET status = 'VOID' WHERE id = ANY($1::uuid[])`, [bundles.map((row) => row.id)])
      const row = rowOf(await read())
      expect(row).toMatchObject({ reason: 'TO_START', act: 'START', group: 'DO', oneFirst: true, leftOut: 0 })
      expect((row.workOrders as Json[]).length).toBeGreaterThan(0)
    } finally {
      await replica(`UPDATE "Bundle" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [bundles.map((row) => row.id)])
      await replica(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [orderId, order!.status])
    }
  })

  it('late by the promised day, as every other page says it', async () => {
    await replica(`UPDATE "SalesOrder" SET "promiseDate" = $2 WHERE id = $1`, [orderId, plusDays(today(), -4)])
    try {
      const row = rowOf(await read())
      expect(row.late).toEqual({ why: 'DAY_OVER', days: 4 })
      expect(row.filters).toContain('LATE')
      expect((await read()).rows[0].orderId).toBe(orderId)
    } finally {
      await replica(`UPDATE "SalesOrder" SET "promiseDate" = current_date + 20 WHERE id = $1`, [orderId])
    }
  })

  it('on hold, with the hold to let go; then it goes on', async () => {
    const [work] = await admin<{ version: number }>('SELECT version FROM "WorkOrder" WHERE id = $1', [A.wo1])
    const reason = (await read()).holdReasons.order.find((entry: Json) => !entry.needsNote).code
    const placed = await ok('manager', 'POST', '/production/work-orders/holds', { workOrderIds: [A.wo1], reasonCode: reason, versions: { [A.wo1]: work!.version } }, 201)
    const row = rowOf(await read())
    expect(row).toMatchObject({ reason: 'HOLD', act: 'LET_GO' })
    expect(row.holds).toEqual([expect.objectContaining({ holdId: placed.holds[0].id, kind: 'PRODUCTION', workOrderId: A.wo1 })])
    await ok('manager', 'POST', '/production/work-orders/holds/lift', { holds: [{ workOrderId: A.wo1, holdId: row.holds[0].holdId, version: row.holds[0].version }], reason: 'Taken back' })
    expect(rowOf(await read()).reason).not.toBe('HOLD')
  })
})

describe('the walls', () => {
  it('another customer’s order, basket and call are not there; no money for anybody', async () => {
    const all = await read()
    const theirs = await read('onlyP2')
    expect(JSON.stringify(theirs)).not.toContain(orderId)
    expect(JSON.stringify(theirs)).not.toContain(A.bundle1)
    for (const session of ['manager', 'onlyP2', 'sales']) expect(pathsOf(await read(session)).filter((path) => MONEY.test(path))).toEqual([])
    expect(all.rows.length).toBeGreaterThan(theirs.rows.length)
  })

  it('a site that shows no names names no worker: no people, somebody works on it', async () => {
    const answer = await read()
    expect(answer.people).toBeNull()
    for (const row of answer.rows as Json[]) for (const basket of row.baskets as Json[]) expect(basket.worker).toBeNull()
    // Only the team leader gives a basket out there: where nobody has one, nothing is asked of the office.
    for (const row of (answer.rows as Json[]).filter((one) => one.reason === 'NOBODY')) expect(row).toMatchObject({ act: 'LOOK', group: 'WELL' })
  })

  it('a floor device never reads it; a person without the work orders neither', async () => {
    expect((await call('lead', 'GET', '/production/now')).statusCode).toBe(403)
    SESSIONS.nobody = office(['orders.view'])
    expect((await call('nobody', 'GET', '/production/now')).statusCode).toBe(403)
  })
})

/** The site's legal gate for names, open only inside `work`. */
async function withNames(work: () => Promise<void>): Promise<void> {
  const [notice] = await admin<{ id: string }>(`SELECT id FROM "PrivacyNotice" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'WORKER_FLOOR' AND status = 'PUBLISHED' LIMIT 1`, [A.tenant, A.companyA])
  const [dpia] = await admin<{ id: string }>(`SELECT id FROM "PrivacyDpia" WHERE "tenantId" = $1 AND "companyId" = $2 AND status = 'STORED' LIMIT 1`, [A.tenant, A.companyA])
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

describe('who has what, of every team at once', () => {
  const teams = (session = 'manager') => ok(session, 'GET', `/production/now/teams?siteId=${A.siteA1}`)

  it('with the names shown: each person with what they have; a given basket leaves the waiting ones; no figure of a person, no money', async () => {
    await withNames(async () => {
      const before = await teams()
      expect(before.named).toBe(true)
      const waiting = before.waiting as Json[]
      expect(waiting.length).toBeGreaterThan(0)
      const operator = (before.people as Json[]).find((person) => person.workerId === A.operator)!
      expect(operator).toBeDefined()
      const basket = waiting[0]!
      const given = await ok('manager', 'POST', '/production/dispatch/give', { gives: [{ workerId: A.operator, bundleIds: [basket.bundleId] }], override: { reason: 'Made up for the test', codes: ['NOT_QUALIFIED', 'OVERRIDE_REASON_NEEDED'] } }, 201)
      const after = await teams()
      expect((after.waiting as Json[]).map((one) => one.bundleId)).not.toContain(basket.bundleId)
      const now = (after.people as Json[]).find((person) => person.workerId === A.operator)!
      expect(now.free).toBe(false)
      expect([...now.given, ...now.works].map((one: Json) => one.bundleId)).toContain(basket.bundleId)
      for (const person of after.people as Json[]) expect(Object.values(person).filter((value) => typeof value === 'number')).toEqual([])
      expect(pathsOf(after).filter((path) => MONEY.test(path))).toEqual([])
      // The page Now names the same people for who gives work out, and nobody for who only reads the page.
      expect(((await read()).people as Json[]).some((person) => person.workerId === A.operator)).toBe(true)
      expect((await read('noCalls')).people).toBeNull()
      await ok('manager', 'POST', `/production/dispatch/give-groups/${given.groupId}/undo`)
      expect(((await teams()).waiting as Json[]).map((one) => one.bundleId)).toContain(basket.bundleId)
    })
  })

  it('WALLS: no names, nothing told; another customer’s baskets are not there; no right to see who has what, a floor device, another site: refused', async () => {
    expect(await teams()).toMatchObject({ named: false, people: [], waiting: [] })
    await withNames(async () => {
      const theirs = await teams('onlyP2')
      expect(JSON.stringify(theirs)).not.toContain(A.bundle1)
      expect(JSON.stringify(theirs)).not.toContain(A.bundle2)
    })
    expect((await call('sales', 'GET', `/production/now/teams?siteId=${A.siteA1}`)).statusCode).toBe(403)
    expect((await call('lead', 'GET', `/production/now/teams?siteId=${A.siteA1}`)).statusCode).toBe(403)
    expect((await call('manager', 'GET', `/production/now/teams?siteId=${newId()}`)).statusCode).toBe(404)
  })

  it('"Ask for a new team…": a card due today for a person who may make one, never for the asker; its Undo is the task’s', async () => {
    const asked = await ok('manager', 'POST', '/production/now/ask-team', { siteId: A.siteA1, title: 'Please make a new team' }, 201)
    const [task] = await admin(`SELECT "dueDate"::text AS due, "companyId"::text AS company, "assigneeId"::text AS who FROM "Task" WHERE id = $1`, [asked.task.id])
    expect(task).toMatchObject({ due: today(), company: A.companyA })
    expect(task!.who === null).toBe(asked.asked === null)
    await ok('manager', 'POST', `/tasks/${asked.task.id}/status`, { version: asked.task.version, status: 'CANCELLED' })
  })
})

describe('"Do this first" from the office', () => {
  it('sets the phone’s own mark once, says what changed, and takes it off again; another customer’s person: not found', async () => {
    expect((await ok('manager', 'POST', '/production/now/first', { bundleIds: [A.bundle1, A.bundle2], on: true })).changed.sort()).toEqual([A.bundle1, A.bundle2].sort())
    expect((await ok('manager', 'POST', '/production/now/first', { bundleIds: [A.bundle1], on: true })).changed).toEqual([])
    expect((rowOf(await read()).baskets as Json[]).filter((basket) => basket.first).map((basket) => basket.bundleId).sort()).toEqual([A.bundle1, A.bundle2].sort())
    expect((await call('onlyP2', 'POST', '/production/now/first', { bundleIds: [A.bundle1], on: false })).statusCode).toBe(404)
    expect((await ok('manager', 'POST', '/production/now/first', { bundleIds: [A.bundle1, A.bundle2], on: false })).changed.sort()).toEqual([A.bundle1, A.bundle2].sort())
    const rows = await admin(`SELECT "setByUserId" IS NOT NULL AS office, "deviceId", "clearedAt" IS NOT NULL AS cleared FROM "BasketFlag" WHERE "bundleId" = $1 AND "setByUserId" IS NOT NULL`, [A.bundle1])
    expect(rows).toEqual([{ office: true, deviceId: null, cleared: true }])
  })
})

describe('the floor asks, the office answers', () => {
  const send = async (): Promise<string> => {
    const [type] = await admin<{ id: string }>(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'MATERIAL' AND active LIMIT 1`, [A.siteA1])
    const [station] = await admin<{ id: string; line: string | null }>(`SELECT id::text AS id, "lineId"::text AS line FROM "Station" WHERE "siteId" = $1 AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [A.siteA1])
    const id = newId()
    await admin(`INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "lineId", "workOrderId", "bundleId", "sentAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() - interval '35 minutes', now())`, [id, A.tenant, A.siteA1, type!.id, station!.id, station!.line, A.wo1, A.bundle1])
    return id
  }

  it('a call stops the row first; solved, it is gone; opened again, it waits as before; a newer one refuses that', async () => {
    const callId = await send()
    const row = rowOf(await read())
    expect(row).toMatchObject({ reason: 'CALL', act: 'ANSWER' })
    expect(row.calls[0]).toMatchObject({ id: callId, bundleId: A.bundle1, code: 'MATERIAL', by: null })
    // Who may not read calls is not told of one.
    expect(rowOf(await read('noCalls')).calls).toEqual([])

    await ok('manager', 'POST', `/production/calls/${callId}/solve`, {})
    expect(rowOf(await read()).reason).not.toBe('CALL')
    expect((await call('onlyP2', 'POST', `/production/now/calls/${callId}/reopen`, {})).statusCode).toBe(404)
    expect((await call('lead', 'POST', `/production/now/calls/${callId}/reopen`, {})).statusCode).toBe(403)
    // A responder's "solved" had marked it seen: it was seen, and is not "sent" again.
    expect((await ok('manager', 'POST', `/production/now/calls/${callId}/reopen`, {})).call).toMatchObject({ id: callId, status: 'SEEN' })
    expect(rowOf(await read()).reason).toBe('CALL')
    expect((await call('manager', 'POST', `/production/now/calls/${callId}/reopen`, {})).statusCode).toBe(409)

    await ok('manager', 'POST', `/production/calls/${callId}/solve`, {})
    const newer = await send()
    const refused = await call('manager', 'POST', `/production/now/calls/${callId}/reopen`, {})
    expect(refused.statusCode).toBe(409)
    expect(refused.body).toContain('NEWER_CALL')
    await ok('manager', 'POST', `/production/calls/${newer}/cancel`, { reason: 'Made up for the test' })
    await expect(admin(`SELECT 1 FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.reopenCall'`, [callId])).resolves.toHaveLength(1)
  })

  it('a call that names no work has a row of its own, and the page still answers; solved, the row is gone', async () => {
    const [type] = await admin<{ id: string }>(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'MATERIAL' AND active LIMIT 1`, [A.siteA1])
    const [station] = await admin<{ id: string; line: string | null }>(`SELECT id::text AS id, "lineId"::text AS line FROM "Station" WHERE "siteId" = $1 AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [A.siteA1])
    const id = newId()
    await admin(`INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "lineId", "sentAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now())`, [id, A.tenant, A.siteA1, type!.id, station!.id, station!.line])
    const own = async (session?: string) => ((await read(session)).rows as Json[]).filter((row) => row.kind === 'CALL')
    const orders = ((await read('noCalls')).rows as Json[]).filter((row) => row.kind === 'ORDER').map((row) => row.key).sort()
    expect(await own()).toEqual([expect.objectContaining({ key: `call:${id}`, orderId: null, number: null, reason: 'CALL', act: 'ANSWER', baskets: [], firsts: [], others: 0, workOrders: [], calls: [expect.objectContaining({ id, bundleId: null })] })])
    // The orders stand beside it as before; who may not read calls is not told of one.
    expect(((await read()).rows as Json[]).filter((row) => row.kind === 'ORDER').map((row) => row.key).sort()).toEqual(orders)
    expect(await own('noCalls')).toEqual([])
    await ok('manager', 'POST', `/production/calls/${id}/solve`, {})
    expect(await own()).toEqual([])
  })

  it('"will be late": the production manager may not answer it (403) and asks Sales instead; Sales gets one card, due today', async () => {
    const warning = newId()
    await admin(`INSERT INTO "FloorLateWarning" (id, "tenantId", "siteId", "workOrderId", days, reason, "updatedAt") VALUES ($1, $2, $3, $4, 2, 'MATERIAL', now())`, [warning, A.tenant, A.siteA1, A.wo1])
    const row = rowOf(await read())
    expect(row).toMatchObject({ reason: 'FLOOR_SAYS', act: 'LATE', late: { why: 'FLOOR_SAYS', days: 2 } })
    expect((await call('manager', 'POST', `/production/baskets/late/${warning}/answer`, { state: 'KEPT' })).statusCode).toBe(403)

    // One made-up person of Sales, who answers for this customer.
    const [role] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Role" WHERE "tenantId" = $1 AND key = 'sales'`, [A.tenant])
    const [any] = await admin<{ columns: string }>(`SELECT string_agg(format('%I', column_name), ', ') AS columns FROM information_schema.columns WHERE table_name = 'User' AND column_name NOT IN ('id', 'email', 'displayName') AND is_generated = 'NEVER'`)
    await replica(`INSERT INTO "User" (id, email, "displayName", ${any!.columns}) SELECT $1, $2, 'Seed Sales', ${any!.columns} FROM "User" WHERE "tenantId" = $3 AND audience = 'OFFICE' AND status = 'ACTIVE' LIMIT 1`, [A.sales, `seed.sales.${run}@example.test`, A.tenant])
    await replica(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom", "updatedAt") VALUES ($1, $2, $3, $4, true, now() - interval '1 day', now())`, [newId(), A.tenant, A.sales, role!.id])
    const asked = await ok('manager', 'POST', `/production/now/orders/${orderId}/ask-sales`, { title: 'The floor says 2 days late: does the date hold?' }, 201)
    expect(asked.asked).toBe('Seed Sales')
    const [task] = await admin(`SELECT "assigneeId"::text AS who, "dueDate"::text AS due, "recordId"::text AS record FROM "Task" WHERE id = $1`, [asked.task.id])
    expect(task).toMatchObject({ who: A.sales, record: orderId })
    expect(String(task!.due)).toBe(today())
    expect((await call('onlyP2', 'POST', `/production/now/orders/${orderId}/ask-sales`, { title: 'Not theirs' })).statusCode).toBe(404)
    // The card taken back by who made it.
    await ok('manager', 'POST', `/tasks/${asked.task.id}/status`, { version: asked.task.version, status: 'CANCELLED' })

    expect((await ok('sales', 'POST', `/production/baskets/late/${warning}/answer`, { state: 'KEPT' })).late.state).toBe('KEPT')
    // Answered: the row goes well again, and the answer may still be changed.
    expect(rowOf(await read('sales')).lates).toEqual([expect.objectContaining({ id: warning, state: 'KEPT' })])
  })
})
