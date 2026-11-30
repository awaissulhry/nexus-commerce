import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { BOOK_AGREEMENT, BOOK_WORDS, CHANGE_KEYS } from '@nexus/factory-domain/brand-book/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'

/**
 * Your customers — the brand's own book (owr-s3-1) on the local stack, through the real app and the real portal sign-in: the
 * factory-db seeds up to shipping (the brand SEED-C1 = P1 with its orders), P1's portal and another customer's on; P1's buyer
 * (book + prices), designer (book, no prices) and viewer (no book), the other customer's buyer, and an office owner. Every name is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs brand-book/brand-book`.
 *
 *   GATE     before the art. 28 acceptance every book route is 403 with the issue `agreement`; the acceptance is logged once (row +
 *            audit row with the text version only); a stale text version is 409
 *   BOOK     add (typed name), typed cells with their history lines, kind chips + search + archive, the main contact, a stale
 *            version 409; contacts, addresses (ONE Delivery that moves), links; delete = deleted or archived (R30 a); back; erase
 *   ORDERS   link one of the brand's OWN orders; another brand's order is not found; a move; refused while a payment names it;
 *            "You sell it for" only with the price grain
 *   MONEY    payments add (part, full, too much said, day rules), change, take out; the Payments grid; the designer: 403
 *   DELIVER  "Deliver directly" copies name + address onto the order; the office reads exactly that copy; off ends it
 *   WALLS    the office reads nothing of the book (route 403, database permission denied); brand B never reads brand A; no
 *            OutboxEvent, no AuditLog row about the book, no receipt from a book write
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-brand-book'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const people = {
  buyer: 'bea.buyer@brand-book.example.com',
  designer: 'dino.designer@brand-book.example.com',
  viewer: 'vera.viewer@brand-book.example.com',
  other: 'otto.buyer@brand-book-two.example.com',
}
const browsers = {} as Record<keyof typeof people, Browser>
let office: Browser

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const call = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' || method === 'DELETE' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

/** Rows a book write could have left in the factory's shared pipes since `since`. */
async function pipesSince(since: Date) {
  const audit = await admin(`SELECT "recordType", "after" FROM "AuditLog" WHERE "tenantId" = $1 AND "partyId" = $2 AND "at" >= $3`, [T, P1, since])
  const outbox = await admin(`SELECT type FROM "OutboxEvent" WHERE "tenantId" = $1 AND "partyId" = $2 AND "occurredAt" >= $3`, [T, P1, since])
  const receipts = await admin(`SELECT scope FROM "IdempotencyReceipt" WHERE "tenantId" = $1 AND "partyId" = $2 AND "createdAt" >= $3`, [T, P1, since])
  return { audit, outbox, receipts }
}

let ownOrder = ''
let openOrder = ''
let theirOrder = ''

beforeAll(async () => {
  h = await startHarness('owr_brand_book')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    const settings = await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true, version: true } })
    if (settings) await client.portalSettings.update({ where: { id: P1 }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  const user = await addUser(h, tenant, { email: 'olga.owner@brand-book.example.com', role: 'owner' })
  office = new Browser(h.app)
  expect((await office.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, office)
  ownOrder = (await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND "companyId" = $3 AND status <> 'CANCELLED' ORDER BY number LIMIT 1`, [T, P1, companyA])).id
  openOrder = (await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND status IN ('CONFIRMED', 'IN_PRODUCTION', 'READY') ORDER BY number DESC LIMIT 1`, [T, P1]))?.id ?? ''
  theirOrder = (await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" <> $2 ORDER BY number LIMIT 1`, [T, P1]))?.id ?? ''
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('Your customers — the brand book (owr-s3-1)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('GATE: closed until the brand accepts the agreement; the acceptance is logged once', async () => {
    const before = await ok(browsers.buyer, 'GET', '/portal/brand-book/agreement')
    expect(before).toMatchObject({ textVersion: BOOK_AGREEMENT.textVersion, textKey: BOOK_AGREEMENT.textKey, final: false, accepted: false, acceptedAt: null, mayAccept: true })
    for (const [method, url] of [
      ['GET', '/portal/brand-customers'],
      ['POST', '/portal/brand-customers'],
      ['GET', '/portal/brand-customers/payments'],
      ['GET', '/portal/brand-customers/orders/linkable'],
      ['GET', `/portal/brand-customers/${newId()}`],
    ] as const) {
      const closed = await call(browsers.buyer, method, url, method === 'POST' ? { name: 'Nobody yet' } : undefined)
      expect(closed.status, url).toBe(403)
      expect(closed.body.error.issues).toEqual([{ path: 'agreement', message: BOOK_AGREEMENT.textVersion }])
      expect(closed.body.error.message).toBe(BOOK_WORDS.agreementNeeded.en)
    }
    // The viewer holds no book right: refused by the manifest, the agreement too.
    expect((await call(browsers.viewer, 'GET', '/portal/brand-book/agreement')).status).toBe(403)
    // Another text version (a reload is due).
    expect((await call(browsers.buyer, 'POST', '/portal/brand-book/agreement', { textVersion: 'v-other' })).status).toBe(409)
    const since = h.clock.now()
    const accepted = await ok(browsers.buyer, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion })
    expect(accepted.accepted).toBe(true)
    expect(accepted.acceptedBy.name).toBe('bea.buyer')
    // A repeat changes nothing (one row per brand and text).
    await ok(browsers.designer, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion })
    expect((await admin(`SELECT id FROM "BrandBookAgreement" WHERE "tenantId" = $1 AND "partyId" = $2`, [T, P1])).length).toBe(1)
    const { audit } = await pipesSince(since)
    expect(audit.map((row) => row.recordType)).toEqual(['BrandBookAgreement'])
    expect(audit[0]!.after).toEqual({ textVersion: BOOK_AGREEMENT.textVersion })
  })

  it('BOOK: a typed name is a customer; typed cells save with their history; chips, search, stale versions', async () => {
    const since = h.clock.now()
    const made = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: '  Rider Anna Example  ' }, 201)
    expect(made).toMatchObject({ name: 'Rider Anna Example', kind: 'RIDER', archived: false, erased: false, version: 1 })
    expect(made.contacts.map((c: Json) => c.name)).toEqual(['Rider Anna Example'])
    expect(made.changes.map((c: Json) => c.what)).toEqual([CHANGE_KEYS.created])
    const typed = await ok(browsers.buyer, 'PATCH', `/portal/brand-customers/${made.id}`, { version: 1, kind: 'TEAM', mainContact: { phone: '+39 333 000 1111', email: 'anna@team.example.com' } })
    expect(typed.version).toBe(2)
    expect(typed.kind).toBe('TEAM')
    expect(typed.contacts[0]).toMatchObject({ phone: '+39 333 000 1111', email: 'anna@team.example.com' })
    expect(typed.changes.map((c: Json) => c.what)).toEqual(expect.arrayContaining([CHANGE_KEYS.kind, `${CHANGE_KEYS.contactChanged}.phone`, `${CHANGE_KEYS.contactChanged}.email`]))
    // The version read before: 409; an empty name: 400 in words.
    expect((await call(browsers.buyer, 'PATCH', `/portal/brand-customers/${made.id}`, { version: 1, name: 'Late' })).status).toBe(409)
    const blank = await call(browsers.buyer, 'PATCH', `/portal/brand-customers/${made.id}`, { version: 2, name: '   ' })
    expect(blank.status).toBe(400)
    expect(blank.body.error.message).toBe(BOOK_WORDS.nameNeeded.en)
    await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Shop Moto Example', kind: 'SHOP' }, 201)
    const list = await ok(browsers.buyer, 'GET', '/portal/brand-customers')
    expect(list.counts).toMatchObject({ ALL: 2, TEAM: 1, SHOP: 1, RIDER: 0, COMPANY: 0, archived: 0 })
    expect(list.customers.find((c: Json) => c.id === made.id).contact).toMatchObject({ phone: '+39 333 000 1111' })
    expect((await ok(browsers.buyer, 'GET', '/portal/brand-customers?q=333%20000')).customers.map((c: Json) => c.name)).toEqual(['Rider Anna Example'])
    expect((await ok(browsers.buyer, 'GET', '/portal/brand-customers?kind=SHOP')).customers.map((c: Json) => c.name)).toEqual(['Shop Moto Example'])
    // Bulk "Set the kind".
    expect((await ok(browsers.buyer, 'POST', '/portal/brand-customers/kind', { ids: list.customers.map((c: Json) => c.id), kind: 'COMPANY' })).changed).toBe(2)
    // WALL: no row of the book in any pipe the office reads.
    const pipes = await pipesSince(since)
    expect(pipes.audit).toEqual([])
    expect(pipes.outbox).toEqual([])
    expect(pipes.receipts).toEqual([])
  })

  it('BOOK: contacts, addresses with ONE Delivery that moves, links', async () => {
    const c = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Team Delivery Example' }, 201)
    const first = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${c.id}/addresses`, { label: 'Main', lines: 'Via Example 1', postcode: '20100', city: 'Milano', country: 'IT' }, 201)
    expect(first.addresses.map((a: Json) => a.isDelivery)).toEqual([true])
    expect(first.delivery.line).toBe('Via Example 1, 20100 Milano, IT')
    const second = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${c.id}/addresses`, { label: 'Workshop', lines: 'Via Example 2', city: 'Torino', isDelivery: true }, 201)
    expect(second.addresses.map((a: Json) => [a.label, a.isDelivery])).toEqual([['Main', false], ['Workshop', true]])
    const workshop = second.addresses[1]
    const after = await ok(browsers.buyer, 'DELETE', `/portal/brand-customers/${c.id}/addresses/${workshop.id}?version=${workshop.version}`)
    expect(after.addresses.map((a: Json) => [a.label, a.isDelivery])).toEqual([['Main', true]])
    const contact = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${c.id}/contacts`, { name: 'Marco Example', role: 'Manager' }, 201)
    const marco = contact.contacts.find((x: Json) => x.name === 'Marco Example')
    expect((await ok(browsers.buyer, 'PATCH', `/portal/brand-customers/${c.id}/contacts/${marco.id}`, { version: marco.version, phone: '+39 02 0000' })).contacts.find((x: Json) => x.id === marco.id).phone).toBe('+39 02 0000')
    const link = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${c.id}/links`, { label: 'Instagram', url: 'https://example.com/team' }, 201)
    expect(link.links).toEqual([expect.objectContaining({ label: 'Instagram', url: 'https://example.com/team' })])
    // The designer keeps the book too (D11 line 5).
    expect((await call(browsers.designer, 'POST', `/portal/brand-customers/${c.id}/links`, { label: 'Site' })).status).toBe(201)
  })

  it('ORDERS + MONEY: link own orders only, move, You sell it for, payments, the Payments grid', async () => {
    const a = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Money Rider Example' }, 201)
    const b = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Money Team Example' }, 201)
    const linkable = await ok(browsers.buyer, 'GET', '/portal/brand-customers/orders/linkable')
    expect(linkable.orders.some((o: Json) => o.recordId === ownOrder)).toBe(true)
    // Another brand's order is as unknown as a wrong id (BRAND wall).
    if (theirOrder) expect((await call(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/orders`, { recordType: 'SalesOrder', recordId: theirOrder })).status).toBe(404)
    const linked = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/orders`, { recordType: 'SalesOrder', recordId: ownOrder })
    expect(linked.orders).toHaveLength(1)
    expect(linked.orders[0].order.salesOrderId).toBe(ownOrder)
    expect(JSON.stringify(linked)).not.toMatch(/SEED-SO-\d|createdById|costAmount/)
    // The designer reads the link, never its amount; it may not type one (the grain filter refuses the key).
    const designerView = await ok(browsers.designer, 'GET', `/portal/brand-customers/${a.id}`)
    expect('saleAmount' in designerView.orders[0]).toBe(false)
    expect(designerView.money).toBeUndefined()
    expect(designerView.payments).toBeUndefined()
    const link = linked.orders[0]
    expect((await call(browsers.designer, 'PATCH', `/portal/brand-customers/${a.id}/orders/${link.linkId}`, { version: link.version, saleAmount: 100_000 })).status).toBeGreaterThanOrEqual(400)
    const sold = await ok(browsers.buyer, 'PATCH', `/portal/brand-customers/${a.id}/orders/${link.linkId}`, { version: link.version, saleAmount: 125_000 })
    expect(sold.orders[0].saleAmount).toBe(125_000)
    expect(sold.money).toEqual({ sold: 125_000, received: 0, open: 125_000, over: 0, state: 'NOT_PAID' })
    // Payments: a day ahead / before 2000 refused in words; a part payment; then more than what is open (said, not refused).
    const today = businessDate(h.clock.now())
    const ahead = await call(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/payments`, { amount: 1000, paidOn: '2999-12-31', method: 'CASH' })
    expect(ahead.status).toBe(400)
    expect(ahead.body.error.message).toBe(BOOK_WORDS.dayFuture.en)
    expect((await call(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/payments`, { amount: 1000, paidOn: '1999-12-31', method: 'CASH' })).status).toBe(400)
    const part = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/payments`, { amount: 50_000, paidOn: today, method: 'BANK_TRANSFER', note: 'Deposit', customerOrderId: link.linkId }, 201)
    expect(part.customer.money).toMatchObject({ received: 50_000, open: 75_000, state: 'PART_PAID' })
    expect(part.paidTooMuch).toBe(0)
    const over = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/payments`, { amount: 100_000, paidOn: today, method: 'CARD' }, 201)
    expect(over.paidTooMuch).toBe(25_000)
    expect(over.customer.money).toMatchObject({ open: 0, over: 25_000, state: 'PAID' })
    // Take the wrong one out: it counts no more; its note goes with it.
    const wrong = over.customer.payments.find((p: Json) => p.amount === 100_000)
    const out = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${a.id}/payments/${wrong.id}/take-out`, { version: wrong.version })
    expect(out.customer.money).toMatchObject({ received: 50_000, open: 75_000, over: 0 })
    expect((await one(`SELECT "takenOutAt" IS NOT NULL AS out, note FROM "BrandCustomerPayment" WHERE id = $1`, [wrong.id]))).toEqual({ out: true, note: null })
    // Change the part payment (the pencil).
    const deposit = out.customer.payments[0]
    expect((await ok(browsers.buyer, 'PATCH', `/portal/brand-customers/${a.id}/payments/${deposit.id}`, { version: deposit.version, amount: 60_000 })).customer.money.received).toBe(60_000)
    // A move while a payment names the link: refused in words.
    const moved = await call(browsers.buyer, 'POST', `/portal/brand-customers/${b.id}/orders`, { recordType: 'SalesOrder', recordId: ownOrder })
    expect(moved.status).toBe(409)
    expect(moved.body.error.message).toBe(BOOK_WORDS.orderPaid.en)
    // The Payments grid: price holders only.
    const grid = await ok(browsers.buyer, 'GET', '/portal/brand-customers/payments')
    expect(grid.kpis.owing).toBeGreaterThanOrEqual(1)
    expect(grid.rows.find((r: Json) => r.id === a.id).money).toMatchObject({ sold: 125_000, received: 60_000, open: 65_000, state: 'PART_PAID' })
    expect(grid.totals.open).toBe(grid.kpis.toReceive)
    const designerGrid = await call(browsers.designer, 'GET', '/portal/brand-customers/payments')
    expect(designerGrid.status).toBe(403)
    expect(designerGrid.body.error.message).toBe(BOOK_WORDS.noPrices.en)
    // The money lines of the history: never for the designer.
    const forDesigner = await ok(browsers.designer, 'GET', `/portal/brand-customers/${a.id}`)
    expect(forDesigner.changes.every((c: Json) => c.isMoney === false)).toBe(true)
    // "For your customer" of the order (S2's door).
    const forOrder = await ok(browsers.buyer, 'GET', `/portal/brand-customers/for-order?salesOrderId=${ownOrder}`)
    expect(forOrder.customer.id).toBe(a.id)
  })

  it('DELIVER: the delivery copy goes on the order; the office reads exactly that; off ends it', async () => {
    if (!openOrder) return
    const c = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Direct Rider Example' }, 201)
    const linked = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${c.id}/orders`, { recordType: 'SalesOrder', recordId: openOrder })
    const link = linked.orders.find((o: Json) => o.recordId === openOrder)
    const noAddress = await call(browsers.buyer, 'PUT', `/portal/brand-customers/${c.id}/orders/${link.linkId}/deliver-directly`, { on: true })
    expect(noAddress.status).toBe(400)
    expect(noAddress.body.error.message).toBe(BOOK_WORDS.deliveryNeeded.en)
    await ok(browsers.buyer, 'POST', `/portal/brand-customers/${c.id}/addresses`, { lines: 'Via Diretta 5', postcode: '10100', city: 'Torino', country: 'it' }, 201)
    await ok(browsers.buyer, 'PATCH', `/portal/brand-customers/${c.id}`, { version: 1, mainContact: { phone: '+39 011 0000' }, note: 'A private note the factory never reads' })
    const since = h.clock.now()
    const on = await ok(browsers.buyer, 'PUT', `/portal/brand-customers/${c.id}/orders/${link.linkId}/deliver-directly`, { on: true })
    expect(on.orders.find((o: Json) => o.linkId === link.linkId).deliverDirectly).toEqual({ on: true, line: 'Via Diretta 5, 10100 Torino, it', may: true })
    const seen = await ok(office, 'GET', `/sales/orders/${openOrder}/deliver-to`)
    expect(seen.deliverTo).toMatchObject({ name: 'Direct Rider Example', lines: 'Via Diretta 5', postcode: '10100', city: 'Torino', country: 'it', phone: '+39 011 0000', recordType: 'SalesOrder' })
    // The office's audit row holds the copy only — never the note, the customer id or any amount.
    const { audit, outbox } = await pipesSince(since)
    expect(audit.map((row) => row.recordType)).toEqual(['OrderDeliverTo'])
    expect(JSON.stringify(audit)).not.toMatch(/private note|brandCustomerId|saleAmount/)
    expect(outbox).toEqual([])
    const off = await ok(browsers.buyer, 'PUT', `/portal/brand-customers/${c.id}/orders/${link.linkId}/deliver-directly`, { on: false })
    expect(off.orders.find((o: Json) => o.linkId === link.linkId).deliverDirectly.on).toBe(false)
    expect((await ok(office, 'GET', `/sales/orders/${openOrder}/deliver-to`)).deliverTo).toBeNull()
  })

  it('BOOK: delete = deleted or archived (R30 a); back; erase keeps orders, blanks the person', async () => {
    const free = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Gone Example' }, 201)
    expect((await ok(browsers.buyer, 'DELETE', `/portal/brand-customers/${free.id}?version=${free.version}`)).outcome).toBe('DELETED')
    expect((await call(browsers.buyer, 'GET', `/portal/brand-customers/${free.id}`)).status).toBe(404)
    // A deleted customer's history keeps what and when, not the values.
    expect((await admin(`SELECT before, after FROM "BrandCustomerChange" WHERE "customerId" = $1`, [free.id])).every((row) => row.before === null && row.after === null)).toBe(true)
    const used = await ok(browsers.buyer, 'POST', '/portal/brand-customers', { name: 'Kept Example' }, 201)
    const linkable = await ok(browsers.buyer, 'GET', '/portal/brand-customers/orders/linkable')
    if (linkable.orders.length > 0) {
      const pick = linkable.orders[0]
      const withOrder = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${used.id}/orders`, { recordType: pick.recordType, recordId: pick.recordId })
      expect((await ok(browsers.buyer, 'DELETE', `/portal/brand-customers/${used.id}?version=${withOrder.version}`)).outcome).toBe('ARCHIVED')
      expect((await ok(browsers.buyer, 'GET', '/portal/brand-customers?archived=true')).customers.map((c: Json) => c.id)).toContain(used.id)
      const archived = await ok(browsers.buyer, 'GET', `/portal/brand-customers/${used.id}`)
      const back = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${used.id}/back`, { version: archived.version })
      expect(back.archived).toBe(false)
      await ok(browsers.buyer, 'POST', `/portal/brand-customers/${used.id}/contacts`, { name: 'Private Person', phone: '+39 000' }, 201)
      const now = await ok(browsers.buyer, 'GET', `/portal/brand-customers/${used.id}`)
      const erased = await ok(browsers.buyer, 'POST', `/portal/brand-customers/${used.id}/erase`, { version: now.version })
      expect(erased.erased).toBe(true)
      expect(typeof erased.words.en).toBe('string')
      const row = await one(`SELECT name, note, "erasedAt" IS NOT NULL AS erased, "archivedAt" IS NOT NULL AS archived FROM "BrandCustomer" WHERE id = $1`, [used.id])
      expect(row).toEqual({ name: '—', note: null, erased: true, archived: true })
      expect((await admin(`SELECT id FROM "BrandCustomerContact" WHERE "customerId" = $1`, [used.id])).length).toBe(0)
      expect((await admin(`SELECT id FROM "BrandCustomerOrder" WHERE "customerId" = $1`, [used.id])).length).toBe(1)
      expect((await admin(`SELECT before, after FROM "BrandCustomerChange" WHERE "customerId" = $1`, [used.id])).every((r) => r.before === null && r.after === null)).toBe(true)
      // An erased customer never changes again.
      expect((await call(browsers.buyer, 'PATCH', `/portal/brand-customers/${used.id}`, { version: now.version + 1, name: 'Again' })).status).toBe(409)
    }
  })

  it('EXPORT: one file of the brand, the history keeps that it went out', async () => {
    const answer = await call(browsers.buyer, 'GET', '/portal/brand-customers/export?format=CSV')
    expect(answer.status).toBe(200)
    expect(String(answer.response.headers['content-type'])).toMatch(/text\/csv/)
    expect(String(answer.response.headers['content-disposition'])).toMatch(/attachment/)
    expect(answer.response.body).toMatch(/Customer/)
    const designer = await call(browsers.designer, 'GET', '/portal/brand-customers/export?format=CSV')
    expect(designer.status).toBe(200)
    expect(designer.response.body).not.toMatch(/Sold|Received|Remaining/)
    expect((await admin(`SELECT id FROM "BrandCustomerChange" WHERE "tenantId" = $1 AND "partyId" = $2 AND what = $3`, [T, P1, CHANGE_KEYS.exported])).length).toBe(2)
  })

  it('WALLS: the office reads nothing; brand B never reads brand A', async () => {
    const mine = await ok(browsers.buyer, 'GET', '/portal/brand-customers')
    const id = mine.customers[0].id
    // The office: no portal route, and its database role holds no grant on the book.
    expect((await call(office, 'GET', '/portal/brand-customers')).status).toBeGreaterThanOrEqual(401)
    expect((await call(office, 'GET', `/portal/brand-customers/${id}`)).status).toBeGreaterThanOrEqual(401)
    await expect(h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => client.brandCustomer.findMany({ select: { id: true } }))).rejects.toThrow(/permission denied/i)
    await expect(h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => client.brandCustomerChange.findMany({ select: { id: true } }))).rejects.toThrow(/permission denied/i)
    // Brand B (its own acceptance first): an empty book, and A's customer is not found.
    await ok(browsers.other, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion })
    const theirs = await ok(browsers.other, 'GET', '/portal/brand-customers')
    expect(theirs.customers.map((c: Json) => c.id)).not.toContain(id)
    expect((await call(browsers.other, 'GET', `/portal/brand-customers/${id}`)).status).toBe(404)
    expect((await call(browsers.other, 'PATCH', `/portal/brand-customers/${id}`, { version: 1, name: 'Taken' })).status).toBe(404)
    // No line of A's history names brand B's person, and no AuditLog row ever names a book table.
    expect((await admin(`SELECT id FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" LIKE 'BrandCustomer%'`, [T])).length).toBe(0)
    expect((await admin(`SELECT id FROM "OutboxEvent" WHERE "tenantId" = $1 AND type LIKE 'brand_customer%'`, [T])).length).toBe(0)
  })
})
