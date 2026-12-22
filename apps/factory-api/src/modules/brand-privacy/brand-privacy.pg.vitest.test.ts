import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { HIDDEN_ADDRESS, PRIVACY_WORDS } from '@nexus/factory-domain/brand-privacy/rules'
import { MONEY_WORDS } from '@nexus/factory-domain/sales/portal-orders/money'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedPortalSales, type PortalSalesSeed } from '../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedShipping } from '../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'

/**
 * N22 (owner round 2026-12-17, session 6): what a designer sees of a brand's private things, through the real app and the real sign-ins,
 * on the factory-db seeds up to shipping and the customer portal. P1 (the seeded customer SEED-C1: its orders, its Sent request, a
 * shipment that left): its Admin, Buyer and Designer; another customer's Admin; the factory's Owner and its Designer, who follows
 * SEED-SO-0002. The addresses asserted are planted with the database's rules off. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/brand-privacy/brand-privacy`.
 *
 *   SWITCHES   the Admin shares and stops; the Buyer and the Designer read and may not; another brand's order is not found; a repeat makes
 *              no second row; a late version and a second stop are refused; the order's log names the thing, never its value
 *   DESIGNER   an order, its shipments, its papers, a Sent order, the address book and the company page without one address; no price
 *   ONE ORDER  a share on one order opens that order only, in both its forms; stopped: hidden again; the list keeps its prices hidden
 *   FACTORY    the factory's Designer: the order, its lines and the customer without an address, an e-mail or a phone; the same shares
 *              open them; the Owner sees all; the factory can make no share
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
let portal: PortalSalesSeed
const NS = 's6-brand-privacy-api'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
/** In every planted address, and in no other text. */
const SECRET = 'Via Riservata'

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

const people = { admin: 'ada.admin@brand-privacy.example.com', buyer: 'bea.buyer@brand-privacy.example.com', designer: 'dino.designer@brand-privacy.example.com', other: 'olga.admin@brand-privacy-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
let owner: Browser
let factoryDesigner: Browser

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

async function officePerson(email: string, role: string): Promise<{ browser: Browser; id: string }> {
  const user = await addUser(h, tenant, { email, role })
  const browser = new Browser(h.app)
  expect((await browser.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, browser)
  return { browser, id: user.id }
}

async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await h.db.admin.query(row.sql, row.values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const call = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' || method === 'DELETE' ? undefined : (body ?? {}))
async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await call(browser, 'GET', url)
  expect(answer.status, `GET ${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}
const text = (value: unknown): string => JSON.stringify(value)

async function share(what: string, order?: { readonly recordType: string; readonly recordId: string }): Promise<Json> {
  const answer = await call(browsers.admin, 'POST', '/portal/designer-shares', { what, ...order })
  expect(answer.status, text(answer.body)).toBe(201)
  const found = [...(answer.body.onOrder as Json[]), ...(answer.body.always as Json[])].find((row) => row.what === what && (row.order === null) === (order === undefined))
  expect(found, text(answer.body)).toBeTruthy()
  return found!
}
async function stop(row: Json): Promise<void> {
  const answer = await call(browsers.admin, 'POST', `/portal/designer-shares/${row.id}/end`, { version: row.version })
  expect(answer.status, text(answer.body)).toBe(200)
}

let so1 = ''
let so2 = ''
const onOrder = (recordId: string) => ({ recordType: 'SalesOrder', recordId })
const address = (number: number) => JSON.stringify({ name: 'Seed Racing workshop', line1: `${SECRET} ${number}`, postalCode: '00000', city: 'Seedville', province: 'MI', country: 'IT' })

beforeAll(async () => {
  h = await startHarness('s6_brand_privacy')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  portal = await seedPortalSales({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal-s6', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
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
  so1 = portal.orders.so1
  so2 = portal.orders.so2
  await planted([
    { sql: `UPDATE "SalesOrder" SET "shipTo" = $2::jsonb, "billTo" = $2::jsonb WHERE id = $1`, values: [so1, address(1)] },
    { sql: `UPDATE "SalesOrder" SET "shipTo" = $2::jsonb, "billTo" = $2::jsonb WHERE id = $1`, values: [so2, address(2)] },
    { sql: `UPDATE "SalesOrderLine" SET "shipTo" = $2::jsonb WHERE id = (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1)`, values: [so2, address(3)] },
    { sql: `UPDATE "PartyAddress" SET line1 = $2 WHERE "partyId" = $1`, values: [P1, `${SECRET} 4`] },
  ])
  await partnerPerson(people.admin, P1, ['customer-admin'])
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.other, world.partyId, ['customer-admin'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  const ownerPerson = await officePerson('otto.owner@brand-privacy.example.com', 'owner')
  owner = ownerPerson.browser
  const designer = await officePerson('dana.designer@brand-privacy.example.com', 'designer')
  factoryDesigner = designer.browser
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: ownerPerson.id }, (client) =>
    client.recordFollower.create({ data: { id: newId(), recordType: 'SalesOrder', recordId: so2, userId: designer.id, reason: 'ADDED', createdById: ownerPerson.id }, select: { id: true } }),
  )
  // Each sign-in moved the harness clock on; the database refuses times ahead of its own (brand-book.pg's F1).
  h.clock.set(new Date(Date.now() - 2_000))
}, 600_000)

beforeEach(() => {
  freshGuard(h)
  h.clock.advance(1)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('SWITCHES: the brand\'s Admin decides', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('everyone of the brand reads them; only its Admin shares and stops', async () => {
    expect(await ok(browsers.admin, '/portal/designer-shares')).toEqual({ mayManage: true, always: [], onOrder: [], history: [] })
    for (const who of ['buyer', 'designer'] as const) {
      expect(await ok(browsers[who], '/portal/designer-shares'), who).toMatchObject({ mayManage: false, always: [] })
      expect((await call(browsers[who], 'POST', '/portal/designer-shares', { what: 'PRICE' })).status, who).toBe(403)
    }
    expect((await call(owner, 'POST', '/portal/designer-shares', { what: 'PRICE' })).status).toBeGreaterThanOrEqual(401)
    expect(await admin('SELECT id FROM "DesignerShare"')).toEqual([])
  })

  it('a repeat makes no second row; a stop is once; the history keeps who and when', async () => {
    const first = await share('ADDRESS')
    const again = await share('ADDRESS')
    expect(again.id).toBe(first.id)
    expect(first).toMatchObject({ what: 'ADDRESS', order: null, sharedByName: 'ada.admin', endedAt: null, version: 1 })
    expect((await call(browsers.buyer, 'POST', `/portal/designer-shares/${first.id}/end`, { version: 1 })).status).toBe(403)
    expect((await call(browsers.admin, 'POST', `/portal/designer-shares/${first.id}/end`, { version: 7 })).status).toBe(409)
    await stop(first)
    const late = await call(browsers.admin, 'POST', `/portal/designer-shares/${first.id}/end`, { version: 2 })
    expect(late.status).toBe(409)
    expect(late.body.error.message).toBe(PRIVACY_WORDS.alreadyEnded.en)
    const read = await ok(browsers.designer, '/portal/designer-shares')
    expect(read.always).toEqual([])
    expect(read.history[0]).toMatchObject({ id: first.id, sharedByName: 'ada.admin', endedByName: 'ada.admin', endedAt: expect.any(String) })
  })

  it('two presses at once: both answered as shared, one row', async () => {
    const [one, two] = await Promise.all([call(browsers.admin, 'POST', '/portal/designer-shares', { what: 'END_CUSTOMER' }), call(browsers.admin, 'POST', '/portal/designer-shares', { what: 'END_CUSTOMER' })])
    expect([one.status, two.status], text([one.body, two.body])).toEqual([201, 201])
    const open = await admin<{ id: string }>(`SELECT id FROM "DesignerShare" WHERE what = 'END_CUSTOMER' AND "endedAt" IS NULL AND "recordId" IS NULL`)
    expect(open).toHaveLength(1)
    expect(one.body.always.map((row: Json) => row.id)).toEqual(two.body.always.map((row: Json) => row.id))
    await stop((one.body.always as Json[]).find((row) => row.what === 'END_CUSTOMER')!)
  })

  it('another brand reads none, stops none and shares no order of this one', async () => {
    const mine = await share('PRICE', onOrder(so1))
    expect((await ok(browsers.other, '/portal/designer-shares')).history).toEqual([])
    expect((await call(browsers.other, 'POST', `/portal/designer-shares/${mine.id}/end`, { version: 1 })).status).toBe(404)
    const taken = await call(browsers.other, 'POST', '/portal/designer-shares', { what: 'PRICE', ...onOrder(so1) })
    expect(taken.status).toBe(404)
    expect(taken.body.error.message).toBe(PRIVACY_WORDS.orderNotFound.en)
    expect((await call(browsers.admin, 'POST', '/portal/designer-shares', { what: 'PRICE', recordType: 'SalesOrder' })).status).toBe(400)
    await stop(mine)
  })

  it('the order\'s log says what was shared and stopped, never an address or a price', async () => {
    const row = await share('ADDRESS', onOrder(so1))
    await stop(row)
    const log = await ok(browsers.buyer, `/portal/sales-orders/${so1}/log?limit=100`)
    expect(text(log)).toContain('"kind":"PRIVATE"')
    expect(text(log)).not.toContain(SECRET)
    expect((await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action LIKE 'brandPrivacy.%' ORDER BY at`, [so1])).map((entry) => entry.action)).toEqual(expect.arrayContaining(['brandPrivacy.share', 'brandPrivacy.stop']))
  })
})

describe('DESIGNER: the brand\'s designer without a share', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('an order: the marker for its address, no address on a line, no price; the Buyer reads all', async () => {
    const buyer = await ok(browsers.buyer, `/portal/sales-orders/${so2}`)
    expect(buyer.order.shipTo).toMatchObject({ line1: `${SECRET} 2` })
    expect(text(buyer.lines)).toContain(`${SECRET} 3`)
    const designer = await ok(browsers.designer, `/portal/sales-orders/${so2}`)
    expect(designer.order.shipTo).toEqual(HIDDEN_ADDRESS)
    expect(text(designer)).not.toContain(SECRET)
    expect(designer.seesPrices).toBe(false)
    expect(designer.order).not.toHaveProperty('netAmount')
    expect(designer.lines).toHaveLength(buyer.lines.length)
    const money = await call(browsers.designer, 'GET', `/portal/sales-orders/${so2}/money`)
    expect(money.status).toBe(403)
    expect(money.body.error.message).toBe(MONEY_WORDS.NO_PRICES.en)
  })

  it('its shipments: the steps and the pieces, no paper and no place; a paper\'s id opens nothing', async () => {
    const buyer = await ok(browsers.buyer, `/portal/sales-orders/${so2}/shipments`)
    const designer = await ok(browsers.designer, `/portal/sales-orders/${so2}/shipments`)
    expect(designer.shipments).toHaveLength(buyer.shipments.length)
    expect(designer.shipments.length).toBeGreaterThan(0)
    for (const shipment of designer.shipments as Json[]) {
      expect(shipment.papers).toEqual([])
      expect((shipment.events as Json[]).every((event) => event.location === null && event.description === null)).toBe(true)
    }
    for (const paper of (buyer.shipments as Json[]).flatMap((shipment) => shipment.papers as Json[])) {
      expect((await call(browsers.designer, 'GET', `/files/${paper.fileId}`)).status).toBe(404)
    }
    const link = await call(browsers.designer, 'POST', `/portal/sales-orders/${so2}/shipments/${designer.shipments[0].id}/tracking-link`)
    expect(link.status).toBe(403)
    expect(link.body.error.message).toBe(PRIVACY_WORDS.addressHidden.en)
  })

  it('a Sent order, the address book and the company page say "hidden", not "none"', async () => {
    const sent = `/portal/order-requests/${portal.requests.sent}`
    const buyer = await ok(browsers.buyer, sent)
    expect(buyer.addresses.length).toBeGreaterThan(0)
    expect(buyer).not.toHaveProperty('addressesHidden')
    const designer = await ok(browsers.designer, sent)
    expect(designer).toMatchObject({ addresses: [], addressesHidden: true, seesPrices: false })
    expect(designer.request.shipToAddressId).toBeNull()
    expect(text(designer)).not.toContain(SECRET)
    expect(text(await ok(browsers.buyer, '/portal/addresses'))).toContain(SECRET)
    expect(await ok(browsers.designer, '/portal/addresses')).toEqual({ addresses: [], canManage: false, hidden: true })
    expect(text(await ok(browsers.designer, '/portal/company'))).not.toContain(SECRET)
  })
})

describe('ONE ORDER: what a share opens', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the addresses of one order: that order and its Sent form, no other; stopped: hidden again', async () => {
    const row = await share('ADDRESS', onOrder(so2))
    expect((await ok(browsers.designer, `/portal/sales-orders/${so2}`)).order.shipTo).toMatchObject({ line1: `${SECRET} 2` })
    expect((await ok(browsers.designer, `/portal/sales-orders/${so1}`)).order.shipTo).toEqual(HIDDEN_ADDRESS)
    // SEED-SO-0002 came from the accepted request: one order in two records.
    expect(await ok(browsers.designer, `/portal/order-requests/${portal.requests.accepted}`)).not.toHaveProperty('addressesHidden')
    const shipments = (await ok(browsers.designer, `/portal/sales-orders/${so2}/shipments`)).shipments as Json[]
    for (const paper of shipments.flatMap((shipment) => shipment.papers as Json[])) expect((await call(browsers.designer, 'GET', `/files/${paper.fileId}`)).status).toBe(200)
    expect(await ok(browsers.designer, '/portal/addresses')).toMatchObject({ hidden: true })
    // Addresses are no prices.
    expect((await ok(browsers.designer, `/portal/sales-orders/${so2}`)).seesPrices).toBe(false)
    await stop(row)
    expect((await ok(browsers.designer, `/portal/sales-orders/${so2}`)).order.shipTo).toEqual(HIDDEN_ADDRESS)
  })

  it('the prices of one order: its page and its money; never the list, another order or a write', async () => {
    const buyer = await ok(browsers.buyer, `/portal/sales-orders/${so2}`)
    const row = await share('PRICE', onOrder(so2))
    const designer = await ok(browsers.designer, `/portal/sales-orders/${so2}`)
    expect(designer.seesPrices).toBe(true)
    expect(designer.order.netAmount).toBe(buyer.order.netAmount)
    expect(designer.lines[0].unitPrice).toBe(buyer.lines[0].unitPrice)
    expect(designer.order.shipTo).toEqual(HIDDEN_ADDRESS)
    expect((await call(browsers.designer, 'GET', `/portal/sales-orders/${so2}/money`)).status).toBe(200)
    expect((await ok(browsers.designer, `/portal/sales-orders/${so1}`)).order).not.toHaveProperty('netAmount')
    expect((await call(browsers.designer, 'GET', `/portal/sales-orders/${so1}/money`)).status).toBe(403)
    const list = await ok(browsers.designer, '/portal/sales-orders')
    expect((list.items as Json[]).every((item) => !('netAmount' in item))).toBe(true)
    await stop(row)
    expect((await ok(browsers.designer, `/portal/sales-orders/${so2}`)).order).not.toHaveProperty('netAmount')
  })

  it('"always" opens every order and the address book', async () => {
    const row = await share('ADDRESS')
    for (const id of [so1, so2]) expect((await ok(browsers.designer, `/portal/sales-orders/${id}`)).order.shipTo).toMatchObject({ line1: expect.stringContaining(SECRET) })
    expect((await ok(browsers.designer, '/portal/addresses')).addresses.length).toBeGreaterThan(0)
    expect(text(await ok(browsers.designer, '/portal/company'))).toContain(SECRET)
    await stop(row)
    expect(await ok(browsers.designer, '/portal/addresses')).toMatchObject({ addresses: [], hidden: true })
  })
})

describe('FACTORY: the factory\'s own designer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the order they are on: no address on it or on a line; the Owner reads all', async () => {
    const full = await ok(owner, `/sales/orders/${so2}`)
    expect(text(full)).toContain(`${SECRET} 2`)
    const seen = await ok(factoryDesigner, `/sales/orders/${so2}`)
    expect(text(seen)).not.toContain(SECRET)
    expect(text(seen)).toContain('"hidden":true')
    // Not on it: not theirs to read at all.
    expect((await call(factoryDesigner, 'GET', `/sales/orders/${so1}`)).status).toBeGreaterThanOrEqual(403)
  })

  it('the customer: its people by name, no e-mail, phone or address; nothing the factory does opens it', async () => {
    const full = await ok(owner, `/parties/${P1}`)
    expect(text(full)).toContain(SECRET)
    const seen = await ok(factoryDesigner, `/parties/${P1}`)
    expect(text(seen)).not.toContain(SECRET)
    expect(text(seen)).toContain('"detailsHidden":true')
    const party = seen.party as Json
    expect((party.contacts as Json[]).every((contact) => contact.email === null && contact.phone === null)).toBe(true)
    expect(party.addresses).toEqual([])
  })

  it('the brand\'s share on the order opens it for the factory\'s designer too; stopped: hidden again', async () => {
    const row = await share('ADDRESS', onOrder(so2))
    expect(text(await ok(factoryDesigner, `/sales/orders/${so2}`))).toContain(`${SECRET} 2`)
    expect(text(await ok(factoryDesigner, `/parties/${P1}`))).not.toContain(SECRET)
    await stop(row)
    // Addresses shared with designers always: the address opens, a person of the customer never does (the designer's wall).
    const always = await share('ADDRESS')
    const party = (await ok(factoryDesigner, `/parties/${P1}`)).party as Json
    expect((party.addresses as Json[]).length).toBeGreaterThan(0)
    expect((party.contacts as Json[]).every((contact) => contact.email === null && contact.phone === null)).toBe(true)
    for (const address of party.addresses as Json[]) for (const field of ['contactName', 'phone', 'email', 'deliveryNotes']) expect(address[field] ?? null, field).toBeNull()
    await stop(always)
    expect(text(await ok(factoryDesigner, `/sales/orders/${so2}`))).not.toContain(SECRET)
    // A price share opens no price in the office: the factory's designer sees none by role.
    const price = await share('PRICE', onOrder(so2))
    expect(text(await ok(factoryDesigner, `/sales/orders/${so2}`))).not.toContain('"netAmount"')
    await stop(price)
  })
})
