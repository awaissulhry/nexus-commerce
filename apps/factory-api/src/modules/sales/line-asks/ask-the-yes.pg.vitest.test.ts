import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withLoginWithoutPrices } from '../../../testing/login-without-prices'
import { QUIET_ASK_DELAY_MS } from '@nexus/factory-domain/approvals-out/quiet'
import { newId } from '@nexus/factory-domain/core/ids'
import { textOf } from '../../../adapters/ses/fake'
import { callerFor, type CommandCaller } from '../../../core/command'
import { mailQuietAsk, quietAskMailHandler } from '../../../platform/approvals-out/quiet-mail'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { ASKED_AGAIN_ISSUE, LINK_UNAVAILABLE } from '../../../platform/links/authenticator'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { urgencyWorld, type UrgencyWorld } from '../../production/testing/urgency-world'
import { OWN_STYLE_CODE } from '../../production/testing/two-brands'
import { acceptedChangesOf, NOTHING_LEFT_ACTION } from '../orders/waiting-changes'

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
 *   theirs  the price the customer typed itself is its yes
 *   sitting three prices typed in a row: one ask open, one mail ten minutes after the last with a fresh link (the worker makes it), the
 *           page with every price; the link of an ask that was asked again says so; the same address is never mailed twice
 *   waits   an order that waits and changes again (Apply changes, a split, a change put back): one ask, on the newest version, with or
 *           without the order page's window; back at what was accepted it stops waiting and nobody is asked
 *   fee     the fee of a priced change is accepted with a later version's yes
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
/** Brand A's contact for its orders: the one a link is mailed to. Nobody of the portal. */
const CONTACT = 'ordini@s2-yes-alpha.example.com'
const BUYER = 'anna.buyer@s2-yes-alpha.example.com'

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
const openOf = async (orderId: string): Promise<Ask[]> => (await asksOf(orderId)).filter((ask) => ask.status === 'OPEN')
/** The one ask that waits is on the order's newest version. */
async function oneOpen(orderId: string): Promise<Ask> {
  const open = await openOf(orderId)
  expect(open.map((ask) => ask.revision)).toEqual([await newestOf(orderId)])
  expect(await waits(orderId)).toBe(true)
  return open[0]!
}
async function typePrice(orderId: string, lineId: string, price: string): Promise<void> {
  const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [lineId])
  await ok(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, price, version })
}
const versionOf = async (orderId: string): Promise<number> => (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])).version
async function created(person: Office | Portal, url: string, body: unknown): Promise<Json> {
  const answer = await send(person, 'POST', url, body)
  expect(answer.status, `POST ${url}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(201)
  return answer.body
}
/** Apply changes: the line's pieces (size 50; size 52 stays at 2). */
const amend = async (orderId: string, lineId: string, size50: number): Promise<Json> =>
  (await created(owner, `/sales/orders/${orderId}/amendments`, { version: await versionOf(orderId), reason: 'Made-up: other pieces.', lines: [{ id: lineId, sizes: [{ size: '50', quantity: size50 }, { size: '52', quantity: 2 }] }] })).amendment
/** What the order page's window asks right after a change that needs a yes. */
const windowAsks = async (amendmentId: string, email: string | null = null): Promise<Json> =>
  (await created(owner, '/approvals-out', { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: amendmentId, question: 'Made-up: please confirm the order as revised.', fileIds: [], language: 'en', send: email !== null, ...(email ? { email } : {}) })).request
const eventOf = async (type: string, requestId: string): Promise<{ id: string; type: string; companyId: string | null; payload: Json; at: string }> =>
  (await admin<{ id: string; type: string; companyId: string | null; payload: Json; at: Date }>(`SELECT id, type, "companyId", payload, "occurredAt" AS at FROM "OutboxEvent" WHERE type = $1 AND payload::text LIKE '%' || $2 || '%' ORDER BY "occurredAt", id`, [type, requestId])).map((row) => ({ ...row, at: new Date(row.at).toISOString() }))[0]!
const envelope = (event: Awaited<ReturnType<typeof eventOf>>) => ({ eventId: event.id, type: event.type, version: 1, tenantId: world.ids.tenantId, companyId: event.companyId, siteId: null, occurredAt: event.at, payload: event.payload }) as never
/** The worker's mail of an ask, and its notice, as they run after the wait. */
const mailAsk = async (requestId: string): Promise<boolean> => mailQuietAsk(system, { eventId: (await eventOf('approval_request.asked', requestId)).id, payload: (await eventOf('approval_request.asked', requestId)).payload }, { linkUrl: (token) => `https://made-up.example/l#token=${encodeURIComponent(token)}`, clock: world.h.clock })
const tell = async (requestId: string): Promise<number> => partnerFanOut(system, envelope(await eventOf('partner_task.opened', requestId)), { clock: world.h.clock, unsubscribeKey: unsubscribeKeyOf(world.h.auth.secrets) })
const mailsTo = (email: string) => world.h.ses.mails.filter((mail) => mail.to.includes(email) && !mail.templateKey.startsWith('auth.'))
const linksOf = (requestId: string) => admin<Json>('SELECT purpose::text AS purpose, email, "revokedAt" FROM "OneOffLink" WHERE "recordId" = $1', [requestId])
async function viaLink(token: string): Promise<{ status: number; message: string | undefined; paths: string[] }> {
  const answer = await world.h.app.inject({ method: 'GET', url: '/link/approval?language=en', headers: { 'x-factory-link': token, 'user-agent': 'SeedPhone/1.0' } })
  const error = (answer.json() as Json).error
  return { status: answer.statusCode, message: error?.message, paths: (error?.issues ?? []).map((issue: Json) => issue.path) }
}
const newestOf = async (orderId: string): Promise<number> => (await one<{ n: number }>('SELECT max(revision)::int AS n FROM "SalesOrderAmendment" WHERE "orderId" = $1', [orderId])).n
/** A CONFIRMED order of brand A (world.addOrder: one line, 4 × 100.00; its header holds the line's totals, as the app keeps them). */
const addOrder = (label: string): Promise<{ readonly orderId: string; readonly number: string; readonly lineId: string }> => world.addOrder(world.ids.a, label, '2026-10-01')

beforeAll(async () => {
  world = await urgencyWorld('s2_ask_the_yes', NS)
  sales = await world.officePerson('sara.sales@s2-yes.example.com', 'sales')
  owner = await world.officePerson('olga.owner@s2-yes.example.com', 'owner')
  boss = await world.officePerson('mara.manager@s2-yes.example.com', 'owner') // asked nothing, and reads prices: an answer about money in a customer's name is theirs
  buyerA = await world.portalPerson(BUYER, world.ids.a, ['customer-buyer', 'partner-approve'])
  productionA = await world.portalPerson('paolo.production@s2-yes-alpha.example.com', world.ids.a, ['customer-production', 'partner-approve'])
  buyerB = await world.portalPerson('bea.buyer@s2-yes-beta.example.com', world.ids.b, ['customer-buyer', 'partner-approve'])
  system = callerFor(world.h.database, systemContext(world.ids.tenantId, newId()))
  style = { styleId: world.w.styleId, colourwayId: (await one<{ id: string }>('SELECT id FROM "Colourway" WHERE "styleId" = $1 LIMIT 1', [world.w.styleId])).id }
  // The world's own jacket (T-OWN-JKT-02, copied from SEED-JKT-02 without its SKUs) is offered in its colourway in every size of its
  // range, as a style on sale is: a Confirm's new line is checked against the colourway's SKUs.
  const { code: colourCode, sizes: range } = await one<{ code: string; sizes: string[] }>('SELECT c.code, s.sizes FROM "Colourway" c JOIN "Style" s ON s.id = c."styleId" WHERE c.id = $1', [style.colourwayId])
  await world.h.database.withScope({ audience: 'office', tenantId: world.ids.tenantId, actorId: owner.id }, (client) =>
    client.variant.createMany({ data: range.map((size) => ({ id: newId(), styleId: style.styleId, colourwayId: style.colourwayId, size, sku: `${OWN_STYLE_CODE}-${colourCode}-${size}`, createdById: owner.id })) }),
  )
  // The link's mail goes from the person who asked: the company's conversation identity, on the world's fake mailbox.
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     SELECT $1, i."tenantId", i."companyId", 'CONVERSATION', i.domain, 'vendite@' || i.domain, i."displayName", i."displayNamePolicy", i."replyDomain", i."accountId", i."verificationStatus", i."dkimStatus", true
     FROM "EmailIdentity" i WHERE i."tenantId" = $2 AND i.kind = 'NOTIFICATION' AND NOT EXISTS (SELECT 1 FROM "EmailIdentity" c WHERE c."tenantId" = i."tenantId" AND c."companyId" = i."companyId" AND c.kind = 'CONVERSATION') LIMIT 1`,
    [newId(), world.ids.tenantId],
  )
  await admin(`UPDATE "PartyContact" SET status = 'ARCHIVED' WHERE "partyId" = $1 AND 'ORDERS' = ANY(roles::text[])`, [world.ids.a])
  await world.h.database.withScope({ audience: 'office', tenantId: world.ids.tenantId, actorId: owner.id }, (client) =>
    client.partyContact.create({ data: { id: newId(), partyId: world.ids.a, name: 'Made-up orders desk', email: CONTACT, roles: ['ORDERS'], language: 'en', createdById: owner.id }, select: { id: true } }),
  )
}, 600_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  await world?.close()
})

describe('the customer’s yes to the new total', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('up, again, hand: ONE ask for a Confirm of two lines, replaced by the next, answered by hand', async () => {
    const { orderId } = await addOrder('UP')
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
    const { orderId } = await addOrder('NONE')
    const override = { codes: ['PRICE_TO_FOLLOW'], reason: 'Made-up: the owner sets the price tomorrow.' }
    const answer = await ok(sales, 'POST', `/sales/orders/${orderId}/line-asks/confirm`, { asks: await asked(orderId, 1), override })
    expect(JSON.stringify(answer)).not.toMatch(/€|netAmount|grossAmount|unitPrice/)
    expect([answer.confirmed.askedCustomer, await waits(orderId), await asksOf(orderId)]).toEqual([false, false, []])

    const lineId = answer.confirmed.lines[0].lineId as string
    for (const [price, statuses] of [['150', ['OPEN']], ['175', ['WITHDRAWN', 'OPEN']]] as const) {
      const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [lineId])
      await ok(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, price, version })
      // A price they still think about is a question of its own (sales/order-price): the order goes on, and no other question stands beside it.
      expect([await waits(orderId), await asksOf(orderId)]).toEqual([false, []])
      const asks = await admin<{ status: string; question: string }>(`SELECT status::text AS status, question FROM "ApprovalRequest" WHERE kind = 'ORDER_PRICE' AND "recordId" = $1 ORDER BY "createdAt", id`, [orderId])
      expect(asks.map((row) => row.status)).toEqual(statuses)
      expect(asks.at(-1)!.question).not.toMatch(AMOUNT)
    }
  })

  it('theirs: the price the customer typed for its line is its yes; one we typed for it is not', async () => {
    const { orderId, lineId } = await addOrder('THEIRS')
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

  it('sitting: three prices in a row are one mail, ten minutes after the last; the worker makes its link; the closed link says the order changed again', async () => {
    const { orderId, lineId } = await addOrder('SITTING')
    const before = mailsTo(CONTACT).length
    for (const price of ['110', '120', '130']) await typePrice(orderId, lineId, price)
    const asks = await asksOf(orderId)
    expect(asks.map((ask) => ask.status)).toEqual(['WITHDRAWN', 'WITHDRAWN', 'OPEN'])
    const last = await oneOpen(orderId)
    // Written at once (it waits on the customer's Home), and nothing left yet: no link, no mail; both jobs wait the ten minutes.
    expect((await ok(buyerA, 'GET', '/portal/approvals?state=OPEN')).items.map((item: Json) => item.id)).toContain(last.id)
    expect([(await linksOf(last.id)).length, mailsTo(CONTACT).length]).toEqual([0, before])
    const askedEvent = await eventOf('approval_request.asked', last.id)
    expect([askedEvent.payload.quiet, (await eventOf('partner_task.opened', last.id)).payload.quiet, quietAskMailHandler().delayMs!(envelope(askedEvent), new Date(askedEvent.at))]).toEqual([true, true, QUIET_ASK_DELAY_MS])

    // The jobs of the two asks whose place was taken do nothing, the last one mails: the database lets the worker make this link.
    expect([await mailAsk(asks[0]!.id), await mailAsk(asks[1]!.id), await mailAsk(last.id), await mailAsk(last.id)]).toEqual([false, false, true, false])
    expect(await linksOf(last.id)).toEqual([{ purpose: 'APPROVAL', email: CONTACT, revokedAt: null }])
    const mails = mailsTo(CONTACT).slice(before)
    expect(mails.map((mail) => mail.templateKey)).toEqual(['approvals.request'])
    const text = textOf(mails[0]!.raw)
    expect(text).not.toMatch(/€|EUR|130[.,]00/)
    // The portal person's notice: its own mail, once; nobody else of the customer.
    const buyerMails = mailsTo(BUYER).length
    expect(await tell(last.id)).toBe(1)
    expect([mailsTo(BUYER).length, mailsTo(CONTACT).length]).toEqual([buyerMails + 1, before + 1])

    // Every price of the sitting is one difference: from what the customer had, to now.
    const page = (await ok(buyerA, 'GET', `/portal/approvals/${last.id}`)).content.revisedOrder
    expect([page.netAmountBefore, page.netAmountAfter]).toEqual([40_000, 52_000])

    // One more price: the link in their mail is closed, and says why; another customer's eyes learn nothing from a wrong one.
    const token = decodeURIComponent(/#token=(\S+)/.exec(text)![1]!)
    expect((await viaLink(token)).status).toBe(200)
    await typePrice(orderId, lineId, '135')
    expect(await viaLink(token)).toEqual({ status: 404, message: LINK_UNAVAILABLE, paths: [ASKED_AGAIN_ISSUE] })
    expect(await viaLink(`${token.slice(0, -2)}xx`)).toEqual({ status: 404, message: LINK_UNAVAILABLE, paths: [] })
    // Back at the price the customer had: nothing is left to accept, nobody is asked, and the link is an ordinary closed one.
    await typePrice(orderId, lineId, '100')
    expect([await waits(orderId), await openOf(orderId)]).toEqual([false, []])
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE action = $1 AND "recordId" = $2`, [NOTHING_LEFT_ACTION, orderId])).toHaveLength(1)
    expect((await viaLink(token)).paths).toEqual([])
  })

  it('sitting: the quiet mail opens a page with sums, so who sees no prices by then gets none; the question waits in the portal', async () => {
    const { orderId, lineId } = await addOrder('NO-PRICES')
    await typePrice(orderId, lineId, '110')
    const quiet = await oneOpen(orderId)
    const before = mailsTo(CONTACT).length
    await withLoginWithoutPrices(world.h.database, { tenantId: world.ids.tenantId, partyId: world.ids.a, email: CONTACT }, async () => {
      expect([await mailAsk(quiet.id), mailsTo(CONTACT).length]).toEqual([false, before])
    })
    expect((await oneOpen(orderId)).id).toBe(quiet.id)
  })

  it('sitting: a contact who is the portal person gets one mail, not two — for a quiet ask and for one the office sends by hand', async () => {
    await admin('UPDATE "PartyContact" SET email = $2 WHERE "partyId" = $1 AND email = $3', [world.ids.a, BUYER, CONTACT])
    try {
      const { orderId, lineId } = await addOrder('ONE-MAIL')
      await typePrice(orderId, lineId, '110')
      const quiet = await oneOpen(orderId)
      const before = mailsTo(BUYER).length
      expect([await mailAsk(quiet.id), await tell(quiet.id), mailsTo(BUYER).length]).toEqual([false, 1, before + 1])
      // By hand: its link is mailed at once, so the notice stays in the bell.
      const other = await addOrder('BY-HAND')
      const amendment = await amend(other.orderId, other.lineId, 3)
      const asked = await windowAsks(amendment.id, BUYER)
      expect(mailsTo(BUYER).length).toBe(before + 2)
      expect([await tell(asked.id), mailsTo(BUYER).length]).toEqual([1, before + 2])
    } finally {
      await admin('UPDATE "PartyContact" SET email = $3 WHERE "partyId" = $1 AND email = $2', [world.ids.a, BUYER, CONTACT])
    }
  })

  it('waits: Apply changes on an order that waits — the window asks once; a change that costs no more is asked again by itself', async () => {
    const { orderId, lineId } = await addOrder('AMEND')
    await typePrice(orderId, lineId, '150')
    await oneOpen(orderId)
    // More pieces: the order page's window asks after it. The older ask is taken back in the same step, and ONE comes out.
    const more = await amend(orderId, lineId, 3)
    expect([await openOf(orderId), await waits(orderId)]).toEqual([[], true])
    const asked = await windowAsks(more.id)
    expect((await oneOpen(orderId)).id).toBe(asked.id)
    // Fewer pieces: no window, yet the price is still to accept. Asked by itself, quietly, on the newest version.
    await amend(orderId, lineId, 1)
    const again = await oneOpen(orderId)
    expect(again.id).not.toBe(asked.id)
    expect((await eventOf('approval_request.asked', again.id)).payload.quiet).toBe(true)
    const page = (await ok(buyerA, 'GET', `/portal/approvals/${again.id}`)).content.revisedOrder
    expect(page.lines.map((line: Json) => [line.piecesBefore, line.piecesAfter, line.priceChanged])).toEqual([[4, 3, true]])
    // An order that waits for nothing is left alone: the same change asks nobody.
    const calm = await addOrder('CALM')
    await amend(calm.orderId, calm.lineId, 1)
    expect([await waits(calm.orderId), await asksOf(calm.orderId)]).toEqual([false, []])
  })

  it('waits: a split, and a change put back, ask again for what is still to accept', async () => {
    const split = await addOrder('SPLIT')
    await typePrice(split.orderId, split.lineId, '150')
    const first = await oneOpen(split.orderId)
    const { orders } = await created(owner, `/sales/orders/${split.orderId}/split`, { version: await versionOf(split.orderId), reason: 'Made-up: two of them ship on their own.', parts: [{ lines: [{ lineId: split.lineId, sizes: [{ size: '50', quantity: 2 }] }] }] })
    expect((await oneOpen(split.orderId)).id).not.toBe(first.id)
    // The new order has no version to ask about: the office reads on both what the customer has not accepted, and where the pieces are.
    const said = await admin<{ recordId: string; reason: string }>(`SELECT "recordId", reason FROM "AuditLog" WHERE action = 'orders.splitNotAccepted' AND "recordId" = ANY($1::uuid[])`, [[split.orderId, orders[0].id]])
    expect(said.map((row) => row.recordId).sort()).toEqual([split.orderId, orders[0].id].sort())
    for (const row of said) expect(row.reason).toContain(`version 1 yet. The line is on ${orders[0].number} now`)

    // The customer says no to the pieces; put back, the price typed before is still to accept, and it alone.
    const back = await addOrder('BACK')
    await typePrice(back.orderId, back.lineId, '150')
    const more = await amend(back.orderId, back.lineId, 3)
    const asked = await windowAsks(more.id)
    const { request } = await ok(buyerA, 'GET', `/portal/approvals/${asked.id}`)
    await ok(buyerA, 'POST', `/portal/approvals/${asked.id}/answer`, { decision: 'REFUSED', answer: 'Made-up: not the third one.', typedName: 'Anna Buyer', version: request.version })
    await created(owner, `/sales/orders/${back.orderId}/changes/${more.id}/put-back`, { version: await versionOf(back.orderId) })
    const left = await oneOpen(back.orderId)
    const page = (await ok(buyerA, 'GET', `/portal/approvals/${left.id}`)).content.revisedOrder
    expect(page.lines.map((line: Json) => [line.piecesBefore, line.piecesAfter, line.priceChanged])).toEqual([[4, 4, true]])
  })

  it('fee: a priced change that waited is accepted, with its fee, by the yes to a later version', async () => {
    const { orderId, lineId } = await addOrder('FEE')
    const { change } = await created(owner, `/sales/orders/${orderId}/priced-changes`, { version: await versionOf(orderId), reason: 'Made-up: one more, cut on its own.', fee: '25.00', lines: [{ id: lineId, sizes: [{ size: '50', quantity: 3 }, { size: '52', quantity: 2 }] }] })
    await windowAsks(change.id)
    await typePrice(orderId, lineId, '110')
    const ask = await oneOpen(orderId)
    const page = await ok(buyerA, 'GET', `/portal/approvals/${ask.id}`)
    expect(JSON.stringify(page.content.priceFacts)).toContain('Change fee')
    expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'orders.yesAskedFor' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [orderId])).after).toMatchObject({ approvalRequestId: ask.id, names: [1, 2] })
    const accepted = () => world.h.database.withScope({ audience: 'office', tenantId: world.ids.tenantId, actorId: owner.id }, (client) => acceptedChangesOf(client, orderId))
    expect([...(await accepted())]).toEqual([])
    await ok(buyerA, 'POST', `/portal/approvals/${ask.id}/answer`, { decision: 'APPROVED', typedName: 'Anna Buyer', version: page.request.version })
    expect(await waits(orderId)).toBe(false)
    expect((await accepted()).has(change.id)).toBe(true)
  })
})
