import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedPortalAuth, type PortalAuthSeed } from '../seed/portal-auth'
import { seed as seedPortalSales } from '../seed/portal-sales'
import { seed as seedPrivacyOps, type PrivacyOpsSeed } from '../seed/privacy-ops'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedSalesOrderSeen, type OrderSeenFixture } from './testing/sales-order-seen'

/**
 * N15 "Not read" (owner round 2026-12-17, Session 3 PR 2): the rules of …_sales_order_seen_guards and the generated grants of
 * OrderSeen, on a database built from the migrations and seeded, through the real login and the scoped client.
 *   - S1 one mark per person and record, of exactly one record (an order or a request) with that record's company and customer; the
 *        record, the person and the door never change; a time not in the future.
 *   - S2 whose mark: an office person's (portal false) or a portal person's on a record of their OWN company (portal true).
 *   - S3 the walls: a customer's session reads and writes only its own people's marks — never an office person's, never another
 *        customer's, never one on another customer's record; it deletes none; the floor has no access at all.
 *   - S4 the erasure of a person removes their marks, and only theirs.
 *   - S5 the fill: `ordersUnreadSince` is set on every settings row there was, so nothing from before is "not read".
 * Every name is made up. Not run in the build (Owner rule: PG tests at the very end).
 */

const NS = 'n15-order-seen'
const DENIED = /permission denied/
const RLS = /row-level security/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const FOREIGN = /_fkey|foreign key/i
const ONE_RECORD = /OrderSeen_one_record/
const NEVER_CHANGE = /the record and person of the seen mark .* never change/
const NOT_FUTURE = /the seen mark .* is of a time not in the future/
const WHOSE = /is an office person's, or a portal person's on a record of their own company/
const NOT_OURS = /names a person who is not one of this session's people/
const COMPANY = /carries the company of its record/

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let portal: PortalAuthSeed
let privacy: PrivacyOpsSeed
let seen: OrderSeenFixture

const key = (name: string): string => seedUuid(NS, name)
const P1 = key('party:P1')
const P2 = key('party:P2')
const member = key('user:member')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const partner = (partyId: string, actorId: string = randomUUID()): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId, partyId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: a.sites[0]!.id })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (scope: FactoryScope, table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const marksOf = async (personId: string) => (await admin(`SELECT id::text AS id FROM "OrderSeen" WHERE "personId" = $1::uuid ORDER BY id`, [personId])).map((row) => row.id as string)

/** The requests of P1 nobody opened, in order (seed/portal-sales.ts writes four). */
let free: { id: string; companyId: string }[] = []
const mark = (scope: FactoryScope, extra: Record<string, unknown> = {}) => {
  const id = randomUUID()
  return insert(scope, 'OrderSeen', { id, companyId: free[0]!.companyId, partyId: P1, personId: member, portal: false, salesOrderId: null, requestId: free[0]!.id, seenAt: new Date().toISOString(), ...extra }).then(() => id)
}

beforeAll(async () => {
  db = await migratedDatabase('n15orderseen')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  portal = await seedPortalAuth({ db: factory, namespace: NS })
  await seedPortalSales({ db: factory, namespace: NS })
  privacy = await seedPrivacyOps({ db: factory, namespace: NS })
  seen = await seedSalesOrderSeen({ db: factory, namespace: NS })
  free = (await admin(`SELECT id::text AS id, "companyId"::text AS "companyId" FROM "PortalOrderRequest" WHERE "partyId" = $1::uuid AND id <> $2::uuid ORDER BY id`, [P1, seen.requestId])) as typeof free
  expect(free.length).toBeGreaterThan(1)
}, 600_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('S1 — one mark per person and record', () => {
  it('names exactly one record, with its company and customer', async () => {
    await expect(mark(office(), { requestId: null })).rejects.toThrow(ONE_RECORD)
    await expect(mark(office(), { salesOrderId: seen.orderId })).rejects.toThrow(ONE_RECORD)
    // Another customer, or another company, than the record's.
    await expect(mark(office(), { partyId: P2 })).rejects.toThrow(FOREIGN)
    const other = a.companies.find((company) => company.id !== free[0]!.companyId)!
    await expect(mark(office(), { companyId: other.id })).rejects.toThrow(COMPANY)
    await expect(mark(office(), { companyId: other.id, requestId: null, salesOrderId: seen.orderId, personId: a.actorId })).rejects.toThrow(FOREIGN)
  })

  it('one per person and record; its record, person and door never change; opened and marked at a time not in the future', async () => {
    const id = await mark(office())
    await expect(mark(office())).rejects.toThrow(UNIQUE)
    await expect(run(office(), `UPDATE "OrderSeen" SET "personId" = $2::uuid WHERE id = $1::uuid`, id, a.actorId)).rejects.toThrow(NEVER_CHANGE)
    await expect(run(office(), `UPDATE "OrderSeen" SET "requestId" = $2::uuid WHERE id = $1::uuid`, id, free[1]!.id)).rejects.toThrow(NEVER_CHANGE)
    await expect(run(office(), `UPDATE "OrderSeen" SET portal = true WHERE id = $1::uuid`, id)).rejects.toThrow(NEVER_CHANGE)
    const later = new Date(Date.now() + 3_600_000).toISOString()
    await expect(run(office(), `UPDATE "OrderSeen" SET "seenAt" = $2::timestamptz WHERE id = $1::uuid`, id, later)).rejects.toThrow(NOT_FUTURE)
    await expect(run(office(), `UPDATE "OrderSeen" SET "markedUnreadAt" = $2::timestamptz WHERE id = $1::uuid`, id, later)).rejects.toThrow(NOT_FUTURE)
    expect(await run(office(), `UPDATE "OrderSeen" SET "markedUnreadAt" = now() WHERE id = $1::uuid`, id)).toBe(1)
    expect(await run(office(), `UPDATE "OrderSeen" SET "seenAt" = now(), "markedUnreadAt" = NULL WHERE id = $1::uuid`, id)).toBe(1)
  })
})

describe('S2 — whose mark', () => {
  it("an office person's is not a portal one, a portal person's is, on a record of their own company only", async () => {
    await expect(mark(office(), { personId: a.actorId, portal: true })).rejects.toThrow(WHOSE)
    await expect(mark(office(), { personId: portal.userIds.p1Viewer, portal: false })).rejects.toThrow(WHOSE)
    await expect(mark(office(), { personId: portal.userIds.p2Orders, portal: true })).rejects.toThrow(WHOSE)
  })
})

describe('S3 — the walls', () => {
  it("a customer's session reads its own people's marks only: never an office person's, never another customer's", async () => {
    const rows = await sql(partner(P1, portal.userIds.p1Buyer), `SELECT id::text AS id, "personId"::text AS "personId" FROM "OrderSeen" ORDER BY id`)
    expect(rows.map((row) => row.id)).toEqual([seen.ids.portal, seen.ids.unread].sort())
    expect(await sql(partner(P1), `SELECT id FROM "OrderSeen" WHERE "personId" = $1::uuid`, member)).toEqual([])
    expect(await sql(partner(P2), `SELECT count(*)::int AS n FROM "OrderSeen"`)).toEqual([{ n: 0 }])
  })

  it("makes and moves its own person's mark; not an office one, not on another customer's record, not of another customer's person", async () => {
    const buyer = partner(P1, portal.userIds.p1Buyer)
    const own = await mark(buyer, { personId: portal.userIds.p1Buyer, portal: true })
    expect(await run(buyer, `UPDATE "OrderSeen" SET "seenAt" = now() WHERE id = $1::uuid`, own)).toBe(1)
    await expect(mark(buyer, { personId: member, portal: false, requestId: free[1]!.id })).rejects.toThrow(RLS)
    await expect(mark(buyer, { personId: portal.userIds.p2Orders, portal: true, requestId: free[1]!.id })).rejects.toThrow(NOT_OURS)
    // P2 on P1's request: with its own party the record is not one it sees (the same words as a made-up id), with P1's the policy refuses.
    const other = partner(P2, portal.userIds.p2Orders)
    await expect(mark(other, { personId: portal.userIds.p2Orders, portal: true, partyId: P2 })).rejects.toThrow(COMPANY)
    await expect(mark(other, { personId: portal.userIds.p2Orders, portal: true, partyId: P2, requestId: randomUUID() })).rejects.toThrow(COMPANY)
    await expect(mark(other, { personId: portal.userIds.p2Orders, portal: true })).rejects.toThrow(RLS)
    expect(await run(other, `UPDATE "OrderSeen" SET "markedUnreadAt" = now() WHERE id = $1::uuid`, own)).toBe(0)
    await expect(run(buyer, `DELETE FROM "OrderSeen" WHERE id = $1::uuid`, own)).rejects.toThrow(DENIED)
  })

  it('the floor reads and writes none (no read record of a worker)', async () => {
    await expect(sql(floor(), `SELECT id FROM "OrderSeen" LIMIT 1`)).rejects.toThrow(DENIED)
    await expect(mark(floor(), { requestId: free[1]!.id })).rejects.toThrow(DENIED)
  })
})

describe('S4 — the erasure', () => {
  it("removes the person's marks, and only theirs; a record the law keeps removes nothing", async () => {
    const buyer = await marksOf(portal.userIds.p1Buyer)
    const others = await marksOf(member)
    expect(buyer.length).toBeGreaterThan(0)
    expect(others.length).toBeGreaterThan(0)
    const erasure = (method: string, fields: Record<string, unknown>) =>
      insert(office(), 'ErasureRecord', { id: randomUUID(), companyId: key('company:A'), dataRequestId: privacy.requestIds.contactErasure, recordType: 'User', recordId: portal.userIds.p1Buyer, method, erasedById: a.actorId, ...fields })
    expect(await erasure('KEPT', { keptWhy: 'Kept as the law requires (made up).' })).toBe(1)
    expect(await marksOf(portal.userIds.p1Buyer)).toEqual(buyer)
    expect(await erasure('ANONYMISED', { erasedFields: ['displayName', 'email'] })).toBe(1)
    expect(await marksOf(portal.userIds.p1Buyer)).toEqual([])
    expect(await marksOf(member)).toEqual(others)
  })
})

describe('S5 — where "not read" starts', () => {
  it('a settings row written since has none (the app then counts from the person\'s own start); the column takes the day', async () => {
    // The fill runs on the rows there were when the migration ran: this database had no tenant then, so it filled none (and failed none).
    const rows = await admin(`SELECT count(*) FILTER (WHERE "ordersUnreadSince" IS NULL)::int AS empty, count(*)::int AS all FROM "SalesSettings"`)
    expect(rows[0]!.empty).toBe(rows[0]!.all)
    expect(await run(office(), `UPDATE "SalesSettings" SET "ordersUnreadSince" = now()`)).toBe(rows[0]!.all)
  })
})
