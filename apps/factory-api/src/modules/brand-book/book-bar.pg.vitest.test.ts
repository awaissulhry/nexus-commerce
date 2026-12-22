import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mintPortalToken, portalTokenHash } from '@nexus/factory-domain/auth/portal/token'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { BOOK_AGREEMENT } from '@nexus/factory-domain/brand-book/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { PORTAL_COOKIE } from '../../platform/auth/portal/cookies'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'

/**
 * N33 F2 + F5 (next round 2026-12-18, PR-9) — the filter bars of the brand's own book (Your customers `?f=`, Payments `?f2=`) on the
 * local stack, through the real app and the real portal sign-in: the factory-db seeds up to shipping (the brand SEED-C1 = P1 with its
 * three orders), P1's buyer (book + prices), designer (book, no prices, no contact details), viewer (no book), brand B's buyer, and an
 * office owner's preview of P1. Every name is made up. Written by PR-9, run at the end by the lead:
 * `node scripts/factory/run-pg-tests.mjs brand-book/book-bar`.
 *
 *   F        Your customers keeps kind, owes, an open order and a city (an address's id stands for its city, any spelling); the kind
 *            chips count the bar WITHOUT the kind
 *   F2       Payments keeps the paid state, the brand's customer, its order and a payment's day; the chips, the tiles and the Totals
 *            row count the bar WITHOUT the paid state; both terms together
 *   CHOICES  the bars' choices: the brand's own cities, customers and orders (its own number, never the office's series)
 *   EXPORT   the file = the screen's rows: the same terms, the selected ones under them too
 *   PREVIEW  an office preview of the brand's book: the read, the bar's choices and the export answer 403
 *   WALLS    brand B finds nothing of A's (ids, cities, choices); no money without the price grain: every money field 403, its choices
 *            too, no `counts.pay`, no money value in any answer
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'nr-book-bar'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const people = {
  buyer: 'bia.buyer@book-bar.example.com',
  designer: 'dora.designer@book-bar.example.com',
  viewer: 'vito.viewer@book-bar.example.com',
  other: 'oscar.buyer@book-bar-two.example.com',
}
const browsers = {} as Record<keyof typeof people, Browser>
let ownerId = ''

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

/** An office owner looking at P1's portal (the preview): a partner session of P1 that names its previewer. */
async function previewOfP1(): Promise<Browser> {
  const token = mintPortalToken('session', { tenantId: T, scopeId: P1, userId: ownerId })
  const now = h.clock.now()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) =>
    client.session.create({
      data: { id: newId(), userId: ownerId, tokenHash: portalTokenHash(token.value), companyId: companyA, createdAt: now, lastSeenAt: now, idleExpiresAt: new Date(now.getTime() + 30 * 60_000), absoluteExpiresAt: new Date(now.getTime() + 12 * 60 * 60_000), audience: 'PARTNER', partyId: P1, previewOfPartyId: P1, previewById: ownerId },
      select: { id: true },
    }),
  )
  const browser = await portalBrowser(h)
  browser.cookies.set(PORTAL_COOKIE, token.value)
  return browser
}

type Method = 'GET' | 'POST' | 'PATCH'
const call = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const q = (value: string): string => encodeURIComponent(value)
/** The book under the bars, as the pages read it. */
const book = (browser: Browser, terms: { f?: string; f2?: string; archive?: '1' } = {}): Promise<Json> =>
  ok(browser, 'GET', `/portal/brand-book?${[terms.archive ? `archive=${terms.archive}` : '', terms.f ? `f=${q(terms.f)}` : '', terms.f2 ? `f2=${q(terms.f2)}` : ''].filter(Boolean).join('&')}`)
const names = (body: Json): string[] => body.customers.map((customer: Json) => customer.name)
const choices = async (browser: Browser, list: string, field: string): Promise<Json[]> => (await ok(browser, 'GET', `/portal/list-filters/${list}/${field}`)).choices

// P1's book (made in beforeAll by its buyer): four customers, three of them with an order of P1's own.
const A = { milano: {} as Json, second: {} as Json, torino: {} as Json, team: {} as Json }
const city = { milano: '', second: '', torino: '' }
let orders: string[] = []
let today = ''
const PAST_DAY = '2026-11-02'
const MINE = ['Bar Rider Milano', 'Bar Rider Second', 'Bar Shop Torino', 'Bar Team Paid']

async function made(browser: Browser, name: string, kind: string): Promise<Json> {
  return (await ok(browser, 'POST', '/portal/brand-book/customers', { name, kind }, 201)).customer
}
async function withAddress(browser: Browser, customer: Json, town: string): Promise<string> {
  const after = (await ok(browser, 'POST', `/portal/brand-book/customers/${customer.id}/addresses`, { lines: 'Via Esempio 1', postcode: '00000', city: town, country: 'IT' }, 201)).customer
  return after.addresses.at(-1).id
}
async function sold(customer: Json, orderId: string, amount: number): Promise<void> {
  const link = (await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${customer.id}/orders`, { recordType: 'SalesOrder', recordId: orderId })).customer.orders.at(-1)
  await ok(browsers.buyer, 'PATCH', `/portal/brand-book/customer-orders/${link.id}`, { version: link.version, saleAmount: amount })
}

beforeAll(async () => {
  h = await startHarness('nr_book_bar')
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
  ownerId = (await addUser(h, tenant, { email: 'omar.owner@book-bar.example.com', role: 'owner' })).id
  // As brand-book.pg (F1): the harness just behind the real clock, so the agreement is accepted "now or before".
  h.clock.set(new Date(Date.now() - 2_000))
  today = businessDate(h.clock.now())
  orders = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND "companyId" = $3 AND status <> 'CANCELLED' ORDER BY number LIMIT 3`, [T, P1, companyA])).map((row) => row.id)
  expect(orders, 'the seeds give P1 three orders of its own').toHaveLength(3)

  // P1's book: a rider in Milano who paid part (owes), a second rider in "MILANO" (no sale), a shop in Torino who paid nothing, a team
  // paid in full on a past day (no address).
  await ok(browsers.buyer, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion }, 201)
  A.milano = await made(browsers.buyer, 'Bar Rider Milano', 'RIDER')
  A.second = await made(browsers.buyer, 'Bar Rider Second', 'RIDER')
  A.torino = await made(browsers.buyer, 'Bar Shop Torino', 'SHOP')
  A.team = await made(browsers.buyer, 'Bar Team Paid', 'TEAM')
  city.milano = await withAddress(browsers.buyer, A.milano, 'Milano')
  city.second = await withAddress(browsers.buyer, A.second, '  MILANO ')
  city.torino = await withAddress(browsers.buyer, A.torino, 'Torino')
  await sold(A.milano, orders[0]!, 100_000)
  await sold(A.torino, orders[1]!, 50_000)
  await sold(A.team, orders[2]!, 30_000)
  await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${A.milano.id}/payments`, { amount: 40_000, paidOn: today, method: 'CASH' }, 201)
  await ok(browsers.buyer, 'POST', `/portal/brand-book/customers/${A.team.id}/payments`, { full: true, paidOn: PAST_DAY, method: 'BANK_TRANSFER' }, 201)
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('N33 F2 + F5 — the filter bars of the brand’s own book (PR-9)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('F: Your customers keeps kind, owes, an open order and a city; the kind chips count the bar without the kind', async () => {
    const all = await book(browsers.buyer)
    expect(names(all)).toEqual(MINE)
    expect(all.counts.kinds).toEqual({ RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 })

    const riders = await book(browsers.buyer, { f: 'kind:RIDER' })
    expect(names(riders)).toEqual(['Bar Rider Milano', 'Bar Rider Second'])
    // The chip's own field is not asked of its counts: every kind still counts.
    expect(riders.counts.kinds).toEqual({ RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 })

    const owing = await book(browsers.buyer, { f: 'owes:yes' })
    expect(names(owing)).toEqual(['Bar Rider Milano', 'Bar Shop Torino'])
    expect(owing.counts.kinds).toEqual({ RIDER: 1, TEAM: 0, SHOP: 1, COMPANY: 0 })
    expect(names(await book(browsers.buyer, { f: 'kind:RIDER;owes:yes' }))).toEqual(['Bar Rider Milano'])

    // An address's id stands for its city, any spelling ("Milano" and "  MILANO ").
    expect(names(await book(browsers.buyer, { f: `city:${city.milano}` }))).toEqual(['Bar Rider Milano', 'Bar Rider Second'])
    expect(names(await book(browsers.buyer, { f: `city:${city.second}` }))).toEqual(['Bar Rider Milano', 'Bar Rider Second'])
    expect(names(await book(browsers.buyer, { f: `city:${city.torino},${city.milano};kind:SHOP` }))).toEqual(['Bar Shop Torino'])
    expect(names(await book(browsers.buyer, { f: `city:${newId()}` }))).toEqual([])

    // An open order: one of its orders not delivered and not withdrawn (as the views say its life).
    const open = MINE.filter((name) => all.customers.find((row: Json) => row.name === name).orders.some((link: Json) => !['DELIVERED', 'WITHDRAWN'].includes(link.order.life)))
    expect(names(await book(browsers.buyer, { f: 'openOrder:yes' }))).toEqual(open)
    expect(open).not.toContain('Bar Rider Second')

    // The archive is the page's own switch: the bar keeps its rows the same way.
    expect(names(await book(browsers.buyer, { archive: '1', f: 'kind:RIDER' }))).toEqual([])
    // A field the list does not know: 400 in words; a term too long: 400.
    expect((await call(browsers.buyer, 'GET', `/portal/brand-book?f=${q('customer:X')}`)).status).toBe(400)
    expect((await call(browsers.buyer, 'GET', `/portal/brand-book?f=${'x'.repeat(5000)}`)).status).toBe(400)
  })

  it('F2: Payments keeps the paid state, the customer, its order and a payment’s day; chips, tiles and Totals count without the paid state', async () => {
    const every = { customers: 4, NO_SALE: 1, NOT_PAID: 1, PART_PAID: 1, PAID: 1, sold: 180_000, received: 70_000, owed: 110_000, over: 0, owing: 2 }
    expect((await book(browsers.buyer)).counts.pay).toEqual(every)

    const part = await book(browsers.buyer, { f2: 'pay:PART_PAID' })
    expect(names(part)).toEqual(['Bar Rider Milano'])
    expect(part.counts.pay).toEqual(every)
    expect(names(await book(browsers.buyer, { f2: 'pay:NOT_PAID,PAID' }))).toEqual(['Bar Shop Torino', 'Bar Team Paid'])
    // NO_SALE is no chip: never a value of the bar.
    expect((await call(browsers.buyer, 'GET', `/portal/brand-book?f2=${q('pay:NO_SALE')}`)).status).toBe(400)

    const torino = await book(browsers.buyer, { f2: `endCustomer:${A.torino.id}` })
    expect(names(torino)).toEqual(['Bar Shop Torino'])
    expect(torino.counts.pay).toMatchObject({ customers: 1, NOT_PAID: 1, sold: 50_000, owed: 50_000, owing: 1 })
    expect(names(await book(browsers.buyer, { f2: `order:${orders[0]}` }))).toEqual(['Bar Rider Milano'])
    expect(names(await book(browsers.buyer, { f2: `paidOn<=2026-11-30` }))).toEqual(['Bar Team Paid'])
    expect(names(await book(browsers.buyer, { f2: `paidOn>=${today}` }))).toEqual(['Bar Rider Milano'])

    // Both bars at once (one book): riders only, and Part paid among them; the counts under the riders.
    const both = await book(browsers.buyer, { f: 'kind:RIDER', f2: 'pay:PART_PAID' })
    expect(names(both)).toEqual(['Bar Rider Milano'])
    expect(both.counts.pay).toEqual({ customers: 2, NO_SALE: 1, NOT_PAID: 0, PART_PAID: 1, PAID: 0, sold: 100_000, received: 40_000, owed: 60_000, over: 0, owing: 1 })
    expect(both.counts.kinds).toEqual({ RIDER: 1, TEAM: 0, SHOP: 0, COMPANY: 0 })
  })

  it('CHOICES: the brand’s own cities (by one of its addresses), customers and orders (its own number, never the office’s series)', async () => {
    const cities = await choices(browsers.buyer, 'portal.customers', 'city')
    expect(cities.map((choice) => choice.label.trim().toLowerCase())).toEqual(['milano', 'torino'])
    expect([city.milano, city.second]).toContain(cities[0]!.value)
    expect(cities[1]!.value).toBe(city.torino)
    expect((await choices(browsers.buyer, 'portal.customers.2', 'endCustomer')).map((choice) => choice.label)).toEqual(MINE)
    const own = await choices(browsers.buyer, 'portal.customers.2', 'order')
    expect(own.map((choice) => choice.value).sort()).toEqual([...orders].sort())
    expect(JSON.stringify(own)).not.toMatch(/SEED-SO-|SO-\d/)
  })

  it('EXPORT: the file holds the rows of the screen — the same terms, the selected ones under them too', async () => {
    const inFile = (body: string): string[] => MINE.filter((name) => body.includes(name))
    const cases: { readonly f?: string; readonly f2?: string }[] = [{ f: 'kind:RIDER' }, { f: 'owes:yes' }, { f: `city:${city.milano}` }, { f2: 'pay:NOT_PAID,PAID' }, { f: 'kind:RIDER', f2: 'pay:PART_PAID' }]
    for (const terms of cases) {
      const screen = names(await book(browsers.buyer, terms))
      const query = [terms.f ? `f=${q(terms.f)}` : '', terms.f2 ? `f2=${q(terms.f2)}` : ''].filter(Boolean).join('&')
      const file = await call(browsers.buyer, 'GET', `/portal/brand-book/export?payments=1&${query}`)
      expect(file.status, query).toBe(200)
      expect(inFile(String(file.response.body)), query).toEqual(screen)
    }
    // The selected ones, under the term: the shop only.
    const picked = await call(browsers.buyer, 'GET', `/portal/brand-book/export?ids=${A.torino.id},${A.milano.id}&f=${q('owes:yes;kind:SHOP')}`)
    expect(inFile(String(picked.response.body))).toEqual(['Bar Shop Torino'])
    // No term: as before (every customer in use).
    expect(inFile(String((await call(browsers.buyer, 'GET', '/portal/brand-book/export')).response.body))).toEqual(MINE)
    // A term refused is refused before anything is written.
    expect((await call(browsers.buyer, 'GET', `/portal/brand-book/export?f=${q('customer:X')}`)).status).toBe(400)
  })

  it('PREVIEW: an office preview of the brand’s book answers 403 — the read, the bar, its choices and the export', async () => {
    const preview = await previewOfP1()
    expect((await preview.get('/portal/me')).body).toMatchObject({ preview: true })
    for (const url of [
      '/portal/brand-book',
      `/portal/brand-book?f=${q('kind:RIDER')}`,
      `/portal/brand-book?f2=${q('pay:PAID')}`,
      '/portal/list-filters/portal.customers/city',
      '/portal/list-filters/portal.customers.2/endCustomer',
      `/portal/brand-book/export?f=${q('kind:RIDER')}`,
    ])
      expect((await call(preview, 'GET', url)).status, url).toBe(403)
    // The viewer holds no book right: neither its bar.
    expect((await call(browsers.viewer, 'GET', '/portal/list-filters/portal.customers/city')).status).toBe(403)
  })

  it('WALLS: brand B finds nothing of A’s — its ids, its cities, its choices', async () => {
    await ok(browsers.other, 'POST', '/portal/brand-book/agreement', { textVersion: BOOK_AGREEMENT.textVersion }, 201)
    const own = await made(browsers.other, 'Brand B Rider', 'RIDER')
    const ownCity = await withAddress(browsers.other, own, 'Milano')
    expect(names(await book(browsers.other, { f: 'kind:RIDER' }))).toEqual(['Brand B Rider'])
    // A's address id names no city of B's book, though B has a customer in Milano too.
    expect(names(await book(browsers.other, { f: `city:${city.milano}` }))).toEqual([])
    expect(names(await book(browsers.other, { f: `city:${ownCity}` }))).toEqual(['Brand B Rider'])
    expect(names(await book(browsers.other, { f2: `endCustomer:${A.milano.id}` }))).toEqual([])
    expect(names(await book(browsers.other, { f2: `order:${orders[0]}` }))).toEqual([])
    const theirs = JSON.stringify([
      await choices(browsers.other, 'portal.customers', 'city'),
      await choices(browsers.other, 'portal.customers.2', 'endCustomer'),
      await choices(browsers.other, 'portal.customers.2', 'order'),
    ])
    expect(theirs).toContain('Brand B Rider')
    for (const secret of [...MINE, A.milano.id, A.torino.id, city.milano, city.torino, ...orders]) expect(theirs).not.toContain(secret)
    // A's book is as it was.
    expect(names(await book(browsers.buyer, { f: 'kind:RIDER' }))).toEqual(['Bar Rider Milano', 'Bar Rider Second'])
  })

  it('WALLS: no money without the price grain — every money field 403 (its choices too), no counts.pay, no money value; no city without the details', async () => {
    const designer = browsers.designer
    for (const url of [
      `/portal/brand-book?f=${q('owes:yes')}`,
      `/portal/brand-book?f2=${q('pay:PAID')}`,
      `/portal/brand-book?f2=${q(`endCustomer:${A.milano.id}`)}`,
      `/portal/brand-book?f2=${q('paidOn<=2026-11-30')}`,
      '/portal/list-filters/portal.customers.2/endCustomer',
      '/portal/list-filters/portal.customers.2/order',
      `/portal/brand-book/export?f=${q('owes:yes')}`,
    ])
      expect((await call(designer, 'GET', url)).status, url).toBe(403)
    // The fields of no money work: kind and an open order.
    const riders = await book(designer, { f: 'kind:RIDER' })
    expect(names(riders)).toEqual(['Bar Rider Milano', 'Bar Rider Second'])
    expect(riders.counts).toEqual({ kinds: { RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 } })
    expect(JSON.stringify(await book(designer))).not.toMatch(/"sold"|"received"|"owed"|"saleAmount"|"payments"|"pay"/)
    // N22: who does not see the contact details reads no city and finds nothing by one.
    expect(await choices(designer, 'portal.customers', 'city')).toEqual([])
    expect(names(await book(designer, { f: `city:${city.milano}` }))).toEqual([])
  })
})
