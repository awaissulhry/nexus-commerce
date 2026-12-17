import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, type CommandCaller } from '../../../core/command'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { urgencyWorld, type UrgencyWorld } from '../../production/testing/urgency-world'

/**
 * s2-lines-tabs (owner round 2026-12-17, session 2 PR 3) — a Confirm of new lines that raises the total asks the customer to accept the
 * new version by itself, on the world of the customer requests (production/testing/urgency-world: brand A and brand B, the real app,
 * people signed in). Every name and price is made up. Written, not run. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/line-asks/ask-the-yes`.
 *
 *   up      two new lines in one Confirm, the total up: ONE ask, for the people who see prices; no amount in it or in its notice; B: 404
 *   again   the next Confirm that raises it: the older ask is taken back in the same step, one stays open, on the newest version
 *   none    a new line with its price to follow: nobody is asked and the order waits for nothing; its price typed later on Prices: asked
 *   hand    the customer's yes recorded by hand by another office person clears the wait: the office is never stuck on it
 */

type Json = Record<string, any>
type Office = Awaited<ReturnType<UrgencyWorld['officePerson']>>
type Portal = Awaited<ReturnType<UrgencyWorld['portalPerson']>>

const NS = 's2-ask-the-yes'
const AMOUNT = /€|EUR|\d+[.,]\d\d\b|netAmount|grossAmount|unitPrice/
let world: UrgencyWorld
let system: CommandCaller
let sales: Office
let owner: Office
let boss: Office
let buyerA: Portal
let productionA: Portal
let buyerB: Portal
let style: { styleId: string; colourwayId: string }

const admin = <R = Json>(sql: string, values: unknown[] = []) => world.admin<R>(sql, values)
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
async function send(person: Office | Portal, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const answer = method === 'GET' ? await person.browser.send('GET', url) : await person.browser.send(method, url, body ?? {}, { headers: { 'idempotency-key': `s2-${newId()}` } })
  return { status: answer.status, body: answer.body as Json }
}
async function ok(person: Office | Portal, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Json> {
  const answer = await send(person, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200)
  return answer.body
}

/** The customer asks for these new lines; each as the office confirms it (with a price, or none). */
async function asked(orderId: string, count: number, unitPrice?: string): Promise<Json[]> {
  const rows = Array.from({ length: count }, (_, index) => ({ key: `r-${newId()}`, kind: 'DESCRIBED', description: `Made-up jacket ${index + 1}`, size: '52', pieces: 2 }))
  const answer = await ok(buyerA, 'PUT', `/portal/sales-orders/${orderId}/line-asks/rows`, { rows })
  expect(answer.rows.map((row: Json) => row.ok)).toEqual(rows.map(() => true))
  return answer.rows.map((row: Json) => ({ askId: row.askId, version: 1, ...style, ...(unitPrice ? { unitPrice } : {}) }))
}
const waits = async (orderId: string): Promise<boolean> => (await one<{ waits: boolean }>('SELECT "reapprovalNeededAt" IS NOT NULL AS waits FROM "SalesOrder" WHERE id = $1', [orderId])).waits
interface Ask { readonly id: string; readonly status: string; readonly version: number; readonly revision: number; readonly question: string }
const asksOf = (orderId: string) =>
  admin<Ask>(`SELECT r.id, r.status::text AS status, r.version, a.revision, r.question FROM "ApprovalRequest" r JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.kind = 'REVISED_ORDER' AND a."orderId" = $1 ORDER BY a.revision, r."createdAt"`, [orderId])
const newestOf = async (orderId: string): Promise<number> => (await one<{ n: number }>('SELECT max(revision)::int AS n FROM "SalesOrderAmendment" WHERE "orderId" = $1', [orderId])).n

beforeAll(async () => {
  world = await urgencyWorld('s2_ask_the_yes', NS)
  sales = await world.officePerson('sara.sales@s2-yes.example.com', 'sales')
  owner = await world.officePerson('olga.owner@s2-yes.example.com', 'owner')
  boss = await world.officePerson('mara.manager@s2-yes.example.com', 'production_manager')
  buyerA = await world.portalPerson('anna.buyer@s2-yes-alpha.example.com', world.ids.a, ['customer-buyer', 'partner-approve'])
  productionA = await world.portalPerson('paolo.production@s2-yes-alpha.example.com', world.ids.a, ['customer-production', 'partner-approve'])
  buyerB = await world.portalPerson('bea.buyer@s2-yes-beta.example.com', world.ids.b, ['customer-buyer', 'partner-approve'])
  system = callerFor(world.h.database, systemContext(world.ids.tenantId, newId()))
  style = { styleId: world.w.styleId, colourwayId: (await one<{ id: string }>('SELECT id FROM "Colourway" WHERE "styleId" = $1 LIMIT 1', [world.w.styleId])).id }
}, 600_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  await world?.close()
})

describe('the customer’s yes to the new total', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('up, again, hand: ONE ask for a Confirm of two lines, replaced by the next, answered by hand', async () => {
    const { orderId } = await world.addOrder(world.ids.a, 'UP', '2026-10-01')
    const done = (await ok(owner, 'POST', `/sales/orders/${orderId}/line-asks/confirm`, { asks: await asked(orderId, 2, '150') })).confirmed
    expect([done.lines.length, done.askedCustomer, await waits(orderId)]).toEqual([2, true, true])
    const [first, ...more] = await asksOf(orderId)
    expect([first!.status, first!.revision, more]).toEqual(['OPEN', await newestOf(orderId), []])
    expect(first!.question).not.toMatch(AMOUNT)

    // Who sees prices answers it; who does not, and the other customer, do not.
    expect((await ok(buyerA, 'GET', `/portal/approvals/${first!.id}`)).may.answer).toBe(true)
    expect((await send(buyerB, 'GET', `/portal/approvals/${first!.id}`)).status).toBe(404)
    const event = await one<{ id: string; type: string; companyId: string | null; payload: Json }>(`SELECT id, type, "companyId", payload FROM "OutboxEvent" WHERE type = 'partner_task.opened' ORDER BY "occurredAt" DESC, id DESC LIMIT 1`)
    await partnerFanOut(system, { eventId: event.id, type: event.type, version: 1, tenantId: world.ids.tenantId, companyId: event.companyId, siteId: null, payload: event.payload } as never, { clock: world.h.clock, unsubscribeKey: unsubscribeKeyOf(world.h.auth.secrets) })
    const told = await admin<Json>('SELECT "userId", "messageKey", "recordLabel", params FROM "Notification" WHERE "eventId" = $1', [event.id])
    expect(told.map((row) => row.userId)).toEqual([buyerA.id])
    expect(told.map((row) => row.userId)).not.toContain(productionA.id)
    expect(JSON.stringify(told)).not.toMatch(AMOUNT)

    // The next Confirm raises it again: the older ask can no longer be answered, so it is taken back and the newest version is asked.
    await ok(owner, 'POST', `/sales/orders/${orderId}/line-asks/confirm`, { asks: await asked(orderId, 1, '150') })
    const asks = await asksOf(orderId)
    expect(asks.map((row) => [row.id === first!.id, row.status])).toEqual([[true, 'WITHDRAWN'], [false, 'OPEN']])
    expect(asks[1]!.revision).toBe(await newestOf(orderId))

    await boss.stepUp()
    await ok(boss, 'POST', `/approvals-out/${asks[1]!.id}/decide-for-party`, { version: asks[1]!.version, decision: 'APPROVED', typedName: 'Mara Manager', reason: 'Made-up: their buyer said yes on the phone.', override: { codes: ['OWN_WORD'], reason: 'Made-up: their buyer said yes on the phone.' } })
    expect(await waits(orderId)).toBe(false)
  })

  it('none: no price yet asks nobody and leaves nothing waiting; the price typed later asks, each time once', async () => {
    const { orderId } = await world.addOrder(world.ids.a, 'NONE', '2026-10-01')
    const override = { codes: ['PRICE_TO_FOLLOW'], reason: 'Made-up: the owner sets the price tomorrow.' }
    const answer = await ok(sales, 'POST', `/sales/orders/${orderId}/line-asks/confirm`, { asks: await asked(orderId, 1), override })
    expect(JSON.stringify(answer)).not.toMatch(/€|netAmount|grossAmount|unitPrice/)
    expect([answer.confirmed.askedCustomer, await waits(orderId), await asksOf(orderId)]).toEqual([false, false, []])

    const lineId = answer.confirmed.lines[0].lineId as string
    for (const [price, statuses] of [['150', ['OPEN']], ['175', ['WITHDRAWN', 'OPEN']]] as const) {
      const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [lineId])
      await ok(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, price, version })
      expect(await waits(orderId)).toBe(true)
      const asks = await asksOf(orderId)
      expect(asks.map((row) => row.status)).toEqual(statuses)
      expect(asks.at(-1)!.revision).toBe(await newestOf(orderId))
      expect(asks.at(-1)!.question).not.toMatch(AMOUNT)
    }
  })

  it('theirs: the price the customer typed for its line is its yes; one we typed for it is not', async () => {
    const { orderId, lineId } = await world.addOrder(world.ids.a, 'THEIRS', '2026-10-01')
    const line = await one<{ version: number; quantity: number }>('SELECT version, quantity FROM "SalesOrderLine" WHERE id = $1', [lineId])
    const type = async (price: string) => ok(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, price, version: (await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [lineId])).version })
    const row = async (source: 'PORTAL' | 'OFFICE', amount: number) => {
      await admin('DELETE FROM "OrderBrandPrice" WHERE "salesOrderLineId" = $1', [lineId])
      await admin(
        `INSERT INTO "OrderBrandPrice" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "netAmount", currency, source, "enteredById", version, "createdAt", "updatedAt") SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, $2, $3, o.currency, $4::"OrderBrandPriceSource", $5, 1, now(), now() FROM "SalesOrder" o WHERE o.id = $6`,
        [newId(), lineId, amount, source, source === 'OFFICE' ? owner.id : null, orderId],
      )
    }
    // Their own price is a line total: our unit price makes the same amount.
    await row('PORTAL', 310 * 100 * line.quantity)
    await type('310')
    expect([await waits(orderId), await asksOf(orderId)]).toEqual([false, []])
    // The same on a price an office person typed for them: asked.
    await row('OFFICE', 320 * 100 * line.quantity)
    await type('320')
    expect([await waits(orderId), (await asksOf(orderId)).map((ask) => ask.status)]).toEqual([true, ['OPEN']])
  })
})
