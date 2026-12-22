import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { isHandStep, STEP_SET_REFUSAL_WORDS } from '@nexus/factory-domain/sales/orders/step-set'
import { officeWorld, type OfficeWorld } from './testing/office-world'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; D1, D4): the API of the move, through the real app on a migrated,
 * seeded database (testing/office-world.ts: P1's SEED-SO-0001..0003, the people `stepper` — orders.step everywhere — and `stepP4` —
 * orders.step over another customer only; `sales` has orders.manage but not orders.step).
 *   - ST-1 the right: orders.step only (the Owner for now); Sales gets 403 on every door.
 *   - ST-2 set one: the order shows the step, its status (the facts) never changes; one standing row; the audit key is `step`
 *          (never `status`); the event sales_order.step_set; an internal note on the order; NOTHING else moves — stock, work
 *          orders, shipments, invoices, payments, mails, milestones.
 *   - ST-3 the refusals in words: the facts' own step, the same step again, a stale version, a short reason.
 *   - ST-4 Undo: the order shows its facts again; the row ends UNDONE by the person; event sales_order.step_undone; audit `step`.
 *   - ST-5 many: at most 50; one reason, one group; an order that may not move stays, told in words; Undo undoes the group as one.
 *   - ST-8 a retry (the same Idempotency-Key) of a move of many, and of its Undo, reads the same answer: one group, one move, one undo.
 *   - ST-9 the customer's live message: a step not shown that takes the place of a shown one still tells the customer's pages to read again.
 *   - ST-6 the brand wall: a person limited to another customer neither moves nor names A's orders (404; counted only).
 *   - ST-7 the facts take over: the status moves → the hand step ends by itself; the record shows the facts.
 * Every name is made up. Not run in the build (Owner rule: PG tests at the very end).
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

const S = '/sales/orders'
const REASON = 'Made-up: the courier took it on Monday'
const orderOf = async (id: string) =>
  (await w.admin<{ status: string; version: number; number: string }>(`SELECT status::text AS status, version, number FROM "SalesOrder" WHERE id = $1`, [id]))[0]!
const standingOf = async (id: string) =>
  w.admin<{ id: string; step: string; groupId: string | null; setById: string }>(`SELECT id, step::text AS step, "groupId", "setById" FROM "SalesOrderStepSet" WHERE "orderId" = $1 AND "endedAt" IS NULL`, [id])
const countOf = async (table: string) => (await w.admin<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE "tenantId" = $1`, [w.tenant]))[0]!.n
/** The tables the move never writes: stock, work, shipments, DDT, invoices, payments, mails, milestones. */
const UNTOUCHED = ['StockMove', 'WorkOrder', 'Shipment', 'Invoice', 'Payment', 'EmailOutbound', 'SalesOrderMilestone'] as const
const untouched = async () => Object.fromEntries(await Promise.all(UNTOUCHED.map(async (table) => [table, await countOf(table)] as const)))
/** A step other than the order's facts (and not READY: kept for the stays). */
const otherThan = (status: string): string => (status === 'SHIPPED' ? 'DELIVERED' : 'SHIPPED')

beforeAll(async () => {
  w = await officeWorld('n16-steps')
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

describe('ST-1 the right', () => {
  it('Sales (orders.manage, no orders.step) is refused on every door; the stepper is not', async () => {
    const order = await orderOf(w.ids.so1)
    expect((await w.post('sales', `${S}/${w.ids.so1}/step`, { version: order.version, step: otherThan(order.status), reason: REASON })).statusCode).toBe(403)
    expect((await w.post('sales', `${S}/${w.ids.so1}/step/undo`, { version: order.version })).statusCode).toBe(403)
    expect((await w.post('sales', `${S}/step-many`, { orderIds: [w.ids.so1], step: otherThan(order.status), reason: REASON })).statusCode).toBe(403)
    expect((await w.post('sales', `${S}/step-many/${newId()}/undo`)).statusCode).toBe(403)
    expect(await standingOf(w.ids.so1)).toEqual([])
  })
})

describe('ST-2 + ST-4 set one, then Undo', () => {
  it('shows the step; the facts, stock, work, shipments, invoices, payments, mails and milestones never move; audit `step`; the event; Undo', async () => {
    const before = await orderOf(w.ids.so1)
    const counts = await untouched()
    const step = otherThan(before.status)
    const set = await w.post('stepper', `${S}/${w.ids.so1}/step`, { version: before.version, step, reason: REASON, showCustomer: true })
    expect(set.statusCode, set.body.slice(0, 400)).toBe(200)
    const order = set.json().order
    expect(order).toMatchObject({ id: w.ids.so1, status: before.status, version: before.version + 1, stepByHand: { step, factStatus: before.status, reason: REASON, showCustomer: true, group: null } })
    expect(order.stepByHand.setBy).toMatchObject({ id: w.people.stepper })
    // The facts' step never written; one standing row; nothing else moved.
    expect((await orderOf(w.ids.so1)).status).toBe(before.status)
    expect(await standingOf(w.ids.so1)).toEqual([expect.objectContaining({ step, groupId: null, setById: w.people.stepper })])
    expect(await untouched()).toEqual(counts)
    // The audit key is `step`, never `status`; the event is its own (never status_changed).
    const [audit] = await w.admin<{ before: Record<string, unknown>; after: Record<string, unknown> }>(`SELECT before, after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.setStep' AND "recordId" = $2`, [w.tenant, w.ids.so1])
    expect(audit?.after).toMatchObject({ step })
    expect(Object.keys(audit?.after ?? {})).not.toContain('status')
    expect(await w.admin(`SELECT type FROM "OutboxEvent" WHERE "tenantId" = $1 AND type IN ('sales_order.step_set', 'sales_order.status_changed') AND payload->>'orderId' = $2`, [w.tenant, w.ids.so1])).toEqual([{ type: 'sales_order.step_set' }])
    // The record reads it back (GET), with who and why.
    const read = await w.get('stepper', `${S}/${w.ids.so1}`)
    expect(read.json().order.stepByHand).toMatchObject({ step, reason: REASON })
    // Sales reads the order and its hand step too (orders.view), but cannot undo it.
    expect((await w.get('sales', `${S}/${w.ids.so1}`)).json().order.stepByHand).toMatchObject({ step })

    // ST-4 Undo.
    const undo = await w.post('stepper', `${S}/${w.ids.so1}/step/undo`, { version: before.version + 1 })
    expect(undo.statusCode, undo.body.slice(0, 400)).toBe(200)
    expect(undo.json()).toMatchObject({ undone: 1, order: { status: before.status, stepByHand: null } })
    expect(await standingOf(w.ids.so1)).toEqual([])
    expect(await w.admin(`SELECT "endedHow"::text AS how, "endedById" AS by FROM "SalesOrderStepSet" WHERE "orderId" = $1`, [w.ids.so1])).toEqual([{ how: 'UNDONE', by: w.people.stepper }])
    expect(await w.admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.undoStep' AND "recordId" = $2`, [w.tenant, w.ids.so1])).toEqual([{ n: 1 }])
    expect(await w.admin(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'sales_order.step_undone' AND payload->>'orderId' = $2`, [w.tenant, w.ids.so1])).toEqual([{ n: 1 }])
    expect(await untouched()).toEqual(counts)
    // Nothing stands: a second Undo is refused in words.
    const again = await w.post('stepper', `${S}/${w.ids.so1}/step/undo`, { version: before.version + 2 })
    expect(again.statusCode).toBe(409)
    expect(again.json().error.message).toBe(STEP_SET_REFUSAL_WORDS.NONE_STANDS.en)
  })
})

describe('ST-3 the refusals', () => {
  it('the facts\' own step, the same step again, a stale version, a short reason', async () => {
    const order = await orderOf(w.ids.so3)
    const facts = await w.post('stepper', `${S}/${w.ids.so3}/step`, { version: order.version, step: order.status, reason: REASON })
    expect(facts.statusCode).toBe(409)
    expect(facts.json().error).toMatchObject({ code: 'invalid_state', message: STEP_SET_REFUSAL_WORDS.SAME_AS_FACTS.en, issues: [{ path: 'refusal/SAME_AS_FACTS' }] })
    expect((await w.post('stepper', `${S}/${w.ids.so3}/step`, { version: order.version, step: otherThan(order.status), reason: 'ab' })).statusCode).toBe(400)
    expect((await w.post('stepper', `${S}/${w.ids.so3}/step`, { version: order.version + 9, step: otherThan(order.status), reason: REASON })).statusCode).toBe(409)
    expect((await w.post('stepper', `${S}/${w.ids.so3}/step`, { version: order.version, step: otherThan(order.status), reason: REASON })).statusCode).toBe(200)
    const same = await w.post('stepper', `${S}/${w.ids.so3}/step`, { version: order.version + 1, step: otherThan(order.status), reason: REASON })
    expect(same.statusCode).toBe(409)
    expect(same.json().error.message).toBe(STEP_SET_REFUSAL_WORDS.SAME_AS_SHOWN.en)
    // A later move replaces it: the first ends REPLACED, the new one stands.
    const later = ['IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED'].find((entry) => entry !== order.status && entry !== otherThan(order.status))!
    expect((await w.post('stepper', `${S}/${w.ids.so3}/step`, { version: order.version + 1, step: later, reason: REASON })).statusCode).toBe(200)
    expect(await w.admin(`SELECT "endedHow"::text AS how FROM "SalesOrderStepSet" WHERE "orderId" = $1 ORDER BY "setAt"`, [w.ids.so3])).toEqual([{ how: 'REPLACED' }, { how: null }])
  })
})

describe('ST-5 + ST-6 many, the group, the brand wall', () => {
  it('more than 50 is refused; a person of another customer moves and names nothing of A (404)', async () => {
    const ids = Array.from({ length: 51 }, () => newId())
    expect((await w.post('stepper', `${S}/step-many`, { orderIds: ids, step: 'SHIPPED', reason: REASON })).statusCode).toBe(400)
    const walled = await w.post('stepP4', `${S}/step-many`, { orderIds: [w.ids.so1, w.ids.so2], step: 'SHIPPED', reason: REASON })
    expect(walled.statusCode).toBe(404)
    for (const id of [w.ids.so1, w.ids.so2]) expect(walled.body).not.toContain((await orderOf(id)).number)
    expect((await w.post('stepP4', `${S}/${w.ids.so1}/step`, { version: (await orderOf(w.ids.so1)).version, step: 'SHIPPED', reason: REASON })).statusCode).toBe(404)
    expect(await standingOf(w.ids.so2)).toEqual([])
  })

  it('one reason, one group; an order whose facts already say the step stays, in words; Undo undoes the group as one', async () => {
    const so1 = await orderOf(w.ids.so1)
    const so2 = await orderOf(w.ids.so2)
    const counts = await untouched()
    // One order's own facts as the target: that order stays (SAME_AS_FACTS), the other moves. The facts must be a step that may be set by
    // hand (SEED-SO-0002 is PARTLY_SHIPPED, not one of HAND_STEPS: sent as the step, the route refused the body).
    const step = isHandStep(so2.status) ? so2.status : isHandStep(so1.status) ? so1.status : 'IN_PRODUCTION'
    const many = await w.post('stepper', `${S}/step-many`, { orderIds: [w.ids.so1, w.ids.so2], step, reason: REASON, showCustomer: false })
    expect(many.statusCode, many.body.slice(0, 400)).toBe(200)
    const answer = many.json()
    expect(answer.unseen).toBe(0)
    expect([...answer.moved.map((row: { orderId: string }) => row.orderId), ...answer.stay.map((row: { orderId: string }) => row.orderId)].sort()).toEqual([w.ids.so1, w.ids.so2].sort())
    for (const stay of answer.stay) expect(stay).toMatchObject({ code: 'SAME_AS_FACTS', message: STEP_SET_REFUSAL_WORDS.SAME_AS_FACTS.en })
    const rows = await w.admin<{ groupId: string }>(`SELECT "groupId" FROM "SalesOrderStepSet" WHERE "groupId" = $1 AND "endedAt" IS NULL`, [answer.groupId])
    expect(rows).toHaveLength(answer.moved.length)
    expect((await orderOf(w.ids.so1)).status).toBe(so1.status)
    expect((await orderOf(w.ids.so2)).status).toBe(so2.status)
    expect(await untouched()).toEqual(counts)
    // Undo the group: every standing row of it ends UNDONE together, one command.
    const undo = await w.post('stepper', `${S}/step-many/${answer.groupId}/undo`)
    expect(undo.statusCode, undo.body.slice(0, 400)).toBe(200)
    expect(undo.json().undone).toHaveLength(answer.moved.length)
    expect(await w.admin(`SELECT DISTINCT "endedHow"::text AS how FROM "SalesOrderStepSet" WHERE "groupId" = $1`, [answer.groupId])).toEqual([{ how: 'UNDONE' }])
    expect(await untouched()).toEqual(counts)
  })
})

describe('ST-8 + ST-9 a retry, and who reads again', () => {
  it('the same key twice: the same group, one move; the Undo of the group the same way', async () => {
    const order = await orderOf(w.ids.so1)
    const body = { orderIds: [w.ids.so1], step: otherThan(order.status), reason: REASON, showCustomer: true }
    const first = await w.post('stepper', `${S}/step-many`, body, 'n16-retry-set')
    expect(first.statusCode, first.body.slice(0, 400)).toBe(200)
    const again = await w.post('stepper', `${S}/step-many`, body, 'n16-retry-set')
    expect(again.statusCode, again.body.slice(0, 400)).toBe(200)
    expect(again.json()).toEqual(first.json())
    const groupId = first.json().groupId as string
    expect(await w.admin(`SELECT count(*)::int AS n FROM "SalesOrderStepSet" WHERE "groupId" = $1`, [groupId])).toEqual([{ n: 1 }])
    expect(await standingOf(w.ids.so1)).toEqual([expect.objectContaining({ groupId })])
    const undo = await w.post('stepper', `${S}/step-many/${groupId}/undo`, {}, 'n16-retry-undo')
    expect(undo.statusCode, undo.body.slice(0, 400)).toBe(200)
    const undoAgain = await w.post('stepper', `${S}/step-many/${groupId}/undo`, {}, 'n16-retry-undo')
    expect(undoAgain.statusCode, undoAgain.body.slice(0, 400)).toBe(200)
    expect(undoAgain.json()).toEqual(undo.json())
    expect(await w.admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.undoStep' AND "after"->>'groupId' = $2`, [w.tenant, groupId])).toEqual([{ n: 1 }])
  })

  it('shown, then replaced by one not shown: both events tell the customer (customerReads); the next unshown one does not', async () => {
    const order = await orderOf(w.ids.so1)
    const steps = ['IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED'].filter((entry) => entry !== order.status).slice(0, 3)
    let version = order.version
    for (const [index, step] of steps.entries()) {
      const set = await w.post('stepper', `${S}/${w.ids.so1}/step`, { version, step, reason: REASON, showCustomer: index === 0 })
      expect(set.statusCode, set.body.slice(0, 400)).toBe(200)
      version += 1
    }
    const told = await w.admin(`SELECT payload->>'shown' AS shown, payload->>'customerReads' AS reads FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'sales_order.step_set' AND payload->>'orderId' = $2 AND payload->>'step' = ANY($3) ORDER BY id DESC LIMIT 3`, [w.tenant, w.ids.so1, steps])
    expect(told.reverse()).toEqual([
      { shown: 'true', reads: 'true' },
      { shown: 'false', reads: 'true' },
      { shown: 'false', reads: 'false' },
    ])
    expect((await w.post('stepper', `${S}/${w.ids.so1}/step/undo`, { version })).statusCode).toBe(200)
  })
})

describe('ST-7 the facts take over', () => {
  it('the order\'s real step moves → the hand step ends by itself (FACTS); the record shows the facts', async () => {
    const order = await orderOf(w.ids.so1)
    if (!['CONFIRMED', 'IN_PRODUCTION'].includes(order.status)) return // the seed moved it on; the DB test S3 covers the trigger
    const step = 'DELIVERED'
    expect((await w.post('stepper', `${S}/${w.ids.so1}/step`, { version: order.version, step, reason: REASON })).statusCode).toBe(200)
    const next = order.status === 'CONFIRMED' ? 'IN_PRODUCTION' : 'READY'
    // The facts move as any writer of the status moves them (the owner here, the guards and the trigger on).
    await w.admin(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus", version = version + 1 WHERE id = $1`, [w.ids.so1, next])
    expect(await standingOf(w.ids.so1)).toEqual([])
    expect(await w.admin(`SELECT "endedHow"::text AS how, "endedById" AS by FROM "SalesOrderStepSet" WHERE "orderId" = $1 AND step = 'DELIVERED'`, [w.ids.so1])).toEqual([{ how: 'FACTS', by: null }])
    expect((await w.get('stepper', `${S}/${w.ids.so1}`)).json().order).toMatchObject({ status: next, stepByHand: null })
  })
})
