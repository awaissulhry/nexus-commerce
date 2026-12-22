import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedSales, type SalesSeed } from '../seed/sales'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; D1, D4): the rules of …_sales_order_step_set_guards and the
 * generated grants of SalesOrderStepSet, on a database built from the migrations and seeded, through the real login and the
 * scoped client. P1's SEED-SO-0001 (CONFIRMED, seed/sales.ts) and copies of it planted by the owner (another step, P2's order).
 *   - S1 a step set by hand: one of the five steps, starts standing, a reason of 3 to 500, the facts' step of the moment kept,
 *        never the facts' own step, never on a closed or cancelled order; at most ONE standing row per order (the partial index).
 *   - S2 append-only: never deleted or truncated; the step, reason, show tick and who never change; the end is set once, with when
 *        and how together; Undo (UNDONE) and a later move (REPLACED) name the person, the facts (FACTS) none.
 *   - S3 the facts take over: the order's status moves → its standing row ends FACTS by itself (the trigger), nothing else moves.
 *   - S4 the walls: the customer (partner) reads ONLY its own shown rows and never the reason, who, the group, the facts' step or
 *        how it ended (column grants); an unticked row is invisible; brand B never reads, counts or guesses A's rows and cannot hang
 *        one on A's order (the composite key); the floor reads nothing.
 * Every name is made up. Not run in the build (Owner rule: PG tests at the very end).
 */

const NS = 'n16-step-set'
const DENIED = /permission denied/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const FOREIGN = /_fkey|foreign key/i
const STEP_KIND = /a step set by hand is Confirmed, In production, Ready, Shipped or Delivered/
const STARTS_STANDING = /starts standing \(no end yet\)/
const REASON = /the reason of the step set by hand .* is 3 to 500 characters/
const NOT_OPEN = /a closed or cancelled order, or one waiting for a yes, takes no step by hand/
const KEEPS_FACTS = /keeps the order's real step of the moment/
const ALREADY = /the order already is CONFIRMED by its facts: no step by hand is needed/
const NEVER_DELETED = /is part of the order's history and is never deleted/
const NEVER_TRUNCATED = /are the orders' history and are never truncated/
const NEVER_CHANGES = /never changes; a new move is a new row/
const ENDED = /has ended already; its end never changes/
const END_TOGETHER = /ends with when and how, together/
const FACTS_NO_PERSON = /the facts end a step set by hand with no person; an Undo or a new move names the office person/
const FACTS_ONLY_MOVED = /the facts end the step set by hand .* only once the order's real step moved/

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let sales: SalesSeed

const key = (name: string): string => seedUuid(NS, name)
const P1 = key('party:P1')
const P2 = key('party:P2')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const partner = (partyId: string): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: randomUUID(), partyId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: a.sites[0]!.id })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (scope: FactoryScope, table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const update = (scope: FactoryScope, table: string, id: string, set: string, ...values: unknown[]) => run(scope, `UPDATE "${table}" SET ${set} WHERE id = $1::uuid`, id, ...values)
const tag = (prefix: string): string => `${prefix}-${randomUUID().slice(0, 8)}`

/** The owner, with every trigger off for one statement (set-up only). */
async function replica(text: string, values: unknown[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(text, values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

/** A copy of SEED-SO-0001 planted with `changes` (its own id and number, no quote version or customer number); its id. */
async function plantOrder(changes: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  const row = { id, number: tag('SEED-N16'), quoteVersionId: null, customerSeq: null, ...changes }
  await replica(`INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(r) || $1::jsonb FROM "SalesOrder" r WHERE r.id = $2::uuid))`, [JSON.stringify(row), sales.orderId])
  return id
}

/** The order's company and customer, as the step row carries them. */
async function orderOf(orderId: string): Promise<{ companyId: string; partyId: string; status: string }> {
  const [row] = await admin(`SELECT "companyId"::text AS "companyId", "partyId"::text AS "partyId", status::text AS status FROM "SalesOrder" WHERE id = $1::uuid`, [orderId])
  return row as { companyId: string; partyId: string; status: string }
}

/** A step set by hand on `orderId` in the office (the facts' step read from the order); its id. */
async function setStep(orderId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const order = await orderOf(orderId)
  const id = randomUUID()
  expect(await insert(office(), 'SalesOrderStepSet', { id, companyId: order.companyId, partyId: order.partyId, orderId, step: 'SHIPPED', factStatusAtSet: order.status, reason: 'Made-up: the courier took it on Monday', showCustomer: true, setById: a.actorId, ...extra })).toBe(1)
  return id
}
const refusedSet = (orderId: string, extra: Record<string, unknown>) =>
  orderOf(orderId).then((order) => insert(office(), 'SalesOrderStepSet', { id: randomUUID(), companyId: order.companyId, partyId: order.partyId, orderId, step: 'SHIPPED', factStatusAtSet: order.status, reason: 'Made-up reason', showCustomer: true, setById: a.actorId, ...extra }))
const endOf = async (id: string) =>
  (await admin(`SELECT "endedAt" IS NOT NULL AS ended, "endedHow"::text AS how, "endedById"::text AS by FROM "SalesOrderStepSet" WHERE id = $1::uuid`, [id]))[0]

beforeAll(async () => {
  db = await migratedDatabase('n16stepset')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  sales = await seedSales({ db: factory, namespace: NS })
}, 600_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('S1 — a step set by hand (INSERT)', () => {
  it('the office sets one of the five steps on an open order, with its reason and the facts of the moment; one standing per order', async () => {
    const order = await plantOrder()
    const first = await setStep(order)
    expect(await endOf(first)).toEqual({ ended: false, how: null, by: null })
    // A second standing row on the same order: the partial unique index (the API ends the first REPLACED before).
    await expect(setStep(order, { step: 'DELIVERED' })).rejects.toThrow(UNIQUE)
  })

  it('refuses a step that is not one of the five, a row born ended, a short reason, the facts of another moment, the facts\' own step', async () => {
    const order = await plantOrder()
    await expect(refusedSet(order, { step: 'CLOSED' })).rejects.toThrow(STEP_KIND)
    await expect(refusedSet(order, { endedAt: new Date().toISOString(), endedHow: 'UNDONE', endedById: a.actorId })).rejects.toThrow(STARTS_STANDING)
    await expect(refusedSet(order, { reason: ' a ' })).rejects.toThrow(REASON)
    await expect(refusedSet(order, { reason: 'x'.repeat(501) })).rejects.toThrow(REASON)
    await expect(refusedSet(order, { factStatusAtSet: 'READY' })).rejects.toThrow(KEEPS_FACTS)
    await expect(refusedSet(order, { step: 'CONFIRMED' })).rejects.toThrow(ALREADY)
  })

  it('never on a closed or a cancelled order', async () => {
    const closed = await plantOrder({ status: 'CLOSED', closedAt: new Date().toISOString() })
    await expect(refusedSet(closed, { step: 'DELIVERED' })).rejects.toThrow(NOT_OPEN)
    const cancelled = await plantOrder({ status: 'CANCELLED', closedAt: new Date().toISOString(), cancelReason: 'Made-up cancel' })
    await expect(refusedSet(cancelled, {})).rejects.toThrow(NOT_OPEN)
  })
})

describe('S2 — append-only; the end set once', () => {
  it('never deleted or truncated (not even by the owner); step, reason, tick and who never change', async () => {
    const id = await setStep(await plantOrder())
    // The office has no DELETE grant on it at all (refused before the guard); the owner has, and the guard refuses it.
    await expect(run(office(), `DELETE FROM "SalesOrderStepSet" WHERE id = $1::uuid`, id)).rejects.toThrow(DENIED)
    await expect(db.admin.query(`DELETE FROM "SalesOrderStepSet" WHERE id = $1::uuid`, [id])).rejects.toThrow(NEVER_DELETED)
    await expect(db.admin.query(`TRUNCATE "SalesOrderStepSet"`)).rejects.toThrow(NEVER_TRUNCATED)
    await expect(update(office(), 'SalesOrderStepSet', id, `step = 'DELIVERED'`)).rejects.toThrow(NEVER_CHANGES)
    await expect(update(office(), 'SalesOrderStepSet', id, `reason = 'Made-up other reason'`)).rejects.toThrow(NEVER_CHANGES)
    await expect(update(office(), 'SalesOrderStepSet', id, `"showCustomer" = false`)).rejects.toThrow(NEVER_CHANGES)
  })

  it('Undo: ended once with when, how and the office person; a new move may stand after it; the end never changes again', async () => {
    const order = await plantOrder()
    const id = await setStep(order)
    await expect(update(office(), 'SalesOrderStepSet', id, `"endedAt" = now()`)).rejects.toThrow(END_TOGETHER)
    await expect(update(office(), 'SalesOrderStepSet', id, `"endedAt" = now(), "endedHow" = 'UNDONE'`)).rejects.toThrow(FACTS_NO_PERSON)
    await expect(update(office(), 'SalesOrderStepSet', id, `"endedAt" = now(), "endedHow" = 'FACTS'`)).rejects.toThrow(FACTS_ONLY_MOVED)
    await expect(update(office(), 'SalesOrderStepSet', id, `"endedAt" = now(), "endedHow" = 'FACTS', "endedById" = $2::uuid`, a.actorId)).rejects.toThrow(FACTS_NO_PERSON)
    expect(await update(office(), 'SalesOrderStepSet', id, `"endedAt" = now(), "endedHow" = 'UNDONE', "endedById" = $2::uuid`, a.actorId)).toBe(1)
    expect(await endOf(id)).toEqual({ ended: true, how: 'UNDONE', by: a.actorId })
    await expect(update(office(), 'SalesOrderStepSet', id, `"endedHow" = 'REPLACED'`)).rejects.toThrow(ENDED)
    // Undone: the order shows its facts again; a new move may stand.
    const again = await setStep(order, { step: 'READY' })
    expect(await endOf(again)).toMatchObject({ ended: false })
  })

  it('a later move: the standing row ends REPLACED by the office person, then the new one stands (the API\'s order)', async () => {
    const order = await plantOrder()
    const first = await setStep(order, { step: 'IN_PRODUCTION' })
    expect(await update(office(), 'SalesOrderStepSet', first, `"endedAt" = now(), "endedHow" = 'REPLACED', "endedById" = $2::uuid`, a.actorId)).toBe(1)
    const second = await setStep(order, { step: 'READY' })
    expect([await endOf(first), await endOf(second)]).toEqual([{ ended: true, how: 'REPLACED', by: a.actorId }, { ended: false, how: null, by: null }])
  })
})

describe('S3 — the facts take over by themselves', () => {
  it('the order\'s real step moves → its standing row ends FACTS, no person; the status writer needs no change; an ended row stays', async () => {
    const order = await plantOrder()
    const undone = await setStep(order, { step: 'READY' })
    expect(await update(office(), 'SalesOrderStepSet', undone, `"endedAt" = now(), "endedHow" = 'UNDONE', "endedById" = $2::uuid`, a.actorId)).toBe(1)
    const standing = await setStep(order, { step: 'SHIPPED' })
    // The office moves the facts (any writer of the status, in its own office scope).
    expect(await update(office(), 'SalesOrder', order, `status = 'IN_PRODUCTION', version = version + 1`)).toBe(1)
    expect(await endOf(standing)).toEqual({ ended: true, how: 'FACTS', by: null })
    expect(await endOf(undone)).toEqual({ ended: true, how: 'UNDONE', by: a.actorId })
    // A save that keeps the status ends nothing.
    const next = await setStep(order, { step: 'SHIPPED' })
    expect(await update(office(), 'SalesOrder', order, `version = version + 1`)).toBe(1)
    expect(await endOf(next)).toMatchObject({ ended: false })
    // The step set by hand never wrote the order's status.
    expect((await orderOf(order)).status).toBe('IN_PRODUCTION')
  })
})

describe('S4 — the walls: the customer, brand B, the floor', () => {
  it('the customer reads its own SHOWN rows, only the plain step and when; never the reason, who, group, facts or how; an unticked row is invisible', async () => {
    const order = await plantOrder()
    const hidden = await setStep(order, { step: 'READY', showCustomer: false })
    expect(await update(office(), 'SalesOrderStepSet', hidden, `"endedAt" = now(), "endedHow" = 'UNDONE', "endedById" = $2::uuid`, a.actorId)).toBe(1)
    const shown = await setStep(order, { step: 'SHIPPED', groupId: randomUUID() })
    const read = await sql(partner(P1), `SELECT id::text AS id, step::text AS step, "setAt" IS NOT NULL AS "set", "endedAt" FROM "SalesOrderStepSet" WHERE "orderId" = $1::uuid`, order)
    expect(read).toEqual([{ id: shown, step: 'SHIPPED', set: true, endedAt: null }])
    for (const column of ['reason', 'setById', 'groupId', 'factStatusAtSet', 'endedHow', 'endedById'])
      await expect(sql(partner(P1), `SELECT "${column}" FROM "SalesOrderStepSet" WHERE id = $1::uuid`, shown), column).rejects.toThrow(DENIED)
    // Read only: the customer writes nothing.
    await expect(run(partner(P1), `UPDATE "SalesOrderStepSet" SET "endedAt" = now() WHERE id = $1::uuid`, shown)).rejects.toThrow(DENIED)
  })

  it('brand B never reads, counts or guesses A\'s rows, and cannot hang a row of its own on A\'s order', async () => {
    const ofA = await plantOrder()
    await setStep(ofA, { step: 'SHIPPED' })
    const ofB = await plantOrder({ partyId: P2 })
    await setStep(ofB, { step: 'READY' })
    expect(await sql(partner(P2), `SELECT count(*)::int AS n FROM "SalesOrderStepSet" WHERE "orderId" = $1::uuid`, ofA)).toEqual([{ n: 0 }])
    expect(await sql(partner(P2), `SELECT "orderId"::text AS "orderId" FROM "SalesOrderStepSet"`)).toEqual([{ orderId: ofB }])
    expect(await sql(partner(P1), `SELECT count(*)::int AS n FROM "SalesOrderStepSet" WHERE "orderId" = $1::uuid`, ofB)).toEqual([{ n: 0 }])
    // A row naming B as the customer of an order of A: the order's composite key refuses it. An order of A with no step standing
    // (ofA has one: the one-standing index would refuse the row before the key is read).
    const freeOfA = await plantOrder()
    const order = await orderOf(freeOfA)
    await expect(insert(office(), 'SalesOrderStepSet', { id: randomUUID(), companyId: order.companyId, partyId: P2, orderId: freeOfA, step: 'READY', factStatusAtSet: 'CONFIRMED', reason: 'Made-up wrong customer', showCustomer: true, setById: a.actorId })).rejects.toThrow(FOREIGN)
  })

  it('the floor reads nothing (no grant)', async () => {
    await setStep(await plantOrder())
    await expect(sql(floor(), `SELECT id FROM "SalesOrderStepSet" LIMIT 1`)).rejects.toThrow(DENIED)
  })
})
