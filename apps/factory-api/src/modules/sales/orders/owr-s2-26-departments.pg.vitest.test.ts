import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { requestDepartmentsIn } from '../portal-orders/request-departments'
import { keysIn, MONEY_KEY, officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-s2-26 (look round 3, Batch A: S2-4 / F / M-114 — prototype ui.js deptBar `before`: every order draws its department bar, grey
 * before production) — GET /sales/orders/sheet through the app's real routes on a throwaway PostgreSQL 17 database from the migrations
 * (the runtime login: row-level security is real), the office orders world (./testing/office-world.ts: SEED-SO-0001/-0002/-0003 and
 * SEED-RQ-0001 are customer P1's). SEED-RQ-0001's lines are planted on a released product with a route (the product seed), and
 * SEED-SO-0001's lines on its released revision (D2). Rows are
 * planted with the database's rules off. Every name is made up. Run: `node scripts/factory/run-pg-tests.mjs owr-s2-26-departments`.
 *
 *   D1    a Sent request (REQUEST row) says its lines' route, every department TO_COME — the SAME answer as the portal's rule for its
 *         own Draft and Sent rows (portal-orders/request-departments.ts requestDepartmentsIn); numbers and states only
 *   D2    an order waiting for our yes (PENDING_APPROVAL, life "Sent") draws its lines' route like a confirmed order not started
 *         (portal-orders/departments.ts: PENDING_APPROVAL left NO_BAR) — every department TO_COME
 *   WALL  production: the designer on the request (orders.view.own alone) reads its row but no bar; brand: another customer's role
 *         reads none of P1's rows (and so none of their bars); money: no price key in the answer
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
let routedRevision = ''

beforeAll(async () => {
  w = await officeWorld('s226dept') // the test database's label: owb_of1_s226dept (at most 20 characters)
  // A released product of our collection (or P1's own label) whose route names a department (the product seed's routing).
  const routed = (
    await w.admin<{ id: string; revisionId: string }>(
      `SELECT s.id, r.id AS "revisionId" FROM "Style" s JOIN "StyleRevision" r ON r."styleId" = s.id AND r.status = 'RELEASED'
        WHERE s."tenantId" = $1 AND (s."brandPartyId" IS NULL OR s."brandPartyId" = $2)
          AND EXISTS (SELECT 1 FROM "RoutingOperation" o WHERE o."revisionId" = r.id AND o."departmentId" IS NOT NULL)
        ORDER BY s.code LIMIT 1`,
      [w.tenant, w.ids.p1],
    )
  )[0]
  expect(routed, 'the product seed holds a released product with a route').toBeDefined()
  routedRevision = routed!.revisionId
  await w.planted([{ sql: `UPDATE "PortalOrderRequestLine" SET "styleId" = $1 WHERE "requestId" = $2 AND "removedAt" IS NULL`, values: [routed!.id, w.ids.rq1] }])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const sheet = async (who: Parameters<OfficeWorld['get']>[0], query = '?withdrawn=true&limit=100') => {
  const answer = await w.get(who, `/sales/orders/sheet${query}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json() as { rows: Json[] }
}

/** The portal's rule over the same request, read in the tenant's scope (the expected answer). */
const portalRule = async (requestId: string) =>
  w.database.withScope({ audience: 'office', tenantId: w.tenant, actorId: w.people.sales }, async (client) => (await requestDepartmentsIn(client, w.ids.p1, [requestId])).get(requestId) ?? null)

describe('owr-s2-26 every order draws its department bar', () => {
  it('D1: a Sent request says its lines\' route, every department TO_COME — the portal\'s rule, the same answer', async () => {
    const row = (await sheet('sales')).rows.find((entry) => entry.id === w.ids.rq1)!
    expect(row).toMatchObject({ kind: 'REQUEST', life: 'SENT' })
    const expected = await portalRule(w.ids.rq1)
    expect(expected).not.toBeNull()
    expect(expected!.length).toBeGreaterThan(0)
    expect(row.departments).toEqual(expected!.map((step) => ({ no: step.no, state: step.state })))
    for (const step of row.departments as Json[]) {
      expect(Object.keys(step).sort()).toEqual(['no', 'state'])
      expect(Number.isInteger(step.no)).toBe(true)
      expect(step.state).toBe('TO_COME')
    }
  })

  it('D2: an order waiting for our yes draws the bar it draws once confirmed and not started — every department TO_COME', async () => {
    // SEED-SO-0001's lines read a revision with no step in the seeds (no route): they fix the routed released revision here (the line's
    // fixed revision is what product/line-routes reads first). No basket and no work order: a confirmed order not started.
    await w.planted([{ sql: `UPDATE "SalesOrderLine" SET "styleRevisionId" = $1 WHERE "orderId" = $2 AND kind <> 'FEE'`, values: [routedRevision, w.ids.so1] }])
    const confirmed = (await sheet('sales')).rows.find((entry) => entry.id === w.ids.so1)!
    expect(confirmed).toMatchObject({ kind: 'ORDER', life: 'CONFIRMED' })
    expect(Array.isArray(confirmed.departments) && confirmed.departments.length > 0, 'SEED-SO-0001 has a route').toBe(true)
    const seq = (await w.admin<{ seq: number | null }>(`SELECT "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1`, [w.ids.so1]))[0]!.seq
    await w.planted([{ sql: `UPDATE "SalesOrder" SET status = 'PENDING_APPROVAL', "customerSeq" = NULL WHERE id = $1`, values: [w.ids.so1] }])
    try {
      const waiting = (await sheet('sales')).rows.find((entry) => entry.id === w.ids.so1)!
      expect(waiting).toMatchObject({ kind: 'ORDER', life: 'SENT' })
      expect(waiting.departments).toEqual((confirmed.departments as Json[]).map((step) => ({ no: step.no, state: 'TO_COME' })))
    } finally {
      await w.planted([{ sql: `UPDATE "SalesOrder" SET status = 'CONFIRMED', "customerSeq" = $2 WHERE id = $1`, values: [w.ids.so1, seq] }])
    }
  })

  it('WALL production: the designer on the request reads its row but no bar', async () => {
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE') ON CONFLICT DO NOTHING`, values: [newId(), w.tenant, w.ids.rq1, w.people.designer] }])
    const mine = await sheet('designer')
    const row = mine.rows.find((entry) => entry.id === w.ids.rq1)
    if (row) expect(row.departments).toBeNull()
    for (const entry of mine.rows) expect(entry.departments, entry.id).toBeNull()
  })

  it('WALL brand + money: another customer\'s role reads none of P1\'s rows or bars; no price key anywhere', async () => {
    const other = await sheet('onlyP4')
    for (const row of other.rows) expect(row.party.id).toBe(w.ids.p4)
    expect(other.rows.map((row) => row.id)).not.toContain(w.ids.rq1)
    const page = await sheet('sales')
    expect([...keysIn(page)].filter((key) => MONEY_KEY.test(key))).toEqual([])
    expect(JSON.stringify(page.rows.map((row) => row.departments))).not.toMatch(/WO-|worker|team|basket/i)
  })
})
