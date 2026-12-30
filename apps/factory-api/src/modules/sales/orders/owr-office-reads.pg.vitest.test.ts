import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { NOT_ON_ORDER_ISSUE, ORDER_WITH_SALES } from './on-the-order'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-1 (owr- "orders, both doors": READS, step 3 + 4 + 5; R5 O5 b, O14, O16) through the app's real routes on a throwaway
 * PostgreSQL 17 database from the migrations (the runtime login: row-level security is real) — the office orders world (seeds up to
 * the customer portal: SEED-SO-0001/-0002/-0003 and SEED-RQ-0001 are customer P1's). The designer follows SEED-SO-0001 only. Audit
 * rows, follows and people are planted with the database's rules off. Every name is made up. Tests WRITTEN, run at the end run (the
 * Owner's rule): `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-office-reads`.
 *
 *   O5b  GET /sales/orders/latest-changes: the newest order-log rows across the orders the reader sees, newest first, at most
 *        `limit` (1–7), each with its order (kind, id, number); only actions the log names, only order records
 *   WALL O5b never lists an order outside the designer's scope (on-the-order.ts) nor another customer's for a party-limited role; a
 *        floor row is the department, never the worker; neither right: 403
 *   O14  the request band's people: its followers by name, office people and this customer's own (`customer`); never another
 *        customer's person
 *   O16  the designer opening an order (or a Draft/Sent order) of its scope it is not on: 403 with ONE issue `order/notOnIt` and no
 *        field of the order; its other reads stay 404; Sales, another customer's role and someone with neither right unchanged
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const WORKER = newId()
const SITE = newId()
const PERSON = { p1: newId(), p4: newId() }
const ROW = { promise: newId(), line: newId(), ready3: newId(), floor: newId(), unnamed: newId(), party: newId() }

beforeAll(async () => {
  w = await officeWorld('ofreads') // owr-s2-fx8: the database label owb_of1_<name> holds at most 20 characters ('owr-office-reads' made 24)
  const line = (await w.admin<{ id: string }>(`SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq LIMIT 1`, [w.ids.rq1]))[0]!
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 30, 9, minutes)).toISOString()
  // newId() is UUIDv7: called in this order, the ids sort as the times below.
  const audit = (id: string, minutes: number, audience: string, actorId: string, action: string, recordType: string, recordId: string, after: unknown = null, siteId: string | null = null) => ({
    sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, $5, $6::"AuditAudience", $7, $8, $9, $10, $11::jsonb, $12)`,
    values: [id, w.tenant, w.ids.company, siteId, at(minutes), audience, actorId, action, recordType, recordId, after === null ? null : JSON.stringify(after), `owr-s2-1-${id}`],
  })
  await w.planted([
    // The seeds' own audit rows out of the way: the read's answer is then exactly the rows below (a throwaway database).
    { sql: `DELETE FROM "AuditLog" WHERE "tenantId" = $1`, values: [w.tenant] },
    // A person of customer P1 and one of customer P4 (another brand).
    { sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "partyId", "partnerKind") VALUES ($1, $2, 'owr.p1@example.com', 'Made-up Pia', 'ACTIVE', 'PARTNER', $3, 'CUSTOMER')`, values: [PERSON.p1, w.tenant, w.ids.p1] },
    { sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "partyId", "partnerKind") VALUES ($1, $2, 'owr.p4@example.com', 'Made-up Quinn', 'ACTIVE', 'PARTNER', $3, 'CUSTOMER')`, values: [PERSON.p4, w.tenant, w.ids.p4] },
    // The designer is on SEED-SO-0001 only.
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, values: [newId(), w.tenant, w.ids.so1, w.people.designer] },
    // SEED-RQ-0001's followers, in this order: Sales, P1's person, P4's person (planted wrongly on purpose: never shown).
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdAt") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'ADDED', now() - interval '3 minutes')`, values: [newId(), w.tenant, w.ids.rq1, w.people.sales] },
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdAt") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE', now() - interval '2 minutes')`, values: [newId(), w.tenant, w.ids.rq1, PERSON.p1] },
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdAt") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE', now() - interval '1 minute')`, values: [newId(), w.tenant, w.ids.rq1, PERSON.p4] },
    // The log, oldest first.
    audit(ROW.promise, 1, 'OFFICE', w.people.sales, 'orders.changePromise', 'SalesOrder', w.ids.so1, { promiseDate: '2026-12-10', previous: '2026-12-01' }),
    audit(ROW.line, 2, 'PARTNER', PERSON.p1, 'portalOrdering.changeLine', 'PortalOrderRequestLine', line.id),
    audit(ROW.ready3, 3, 'OFFICE', w.people.sales, 'orders.markReady', 'SalesOrder', w.ids.so3, { status: 'READY' }),
    audit(ROW.floor, 4, 'FLOOR', WORKER, 'orders.markReady', 'SalesOrder', w.ids.so1, { status: 'READY' }, SITE),
    audit(ROW.unnamed, 5, 'OFFICE', w.people.sales, 'orders.someInternalStep', 'SalesOrder', w.ids.so1),
    audit(ROW.party, 6, 'OFFICE', w.people.sales, 'parties.rename', 'Party', w.ids.p1),
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const latest = async (who: Parameters<OfficeWorld['get']>[0], limit?: number) => {
  const answer = await w.get(who, `/sales/orders/latest-changes${limit ? `?limit=${limit}` : ''}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json().rows as Json[]
}

describe('O5b latest changes across orders', () => {
  it('Sales: the named order rows, newest first, each with its order — never an unnamed action or another record type', async () => {
    const rows = await latest('sales')
    expect(rows.map((row) => row.id)).toEqual([ROW.floor, ROW.ready3, ROW.line, ROW.promise])
    expect(rows[0]!.order).toEqual({ kind: 'ORDER', id: w.ids.so1, number: 'SEED-SO-0001' })
    expect(rows[1]!.order).toEqual({ kind: 'ORDER', id: w.ids.so3, number: 'SEED-SO-0003' })
    expect(rows[2]!.order).toEqual({ kind: 'REQUEST', id: w.ids.rq1, number: 'SEED-RQ-0001' })
    expect(rows[2]!.subject).toEqual({ kind: 'LINE', label: 'Line 1' })
    expect(rows[2]!.who).toEqual({ face: 'PERSON', name: 'Made-up Pia', departmentNo: null })
    expect(rows[3]).toMatchObject({ action: 'PROMISE_MOVED', who: { face: 'PERSON', name: 'Made-up sales' }, from: { kind: 'DATE', date: '2026-12-01' }, to: { kind: 'DATE', date: '2026-12-10' } })
  })

  it('limit: at most the asked number (1–7); 8 is refused', async () => {
    expect((await latest('sales', 2)).map((row) => row.id)).toEqual([ROW.floor, ROW.ready3])
    expect((await w.get('sales', '/sales/orders/latest-changes?limit=8')).statusCode).toBe(400)
  })

  it('WALL: the designer reads only the orders it is on; another customer\'s role reads none; neither right: 403', async () => {
    const designer = await latest('designer')
    expect(designer.map((row) => row.id)).toEqual([ROW.floor, ROW.promise])
    const text = JSON.stringify(designer)
    for (const hidden of [w.ids.so3, w.ids.rq1, 'SEED-SO-0003', 'SEED-RQ-0001', ROW.ready3, ROW.line]) expect(text, hidden).not.toContain(hidden)
    expect(await latest('onlyP4')).toEqual([])
    expect((await w.get('nobody', '/sales/orders/latest-changes')).statusCode).toBe(403)
  })

  it('WALL: a floor row is the department, never the worker; no price in any value', async () => {
    const rows = await latest('sales')
    const floor = rows.find((row) => row.id === ROW.floor)!
    expect(floor.who.face).toBe('DEPARTMENT')
    expect(floor.who.name).toBeNull()
    expect(JSON.stringify(rows)).not.toContain(WORKER)
    expect(JSON.stringify(rows)).not.toMatch(/"(?:amount|unitPrice|netAmount|grossAmount|cost|price)"/)
  })
})

describe('O14 the request band\'s people', () => {
  it('its followers by name, oldest first: office people and this customer\'s own; never another customer\'s person', async () => {
    const band = await w.get('sales', `/sales/orders/requests/${w.ids.rq1}/band`)
    expect(band.statusCode, band.body.slice(0, 300)).toBe(200)
    expect(band.json().people).toEqual([
      { id: w.people.sales, name: 'Made-up sales', customer: false },
      { id: PERSON.p1, name: 'Made-up Pia', customer: true },
    ])
    expect(band.body).not.toContain('Made-up Quinn')
    expect(band.body).not.toContain(PERSON.p4)
  })
})

describe('O16 "This order is with sales."', () => {
  const notOnIt = (answer: { statusCode: number; json(): any; body: string }) => {
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(403)
    const error = answer.json().error
    expect(error.code).toBe('forbidden')
    expect(error.message).toBe(ORDER_WITH_SALES.en)
    expect(error.issues).toMatchObject([{ path: NOT_ON_ORDER_ISSUE, message: ORDER_WITH_SALES.en }])
  }

  it('the designer opening an order or a Draft/Sent order of its scope it is not on: 403 with its issue, no field of it', async () => {
    const order = await w.get('designer', `/sales/orders/${w.ids.so3}`)
    notOnIt(order)
    expect(order.body).not.toContain('SEED-SO-0003')
    expect(order.body).not.toContain(w.ids.p1)
    const band = await w.get('designer', `/sales/orders/requests/${w.ids.rq1}/band`)
    notOnIt(band)
    expect(band.body).not.toContain('SEED-RQ-0001')
  })

  it('its other reads stay not found; on the order it reads it (200)', async () => {
    for (const url of [`/sales/orders/${w.ids.so3}/log`, `/sales/orders/${w.ids.so3}/files`, `/sales/order-requests/${w.ids.rq1}/log`]) expect((await w.get('designer', url)).statusCode, url).toBe(404)
    expect((await w.get('designer', `/sales/orders/${w.ids.so1}`)).statusCode).toBe(200)
  })

  it('everyone else unchanged: Sales 200, another customer\'s role 404, an unknown id 404, neither right 403 without the issue', async () => {
    expect((await w.get('sales', `/sales/orders/${w.ids.so3}`)).statusCode).toBe(200)
    expect((await w.get('onlyP4', `/sales/orders/${w.ids.so3}`)).statusCode).toBe(404)
    expect((await w.get('designer', `/sales/orders/${newId()}`)).statusCode).toBe(404)
    const refused = await w.get('nobody', `/sales/orders/${w.ids.so3}`)
    expect(refused.statusCode).toBe(403)
    expect(refused.json().error.issues ?? []).toEqual([])
  })
})
