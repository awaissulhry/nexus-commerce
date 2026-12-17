import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../../core/command'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { systemContext } from '../../../platform/outbox/system'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { urgencyWorld, type UrgencyWorld } from '../../production/testing/urgency-world'
import { askHandlers } from '../orders/asks-follow'
import { cancelOrderInCommand } from '../orders/moves'
import { readOrder } from '../orders/store'

/**
 * s2-lines-tabs (owner round 2026-12-17, session 2 PR 3) — no new line a customer asked for stays "asked" on an order that ended, on the
 * world of the customer requests (production/testing/urgency-world: brand A and brand B, the real app, people signed in). Every name is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/line-asks/ended-with-order`.
 *
 *   person   a person cancels the order: its waiting asks are REFUSED by that person, with the cancel's words
 *   system   the system cancels it: WITHDRAWN in the same command, nobody named, the history says the order ended and why
 *   closed   an order shipped and closed while an ask waits: WITHDRAWN by the worker; a second run changes nothing
 *   late     an ask written at the moment of the cancel (it waits on a CANCELLED order): the worker ends it too
 *   database the factory withdraws no ask of an open order; an ask that ended never changes again
 *   wall     the other customer's waiting ask is not touched by any of it
 */

type Json = Record<string, any>
const NS = 's2-asks-ended'
let world: UrgencyWorld
let system: CommandCaller
let manager: Awaited<ReturnType<UrgencyWorld['officePerson']>>
let buyerA: Awaited<ReturnType<UrgencyWorld['portalPerson']>>
let buyerB: Awaited<ReturnType<UrgencyWorld['portalPerson']>>
let others: { orderId: string; askId: string }

const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await world.admin<R>(sql, values))[0]!
const askRow = (id: string) => one(`SELECT status::text AS status, "refuseReason" AS reason, "answeredById" AS by, "withdrawnAt" IS NOT NULL AS ended, version FROM "OrderLineAsk" WHERE id = $1`, [id])
const historyOf = (orderId: string, action: string) => one<{ after: Json; reason: string | null; audience: string }>(`SELECT after, reason, audience::text AS audience FROM "AuditLog" WHERE "recordId" = $1 AND action = $2 ORDER BY at DESC, id DESC LIMIT 1`, [orderId, action])
const stillAsked = async (orderId: string): Promise<number> => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "OrderLineAsk" WHERE "orderId" = $1 AND status = 'ASKED'`, [orderId])).n

/** An order of the customer with one new line that waits. */
async function waitingLine(person: typeof buyerA, partyId: string, label: string): Promise<{ orderId: string; askId: string }> {
  const { orderId } = await world.addOrder(partyId, label, '2026-10-01')
  const answer = await person.browser.send('PUT', `/portal/sales-orders/${orderId}/line-asks/rows`, { rows: [{ key: 'r1', kind: 'DESCRIBED', description: `Made-up bag ${label}` }] })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  expect((answer.body as Json).rows).toMatchObject([{ key: 'r1', ok: true }])
  return { orderId, askId: (answer.body as Json).rows[0].askId }
}
/** The worker's handler, as the outbox hands it the order's move. */
async function ended(orderId: string, to: 'CANCELLED' | 'CLOSED'): Promise<void> {
  const handler = askHandlers().find((entry) => entry.name === 'sales.asksEndWithOrder')!
  await handler.handle({ eventId: newId(), type: 'sales_order.status_changed', version: 1, tenantId: world.ids.tenantId, payload: { orderId, to } } as never, { caller: system, attempt: 1 } as never)
}
const officeWrite = (askId: string) =>
  world.h.database.withScope({ audience: 'office', tenantId: world.ids.tenantId, actorId: manager.id }, (client) =>
    client.orderLineAsk.update({ where: { id: askId }, data: { status: 'WITHDRAWN', withdrawnAt: world.h.clock.now(), updatedAt: world.h.clock.now(), version: { increment: 1 } }, select: { id: true } }),
  )

beforeAll(async () => {
  world = await urgencyWorld('s2_asks_ended', NS)
  manager = await world.officePerson('olga.owner@s2-ended.example.com', 'owner')
  buyerA = await world.portalPerson('anna.buyer@s2-ended-alpha.example.com', world.ids.a, ['customer-buyer'])
  buyerB = await world.portalPerson('bea.buyer@s2-ended-beta.example.com', world.ids.b, ['customer-buyer'])
  system = callerFor(world.h.database, systemContext(world.ids.tenantId, newId()))
  others = await waitingLine(buyerB, world.ids.b, 'OTHER')
}, 600_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  await world?.close()
})

describe('a new line that waits when its order ends', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('person: refused by who cancels, with the cancel\'s words', async () => {
    const { orderId, askId } = await waitingLine(buyerA, world.ids.a, 'PERSON')
    const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])
    const answer = await manager.browser.send('POST', `/sales/orders/${orderId}/cancel`, { version, reason: 'Made-up: the event was called off.' }, { headers: { 'idempotency-key': newId() } })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(await askRow(askId)).toMatchObject({ status: 'REFUSED', by: manager.id, ended: false, reason: expect.stringContaining('Made-up: the event was called off.') })
    await ended(orderId, 'CANCELLED')
    expect(await askRow(askId)).toMatchObject({ status: 'REFUSED', version: 2 }) // the worker finds nothing that waits
  })

  it('system: withdrawn with the order in the same command, nobody named, the history says why', async () => {
    const { orderId, askId } = await waitingLine(buyerA, world.ids.a, 'SYSTEM')
    await runCommand(system, { name: 'test.systemCancel', input: { orderId } }, async (tools) => {
      const order = (await readOrder(tools.tx, orderId))!
      return cancelOrderInCommand(tools, world.ids.tenantId, order, { reason: 'Made-up: nobody paid.' }, { workOrders: 'later' })
    }, { ...COMMAND_SETTINGS, clock: world.h.clock })
    expect(await askRow(askId)).toMatchObject({ status: 'WITHDRAWN', by: null, reason: null, ended: true, version: 2 })
    const history = await historyOf(orderId, 'orders.lineAskWithdrawn')
    expect(history.after).toMatchObject({ askId, status: 'WITHDRAWN', endedWithOrder: true, why: expect.stringContaining('Made-up: nobody paid.') })
    expect(history.reason).toBe(history.after.why)
    expect(await stillAsked(orderId)).toBe(0)
  })

  it('closed: the worker withdraws it once the order is closed, with why; again changes nothing', async () => {
    const { orderId, askId } = await waitingLine(buyerA, world.ids.a, 'CLOSED')
    await world.replica([{ sql: `UPDATE "SalesOrder" SET status = 'SHIPPED' WHERE id = $1`, values: [orderId] }])
    const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])
    const answer = await manager.browser.send('POST', `/sales/orders/${orderId}/close`, { version, reason: 'Made-up: settled by hand.' }, { headers: { 'idempotency-key': newId() } })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    await ended(orderId, 'CLOSED')
    expect(await askRow(askId)).toMatchObject({ status: 'WITHDRAWN', by: null, ended: true, version: 2 })
    expect((await historyOf(orderId, 'orders.lineAskWithdrawn')).after).toMatchObject({ endedWithOrder: true, why: expect.stringMatching(/^(The order was closed|L’ordine è stato chiuso)/) })
    expect((await historyOf(orderId, 'orders.endAsks')).after).toMatchObject({ lineAskIds: [askId] })
    await ended(orderId, 'CLOSED')
    expect(await askRow(askId)).toMatchObject({ version: 2 })
    // The customer reads it, and asks nothing more on a closed order.
    const read = await buyerA.browser.send('GET', `/portal/sales-orders/${orderId}/line-asks`)
    expect((read.body as Json).asks).toMatchObject([{ id: askId, status: 'WITHDRAWN' }])
    expect((read.body as Json).newLines.possible).toBe(false)
  })

  it('late: one that still waits on a cancelled order (written at the same moment) is ended by the worker', async () => {
    const { orderId, askId } = await waitingLine(buyerA, world.ids.a, 'LATE')
    await world.replica([{ sql: `UPDATE "SalesOrder" SET status = 'CANCELLED', "cancelReason" = 'Made-up: at the same moment.' WHERE id = $1`, values: [orderId] }])
    await ended(orderId, 'CANCELLED')
    expect(await askRow(askId)).toMatchObject({ status: 'WITHDRAWN', ended: true })
  })

  it('database: the factory withdraws no ask of an open order; one that ended never changes again', async () => {
    const { orderId, askId } = await waitingLine(buyerA, world.ids.a, 'OPEN')
    await expect(officeWrite(askId)).rejects.toThrow(/only when its order is CANCELLED or CLOSED/)
    expect(await askRow(askId)).toMatchObject({ status: 'ASKED', version: 1 })
    await world.replica([{ sql: `UPDATE "SalesOrder" SET status = 'CLOSED' WHERE id = $1`, values: [orderId] }])
    await officeWrite(askId)
    await expect(officeWrite(askId)).rejects.toThrow(/never changes again/)
  })

  it('wall: the other customer\'s ask still waits', async () => {
    expect(await askRow(others.askId)).toMatchObject({ status: 'ASKED', version: 1 })
    expect(await stillAsked(others.orderId)).toBe(1)
  })
})
