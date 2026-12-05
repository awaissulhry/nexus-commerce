import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owr-buildc-f5f6s (OFFICE-ORDERS row 13, walk W15 "since dd/mm") through the app's real routes on a throwaway PostgreSQL 17 database from
 * the migrations (the runtime login: row-level security is real) — the office orders world (SEED-SO-0001/-0002/-0003 and SEED-RQ-0001 are
 * customer P1's). Rows are planted with the database's rules off. Every name is made up. Run:
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-buildc-f5f6s`.
 *
 *   13    GET /sales/orders/:id `remakeOf` { id, number }: the order an RMA's replacement stands for (the ONE rule, portal-orders/remakes.ts),
 *         by its OFFICE number; null for a reader who may not see that order (the designer on the remake only) and for none
 *   (the office's read of a draft that remakes an order — its `remakeOf.number` — is in portal-ordering/owr-s2-2.pg: it needs the
 *   real office sign-in this world has not)
 *   WALL  another customer's return never names a remake of P1's order (its rows are of its own party)
 *   W15   `confirmedAt`: made confirmed → its createdAt; waited for a yes, then the yes → the go-on audit row's time (a "still waits" row
 *         before it does not count); waiting for a yes → null
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const RMA = { ours: newId(), theirs: newId() }
const YES = { waits: newId(), goes: newId() }
const YES_AT = '2026-11-20T09:15:00.000Z'
const S = { site: '', so1Created: '' }

beforeAll(async () => {
  w = await officeWorld('bcf5f6s') // the database label owb_of1_<name> holds at most 20 characters
  S.site = (await w.admin<{ id: string }>(`SELECT id FROM "Site" WHERE "tenantId" = $1 AND "companyId" = $2 ORDER BY id LIMIT 1`, [w.tenant, w.ids.company]))[0]!.id
  S.so1Created = (await w.admin<{ at: string }>(`SELECT to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at FROM "SalesOrder" WHERE id = $1`, [w.ids.so1]))[0]!.at
  const audit = (id: string, at: string, action: string, recordId: string, before: unknown, after: unknown) => ({
    sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", before, after, "requestId") VALUES ($1, $2, $3, $4, 'OFFICE'::"AuditAudience", $5, $6, 'SalesOrder', $7, $8::jsonb, $9::jsonb, $10)`,
    values: [id, w.tenant, w.ids.company, at, w.people.sales, action, recordId, JSON.stringify(before), JSON.stringify(after), `owr-buildc-f5f6s-${id}`],
  })
  await w.planted([
    // 13: SEED-SO-0002 is the replacement an RMA of P1 made for SEED-SO-0001.
    { sql: `INSERT INTO "ReturnAuthorisation" (id, "tenantId", "companyId", "siteId", "partyId", number, "salesOrderId", "replacementOrderId", "requestedAt") VALUES ($1, $2, $3, $4, $5, 'BCF-RMA-1', $6, $7, now() - interval '2 days')`, values: [RMA.ours, w.tenant, w.ids.company, S.site, w.ids.p1, w.ids.so1, w.ids.so2] },
    // WALL: a return planted (wrongly, on purpose) as customer P4's, naming SEED-SO-0001 for SEED-SO-0003: never read for P1's order.
    { sql: `INSERT INTO "ReturnAuthorisation" (id, "tenantId", "companyId", "siteId", "partyId", number, "salesOrderId", "replacementOrderId", "requestedAt") VALUES ($1, $2, $3, $4, $5, 'BCF-RMA-2', $6, $7, now() - interval '1 day')`, values: [RMA.theirs, w.tenant, w.ids.company, S.site, w.ids.p4, w.ids.so1, w.ids.so3] },
    // 13: the designer is on SEED-SO-0002 (the remake), not on SEED-SO-0001.
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, values: [newId(), w.tenant, w.ids.so2, w.people.designer] },
    // W15: SEED-SO-0003 waited for a yes — a "still waits for the measures" row first, then the yes that moved it on.
    audit(YES.waits, '2026-11-19T08:00:00.000Z', 'orders.approvalYes', w.ids.so3, null, { status: 'PENDING_APPROVAL', stillWaitsFor: 'MEASUREMENTS' }),
    audit(YES.goes, YES_AT, 'mtm.orderGoesOn', w.ids.so3, { status: 'PENDING_APPROVAL' }, { status: 'CONFIRMED' }),
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const order = async (who: Parameters<OfficeWorld['get']>[0], id: string): Promise<Json> => {
  const answer = await w.get(who, `/sales/orders/${id}`)
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json().order as Json
}

describe('owr-buildc-f5f6s row 13: Remake of — the past order by its office number', () => {
  it('the order read: an RMA replacement names the order it stands for; an order that remakes none says null', async () => {
    expect((await order('sales', w.ids.so2)).remakeOf).toEqual({ id: w.ids.so1, number: 'SEED-SO-0001' })
    expect((await order('sales', w.ids.so1)).remakeOf).toBeNull()
  })

  it('WALL: a reader who may not see the past order never reads it (the designer on the remake only)', async () => {
    const seen = await order('designer', w.ids.so2)
    expect(seen.remakeOf).toBeNull()
    expect(JSON.stringify(seen)).not.toContain('SEED-SO-0001')
  })

  it('WALL: another customer\'s return never names a remake of P1\'s order', async () => {
    expect((await order('sales', w.ids.so3)).remakeOf).toBeNull()
  })
})

describe('owr-buildc-f5f6s W15: confirmedAt — when the order was confirmed', () => {
  it('made confirmed → its making; waited for a yes → the go-on row (a "still waits" row before it does not count)', async () => {
    expect((await order('sales', w.ids.so1)).confirmedAt).toBe(S.so1Created)
    expect((await order('sales', w.ids.so3)).confirmedAt).toBe(YES_AT)
  })

  it('waiting for a yes → null (no date rather than a wrong one)', async () => {
    await w.planted([{ sql: `UPDATE "SalesOrder" SET status = 'PENDING_APPROVAL' WHERE id = $1`, values: [w.ids.so2] }])
    expect((await order('sales', w.ids.so2)).confirmedAt).toBeNull()
  })
})
