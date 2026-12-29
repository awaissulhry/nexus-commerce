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
 *   GATE     before the art. 28 acceptance every book route is 409 refusal/BOOK_NOT_ACCEPTED; the acceptance is logged once (row +
 *            audit row with the text version only); a stale text version is 409 refusal/TEXT_CHANGED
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
  // F1 (end run 1: all 8 cases red): each portal sign-in above moved the harness clock 61 s ahead of the real one. A command stamps
  // its rows with the harness clock, and the database refuses an agreement accepted more than a minute after ITS now() ("accepted now
  // or before, never later") — so the acceptance answered 409 refusal/DATABASE_RULE and the book never opened. The harness just behind
  // the real clock, as sales/portal-ordering/one-order.pg does.
  h.clock.set(new Date(Date.now() - 2_000))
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

describe('Your customers — the brand book (owr-s3-1; plan/S3-book-contract.md)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('GATE: closed until the brand accepts the agreement (409 refusal/BOOK_NOT_ACCEPTED); the acceptance is logged once', async () => {
    const before = await ok(browsers.buyer, 'GET', '/portal/brand-book/agreement')
    // FACTORY_ENV test (vitest.config.ts): a test server of this machine — the placeholder may be accepted (owr-s3-1b).
    expect(before).toMatchObject({ textVersion: BOOK_AGREEMENT.textVersion, textKey: BOOK_AGREEMENT.textKey, final: false, accepted: false, acceptedAt: null, acceptedByName: null, ready: true, mayAccept: true })
    for (const [method, url] of [
      ['GET', '/portal/brand-book'],
      ['POST', '/portal/brand-book/customers'],
      ['GET', `/portal/brand-book/customers/${newId()}`],
      ['GET', '/portal/brand-book/export'],
    ] as const) {
      const closed = await call(browsers.buyer, method, url, method === 'POST' ? { name: 'Nobody yet' } : undefined)
      expect(closed.status, url).toBe(409)
      expect(closed.body.error.issues).toMatchObject([{ path: 'refusal/BOOK_NOT_ACCEPTED', message: BOOK_WORDS.agreementNeeded.en }])
    }
    // owr-b-84: the order page's read answers the STATE on every load, never 409 — shut, nothing of the book read (any order id).
    const shut = await ok(browsers.buyer, 'GET', `/portal/brand-book/for-order?salesOrderId=${newId()}`)
    expect(shut).toMatchObject({ open: false, customer: null, linkId: null })
    expect(Object.keys(shut).sort()).toEqual(['customer', 'linkId', 'may', 'open'])
    expect((await call(browsers.viewer, 'GET', `/portal/brand-book/for-order?salesOrderId=${newId()}`)).status).toBe(403)
    // The viewer holds no book right: refused by the manifest, the agreement too.
    expect((await call(browsers.viewer, 'GET', '/portal/brand-book/agreement')).status).toBe(403)
    // Another text version (a reload is due).
    const stale = await call(browsers.buyer, 'POST', '/portal/brand-book/agreement', { textVersion: 'v-other' })
    expect(stale.status).toBe(409)
    expect(stale.body.error.issues[0].path).toBe('refusal/TEXT_CHANGED')
    h.clock.advance(1_000) // F1: the harness clock stands still — a second on, so `since` leaves the earlier cases' rows out
    const since = h.clock.now()
    const accepted = await ok(browsers.buyer, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion }, 201)
    expect(accepted).toMatchObject({ accepted: true, acceptedByName: 'bea.buyer' })
    // A repeat changes nothing (one row per brand and text).
    await ok(browsers.designer, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion }, 201)
    expect((await admin(`SELECT id FROM "BrandBookAgreement" WHERE "tenantId" = $1 AND "partyId" = $2`, [T, P1])).length).toBe(1)
    const { audit } = await pipesSince(since)
    expect(audit.map((row) => row.recordType)).toEqual(['BrandBookAgreement'])
    expect(audit[0]!.after).toEqual({ textVersion: BOOK_AGREEMENT.textVersion })
  })

  it('BOOK: a typed name is a customer (contact 0 carries it); typed cells save with their history; stale 409; NAME_NEEDED', async () => {
    h.clock.advance(1_000) // F1: the harness clock stands still — a second on, so `since` leaves the earlier cases' rows out
    const since = h.clock.now()
    const made = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: '  Rider Anna Example  ' }, 201)).customer
    expect(made).toMatchObject({ name: 'Rider Anna Example', kind: 'RIDER', archivedAt: null, archivesOnDelete: false, version: 1, orders: [] })
    expect(made.contacts.map((c: Json) => c.name)).toEqual(['Rider Anna Example'])
    const typed = (await ok(browsers.buyer, 'PATCH', `/portal/brand-book/customers/${made.id}`, { version: 1, kind: 'TEAM', note: 'Races in Mugello (made up)' })).customer
    expect(typed).toMatchObject({ version: 2, kind: 'TEAM', note: 'Races in Mugello (made up)' })
    const main = typed.contacts[0]
    const phoned = (await ok(browsers.buyer, 'PATCH', `/portal/brand-book/contacts/${main.id}`, { version: main.version, phone: '+39 333 000 1111', email: 'anna@team.example.com' })).customer
    expect(phoned.contacts[0]).toMatchObject({ phone: '+39 333 000 1111', email: 'anna@team.example.com' })
    const page = await ok(browsers.buyer, 'GET', `/portal/brand-book/customers/${made.id}`)
    expect(page.history.map((c: Json) => c.what)).toEqual(expect.arrayContaining([CHANGE_KEYS.created, CHANGE_KEYS.kind, CHANGE_KEYS.note, 'contact.phone', 'contact.email']))
    expect(page.history[0]).toMatchObject({ byName: 'bea.buyer', at: expect.any(String) })
    // The version read before: 409; an empty name: 400 refusal/NAME_NEEDED.
    expect((await call(browsers.buyer, 'PATCH', `/portal/brand-book/customers/${made.id}`, { version: 1, name: 'Late' })).status).toBe(409)
    const blank = await call(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: '   ' })
    expect(blank.status).toBe(400)
    expect(blank.body.error.issues[0].path).toBe('refusal/NAME_NEEDED')
    await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Shop Moto Example', kind: 'SHOP' }, 201)
    const book = await ok(browsers.buyer, 'GET', '/portal/brand-book')
    expect(book.customers.map((c: Json) => c.name)).toEqual(expect.arrayContaining(['Rider Anna Example', 'Shop Moto Example']))
    expect(book).toMatchObject({ archived: 0, currency: expect.any(String), free: expect.any(Array) })
    // Bulk "Set the kind…".
    expect((await ok(browsers.buyer, 'POST', '/portal/brand-book/customers/kind', { ids: book.customers.map((c: Json) => c.id), kind: 'COMPANY' })).changed).toBe(2)
    // WALL: no row of the book in any pipe the office reads.
    const pipes = await pipesSince(since)
    expect(pipes.audit).toEqual([])
    expect(pipes.outbox).toEqual([])
    expect(pipes.receipts).toEqual([])
  })

  it('BOOK: contacts, addresses (Main first, ONE Delivery that moves), links', async () => {
    const c = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Team Delivery Example' }, 201)).customer
    const first = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/addresses`, {}, 201)).customer
    expect(first.addresses.map((a: Json) => [a.label, a.isDelivery])).toEqual([['Main', true]])
    const main = first.addresses[0]
    const typed = (await ok(browsers.buyer, 'PATCH', `/portal/brand-book/addresses/${main.id}`, { version: main.version, lines: 'Via Example 1', postcode: '20100', city: 'Milano', country: 'IT' })).customer
    expect(typed.addresses[0].line).toBe('Via Example 1, 20100 Milano, IT')
    const second = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/addresses`, { lines: 'Via Example 2', city: 'Torino' }, 201)).customer
    expect(second.addresses.map((a: Json) => [a.label, a.isDelivery])).toEqual([['Main', true], ['Delivery', false]])
    const workshop = second.addresses[1]
    const moved = (await ok(browsers.buyer, 'PATCH', `/portal/brand-book/addresses/${workshop.id}`, { version: workshop.version, isDelivery: true })).customer
    expect(moved.addresses.map((a: Json) => a.isDelivery)).toEqual([false, true])
    const now = moved.addresses[1]
    const after = (await ok(browsers.buyer, 'DELETE', `/portal/brand-book/addresses/${now.id}?version=${now.version}`)).customer
    expect(after.addresses.map((a: Json) => [a.label, a.isDelivery])).toEqual([['Main', true]])
    const contact = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/contacts`, {}, 201)).customer
    expect(contact.contacts).toHaveLength(2)
    const link = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/links`, {}, 201)).customer
    const added = link.links[0]
    expect((await ok(browsers.buyer, 'PATCH', `/portal/brand-book/links/${added.id}`, { version: added.version, label: 'Instagram', url: 'https://example.com/team' })).customer.links[0]).toMatchObject({ label: 'Instagram', url: 'https://example.com/team' })
    // The designer keeps the book too (D11 line 5).
    expect((await call(browsers.designer, 'POST', `/portal/brand-book/customers/${c.id}/links`, { label: 'Site' })).status).toBe(201)
  })

  it('ORDERS + MONEY: own orders only, You sell it for, payments (full, part, too much, days), take out, move refused while paid', async () => {
    const a = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Money Rider Example' }, 201)).customer
    const b = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Money Team Example' }, 201)).customer
    const book = await ok(browsers.buyer, 'GET', '/portal/brand-book')
    expect(book.free.some((o: Json) => o.recordId === ownOrder)).toBe(true)
    // Another brand's order is as unknown as a wrong id (BRAND wall).
    if (theirOrder) expect((await call(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/orders`, { recordType: 'SalesOrder', recordId: theirOrder })).status).toBe(404)
    const linked = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/orders`, { recordType: 'SalesOrder', recordId: ownOrder })
    expect(linked.movedFrom).toBeNull()
    const link = linked.customer.orders[0]
    expect(link.order).toMatchObject({ recordType: 'SalesOrder', recordId: ownOrder, life: expect.any(String), shipped: expect.any(Boolean) })
    expect(linked.customer.archivesOnDelete).toBe(true)
    expect(JSON.stringify(linked)).not.toMatch(/SEED-SO-\d|createdById|costAmount/)
    expect((await ok(browsers.buyer, 'GET', '/portal/brand-book')).free.some((o: Json) => o.recordId === ownOrder)).toBe(false)
    // The designer reads the link, never its amount, the payments or the money; it may not type one.
    const designerView = (await ok(browsers.designer, 'GET', `/portal/brand-book/customers/${a.id}`)).customer
    expect('saleAmount' in designerView.orders[0]).toBe(false)
    expect('money' in designerView).toBe(false)
    expect('payments' in designerView).toBe(false)
    expect((await call(browsers.designer, 'PATCH', `/portal/brand-book/customer-orders/${link.id}`, { version: link.version, saleAmount: 100_000 })).status).toBeGreaterThanOrEqual(400)
    const sold = (await ok(browsers.buyer, 'PATCH', `/portal/brand-book/customer-orders/${link.id}`, { version: link.version, saleAmount: 125_000 })).customer
    expect(sold.orders[0].saleAmount).toBe(125_000)
    expect(sold.money).toMatchObject({ sold: 125_000, received: 0, open: 125_000, over: 0 })
    const today = businessDate(h.clock.now())
    const ahead = await call(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/payments`, { amount: 1000, paidOn: '2999-12-31', method: 'CASH' })
    expect(ahead.status).toBe(400)
    expect(ahead.body.error.issues[0].path).toBe('refusal/DAY_IN_FUTURE')
    expect((await call(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/payments`, { amount: 1000, paidOn: '1999-12-31', method: 'CASH' })).body.error.issues[0].path).toBe('refusal/DAY_TOO_EARLY')
    const part = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/payments`, { amount: 50_000, paidOn: today, method: 'BANK_TRANSFER', note: 'Deposit', customerOrderId: link.id }, 201)
    expect(part.customer.money).toMatchObject({ received: 50_000, open: 75_000 })
    expect(part.paidTooMuch).toBe(0)
    const full = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/payments`, { full: true, paidOn: today, method: 'CARD' }, 201)
    expect(full.customer.money).toMatchObject({ open: 0, over: 0, state: 'PAID' })
    const nothing = await call(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/payments`, { full: true, paidOn: today, method: 'CARD' })
    expect(nothing.status).toBe(409)
    expect(nothing.body.error.issues[0].path).toBe('refusal/NOTHING_OPEN')
    const over = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${a.id}/payments`, { amount: 25_000, paidOn: today, method: 'CASH' }, 201)
    expect(over.paidTooMuch).toBe(25_000)
    expect(over.customer.money).toMatchObject({ open: -25_000, over: 25_000 })
    // Take the wrong one out: it counts no more; its note goes with it.
    const wrong = over.customer.payments.find((p: Json) => p.amount === 25_000)
    const out = await ok(browsers.buyer, 'POST', `/portal/brand-book/payments/${wrong.id}/take-out`, { version: wrong.version })
    expect(out.customer.money).toMatchObject({ open: 0, over: 0 })
    expect(await one(`SELECT "takenOutAt" IS NOT NULL AS out, note FROM "BrandCustomerPayment" WHERE id = $1`, [wrong.id])).toEqual({ out: true, note: null })
    // Change the deposit (the pencil).
    const deposit = out.customer.payments.find((p: Json) => p.note === 'Deposit')
    expect((await ok(browsers.buyer, 'PATCH', `/portal/brand-book/payments/${deposit.id}`, { version: deposit.version, amount: 60_000 })).customer.money.received).toBe(60_000 + 75_000)
    // A move while a payment names the link: refused in words.
    const moved = await call(browsers.buyer, 'POST', `/portal/brand-book/customers/${b.id}/orders`, { recordType: 'SalesOrder', recordId: ownOrder })
    expect(moved.status).toBe(409)
    expect(moved.body.error.issues[0].path).toBe('refusal/ORDER_PAID')
    // The money lines of the history: never for the designer.
    expect((await ok(browsers.designer, 'GET', `/portal/brand-book/customers/${a.id}`)).history.every((c: Json) => c.isMoney === false)).toBe(true)
    // "For your customer" of the order (S2's door).
    const forOrder = await ok(browsers.buyer, 'GET', `/portal/brand-book/for-order?salesOrderId=${ownOrder}`)
    expect(forOrder).toMatchObject({ open: true, customer: { id: a.id }, linkId: link.id }) // owr-b-84: + open
  })

  it('DELIVER: the delivery copy goes on the order; the office reads exactly that; off ends it; ADDRESS_NEEDED', async () => {
    if (!openOrder) return
    const c = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Direct Rider Example' }, 201)).customer
    const linked = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/orders`, { recordType: 'SalesOrder', recordId: openOrder })
    const link = linked.customer.orders.find((o: Json) => o.order.recordId === openOrder)
    const noAddress = await call(browsers.buyer, 'POST', `/portal/brand-book/customer-orders/${link.id}/deliver-to`, { on: true })
    expect(noAddress.status).toBe(400)
    expect(noAddress.body.error.issues[0].path).toBe('refusal/ADDRESS_NEEDED')
    await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/addresses`, { lines: 'Via Diretta 5', postcode: '10100', city: 'Torino', country: 'it' }, 201)
    const main = linked.customer.contacts[0]
    await ok(browsers.buyer, 'PATCH', `/portal/brand-book/contacts/${main.id}`, { version: main.version, phone: '+39 011 0000' })
    await ok(browsers.buyer, 'PATCH', `/portal/brand-book/customers/${c.id}`, { version: 1, note: 'A private note the factory never reads' })
    h.clock.advance(1_000) // F1: the harness clock stands still — a second on, so `since` leaves the earlier cases' rows out
    const since = h.clock.now()
    const on = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customer-orders/${link.id}/deliver-to`, { on: true })).customer
    expect(on.orders.find((o: Json) => o.id === link.id).deliverTo).toEqual({ name: 'Direct Rider Example', lines: 'Via Diretta 5', postcode: '10100', city: 'Torino', country: 'it', phone: '+39 011 0000' })
    const seen = await ok(office, 'GET', `/sales/orders/${openOrder}/deliver-to`)
    expect(seen.deliverTo).toMatchObject({ name: 'Direct Rider Example', lines: 'Via Diretta 5', postcode: '10100', city: 'Torino', country: 'it', phone: '+39 011 0000', recordType: 'SalesOrder' })
    // The office's audit row holds the copy only — never the note, the customer id or any amount.
    const { audit, outbox } = await pipesSince(since)
    expect(audit.map((row) => row.recordType)).toEqual(['OrderDeliverTo'])
    expect(JSON.stringify(audit)).not.toMatch(/private note|brandCustomerId|saleAmount/)
    expect(outbox).toEqual([])
    const off = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customer-orders/${link.id}/deliver-to`, { on: false })).customer
    expect(off.orders.find((o: Json) => o.id === link.id).deliverTo).toBeNull()
    expect((await ok(office, 'GET', `/sales/orders/${openOrder}/deliver-to`)).deliverTo).toBeNull()
    // owr-s3-1b (lead 68, GDPR art. 17): "Erase the personal data — the orders stay". On again, then erased: the name, contacts and
    // addresses go; the order stays linked; the copy on the order (its delivery note's name + address, fiscal retention) stays.
    await ok(browsers.buyer, 'POST', `/portal/brand-book/customer-orders/${link.id}/deliver-to`, { on: true })
    const erased = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/erase`, {})
    expect(erased).toMatchObject({ erased: true, keptOnDeliveryNotes: 1 })
    expect(erased.words.en).toMatch(/delivery note/)
    expect(await one(`SELECT name, note FROM "BrandCustomer" WHERE id = $1`, [c.id])).toEqual({ name: '—', note: null })
    expect(await admin(`SELECT id FROM "BrandCustomerContact" WHERE "customerId" = $1 UNION ALL SELECT id FROM "BrandCustomerAddress" WHERE "customerId" = $1`, [c.id])).toEqual([])
    expect(await admin(`SELECT id FROM "BrandCustomerOrder" WHERE "customerId" = $1`, [c.id])).toHaveLength(1)
    expect((await ok(office, 'GET', `/sales/orders/${openOrder}/deliver-to`)).deliverTo).toMatchObject({ name: 'Direct Rider Example', lines: 'Via Diretta 5', city: 'Torino' })
  })

  it('BOOK: delete = deleted or archived (R30 a); back; erase keeps orders, blanks the person', async () => {
    const free = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Gone Example' }, 201)).customer
    expect(await ok(browsers.buyer, 'POST', '/portal/brand-book/customers/delete', { ids: [free.id] })).toEqual({ deleted: 1, archived: 0 })
    expect((await call(browsers.buyer, 'GET', `/portal/brand-book/customers/${free.id}`)).status).toBe(404)
    // A deleted customer's history keeps what and when, not the values.
    expect((await admin(`SELECT before, after FROM "BrandCustomerChange" WHERE "customerId" = $1`, [free.id])).every((row) => row.before === null && row.after === null)).toBe(true)
    const used = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Kept Example' }, 201)).customer
    const book = await ok(browsers.buyer, 'GET', '/portal/brand-book')
    if (book.free.length > 0) {
      const pick = book.free[0]
      await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${used.id}/orders`, { recordType: pick.recordType, recordId: pick.recordId })
      expect(await ok(browsers.buyer, 'POST', '/portal/brand-book/customers/delete', { ids: [used.id] })).toEqual({ deleted: 0, archived: 1 })
      const archive = await ok(browsers.buyer, 'GET', '/portal/brand-book?archive=1')
      expect(archive.customers.map((c: Json) => c.id)).toContain(used.id)
      expect((await ok(browsers.buyer, 'GET', '/portal/brand-book')).archived).toBeGreaterThanOrEqual(1)
      const archived = (await ok(browsers.buyer, 'GET', `/portal/brand-book/customers/${used.id}`)).customer
      const back = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${used.id}/back`, { version: archived.version })).customer
      expect(back.archivedAt).toBeNull()
      await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${used.id}/contacts`, { name: 'Private Person', phone: '+39 000' }, 201)
      const erased = await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${used.id}/erase`, {})
      expect(erased).toMatchObject({ erased: true, keptOnDeliveryNotes: 0 })
      const row = await one(`SELECT name, note, "erasedAt" IS NOT NULL AS erased, "archivedAt" IS NOT NULL AS archived FROM "BrandCustomer" WHERE id = $1`, [used.id])
      expect(row).toEqual({ name: '—', note: null, erased: true, archived: true })
      expect((await admin(`SELECT id FROM "BrandCustomerContact" WHERE "customerId" = $1`, [used.id])).length).toBe(0)
      expect((await admin(`SELECT id FROM "BrandCustomerOrder" WHERE "customerId" = $1`, [used.id])).length).toBe(1)
      expect((await admin(`SELECT before, after FROM "BrandCustomerChange" WHERE "customerId" = $1`, [used.id])).every((r) => r.before === null && r.after === null)).toBe(true)
      // An erased customer never changes again.
      const again = await call(browsers.buyer, 'PATCH', `/portal/brand-book/customers/${used.id}`, { version: back.version + 1, name: 'Again' })
      expect(again.status).toBe(409)
      expect(again.body.error.issues[0].path).toBe('refusal/ERASED')
    }
  })

  it('EXPORT: one CSV of the brand; money columns only with payments=1 and the price grain; the history keeps it', async () => {
    const plain = await call(browsers.buyer, 'GET', '/portal/brand-book/export')
    expect(plain.status).toBe(200)
    expect(String(plain.response.headers['content-type'])).toMatch(/text\/csv/)
    expect(String(plain.response.headers['content-disposition'])).toMatch(/attachment/)
    expect(plain.response.body).not.toMatch(/Sold|Received|Remaining/)
    expect((await call(browsers.buyer, 'GET', '/portal/brand-book/export?payments=1')).response.body).toMatch(/Sold/)
    const designer = await call(browsers.designer, 'GET', '/portal/brand-book/export?payments=1')
    expect(designer.status).toBe(200)
    expect(designer.response.body).not.toMatch(/Sold|Received|Remaining/)
    expect((await admin(`SELECT id FROM "BrandCustomerChange" WHERE "tenantId" = $1 AND "partyId" = $2 AND what = $3`, [T, P1, CHANGE_KEYS.exported])).length).toBe(3)
  })

  it('owr-s3-1b: outside a local server the placeholder is never accepted (409 refusal/TEXT_NOT_READY); the book stays closed', async () => {
    const was = process.env.FACTORY_ENV
    process.env.FACTORY_ENV = 'staging'
    try {
      expect(await ok(browsers.other, 'GET', '/portal/brand-book/agreement')).toMatchObject({ accepted: false, ready: false, mayAccept: false })
      const refused = await call(browsers.other, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion })
      expect(refused.status).toBe(409)
      expect(refused.body.error.issues).toMatchObject([{ path: 'refusal/TEXT_NOT_READY', message: BOOK_WORDS.agreementNotReady.en }])
      expect((await call(browsers.other, 'GET', '/portal/brand-book')).body.error.issues[0].path).toBe('refusal/BOOK_NOT_ACCEPTED')
    } finally {
      process.env.FACTORY_ENV = was
    }
  })

  it('DESIGNER (N22): the names and the orders, no phone, e-mail or address, until the Admin shares them', async () => {
    const c = (await ok(browsers.buyer, 'POST', '/portal/brand-book/customers', { name: 'Rider Privata Example' }, 201)).customer
    const contact = c.contacts[0]
    await ok(browsers.buyer, 'PATCH', `/portal/brand-book/contacts/${contact.id}`, { version: contact.version, phone: '+39 333 777 1111', email: 'privata@team.example.com' })
    await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${c.id}/addresses`, { lines: 'Via Privata 5', postcode: '00000', city: 'Seedville', country: 'it' }, 201)
    const PRIVATE = /333 777 1111|privata@team|Via Privata/
    const url = `/portal/brand-book/customers/${c.id}`
    expect(JSON.stringify(await ok(browsers.buyer, 'GET', url))).toMatch(PRIVATE)
    const closed = await ok(browsers.designer, 'GET', url)
    expect(closed.customer).toMatchObject({ name: 'Rider Privata Example', addresses: [], detailsHidden: true })
    expect(closed.customer.contacts.map((row: Json) => row.name)).toEqual(['Rider Privata Example'])
    expect(JSON.stringify(closed)).not.toMatch(PRIVATE)
    expect(JSON.stringify(await ok(browsers.designer, 'GET', '/portal/brand-book'))).not.toMatch(PRIVATE)
    const file = await call(browsers.designer, 'GET', '/portal/brand-book/export')
    expect(file.status).toBe(200)
    expect(file.response.body).not.toMatch(PRIVATE)
    // Who does not read them writes none either.
    expect((await call(browsers.designer, 'PATCH', `/portal/brand-book/contacts/${contact.id}`, { version: contact.version + 1, phone: '+39 000' })).status).toBe(403)
    expect((await call(browsers.designer, 'POST', `/portal/brand-book/customers/${c.id}/addresses`, { lines: 'Via Altra 1', postcode: '00000', city: 'Seedville', country: 'it' })).status).toBe(403)
    const shareId = newId()
    const buyerId = (await one<{ id: string }>(`SELECT id FROM "User" WHERE "tenantId" = $1 AND email = $2`, [T, people.buyer])).id
    await admin(`INSERT INTO "DesignerShare" (id, "tenantId", "partyId", what, "createdById") VALUES ($1, $2, $3, 'END_CUSTOMER', $4)`, [shareId, T, P1, buyerId])
    const open = await ok(browsers.designer, 'GET', url)
    expect(JSON.stringify(open)).toMatch(PRIVATE)
    expect(open.customer).not.toHaveProperty('detailsHidden')
    await admin(`UPDATE "DesignerShare" SET "endedAt" = now(), "endedById" = $2, version = version + 1 WHERE id = $1`, [shareId, buyerId])
    expect(JSON.stringify(await ok(browsers.designer, 'GET', url))).not.toMatch(PRIVATE)
  })

  it('WALLS: the office reads nothing; brand B never reads brand A', async () => {
    const mine = await ok(browsers.buyer, 'GET', '/portal/brand-book')
    const id = mine.customers[0].id
    // The office: no portal route, and its database role holds no grant on the book.
    expect((await call(office, 'GET', '/portal/brand-book')).status).toBeGreaterThanOrEqual(401)
    expect((await call(office, 'GET', `/portal/brand-book/customers/${id}`)).status).toBeGreaterThanOrEqual(401)
    await expect(h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => client.brandCustomer.findMany({ select: { id: true } }))).rejects.toThrow(/permission denied/i)
    await expect(h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => client.brandCustomerChange.findMany({ select: { id: true } }))).rejects.toThrow(/permission denied/i)
    // Brand B (its own acceptance first): its book has none of A's customers, and A's customer is not found.
    await ok(browsers.other, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion }, 201)
    const theirs = await ok(browsers.other, 'GET', '/portal/brand-book')
    expect(theirs.customers.map((c: Json) => c.id)).not.toContain(id)
    expect((await call(browsers.other, 'GET', `/portal/brand-book/customers/${id}`)).status).toBe(404)
    expect((await call(browsers.other, 'PATCH', `/portal/brand-book/customers/${id}`, { version: 1, name: 'Taken' })).status).toBe(404)
    // No AuditLog row ever names a book table; no outbox event of the book.
    expect((await admin(`SELECT id FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" LIKE 'BrandCustomer%'`, [T])).length).toBe(0)
    expect((await admin(`SELECT id FROM "OutboxEvent" WHERE "tenantId" = $1 AND type LIKE 'brand_customer%'`, [T])).length).toBe(0)
  })
})
