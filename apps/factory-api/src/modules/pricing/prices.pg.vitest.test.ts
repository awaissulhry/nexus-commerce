import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedCompliance } from '../../../../../packages/factory-db/seed/compliance'
import { seed as seedCosting } from '../../../../../packages/factory-db/seed/costing'
import { seed as seedPricing } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { PRICES_WRITE_WORDS } from './prices-writes'
import { defaultStepId } from './sheet'
import { priceHoldsInvoice } from '../sales/order-price/may-invoice'

/**
 * owr-s4-2 steps 2.3–2.4 on the local stack, through the real app, the real office sign-in (the Owner, two-factor) and the real portal
 * sign-in: the two Prices reads, the ONE "not equal" count and the Prices sheet's writes. P1 (SEED-C1, company A "SCA") gets THIS
 * year's agreed price for SEED-JKT-01 in Cowhide at 1 – 50 pieces, typed by the Owner (500, an OFFER, then 490); its Buyer keeps a
 * DRAFT with a jacket line in Cowhide (the leather put in place, guards off: no portal screen picks it yet) and a SENT request (sent
 * by hand, guards off: its address and dates are not the point here); the Owner types two manual orders (JKT-01 BLK at P1's list,
 * and one in Cowhide at the agreed price). Customer B = the portal world's other customer.
 *
 *   a DRAFT and a SENT request show the agreed price live (500 → 490 after a reprice; never `unitPriceShown`), with its source, the
 *   agreed price and its step · ≠ and diff in Decimal (own − factory per piece; the order's diff over its pieces) · the KPIs and the
 *   tab counts · the ONE red count at both doors equals the read's · take the factory price: one DRAFT line, many ORDER lines (n back)
 *   · D6: the customer's own price on a SENT line saves, the factory price and totals stay; a stale version 409; a draft refused here
 *   (its own path) · the office's price on an ORDER line: HAND, audited, an amendment; a stale `factory.version` 409; "Back to the
 *   agreed price": AGREED with the live agreed price; a line with none: 409 · owb-of-wf4 (was: a DRAFT / SENT line typed by the office:
 *   409): the office types our price on a DRAFT and a SENT line (HAND, the live price behind it, the customer reads it; Back: the live
 *   price again) · a reprice never moves a confirmed line · customer B never sees A's orders (its count 0) · owr-s4-16: a SENT
 *   request's portal row carries the customer's own `yourNumber` ("Your order n"), never its office number; a draft none (D7); the
 *   office keeps its own number; B reads only its own numbers.
 *
 * Every name, number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/prices`. Written, not run
 * (Owner rule: checks at the end).
 */

let h: Harness
let world: PortalWorld
let seeded: AgreedPricesSeed
let owner: Browser
const NS = 'owr-s4-2-prices'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const JKT01 = seedUuid(NS, 'product:style:JKT-01')
const JKT01_BLK = seedUuid(NS, 'product:colourway:JKT-01:BLK')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const TODAY = businessDate(new Date())
const Y0 = Number.parseInt(TODAY.slice(0, 4), 10)
const PROMISE = addDays(TODAY, 40)

type Json = Record<string, any>
type Method = 'GET' | 'PUT' | 'POST'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}

const EMAILS = { buyer: 'bea.buyer@owr-s4-2-prices.example', beta: 'bob.buyer@owr-s4-2-prices-beta.example' } as const
type Portal = keyof typeof EMAILS
const portal = {} as Record<Portal, Browser>
let serial = 0

const send = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), method === 'GET' ? undefined : { headers: { 'idempotency-key': `owr-s4-2-prices-${++serial}` } })
async function ok(browser: Browser, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function no(browser: Browser, method: Method, url: string, body: unknown, status: number): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return (answer.body as Json).error ?? {}
}

async function partnerPerson(email: string, partyId: string, roleKeys: readonly string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
}

/** Changes the orders of every customer, and sees prices of the OTHER customer alone. */
async function pricesOfAnother(email: string): Promise<Browser> {
  const user = await addUser(h, TENANT, { email })
  const [without, sales] = [newId(), (await admin<{ id: string }>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'sales'`, [T]))[0]!.id]
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains, "updatedAt") SELECT $1, "tenantId", 'custom.orders-no-prices', 'Made-up: orders, no prices', permissions, '{}', now() FROM "Role" WHERE id = $2`, [without, sales])
  for (const [role, parties] of [[without, null], [sales, [world.partyId]]] as const) await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, true, COALESCE($5::uuid[], '{}'), now() - interval '1 day')`, [newId(), T, user.id, role, parties])
  const browser = new Browser(h.app)
  expect((await browser.signIn(NS, user.email, user.password)).status).toBe(200)
  return browser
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

let sizes: string[]
const grid = (pieces: number) => [{ size: sizes[0]!, quantity: pieces }]
const cowAt1 = () => ({ partyId: P1, year: Y0, ref: { styleId: JKT01, materialValueId: seeded.leather.cow }, stepId: defaultStepId(P1, Y0, 1) })
const orderOf = (read: Json, id: string): Json => read.orders.find((order: Json) => order.id === id)
const lineOf = (read: Json, orderId: string, lineId: string): Json => orderOf(read, orderId).lines.find((line: Json) => line.lineId === lineId)

let draft: { id: string; lineId: string }
let sent: { id: string; lineId: string }
let listOrder: { id: string; lineIds: string[] }
let cowOrder: { id: string; lineId: string }

/** A Buyer's draft with one jacket line (BLK, `pieces`), its leather Cowhide put in place (guards off). */
async function cowDraft(pieces: number): Promise<{ id: string; lineId: string }> {
  const made = await ok(portal.buyer, 'POST', '/portal/order-requests', {}, 201)
  const added = await ok(portal.buyer, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(pieces) }] })
  const lineId = added.request.lines[0].id as string
  await force(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1 WHERE id = $2`, [seeded.leather.cow, lineId])
  return { id: made.request.id, lineId }
}

beforeAll(async () => {
  h = await startHarness('owr_s4_2_prices')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedCompliance({ db: h.database, namespace: NS })
  await seedCosting({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  seeded = await seedAgreedPrices({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-owr-s4-2-prices', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    // F1 (end run 1): the portal is switched ON whether or not a row is there already — with a row left off, every portal call of this
    // file answered 403 access/PORTAL_OFF in the setup and no case ran.
    await client.portalSettings.upsert({ where: { id: P1 }, create: { id: P1, partyId: P1, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, TENANT)
  freshGuard(h)
  await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [JKT01])
  sizes = (await admin<{ size: string }>(`SELECT DISTINCT size FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2 AND status = 'ACTIVE' ORDER BY size`, [JKT01, JKT01_BLK])).map((row) => row.size)
  const user = await addUser(h, TENANT, { email: 'olga.owner@owr-s4-2-prices.example', role: 'owner' })
  owner = new Browser(h.app)
  expect((await owner.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, owner)
  await partnerPerson(EMAILS.buyer, P1, ['customer-buyer'])
  await partnerPerson(EMAILS.beta, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(EMAILS) as Portal[]) portal[key] = await signedIn(EMAILS[key])
  h.clock.set(new Date(Date.now() - 2_000))

  // THIS year's agreed price of the jacket in Cowhide at 1 – 50 pieces: the Owner's offer (the first write stores the three steps).
  await ok(owner, 'PUT', '/pricing/agreed/cells', { ...cowAt1(), price: '500', version: null })
  draft = await cowDraft(4)
  sent = await cowDraft(6)
  await force(`UPDATE "PortalOrderRequest" SET status = 'SENT', number = 'PR-OWR-0001', "sentAt" = now(), version = version + 1 WHERE id = $1`, [sent.id])
  // Two manual orders: the jacket in BLK at P1's list (no leather), and one in Cowhide at the agreed price (Confirm takes it).
  const plain = (await ok(owner, 'POST', '/sales/orders/manual', { companyId: companyA, partyId: P1, customerRef: 'PO-OWR-1', promiseDate: PROMISE, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(3) }, { styleId: JKT01, colourwayId: JKT01_BLK, sizes: [{ size: sizes[1] ?? sizes[0]!, quantity: 2 }] }] }, 201)).order
  listOrder = { id: plain.id, lineIds: (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [plain.id])).map((row) => row.id) }
  const agreed = (await ok(owner, 'POST', '/sales/orders/manual', { companyId: companyA, partyId: P1, customerRef: 'PO-OWR-2', promiseDate: PROMISE, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(2), options: [{ valueId: seeded.leather.cow }] }] }, 201)).order
  cowOrder = { id: agreed.id, lineId: (await admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [agreed.id]))[0]!.id }
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('the two Prices reads (owr-s4-2 step 2.3)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a DRAFT and a SENT request show the agreed price live, with its source, the agreed price and its step; own price none', async () => {
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    expect(read.currency).toBe('EUR')
    for (const request of [draft, sent]) {
      const line = lineOf(read, request.id, request.lineId)
      expect(line.factory).toEqual({ price: '500', total: expect.any(String), source: 'OFFER', agreed: '500', step: '1 – 50', version: null })
      expect(line.own).toMatchObject({ price: null, total: null, editable: true, why: null })
      expect([line.equal, line.diff, line.material]).toEqual([null, null, 'Cowhide'])
    }
    expect(orderOf(read, draft.id)).toMatchObject({ kind: 'DRAFT', life: 'DRAFT' })
    // owr-s4-10 (moved pin, it was 'PR-OWR-0001'): the portal never reads the company's series — a request has no number there.
    expect(orderOf(read, sent.id)).toMatchObject({ kind: 'SENT', life: 'SENT', number: '' })
    expect(lineOf(read, draft.id, draft.lineId).factory.total).toBe('2000')
  })

  it('a reprice reaches the DRAFT and the SENT request at once (never `unitPriceShown`) and never a confirmed line', async () => {
    const before = await admin<Json>(`SELECT id, "unitPrice"::text, "priceSource"::text, "agreedUnitPrice"::text, version FROM "SalesOrderLine" WHERE "partyId" = $1 ORDER BY id`, [P1])
    const shown = await admin<Json>(`SELECT id, "unitPriceShown"::text FROM "PortalOrderRequestLine" WHERE id = ANY($1::uuid[]) ORDER BY id`, [[draft.lineId, sent.lineId]])
    const stored = await admin<{ version: number }>(`SELECT version FROM "AgreedPrice" WHERE "partyId" = $1 AND year = $2 AND "stepId" = $3`, [P1, Y0, defaultStepId(P1, Y0, 1)])
    await ok(owner, 'PUT', '/pricing/agreed/cells', { ...cowAt1(), price: '490', version: stored[0]!.version })
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    expect(lineOf(read, draft.id, draft.lineId).factory.price).toBe('490')
    expect(lineOf(read, sent.id, sent.lineId).factory.price).toBe('490')
    expect(await admin<Json>(`SELECT id, "unitPrice"::text, "priceSource"::text, "agreedUnitPrice"::text, version FROM "SalesOrderLine" WHERE "partyId" = $1 ORDER BY id`, [P1])).toEqual(before)
    expect(await admin<Json>(`SELECT id, "unitPriceShown"::text FROM "PortalOrderRequestLine" WHERE id = ANY($1::uuid[]) ORDER BY id`, [[draft.lineId, sent.lineId]])).toEqual(shown)
  })

  it('≠ and diff in Decimal: own − factory per piece, the order\'s diff over its pieces; the KPIs, the tabs, the ONE red count at both doors', async () => {
    // The customer's own price on the draft through the draft's own path (its line write): 520 against the factory's 490.
    const current = await admin<{ version: number }>(`SELECT version FROM "PortalOrderRequest" WHERE id = $1`, [draft.id])
    await ok(portal.buyer, 'PUT', `/portal/order-requests/${draft.id}/lines/${draft.lineId}`, { version: current[0]!.version, brandUnitPrice: '520' })
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    const line = lineOf(read, draft.id, draft.lineId)
    expect([line.equal, line.diff, line.own.price, line.own.total]).toEqual(['NOT_EQUAL', '30', '520', '2080'])
    expect(orderOf(read, draft.id).totals).toMatchObject({ pieces: 4, own: '2080', factory: '1960', compared: 1, unequal: 1, open: 0, diff: '120' })
    expect(read.kpis.notEqual).toBeGreaterThanOrEqual(1)
    const neq = await ok(portal.buyer, 'GET', '/portal/pricing/prices?tab=neq')
    expect(neq.orders.map((order: Json) => order.id)).toContain(draft.id)
    expect(neq.orders.every((order: Json) => order.totals.unequal > 0)).toBe(true)
    expect(read.tabs.all).toBe(read.orders.length)
    expect(read.tabs.neq).toBe(neq.orders.length)
    // The ONE count: the same number at both doors, equal to the read's KPI.
    expect((await ok(portal.buyer, 'GET', '/portal/pricing/prices/not-equal')).notEqual).toBe(read.kpis.notEqual)
    expect((await ok(owner, 'GET', `/pricing/prices/not-equal?partyId=${P1}`)).notEqual).toBe(read.kpis.notEqual)
    const office = await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`)
    expect(office.kpis.notEqual).toBe(read.kpis.notEqual)
    // The office never types the customer's own price.
    expect(lineOf(office, draft.id, draft.lineId).own).toMatchObject({ editable: false, why: expect.any(String) })
    // The search narrows by product, number or customer.
    expect((await ok(portal.buyer, 'GET', '/portal/pricing/prices?q=PR-OWR-0001')).orders.map((order: Json) => order.id)).toEqual([sent.id])
  })

  it('owr-s4-10 (B-TH-303): the portal names an order by the customer\'s own count, never the office\'s series; the office keeps its numbers; the search still finds both', async () => {
    const [row] = await admin<{ number: string; seq: number | null }>(`SELECT number, "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1`, [listOrder.id])
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    const words: string = orderOf(read, listOrder.id).number
    if (row!.seq === null) expect(words).toBe('')
    else expect(words.endsWith(` ${row!.seq}`) && !words.includes(row!.number)).toBe(true)
    expect(JSON.stringify(read)).not.toContain(row!.number)
    expect(JSON.stringify(read)).not.toContain('PR-OWR-0001')
    const office = await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`)
    expect(orderOf(office, listOrder.id).number).toBe(row!.number)
    expect(orderOf(office, sent.id).number).toBe('PR-OWR-0001')
    expect((await ok(portal.buyer, 'GET', `/portal/pricing/prices?q=${encodeURIComponent(row!.number)}`)).orders.map((order: Json) => order.id)).toEqual([listOrder.id])
  })

  it('N33: the filter bar of the office: customer, order, state, day and product before the newest are taken; the prices with the tabs; the choices', async () => {
    const found = async (f: string, rest = '') => (await ok(owner, 'GET', `/pricing/prices?f=${encodeURIComponent(f)}${rest}`)).orders.map((order: Json) => order.id).sort()
    const all = [draft.id, sent.id, listOrder.id, cowOrder.id].sort()
    expect(await found(`customer:${P1}`)).toEqual(expect.arrayContaining(all))
    expect(await found(`customer:${world.partyId}`)).toEqual([])
    expect(await found(`customer:${P1};state:DRAFT,SENT`)).toEqual([draft.id, sent.id].sort())
    // a draft and a sent order are no order yet: neither a number nor a day of the order
    expect(await found(`order:${listOrder.id}`)).toEqual([listOrder.id])
    const orders = await found(`customer:${P1};ordered>=2000-01-01`)
    expect(orders).toEqual(expect.arrayContaining([listOrder.id, cowOrder.id]))
    expect(orders).not.toContain(draft.id)
    expect(await found(`customer:${P1};product:${JKT01}`)).toEqual(expect.arrayContaining(all))
    expect(await found(`customer:${P1};product:${newId()}`)).toEqual([])
    // the draft's own price is not equal; nobody typed one on the sent one: the tabs count under the bar, without the bar's own prices
    const read = await ok(owner, 'GET', `/pricing/prices?f=${encodeURIComponent(`customer:${P1};state:DRAFT,SENT;price:neq,eq`)}`)
    expect(read.orders.map((order: Json) => order.id)).toEqual([draft.id])
    expect(read.tabs).toEqual({ all: 2, neq: 1, open: 1, eq: 0 })
    expect(read.cut).toBe(false)
    const choices = async (field: string) => (await ok(owner, 'GET', `/list-filters/finance.prices/${field}`)).choices.map((choice: Json) => choice.value)
    expect(await choices('customer')).toContain(P1)
    expect(await choices('order')).toEqual(expect.arrayContaining([listOrder.id, cowOrder.id]))
    expect(await choices('product')).toContain(JKT01)
  })

  it('customer B never sees customer A\'s orders: its read and its count hold none', async () => {
    const read = await ok(portal.beta, 'GET', '/portal/pricing/prices')
    for (const id of [draft.id, sent.id, listOrder.id, cowOrder.id]) expect(JSON.stringify(read)).not.toContain(id)
    expect((await ok(portal.beta, 'GET', '/portal/pricing/prices/not-equal')).notEqual).toBe(0)
  })
})

describe('the Prices sheet\'s writes (owr-s4-2 steps 2.3–2.4)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('take the factory price on one DRAFT line (its own writer): the own price becomes the factory\'s, equal', async () => {
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    const line = lineOf(read, draft.id, draft.lineId)
    expect((await ok(portal.buyer, 'POST', '/portal/pricing/prices/take-factory', { lines: [{ kind: 'DRAFT', orderId: draft.id, lineId: draft.lineId, version: line.own.version }] })).taken).toBe(1)
    const after = lineOf(await ok(portal.buyer, 'GET', '/portal/pricing/prices'), draft.id, draft.lineId)
    expect([after.own.price, after.equal, after.diff]).toEqual(['490', 'EQUAL', '0'])
    expect((await admin<Json>(`SELECT "brandUnitPrice"::text AS own FROM "PortalOrderRequestLine" WHERE id = $1`, [draft.lineId]))[0]!.own).toBe('490.000000')
    // Taken again: nothing to take (0), never an error.
    expect((await ok(portal.buyer, 'POST', '/portal/pricing/prices/take-factory', { lines: [{ kind: 'DRAFT', orderId: draft.id, lineId: draft.lineId, version: after.own.version }] })).taken).toBe(0)
  })

  it('take the factory price on many ORDER lines (the customer\'s price writer): n back, the rows the customer\'s own', async () => {
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    const lines = listOrder.lineIds.map((lineId) => ({ kind: 'ORDER', orderId: listOrder.id, lineId, version: lineOf(read, listOrder.id, lineId).own.version }))
    expect((await ok(portal.buyer, 'POST', '/portal/pricing/prices/take-factory', { lines })).taken).toBe(2)
    const rows = await admin<Json>(`SELECT source::text AS source, "unitPrice"::text AS "unitPrice" FROM "OrderBrandPrice" WHERE "salesOrderId" = $1 AND "salesOrderLineId" IS NOT NULL`, [listOrder.id])
    expect(rows.map((row) => row.source)).toEqual(['PORTAL', 'PORTAL'])
    const after = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    expect(listOrder.lineIds.map((lineId) => lineOf(after, listOrder.id, lineId).equal)).toEqual(['EQUAL', 'EQUAL'])
  })

  it('D6: the customer\'s own price on a SENT line saves (only that column); the factory price and totals stay; stale 409; a draft refused here', async () => {
    const before = lineOf(await ok(portal.buyer, 'GET', '/portal/pricing/prices'), sent.id, sent.lineId)
    const { line } = await ok(portal.buyer, 'PUT', '/portal/pricing/prices/own', { requestId: sent.id, lineId: sent.lineId, price: '480', version: before.own.version })
    expect([line.own.price, line.factory.price, line.factory.total, line.equal, line.diff]).toEqual(['480', before.factory.price, before.factory.total, 'NOT_EQUAL', '-10'])
    expect(line.own.version).toBe(before.own.version + 1)
    const [row] = await admin<Json>(`SELECT "brandUnitPrice"::text AS own, "unitPriceShown"::text AS shown FROM "PortalOrderRequestLine" WHERE id = $1`, [sent.lineId])
    expect(row!.own).toBe('480.000000')
    expect((await admin<Json>(`SELECT status::text AS status FROM "PortalOrderRequest" WHERE id = $1`, [sent.id]))[0]!.status).toBe('SENT')
    expect((await no(portal.buyer, 'PUT', '/portal/pricing/prices/own', { requestId: sent.id, lineId: sent.lineId, price: '470', version: before.own.version }, 409)).message).toBe(AGREED_WORDS.stale.en)
    expect((await no(portal.buyer, 'PUT', '/portal/pricing/prices/own', { requestId: draft.id, lineId: draft.lineId, price: '470', version: 1 }, 409)).message).toBe(PRICES_WRITE_WORDS.draftHere.en)
    expect((await no(portal.buyer, 'PUT', '/portal/pricing/prices/own', { requestId: sent.id, lineId: sent.lineId, price: '-1', version: line.own.version }, 400)).message).toBe(AGREED_WORDS.price.en)
    const [audit] = await admin<Json>(`SELECT "recordType", "recordId" FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'portalPricing.ownPrice' ORDER BY at DESC LIMIT 1`, [T])
    expect(audit).toEqual({ recordType: 'PortalOrderRequest', recordId: sent.id })
  })

  it('the office\'s price on an ORDER line: HAND through an amendment, audited; a stale factory.version 409', async () => {
    const read = await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`)
    const lineId = listOrder.lineIds[0]!
    const before = lineOf(read, listOrder.id, lineId)
    expect(before.factory).toMatchObject({ source: 'LIST', version: expect.any(Number) })
    expect(orderOf(read, listOrder.id)).toMatchObject({ kind: 'ORDER', version: expect.any(Number) })
    expect((await no(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId: listOrder.id, price: '415', version: before.factory.version + 9 }, 409)).message).toBe(AGREED_WORDS.stale.en)
    const { line } = await ok(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId: listOrder.id, price: '415', version: before.factory.version })
    expect([line.factory.price, line.factory.source]).toEqual(['415', 'HAND'])
    const [stored] = await admin<Json>(`SELECT "unitPrice"::text AS "unitPrice", "priceSource"::text AS source FROM "SalesOrderLine" WHERE id = $1`, [lineId])
    expect(stored).toEqual({ unitPrice: '415.000000', source: 'HAND' })
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "SalesOrderAmendment" WHERE "orderId" = $1`, [listOrder.id]))[0]!.n).toBe(1)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'orders.amend'`, [T]))[0]!.n).toBeGreaterThanOrEqual(1)
    expect((await no(owner, 'PUT', `/pricing/prices/lines/${lineId}`, { orderId: listOrder.id, price: '0.1234567', version: line.factory.version }, 400)).message).toBe(AGREED_WORDS.price.en)
  })

  it('"Back to the agreed price": the LIVE price, AGREED only when they agreed to it, our own offer stays ours; a line with no agreed price now: 409 in words', async () => {
    const read = await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`)
    // Confirmed at the offer of the day: 500 is the factory's own price, agreed only once they say yes. The reprice to 490 never moved it.
    const start = lineOf(read, cowOrder.id, cowOrder.lineId)
    expect(start.factory).toMatchObject({ price: '500', source: 'HAND', agreed: null })
    const typed = (await ok(owner, 'PUT', `/pricing/prices/lines/${cowOrder.lineId}`, { orderId: cowOrder.id, price: '470', version: start.factory.version })).line
    expect([typed.factory.price, typed.factory.source, typed.factory.agreed]).toEqual(['470', 'HAND', '490'])
    // Back = the LIVE agreed price now (490), not the one the line knew (S4 lead answer 3).
    const back = (await ok(owner, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: typed.factory.version })).line
    expect([back.factory.price, back.factory.source, back.factory.agreed]).toEqual(['490', 'HAND', '490'])
    // The same once they said yes to it.
    const setState = (agreed: boolean) => force(`UPDATE "AgreedPrice" SET state = $1::"AgreedPriceState", "agreedAt" = CASE WHEN $2 THEN now() END, "agreedById" = CASE WHEN $2 THEN "offeredById" END WHERE "tenantId" = $3 AND "partyId" = $4 AND "unitPrice" = 490`, [agreed ? 'AGREED' : 'OFFER', agreed, T, P1])
    await setState(true)
    const again = (await ok(owner, 'PUT', `/pricing/prices/lines/${cowOrder.lineId}`, { orderId: cowOrder.id, price: '470', version: back.factory.version })).line
    const agreed = (await ok(owner, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: again.factory.version })).line
    expect([agreed.factory.price, agreed.factory.source, agreed.factory.agreed]).toEqual(['490', 'AGREED', '490'])
    expect((await admin<Json>(`SELECT "priceSource"::text AS source, "agreedUnitPrice"::text AS agreed FROM "SalesOrderLine" WHERE id = $1`, [cowOrder.lineId]))[0]).toEqual({ source: 'AGREED', agreed: '490.000000' })
    await setState(false)
    const plainLine = listOrder.lineIds[1]!
    const plain = lineOf(await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`), listOrder.id, plainLine)
    expect((await no(owner, 'POST', `/pricing/prices/lines/${plainLine}/back`, { orderId: listOrder.id, version: plain.factory.version }, 409)).message).toBe(PRICES_WRITE_WORDS.noAgreed.en)
  })

  it('"Back" while the customer still thinks about another price: our offer is asked anew, a price they agreed to asks nothing', async () => {
    const questions = async (status: string) => admin<{ id: string; kind: string }>(`SELECT r.id, r.kind::text AS kind FROM "ApprovalRequest" r LEFT JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.kind IN ('ORDER_PRICE', 'REVISED_ORDER') AND (r."recordId" = $1 OR a."orderId" = $1) AND r.status = $2 ORDER BY r."createdAt", r.id`, [cowOrder.id, status])
    const line = async () => (await admin<{ version: number; price: string; source: string | null }>(`SELECT version, "unitPrice"::float8::text AS price, "priceSource"::text AS source FROM "SalesOrderLine" WHERE id = $1`, [cowOrder.lineId]))[0]!
    const held = async () => (await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => priceHoldsInvoice(client, [cowOrder.lineId]))).has(cowOrder.lineId)
    const live = (await line()).price
    // Nothing of the steps before is open any more: the changed order they asked about is answered.
    await force(`UPDATE "ApprovalRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE status = 'OPEN' AND "recordId" IN (SELECT id FROM "SalesOrderAmendment" WHERE "orderId" = $1)`, [cowOrder.id])
    await force(`UPDATE "SalesOrder" SET "reapprovalNeededAt" = NULL WHERE id = $1`, [cowOrder.id])
    for (const state of ['OFFER', 'AGREED'] as const) {
      if (state === 'AGREED') await force(`UPDATE "AgreedPrice" SET state = 'AGREED', "agreedAt" = now(), "agreedById" = "offeredById" WHERE "tenantId" = $1 AND "partyId" = $2 AND "unitPrice" = $3`, [T, P1, live])
      await force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE id = $1`, [cowOrder.lineId])
      await ok(owner, 'PUT', `/pricing/prices/lines/${cowOrder.lineId}`, { orderId: cowOrder.id, version: (await line()).version, price: '444' })
      const [asked, ...more] = await questions('OPEN')
      expect([asked!.kind, more, await held()], state).toEqual(['ORDER_PRICE', [], true])
      await ok(owner, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: (await line()).version })
      const open = await questions('OPEN')
      expect((await questions('WITHDRAWN')).map((row) => row.id), state).toContain(asked!.id)
      if (state === 'OFFER') {
        expect([await line(), open.map((row) => row.kind), await held()]).toEqual([expect.objectContaining({ price: live, source: 'HAND' }), ['ORDER_PRICE'], true])
        // Pressed again: the offer is still no price they agreed to.
        await ok(owner, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: (await line()).version })
        expect([(await line()).source, await questions('OPEN'), await held()]).toEqual(['HAND', open, true])
        await force(`UPDATE "ApprovalRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE id = $1`, [open[0]!.id])
      } else expect([await line(), open, await held()]).toEqual([expect.objectContaining({ price: live, source: 'AGREED' }), [], false])
      expect(await admin('SELECT "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1', [cowOrder.id])).toEqual([{ reapprovalNeededAt: null }])
    }
  })

  it('"Back" to a price they agreed to at 0, while they think about another: it goes, and the history says why it is free', async () => {
    const line = async () => (await admin<{ version: number; price: string; source: string | null }>(`SELECT version, "unitPrice"::float8::text AS price, "priceSource"::text AS source FROM "SalesOrderLine" WHERE id = $1`, [cowOrder.lineId]))[0]!
    const live = (await line()).price
    await force(`UPDATE "AgreedPrice" SET "unitPrice" = 0 WHERE "tenantId" = $1 AND "partyId" = $2 AND "unitPrice" = $3`, [T, P1, live])
    try {
      await force(`UPDATE "SalesOrderLine" SET "priceToFollow" = true, "unitPrice" = 0, "netAmount" = 0, "vatAmount" = 0, "priceSource" = NULL, "agreedUnitPrice" = NULL WHERE id = $1`, [cowOrder.lineId])
      await ok(owner, 'PUT', `/pricing/prices/lines/${cowOrder.lineId}`, { orderId: cowOrder.id, version: (await line()).version, price: '444' })
      await ok(owner, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: (await line()).version })
      expect(await line()).toEqual(expect.objectContaining({ price: '0', source: 'AGREED' }))
      expect(await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordId" = $1 AND after::text LIKE '%freeReason%'`, [cowOrder.id])).not.toEqual([{ n: 0 }])
    } finally {
      await force(`UPDATE "AgreedPrice" SET "unitPrice" = $3 WHERE "tenantId" = $1 AND "partyId" = $2 AND "unitPrice" = 0`, [T, P1, live])
      await ok(owner, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: (await line()).version })
    }
  })

  it('a person whose price right is for another customer types no price here, whatever they may see elsewhere', async () => {
    const line = async () => (await admin<{ version: number; price: string }>(`SELECT version, "unitPrice"::text AS price FROM "SalesOrderLine" WHERE id = $1`, [cowOrder.lineId]))[0]!
    const before = await line()
    const sales = await pricesOfAnother('sam.sales@owr-s4-2-prices.example')
    await no(sales, 'PUT', `/pricing/prices/lines/${cowOrder.lineId}`, { orderId: cowOrder.id, version: before.version, price: '1' }, 403)
    await no(sales, 'POST', `/pricing/prices/lines/${cowOrder.lineId}/back`, { orderId: cowOrder.id, version: before.version }, 403)
    expect(await line()).toEqual(before)
  })

  // owb-of-wf4 (walk fix, the Owner 2026-11-30 "Follow the design": prototype sheet.js:110 / rec.js:328, the office types our price on a
  // line of any life). Was: 'a DRAFT or SENT line is never typed by the office: "Confirm the order first; then type our price."' (409).
  it('the office types OUR price on a DRAFT and a SENT line: HAND with the live price behind it, the customer reads it; Back: the live price again', async () => {
    const read = await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`)
    for (const request of [draft, sent]) {
      const before = lineOf(read, request.id, request.lineId)
      const head = (await admin<Json>(`SELECT status::text AS status, version FROM "PortalOrderRequest" WHERE id = $1`, [request.id]))[0]
      expect(before.factory).toMatchObject({ price: '490', version: expect.any(Number) })
      expect((await no(owner, 'PUT', `/pricing/prices/lines/${request.lineId}`, { orderId: request.id, price: '400', version: before.factory.version + 9 }, 409)).message).toBe(AGREED_WORDS.stale.en)
      const { line } = await ok(owner, 'PUT', `/pricing/prices/lines/${request.lineId}`, { orderId: request.id, price: '400', version: before.factory.version })
      expect([line.factory.price, line.factory.source, line.factory.agreed, line.factory.version]).toEqual(['400', 'HAND', '490', before.factory.version + 1])
      expect([line.own.price, line.equal]).toEqual([before.own.price, 'NOT_EQUAL'])
      expect((await admin<Json>(`SELECT "handUnitPrice"::text AS hand FROM "PortalOrderRequestLine" WHERE id = $1`, [request.lineId]))[0]!.hand).toBe('400.000000')
      // The customer reads our price as the factory's ("special": HAND); the request stays as it was (status, version).
      const theirs = lineOf(await ok(portal.buyer, 'GET', '/portal/pricing/prices'), request.id, request.lineId)
      expect([theirs.factory.price, theirs.factory.source, theirs.own.price]).toEqual(['400', 'HAND', before.own.price])
      expect((await admin<Json>(`SELECT status::text AS status, version FROM "PortalOrderRequest" WHERE id = $1`, [request.id]))[0]).toEqual(head)
      // Back to the agreed price: our price goes, the live price again.
      const back = (await ok(owner, 'POST', `/pricing/prices/lines/${request.lineId}/back`, { orderId: request.id, version: line.factory.version })).line
      expect([back.factory.price, back.factory.source]).toEqual(['490', before.factory.source])
      expect((await admin<Json>(`SELECT "handUnitPrice" AS hand FROM "PortalOrderRequestLine" WHERE id = $1`, [request.lineId]))[0]!.hand).toBeNull()
    }
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'pricing.requestLinePrice'`, [T]))[0]!.n).toBe(4)
  })
})

// owr-s4-16 (look S4 P7, rounds 2 + 3: a SENT order read "Your order" with no number; the design names every order "Your order n",
// prototype core.js:352 `portalNo`). S2's #2391 gives a request its customer's own number at its first Send (`customerSeq`, one series
// with its orders); the SENT request above was sent by hand (guards off), so its number is put in place by hand too.
describe('owr-s4-16 — "Your order n" on a SENT request (look S4 P7)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const yours = (seq: number) => ({ seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })
  /** The customer's highest own number in company A: of its orders and of its requests (the ONE series, S2's #2391). */
  const highest = async (partyId: string): Promise<number> =>
    Number(
      (
        await admin<{ n: number }>(
          `SELECT greatest((SELECT coalesce(max("customerSeq"), 0) FROM "SalesOrder" WHERE "tenantId" = $1 AND "companyId" = $2 AND "partyId" = $3),
                           (SELECT coalesce(max("customerSeq"), 0) FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "companyId" = $2 AND "partyId" = $3)) AS n`,
          [T, companyA, partyId],
        )
      )[0]!.n,
    )
  let n: number

  beforeAll(async () => {
    n = (await highest(P1)) + 1
    await force(`UPDATE "PortalOrderRequest" SET "customerSeq" = $2 WHERE id = $1`, [sent.id, n])
    // A draft taken back keeps its number in the database (S2's rule): it still reads none (D7).
    await force(`UPDATE "PortalOrderRequest" SET "customerSeq" = $2 WHERE id = $1`, [draft.id, n + 1])
  })

  it('the portal row of a SENT request carries yourNumber { seq, words } and never its office number; a draft none (D7); an order its own', async () => {
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    expect(orderOf(read, sent.id)).toMatchObject({ kind: 'SENT', life: 'SENT', number: '', yourNumber: yours(n) })
    expect(orderOf(read, draft.id)).toMatchObject({ kind: 'DRAFT', number: '', yourNumber: null })
    const [order] = await admin<{ seq: number | null }>(`SELECT "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1`, [listOrder.id])
    expect(orderOf(read, listOrder.id).yourNumber).toEqual(order!.seq === null ? null : yours(order!.seq))
    // The RQ- wall (#2353): the request's office number (here 'PR-OWR-0001') never reaches the portal, nor the column's name.
    expect(JSON.stringify(read)).not.toContain('PR-OWR-0001')
    expect(JSON.stringify(read)).not.toContain('customerSeq')
    // The words the page shows find the row.
    expect((await ok(portal.buyer, 'GET', `/portal/pricing/prices?q=${encodeURIComponent(`Your order ${n}`)}`)).orders.map((entry: Json) => entry.id)).toContain(sent.id)
  })

  it('the office keeps what it shows today: the request named by its own number, no yourNumber', async () => {
    const office = await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`)
    expect(orderOf(office, sent.id).number).toBe('PR-OWR-0001')
    expect(orderOf(office, sent.id).yourNumber ?? null).toBeNull()
    expect(orderOf(office, listOrder.id).yourNumber ?? null).toBeNull()
  })

  it("customer B never sees customer A's: B's SENT request reads B's own number; A's request is in no read of B, B's in none of A", async () => {
    const made = await ok(portal.beta, 'POST', '/portal/order-requests', {}, 201)
    const own = (await highest(world.partyId)) + 1
    await force(`UPDATE "PortalOrderRequest" SET status = 'SENT', number = 'PR-OWR-0002', "sentAt" = now(), "customerSeq" = $2, version = version + 1 WHERE id = $1`, [made.request.id, own])
    const read = await ok(portal.beta, 'GET', '/portal/pricing/prices')
    expect(orderOf(read, made.request.id)).toMatchObject({ kind: 'SENT', number: '', yourNumber: yours(own) })
    expect(read.orders.map((entry: Json) => entry.id)).not.toContain(sent.id)
    for (const word of [sent.id, draft.id, 'PR-OWR-0001', 'PR-OWR-0002']) expect(JSON.stringify(read)).not.toContain(word)
    // Every number B reads is one of B's own rows.
    const bRows = await admin<{ id: string; seq: number | null }>(`SELECT id, "customerSeq" AS seq FROM "PortalOrderRequest" WHERE "partyId" = $1 UNION ALL SELECT id, "customerSeq" AS seq FROM "SalesOrder" WHERE "partyId" = $1`, [world.partyId])
    for (const entry of read.orders as Json[]) if (entry.yourNumber) expect(bRows.find((row) => row.id === entry.id)?.seq).toBe(entry.yourNumber.seq)
    const theirs = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    expect(JSON.stringify(theirs)).not.toContain(made.request.id)
    expect(orderOf(theirs, sent.id).yourNumber).toEqual(yours(n))
  })
})

// owr-s4-f11 (walk W7; prototype sheet.js the order's subject "Race suits 2027"): an ORDER row's subject is S2's ONE rule (portal-orders
// store orderSubjects: the subject of the Draft/Sent order it was confirmed from — the office orders sheet's and the portal's), else the
// customer's reference as before. Last in the file: it plants (and takes back) one ACCEPTED request on the list-priced order.
describe('owr-s4-f11 — the subject of an order row (walk W7)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it("is the subject of the Draft/Sent order it was confirmed from; without one, the customer's reference", async () => {
    expect(orderOf(await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`), listOrder.id).subject).toBe('PO-OWR-1')
    const requestId = newId()
    await force(`INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", status, subject, "salesOrderId", "decidedAt") VALUES ($1, $2, $3, $4, 'ACCEPTED', 'Race suits 2027 (made-up)', $5, now())`, [requestId, T, companyA, P1, listOrder.id])
    try {
      expect(orderOf(await ok(owner, 'GET', `/pricing/prices?partyId=${P1}`), listOrder.id).subject).toBe('Race suits 2027 (made-up)')
      expect(orderOf(await ok(portal.buyer, 'GET', '/portal/pricing/prices'), listOrder.id).subject).toBe('Race suits 2027 (made-up)')
    } finally {
      await force(`DELETE FROM "PortalOrderRequest" WHERE id = $1`, [requestId])
    }
  })
})
