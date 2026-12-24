import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * "Save and use it" through the app's real routes on a throwaway PostgreSQL 17 (the runtime login, row-level security and every guard are
 * real), on the shipping seed: the product of SEED-SO-0002, in use, and made-up copies of that order. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/product/save-and-use`.
 *
 *   one press     the next version, with the changes in it, in use; the old one stays, not in use
 *   the orders    what is not printed yet prints the new version; what is in work keeps its own
 *   the way back  the old version is in use again, as a new number; nothing is deleted
 *   all or none   a refusal leaves the version in use as it was
 *   who           a designer starts a version, and the production manager gets a card; another customer's product is not there
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = 'save-and-use'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), siteA1: idOf('site:A1'), p1: idOf('party:P1'), p2: idOf('party:P2') }
const permissionsOf = (key: string): readonly Permission[] => ROLE_TEMPLATES.find((role) => role.key === key && role.audience === 'office')!.permissions
const office = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: [...permissions], companies: 'all', sites: 'all', parties }] })
const SESSIONS: Record<string, SessionContext> = {
  sales: office(permissionsOf('sales')),
  manager: office(permissionsOf('production_manager')),
  designer: office(permissionsOf('designer')),
  onlyP2: office(permissionsOf('production_manager'), [A.p2]),
  onlyP1: office(permissionsOf('production_manager'), [A.p1]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `su-${run}-${String(++keys).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = freshKey()) => app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const response = await call(session, method, url, payload, key)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function paths(session: string, url: string, payload: unknown, status = 409): Promise<string[]> {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return ((response.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path)
}

const v4 = (expression: string, salt: string): string => {
  const hash = `md5(${expression}::text || '${salt}')`
  return `(substr(${hash}, 1, 8) || '-' || substr(${hash}, 9, 4) || '-4' || substr(${hash}, 14, 3) || '-8' || substr(${hash}, 18, 3) || '-' || substr(${hash}, 21, 12))::uuid`
}
let sourceId = ''
let style = ''
let copies = 0
/** SEED-SO-0002 copied, confirmed, no work order yet, on the version in use, as a new order is. */
async function order(): Promise<string> {
  const number = `SO-USE-${run}-${++copies}`.toUpperCase()
  const salt = number.toLowerCase()
  await admin(`
    CREATE TEMP TABLE o AS SELECT * FROM "SalesOrder" WHERE id = '${sourceId}';
    CREATE TEMP TABLE l AS SELECT * FROM "SalesOrderLine" WHERE "orderId" = (SELECT id FROM o) AND "styleId" = '${style}';
    CREATE TEMP TABLE s AS SELECT * FROM "SalesOrderLineSize" WHERE "lineId" IN (SELECT id FROM l);
    UPDATE s SET id = ${v4('id', salt)}, "lineId" = ${v4('"lineId"', salt)};
    UPDATE l SET id = ${v4('id', salt)}, "orderId" = ${v4('"orderId"', salt)}, "quoteLineId" = NULL, "styleRevisionId" = (SELECT r.id FROM "StyleRevision" r WHERE r."styleId" = '${style}' AND r.status = 'RELEASED');
    UPDATE o SET id = ${v4('id', salt)}, number = '${number}', "quoteVersionId" = NULL, "customerRef" = '${number}-PO', "customerSeq" = NULL, status = 'CONFIRMED';
    INSERT INTO "SalesOrder" SELECT * FROM o;
    INSERT INTO "SalesOrderLine" SELECT * FROM l;
    INSERT INTO "SalesOrderLineSize" SELECT * FROM s;
    DROP TABLE o, l, s;`)
  return (await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [A.tenant, number]))[0]!.id
}
const lineVersions = async (id: string) => (await admin<{ v: string }>(`SELECT DISTINCT "styleRevisionId"::text AS v FROM "SalesOrderLine" WHERE "orderId" = $1`, [id])).map((row) => row.v)
const workVersions = async (id: string) => (await admin<{ v: string }>(`SELECT DISTINCT w."styleRevisionId"::text AS v FROM "WorkOrder" w JOIN "WorkOrderSize" c ON c."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1`, [id])).map((row) => row.v)
/** Printed and started, passing what may be passed (a material short in the seed's stock). */
async function print(id: string): Promise<void> {
  const url = `/production/orders/${id}/print-and-start`
  let body: Json = {}
  let made = await call('manager', 'POST', url, body)
  for (let tries = 0; made.statusCode === 409 && tries < 3; tries += 1) {
    const codes = [...new Set(((made.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!))]
    body = { materialReason: 'Made-up: it comes tomorrow', override: { reason: 'Made-up: go on', codes } }
    made = await call('manager', 'POST', url, body)
  }
  expect(made.statusCode, made.body).toBeLessThan(300)
}

const versions = () => admin<{ id: string; revision: number; status: string; version: number }>(`SELECT id::text AS id, revision, status::text AS status, version FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY revision`, [style])
const inUse = async () => (await versions()).find((row) => row.status === 'RELEASED')!
const url = (rest: string) => `/product/styles/${style}/${rest}`
const materialsOf = async (revisionId: string): Promise<Json[]> => ((await ok('manager', 'GET', url(`revisions/${revisionId}/bom`))).bom as Json).lines
const stepsOf = async (revisionId: string) => admin<{ id: string; seq: number; department: string | null; code: string }>(`SELECT o.id::text AS id, o.seq, o."departmentId"::text AS department, o.code FROM "RoutingOperation" o WHERE o."revisionId" = $1 ORDER BY o.seq`, [revisionId])
/** The route as the page sends it: every step with its department. */
const routeOf = async (revisionId: string): Promise<{ stepId?: string; departmentId: string }[]> => ((await ok('manager', 'GET', url(`revisions/${revisionId}/routing`))).routing.steps as Json[]).map((step) => ({ stepId: step.id, departmentId: step.department.id }))
const quantities = async (revisionId: string) => (await materialsOf(revisionId)).map((line) => [line.seq, line.item.code, line.qty, line.sizes])
/** A material with one amount for every size, and an amount that is not the one it has. */
async function oneAmount(revisionId: string): Promise<{ line: Json; qty: string }> {
  const line = (await materialsOf(revisionId)).find((one) => !one.sizeDependent)!
  return { line, qty: String(Number(line.qty) + 1) }
}
/** Nobody left a version started. */
const nothingStarted = async () => expect((await versions()).filter((row) => row.status === 'DRAFT')).toEqual([])

beforeAll(async () => {
  db = await migratedDatabase('save_and_use')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: ns })
  sourceId = (await seedShipping({ db: database, namespace: ns })).quality.production.salesOrderId
  style = (await admin<{ id: string }>(`SELECT l."styleId"::text AS id FROM "SalesOrderLine" l JOIN "StyleRevision" r ON r."styleId" = l."styleId" AND r.status = 'RELEASED' WHERE l."orderId" = $1 ORDER BY l.seq LIMIT 1`, [sourceId]))[0]!.id
  await force(`UPDATE "ProductionSettings" SET "basketsAtPrint" = true WHERE id = $1`, [A.siteA1])
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false })
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('one press', () => {
  it('makes the next version with the changes in it and puts it into use; the old one stays, not in use; a lost answer is one version', async () => {
    const old = await inUse()
    const { line, qty } = await oneAmount(old.id)
    const before = await quantities(old.id)
    const key = freshKey()
    const body = { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } }
    const answer = await ok('manager', 'POST', url('save-and-use'), body, 200, key)
    expect(answer).toMatchObject({ used: true, made: true, was: { id: old.id, revision: old.revision }, version: { revision: old.revision + 1 }, asked: null })
    expect((await ok('manager', 'POST', url('save-and-use'), body, 200, key)).version.id).toBe(answer.version.id)
    const now = await versions()
    expect(now.find((row) => row.id === old.id)!.status).toBe('OBSOLETE')
    expect(now.filter((row) => row.status === 'RELEASED').map((row) => row.id)).toEqual([answer.version.id])
    // Every other material came along as it was, and the old version did not change.
    expect(await quantities(answer.version.id)).toEqual(before.map((row) => (row[0] === line.seq ? [row[0], row[1], qty, row[3]] : row)))
    expect(await quantities(old.id)).toEqual(before)
    await nothingStarted()
  })

  it('the route: a department in, one out, another order; a material of the department that goes stays in the product', async () => {
    const old = await inUse()
    const route = await routeOf(old.id)
    expect(route.length).toBeGreaterThan(2)
    const middle = route[1]!
    const place = (await stepsOf(old.id))[1]!
    const { line } = await oneAmount(old.id)
    await force(`UPDATE "BomLine" SET "routingSeq" = $2 WHERE id = $1`, [line.id, place.seq])
    const [other] = await admin<{ id: string }>(`SELECT d.id::text AS id FROM "Department" d WHERE d."tenantId" = $1 AND d.status = 'ACTIVE' AND NOT (d.id::text = ANY($2)) AND EXISTS (SELECT 1 FROM "Operation" o WHERE o."departmentId" = d.id AND o."departmentDefault") AND (d."companyId" IS NULL OR d."companyId" = (SELECT s."companyId" FROM "Style" s WHERE s.id = $3)) ORDER BY d.number LIMIT 1`, [A.tenant, route.map((step) => step.departmentId), style])
    const next = [route[0]!, ...(other ? [{ departmentId: other.id }] : []), ...route.slice(2)]
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, route: next })
    expect((await routeOf(answer.version.id)).map((step) => step.departmentId)).toEqual(next.map((step) => step.departmentId))
    expect((await routeOf(old.id)).map((step) => step.departmentId)).toEqual(route.map((step) => step.departmentId))
    expect(next.map((step) => step.departmentId)).not.toContain(middle.departmentId)
    const same = (await materialsOf(answer.version.id)).find((one) => one.seq === line.seq)!
    expect(same).toMatchObject({ item: { id: line.item.id }, routingStep: null })
    await nothingStarted()
  })
})

describe('the orders', () => {
  it('not printed yet: it takes the new version and prints; in work: it keeps the one it was printed with', async () => {
    const old = await inUse()
    const printed = await order()
    await print(printed)
    const waits = await order()
    const before = await ok('manager', 'GET', url('who-gets-it'))
    expect(before.inWork.first.map((one: Json) => one.id)).toContain(printed)
    expect(before.next.first.map((one: Json) => one.id)).toContain(waits)
    expect(before.may).toEqual({ use: true, materials: true, route: true })
    const { line, qty } = await oneAmount(old.id)
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } })
    expect(answer.ordersMoved).toBeGreaterThanOrEqual(1)
    expect(await lineVersions(waits)).toEqual([answer.version.id])
    expect(await workVersions(printed)).toEqual([old.id])
    expect(await lineVersions(printed)).toEqual([old.id])
    await print(waits)
    expect(await workVersions(waits)).toEqual([answer.version.id])
  })
})

describe('the orders that do not take it by themselves', () => {
  const stayedOf = (answer: Json, id: string) => (answer.ordersStayed as Json[]).find((one) => one.id === id)
  /** One more material: what the customer sees. */
  async function another(old: Json): Promise<Json> {
    const { line } = await oneAmount(old.id)
    return { add: [{ itemId: line.item.id, qty: '1', uom: line.uom, placement: `Made-up ${freshKey()}` }] }
  }
  const approve = async (id: string): Promise<void> => {
    await force(
      `INSERT INTO "ApprovalRequest" ("id", "tenantId", "companyId", "recordType", "recordId", "partyId", "kind", "question", "dueAt", "status", "typedName", "answeredAt", "updatedAt")
       SELECT $2, "tenantId", "companyId", 'SalesOrder', id, "partyId", 'PROOF', 'Made-up: is the design right?', now(), 'APPROVED', 'Made-up person', now(), now() FROM "SalesOrder" WHERE id = $1`,
      [id, newId()],
    )
  }

  it('its first piece left before anything was printed: the rest still takes the change; printed and part shipped: left out and named', async () => {
    const old = await inUse()
    const firstLeft = await order()
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [firstLeft])
    const printed = await order()
    await force(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) SELECT $2, "tenantId", "companyId", "partyId", id, 'FIRST', '[]', '[]' FROM "SalesOrder" WHERE id = $1`, [printed, newId()])
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [printed])
    // Printed, and the print was taken back: it was not printed.
    const [back, taken] = [await order(), newId()]
    await force(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) SELECT $2, "tenantId", "companyId", "partyId", id, 'FIRST', '[]', '[]' FROM "SalesOrder" WHERE id = $1`, [back, taken])
    await force(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards, "takesBackId") SELECT $2, "tenantId", "companyId", "partyId", id, 'TAKEN_BACK', '[]', '[]', $3 FROM "SalesOrder" WHERE id = $1`, [back, newId(), taken])
    await force(`UPDATE "SalesOrder" SET status = 'PARTLY_SHIPPED' WHERE id = $1`, [back])
    const waits = await order()
    const { line, qty } = await oneAmount(old.id)
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } })
    expect(stayedOf(answer, printed)).toMatchObject({ why: 'SHIPPED', version: old.revision })
    expect(stayedOf(answer, firstLeft)).toBeUndefined()
    expect(await lineVersions(printed)).toEqual([old.id])
    expect(await lineVersions(firstLeft)).toEqual([answer.version.id])
    expect([stayedOf(answer, back), await lineVersions(back)]).toEqual([undefined, [answer.version.id]])
    expect(await lineVersions(waits)).toEqual([answer.version.id])
    // Nothing else of a line of a part-shipped order changes, and of a printed one not the version either.
    await expect(admin(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE "orderId" = $1`, [printed, answer.version.id])).rejects.toThrow(/its lines change only/)
    await expect(admin(`UPDATE "SalesOrderLine" SET "description" = 'Made-up' WHERE "orderId" = $1`, [firstLeft])).rejects.toThrow(/its lines change only/)
    await ok('manager', 'POST', url(`revisions/${old.id}/use-again`), {})
  })

  it('a prepared work order that is on hold never stops the save: its order keeps its version and says why; the hold lifted, it takes the new one', async () => {
    const old = await inUse()
    const [paused, waits] = [await order(), await order()]
    const [cell] = await admin<{ line: string; size: string }>(`SELECT s."lineId"::text AS line, s.size FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 AND s.quantity > 0 ORDER BY s.id LIMIT 1`, [paused])
    const { workOrder } = await ok('manager', 'POST', '/production/work-orders', { siteId: A.siteA1, lines: [{ salesOrderLineId: cell!.line, sizes: [{ size: cell!.size, quantity: 1 }] }] }, 201)
    await admin(`UPDATE "WorkOrder" SET status = 'ON_HOLD', "heldFromStatus" = 'DRAFT', "heldAt" = now(), "holdReason" = 'Made-up: the customer asked to wait' WHERE id = $1`, [workOrder.id])
    const { line, qty } = await oneAmount(old.id)
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } })
    expect(stayedOf(answer, paused)).toMatchObject({ why: 'HELD', version: old.revision })
    expect([await lineVersions(paused), await workVersions(paused), await lineVersions(waits)]).toEqual([[old.id], [old.id], [answer.version.id]])
    const take = () => ok('manager', 'POST', url('take-version'), { versionId: answer.version.id, orders: [paused] })
    expect((await take()).stayed).toMatchObject([{ id: paused, why: 'HELD' }])
    await admin(`UPDATE "WorkOrder" SET status = 'DRAFT', "heldFromStatus" = NULL, "heldAt" = NULL, "holdReason" = NULL WHERE id = $1`, [workOrder.id])
    expect((await take()).moved).toMatchObject([{ id: paused }])
    expect([await lineVersions(paused), await workVersions(paused)]).toEqual([[answer.version.id], [answer.version.id]])
  })

  it('a prepared work order that was left on a finished order never stops the save', async () => {
    const old = await inUse()
    const over = await order()
    const [cell] = await admin<{ line: string; size: string }>(`SELECT s."lineId"::text AS line, s.size FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 AND s.quantity > 0 LIMIT 1`, [over])
    const [site] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Site" WHERE code = 'A1' OR id = $1 LIMIT 1`, [A.siteA1])
    await ok('manager', 'POST', '/production/work-orders', { siteId: site!.id, lines: [{ salesOrderLineId: cell!.line, sizes: [{ size: cell!.size, quantity: 1 }] }] }, 201)
    await force(`UPDATE "SalesOrder" SET status = 'CLOSED' WHERE id = $1`, [over])
    const { line, qty } = await oneAmount(old.id)
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } })
    expect(stayedOf(answer, over)).toMatchObject({ why: 'OVER' })
    expect(await workVersions(over)).toEqual([old.id])
    await ok('manager', 'POST', url(`revisions/${old.id}/use-again`), {})
    await force(`UPDATE "WorkOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up' WHERE id IN (SELECT "workOrderId" FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1)`, [cell!.line])
  })

  it('the customer said yes to the design: a change they see leaves the order as it is, and says so; what only the factory sees goes along; a tick takes it', async () => {
    const old = await inUse()
    const approved = await order()
    await approve(approved)
    // An amount is the factory's.
    const { line, qty } = await oneAmount(old.id)
    const amount = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } })
    expect(await lineVersions(approved)).toEqual([amount.version.id])
    const now = await inUse()
    const body = { revisionId: now.id, version: now.version, materials: await another(now) }
    // Before the press: which orders take it, and which not.
    const look = await ok('manager', 'POST', url('save-and-use/look'), body)
    expect((look.orders as Json[]).find((one) => one.id === approved)).toMatchObject({ takes: false, why: 'YES', yesTo: old.revision })
    expect((await inUse()).id).toBe(now.id)
    const saved = await ok('manager', 'POST', url('save-and-use'), body)
    expect(stayedOf(saved, approved)).toMatchObject({ why: 'YES', yesTo: old.revision })
    expect(await lineVersions(approved)).toEqual([now.id])
    // Undo is the content they said yes to: it goes along by itself.
    const back = await ok('manager', 'POST', url(`revisions/${now.id}/use-again`), {})
    expect(await lineVersions(approved)).toEqual([back.version.id])
    // Ticked by a person: it takes it.
    const third = await inUse()
    const ticked = await ok('manager', 'POST', url('save-and-use'), { revisionId: third.id, version: third.version, materials: await another(third), orders: { take: [approved] } })
    expect(await lineVersions(approved)).toEqual([ticked.version.id])
  })

  it('a tick taken off: the order stays, and is there again at the next change, on whatever version it stands', async () => {
    const old = await inUse()
    const mine = await order()
    const { line, qty } = await oneAmount(old.id)
    const first = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] }, orders: { leave: [mine] } })
    expect(stayedOf(first, mine)).toMatchObject({ why: 'LEFT' })
    expect(await lineVersions(mine)).toEqual([old.id])
    const now = await inUse()
    const next = await oneAmount(now.id)
    const second = await ok('manager', 'POST', url('save-and-use'), { revisionId: now.id, version: now.version, materials: { change: [{ lineId: next.line.id, qty: next.qty }] } })
    expect(await lineVersions(mine)).toEqual([second.version.id])
  })

  it('printed, with pieces still to follow and a way of its own: left out and named', async () => {
    const old = await inUse()
    const mine = await order()
    await print(mine)
    const [line] = await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 LIMIT 1`, [mine])
    await force(`UPDATE "SalesOrderLine" SET quantity = quantity + 3 WHERE id = $1`, [line!.id])
    const route = newId()
    await force(`INSERT INTO "StyleRoute" ("id", "tenantId", "companyId", "styleId", "revisionId", "name", "kind", "seq", "updatedAt") SELECT $1, "tenantId", "companyId", id, $3, 'Made-up way', 'MODEL', 1, now() FROM "Style" WHERE id = $2`, [route, style, old.id])
    await force(`INSERT INTO "SalesOrderLineRoute" ("id", "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "styleRouteId", "pickedAt", "updatedAt") SELECT $2, "tenantId", "companyId", "partyId", "orderId", id, $3, now(), now() FROM "SalesOrderLine" WHERE id = $1`, [line!.id, newId(), route])
    const { line: material, qty } = await oneAmount(old.id)
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: material.id, qty }] } })
    expect(stayedOf(answer, mine)).toMatchObject({ why: 'PRINTED_ROUTE' })
    expect(await lineVersions(mine)).toEqual([old.id])
  })
})

describe('orders on an older version', () => {
  it('one that kept its version takes the one in use with one press, and goes back with another; a yes of the customer does not hold the person’s own press', async () => {
    const old = await inUse()
    const mine = await order()
    const { line, qty } = await oneAmount(old.id)
    const saved = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] }, orders: { leave: [mine] } })
    expect((await ok('manager', 'GET', url('who-gets-it'))).older).toContainEqual({ id: mine, number: expect.any(String), version: old.revision, yesTo: null, why: null, mayTake: true })
    const take = { versionId: saved.version.id, orders: [mine] }
    expect((await call('sales', 'POST', url('take-version'), take)).statusCode).toBe(403)
    const taken = await ok('manager', 'POST', url('take-version'), take)
    expect(taken).toMatchObject({ moved: [{ id: mine, from: old.id }], stayed: [] })
    expect(await lineVersions(mine)).toEqual([saved.version.id])
    await ok('manager', 'POST', url('take-version'), { versionId: old.id, orders: [mine] })
    expect(await lineVersions(mine)).toEqual([old.id])
    expect((await call('manager', 'POST', url('take-version'), { versionId: old.id, orders: [newId()] })).statusCode).toBe(404)
    // A draft that was thrown away was never in use: no order takes it.
    const [thrown] = await admin<{ id: string }>(`INSERT INTO "StyleRevision" (id, "tenantId", "styleId", revision, status, "createdAt", "updatedAt") SELECT $1, "tenantId", "styleId", 900, 'OBSOLETE', now(), now() FROM "StyleRevision" WHERE id = $2 RETURNING id::text`, [newId(), old.id])
    expect((await call('manager', 'POST', url('take-version'), { versionId: thrown!.id, orders: [mine] })).statusCode).toBe(404)
    await force(`DELETE FROM "StyleRevision" WHERE id = $1`, [thrown!.id])
  })

  it('one order takes it: the work prepared for another order is not touched, also of a customer the person may not see; prepared together, they go together', async () => {
    const old = await inUse()
    const [mine, other] = [await order(), await order()]
    const cellOf = async (id: string) => (await admin<{ line: string; size: string }>(`SELECT s."lineId"::text AS line, s.size FROM "SalesOrderLineSize" s JOIN "SalesOrderLine" l ON l.id = s."lineId" WHERE l."orderId" = $1 AND s.quantity > 1 ORDER BY l.seq, s.id LIMIT 1`, [id]))[0]!
    const [site] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Site" WHERE id = $1`, [A.siteA1])
    const prepare = async (...ids: string[]): Promise<string> => {
      const lines = []
      for (const [index, id] of ids.entries()) {
        const cell = await cellOf(id)
        // One work order has one line for each colour and size: the second order takes its next size.
        const [size] = index === 0 ? [cell.size] : (await admin<{ size: string }>(`SELECT size FROM "SalesOrderLineSize" WHERE "lineId" = $1 AND size <> $2 AND quantity > 0 ORDER BY id LIMIT 1`, [cell.line, (await cellOf(ids[0]!)).size])).map((row) => row.size)
        lines.push({ salesOrderLineId: cell.line, sizes: [{ size: size!, quantity: 1 }] })
      }
      return (await ok('manager', 'POST', '/production/work-orders', { siteId: site!.id, lines }, 201)).workOrder.id
    }
    const versionOf = async (workOrderId: string) => (await admin<{ v: string }>(`SELECT "styleRevisionId"::text AS v FROM "WorkOrder" WHERE id = $1`, [workOrderId]))[0]!.v
    const [work, othersWork] = [await prepare(mine), await prepare(other)]
    const { line, qty } = await oneAmount(old.id)
    const saved = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] }, orders: { leave: [mine, other] } })
    expect([await versionOf(work), await versionOf(othersWork)]).toEqual([old.id, old.id])

    // The other order is of another customer, whom this person may not see.
    await force(`UPDATE "SalesOrder" SET "partyId" = $2 WHERE id = $1`, [other, A.p2])
    await force(`UPDATE "SalesOrderLine" SET "partyId" = $2 WHERE "orderId" = $1`, [other, A.p2])
    const take = (versionId: string, orders: string[], session = 'onlyP1') => ok(session, 'POST', url('take-version'), { versionId, orders })
    expect(await take(saved.version.id, [mine])).toMatchObject({ moved: [{ id: mine }], stayed: [] })
    expect([await versionOf(work), await versionOf(othersWork), await lineVersions(other)]).toEqual([saved.version.id, old.id, [old.id]])
    expect((await call('onlyP1', 'POST', url('take-version'), { versionId: saved.version.id, orders: [other] })).statusCode).toBe(404)
    // Backwards the same: the one that goes back takes nobody with it.
    expect(await take(saved.version.id, [other], 'manager')).toMatchObject({ moved: [{ id: other }] })
    expect(await take(old.id, [mine])).toMatchObject({ moved: [{ id: mine }] })
    expect([await versionOf(work), await versionOf(othersWork), await lineVersions(other)]).toEqual([old.id, saved.version.id, [saved.version.id]])

    // One work order for two orders: neither goes alone, and the answer says why; named both, they go.
    const [third, fourth] = [await order(), await order()]
    for (const id of [third, fourth]) await force(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE "orderId" = $1`, [id, old.id])
    const both = await prepare(third, fourth)
    await force(`UPDATE "WorkOrder" SET "styleRevisionId" = $2 WHERE id = $1`, [both, old.id])
    expect(await take(saved.version.id, [third], 'manager')).toMatchObject({ moved: [], stayed: [{ id: third, why: 'TOGETHER' }] })
    expect([await versionOf(both), await lineVersions(third)]).toEqual([old.id, [old.id]])
    expect((await take(saved.version.id, [third, fourth], 'manager')).moved).toHaveLength(2)
    expect(await versionOf(both)).toBe(saved.version.id)
  })

  it('the full way of a product takes the orders along too, by the same rule', async () => {
    const old = await inUse()
    const mine = await order()
    const draft = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, use: false, materials: { change: [{ lineId: (await oneAmount(old.id)).line.id, qty: '3' }] } })
    const now = (await versions()).find((row) => row.id === draft.version.id)!
    const release = url(`revisions/${now.id}/release`)
    const asked = await call('manager', 'POST', release, { version: now.version })
    if (asked.statusCode === 409) await ok('manager', 'POST', release, { version: now.version, override: { reason: 'Made-up: go on', codes: [...new Set(((asked.json() as Json).error.issues as { path: string }[]).map((issue) => issue.path.split('/').at(-1)!))] } })
    expect(await lineVersions(mine)).toEqual([now.id])
  })

  it('an Undo never wipes out what somebody saved after it: it says who and when', async () => {
    const old = await inUse()
    const { line, qty } = await oneAmount(old.id)
    const first = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } })
    const next = await oneAmount(first.version.id)
    const second = await ok('manager', 'POST', url('save-and-use'), { revisionId: first.version.id, version: first.version.version, materials: { change: [{ lineId: next.line.id, qty: next.qty }] } })
    const undo = url(`revisions/${old.id}/use-again`)
    expect(await paths('manager', undo, { instead: first.version.id })).toEqual(['refusal/CHANGED_SINCE'])
    expect((await inUse()).id).toBe(second.version.id)
    await ok('manager', 'POST', undo, { instead: second.version.id })
  })
})

describe('what comes along', () => {
  it('a ready route brings its minutes, and what is still empty is said before the press', async () => {
    const old = await inUse()
    const route = await routeOf(old.id)
    const [other] = await admin<{ id: string }>(`SELECT d.id::text AS id FROM "Department" d WHERE d."tenantId" = $1 AND d.status = 'ACTIVE' AND NOT (d.id::text = ANY($2)) AND EXISTS (SELECT 1 FROM "Operation" o WHERE o."departmentId" = d.id AND o."departmentDefault") ORDER BY d.number LIMIT 1`, [A.tenant, route.map((step) => step.departmentId)])
    const added = other?.id ?? route[0]!.departmentId
    const body = { revisionId: old.id, version: old.version, route: [route[0]!, { departmentId: added, minutes: '12.5' }, ...route.slice(1)] }
    expect((await ok('manager', 'POST', url('save-and-use/look'), body)).empty).not.toContain('MATERIALS')
    const answer = await ok('manager', 'POST', url('save-and-use'), body)
    const steps = (await ok('manager', 'GET', url(`revisions/${answer.version.id}/routing`))).routing.steps as Json[]
    expect(Number(steps[1]!.standardMinutes)).toBe(12.5)
    const now = await inUse()
    await force(`UPDATE "RoutingOperation" SET "standardMinutes" = 0 WHERE "revisionId" = $1 AND seq = $2`, [now.id, steps[1]!.seq])
    const { line, qty } = await oneAmount(now.id)
    expect((await ok('manager', 'POST', url('save-and-use/look'), { revisionId: now.id, version: now.version, materials: { change: [{ lineId: line.id, qty }] } })).empty).toContain('MINUTES')
    await ok('manager', 'POST', url(`revisions/${old.id}/use-again`), {})
  })

  it('a factory that changes a product by a change order: the look still says who takes it, and that the press asks why', async () => {
    const waits = await order()
    await force(`INSERT INTO "ProductSettings" ("id", "tenantId", "editRuleConcept", "editRuleDevelopment", "editRuleSampling", "editRuleApproved", "editRuleInProduction", "editRulePhaseOut", "editRuleDiscontinued") VALUES ($1, $1, 'CHANGE_ORDER', 'CHANGE_ORDER', 'CHANGE_ORDER', 'CHANGE_ORDER', 'CHANGE_ORDER', 'CHANGE_ORDER', 'CHANGE_ORDER') ON CONFLICT (id) DO UPDATE SET "editRuleConcept" = 'CHANGE_ORDER', "editRuleDevelopment" = 'CHANGE_ORDER', "editRuleSampling" = 'CHANGE_ORDER', "editRuleApproved" = 'CHANGE_ORDER', "editRuleInProduction" = 'CHANGE_ORDER', "editRulePhaseOut" = 'CHANGE_ORDER', "editRuleDiscontinued" = 'CHANGE_ORDER'`, [A.tenant])
    try {
      const now = await inUse()
      const { line, qty } = await oneAmount(now.id)
      const body = { revisionId: now.id, version: now.version, materials: { change: [{ lineId: line.id, qty }] } }
      const before = (await versions()).length
      const look = await ok('manager', 'POST', url('save-and-use/look'), body)
      // In both languages, and by its code: the press asks it in one window with the rest.
      expect(look.stops).toEqual([{ code: 'NEEDS_CHANGE_ORDER', words: expect.stringMatching(/change order/i), said: { en: expect.stringContaining('a second person says yes'), it: expect.stringContaining('una seconda persona') }, asks: true }])
      expect((look.orders as Json[]).map((one) => one.id)).toContain(waits)
      expect(await versions()).toHaveLength(before)
      expect(await paths('manager', url('save-and-use'), body)).toEqual(['override/NEEDS_CHANGE_ORDER'])
    } finally {
      await force(`DELETE FROM "ProductSettings" WHERE id = $1`, [A.tenant])
    }
  })

  it('made to measure only: it goes into use without a size, and without a colour the look says what is missing', async () => {
    const [scale] = await admin<{ id: string }>(`SELECT "sizeScaleId"::text AS id FROM "Style" WHERE id = $1`, [style])
    const made = (await ok('manager', 'POST', '/product/styles', { code: `MTM-${run}`.toUpperCase(), name: 'Made-up measured suit', productType: 'JACKET', sizeScaleId: scale!.id, sizes: [], mtmAllowed: true, ppeCategory: 'NOT_PPE' }, 201)).style as Json
    const draft = (await ok('manager', 'POST', `/product/styles/${made.id}/revisions`, {}, 201)).revision as Json
    const [leather] = await admin<{ id: string; uom: string }>(`SELECT i.id::text AS id, i."consumptionUom"::text AS uom FROM "Item" i JOIN "BomLine" b ON b."itemId" = i.id WHERE b."revisionId" = $1 LIMIT 1`, [(await inUse()).id])
    const body = async () => ({ revisionId: draft.id, version: (await admin<{ version: number }>(`SELECT version FROM "StyleRevision" WHERE id = $1`, [draft.id]))[0]!.version, materials: { add: [{ itemId: leather!.id, qty: '2', uom: leather!.uom }] } })
    expect((await ok('manager', 'POST', `/product/styles/${made.id}/save-and-use/look`, await body())).stops).toContainEqual({ code: 'NO_ACTIVE_COLOURWAY', words: 'The style has no active colourway.', said: { en: 'It has no colour yet.', it: 'Non ha ancora un colore.' }, asks: false })
    await ok('manager', 'POST', `/product/styles/${made.id}/colourways`, { code: 'BLK', name: 'Black' }, 201)
    expect((await ok('manager', 'POST', `/product/styles/${made.id}/save-and-use/look`, await body())).stops).toEqual([])
    await ok('manager', 'POST', `/product/styles/${made.id}/save-and-use`, await body())
    expect((await admin<{ status: string; sizes: string[] }>(`SELECT status::text AS status, sizes FROM "Style" WHERE id = $1`, [made.id]))[0]).toEqual({ status: 'ACTIVE', sizes: [] })
    expect(await admin(`SELECT id FROM "Variant" WHERE "styleId" = $1`, [made.id])).toHaveLength(0)
    // In sizes: the first time it goes into use, each colour and size can be ordered at once; a SKU switched off stays off at the next one.
    const [base] = await admin<{ sizes: string[] }>(`SELECT sizes FROM "Style" WHERE id = $1`, [style])
    const sized = (await ok('manager', 'POST', '/product/styles', { code: `SZD-${run}`.toUpperCase(), name: 'Made-up jacket', productType: 'JACKET', sizeScaleId: scale!.id, sizes: base!.sizes, ppeCategory: 'NOT_PPE', colourways: [{ code: 'BLK', name: 'Black' }, { code: 'RED', name: 'Red' }] }, 201)).style as Json
    const first = (await ok('manager', 'POST', `/product/styles/${sized.id}/revisions`, {}, 201)).revision as Json
    await ok('manager', 'POST', `/product/styles/${sized.id}/save-and-use`, { revisionId: first.id, version: first.version, materials: { add: [{ itemId: leather!.id, qty: '2', uom: leather!.uom }] } })
    expect(await admin(`SELECT id FROM "Variant" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [sized.id])).toHaveLength(base!.sizes.length * 2)
  })

  it('another material on a row keeps its amount, its place and its department', async () => {
    const old = await inUse()
    const { line } = await oneAmount(old.id)
    const itemId = newId()
    await force(`INSERT INTO "Item" SELECT * FROM jsonb_populate_record(NULL::"Item", (SELECT to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', $3::text, 'name', 'Made-up other one', 'kind', 'TRIM') FROM "Item" i WHERE id = $1))`, [line.item.id, itemId, `OTHER-${run}`.toUpperCase()])
    const answer = await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, itemId, itemColourId: null }] } })
    const same = (await materialsOf(answer.version.id)).find((one) => one.seq === line.seq)!
    expect(same).toMatchObject({ item: { id: itemId }, qty: line.qty, uom: line.uom, placement: line.placement, routingStep: line.routingStep })
    await ok('manager', 'POST', url(`revisions/${old.id}/use-again`), {})
  })
})

describe('what the certificate covers', () => {
  /** Earlier changes looked at: what is in use now is the approved type. */
  const allChecked = () => force(`UPDATE "TypeChangeReview" SET status = 'NOT_NEEDED' WHERE status = 'OPEN'`)

  it('one protector less, or another way to sew it, is a change that Quality looks at; how much leather is not', async () => {
    await allChecked()
    const old = await inUse()
    const lines = await materialsOf(old.id)
    const kinds = new Map((await admin<{ id: string; kind: string }>(`SELECT id::text AS id, kind::text AS kind FROM "Item" WHERE id = ANY($1::uuid[])`, [lines.map((line) => line.item.id)])).map((row) => [row.id, row.kind]))
    const touched = async (lineId: string, qty: string): Promise<number> => (await ok('manager', 'POST', url('save-and-use/look'), { revisionId: old.id, version: old.version, materials: { change: [{ lineId, qty }] } })).certificates.length
    const protector = lines.find((line) => kinds.get(line.item.id) === 'PROTECTOR' && !line.sizeDependent)!
    const other = lines.find((line) => kinds.get(line.item.id) !== 'PROTECTOR' && !line.sizeDependent)!
    expect(await touched(protector.id, String(Number(protector.qty) + 1))).toBe(1)
    expect(await touched(other.id, String(Number(other.qty) + 1))).toBe(0)
    // Without the step that sews it.
    const route = await routeOf(old.id)
    const [sewn] = await admin<{ department: string }>(`SELECT "departmentId"::text AS department FROM "RoutingOperation" WHERE "revisionId" = $1 AND "workCentreKind" IN ('SEWING', 'ASSEMBLY') LIMIT 1`, [old.id])
    if (sewn) expect((await ok('manager', 'POST', url('save-and-use/look'), { revisionId: old.id, version: old.version, route: route.filter((step) => step.departmentId !== sewn.department) })).certificates).toHaveLength(1)
  })

  it('another protector: said before the press, a card for who checks it, and the print asks until the check is done', async () => {
    await allChecked()
    const old = await inUse()
    const lines = await materialsOf(old.id)
    const [protector] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Item" WHERE id = ANY($1::uuid[]) AND (kind = 'PROTECTOR' OR "isPpeComponent")`, [lines.map((line) => line.item.id)])
    const line = lines.find((one) => one.item.id === protector!.id)!
    const itemId = newId()
    await force(`INSERT INTO "Item" SELECT * FROM jsonb_populate_record(NULL::"Item", (SELECT to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', $3::text, 'name', 'Made-up back protector') FROM "Item" i WHERE id = $1))`, [protector!.id, itemId, `MADE-UP-${run}`.toUpperCase()])
    const waits = await order()
    const body = { revisionId: old.id, version: old.version, materials: { remove: [line.id], add: [{ itemId, qty: '1', uom: line.uom }] } }
    const look = await ok('manager', 'POST', url('save-and-use/look'), body)
    expect(look.certificates).toHaveLength(1)
    expect(look.certificates[0]).toMatchObject({ number: expect.any(String) })
    const saved = await ok('manager', 'POST', url('save-and-use'), body)
    expect(saved.certificates).toEqual(look.certificates.map((one: Json) => ({ number: one.number })))
    expect(await lineVersions(waits)).toEqual([saved.version.id])
    // A card for who does the check.
    expect(saved.check).toMatchObject({ failed: false })
    const cards = await admin<{ title: string }>(`SELECT title FROM "Task" WHERE "recordType" = 'Style' AND "recordId" = $1 ORDER BY "createdAt" DESC LIMIT 1`, [style])
    expect(cards[0]!.title).toMatch(/certificate/i)
    // The print does not go through in silence.
    const preview = await ok('manager', 'GET', `/production/orders/${waits}/print-start`)
    expect((preview.problems as Json[]).find((problem) => problem.code === 'CERTIFICATE_CHECK')).toMatchObject({ class: 'WARN' })
    const asked = await call('manager', 'POST', `/production/orders/${waits}/print-and-start`, { materialReason: 'Made-up: it comes tomorrow' })
    expect(asked.statusCode, asked.body).toBe(409)
    expect(asked.body).toContain('CERTIFICATE_CHECK')
    expect(asked.body).toContain('label')
    // The version has a question at another certificate too (another colour, another customer's), which covers nothing of this order: it is not asked, and its number is not read.
    const other = newId()
    await force(`INSERT INTO "Certificate" SELECT * FROM jsonb_populate_record(NULL::"Certificate", (SELECT to_jsonb(c) || jsonb_build_object('id', $2::text, 'number', 'MADE-UP-OTHER') FROM "Certificate" c WHERE number = $1 LIMIT 1))`, [look.certificates[0].number, other])
    await force(`INSERT INTO "TypeChangeReview" (id, "tenantId", "styleId", "revisionId", "certificateId", changes, status) SELECT $1, "tenantId", "styleId", "revisionId", $2, changes, 'OPEN' FROM "TypeChangeReview" WHERE "revisionId" = $3 LIMIT 1`, [newId(), other, saved.version.id])
    const again = ((await ok('manager', 'GET', `/production/orders/${waits}/print-start`)).problems as Json[]).filter((problem) => problem.code === 'CERTIFICATE_CHECK')
    expect(again).toHaveLength(1)
    expect(JSON.stringify(again)).not.toContain('MADE-UP-OTHER')
    await force(`DELETE FROM "TypeChangeReview" WHERE "certificateId" = $1`, [other])
    await force(`DELETE FROM "Certificate" WHERE id = $1`, [other])
    await print(waits)
    // Back to what the certificate covers: nothing is asked.
    const back = await ok('manager', 'POST', url(`revisions/${old.id}/use-again`), {})
    expect(back.certificates).toEqual([])
    const next = await order()
    expect((await ok('manager', 'GET', `/production/orders/${next}/print-start`)).overrideCodes).not.toContain('CERTIFICATE_CHECK')
  })

  it('a changed version that is still a draft, put into use by the start of the work itself: the same window asks about the certificate, before the press', async () => {
    await allChecked()
    const old = await inUse()
    const lines = await materialsOf(old.id)
    const [protector] = await admin<{ id: string }>(`SELECT id::text AS id FROM "Item" WHERE id = ANY($1::uuid[]) AND (kind = 'PROTECTOR' OR "isPpeComponent") LIMIT 1`, [lines.map((line) => line.item.id)])
    const line = lines.find((one) => one.item.id === protector!.id)!
    const itemId = newId()
    await force(`INSERT INTO "Item" SELECT * FROM jsonb_populate_record(NULL::"Item", (SELECT to_jsonb(i) || jsonb_build_object('id', $2::text, 'code', $3::text, 'name', 'Made-up other protector') FROM "Item" i WHERE id = $1))`, [protector!.id, itemId, `MADE-UP-${freshKey()}`])
    const changed = (await ok('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { remove: [line.id], add: [{ itemId, qty: '1', uom: line.uom }] } })).version.id as string
    // As it stood before it was put into use: a fixture, not a path of the app.
    const questions = () => admin<{ status: string }>(`SELECT status::text AS status FROM "TypeChangeReview" WHERE "revisionId" = $1`, [changed])
    await force(`DELETE FROM "TypeChangeReview" WHERE "revisionId" = $1`, [changed])
    await force(`UPDATE "StyleRevision" SET status = 'DRAFT', "releasedAt" = NULL, "releasedById" = NULL WHERE id = $1`, [changed])
    await force(`UPDATE "StyleRevision" SET status = 'RELEASED' WHERE id = $1`, [old.id])
    const waits = await order()
    await force(`UPDATE "SalesOrderLine" SET "styleRevisionId" = $2 WHERE "orderId" = $1`, [waits, changed])
    const preview = await ok('manager', 'GET', `/production/orders/${waits}/print-start`)
    expect(preview.overrideCodes).toEqual(expect.arrayContaining(['REVISION_DRAFT', 'CERTIFICATE_CHECK']))
    const said = (preview.problems as Json[]).filter((problem) => problem.code === 'CERTIFICATE_CHECK')
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ class: 'WARN', words: expect.stringContaining('nobody checked it yet') })
    // Only looked at: nothing is asked of Quality before the press.
    expect(await questions()).toEqual([])
    // Pressed without that reason: refused, and nothing is in use.
    const without = await call('manager', 'POST', `/production/orders/${waits}/print-and-start`, { materialReason: 'Made-up: it comes tomorrow', override: { reason: 'Made-up: go on', codes: (preview.overrideCodes as string[]).filter((code) => code !== 'CERTIFICATE_CHECK') } })
    expect([without.statusCode, without.body.includes('CERTIFICATE_CHECK'), (await inUse()).id]).toEqual([409, true, old.id])
    await ok('manager', 'POST', `/production/orders/${waits}/print-and-start`, { materialReason: 'Made-up: it comes tomorrow', override: { reason: 'Made-up: go on', codes: preview.overrideCodes } })
    expect([(await inUse()).id, await questions()]).toEqual([changed, [{ status: 'OPEN' }]])
  })
})

describe('the way back', () => {
  it('the version before is in use again, as a new number; the orders that wait take it; nothing is deleted', async () => {
    const first = await inUse()
    const before = await quantities(first.id)
    const route = (await routeOf(first.id)).map((step) => step.departmentId)
    const { line, qty } = await oneAmount(first.id)
    const waits = await order()
    const saved = await ok('manager', 'POST', url('save-and-use'), { revisionId: first.id, version: first.version, materials: { change: [{ lineId: line.id, qty }] } })
    const count = (await versions()).length
    const back = await ok('manager', 'POST', url(`revisions/${saved.was.id}/use-again`), { note: 'Made-up: the old one was better' })
    expect(back).toMatchObject({ used: true, was: { id: saved.version.id }, version: { revision: saved.version.revision + 1 } })
    expect(await quantities(back.version.id)).toEqual(before)
    expect((await routeOf(back.version.id)).map((step) => step.departmentId)).toEqual(route)
    expect(await lineVersions(waits)).toEqual([back.version.id])
    expect(await versions()).toHaveLength(count + 1)
    // The one in use is no way back.
    expect((await call('manager', 'POST', url(`revisions/${back.version.id}/use-again`), {})).statusCode).toBe(409)
  })
})

describe('all or none', () => {
  it('a wrong amount names its row; nothing is written and the version in use stays', async () => {
    const old = await inUse()
    const { line, qty } = await oneAmount(old.id)
    const [good, bad] = [{ lineId: line.id, qty }, { lineId: line.id, wastagePct: '99' }]
    const before = await versions()
    expect((await paths('manager', url('save-and-use'), { revisionId: old.id, version: old.version, materials: { change: [good, bad] } }, 400)).every((path) => path.startsWith('body/materials/change/1'))).toBe(true)
    expect(await versions()).toEqual(before)
    expect((await call('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version })).statusCode).toBe(400)
    expect((await call('manager', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version + 7, materials: { change: [good] } })).statusCode).toBe(409)
    expect(await versions()).toEqual(before)
  })

  it('a route that does not end with packing is refused in words, and nothing is written', async () => {
    const old = await inUse()
    const route = await routeOf(old.id)
    const before = await versions()
    expect((await paths('manager', url('save-and-use'), { revisionId: old.id, version: old.version, route: route.slice(0, 1) }, 400)).some((path) => path.startsWith('refusal/'))).toBe(true)
    expect(await versions()).toEqual(before)
  })
})

describe('who', () => {
  it('a designer starts a version and asks; it stands in the way of the next one until it is used', async () => {
    const old = await inUse()
    const { line, qty } = await oneAmount(old.id)
    const change = { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } }
    expect((await call('designer', 'POST', url('save-and-use'), change)).statusCode).toBe(403)
    expect((await call('designer', 'POST', url('save-and-use'), { revisionId: old.id, version: old.version, use: false, route: await routeOf(old.id) })).statusCode).toBe(403)
    const started = await ok('designer', 'POST', url('save-and-use'), { ...change, use: false, ask: 'Look at the new version, please' })
    expect(started).toMatchObject({ used: false, made: true, ordersMoved: 0, was: { id: old.id }, askFailed: false })
    expect((await inUse()).id).toBe(old.id)
    expect((await admin(`SELECT id FROM "Task" WHERE "recordType" = 'Style' AND "recordId" = $1`, [style])).length).toBeGreaterThan(0)
    expect(await paths('manager', url('save-and-use'), change)).toEqual(['refusal/VERSION_STARTED'])
    expect(await paths('manager', url(`revisions/${(await versions())[0]!.id}/use-again`), {})).toEqual(['refusal/VERSION_STARTED'])
    // The started one, looked at, goes into use as it is.
    const used = await ok('manager', 'POST', url('save-and-use'), { revisionId: started.version.id, version: started.version.version })
    expect(used).toMatchObject({ used: true, made: false, was: { id: old.id }, version: { id: started.version.id } })
    await nothingStarted()
  })

  it('WALLS: sales may not change it; another customer’s product is not there; no amount of money in any answer', async () => {
    const old = await inUse()
    const { line, qty } = await oneAmount(old.id)
    const change = { revisionId: old.id, version: old.version, materials: { change: [{ lineId: line.id, qty }] } }
    expect((await call('sales', 'POST', url('save-and-use'), change)).statusCode).toBe(403)
    const [brand] = await admin<{ brand: string | null }>(`SELECT "brandPartyId"::text AS brand FROM "Style" WHERE id = $1`, [style])
    await force(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [style, A.p1])
    try {
      expect((await call('onlyP2', 'POST', url('save-and-use'), change)).statusCode).toBe(404)
      expect((await call('onlyP2', 'POST', url(`revisions/${(await versions())[0]!.id}/use-again`), {})).statusCode).toBe(404)
      expect((await call('onlyP2', 'GET', url('who-gets-it'))).statusCode).toBe(404)
    } finally {
      await force(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [style, brand!.brand])
    }
    // A person of one customer never reads another customer's order here.
    const waits = await order()
    const [party] = await admin<{ party: string }>(`SELECT "partyId"::text AS party FROM "SalesOrder" WHERE id = $1`, [waits])
    const seen = await call('onlyP2', 'GET', url('who-gets-it'))
    if (party!.party !== A.p2 && seen.statusCode === 200) expect(JSON.stringify(seen.json())).not.toContain(waits)
    expect(JSON.stringify([await ok('manager', 'GET', url('who-gets-it')), await ok('manager', 'POST', url('save-and-use'), change)])).not.toMatch(/price|amount|cost|margin/i)
  })
})
