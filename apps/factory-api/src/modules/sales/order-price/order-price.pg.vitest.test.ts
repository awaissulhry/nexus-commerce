import { PAPER_AFTER_YES_WORDS, SECOND_FIRST_WORDS } from '@nexus/factory-domain/sales/order-price/second-first'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pricesToldOf } from './told'
import { priceYesOpen } from '../orders-depth/approval'
import { newId } from '@nexus/factory-domain/core/ids'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
import { PRICES_WRITE_WORDS } from '@nexus/factory-domain/pricing/write-words'
import { PRICE_CHANGED_AGAIN, PRICE_GIVEN_ACTION } from '@nexus/factory-domain/sales/order-price/rules'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, notBehindSystemClock, START, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../../platform/search/partner/testing/world'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { readableText } from '../../../testing/readable'
import { priceFactsOf, priceRecordOf } from './facts'
import { linePricesOf, priceHoldsInvoice } from './may-invoice'

/**
 * The price of one order (./read, ./write, ./ask), through the app's real routes on a throwaway PostgreSQL 17 from the migrations: office people
 * of the ready-made roles (the Owner sees prices, Sales does not), the customer's buyer (prices) and viewer (none), another customer's buyer.
 *
 *   who has it     a sent order with a line without a price is missing one: everybody who reads the order hears who sets it, nobody hears an amount
 *   set and asked  one press writes the prices and asks the customer; taken back, everything is as it was
 *   the answer     yes, or too high with words that only who sees prices reads; an answer counts for the prices that were asked
 *   the order      is confirmed whatever the price says; after it a price is set without the order waiting for a yes
 *   the walls      another customer never reads it, at the routes and at the database
 */
let h: Harness
let world: PartnerWorld
let owner: Browser
let sales: Browser
let salesB: Browser
let designer: Browser
let buyer: Browser
let viewer: Browser
let buyerB: Browser
const NS = 'oprice'
const P3 = seedUuid(NS, 'party:P3')
const betaBuyer: Person = { id: newId(), email: `berta.buyer.${NS}@brand-beta.example`, name: 'Berta Buyer' }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
async function as(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': `price-${newId()}` } })
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function officePerson(name: string, roleKey: string, parties: string[] = []): Promise<Browser> {
  const user = await addUser(h, { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }, { email: `${name}.${NS}@seed-a.example.com` })
  await inTenant(h, world, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key: roleKey } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: true, partyIds: parties, validFrom: new Date(START) }, select: { id: true } })
  })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(NS, user.email, user.password)
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  await enrolTotp(h, browser)
  return browser
}

const priceUrl = (kind: 'REQUEST' | 'ORDER', id: string) => `/sales/order-price/${kind}/${id}`
/** An order the customer sent: one described row of two pieces that names no product, so no price is known for it. */
async function sentOrder(subject: string, rows = 1): Promise<{ id: string; lineId: string; lineIds: string[] }> {
  notBehindSystemClock(h.clock)
  const made = await as(buyer, 'POST', '/portal/order-requests', { customerRef: `PO-${newId().slice(-8)}`, subject }, 201)
  const id = made.request.id as string
  let added = await as(buyer, 'POST', `/portal/order-requests/${id}/custom-lines`, { version: made.request.version, line: { kind: 'DESCRIBED', description: 'Made-up race suit with a lion', quantity: 2, sizes: [{ size: '50', quantity: 2 }] } })
  for (let row = 1; row < rows; row += 1) added = await as(buyer, 'POST', `/portal/order-requests/${id}/custom-lines`, { version: added.request.version, line: { kind: 'DESCRIBED', description: 'Made-up race suit with a lion', quantity: 2, sizes: [{ size: '50', quantity: 2 }] } })
  const sent = await as(buyer, 'POST', `/portal/order-requests/${id}/send`, { version: added.request.version })
  expect(sent.request.status).toBe('SENT')
  const lineIds = (added.request.customLines as Json[]).map((line) => line.id as string)
  return { id, lineId: lineIds[0]!, lineIds }
}
const lineNow = (id: string) => one<{ version: number; price: string | null }>('SELECT version, "handUnitPrice"::text AS price FROM "PortalOrderRequestLine" WHERE id = $1', [id])
const asksOn = (recordId: string) => admin<{ id: string; status: string; partyId: string }>(`SELECT id, status::text AS status, "partyId"::text AS "partyId" FROM "ApprovalRequest" WHERE kind = 'ORDER_PRICE' AND "recordId" = $1 ORDER BY "createdAt", id`, [recordId])
const taskOf = async (askId: string) => one<{ kind: string; status: string }>('SELECT kind::text AS kind, status::text AS status FROM "PartnerTask" WHERE "sourceKey" = $1', [`ApprovalRequest:${askId}`])
const setPrice = async (order: { id: string; lineId: string }, price: string, ask = true, status = 200) => as(owner, 'PUT', priceUrl('REQUEST', order.id), { lines: [{ lineId: order.lineId, version: (await lineNow(order.lineId)).version, price }], ask }, status)
async function answer(askId: string, decision: 'APPROVED' | 'REFUSED', words?: string): Promise<Json> {
  notBehindSystemClock(h.clock)
  const page = await as(buyer, 'GET', `/portal/approvals/${askId}`)
  return as(buyer, 'POST', `/portal/approvals/${askId}/answer`, { decision, typedName: 'Seed Portal Buyer', version: page.request.version, ...(words ? { answer: words } : {}) })
}

/** The portal's clock of this test runs ahead of the office's: an answer given before a split is put back on the office's time. */
const answeredByNow = () => force(`UPDATE "ApprovalRequest" SET "answeredAt" = now() WHERE "answeredAt" > now()`)

const G = {} as { style: string; black: string }

beforeAll(async () => {
  h = await startHarness('order_price')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  await inTenant(h, world, async (client) => {
    await client.portalSettings.upsert({ where: { id: P3 }, create: { id: P3, partyId: P3, portalOn: true }, update: { portalOn: true }, select: { id: true } })
    await client.user.create({ data: { id: betaBuyer.id, email: betaBuyer.email, displayName: betaBuyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: P3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    for (const [userId, partyId, keys] of [[betaBuyer.id, P3, ['customer-buyer', 'partner-approve']], [world.people.buyer.id, world.p1, ['partner-approve']], [world.people.viewer.id, world.p1, ['partner-approve']]] as const) {
      for (const key of keys) {
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: world.tenantId, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      }
    }
  })
  owner = await officePerson('olga.owner', 'owner')
  sales = await officePerson('sam.sales', 'sales')
  salesB = await officePerson('bruno.sales', 'sales', [P3])
  designer = await officePerson('dina.designer', 'designer')
  buyer = await signIn(h, world, world.people.buyer)
  viewer = await signIn(h, world, world.people.viewer)
  buyerB = await signIn(h, world, betaBuyer)
  G.style = (await one<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [world.tenantId])).id
  G.black = (await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [world.tenantId, G.style])).id
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

/** The bells an event of this record rings: each person's sentence. */
async function rung(type: string, subject: string): Promise<Record<string, string[]>> {
  const row = await one(`SELECT * FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt" DESC LIMIT 1`, [type, subject])
  await fanOut(callerFor(h.database, systemContext(world.tenantId, `test-${newId()}`)), { eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload } as never)
  const out: Record<string, string[]> = {}
  for (const note of await admin<{ email: string; messageKey: string }>(`SELECT u.email, n."messageKey" FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE n."recordId" = $1 AND n."eventType" = $2`, [subject, type])) {
    const who = note.email.split('.')[0]!
    out[who] = [...(out[who] ?? []), note.messageKey]
  }
  return out
}

describe('a sent order without a price', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('rings once: who takes orders hears that it came, who sets prices hears that the price is missing, another customer’s people hear nothing', async () => {
    const order = await sentOrder('Made-up suits that ring')
    const bells = await rung('portal_order_request.sent', order.id)
    expect(bells.olga).toEqual(['notifications.orders.cameWithoutPrice'])
    expect(bells.sam).toEqual(['notifications.orders.cameIn'])
    expect(bells.bruno).toBeUndefined()
    // Taken back by the customer before anybody looked: the same news rings nobody any more.
    const again = await sentOrder('Made-up suits taken back')
    await force(`UPDATE "PortalOrderRequest" SET status = 'DRAFT' WHERE id = $1`, [again.id])
    expect(await rung('portal_order_request.sent', again.id)).toEqual({})
  })

  it('says who sets it to everybody who reads it, never an amount; only who sees prices opens the window and has the card', async () => {
    const order = await sentOrder('Made-up lion suits')
    const seen = await as(sales, 'GET', `${priceUrl('REQUEST', order.id)}/state`)
    expect(seen).toMatchObject({ state: 'MISSING', missing: 1, mine: false, at: null })
    expect(seen.who.length).toBeGreaterThan(0)
    expect(await as(owner, 'GET', `${priceUrl('REQUEST', order.id)}/state`)).toMatchObject({ state: 'MISSING', mine: true })
    // Sales takes orders and sees no price: no window, no press, no card.
    await as(sales, 'GET', priceUrl('REQUEST', order.id), undefined, 403)
    await as(sales, 'PUT', priceUrl('REQUEST', order.id), { lines: [{ lineId: order.lineId, version: 1, price: '1' }], ask: false }, 403)
    expect(await as(sales, 'GET', '/sales/order-price/waiting')).toEqual({ rows: [] })
    expect((await as(owner, 'GET', '/sales/order-price/waiting')).rows).toContainEqual(expect.objectContaining({ kind: 'REQUEST', recordId: order.id, state: 'MISSING', pieces: 2, subject: 'Made-up lion suits' }))
    // Another customer's Sales: as if it did not exist.
    await as(salesB, 'GET', `${priceUrl('REQUEST', order.id)}/state`, undefined, 404)
    const window = await as(owner, 'GET', priceUrl('REQUEST', order.id))
    expect(window).toMatchObject({ kind: 'REQUEST', heard: true, open: true, lines: [{ lineId: order.lineId, pieces: 2, price: null, listed: null, agreed: false }] })
  })

  it('"Remind" rings whoever has it, once in four hours; with the price there, there is nobody to remind', async () => {
    const order = await sentOrder('Made-up suits to remind')
    const press = { kind: 'REQUEST', recordId: order.id, what: 'PRICE' }
    const first = await as(sales, 'POST', '/sales/orders/remind', press)
    expect(first.who.length).toBeGreaterThan(0)
    expect((await rung('open_order_point.reminded', order.id)).olga).toEqual(['notifications.orders.remindPrice'])
    expect((await as(sales, 'POST', '/sales/orders/remind', press)).at).toBe(first.at)
    expect(await admin(`SELECT id FROM "OutboxEvent" WHERE type = 'open_order_point.reminded' AND subject = $1`, [order.id])).toHaveLength(1)
    await as(salesB, 'POST', '/sales/orders/remind', press, 404)
    await as(sales, 'POST', '/sales/orders/remind', { ...press, what: 'DESIGN' }, 409)
    await setPrice(order, '620', false)
    await as(sales, 'POST', '/sales/orders/remind', press, 409)
  })

  it('before the work starts: who has the design, from nobody to the wanted change; the customer’s words only for who reads them', async () => {
    const order = await sentOrder('Made-up suits to draw')
    const url = `/sales/orders/requests/${order.id}/before-work`
    const design = async (who: Browser = sales) => (await as(who, 'GET', url)).design
    expect(await as(sales, 'GET', url)).toMatchObject({ design: { step: 'NOBODY', designer: null, version: 0, words: null }, day: { wanted: null } })
    await as(salesB, 'GET', url, undefined, 404)
    const dina = await one<{ id: string; name: string }>(`SELECT id, "displayName" AS name FROM "User" WHERE email LIKE 'dina.designer.%'`)
    await as(sales, 'POST', '/sales/orders/designer', { requestIds: [order.id], userId: dina.id })
    expect(await design()).toMatchObject({ step: 'DESIGNER', designer: dina, version: 0 })
    await force(`INSERT INTO "DesignerPass" (id, "tenantId", "partyId", "userId", "recordType", "recordId", kind, state, "createdById", "updatedAt", "threadId", "messageId") VALUES ($1, $2, $3, $4, 'PortalOrderRequest', $5, 'DESIGN', 'WAITS', $4, now(), $6, $7)`, [newId(), world.tenantId, world.p1, dina.id, order.id, newId(), newId()])
    expect(await design()).toMatchObject({ step: 'OFFICE', designer: dina, version: 1 })
    // The customer answers with a change (made-up: the answer of a price ask, as if it had been about the design).
    await force(`UPDATE "DesignerPass" SET state = 'SENT', "movedAt" = now(), "movedById" = $2 WHERE "recordId" = $1`, [order.id, dina.id])
    await setPrice(order, '620')
    const [ask] = await asksOn(order.id)
    await force(`UPDATE "ApprovalRequest" SET kind = 'ARTWORK' WHERE id = $1`, [ask!.id])
    expect(await design()).toMatchObject({ step: 'CUSTOMER', approvalId: ask!.id, words: null })
    await force(`UPDATE "ApprovalRequest" SET status = 'REFUSED', answer = 'Made-up: a bigger lion', "answeredAt" = now() WHERE id = $1`, [ask!.id])
    expect(await design()).toMatchObject({ step: 'CHANGE', words: 'Made-up: a bigger lion' })
    expect(await design(designer)).toMatchObject({ step: 'CHANGE', words: null })
    // One press passes it on: the designer has it again; taken back, it is the office's again.
    const { pass } = await as(sales, 'POST', `/threads/PortalOrderRequest/${order.id}/designer-passes/show`, { userId: dina.id, approvalRequestId: ask!.id }, 201)
    expect(await design()).toMatchObject({ step: 'DESIGNER', designer: dina })
    await as(sales, 'POST', `/designer-passes/${pass.id}/undo`, { version: pass.version })
    expect(await design()).toMatchObject({ step: 'CHANGE' })
    // The yes, and then another picture on the order: the yes was for the picture before.
    await force(`UPDATE "ApprovalRequest" SET status = 'APPROVED' WHERE id = $1`, [ask!.id])
    expect(await design()).toMatchObject({ step: 'YES' })
    await force(`UPDATE "PortalOrderRequest" SET "pictureFileId" = $2, "pictureSetById" = $3, "pictureSetAt" = (SELECT "createdAt" + interval '1 minute' FROM "ApprovalRequest" WHERE id = $4) WHERE id = $1`, [order.id, newId(), dina.id, ask!.id])
    expect(await design()).toMatchObject({ step: 'BEFORE', approvalId: ask!.id })
  })

  it('one press sets it and asks the customer; the money stays with who sees prices; taken back, all is as it was', async () => {
    const order = await sentOrder('Made-up suits to ask')
    const made = await setPrice(order, '620')
    expect(made).toMatchObject({ undo: true, view: { state: { state: 'WAITS' } } })
    expect((await lineNow(order.lineId)).price).toMatch(/^620/)
    const [ask] = await asksOn(order.id)
    expect(ask).toMatchObject({ status: 'OPEN', partyId: world.p1 })
    expect(await taskOf(ask!.id)).toEqual({ kind: 'ACCEPT_PRICE', status: 'OPEN' })

    // The buyer reads each line and the sum, by its own number of the order.
    const page = await as(buyer, 'GET', `/portal/approvals/${ask!.id}`)
    expect(page.may).toMatchObject({ answer: true, withChanges: false })
    const shown = JSON.stringify(page.content.priceFacts)
    expect(shown).toMatch(/2 × [^"]*620/)
    expect(shown).toMatch(/1[.,]240/)
    expect(JSON.stringify(page)).not.toMatch(/RQ-/)
    // Who sees no price is never told that one waits; another customer reads nothing.
    for (const other of [viewer, buyerB]) {
      await as(other, 'GET', `/portal/approvals/${ask!.id}`, undefined, 404)
      expect((await as(other, 'GET', '/portal/approvals')).items.map((item: Json) => item.id)).not.toContain(ask!.id)
      await as(other, 'POST', `/portal/approvals/${ask!.id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Person', version: 1 }, 404)
    }
    // Sales reads that the customer has it, and no amount anywhere.
    const seen = await as(sales, 'GET', `${priceUrl('REQUEST', order.id)}/state`)
    expect(seen).toMatchObject({ state: 'WAITS', mine: false, at: expect.any(String) })
    expect(readableText([seen, await as(sales, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${order.id}`)])).not.toMatch(/620|1240/)

    const back = await as(owner, 'POST', `${priceUrl('REQUEST', order.id)}/take-back`, { givenId: made.givenId })
    expect(back.view.state.state).toBe('MISSING')
    expect((await lineNow(order.lineId)).price).toBeNull()
    expect((await asksOn(order.id)).map((row) => row.status)).toEqual(['WITHDRAWN'])
    expect((await taskOf(ask!.id)).status).toBe('CANCELLED')
    // Once: the price is not the one given then any more.
    await as(owner, 'POST', `${priceUrl('REQUEST', order.id)}/take-back`, { givenId: made.givenId }, 409)
  })

  it('too high: the words reach only who sees prices, the card comes back, a new price is a new question; then yes', async () => {
    const order = await sentOrder('Made-up suits, too dear')
    const given = await setPrice(order, '620')
    const first = (await asksOn(order.id))[0]!
    await answer(first.id, 'REFUSED', 'Too high for us: 580 at most')
    expect(await as(owner, 'GET', `${priceUrl('REQUEST', order.id)}/state`)).toMatchObject({ state: 'TOO_HIGH', words: 'Too high for us: 580 at most' })
    const toSales = await as(sales, 'GET', `${priceUrl('REQUEST', order.id)}/state`)
    expect(toSales.state).toBe('TOO_HIGH')
    expect(readableText([toSales, await as(sales, 'GET', `/approvals-out?recordType=PortalOrderRequest&recordId=${order.id}`)])).not.toContain('580')
    // Never in the order's chat, which is read without the price right.
    expect(await admin(`SELECT m.id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'PortalOrderRequest' AND t."recordId" = $1 AND m."bodyText" LIKE '%580%'`, [order.id])).toEqual([])
    expect((await as(owner, 'GET', '/sales/order-price/waiting')).rows).toContainEqual(expect.objectContaining({ recordId: order.id, state: 'TOO_HIGH' }))
    expect((await as(owner, 'POST', `${priceUrl('REQUEST', order.id)}/take-back`, { givenId: given.givenId }, 409)).error.message).toContain('answered already')

    expect((await setPrice(order, '580')).view.state.state).toBe('WAITS')
    const second = (await asksOn(order.id)).at(-1)!
    expect(second.id).not.toBe(first.id)
    await answer(second.id, 'APPROVED')
    expect(await as(sales, 'GET', `${priceUrl('REQUEST', order.id)}/state`)).toMatchObject({ state: 'YES' })
    expect((await as(owner, 'GET', '/sales/order-price/waiting')).rows.map((row: Json) => row.recordId)).not.toContain(order.id)
    // A yes to 580 is no yes to another price: typed again without asking, it is only set; and the old question takes no answer.
    expect((await setPrice(order, '600', false)).view.state.state).toBe('SET')
  })

  it('a price typed again while the customer thinks: the older question ends, only the newest waits', async () => {
    const order = await sentOrder('Made-up suits, two prices')
    await setPrice(order, '620')
    await setPrice(order, '610')
    expect((await asksOn(order.id)).map((row) => row.status)).toEqual(['WITHDRAWN', 'OPEN'])
    // At the version read before, somebody else's price is never written over.
    await as(owner, 'PUT', priceUrl('REQUEST', order.id), { lines: [{ lineId: order.lineId, version: 1, price: '1' }], ask: false }, 409)
  })
})

describe('the order goes on', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** Sales confirms it in one press, its row made as a product of ours: the questions of the look answered as the window does. */
  async function confirmed(order: { id: string; lineIds: readonly string[] }): Promise<string> {
    const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [order.id])
    const body = { version, as: 'ORDER', promiseDate: '2099-03-01', map: order.lineIds.map((lineId) => ({ lineId, into: [{ styleId: G.style, colourwayId: G.black }] })) }
    const look = await as(sales, 'POST', `/sales/order-requests/${order.id}/confirm/look`, body)
    expect(look.held, JSON.stringify(look)).toBeNull()
    const ticked = (look.questions as Json[]).filter((question) => question.answer === 'TICK').map((question) => question.code as string)
    const codes = (look.questions as Json[]).map((question) => question.code as string)
    const made = await as(sales, 'POST', `/sales/order-requests/${order.id}/confirm`, { ...body, priceLater: true, ...(codes.length > 0 ? { override: { reason: ticked.length < codes.length ? 'Made-up: agreed by phone' : '', codes, ticked } } : {}) })
    return made.made.salesOrderId as string
  }

  /** From 1,000 euro a second person says yes; the customer's credit is 100 euro, and over it a second person says yes too. */
  async function amountRules(credit = true): Promise<{ off: () => Promise<void> }> {
    const second = `sam.sales.${NS}@seed-a.example.com`
    const ids = { order: newId(), credit: newId() }
    for (const [id, kind, name, row] of [
      [ids.order, 'SALES_ORDER', 'Made-up: from 1,000 euro', { id: 'r1', field: 'orderValue', operator: 'gte', value: '1000' }],
      [ids.credit, 'CREDIT_OVERRIDE', 'Made-up: over the limit', { id: 'r1', field: 'overLimit', operator: 'isTrue', value: null }],
    ] as const)
      await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, '${kind}', $4, $5, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u.email = $6`, [id, world.tenantId, world.companyA, name, JSON.stringify({ combinator: 'and', rows: [row] }), second])
    const terms = await admin<{ id: string; amount: number | null; currency: string | null }>(`SELECT id, "creditLimitAmount"::int AS amount, "creditLimitCurrency"::text AS currency FROM "PartyCompanyTerms" WHERE "partyId" = $1 AND "companyId" = $2 AND "endedAt" IS NULL`, [world.p1, world.companyA])
    const termsId = terms[0]?.id ?? newId()
    if (!credit) await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [ids.credit])
    else if (terms[0]) await force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = 10000, "creditLimitCurrency" = 'EUR' WHERE id = $1`, [termsId])
    else await force(`INSERT INTO "PartyCompanyTerms" (id, "tenantId", "partyId", "companyId", "creditLimitAmount", "creditLimitCurrency") VALUES ($1, $2, $3, $4, 10000, 'EUR')`, [termsId, world.tenantId, world.p1, world.companyA])
    return {
      off: async () => {
        await force('UPDATE "ApprovalRule" SET active = false WHERE id = ANY($1::uuid[])', [[ids.order, ids.credit]])
        await force(`UPDATE "PartyCompanyTerms" SET "creditLimitAmount" = $2, "creditLimitCurrency" = $3 WHERE id = $1`, [termsId, terms[0]?.amount ?? null, terms[0]?.currency ?? null])
      },
    }
  }

  it('confirmed while the customer still thinks about the price: nothing holds it, and the yes that comes later counts for the order', async () => {
    const order = await sentOrder('Made-up suits, confirmed early')
    await setPrice(order, '620')
    const orderId = await confirmed(order)
    const [line] = await admin<{ price: string; source: string }>('SELECT "unitPrice"::text AS price, "priceSource"::text AS source FROM "SalesOrderLine" WHERE "orderId" = $1', [orderId])
    expect(line).toMatchObject({ source: 'HAND', price: expect.stringMatching(/^620/) })
    expect(await one('SELECT status::text AS status, "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1', [orderId])).toEqual({ status: 'CONFIRMED', reapprovalNeededAt: null })
    // The request's page and the order's page say the same.
    expect(await as(sales, 'GET', `${priceUrl('REQUEST', order.id)}/state`)).toMatchObject({ state: 'WAITS' })
    expect(await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'WAITS' })
    await answer((await asksOn(order.id))[0]!.id, 'APPROVED')
    expect(await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'YES' })
  })

  it('a confirmed order whose price comes later: set without the order waiting; on a confirmed order that price stays', async () => {
    const order = await sentOrder('Made-up suits, price later')
    const orderId = await confirmed(order)
    await force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE "orderId" = $1`, [orderId])
    expect(await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'MISSING', missing: 1 })
    expect((await as(owner, 'GET', '/sales/order-price/waiting')).rows).toContainEqual(expect.objectContaining({ kind: 'ORDER', recordId: orderId, state: 'MISSING' }))
    const window = await as(owner, 'GET', priceUrl('ORDER', orderId))
    const made = await as(owner, 'PUT', priceUrl('ORDER', orderId), { lines: [{ lineId: window.lines[0].lineId, version: window.lines[0].version, price: '620' }], ask: true })
    // A price that was still to come cannot be "to come" again: no Undo is offered, and the take-back says so.
    expect(made).toMatchObject({ undo: false, view: { state: { state: 'WAITS' } } })
    expect((await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: made.givenId }, 409)).error.message).toContain('confirmed')
    expect(await one('SELECT "priceToFollow", "unitPrice"::text AS price FROM "SalesOrderLine" WHERE "orderId" = $1', [orderId])).toMatchObject({ priceToFollow: false, price: expect.stringMatching(/^620/) })
    expect(await one('SELECT "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1', [orderId])).toEqual({ reapprovalNeededAt: null })
    // Another price on it: this one has a way back.
    const again = await as(owner, 'GET', priceUrl('ORDER', orderId))
    const lower = await as(owner, 'PUT', priceUrl('ORDER', orderId), { lines: [{ lineId: again.lines[0].lineId, version: again.lines[0].version, price: '600' }], ask: false })
    expect(lower).toMatchObject({ undo: true, view: { state: { state: 'SET' } } })
    const back = await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: lower.givenId })
    expect(back.view.lines[0].price).toMatch(/^620/)
  })

  it('a price that comes later brings the deposit and the second person the order would have asked, on the real sum; the order goes on', async () => {
    const order = await sentOrder('Made-up suits, big and priced later')
    const orderId = await confirmed(order)
    await force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE "orderId" = $1`, [orderId])
    await force(`UPDATE "SalesOrder" SET "netAmount" = 0, "vatAmount" = 0, "grossAmount" = 0 WHERE id = $1`, [orderId])
    await force(`DELETE FROM "SalesOrderMilestone" WHERE "orderId" = $1`, [orderId])
    await force(`DELETE FROM "DepositRequest" WHERE "orderId" = $1`, [orderId])
    const before = await one<{ pct: string | null }>('SELECT "defaultDepositPct"::text AS pct FROM "Party" WHERE id = $1', [world.p1])
    const rule = newId()
    await force('UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1', [world.p1])
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: from 1,000 euro', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u.email = $5`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gte', value: '1000' }] }), `sam.sales.${NS}@seed-a.example.com`])
    try {
      const window = await as(owner, 'GET', priceUrl('ORDER', orderId))
      await as(owner, 'PUT', priceUrl('ORDER', orderId), { lines: [{ lineId: window.lines[0].lineId, version: window.lines[0].version, price: '620' }], ask: false })
      const now = await one<{ status: string; net: number; gross: number }>('SELECT status::text AS status, "netAmount"::int AS net, "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [orderId])
      expect(now).toMatchObject({ status: 'CONFIRMED', net: 124000 })
      // The second person is asked first: the customer is asked for no money before their yes.
      const deposits = () => admin(`SELECT status::text AS status, amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1`, [orderId])
      expect(await deposits()).toEqual([])
      // It is no change of the order: nothing to accept again, no amendment in its history.
      expect(await admin(`SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1`, [orderId])).toEqual([])
      const task = await one<{ id: string; status: string; version: number }>(`SELECT id, status::text AS status, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1`, [orderId])
      expect(task.status).toBe('PENDING')
      // The no stands in the history and is told; the work goes on.
      await as(sales, 'POST', `/approvals/tasks/${task.id}/reject`, { version: task.version, reasonCode: 'OTHER', reason: 'Made-up: too little for this work.' })
      expect(await one('SELECT status::text AS status FROM "SalesOrder" WHERE id = $1', [orderId])).toEqual({ status: 'CONFIRMED' })
      expect((await admin(`SELECT id FROM "AuditLog" WHERE action = 'orders.priceApprovalNo' AND "recordId" = $1`, [orderId])).length).toBe(1)
      expect(await deposits()).toEqual([])
    } finally {
      await force('UPDATE "Party" SET "defaultDepositPct" = $2::numeric WHERE id = $1', [world.p1, before.pct])
      await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
    }
  })

  it('three prices that come one after the other in the Prices sheet: the deposit, the credit and the second person follow the whole sum, the customer is asked once', async () => {
    const order = await sentOrder('Made-up suits, three lines priced one by one', 3)
    const orderId = await confirmed(order)
    await force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE "orderId" = $1`, [orderId])
    await force(`UPDATE "SalesOrder" SET "netAmount" = 0, "vatAmount" = 0, "grossAmount" = 0 WHERE id = $1`, [orderId])
    await force(`DELETE FROM "SalesOrderMilestone" WHERE "orderId" = $1`, [orderId])
    await force(`DELETE FROM "DepositRequest" WHERE "orderId" = $1`, [orderId])
    const before = await one<{ pct: string | null }>('SELECT "defaultDepositPct"::text AS pct FROM "Party" WHERE id = $1', [world.p1])
    const rules = await amountRules()
    await force('UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1', [world.p1])
    try {
      const lines = await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [orderId])
      expect(lines).toHaveLength(3)
      let sum = 0
      for (const [index, line] of lines.entries()) {
        const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [line.id])
        await as(owner, 'PUT', `/pricing/prices/lines/${line.id}`, { orderId, version, price: '5000' })
        const now = await one<{ status: string; net: number; gross: number }>('SELECT status::text AS status, "netAmount"::int AS net, "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [orderId])
        expect(now).toMatchObject({ status: 'CONFIRMED', net: 1_000_000 * (index + 1) })
        // One request for the second person's yes, one for the credit: each on the sum as it is now. The deposit and the customer wait for that yes.
        expect(await admin(`SELECT amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId]), `after price ${index + 1}`).toEqual([])
        sum = now.gross
        expect(await admin(`SELECT preview->'facts'->>'orderValue' AS value FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])).toHaveLength(1)
        expect(await admin(`SELECT t.id FROM "ApprovalTask" t JOIN "CreditCheck" c ON c.id = t."recordId" WHERE t.kind = 'CREDIT_OVERRIDE' AND c."recordId" = $1 AND t.status = 'PENDING'`, [orderId])).toHaveLength(1)
        expect(await asksOn(orderId)).toEqual([])
      }
      expect((await admin(`SELECT id FROM "AuditLog" WHERE action = 'orders.priceGiven' AND "recordId" = $1`, [orderId])).length).toBe(3)
      expect(await as(owner, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'SET', second: 'WAITS' })
      // The yes that is asked now speaks of the whole sum: it goes through.
      const task = await one<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
      await as(sales, 'POST', `/approvals/tasks/${task.id}/approve`, { version: task.version })
      // Now the deposit on the whole sum, and the customer is asked about the whole order, once.
      expect(await admin(`SELECT amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])).toEqual([{ amount: Math.round(sum * 0.3) }])
      expect((await asksOn(orderId)).map((row) => row.status)).toEqual(['OPEN'])
      expect(await as(owner, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'WAITS', second: null })
      const [ask] = await asksOn(orderId)
      const page = await as(buyer, 'GET', `/portal/approvals/${ask!.id}`)
      expect(JSON.stringify(page)).toMatch(/30[.,\u00a0 ]?000/)
    } finally {
      await force('UPDATE "Party" SET "defaultDepositPct" = $2::numeric WHERE id = $1', [world.p1, before.pct])
      await rules.off()
    }
  })

  it('a deposit somebody took away by hand stays away when the last price comes', async () => {
    const order = await sentOrder('Made-up suits, no deposit by hand', 2)
    const orderId = await confirmed(order)
    await force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE "orderId" = $1`, [orderId])
    await force(`UPDATE "SalesOrder" SET "netAmount" = 0, "vatAmount" = 0, "grossAmount" = 0 WHERE id = $1`, [orderId])
    const before = await one<{ pct: string | null }>('SELECT "defaultDepositPct"::text AS pct FROM "Party" WHERE id = $1', [world.p1])
    await force('UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1', [world.p1])
    try {
      const lines = await admin<{ id: string; version: number }>('SELECT id, version FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [orderId])
      await as(owner, 'PUT', `/pricing/prices/lines/${lines[0]!.id}`, { orderId, version: lines[0]!.version, price: '100' })
      const open = await admin(`SELECT id FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])
      expect(open).toHaveLength(1)
      await force(`UPDATE "DepositRequest" SET status = 'CANCELLED', "statusNote" = 'Removed by hand' WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])
      const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [lines[1]!.id])
      await as(owner, 'PUT', `/pricing/prices/lines/${lines[1]!.id}`, { orderId, version, price: '100' })
      expect(await admin(`SELECT id FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])).toEqual([])
    } finally {
      await force('UPDATE "Party" SET "defaultDepositPct" = $2::numeric WHERE id = $1', [world.p1, before.pct])
    }
  })

  /** Why each line of these orders may not be invoiced yet, by the line. */
  const holdsOf = async (lineIds: readonly string[]) => Object.fromEntries([...(await inTenant(h, world, (client) => priceHoldsInvoice(client, lineIds)))].map(([id, hold]) => [id, hold.why]))
  const linesNow = (orderId: string) => admin<{ id: string; version: number; price: string; later: boolean; source: string | null }>(`SELECT id, version, "unitPrice"::float8::text AS price, "priceToFollow" AS later, "priceSource"::text AS source FROM "SalesOrderLine" WHERE "orderId" = $1 AND NOT "takenOut" ORDER BY seq`, [orderId])
  const orderVersion = async (orderId: string) => (await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])).version
  /** All lines at these prices in one press of the price window. */
  async function priced(orderId: string, prices: readonly string[], ask: boolean): Promise<Json> {
    const view = await as(owner, 'GET', priceUrl('ORDER', orderId))
    return as(owner, 'PUT', priceUrl('ORDER', orderId), { lines: view.lines.map((line: Json, index: number) => ({ lineId: line.lineId, version: line.version, price: prices[index] })), ask })
  }
  const toFollow = (lineIds: readonly string[]) => force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE id = ANY($1::uuid[])`, [lineIds])
  /** A change of the order's own lines, as the Lines tab saves it; the answer the customer gives when it is asked. */
  async function changed(orderId: string, price: string, said: 'NOT_ASKED' | 'APPROVED' | 'REFUSED'): Promise<void> {
    const lines = await linesNow(orderId)
    await as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: another price', askCustomer: said !== 'NOT_ASKED', lines: lines.map((line, index) => (index === 0 ? { id: line.id, unitPrice: price } : { id: line.id })) }, 201)
    if (said === 'NOT_ASKED') return
    await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) })
    const ask = await one<{ id: string }>(`SELECT r.id FROM "ApprovalRequest" r JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.kind = 'REVISED_ORDER' AND r.status = 'OPEN' AND a."orderId" = $1`, [orderId])
    await answer(ask.id, said, said === 'REFUSED' ? 'Made-up: too much for us.' : undefined)
  }

  it('an order split in two: a price to come stays to come, a price the customer refused stays refused, on the part that goes too', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, split with their prices open', 3))
    const before = await linesNow(orderId)
    await toFollow(before.map((line) => line.id))
    await priced(orderId, ['600', '620', '640'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'REFUSED', 'Made-up: too high.')
    // The first line's price is still to come (made up past the rules: the database lets it only be written so).
    await toFollow([before[0]!.id])
    expect(await holdsOf(before.map((line) => line.id))).toEqual({ [before[0]!.id]: 'TO_FOLLOW', [before[1]!.id]: 'TOO_HIGH', [before[2]!.id]: 'TOO_HIGH' })
    await answeredByNow()
    const split = await as(owner, 'POST', `/sales/orders/${orderId}/split`, { version: await orderVersion(orderId), parts: [{ lines: [{ lineId: before[0]!.id }, { lineId: before[1]!.id }] }] }, 201)
    const partId = split.orders[0].id as string
    const part = await linesNow(partId)
    expect(part.map((line) => [line.later, line.price, line.source])).toEqual([[true, '0', null], [false, '620', 'HAND']])
    expect(await holdsOf(part.map((line) => line.id))).toEqual({ [part[0]!.id]: 'TO_FOLLOW', [part[1]!.id]: 'TOO_HIGH' })
    // Who sets prices has the card of the new order; its price typed, the customer's yes to it frees that part.
    expect(await as(sales, 'GET', `${priceUrl('ORDER', partId)}/state`)).toMatchObject({ state: 'MISSING', missing: 1 })
    await priced(partId, ['580', '590'], true)
    expect(await holdsOf(part.map((line) => line.id))).toEqual({ [part[0]!.id]: 'NO_ANSWER', [part[1]!.id]: 'NO_ANSWER' })
    await answer((await asksOn(partId)).at(-1)!.id, 'APPROVED')
    expect(await holdsOf(part.map((line) => line.id))).toEqual({})
    // The order that kept the rest knows its own no as before.
    expect(await holdsOf([before[2]!.id])).toEqual({ [before[2]!.id]: 'TOO_HIGH' })
  })

  /** One line's price typed in the Prices sheet, or put back to the agreed one. */
  const onTheSheet = async (orderId: string, lineId: string, price: string | null) => {
    const { version } = (await linesNow(orderId)).find((line) => line.id === lineId)!
    await as(owner, price === null ? 'POST' : 'PUT', `/pricing/prices/lines/${lineId}${price === null ? '/back' : ''}`, { orderId, version, ...(price === null ? {} : { price }) })
  }
  /** Every question about the order that is open: its prices, a changed order. */
  const openQuestions = async (orderId: string) =>
    (await admin<{ id: string; kind: string }>(`SELECT r.id, r.kind::text AS kind FROM "ApprovalRequest" r LEFT JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.status = 'OPEN' AND (r."recordId" = $1 OR a."orderId" = $1) ORDER BY r."createdAt", r.id`, [orderId]))
  const orderWaits = async (orderId: string) => (await one<{ waits: boolean }>('SELECT "reapprovalNeededAt" IS NOT NULL AS waits FROM "SalesOrder" WHERE id = $1', [orderId])).waits

  /** The order's first line made to measure for one person, of a product that names no base size. */
  async function measured(orderId: string): Promise<string> {
    const [line] = await linesNow(orderId)
    const profileId = newId()
    await force(
      `INSERT INTO "MeasurementProfile" (id, "tenantId", "partyId", "riderName", "garmentType", revision, measurements, "takenAt", "takenBy", "privacyNoticeRef", "privacyNoticeAt") VALUES ($1, $2, $3, 'Made-up rider', 'SUIT', 1, '{"chest":"100"}', now(), 'Made-up sales', 'made-up', now())`,
      [profileId, world.tenantId, world.p1],
    )
    await force('DELETE FROM "SalesOrderLineSize" WHERE "lineId" = $1', [line!.id])
    await force(`UPDATE "SalesOrderLine" SET kind = 'MADE_TO_MEASURE', quantity = 1, "measurementProfileId" = $2, "baseSize" = NULL, "netAmount" = round("unitPrice" * 100) WHERE id = $1`, [line!.id, profileId])
    return line!.id
  }

  it('a line made to measure takes another price at every door, with its way back and the customer\'s yes; its body, its size and its piece stay', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, one to measure', 2))
    const lineId = await measured(orderId)
    const [, other] = await linesNow(orderId)
    const unit = () => one<Json>(`SELECT kind::text, quantity, "measurementProfileId" AS profile, "unitPrice"::float8 AS price, "netAmount" AS net, "priceSource"::text AS source, (SELECT count(*)::int FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes FROM "SalesOrderLine" l WHERE id = $1`, [lineId])
    const { profile } = await unit()
    const at = (price: number, source = 'HAND') => ({ kind: 'MADE_TO_MEASURE', quantity: 1, profile, price, net: price * 100, source, sizes: 0 })
    const amend = async (who: Browser, lines: readonly Json[], status = 201, more: Json = {}) => as(who, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: another price', askCustomer: false, lines, ...more }, status)

    // Its first price, in the price window; another one there, and that one taken back.
    await toFollow([lineId])
    await priced(orderId, ['480', '500'], false)
    expect(await unit()).toEqual(at(480))
    const typed = await priced(orderId, ['470', '500'], false)
    expect([typed.undo, await unit()]).toEqual([true, at(470)])
    await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: typed.givenId })
    expect(await unit()).toEqual(at(480))
    // On the order's lines.
    await amend(owner, [{ id: lineId, unitPrice: '460' }, { id: other!.id }])
    expect(await unit()).toEqual(at(460))
    // On the Prices page: a lower one asks nobody, a higher one asks the customer, whose yes it is.
    await onTheSheet(orderId, lineId, '450')
    expect([await unit(), await openQuestions(orderId)]).toEqual([at(450), []])
    await onTheSheet(orderId, lineId, '490')
    const [asked, ...more] = await openQuestions(orderId)
    expect([await unit(), asked?.kind, more, await orderWaits(orderId)]).toEqual([at(490), 'REVISED_ORDER', [], true])
    await answer(asked!.id, 'APPROVED')
    expect([await unit(), await openQuestions(orderId), await orderWaits(orderId)]).toEqual([at(490), [], false])
    // A price they say no to is put back, with the whole change as it was.
    await onTheSheet(orderId, lineId, '520')
    await answer((await openQuestions(orderId))[0]!.id, 'REFUSED', 'Made-up: too much for us.')
    const change = await one<{ id: string }>('SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1 ORDER BY revision DESC LIMIT 1', [orderId])
    await as(owner, 'POST', `/sales/orders/${orderId}/changes/${change.id}/put-back`, { version: await orderVersion(orderId) }, 201)
    expect(await unit()).toEqual(expect.objectContaining({ price: 490, net: 49000, quantity: 1, sizes: 0, profile }))
    // A change with a fee for the customer.
    await as(owner, 'POST', `/sales/orders/${orderId}/priced-changes`, { version: await orderVersion(orderId), reason: 'Made-up: a fee', lines: [{ id: lineId, unitPrice: '495' }, { id: other!.id }], fee: '10' }, 201)
    expect(await unit()).toEqual(expect.objectContaining({ price: 495, net: 49500, quantity: 1, sizes: 0, profile }))

    // Only the price, and only for who sets prices.
    const line = (await linesNow(orderId)).find((entry) => entry.id === lineId)!
    await amend(sales, [{ id: lineId, unitPrice: '1' }, { id: other!.id }], 403)
    await as(sales, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, version: line.version, price: '1' }, 403)
    for (const wrong of [[{ id: lineId, sizes: [{ size: '50', quantity: 1 }] }, { id: other!.id }], [{ id: lineId, unitPrice: '480', sizes: [{ size: '50', quantity: 2 }] }, { id: other!.id }], [{ id: other!.id }]]) await amend(owner, wrong, 400)
    expect(await unit()).toEqual(expect.objectContaining({ price: 495, net: 49500, quantity: 1, sizes: 0 }))
    // The goods left: no price of a line moves any more, and the page says so in words.
    await force(`UPDATE "SalesOrder" SET status = 'SHIPPED' WHERE id = $1`, [orderId])
    expect((await as(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, version: line.version, price: '480' }, 409)).error.message).toBe(PRICES_WRITE_WORDS.frozenLine.en)
  })

  it('the Undo of a price in the sheet asks the customer nothing: it stood there before; the same words never let a price go up unasked', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, taken and taken back', 2))
    const lines = await linesNow(orderId)
    await toFollow(lines.map((line) => line.id))
    await priced(orderId, ['500', '300'], false)
    const [one_, two] = [lines[0]!.id, lines[1]!.id]
    const put = async (lineId: string, price: string, undo?: true, more: Json = {}) => as(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, version: (await linesNow(orderId)).find((line) => line.id === lineId)!.version, price, ...(undo ? { undo } : {}), ...more })
    const state = async () => [(await linesNow(orderId)).map((line) => line.price), (await openQuestions(orderId)).length, await orderWaits(orderId)]
    // Two lines of one order, lower, and both back.
    await put(one_, '480')
    await put(two, '280')
    await put(one_, '500', true)
    await put(two, '300', true)
    expect(await state()).toEqual([['500', '300'], 0, false])
    // Not what stood there: it goes up, so the customer is asked, whatever the press calls itself.
    await put(one_, '480')
    await put(one_, '510', true)
    expect(await state()).toEqual([['510', '300'], 1, true])
    // A price nobody said yes to yet is no price to go back to unasked.
    await put(one_, '490')
    await put(one_, '510', true)
    expect(await state()).toEqual([['510', '300'], 1, true])
    // Free before: back to 0 with its words.
    await put(two, '0', undefined, { freeReason: 'Made-up: a gift' })
    await put(two, '300')
    await put(two, '0', true, { freeReason: 'Made-up: it was free before' })
    expect((await linesNow(orderId)).map((line) => line.price)).toEqual(['510', '0'])
    // A colleague changed it in between, or the moment is over: no Undo any more.
    await answer((await openQuestions(orderId))[0]!.id, 'APPROVED')
    await put(one_, '400')
    await force(`UPDATE "SalesOrderAmendment" SET "createdAt" = "createdAt" - interval '1 hour' WHERE "orderId" = $1`, [orderId])
    await put(one_, '510', true)
    expect(await state()).toEqual([['510', '0'], 1, true])
  })

  it('a yes that the customer gave in between was to the lower price: then the Undo is a plain press and asks; the same after more pieces', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, a yes in between', 2))
    const [one_, two] = (await linesNow(orderId)).map((line) => line.id)
    await toFollow([one_!, two!])
    await priced(orderId, ['500', '300'], false)
    const put = async (lineId: string, price: string, undo?: true) => as(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId, version: (await linesNow(orderId)).find((line) => line.id === lineId)!.version, price, ...(undo ? { undo } : {}) })
    await put(one_!, '400')
    await put(two!, '390')
    const [asked] = await openQuestions(orderId)
    await answer(asked!.id, 'APPROVED')
    expect([await openQuestions(orderId), await orderWaits(orderId)]).toEqual([[], false])
    await put(one_!, '500', true)
    expect([(await linesNow(orderId)).map((line) => line.price), (await openQuestions(orderId)).length, await orderWaits(orderId)]).toEqual([['500', '390'], 1, true])

    // More pieces at the lower price, without a question: going back to the higher one on all of them asks.
    await answer((await openQuestions(orderId))[0]!.id, 'APPROVED')
    await put(one_!, '400')
    const [size] = await admin<{ size: string; quantity: number }>('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1', [one_])
    await as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: more of them', askCustomer: false, lines: [{ id: one_, sizes: [{ size: size!.size, quantity: size!.quantity + 8 }] }, { id: two }] }, 201)
    expect(await orderWaits(orderId)).toBe(false)
    await put(one_!, '500', true)
    expect([(await openQuestions(orderId)).length, await orderWaits(orderId)]).toEqual([1, true])
  })

  it('another price in the sheet while the customer still thinks: one question, about the price of now, and the order goes on', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, typed twice in the sheet'))
    const [line] = await linesNow(orderId)
    await toFollow([line!.id])
    await onTheSheet(orderId, line!.id, '150')
    const [first] = await openQuestions(orderId)
    await onTheSheet(orderId, line!.id, '175')
    const open = await openQuestions(orderId)
    expect([open.map((ask) => ask.kind), await orderWaits(orderId)]).toEqual([['ORDER_PRICE'], false])
    expect(JSON.stringify((await as(buyer, 'GET', `/portal/approvals/${open[0]!.id}`)).content.priceFacts)).toMatch(/2 × [^"]*175/)
    // The question before it takes no answer any more; why is kept with it.
    expect((await as(buyer, 'GET', `/portal/approvals/${first!.id}`)).may.answer).toBe(false)
    expect(Object.values(PRICE_CHANGED_AGAIN)).toContain((await one<{ why: string }>('SELECT "withdrawReason" AS why FROM "ApprovalRequest" WHERE id = $1', [first!.id])).why)
    expect((await as(buyer, 'GET', '/portal/approvals?state=OPEN')).items.map((item: Json) => item.id).filter((id: string) => [first!.id, open[0]!.id].includes(id))).toEqual([open[0]!.id])

    // Their yes is a yes to 175. From then on a price is an agreed thing that changes: the changed order asks, alone.
    await answer(open[0]!.id, 'APPROVED')
    expect([await holdsOf([line!.id]), await openQuestions(orderId)]).toEqual([{}, []])
    await onTheSheet(orderId, line!.id, '190')
    expect([(await openQuestions(orderId)).map((ask) => ask.kind), await orderWaits(orderId)]).toEqual([['REVISED_ORDER'], true])
  })

  it('two lines, one of them typed again: still one question, about both; taken back, no question is left and the price before stands', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, two prices in the sheet', 2))
    const [first, second] = await linesNow(orderId)
    await toFollow([first!.id, second!.id])
    await onTheSheet(orderId, first!.id, '150')
    // A price is still to come: nobody is asked about half an order.
    expect(await openQuestions(orderId)).toEqual([])
    await onTheSheet(orderId, second!.id, '200')
    await onTheSheet(orderId, first!.id, '175')
    const open = await openQuestions(orderId)
    expect([open.map((ask) => ask.kind), await orderWaits(orderId)]).toEqual([['ORDER_PRICE'], false])
    const shown = JSON.stringify((await as(buyer, 'GET', `/portal/approvals/${open[0]!.id}`)).content.priceFacts)
    for (const price of [/2 × [^"]*175/, /2 × [^"]*200/, /[^0-9]750/]) expect(shown).toMatch(price)

    const [given] = await admin<{ id: string }>(`SELECT after->>'givenId' AS id FROM "AuditLog" WHERE action = $1 AND "recordId" = $2 ORDER BY at DESC, id DESC LIMIT 1`, [PRICE_GIVEN_ACTION, orderId])
    await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: given!.id })
    expect((await linesNow(orderId)).map((line) => line.price)).toEqual(['150', '200'])
    expect([await openQuestions(orderId), await orderWaits(orderId)]).toEqual([[], false])
    // Nobody said yes to these prices: no invoice goes on them.
    expect(Object.keys(await holdsOf([first!.id, second!.id])).sort()).toEqual([first!.id, second!.id].sort())
  })

  /** An order of two lines at 100 each, accepted; its first line then goes up in the sheet, so a changed order waits for the customer. */
  async function changedAndWaiting(subject: string): Promise<{ readonly orderId: string; readonly lineIds: readonly string[] }> {
    const orderId = await confirmed(await sentOrder(subject, 2))
    const lineIds = (await linesNow(orderId)).map((line) => line.id)
    await priced(orderId, ['100', '100'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'APPROVED')
    await onTheSheet(orderId, lineIds[0]!, '130')
    expect([(await openQuestions(orderId)).map((ask) => ask.kind), await orderWaits(orderId)]).toEqual([['REVISED_ORDER'], true])
    return { orderId, lineIds }
  }

  it('a changed order waits, then a price is set in the window: its newest version is asked, alone, and that yes frees the order and the invoice', async () => {
    for (const ask of [true, false]) {
      const { orderId, lineIds } = await changedAndWaiting(`Made-up suits, changed and then priced, asked ${ask}`)
      const [before] = await openQuestions(orderId)
      await priced(orderId, ['130', '140'], ask)
      const open = await openQuestions(orderId)
      expect(open.map((one) => one.kind)).toEqual(['REVISED_ORDER'])
      expect(open[0]!.id).not.toBe(before!.id)
      expect((await as(buyer, 'GET', `/portal/approvals/${open[0]!.id}`)).may.answer).toBe(true)
      // The window says that the customer has it.
      expect((await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).state).toBe('WAITS')
      await answer(open[0]!.id, 'APPROVED')
      expect([await openQuestions(orderId), await orderWaits(orderId), await holdsOf(lineIds)]).toEqual([[], false, {}])
      expect((await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).state).toBe('YES')
    }
  })

  it('their no to that version is a no to the prices in it; taken back in time, the version before the price is asked again', async () => {
    const { orderId, lineIds } = await changedAndWaiting('Made-up suits, changed, priced and refused')
    const made = await priced(orderId, ['130', '140'], true)
    await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: made.givenId })
    const [again, ...more] = await openQuestions(orderId)
    expect([again!.kind, more, (await linesNow(orderId)).map((line) => line.price)]).toEqual(['REVISED_ORDER', [], ['130', '100']])
    expect((await as(buyer, 'GET', `/portal/approvals/${again!.id}`)).may.answer).toBe(true)
    await priced(orderId, ['130', '150'], true)
    await answer((await openQuestions(orderId))[0]!.id, 'REFUSED', 'Made-up: too much for us.')
    expect([await openQuestions(orderId), await holdsOf(lineIds)]).toEqual([[], { [lineIds[0]!]: 'TOO_HIGH', [lineIds[1]!]: 'TOO_HIGH' }])
    expect(await as(owner, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'TOO_HIGH', words: 'Made-up: too much for us.' })
  })

  it('a price is asked, then the lines change at their own page: the changed order is asked in its place, and its yes is a yes to every price', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, asked and then changed', 2))
    const lineIds = (await linesNow(orderId)).map((line) => line.id)
    await priced(orderId, ['100', '150'], true)
    expect((await openQuestions(orderId)).map((ask) => ask.kind)).toEqual(['ORDER_PRICE'])
    await as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: another price', askCustomer: true, lines: [{ id: lineIds[0]!, unitPrice: '130' }, { id: lineIds[1]! }] }, 201)
    await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) })
    const open = await openQuestions(orderId)
    expect(open.map((ask) => ask.kind)).toEqual(['REVISED_ORDER'])
    // Their yes is a yes to 150 too, so the page says 150, though the change left that line as it was.
    const { content } = await as(buyer, 'GET', `/portal/approvals/${open[0]!.id}`)
    expect((content.priceFacts as { value: string }[]).map((fact) => fact.value.replace(/\s/g, ' '))).toEqual(['2 × € 130,00', '2 × € 150,00'])
    expect((content.priceFacts as { label: string }[]).every((fact) => fact.label.length > 3)).toBe(true)
    await answer(open[0]!.id, 'APPROVED')
    expect([await openQuestions(orderId), await orderWaits(orderId), await holdsOf(lineIds)]).toEqual([[], false, {}])
  })

  it('a price is taken back while the changed order waits: the yes to the order as it is again frees its invoice', async () => {
    const { orderId, lineIds } = await changedAndWaiting('Made-up suits, changed, priced, taken back and accepted')
    const made = await priced(orderId, ['130', '140'], true)
    await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: made.givenId })
    const [again] = await openQuestions(orderId)
    await answer(again!.id, 'APPROVED')
    expect([await openQuestions(orderId), await orderWaits(orderId), await holdsOf(lineIds)]).toEqual([[], false, {}])
  })

  it('a changed order with one price for a size, and a line whose price is still to come: the page says each', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, a size of its own and a price to come', 2))
    const [first, second] = await linesNow(orderId)
    await priced(orderId, ['100', '150'], true)
    const [{ size, quantity }] = (await admin<{ size: string; quantity: number }>('SELECT size, quantity FROM "SalesOrderLineSize" WHERE "lineId" = $1 ORDER BY size LIMIT 1', [first!.id])) as [{ size: string; quantity: number }]
    await toFollow([second!.id])
    await as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: a size of its own', askCustomer: true, lines: [{ id: first!.id, sizes: [{ size, quantity: quantity + 1, unitPrice: '120' }, { size: '54', quantity: 2 }] }, { id: second!.id }] }, 201)
    await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) })
    const { content } = await as(buyer, 'GET', `/portal/approvals/${(await openQuestions(orderId))[0]!.id}`)
    const values = (content.priceFacts as { value: string }[]).map((fact) => fact.value.replace(/\s/g, ' '))
    expect(values).toEqual([`${quantity + 1} × € 120,00 (${size}) + 2 × € 100,00 (54)`, expect.stringMatching(/^\d+ × prezzo da definire$/)])
  })

  it('a price is asked, pieces are added, then a price is typed in the sheet: the newest version is asked, and its yes ends the wait', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, asked, more pieces, priced again', 2))
    const lineIds = (await linesNow(orderId)).map((line) => line.id)
    await priced(orderId, ['100', '150'], true)
    await as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: two pieces more', askCustomer: true, lines: [{ id: lineIds[0]!, sizes: [{ size: '50', quantity: 4 }] }, { id: lineIds[1]! }] }, 201)
    await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) })
    await onTheSheet(orderId, lineIds[1]!, '160')
    const [open, ...more] = await openQuestions(orderId)
    const [newest] = await admin<{ id: string }>('SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1 ORDER BY revision DESC LIMIT 1', [orderId])
    expect([open!.kind, (await one<{ recordId: string }>('SELECT "recordId" FROM "ApprovalRequest" WHERE id = $1', [open!.id])).recordId, more]).toEqual(['REVISED_ORDER', newest!.id, []])
    expect((await as(buyer, 'GET', `/portal/approvals/${open!.id}`)).may.answer).toBe(true)
    await answer(open!.id, 'APPROVED')
    expect([await openQuestions(orderId), await orderWaits(orderId), await holdsOf(lineIds)]).toEqual([[], false, {}])
  })

  it('their answer lands in the moment another price is typed in the sheet: nothing is written, the page is read again', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, answered in that moment'))
    const [line] = await linesNow(orderId)
    await toFollow([line!.id])
    await onTheSheet(orderId, line!.id, '150')
    const [ask] = await openQuestions(orderId)
    const { version } = (await linesNow(orderId))[0]!
    await admin('BEGIN')
    let typing: Promise<Json> | null = null
    try {
      // The answer is written and not yet there for others to read; the price finds the question open, and waits for its row.
      await admin('SET LOCAL session_replication_role = replica')
      await admin(`UPDATE "ApprovalRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE id = $1`, [ask!.id])
      typing = as(owner, 'PUT', `/pricing/prices/lines/${line!.id}`, { orderId, version, price: '175' }, 409)
      for (let turn = 0; turn < 100; turn += 1) {
        const [{ n }] = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)) as [{ n: number }]
        if (n > 0) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    } finally {
      await admin('COMMIT')
    }
    expect((await typing!).error.message).toBe(AGREED_WORDS.stale.en)
    expect([(await linesNow(orderId)).map((row) => row.price), await openQuestions(orderId)]).toEqual([['150'], []])
  })

  it('the lines changed at their own page count too: up without asking waits, the customer’s yes to the changed order frees it, its no holds it', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, changed at their lines'))
    const [line] = await linesNow(orderId)
    await toFollow([line!.id])
    await priced(orderId, ['100'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'APPROVED')
    expect(await holdsOf([line!.id])).toEqual({})
    await changed(orderId, '140', 'NOT_ASKED')
    expect(await holdsOf([line!.id])).toEqual({ [line!.id]: 'WENT_UP' })
    await changed(orderId, '150', 'REFUSED')
    expect(await holdsOf([line!.id])).toEqual({ [line!.id]: 'TOO_HIGH' })
    await changed(orderId, '100', 'NOT_ASKED')
    expect(await holdsOf([line!.id])).toEqual({})
    // The other way round: refused in the price window, a little more accepted as a changed order.
    await priced(orderId, ['620'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'REFUSED', 'Made-up: too high.')
    await changed(orderId, '630', 'APPROVED')
    expect(await holdsOf([line!.id])).toEqual({})
  })

  it('a price we asked the customer about is a price they read: the Confirm window and the news of the confirmed order do not say that they read none', async () => {
    const order = await sentOrder('Made-up jackets, asked about before the Confirm')
    await setPrice(order, '410')
    const look = async () => {
      const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [order.id])
      return (await as(owner, 'POST', `/sales/order-requests/${order.id}/confirm/look`, { version, as: 'ORDER', promiseDate: '2099-03-01', map: [{ lineId: order.lineId, into: [{ styleId: G.style, colourwayId: G.black }] }] })).prices.lines
    }
    expect(await look()).toEqual([expect.objectContaining({ from: 'HAND', price: '410', seen: true })])
    expect(await inTenant(h, world, async (client) => pricesToldOf(client, await confirmed(order)))).toBeNull()
    // Our question taken back: they may never have opened it.
    const takenBack = await sentOrder('Made-up jackets, a question taken back')
    const { givenId } = await setPrice(takenBack, '410')
    await as(owner, 'POST', `${priceUrl('REQUEST', takenBack.id)}/take-back`, { givenId })
    await setPrice(takenBack, '410', false)
    expect(await inTenant(h, world, async (client) => pricesToldOf(client, await confirmed(takenBack)))).toBe('NOW')
    // Set without a question: they read it nowhere before the news of the order.
    const quiet = await sentOrder('Made-up jackets, a price nobody told them')
    await setPrice(quiet, '410', false)
    expect(await inTenant(h, world, async (client) => pricesToldOf(client, await confirmed(quiet)))).toBe('NOW')
  })

  it('a private customer: their yes to a price without VAT is a yes to the order that stands with it; a price lowered on the draft holds no invoice', async () => {
    const mode = await one<{ mode: string }>('SELECT "taxMode"::text AS mode FROM "PartyTaxIdentity" WHERE "partyId" = $1 LIMIT 1', [world.p1])
    await force(`UPDATE "PartyTaxIdentity" SET "taxMode" = 'IT_B2C' WHERE "partyId" = $1`, [world.p1])
    try {
      const order = await sentOrder('Made-up suit for a private rider')
      await setPrice(order, '450')
      const [ask] = await asksOn(order.id)
      // On the request the question says the price without VAT, and so it was answered.
      expect(JSON.stringify(await as(buyer, 'GET', `/portal/approvals/${ask!.id}`))).toContain('In tutto, senza IVA')
      await answer(ask!.id, 'APPROVED')
      const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [order.id])
      const look = await as(owner, 'POST', `/sales/order-requests/${order.id}/confirm/look`, { version, as: 'ORDER', promiseDate: '2099-03-01', map: [{ lineId: order.lineId, into: [{ styleId: G.style, colourwayId: G.black }] }] })
      expect(look.prices.lines).toEqual([expect.objectContaining({ from: 'HAND', price: '549', seen: true })])
      const orderId = await confirmed(order)
      const lines = await linesNow(orderId)
      expect(lines.map((line) => Number(line.price))).toEqual([549])
      expect(await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'YES' })
      expect(await holdsOf(lines.map((line) => line.id))).toEqual({})
      expect(await inTenant(h, world, (client) => pricesToldOf(client, orderId))).toBeNull()
      // The question they answered reads on the order's page as the order stands: with VAT, and it says so.
      const page = JSON.stringify(await as(buyer, 'GET', `/portal/approvals/${ask!.id}`))
      expect(page).toContain('In tutto, IVA inclusa')
      expect(page).toContain('549')
      // Nobody was asked, the price went down on the draft: nothing went up on the order.
      const lowered = await sentOrder('Made-up suit, a lower price')
      await setPrice(lowered, '500', false)
      await setPrice(lowered, '450', false)
      const lower = await linesNow(await confirmed(lowered))
      expect(lower.map((line) => Number(line.price))).toEqual([549])
      expect(await holdsOf(lower.map((line) => line.id))).toEqual({})
    } finally {
      await force(`UPDATE "PartyTaxIdentity" SET "taxMode" = $2::"PartyTaxMode" WHERE "partyId" = $1`, [world.p1, mode.mode])
    }
  })

  it('a private customer: a price typed on the made order, in the window or in the sheet, is without VAT as on the draft; what nobody typed stays to the last digit', async () => {
    const mode = await one<{ mode: string }>('SELECT "taxMode"::text AS mode FROM "PartyTaxIdentity" WHERE "partyId" = $1 LIMIT 1', [world.p1])
    await force(`UPDATE "PartyTaxIdentity" SET "taxMode" = 'IT_B2C' WHERE "partyId" = $1`, [world.p1])
    try {
      const order = await sentOrder('Made-up suits for a private rider, the price later', 2)
      const orderId = await confirmed(order)
      await toFollow((await linesNow(orderId)).map((line) => line.id))
      const read = async () => as(owner, 'GET', priceUrl('ORDER', orderId))
      expect((await read()).vatOnTop).toBe('22.00')
      // Its first price: 620 for us, 756.40 for them.
      await priced(orderId, ['620', '333.33'], false)
      expect((await linesNow(orderId)).map((line) => Number(line.price))).toEqual([756.4, 406.6626])
      expect((await read()).lines.map((line: Json) => Number(line.price))).toEqual([620, 333.33])
      // Another price for the first line: the second is sent as it was read, and stays.
      await priced(orderId, ['500', (await read()).lines[1].price], false)
      expect((await linesNow(orderId)).map((line) => Number(line.price))).toEqual([610, 406.6626])
      // The Prices sheet reads and types the same.
      const [first] = await linesNow(orderId)
      const answer = await as(owner, 'PUT', `/pricing/prices/lines/${first!.id}`, { orderId, version: first!.version, price: '450' })
      expect(Number(answer.line.factory.price)).toBe(450)
      expect((await linesNow(orderId)).map((line) => Number(line.price))).toEqual([549, 406.6626])
      // An older price, once typed with the VAT in it: another one, and "Undo" with what the page showed. It is back to the last digit, and nobody is asked.
      const [, second] = await linesNow(orderId)
      const put = async (price: string, undo = false) => {
        const line = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [second!.id])
        return as(owner, 'PUT', `/pricing/prices/lines/${second!.id}`, { orderId, version: line.version, price, ...(undo ? { undo } : {}) })
      }
      await force('UPDATE "SalesOrderLine" SET "unitPrice" = 399.99 WHERE id = $1', [second!.id])
      expect(Number((await put('327.86')).line.factory.price)).toBe(327.86)
      expect(Number((await linesNow(orderId))[1]!.price)).toBe(399.99)
      await put('300')
      expect(Number((await linesNow(orderId))[1]!.price)).toBe(366)
      const asked = async () => (await one<{ n: number }>('SELECT count(*)::int AS n FROM "ApprovalRequest" WHERE "recordId" IN (SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1)', [orderId])).n
      const before = await asked()
      await put('327.86', true)
      expect([Number((await linesNow(orderId))[1]!.price), await asked()]).toEqual([399.99, before])
      // A charge too: 40 for us, 48.80 for them.
      const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId])
      const charged = await as(owner, 'POST', `/sales/orders/${orderId}/charges`, { version, label: 'Made-up rush fee', amount: '40' })
      expect(charged.charge.amount).toBe(4000)
      expect((await one<{ price: string }>('SELECT "unitPrice"::text AS price FROM "SalesOrderLine" WHERE id = $1', [charged.charge.lineId])).price).toMatch(/^48\.80*$/)
    } finally {
      await force(`UPDATE "PartyTaxIdentity" SET "taxMode" = $2::"PartyTaxMode" WHERE "partyId" = $1`, [world.p1, mode.mode])
    }
  })

  it('a price of the list is one answer everywhere: the card, who sets prices, the Confirm window before the press, the order, the customer’s news', async () => {
    const order = await sentOrder('Made-up jackets, a product with no colour picked')
    // The product stands on the line, its colour does not; the product is not in the customer's catalogue (its papers are not released).
    await force('UPDATE "PortalOrderRequestLine" SET "styleId" = $2 WHERE id = $1', [order.lineId, G.style])
    const was = await one<{ status: string }>('SELECT status::text AS status FROM "Style" WHERE id = $1', [G.style])
    await force(`UPDATE "Style" SET status = 'DRAFT' WHERE id = $1`, [G.style])
    try {
      const card = await as(sales, 'GET', `${priceUrl('REQUEST', order.id)}/state`)
      expect(card).toMatchObject({ state: 'SET', from: 'LIST', missing: 0, who: [] })
      const view = await as(owner, 'GET', priceUrl('REQUEST', order.id))
      const listed = view.lines[0].price as string
      expect(view.lines[0]).toMatchObject({ from: 'LIST', agreed: false })
      expect(Number(listed)).toBeGreaterThan(0)
      // Nobody gets a card to set a price that is there.
      expect(((await as(owner, 'GET', '/sales/order-price/waiting')).rows as Json[]).map((row) => row.recordId)).not.toContain(order.id)

      const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [order.id])
      const body = { version, as: 'ORDER', promiseDate: '2099-03-01', map: [{ lineId: order.lineId, into: [{ styleId: G.style, colourwayId: G.black }] }] }
      const seen = await as(owner, 'POST', `/sales/order-requests/${order.id}/confirm/look`, body)
      expect(seen.prices.lines).toEqual([{ seq: 1, from: 'LIST', price: listed, pieces: 2, seen: false }])
      // Who sees no prices reads where it comes from, and no amount.
      const blind = await as(sales, 'POST', `/sales/order-requests/${order.id}/confirm/look`, body)
      expect(blind.prices.lines).toEqual([{ seq: 1, from: 'LIST', pieces: 2, seen: false }])
      expect(JSON.stringify(blind)).not.toContain(listed)

      const orderId = await confirmed(order)
      const [line] = await linesNow(orderId)
      expect({ price: Number(line!.price), later: line!.later }).toEqual({ price: Number(listed), later: false })
      expect(await as(sales, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'SET', from: 'LIST' })
      expect(await inTenant(h, world, (client) => pricesToldOf(client, orderId))).toBe('NOW')

      // The customer read ANOTHER price before (its order sent again, the list moved since): the Confirm window and the news say the same.
      for (const [shown, told] of [['100', 'NOW'], [listed, null]] as const) {
        const again = await sentOrder('Made-up jackets, with a price they saw')
        await force('UPDATE "PortalOrderRequestLine" SET "styleId" = $2, "unitPriceShown" = $3 WHERE id = $1', [again.lineId, G.style, shown])
        const now = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [again.id])
        const before = await as(owner, 'POST', `/sales/order-requests/${again.id}/confirm/look`, { ...body, version: now.version, map: [{ lineId: again.lineId, into: [{ styleId: G.style, colourwayId: G.black }] }] })
        expect(before.prices.lines[0], shown).toMatchObject({ price: listed, seen: told === null })
        const madeId = await confirmed(again)
        expect(await inTenant(h, world, (client) => pricesToldOf(client, madeId)), shown).toBe(told)
      }
    } finally {
      await force('UPDATE "Style" SET status = $2::"StyleStatus" WHERE id = $1', [G.style, was.status])
    }
  })

  it('the customer’s own wish for one line is a yes to that line, never to a price of another line that they refused', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, one refused and one at their own price', 2))
    const [refused, theirs] = await linesNow(orderId)
    await toFollow([refused!.id, theirs!.id])
    await priced(orderId, ['620', '100'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'REFUSED', 'Made-up: too high.')
    expect(await holdsOf([refused!.id, theirs!.id])).toEqual({ [refused!.id]: 'TOO_HIGH', [theirs!.id]: 'TOO_HIGH' })
    // The price the customer typed for the second line in the portal; the office takes it over in the Prices sheet.
    await force(
      `INSERT INTO "OrderBrandPrice" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "unitPrice", currency, source, "updatedAt")
         SELECT $2, l."tenantId", o."companyId", o."partyId", o.id, l.id, 90, o.currency, 'PORTAL', now() FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l.id = $1`,
      [theirs!.id, newId()],
    )
    const { version } = await one<{ version: number }>('SELECT version FROM "SalesOrderLine" WHERE id = $1', [theirs!.id])
    await as(owner, 'PUT', `/pricing/prices/lines/${theirs!.id}`, { orderId, version, price: '90' })
    expect(await one(`SELECT after->>'customerSaidYes' AS yes FROM "AuditLog" WHERE action = 'orders.amend' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [orderId])).toEqual({ yes: 'true' })
    expect(await holdsOf([refused!.id, theirs!.id])).toEqual({ [refused!.id]: 'TOO_HIGH' })
  })

  it('after a no every next price waits for a yes, a lower one too', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, 580 at most'))
    const [line] = await linesNow(orderId)
    await toFollow([line!.id])
    await priced(orderId, ['620'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'REFUSED', 'Made-up: 580 at most.')
    expect((await priced(orderId, ['619'], false)).view.invoiceWaits).toBe('TOO_HIGH')
    // The portal's clock of this test runs ahead of the office's: the no was before the words of the phone.
    await force(`UPDATE "ApprovalRequest" SET "answeredAt" = now() - interval '1 minute' WHERE kind = 'ORDER_PRICE' AND "recordId" = $1`, [orderId])
    expect((await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/agreed`, { reason: 'Made-up: agreed by phone.' })).view.invoiceWaits).toBeNull()
  })

  it('a size with a price of its own: one price for the line takes it away, Undo brings it back', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, a big size costs more'))
    const [line] = await linesNow(orderId)
    await force(`UPDATE "SalesOrderLine" SET "unitPrice" = 100, "netAmount" = 26000 WHERE id = $1`, [line!.id])
    await force(`UPDATE "SalesOrderLineSize" SET "unitPrice" = 130 WHERE "lineId" = $1`, [line!.id])
    const sizes = () => admin<{ price: string | null }>(`SELECT "unitPrice"::float8::text AS price FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [line!.id])
    const made = await priced(orderId, ['90'], false)
    expect(await sizes()).toEqual([{ price: null }])
    const back = await as(owner, 'POST', `${priceUrl('ORDER', orderId)}/take-back`, { givenId: made.givenId })
    expect(back.view.lines[0]).toMatchObject({ price: expect.stringMatching(/^100/), bySize: [expect.objectContaining({ price: expect.stringMatching(/^130/) })] })
    expect(await sizes()).toEqual([{ price: '130' }])
  })

  it('a second person asked about the price: while the yes is not there, the print asks for words', async () => {
    const rules = await amountRules(false)
    try {
      const order = await sentOrder('Made-up suits, the sum comes later')
      const orderId = await confirmed(order)
      const [line] = await linesNow(orderId)
      await toFollow([line!.id])
      const asked = async () => ((await as(owner, 'GET', `/production/orders/${orderId}/print-start`)).problems as Json[]).map((problem) => problem.code as string).filter((code) => code.startsWith('PRICE_YES_'))
      expect(await asked()).toEqual([])
      await priced(orderId, ['5000'], false)
      expect(await asked()).toEqual(['PRICE_YES_WAITS'])
      const task = await one<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
      await as(sales, 'POST', `/approvals/tasks/${task.id}/reject`, { version: task.version, reasonCode: 'OTHER', reason: 'Made-up: too little.' })
      expect(await asked()).toEqual(['PRICE_YES_NO'])
      const preview = await as(owner, 'GET', `/production/orders/${orderId}/print-start`)
      expect(preview.overrideCodes).toContain('PRICE_YES_NO')
      expect(readableText(preview.problems)).not.toContain('10000')
      // One piece made first is work too: the same question, before the leather is cut.
      const offer = (await as(owner, 'GET', `/production/orders/${orderId}/one-first`)).lines[0]
      const oneFirst = await owner.send('POST' as never, `/production/orders/${orderId}/one-first`, { salesOrderLineId: offer.salesOrderLineId, size: offer.sizes[0].size }, { headers: { 'idempotency-key': `price-${newId()}` } } as never)
      expect(oneFirst.status, JSON.stringify(oneFirst.body)).toBe(409)
      const said = ((oneFirst.body as Json).error.issues as Json[]).find((issue) => issue.path === 'override/PRICE_YES_NO')
      expect(said, JSON.stringify(oneFirst.body)).toBeDefined()
      expect(JSON.stringify(said)).toContain('Una seconda persona ha detto no al prezzo')
      // The same work released by hand, without the print: the same question in words, once.
      const made = await as(owner, 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: line!.id }] }, 201)
      const byHand = (override?: Json) => owner.send('POST' as never, `/production/work-orders/${made.workOrder.id}/release`, { materialOverride: { reason: 'Made-up: the leather comes next week' }, ...(override ? { override } : {}) }, { headers: { 'idempotency-key': `price-${newId()}` } })
      const refused = await byHand()
      expect(refused.status, JSON.stringify(refused.body)).toBe(409)
      expect((refused.body as Json).error.issues.map((issue: Json) => String(issue.path))).toContain('override/PRICE_YES_NO')
      // Many at once: the list says it before the press.
      const listed = (await as(owner, 'POST', '/views/bulk/preview', { listKey: 'production.work-orders.release', ids: [made.workOrder.id], changes: { status: 'RELEASED' } })).rows[0]
      expect(JSON.stringify(listed.refusal?.said), JSON.stringify(listed)).toContain('A second person said no to the price of this order.')
      expect(JSON.stringify(listed.refusal.said)).toContain('Una seconda persona ha detto no al prezzo di questo ordine.')
      const went = await byHand({ reason: 'Made-up: agreed with the director by phone', codes: ['PRICE_YES_NO'] })
      expect(went.status, JSON.stringify(went.body)).toBe(200)
    } finally {
      await rules.off()
    }
  })

  it('the second person is asked first: the customer reads the question and the deposit after their yes; the split part and a higher price ask it too; the invoice waits', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, the director first', 2))
    const rules = await amountRules(false)
    const before = await one<{ pct: string | null }>('SELECT "defaultDepositPct"::text AS pct FROM "Party" WHERE id = $1', [world.p1])
    await force('UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1', [world.p1])
    const pending = (orderId: string) => admin<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
    const deposits = async (orderId: string) => (await admin(`SELECT id FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])).length
    try {
      const [one_, two] = await linesNow(orderId)
      await toFollow([one_!.id, two!.id])
      await force(`UPDATE "SalesOrder" SET "netAmount" = 0, "vatAmount" = 0, "grossAmount" = 0 WHERE id = $1`, [orderId])
      await force(`DELETE FROM "SalesOrderMilestone" WHERE "orderId" = $1`, [orderId])
      await force(`DELETE FROM "DepositRequest" WHERE "orderId" = $1`, [orderId])
      await priced(orderId, ['5000', '5000'], true)
      expect(await as(owner, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'SET', second: 'WAITS' })
      expect([(await asksOn(orderId)).length, await deposits(orderId)]).toEqual([0, 0])
      expect(await holdsOf([one_!.id])).toEqual({ [one_!.id]: 'YES_WAITS' })

      // Split off meanwhile: that part asks the same question.
      const split = await as(owner, 'POST', `/sales/orders/${orderId}/split`, { version: await orderVersion(orderId), parts: [{ lines: [{ lineId: two!.id }] }] }, 201)
      const partId = split.orders[0].id as string
      const [part] = await linesNow(partId)
      expect(await inTenant(h, world, (client) => priceYesOpen(client, partId))).toBe('WAITS')
      expect(await holdsOf([part!.id])).toEqual({ [part!.id]: 'YES_WAITS' })

      const [task] = await pending(orderId)
      await as(sales, 'POST', `/approvals/tasks/${task!.id}/approve`, { version: task!.version })
      expect((await asksOn(orderId)).map((row) => row.status)).toEqual(['OPEN'])
      expect(await deposits(orderId)).toBe(1)
      // One yes to the whole they saw: the part's own price goes to the customer with it.
      expect([(await asksOn(partId)).map((row) => row.status), await deposits(partId)]).toEqual([['OPEN'], 1])
      expect(await as(owner, 'GET', `${priceUrl('ORDER', orderId)}/state`)).toMatchObject({ state: 'WAITS', second: null })
      expect(await holdsOf([one_!.id])).toEqual({ [one_!.id]: 'NO_ANSWER' })
      expect(await inTenant(h, world, (client) => priceYesOpen(client, partId))).toBeNull()
      await answer((await asksOn(orderId)).at(-1)!.id, 'APPROVED')
      expect(await holdsOf([one_!.id])).toEqual({})

      // Up again at the order's lines: a yes to 10 000 is no yes to 12 000. A price that goes down asks nobody.
      await changed(orderId, '4000', 'NOT_ASKED')
      expect(await pending(orderId)).toEqual([])
      await changed(orderId, '6000', 'NOT_ASKED')
      const [again] = await pending(orderId)
      expect(again).toBeDefined()
      await as(sales, 'POST', `/approvals/tasks/${again!.id}/reject`, { version: again!.version, reasonCode: 'OTHER', reason: 'Made-up: not that much.' })
      expect(await inTenant(h, world, (client) => priceYesOpen(client, orderId))).toBe('NO')
      // Another price after the no is another question, never the old no.
      await changed(orderId, '5500', 'NOT_ASKED')
      expect([(await pending(orderId)).length, await inTenant(h, world, (client) => priceYesOpen(client, orderId))]).toEqual([1, 'WAITS'])
    } finally {
      await force('UPDATE "Party" SET "defaultDepositPct" = $2::numeric WHERE id = $1', [world.p1, before.pct])
      await rules.off()
    }
  })

  it('a sum that changes while the second person is asked is asked anew; who decides sets a price themselves: nobody is asked, and it goes out', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, the director sets it', 1))
    const other = await officePerson('otto.owner', 'owner')
    const rule = newId()
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: the director', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u.email = $5`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gte', value: '1000' }] }), `olga.owner.${NS}@seed-a.example.com`])
    const open = () => admin<{ id: string }>(`SELECT id FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
    const says = () => inTenant(h, world, (client) => priceYesOpen(client, orderId))
    const at = async (who: Browser, price: string) => {
      const [line] = await linesNow(orderId)
      await as(who, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: another price', askCustomer: false, lines: [{ id: line!.id, unitPrice: price }] }, 201)
    }
    try {
      const [line] = await linesNow(orderId)
      await toFollow([line!.id])
      const view = await as(other, 'GET', priceUrl('ORDER', orderId))
      await as(other, 'PUT', priceUrl('ORDER', orderId), { lines: [{ lineId: line!.id, version: view.lines[0].version, price: '5000' }], ask: true })
      const [first] = await open()
      expect([first !== undefined, await says(), (await asksOn(orderId)).length]).toEqual([true, 'WAITS', 0])
      // Lower meanwhile: the yes is asked on the sum of today, or it could never be said.
      await at(other, '4000')
      const [second] = await open()
      expect(second?.id).toBeDefined()
      expect(second!.id).not.toBe(first!.id)
      // The director sets the price: it needs nobody's yes any more.
      await at(owner, '4500')
      expect([await open(), await says()]).toEqual([[], null])
    } finally {
      await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
    }
  })

  it('what they said yes to at the Confirm needs no second yes: more pieces refused, then as it was', async () => {
    const other = await officePerson('mara.owner', 'owner')
    const rule = newId()
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: every order, at the Confirm', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u.email = $5`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows: [] }), `olga.owner.${NS}@seed-a.example.com`])
    const open = (orderId: string) => admin<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
    const answers = async (orderId: string, how: 'approve' | 'reject') => {
      const [task] = await open(orderId)
      await as(owner, 'POST', `/approvals/tasks/${task!.id}/${how}`, { version: task!.version, ...(how === 'reject' ? { reasonCode: 'OTHER', reason: 'Made-up: not that much.' } : {}) })
    }
    try {
      const orderId = await confirmed(await sentOrder('Made-up suits, a yes at the Confirm', 1))
      // The Confirm asks on the portal's clock of this test, which runs ahead: put on the office's time.
      await force(`UPDATE "ApprovalTask" SET "requestedAt" = now() WHERE "recordId" = $1 AND "requestedAt" > now()`, [orderId])
      await answers(orderId, 'approve')
      const [line] = await linesNow(orderId)
      const pieces = async (quantity: number) => as(other, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: other pieces', askCustomer: false, lines: [{ id: line!.id, sizes: [{ size: '50', quantity }] }] }, 201)
      await pieces(5)
      await answers(orderId, 'reject')
      expect(await inTenant(h, world, (client) => priceYesOpen(client, orderId))).toBe('NO')
      await pieces(2)
      expect([await open(orderId), await inTenant(h, world, (client) => priceYesOpen(client, orderId))]).toEqual([[], null])
    } finally {
      await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
    }
  })

  it('who says no may set their own price in the same window, or on the Prices page while the changed order waits: the customer has one question, on that price', async () => {
    const [windowId, sheetId] = [await confirmed(await sentOrder('Made-up suits, the director types another')), await confirmed(await sentOrder('Made-up suits, the director types on the sheet'))]
    const other = await officePerson('nora.owner', 'owner')
    const rule = newId()
    await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: the director says no', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u.email = $5`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gte', value: '1000' }] }), `olga.owner.${NS}@seed-a.example.com`])
    const says = (orderId: string) => inTenant(h, world, (client) => priceYesOpen(client, orderId))
    const no = async (orderId: string) => {
      const task = await one<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
      await as(owner, 'POST', `/approvals/tasks/${task.id}/reject`, { version: task.version, reasonCode: 'OTHER', reason: 'Made-up: not that much.' })
    }
    const theirPrice = async (orderId: string) => Number((await as(buyer, 'GET', `/portal/sales-orders/${orderId}`)).lines[0].unitPrice)
    try {
      for (const orderId of [windowId, sheetId]) {
        const [line] = await linesNow(orderId)
        await as(other, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: another price', askCustomer: true, lines: [{ id: line!.id, unitPrice: '5000' }] }, 201)
        await no(orderId)
        expect([await says(orderId), await openQuestions(orderId)]).toEqual(['NO', []])
        if (orderId === windowId) await priced(orderId, ['4500'], true)
        else await onTheSheet(orderId, line!.id, '4500')
        expect([await says(orderId), (await openQuestions(orderId)).length, await theirPrice(orderId)]).toEqual([null, 1, 4500])
      }
    } finally {
      await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
    }
  })

  it('the prices of many lines at once are the same as order by order, for every order of this file', async () => {
    const [untouched, asked] = [await confirmed(await sentOrder('Made-up suits, never talked about')), await confirmed(await sentOrder('Made-up suits, asked in a list', 2))]
    const [first, second] = await linesNow(asked)
    await priced(asked, ['600', '620'], true)
    await answer((await asksOn(asked)).at(-1)!.id, 'REFUSED', 'Made-up: too high.')
    await toFollow([second!.id])
    const lines = await admin<{ id: string; orderId: string }>(`SELECT id, "orderId" FROM "SalesOrderLine" WHERE "tenantId" = $1`, [world.tenantId])
    await inTenant(h, world, async (client) => {
      const many = await linePricesOf(client, lines.map((line) => line.id))
      const one_ = new Map<string, unknown>()
      for (const orderId of new Set(lines.map((line) => line.orderId))) {
        const facts = await priceFactsOf(client, (await priceRecordOf(client, 'ORDER', orderId))!, new Date())
        for (const line of facts.lines) one_.set(line.lineId, { orderId, what: line.what, price: line.price, bySize: line.bySize ?? null, from: line.from, hold: facts.holds.get(line.lineId) ?? null })
      }
      expect(Object.fromEntries(many)).toEqual(Object.fromEntries(one_))
      expect(many.size).toBeGreaterThan(20)
      expect([many.get(first!.id), many.get(second!.id)]).toMatchObject([{ price: '600', hold: 'TOO_HIGH' }, { price: null, from: 'NONE', hold: 'TO_FOLLOW' }])
      const [plain] = lines.filter((line) => line.orderId === untouched)
      expect(many.get(plain!.id)).toMatchObject({ hold: null })
      // Only what was asked for comes back.
      expect([...(await linePricesOf(client, [first!.id])).keys()]).toEqual([first!.id])
    })
  })

  describe('the second person of the factory answers before the customer, whichever page changed the price', () => {
    const yesTasks = (orderId: string) => admin<{ id: string; version: number }>(`SELECT id, version FROM "ApprovalTask" WHERE kind = 'SALES_ORDER' AND "recordId" = $1 AND status = 'PENDING'`, [orderId])
    const says = (orderId: string) => inTenant(h, world, (client) => priceYesOpen(client, orderId))
    const amend = async (orderId: string, body: Json, status = 201) => as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: another wish', ...body }, status)
    const decide = async (orderId: string, how: 'approve' | 'reject') => {
      const [task] = await yesTasks(orderId)
      await as(sales, 'POST', `/approvals/tasks/${task!.id}/${how}`, { version: task!.version, ...(how === 'reject' ? { reasonCode: 'OTHER', reason: 'Made-up: not that much.' } : {}) })
    }

    it('a higher price at the lines with the tick, then on the Prices page, then more pieces: one question, after the yes', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, dearer at the lines', 2))
      const lineIds = (await linesNow(orderId)).map((line) => line.id)
      const rules = await amountRules(false)
      try {
        await amend(orderId, { askCustomer: true, lines: [{ id: lineIds[0]!, unitPrice: '5000' }, { id: lineIds[1]! }] })
        expect([(await yesTasks(orderId)).length, await openQuestions(orderId), await orderWaits(orderId)]).toEqual([1, [], true])
        // Asked by hand, from either door: not now, and it says when.
        const [amendment] = await admin<{ id: string }>(`SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1 ORDER BY revision DESC LIMIT 1`, [orderId])
        for (const [url, body] of [[`/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) }], ['/approvals-out', { kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', recordId: amendment!.id, question: 'Made-up: is this right?', dueAt: new Date(h.clock.now().getTime() + 5 * 86_400_000).toISOString(), fileIds: [], send: false }]] as const) expect((await as(owner, 'POST', url, body, 409)).error.message).toBe(SECOND_FIRST_WORDS.WAITS.en)
        await onTheSheet(orderId, lineIds[0]!, '5200')
        await amend(orderId, { askCustomer: true, lines: [{ id: lineIds[0]!, sizes: [{ size: '50', quantity: 3 }] }, { id: lineIds[1]! }] })
        expect([(await yesTasks(orderId)).length, await openQuestions(orderId)]).toEqual([1, []])
        await decide(orderId, 'approve')
        const open = await openQuestions(orderId)
        expect(open.map((one) => one.kind)).toEqual(['REVISED_ORDER'])
        await answer(open[0]!.id, 'APPROVED')
        expect([await openQuestions(orderId), await orderWaits(orderId), await holdsOf(lineIds)]).toEqual([[], false, {}])
      } finally {
        await rules.off()
      }
    })

    it('a price typed in the window with the tick, and pieces added while the yes is waited for: one question, and its yes frees the price', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, priced and then changed', 2))
      const lineIds = (await linesNow(orderId)).map((line) => line.id)
      await toFollow(lineIds)
      const rules = await amountRules(false)
      try {
        await priced(orderId, ['5000', '5000'], true)
        await amend(orderId, { askCustomer: true, lines: [{ id: lineIds[0]!, sizes: [{ size: '50', quantity: 3 }] }, { id: lineIds[1]! }] })
        expect([await openQuestions(orderId), await orderWaits(orderId)]).toEqual([[], true])
        await decide(orderId, 'approve')
        const open = await openQuestions(orderId)
        expect(open.map((one) => one.kind)).toEqual(['REVISED_ORDER'])
        await answer(open[0]!.id, 'APPROVED')
        expect([await openQuestions(orderId), await holdsOf(lineIds)]).toEqual([[], {}])
      } finally {
        await rules.off()
      }
    })

    it('a first price typed after the change is not on that question: it is asked beside it, and a yes to the change frees no price it does not show', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, changed and then priced', 2))
      const lineIds = (await linesNow(orderId)).map((line) => line.id)
      await toFollow([lineIds[1]!])
      const rules = await amountRules(false)
      try {
        await amend(orderId, { askCustomer: true, lines: [{ id: lineIds[0]!, unitPrice: '5000' }, { id: lineIds[1]! }] })
        await priced(orderId, ['5000', '700'], true)
        expect(await openQuestions(orderId)).toEqual([])
        await decide(orderId, 'approve')
        const open = await openQuestions(orderId)
        expect(open.map((one) => one.kind).sort()).toEqual(['ORDER_PRICE', 'REVISED_ORDER'])
        await answer(open.find((one) => one.kind === 'REVISED_ORDER')!.id, 'APPROVED')
        expect((await holdsOf(lineIds))[lineIds[1]!]).toBe('NO_ANSWER')
        await answer(open.find((one) => one.kind === 'ORDER_PRICE')!.id, 'APPROVED')
        expect(await holdsOf(lineIds)).toEqual({})
      } finally {
        await rules.off()
      }
    })

    it('a change saved without asking, asked by hand while the yes is waited for: one press, and the customer reads it after the yes', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, asked by hand', 1))
      const [line] = await linesNow(orderId)
      const rules = await amountRules(false)
      try {
        await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: '5000' }] })
        expect(await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) })).toMatchObject({ approvalRequestId: null, sentTo: null })
        expect([await openQuestions(orderId), await orderWaits(orderId)]).toEqual([[], true])
        await decide(orderId, 'approve')
        expect((await openQuestions(orderId)).map((one) => one.kind)).toEqual(['REVISED_ORDER'])
      } finally {
        await rules.off()
      }
    })

    it('more pieces refused, then taken out again: what they said yes to needs no second yes; a question taken back is asked again', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, more and less again', 1))
      const [line] = await linesNow(orderId)
      const rule = newId()
      await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: every order', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u."tenantId" = $2 AND u.email LIKE 'sam.sales%'`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows: [] })])
      const pieces = (quantity: number) => amend(orderId, { askCustomer: false, lines: [{ id: line!.id, sizes: [{ size: '50', quantity }] }] })
      try {
        await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: '4500' }] })
        await decide(orderId, 'approve')
        await pieces(5)
        await decide(orderId, 'reject')
        // Other pieces after a no are another question; the ones they said yes to are none.
        await pieces(4)
        expect([(await yesTasks(orderId)).length, await says(orderId)]).toEqual([1, 'WAITS'])
        await decide(orderId, 'reject')
        await pieces(2)
        expect([await yesTasks(orderId), await says(orderId)]).toEqual([[], null])
        await pieces(6)
        await as(owner, 'POST', `/sales/orders/${orderId}/approval/withdraw`, {})
        expect([await yesTasks(orderId), await says(orderId), (await as(owner, 'GET', `/sales/orders/${orderId}/approval`)).may.ask]).toEqual([[], 'WAITS', true])
        await as(owner, 'POST', `/sales/orders/${orderId}/approval`, {}, 201)
        expect((await yesTasks(orderId)).length).toBe(1)
        expect((await as(owner, 'POST', `/sales/orders/${orderId}/approval`, {}, 409)).error.message).toContain('already')
        await decide(orderId, 'approve')
        expect(await says(orderId)).toBeNull()
      } finally {
        await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
      }
    })

    it('a rule that names no number asks again when the sum goes up: every order, and every order of one customer', async () => {
      const [{ code }] = (await admin<{ code: string }>('SELECT code FROM "Party" WHERE id = $1', [world.p1])) as [{ code: string }]
      for (const rows of [[], [{ id: 'r1', field: 'customerCode', operator: 'eq', value: code }]]) {
        const orderId = await confirmed(await sentOrder(`Made-up suits, every order asks, ${rows.length}`, 1))
        const [line] = await linesNow(orderId)
        const at = (price: string) => amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: price }] })
        const rule = newId()
        await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: names no number', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u."tenantId" = $2 AND u.email LIKE 'sam.sales%'`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows })])
        try {
          await at('4500')
          await decide(orderId, 'approve')
          await at('4400')
          expect(await yesTasks(orderId)).toEqual([])
          await at('45000')
          expect([(await yesTasks(orderId)).length, await says(orderId)]).toEqual([1, 'WAITS'])
        } finally {
          await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
        }
      }
    })

    it('a price corrected while the yes is waited for: the customer is asked about the price of today, and nothing is invoiced before', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, corrected meanwhile', 1))
      const [line] = await linesNow(orderId)
      await toFollow([line!.id])
      const rules = await amountRules(false)
      try {
        await priced(orderId, ['5000'], true)
        await onTheSheet(orderId, line!.id, '4500')
        expect(await openQuestions(orderId)).toEqual([])
        await decide(orderId, 'approve')
        const open = await openQuestions(orderId)
        expect([open.map((one) => one.kind), await holdsOf([line!.id])]).toEqual([['ORDER_PRICE'], { [line!.id]: 'NO_ANSWER' }])
        const given = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = '${PRICE_GIVEN_ACTION}' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [orderId])
        expect(JSON.stringify(given[0]!.after)).toContain('4500')
        await answer(open[0]!.id, 'APPROVED')
        expect(await holdsOf([line!.id])).toEqual({})
      } finally {
        await rules.off()
      }
    })

    it('refused inside, then fewer pieces and the rule asks nobody: the question and the deposit that waited go out; the refused price itself never does', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, fewer after the no', 1))
      const [line] = await linesNow(orderId)
      const rules = await amountRules(false)
      const before = await one<{ pct: string | null }>('SELECT "defaultDepositPct"::text AS pct FROM "Party" WHERE id = $1', [world.p1])
      await force('UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1', [world.p1])
      const deposits = async () => (await admin(`SELECT id FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])).length
      try {
        await toFollow([line!.id])
        await force(`UPDATE "SalesOrder" SET "netAmount" = 0, "vatAmount" = 0, "grossAmount" = 0 WHERE id = $1`, [orderId])
        await force(`DELETE FROM "SalesOrderMilestone" WHERE "orderId" = $1`, [orderId])
        await force(`DELETE FROM "DepositRequest" WHERE "orderId" = $1`, [orderId])
        await priced(orderId, ['600'], true)
        await decide(orderId, 'reject')
        expect([await says(orderId), await openQuestions(orderId), await deposits()]).toEqual(['NO', [], 0])
        // The same price once more, with the tick: the customer never reads what our own side refused.
        const window = await as(owner, 'GET', priceUrl('ORDER', orderId))
        expect((await as(owner, 'PUT', priceUrl('ORDER', orderId), { lines: [{ lineId: line!.id, version: window.lines[0].version, price: '600' }], ask: true }, 409)).error.message).toBe(SECOND_FIRST_WORDS.NO.en)
        await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, sizes: [{ size: '50', quantity: 1 }] }] })
        expect([await says(orderId), (await openQuestions(orderId)).map((ask) => ask.kind), await deposits(), await holdsOf([line!.id])]).toEqual([null, ['ORDER_PRICE'], 1, { [line!.id]: 'NO_ANSWER' }])
      } finally {
        await force('UPDATE "Party" SET "defaultDepositPct" = $2::numeric WHERE id = $1', [world.p1, before.pct])
        await rules.off()
      }
    })

    it('until that yes the customer reads the price that counts: the one they know, or "to come"; the sums too, on every page of theirs', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, what the customer reads', 2))
      const lineIds = (await linesNow(orderId)).map((line) => line.id)
      await priced(orderId, ['100', '110'], true)
      await answer((await asksOn(orderId)).at(-1)!.id, 'APPROVED')
      const page = async () => {
        const order = await as(buyer, 'GET', `/portal/sales-orders/${orderId}`)
        const lines = (order.lines as Json[]).map((line) => [Number(line.unitPrice), line.priceToFollow ?? false, line.netAmount])
        const money = await as(buyer, 'GET', `/portal/sales-orders/${orderId}/money`)
        const [row] = ((await as(buyer, 'GET', '/portal/sales-orders?limit=200')).items as Json[]).filter((entry) => entry.id === orderId)
        const prices = ((await as(buyer, 'GET', '/portal/pricing/prices')).orders as Json[]).find((entry) => entry.id === orderId)!
        const again = await as(buyer, 'GET', `/portal/reorder/orders/${orderId}`)
        const rules_ = await as(buyer, 'GET', `/portal/sales-orders/${orderId}/change-requests/rules`)
        return { lines, net: order.order.netAmount as number, list: row!.netAmount as number, total: money.totals.order as number, prices: (prices.lines as Json[]).map((line) => line.factory.price as string | null), again: (again.lines as Json[]).map((line) => line.unitPriceThen as string | null), fee: rules_.cancelFee, text: JSON.stringify([order, money, row, prices, again, rules_]) }
      }
      const before = await page()
      expect([before.lines, before.net, before.list]).toEqual([[[100, false, 20_000], [110, false, 22_000]], 42_000, 42_000])
      const rules = await amountRules(false)
      try {
        await amend(orderId, { askCustomer: true, lines: [{ id: lineIds[0]!, unitPrice: '4321.98' }, { id: lineIds[1]! }] })
        const waits = await page()
        expect({ ...waits, text: '' }).toEqual({ ...before, text: '' })
        // Nowhere in what the server sends them, either.
        expect(/.{60}(4321\.98|864396|864,396).{30}/.exec(waits.text)?.[0] ?? null).toBeNull()
        await decide(orderId, 'reject')
        expect((await page()).lines).toEqual(before.lines)
        await amend(orderId, { askCustomer: true, lines: [{ id: lineIds[0]!, unitPrice: '4000' }, { id: lineIds[1]! }] })
        await decide(orderId, 'approve')
        const after = await page()
        expect([after.lines[0], after.net, after.list]).toEqual([[4000, false, 800_000], 822_000, 822_000])

        // A first price they never read: it is still to come.
        const other = await confirmed(await sentOrder('Made-up suits, a first price they never read', 1))
        await toFollow((await linesNow(other)).map((line) => line.id))
        await priced(other, ['7321.98'], true)
        const first = await as(buyer, 'GET', `/portal/sales-orders/${other}`)
        expect([Number(first.lines[0].unitPrice), first.lines[0].priceToFollow, first.lines[0].netAmount, first.order.netAmount, /7321\.98|1464396/.test(JSON.stringify(first))]).toEqual([0, true, 0, 0, false])
        await decide(other, 'approve')
        expect((await as(buyer, 'GET', `/portal/sales-orders/${other}`)).lines[0]).toMatchObject({ priceToFollow: false, netAmount: 1_464_396 })
      } finally {
        await rules.off()
      }
    })

    describe('the price the customer knows is the one just before the change that waits, never an older one', () => {
      const theirPage = async (orderId: string) => {
        const order = await as(buyer, 'GET', `/portal/sales-orders/${orderId}`)
        return { lines: (order.lines as Json[]).map((line) => (line.priceToFollow ? 'to come' : Number(line.unitPrice))), sizes: (order.lines as Json[]).map((line) => (line.sizes as Json[]).map((size) => (size.unitPrice === null ? null : Number(size.unitPrice)))), net: order.order.netAmount as number }
      }

      it('a price lowered earlier stays lowered, and a first price that stood on their page for weeks stays there; after a no too', async () => {
        const orderId = await confirmed(await sentOrder('Made-up suits, lowered last month', 3))
        const lineIds = (await linesNow(orderId)).map((line) => line.id)
        await priced(orderId, ['100', '110', '120'], true)
        await answer((await asksOn(orderId)).at(-1)!.id, 'APPROVED')
        await amend(orderId, { askCustomer: false, lines: lineIds.map((id, index) => (index === 0 ? { id, unitPrice: '90' } : { id })) })
        // The third one had no price, and got its first one without a question.
        await toFollow([lineIds[2]!])
        await priced(orderId, ['90', '110', '115'], false)
        const before = await theirPage(orderId)
        expect(before.lines).toEqual([90, 110, 115])
        const rules = await amountRules(false)
        try {
          await amend(orderId, { askCustomer: true, lines: lineIds.map((id, index) => (index === 1 ? { id, unitPrice: '5000' } : { id })) })
          expect(await theirPage(orderId)).toEqual(before)
          await decide(orderId, 'reject')
          expect(await theirPage(orderId)).toEqual(before)
          // Refused, then a price nobody has to say yes to: that one is on their page, and it is the one they know when the next question comes.
          await amend(orderId, { askCustomer: false, lines: lineIds.map((id, index) => (index === 1 ? { id, unitPrice: '105' } : { id })) })
          expect((await theirPage(orderId)).lines).toEqual([90, 105, 115])
          await amend(orderId, { askCustomer: false, lines: lineIds.map((id, index) => (index === 0 ? { id, unitPrice: '6000' } : { id })) })
          expect((await theirPage(orderId)).lines).toEqual([90, 105, 115])
        } finally {
          await rules.off()
        }
      })

      it('one press that lowers one price and gives another line its first one asks our side once, on the whole, and the customer reads what they knew', async () => {
        for (const how of ['WAITS', 'NO'] as const) {
          const orderId = await confirmed(await sentOrder(`Made-up suits, two prices in one press ${how}`, 2))
          const [dear, later] = (await linesNow(orderId)).map((line) => line.id)
          await toFollow([later!])
          // The first line alone: the other one has no price yet.
          const before = { ...(await theirPage(orderId)), net: 82_000 }
          const rules = await amountRules(false)
          const quiet = () => admin(`SELECT m."eventKey" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."eventKey" = 'quiet.lineChanged'`, [orderId])
          try {
            await amend(orderId, { askCustomer: false, lines: [{ id: dear!, unitPrice: '12000' }, { id: later! }] })
            if (how === 'NO') await decide(orderId, 'reject')
            expect([await says(orderId), await theirPage(orderId)]).toEqual([how, before])
            await priced(orderId, ['9000', '4000'], false)
            expect([await says(orderId), (await yesTasks(orderId)).length, await theirPage(orderId)]).toEqual(['WAITS', 1, before])
            expect((await as(owner, 'POST', `/sales/orders/${orderId}/confirmation`, {}, 409)).error.message).toBe(PAPER_AFTER_YES_WORDS.WAITS.en)
            // Nor does their chat say that something changed: a price alone is told with the question about it.
            expect(await quiet()).toEqual([])
            await amend(orderId, { askCustomer: false, lines: [{ id: dear!, sizes: [{ size: '50', quantity: 3 }] }, { id: later! }] })
            expect(await quiet()).toHaveLength(1)
            await decide(orderId, 'approve')
            expect([await says(orderId), (await theirPage(orderId)).lines]).toEqual([null, [9000, 4000]])
          } finally {
            await rules.off()
          }
        }
      })

      it('a size with a new price of its own, and a charge: neither is there before our yes, both are after it', async () => {
        const orderId = await confirmed(await sentOrder('Made-up suits, one size dearer', 1))
        const [line] = await linesNow(orderId)
        await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: '100' }] })
        const before = await theirPage(orderId)
        const rules = await amountRules(false)
        try {
          await amend(orderId, { askCustomer: true, lines: [{ id: line!.id, sizes: [{ size: '50', quantity: 2, unitPrice: '3000' }] }] })
          expect(await theirPage(orderId)).toEqual(before)
          await as(owner, 'POST', `/sales/orders/${orderId}/charges`, { version: await orderVersion(orderId), label: 'Made-up: express work', amount: '777' })
          expect(await theirPage(orderId)).toEqual(before)
          await decide(orderId, 'approve')
          const after = await theirPage(orderId)
          expect([after.sizes[0], after.net]).toEqual([[3000], 677_700])
        } finally {
          await rules.off()
        }
      })

      it('no confirmation is made or sent with a price that our own side has not said yes to', async () => {
        const orderId = await confirmed(await sentOrder('Made-up suits, no promise yet', 1))
        const [line] = await linesNow(orderId)
        const rules = await amountRules(false)
        try {
          await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: '5000' }] })
          for (const how of ['WAITS', 'NO'] as const) {
            if (how === 'NO') await decide(orderId, 'reject')
            for (const url of ['confirmation', 'confirmation/send']) expect((await as(owner, 'POST', `/sales/orders/${orderId}/${url}`, {}, 409)).error.message).toBe(PAPER_AFTER_YES_WORDS[how].en)
          }
        } finally {
          await rules.off()
        }
      })
    })

    it('the extra deposit of a priced change waits too: none before our yes, none after a no, one after the yes on what the order grew by', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, dearer with a deposit', 1))
      const [line] = await linesNow(orderId)
      await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: '100' }] })
      const rules = await amountRules(false)
      const deposits = () => admin<{ status: string; amount: number }>(`SELECT status::text AS status, amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN' ORDER BY "createdAt"`, [orderId])
      const gross = async () => (await one<{ gross: number }>('SELECT "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [orderId])).gross
      const dearer = async (price: string) => as(owner, 'POST', `/sales/orders/${orderId}/priced-changes`, { version: await orderVersion(orderId), reason: 'Made-up: another leather', lines: [{ id: line!.id, unitPrice: price }], deposit: { pct: '50' } }, 201)
      try {
        const [was, before] = [await deposits(), await gross()]
        await dearer('5000')
        expect([(await yesTasks(orderId)).length, await deposits()]).toEqual([1, was])
        await decide(orderId, 'reject')
        expect(await deposits()).toEqual(was)
        await dearer('4000')
        expect(await deposits()).toEqual(was)
        await decide(orderId, 'approve')
        const now = await deposits()
        expect(now).toHaveLength(was.length + 1)
        expect(now.map((row) => row.amount)).toContain(Math.round(((await gross()) - before) / 2))
        expect((await openQuestions(orderId)).map((ask) => ask.kind)).toEqual(['REVISED_ORDER'])
      } finally {
        await rules.off()
      }
    })

    it('the waiting deposit never stands in the way of our yes: a kind switched off meanwhile is not asked and its asker is told; an order split meanwhile keeps the whole deposit', async () => {
      const offId = await confirmed(await sentOrder('Made-up suits, a deposit switched off', 1))
      const orderId = await confirmed(await sentOrder('Made-up suits, split while it waits', 2))
      const rules = await amountRules(false)
      const deposits = (orderId: string) => admin<{ kind: string; amount: number }>(`SELECT kind::text AS kind, amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN' ORDER BY "createdAt"`, [orderId])
      const grossOf = async (orderId: string) => (await one<{ gross: number }>('SELECT "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [orderId])).gross
      const dearer = async (orderId: string, lines: Json[], kind?: string) => as(owner, 'POST', `/sales/orders/${orderId}/priced-changes`, { version: await orderVersion(orderId), reason: 'Made-up: another leather', lines, deposit: { pct: '50', ...(kind ? { kind } : {}) } }, 201)
      const penitential = (on: boolean) => force('UPDATE "SalesSettings" SET "caparraPenitenzialeEnabled" = $2 WHERE id = $1', [world.tenantId, on])
      try {
        const [only] = await linesNow(offId)
        const was = await deposits(offId)
        await penitential(true)
        await dearer(offId, [{ id: only!.id, unitPrice: '5000' }], 'CAPARRA_PENITENZIALE')
        await penitential(false)
        await decide(offId, 'approve')
        expect([await says(offId), await deposits(offId)]).toEqual([null, was])
        const [setter] = await admin<{ id: string }>(`SELECT id FROM "User" WHERE "tenantId" = $1 AND email LIKE 'olga.owner%'`, [world.tenantId])
        expect(await admin(`SELECT payload->>'what' AS what, payload->>'setById' AS "setById" FROM "OutboxEvent" WHERE type = 'sales_order.price_not_asked' AND subject = $1`, [offId])).toEqual([{ what: 'DEPOSIT', setById: setter!.id }])

        const [one_, two] = await linesNow(orderId)
        const [had, before] = [await deposits(orderId), await grossOf(orderId)]
        await dearer(orderId, [{ id: one_!.id, unitPrice: '5000' }, { id: two!.id }])
        const grew = (await grossOf(orderId)) - before
        await as(owner, 'POST', `/sales/orders/${orderId}/split`, { version: await orderVersion(orderId), parts: [{ lines: [{ lineId: two!.id }] }] }, 201)
        await decide(orderId, 'approve')
        const now = await deposits(orderId)
        expect(now).toHaveLength(had.length + 1)
        expect(now.map((row) => row.amount)).toContain(Math.round(grew / 2))
      } finally {
        await penitential(false)
        await rules.off()
      }
    })

    it('a first price and then a dearer change with its own deposit, both waiting: after our yes one deposit on the whole and its asker hears it; with the first one paid, the extra one alone', async () => {
      const share = await one<{ pct: string | null }>('SELECT "defaultDepositPct"::text AS pct FROM "Party" WHERE id = $1', [world.p1])
      await force('UPDATE "Party" SET "defaultDepositPct" = 30 WHERE id = $1', [world.p1])
      const orders = [await confirmed(await sentOrder('Made-up suits, one deposit', 1)), await confirmed(await sentOrder('Made-up suits, a paid deposit', 1))]
      const rules = await amountRules(false)
      const open = (orderId: string) => admin<{ amount: number }>(`SELECT amount::int AS amount FROM "DepositRequest" WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])
      const grossOf = async (orderId: string) => (await one<{ gross: number }>('SELECT "grossAmount"::int AS gross FROM "SalesOrder" WHERE id = $1', [orderId])).gross
      try {
        for (const [index, orderId] of orders.entries()) {
          const paid = index === 1
          const [line] = await linesNow(orderId)
          if (paid) await force(`UPDATE "DepositRequest" SET status = 'PAID' WHERE "orderId" = $1 AND status = 'OPEN'`, [orderId])
          await toFollow([line!.id])
          await priced(orderId, ['25000'], false)
          const before = await grossOf(orderId)
          await as(owner, 'POST', `/sales/orders/${orderId}/priced-changes`, { version: await orderVersion(orderId), reason: 'Made-up: another leather', lines: [{ id: line!.id, unitPrice: '30000' }], deposit: { pct: '50' } }, 201)
          await decide(orderId, 'approve')
          const now = await grossOf(orderId)
          expect([before, now].map((gross) => gross / before)).toEqual([1, 1.2])
          expect(await open(orderId)).toEqual([{ amount: paid ? Math.round((now - before) / 2) : Math.round((now * 30) / 100) }])
          expect(await admin(`SELECT payload->>'what' AS what FROM "OutboxEvent" WHERE type = 'sales_order.price_not_asked' AND subject = $1`, [orderId])).toEqual(paid ? [] : [{ what: 'DEPOSIT_IN_WHOLE' }])
        }
      } finally {
        await force('UPDATE "Party" SET "defaultDepositPct" = $2::numeric WHERE id = $1', [world.p1, share.pct])
        await rules.off()
      }
    })

    it('our yes is there, but nobody of the customer can be asked here: who set the price is told, and the invoice waits', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, nobody to ask', 1))
      const [line] = await linesNow(orderId)
      await toFollow([line!.id])
      const rules = await amountRules(false)
      const people = await admin<{ id: string; status: string }>(`SELECT id, status::text AS status FROM "User" WHERE "partyId" = $1 AND audience = 'PARTNER'`, [world.p1])
      const contacts = await admin<{ id: string; email: string | null }>('SELECT id, email FROM "PartyContact" WHERE "partyId" = $1', [world.p1])
      try {
        await priced(orderId, ['5000'], true)
        await force(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = ANY($1::uuid[])`, [people.map((row) => row.id)])
        await force('UPDATE "PartyContact" SET email = NULL WHERE id = ANY($1::uuid[])', [contacts.map((row) => row.id)])
        await decide(orderId, 'approve')
        expect([await openQuestions(orderId), await holdsOf([line!.id])]).toEqual([[], { [line!.id]: 'NO_ANSWER' }])
        const [setter] = await admin<{ id: string }>(`SELECT id FROM "User" WHERE "tenantId" = $1 AND email LIKE 'olga.owner%'`, [world.tenantId])
        expect(await admin(`SELECT payload->>'setById' AS "setById" FROM "OutboxEvent" WHERE type = 'sales_order.price_not_asked' AND subject = $1`, [orderId])).toEqual([{ setById: setter!.id }])
      } finally {
        for (const row of people) await force('UPDATE "User" SET status = $2::"UserStatus" WHERE id = $1', [row.id, row.status])
        for (const row of contacts) await force('UPDATE "PartyContact" SET email = $2 WHERE id = $1', [row.id, row.email])
        await rules.off()
      }
    })

    it('a no stands until a PRICE moves: another day does not end it, nor does it ask the customer', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, refused inside', 1))
      const other = await officePerson('orla.owner', 'owner')
      const [line] = await linesNow(orderId)
      const rule = newId()
      await force(`INSERT INTO "ApprovalRule" (id, "tenantId", "companyId", kind, name, condition, "approverUserId", active, "effectiveFrom", "updatedAt") SELECT $1, $2, $3, 'SALES_ORDER', 'Made-up: the director says it', $4, u.id, true, now() - interval '30 days', now() FROM "User" u WHERE u."tenantId" = $2 AND u.email LIKE 'olga.owner%'`, [rule, world.tenantId, world.companyA, JSON.stringify({ combinator: 'and', rows: [{ id: 'r1', field: 'orderValue', operator: 'gte', value: '1000' }] })])
      try {
        await as(other, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: dearer', askCustomer: true, lines: [{ id: line!.id, unitPrice: '5000' }] }, 201)
        const [task] = await yesTasks(orderId)
        await as(owner, 'POST', `/approvals/tasks/${task!.id}/reject`, { version: task!.version, reasonCode: 'OTHER', reason: 'Made-up: too much.' })
        expect(await says(orderId)).toBe('NO')
        // The same person changes the day alone: the price they refused is still there.
        await amend(orderId, { askCustomer: false, customerRef: `PO-${newId().slice(-6)}`, lines: [{ id: line!.id }] })
        expect([await says(orderId), await openQuestions(orderId)]).toEqual(['NO', []])
        expect((await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) }, 409)).error.message).toBe(SECOND_FIRST_WORDS.NO.en)
        await amend(orderId, { askCustomer: true, lines: [{ id: line!.id, unitPrice: '4500' }] })
        expect(await says(orderId)).toBeNull()
      } finally {
        await force('UPDATE "ApprovalRule" SET active = false WHERE id = $1', [rule])
      }
    })

    it('a rule on the sum holds after the Confirm too: more pieces ask, fewer pieces ask nobody', async () => {
      const orderId = await confirmed(await sentOrder('Made-up suits, more of them', 1))
      const [line] = await linesNow(orderId)
      await amend(orderId, { askCustomer: false, lines: [{ id: line!.id, unitPrice: '100' }] })
      const rules = await amountRules(false)
      try {
        const pieces = (quantity: number) => amend(orderId, { askCustomer: false, lines: [{ id: line!.id, sizes: [{ size: '50', quantity }] }] })
        await pieces(4)
        expect([(await yesTasks(orderId)).length, await says(orderId)]).toEqual([0, null])
        await pieces(12)
        expect([(await yesTasks(orderId)).length, await says(orderId)]).toEqual([1, 'WAITS'])
        await decide(orderId, 'approve')
        await pieces(11)
        expect(await yesTasks(orderId)).toEqual([])
        await pieces(20)
        expect((await yesTasks(orderId)).length).toBe(1)
        await decide(orderId, 'approve')
      } finally {
        await rules.off()
      }
    })
  })

  it('an order split in two: what the customer is asked about the other half later is no question about this one; who sets prices finds both', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, split and asked again', 2))
    const before = await linesNow(orderId)
    await toFollow(before.map((line) => line.id))
    await priced(orderId, ['600', '620'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'REFUSED', 'Made-up: too high.')
    await answeredByNow()
    const split = await as(owner, 'POST', `/sales/orders/${orderId}/split`, { version: await orderVersion(orderId), parts: [{ lines: [{ lineId: before[0]!.id }] }] }, 201)
    const partId = split.orders[0].id as string
    const stateOf = async (id: string) => (await as(sales, 'GET', `${priceUrl('ORDER', id)}/state`)).state as string
    expect([await stateOf(orderId), await stateOf(partId)]).toEqual(['TOO_HIGH', 'TOO_HIGH'])
    const waits = async (id: string) => JSON.stringify(await as(owner, 'GET', `/sales/orders/${id}`)).match(/PRICE_TOO_HIGH/g)?.length ?? 0
    expect([await waits(orderId), await waits(partId)]).toEqual([1, 1])
    await priced(orderId, ['580'], true)
    expect([await stateOf(orderId), await stateOf(partId)]).toEqual(['WAITS', 'TOO_HIGH'])
  })

  it('the price the customer typed for a line is their yes to it: a no to another line does not hold it', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, one at their own price', 2))
    const lines = await linesNow(orderId)
    await toFollow(lines.map((line) => line.id))
    await admin(
      `INSERT INTO "OrderBrandPrice" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "netAmount", currency, source, version, "createdAt", "updatedAt") SELECT $1, o."tenantId", o."companyId", o."partyId", o.id, l.id, 9000 * l.quantity, o.currency, 'PORTAL', 1, now(), now() FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."orderId" = o.id WHERE l.id = $2`,
      [newId(), lines[1]!.id],
    )
    await priced(orderId, ['620', '90'], true)
    await answer((await asksOn(orderId)).at(-1)!.id, 'REFUSED', 'Made-up: 620 is too much.')
    expect(await holdsOf(lines.map((line) => line.id))).toEqual({ [lines[0]!.id]: 'TOO_HIGH' })
  })

  it('the customer answers after the split: they saw the lines that stayed, their yes frees only those', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, split while they think', 2))
    const before = await linesNow(orderId)
    await toFollow(before.map((line) => line.id))
    await priced(orderId, ['600', '620'], true)
    await answeredByNow()
    const split = await as(owner, 'POST', `/sales/orders/${orderId}/split`, { version: await orderVersion(orderId), parts: [{ lines: [{ lineId: before[1]!.id }] }] }, 201)
    const partId = split.orders[0].id as string
    const [part] = await linesNow(partId)
    await answer((await asksOn(orderId)).at(-1)!.id, 'APPROVED')
    expect(await holdsOf([before[0]!.id, part!.id])).toEqual({ [part!.id]: 'NO_ANSWER' })
    const state = async (id: string) => (await as(sales, 'GET', `${priceUrl('ORDER', id)}/state`)).state as string
    expect([await state(orderId), await state(partId)]).toEqual(['YES', 'SET'])
  })

  it('the same pieces in another colour: a price to come stays to come, a price the customer refused stays refused', async () => {
    const other = await one<{ id: string }>(`SELECT id FROM "Colourway" WHERE "styleId" = $1 AND id <> $2 AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [G.style, G.black])
    const inOtherColour = async (orderId: string, lineId: string): Promise<{ id: string; price: string; later: boolean; source: string | null }> => {
      notBehindSystemClock(h.clock)
      const asked = await as(buyer, 'POST', `/portal/sales-orders/${orderId}/change-requests`, { kind: 'CHANGE', colourways: [{ lineId, colourwayId: other.id }], note: 'Made-up: the other colour.' }, 201)
      await as(sales, 'POST', `/sales/change-requests/${asked.request.id}/accept`, { version: 1, answer: 'Made-up: done.' })
      return (await linesNow(orderId)).find((row) => row.id !== lineId)!
    }
    const later = await confirmed(await sentOrder('Made-up suits, another colour before their price'))
    const [open] = await linesNow(later)
    await toFollow([open!.id])
    const now = await inOtherColour(later, open!.id)
    expect({ price: Number(now.price), later: now.later, source: now.source }).toEqual({ price: 0, later: true, source: null })
    expect(await holdsOf([now.id])).toEqual({ [now.id]: 'TO_FOLLOW' })
    expect(await as(sales, 'GET', `${priceUrl('ORDER', later)}/state`)).toMatchObject({ state: 'MISSING', missing: 1 })

    const refused = await confirmed(await sentOrder('Made-up suits, another colour after a no'))
    const [line] = await linesNow(refused)
    await toFollow([line!.id])
    await priced(refused, ['620'], true)
    await answer((await asksOn(refused)).at(-1)!.id, 'REFUSED', 'Made-up: too high.')
    const moved = await inOtherColour(refused, line!.id)
    expect({ price: Number(moved.price), source: moved.source }).toEqual({ price: 620, source: 'HAND' })
    expect(await holdsOf([moved.id])).toEqual({ [moved.id]: 'TOO_HIGH' })
  })

  it('a line added by a change of the order: the customer’s silence and its no hold it; nobody asked, it goes as ever', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, one more line'))
    const [line] = await linesNow(orderId)
    const added = async (ask: boolean): Promise<string> => {
      const had = new Set((await linesNow(orderId)).map((row) => row.id))
      await as(owner, 'POST', `/sales/orders/${orderId}/amendments`, { version: await orderVersion(orderId), reason: 'Made-up: one more', askCustomer: ask, lines: [...[...had].map((id) => ({ id })), { styleId: G.style, colourwayId: G.black, unitPrice: '700', sizes: [{ size: '50', quantity: 1 }] }] }, 201)
      if (ask) await as(owner, 'POST', `/sales/orders/${orderId}/ask-acceptance`, { version: await orderVersion(orderId) })
      return (await linesNow(orderId)).find((row) => !had.has(row.id))!.id
    }
    const quiet = await added(false)
    expect(await holdsOf([line!.id, quiet])).toEqual({})
    const asked = await added(true)
    expect(await holdsOf([asked])).toEqual({ [asked]: 'NO_ANSWER' })
    const open = await one<{ id: string }>(`SELECT r.id FROM "ApprovalRequest" r JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.kind = 'REVISED_ORDER' AND r.status = 'OPEN' AND a."orderId" = $1`, [orderId])
    await answer(open.id, 'REFUSED', 'Made-up: not this one.')
    expect(await holdsOf([line!.id, quiet, asked])).toEqual({ [asked]: 'TOO_HIGH' })
  })

  it('while a confirm that was taken back waits, its price can be typed; a price of 0 asks why', async () => {
    const orderId = await confirmed(await sentOrder('Made-up suits, taken back for the price'))
    await as(sales, 'POST', `/sales/orders/${orderId}/confirm/take-back`, {})
    const window = await as(owner, 'GET', priceUrl('ORDER', orderId))
    expect(window.open).toBe(true)
    const type = (price: string, more: Json = {}, status = 200) => as(owner, 'PUT', priceUrl('ORDER', orderId), { lines: [{ lineId: window.lines[0].lineId, version: window.lines[0].version, price }], ask: false, ...more }, status)
    expect((await type('0', {}, 400)).error.issues[0].path).toBe('body/freeReason')
    expect((await type('0', { freeReason: 'Made-up: a gift for the new season.' })).view.lines[0].price).toMatch(/^0/)
    expect(await one('SELECT status::text AS status FROM "SalesOrder" WHERE id = $1', [orderId])).toEqual({ status: 'PENDING_APPROVAL' })
  })

  it('the database itself refuses a question about another customer’s order', async () => {
    const order = await sentOrder('Made-up suits behind the wall')
    const row = (partyId: string, recordType: string) => admin(`INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 'ORDER_PRICE', 'Made-up?', now() + interval '5 days', now())`, [newId(), world.tenantId, world.companyA, recordType, order.id, partyId])
    await expect(row(P3, 'PortalOrderRequest')).rejects.toThrow(/its own company and customer/)
    await expect(row(world.p1, 'Style')).rejects.toThrow(/names an order request or a sales order/)
  })
})
