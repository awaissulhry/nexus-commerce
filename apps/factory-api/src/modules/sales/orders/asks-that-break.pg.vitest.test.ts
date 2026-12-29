import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { callerFor, type CommandCaller } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { urgencyWorld, type UrgencyWorld } from '../../production/testing/urgency-world'
import { askHandlers } from './asks-follow'
import { NOTICE_PRICE_WORDS } from './notices'
import { readableText } from '../../../testing/readable'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 "The asks that break") — every ask reaches the people who can act, once, and ends by itself;
 * on the world of the customer requests (production/testing/urgency-world: brand A and brand B, the real app, portal people signed in by
 * code, office people with two-factor). The worker's part (the bells, the portal notices, the ask handlers) runs in-process over the
 * events the commands really wrote (`relay`). Written, not run (the Owner's rule). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/orders/asks-that-break`.
 *
 *   AB-1  "I paid": the people who record payments and see prices, once; never Sales, never who is limited to B; no amount in the bell
 *   AB-2  our answer to it: the customer's price holders read it with our words; words with an amount are refused; B hears nothing
 *   AB-3  a deposit asked for: one task and one notice (no amount) for the price holders; paid: done; a person without prices: nothing
 *   AB-4  D3: who asked sees prices → the accept asks nobody; who asked does not → the brand's price holders are asked at once
 *   AB-5  the customer's answer to the changed order: orders.manage over it, once each; nobody limited to B; no amount
 *   AB-6  a cancelled order asks nothing: the open ask withdrawn with why, the task gone, an answer after that refused
 *   AB-7  a counter the customer agreed, refused in one step (the yes put back, then refused); without a fresh code: nothing written
 *   AB-8  a file the customer asks us for, and a thing we asked by hand marked done: who keeps its orders, once each; nobody limited to B
 */

type Json = Record<string, any>
type Office = Awaited<ReturnType<UrgencyWorld['officePerson']>>
type Portal = Awaited<ReturnType<UrgencyWorld['portalPerson']>>
interface Event {
  readonly id: string
  readonly type: string
  readonly companyId: string | null
  readonly payload: Json
}

const NS = 's3-asks-that-break'
let world: UrgencyWorld
let sales: Office
let salesB: Office
let finance: Office
let manager: Office
let buyerA: Portal
let productionA: Portal
let buyerB: Portal
let system: CommandCaller
const orders = {} as Record<'paid' | 'seesPrices' | 'noPrices' | 'agreed', { orderId: string; number: string; lineId: string }>

const admin = <R = Json>(sql: string, values: unknown[] = []) => world.admin<R>(sql, values)
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!

async function send(person: Office | Portal, method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const answer = method === 'GET' ? await person.browser.send('GET', url) : await person.browser.send('POST', url, body ?? {}, { headers: { 'idempotency-key': `s3-${newId()}` } })
  return { status: answer.status, body: answer.body as Json }
}
async function ok(person: Office | Portal, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await send(person, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(status)
  return answer.body
}

/** The worker, in-process: every event written since the last call, to the bells, the portal notices and the ask handlers; again for what
 *  those wrote, until nothing new comes. Returns the events it relayed. */
const relayed = new Set<string>()
async function relay(): Promise<Event[]> {
  const all: Event[] = []
  for (let round = 0; round < 6; round += 1) {
    const fresh = (await admin<Event>('SELECT id, type, "companyId", payload FROM "OutboxEvent" WHERE "tenantId" = $1 ORDER BY "occurredAt", id', [world.ids.tenantId])).filter((event) => !relayed.has(event.id))
    if (fresh.length === 0) break
    for (const event of fresh) {
      relayed.add(event.id)
      const envelope = { eventId: event.id, type: event.type, version: 1, tenantId: world.ids.tenantId, companyId: event.companyId, siteId: null, payload: event.payload }
      await fanOut(system, envelope as never)
      await partnerFanOut(system, envelope as never, { clock: world.h.clock, unsubscribeKey: unsubscribeKeyOf(world.h.auth.secrets) })
      for (const handler of askHandlers()) if (handler.events.includes(event.type)) await handler.handle(envelope as never, { caller: system, attempt: 1 } as never)
    }
    all.push(...fresh)
  }
  return all
}

interface Told { readonly userId: string; readonly messageKey: string; readonly recordId: string; readonly params: Json; readonly recordLabel: string }
const toldOf = (events: readonly Event[], type: string): Promise<Told[]> =>
  admin<Told>('SELECT "userId", "messageKey", "recordId", "recordLabel", params FROM "Notification" WHERE "eventId" = ANY($1::uuid[]) ORDER BY "userId"', [events.filter((event) => event.type === type).map((event) => event.id)])
const who = (rows: readonly Told[], key: string) => rows.filter((row) => row.messageKey === key).map((row) => row.userId)
const asksOf = (orderId: string) => admin<{ id: string; status: string; version: number }>(`SELECT r.id, r.status::text AS status, r.version FROM "ApprovalRequest" r JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.kind = 'REVISED_ORDER' AND a."orderId" = $1 ORDER BY r."createdAt"`, [orderId])
const tasksOf = (recordId: string) => admin<{ id: string; status: string; sourceKey: string }>('SELECT id, status::text AS status, "sourceKey" FROM "PartnerTask" WHERE "recordId" = $1 ORDER BY "createdAt", id', [recordId])
/** Nobody of brand B was told anything by these events (the office person limited to B, B's own buyer). */
async function nothingToB(events: readonly Event[]): Promise<void> {
  const rows = await admin<{ n: number }>('SELECT count(*)::int AS n FROM "Notification" WHERE "eventId" = ANY($1::uuid[]) AND "userId" = ANY($2::uuid[])', [events.map((event) => event.id), [salesB.id, buyerB.id]])
  expect(rows[0]!.n).toBe(0)
}

beforeAll(async () => {
  world = await urgencyWorld('s3_asks_break', NS)
  for (const name of ['paid', 'seesPrices', 'noPrices', 'agreed'] as const) orders[name] = await world.addOrder(world.ids.a, name.toUpperCase(), '2026-10-01')
  // The world's order holds a priced line (4 × 100.00 + 22 % VAT) but no order totals: with none the order has nothing still to pay
  // and "I paid" is refused (NOTHING_TO_PAY). The totals of that line, as the office's own save writes them.
  await admin(`UPDATE "SalesOrder" SET "netAmount" = 40000, "vatAmount" = 8800, "grossAmount" = 48800 WHERE id = ANY($1::uuid[])`, [Object.values(orders).map((order) => order.orderId)])
  sales = await world.officePerson('sara.sales@s3-asks.example.com', 'sales')
  salesB = await world.officePerson('bruno.sales@s3-asks.example.com', 'sales', [world.ids.b])
  finance = await world.officePerson('fina.finance@s3-asks.example.com', 'finance')
  manager = await world.officePerson('olga.owner@s3-asks.example.com', 'owner')
  buyerA = await world.portalPerson('anna.buyer@s3-brand-alpha.example.com', world.ids.a, ['customer-buyer', 'partner-approve', 'partner-comment', 'partner-upload']) // upload: AB-8 asks us for a file (portal.upload)
  productionA = await world.portalPerson('paolo.production@s3-brand-alpha.example.com', world.ids.a, ['customer-production', 'partner-approve'])
  buyerB = await world.portalPerson('bea.buyer@s3-brand-beta.example.com', world.ids.b, ['customer-buyer', 'partner-approve'])
  system = callerFor(world.h.database, systemContext(world.ids.tenantId, newId()))
  // The question of a changed order is mailed from the company's conversation address (a FAKE mailbox), as reacceptance.pg sets it up.
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     SELECT $1, i."tenantId", i."companyId", 'CONVERSATION', i.domain, 'vendite@' || i.domain, i."displayName", i."displayNamePolicy", i."replyDomain", i."accountId", i."verificationStatus", i."dkimStatus", true
     FROM "EmailIdentity" i WHERE i."tenantId" = $2 AND i.kind = 'NOTIFICATION' AND NOT EXISTS (SELECT 1 FROM "EmailIdentity" e WHERE e."tenantId" = $2 AND e.kind = 'CONVERSATION') LIMIT 1`,
    [newId(), world.ids.tenantId],
  )
  await relay()
}, 600_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  await world?.close()
})

describe('AB-1, AB-2: "I paid" and our answer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let noticeId: string

  it('the people who record payments and see prices are told once; the bell names no amount', async () => {
    const paidOn = businessDate(world.h.clock.now())
    noticeId = (await ok(buyerA, 'POST', `/portal/sales-orders/${orders.paid.orderId}/payment-notices`, { stepId: null, amount: 4_321, paidOn })).id
    const events = await relay()
    const rows = await toldOf(events, 'payment_notice.sent')
    const told = who(rows, 'notifications.orders.customerPaid')
    expect(told).toEqual(expect.arrayContaining([finance.id, manager.id]))
    expect(new Set(told).size).toBe(told.length)
    for (const id of [sales.id, salesB.id]) expect(told).not.toContain(id)
    for (const row of rows) {
      expect(row).toMatchObject({ recordId: orders.paid.orderId, recordLabel: orders.paid.number })
      expect(Object.keys(row.params)).toEqual(['customer'])
      expect(readableText(row)).not.toMatch(/4321|43[.,]21/)
    }
    await nothingToB(events)
  })

  it('words with an amount are refused; "not found" with our words reaches the customer’s price holders only', async () => {
    const url = `/sales/orders/${orders.paid.orderId}/payment-notices/${noticeId}/answer`
    const refused = await send(finance, 'POST', url, { version: 1, state: 'DISMISSED', words: 'We see only € 20,00.' })
    expect([refused.status, refused.body.error.message]).toEqual([400, NOTICE_PRICE_WORDS.en])
    await ok(finance, 'POST', url, { version: 1, state: 'DISMISSED', words: 'Please send us the bank slip' })
    const events = await relay()
    const rows = await toldOf(events, 'payment_notice.answered')
    expect(who(rows, 'portal.payment.not_found')).toEqual([buyerA.id])
    expect(rows[0]!.params).toMatchObject({ reason: 'Please send us the bank slip' })
    expect(readableText(rows)).not.toMatch(/4321|43[.,]21/)
    await nothingToB(events)
  })
})

describe('AB-3: a deposit asked for', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one task and one notice for the price holders, no amount; paid: done; the person without prices gets nothing', async () => {
    const id = newId()
    const plant = async (status: string) => {
      const event = newId()
      await world.replica([
        status === 'OPEN'
          ? { sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 9876, $6, 'NONE', 'test.deposit')`, values: [id, world.ids.tenantId, world.w.companyId, world.ids.a, orders.paid.orderId, addDays(businessDate(world.h.clock.now()), 5)] }
          : { sql: `UPDATE "DepositRequest" SET status = 'PAID', "paidAt" = now(), version = version + 1 WHERE id = $1`, values: [id] },
      ])
      // The worker's trigger, as the command's own event (a status the payments module writes is planted here, its event with it).
      for (const handler of askHandlers()) if (handler.name === 'sales.customerPaysDeposit') await handler.handle({ eventId: event, type: 'deposit_request.created_for_order', payload: { orderId: orders.paid.orderId } } as never, { caller: system, attempt: 1 } as never)
    }
    await plant('OPEN')
    const task = (await tasksOf(orders.paid.orderId)).find((row) => row.sourceKey === `DepositRequest:${id}`)!
    expect(task.status).toBe('OPEN')
    const events = await relay()
    const rows = (await toldOf(events, 'partner_task.opened')).filter((row) => row.recordId === orders.paid.orderId)
    expect(rows.map((row) => row.userId)).toEqual([buyerA.id])
    expect(readableText(rows)).not.toMatch(/9876|98[.,]76/)
    const listed = async (person: Portal) => JSON.stringify(await ok(person, 'GET', '/portal/tasks'))
    expect(await listed(buyerA)).toContain(task.id)
    for (const person of [productionA, buyerB]) expect(await listed(person)).not.toContain(task.id)
    await plant('PAID')
    expect((await tasksOf(orders.paid.orderId)).filter((row) => row.sourceKey === `DepositRequest:${id}`)).toMatchObject([{ status: 'DONE' }])
    await nothingToB(await relay())
  })
})

describe('AB-4, AB-5, AB-6: the changed order (D3), its answer, its end', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** The customer asks for two more pieces (the total rises), Sales accepts. */
  async function changeAccepted(person: Portal, order: { orderId: string; lineId: string }): Promise<Event[]> {
    const { request } = await ok(person, 'POST', `/portal/sales-orders/${order.orderId}/change-requests`, { kind: 'CHANGE', cells: [{ lineId: order.lineId, size: '52', quantity: 4 }] }, 201)
    await ok(sales, 'POST', `/sales/change-requests/${request.id}/accept`, { version: 1 })
    return relay()
  }
  const waits = async (orderId: string) => (await one<{ waits: boolean }>('SELECT "reapprovalNeededAt" IS NOT NULL AS waits FROM "SalesOrder" WHERE id = $1', [orderId])).waits

  it('who asked sees prices: the ask is the yes — the order does not wait, nobody is asked', async () => {
    await changeAccepted(buyerA, orders.seesPrices)
    expect(await waits(orders.seesPrices.orderId)).toBe(false)
    expect(await asksOf(orders.seesPrices.orderId)).toEqual([])
  })

  it('who asked does not see prices: the brand’s price holders are asked at once, and only they may answer', async () => {
    await changeAccepted(productionA, orders.noPrices)
    expect(await waits(orders.noPrices.orderId)).toBe(true)
    const asks = await asksOf(orders.noPrices.orderId)
    expect(asks).toMatchObject([{ status: 'OPEN' }]) // never waiting with no ask
    expect((await ok(buyerA, 'GET', `/portal/approvals/${asks[0]!.id}`)).may.answer).toBe(true)
    expect((await send(buyerB, 'GET', `/portal/approvals/${asks[0]!.id}`)).status).toBe(404)
    // The yes is a yes to every price of the order: a colleague who sees none reads the change, no amount of it, and gives no answer.
    const read = await ok(productionA, 'GET', `/portal/approvals/${asks[0]!.id}`)
    expect([read.may.answer, read.content.priceFacts, JSON.stringify(read).includes('€')]).toEqual([false, undefined, false])
    const said = await send(productionA, 'POST', `/portal/approvals/${asks[0]!.id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Colleague', version: asks[0]!.version })
    expect([said.status, said.body.error.message]).toEqual([403, 'A colleague who sees prices answers this.'])
    expect([await waits(orders.noPrices.orderId), (await asksOf(orders.noPrices.orderId))[0]!.status]).toEqual([true, 'OPEN'])
    const question = await one<{ question: string }>('SELECT question FROM "ApprovalRequest" WHERE id = $1', [asks[0]!.id])
    expect(question.question).not.toMatch(/€|EUR|\d+[.,]\d\d/)
  })

  it('a person without prices cannot say yes or no to it; one press asks the colleague who can, once a day', async () => {
    const [ask] = await asksOf(orders.noPrices.orderId)
    expect((await ok(productionA, 'GET', `/portal/approvals/${ask!.id}`)).may.answer).toBe(false)
    const row = ((await ok(productionA, 'GET', '/portal/approvals?state=OPEN')).items as Json[]).find((one) => one.id === ask!.id)!
    expect(row).toMatchObject({ may: { answer: false }, waitingForBuyer: true })
    expect(row.colleagues).toHaveLength(1)
    const held = await ok(productionA, 'POST', '/portal/approvals/hold', { answers: [{ requestId: ask!.id, version: ask!.version, decision: 'APPROVED' }] })
    expect(held.rows[0]).toMatchObject({ held: false, holdId: null })
    await relay()
    expect(await ok(productionA, 'POST', `/portal/approvals/${ask!.id}/ask-colleague`)).toEqual({ names: row.colleagues, again: false })
    const told = await toldOf(await relay(), 'approval_request.colleague_asked')
    expect(told.map(({ userId, messageKey }) => ({ userId, messageKey }))).toEqual([{ userId: buyerA.id, messageKey: 'portal.answer.asked' }])
    expect(JSON.stringify(told)).not.toMatch(/€|EUR|\d+[.,]\d\d/)
    expect(await ok(productionA, 'POST', `/portal/approvals/${ask!.id}/ask-colleague`)).toMatchObject({ again: true })
    expect(await toldOf(await relay(), 'approval_request.colleague_asked')).toEqual([])
    expect((await send(buyerB, 'POST', `/portal/approvals/${ask!.id}/ask-colleague`)).status).toBe(404)
  })

  it('their answer is ONE bell item for each person who keeps the customer’s orders; nobody limited to B; no amount', async () => {
    const [ask] = await asksOf(orders.noPrices.orderId)
    await ok(buyerA, 'POST', `/portal/approvals/${ask!.id}/answer`, { decision: 'REFUSED', answer: 'Made-up: not this season.', typedName: 'Anna Buyer', version: ask!.version })
    const events = await relay()
    const rows = await admin<Told>(`SELECT "userId", "messageKey", "recordId", "recordLabel", params FROM "Notification" WHERE "eventId" = ANY($1::uuid[]) AND "partyId" IS NULL`, [events.map((event) => event.id)])
    expect(who(rows, 'notifications.orders.customerRefusedChange')).toEqual(expect.arrayContaining([sales.id, manager.id]))
    // One act, one item: the thread's own line tells nobody the answer's notice told.
    for (const id of [sales.id, manager.id]) expect(rows.filter((row) => row.userId === id)).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toMatch(/€|netAmount|grossAmount/)
    await nothingToB(events)
  })

  it('a cancelled order asks nothing: the ask withdrawn without our reason, its task gone, an answer after that refused', async () => {
    const asked = await ok(sales, 'POST', `/sales/orders/${orders.noPrices.orderId}/ask-acceptance`, { version: (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orders.noPrices.orderId])).version })
    await relay()
    const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orders.noPrices.orderId])
    await ok(manager, 'POST', `/sales/orders/${orders.noPrices.orderId}/cancel`, { version, reason: 'Made-up: the season was called off.' })
    const events = await relay()
    const ended = await one<{ status: string; version: number }>('SELECT status::text AS status, version FROM "ApprovalRequest" WHERE id = $1', [asked.approvalRequestId])
    expect(ended.status).toBe('WITHDRAWN')
    expect((await asksOf(orders.noPrices.orderId)).filter((row) => row.status === 'OPEN')).toEqual([])
    expect((await admin<{ status: string }>(`SELECT status::text AS status FROM "PartnerTask" WHERE "recordId" = ANY($1::uuid[]) AND status = 'OPEN'`, [[orders.noPrices.orderId, asked.approvalRequestId]]))).toEqual([])
    const late = await send(buyerA, 'POST', `/portal/approvals/${asked.approvalRequestId}/answer`, { decision: 'APPROVED', typedName: 'Anna Buyer', version: ended.version })
    expect(late.status).not.toBe(200)
    const history = await one<{ reason: string }>(`SELECT reason FROM "AuditLog" WHERE action = 'orders.endAsks' AND "recordId" = $1`, [orders.noPrices.orderId])
    // The customer reads that it was cancelled and no more; why is ours, and stays on the order and in its own history.
    expect(history.reason).toBe('L’ordine è stato annullato.')
    expect(await one('SELECT reason FROM "AuditLog" WHERE action = \'orders.cancel\' AND "recordId" = $1', [orders.noPrices.orderId])).toEqual({ reason: 'Made-up: the season was called off.' })
    await nothingToB(events)
  })
})

describe('AB-7: a counter the customer agreed, refused in one step', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('without a fresh code nothing is written; with it the yes is put back and the request refused, in one command', async () => {
    const { request } = await ok(buyerA, 'POST', `/portal/sales-orders/${orders.agreed.orderId}/change-requests`, { kind: 'CANCEL', reasonCode: 'LEAD_TIME' }, 201)
    const countered = await ok(sales, 'POST', `/production/brand-requests/${request.id}/counter`, { version: 1, note: 'Made-up: we can cancel half of it.' })
    const approvalId = countered.approvalRequestId as string
    const page = await ok(buyerA, 'GET', `/portal/approvals/${approvalId}`)
    await ok(buyerA, 'POST', `/portal/approvals/${approvalId}/answer`, { decision: 'APPROVED', typedName: 'Anna Buyer', version: page.request.version })
    const agreed = (await ok(manager, 'GET', `/production/brand-requests/${request.id}`)).request
    expect(agreed).toMatchObject({ counter: { state: 'AGREED' }, may: { refuse: true } })
    expect((await ok(sales, 'GET', `/production/brand-requests/${request.id}`)).request.may.refuse).toBe(false)

    const state = () => one<Json>(`SELECT c.status::text AS request, r."reversedAt" IS NOT NULL AS back FROM "OrderChangeRequest" c JOIN "ApprovalRequest" r ON r.id = c."counterApprovalId" WHERE c.id = $1`, [request.id])
    const body = { version: agreed.version, answer: 'Made-up: the leather is cut now.' }
    world.h.clock.advance(6 * 60_000) // an older code no longer counts
    const noCode = await send(manager, 'POST', `/production/brand-requests/${request.id}/refuse`, body)
    expect([noCode.status, noCode.body.error.issues[0].path]).toEqual([403, 'stepUp'])
    expect(await state()).toEqual({ request: 'COUNTERED', back: false })

    await manager.stepUp()
    const refused = await ok(manager, 'POST', `/production/brand-requests/${request.id}/refuse`, body)
    expect(refused.request).toMatchObject({ status: 'REFUSED', answer: body.answer })
    expect(await state()).toEqual({ request: 'REFUSED', back: true })
    await nothingToB(await relay())
  })
})

describe('AB-8: a file asked of us, a hand task done', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('one bell item for each person who keeps the customer’s orders; never the words typed; nobody limited to B', async () => {
    const order = orders.seesPrices
    await ok(buyerA, 'POST', `/portal/sales-orders/${order.orderId}/file-asks`, { what: 'Made-up: photos of the finished suit' }, 201)
    const { task } = await ok(manager, 'POST', `/partners/${world.ids.a}/tasks`, { kind: 'ANSWER_MESSAGE', recordType: 'SalesOrder', recordId: order.orderId, dueAt: null })
    const before = await relay()
    const asked = await toldOf(before, 'customer_file_ask.asked')
    expect(who(asked, 'notifications.orders.customerAskedFile')).toEqual(expect.arrayContaining([sales.id, manager.id]))
    expect(new Set(asked.map((row) => row.userId)).size).toBe(asked.length)
    expect(JSON.stringify(asked)).not.toContain('finished suit')
    await nothingToB(before)

    // B's buyer does not find A's request; A's closes it.
    expect((await send(buyerB, 'POST', `/portal/tasks/${task.id}/done`, { version: task.version })).status).toBe(404)
    await ok(buyerA, 'POST', `/portal/tasks/${task.id}/done`, { version: task.version })
    const after = await relay()
    const done = await toldOf(after, 'partner_task.closed')
    expect(who(done, 'notifications.orders.customerAnsweredMessage')).toEqual(expect.arrayContaining([sales.id, manager.id]))
    expect(new Set(done.map((row) => row.userId)).size).toBe(done.length)
    await nothingToB(after)
  })
})
