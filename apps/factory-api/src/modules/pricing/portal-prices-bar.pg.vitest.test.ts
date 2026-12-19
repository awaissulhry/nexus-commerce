import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { PORTAL_PRICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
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

/**
 * N33 F1 + F5 (next round 2026-12-18, PR-7) on the local stack, through the real app, the real office sign-in (the Owner, two-factor) and
 * the real portal sign-in: the filter bar of the customer's Orders › Prices (`GET /portal/pricing/prices?f=`, PORTAL_PRICES_FILTERS) and
 * its choices (`GET /portal/list-filters/portal.prices/:field`). P1 (SEED-C1, company A "SCA"): its Buyer keeps a DRAFT with a jacket line
 * in Cowhide (the leather put in place, guards off, as prices.pg), a DRAFT with no leather and a SENT request in Cowhide; the Owner types
 * two manual orders (the jacket with no leather, and one in Cowhide). P1's Designer has no price grain. Customer B = the portal world's
 * other customer (its own Buyer).
 *
 *   each field keeps the rows it asks (order, state, price, ordered, product, material incl. "No material"), asked in the question; the
 *   tabs and the KPIs count under it; one price state = its tab; `cut` comes back (false here) · the choices: the customer's own orders
 *   (its own number and PO, never the office's), products and leathers, "No material" first · customer B: A's order and product ids
 *   find nothing, its choices hold none of A's · the money wall: the Designer is refused the page (403 in words), every field of the bar
 *   and every choice (403) · `party` is never taken (400) · an office session is no portal session.
 *
 * Every name, number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/portal-prices-bar`. Written,
 * not run (Owner rule: checks at the end).
 */

let h: Harness
let world: PortalWorld
let seeded: AgreedPricesSeed
let owner: Browser
const NS = 'n33-portal-prices'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const JKT01 = seedUuid(NS, 'product:style:JKT-01')
const JKT01_BLK = seedUuid(NS, 'product:colourway:JKT-01:BLK')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const TODAY = businessDate(new Date())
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

const EMAILS = { buyer: 'bea.buyer@n33-portal-prices.example', designer: 'dee.designer@n33-portal-prices.example', beta: 'bob.buyer@n33-portal-prices-beta.example' } as const
type Portal = keyof typeof EMAILS
const portal = {} as Record<Portal, Browser>
let serial = 0

const send = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), method === 'GET' ? undefined : { headers: { 'idempotency-key': `n33-portal-prices-${++serial}` } })
async function ok(browser: Browser, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function no(browser: Browser, url: string, status: number): Promise<Json> {
  const answer = await send(browser, 'GET', url)
  expect(answer.status, `GET ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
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

let cowDraftId: string
let plainDraftId: string
let sentId: string
let plainOrder: string
let cowOrder: string
/**
 * The seeds' own orders of P1 in company A (SEED-SO-0001 of seed/sales.ts, SEED-SO-0002 of seed/production.ts, SEED-SO-0003 of
 * seed/quality.ts: the pricing and agreed-prices seeds run them), read before this file makes a row. They are the customer's rows too,
 * so the list and its order choices hold them beside the five made here; what else they hold (products, leathers) is the seeds' story.
 */
let seedOrders: string[]
/** A term's answer without the seeds' orders: the rows made here (each a known product, leather, state and day). */
const mine = (ids: readonly string[]): string[] => ids.filter((id) => !seedOrders.includes(id))

/** A Buyer's draft with one jacket line (BLK, `pieces`), its leather put in place (guards off) when one is given. */
async function draftOf(pieces: number, leather: string | null): Promise<string> {
  const made = await ok(portal.buyer, 'POST', '/portal/order-requests', {}, 201)
  const added = await ok(portal.buyer, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(pieces) }] })
  if (leather) await force(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1 WHERE id = $2`, [leather, added.request.lines[0].id])
  return made.request.id as string
}

const prices = (browser: Browser, f: string, rest = '') => ok(browser, 'GET', `/portal/pricing/prices?f=${encodeURIComponent(f)}${rest}`)
const found = async (f: string, rest = '', browser: Browser = portal.buyer): Promise<string[]> => (await prices(browser, f, rest)).orders.map((order: Json) => order.id).sort()
const choices = async (browser: Browser, field: string, query = ''): Promise<Json[]> => (await ok(browser, 'GET', `/portal/list-filters/portal.prices/${field}${query}`)).choices as Json[]
const sorted = (ids: readonly string[]): string[] => [...ids].sort()

beforeAll(async () => {
  h = await startHarness('n33_portal_prices')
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
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-n33-portal-prices', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.upsert({ where: { id: P1 }, create: { id: P1, partyId: P1, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, TENANT)
  freshGuard(h)
  await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [JKT01])
  sizes = (await admin<{ size: string }>(`SELECT DISTINCT size FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2 AND status = 'ACTIVE' ORDER BY size`, [JKT01, JKT01_BLK])).map((row) => row.size)
  const user = await addUser(h, TENANT, { email: 'olga.owner@n33-portal-prices.example', role: 'owner' })
  owner = new Browser(h.app)
  expect((await owner.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, owner)
  await partnerPerson(EMAILS.buyer, P1, ['customer-buyer'])
  await partnerPerson(EMAILS.designer, P1, ['customer-designer'])
  await partnerPerson(EMAILS.beta, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(EMAILS) as Portal[]) portal[key] = await signedIn(EMAILS[key])
  h.clock.set(new Date(Date.now() - 2_000))

  seedOrders = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "companyId" = $1 AND "partyId" = $2 AND status <> 'CANCELLED'`, [companyA, P1])).map((row) => row.id).sort()
  cowDraftId = await draftOf(4, seeded.leather.cow)
  plainDraftId = await draftOf(2, null)
  sentId = await draftOf(6, seeded.leather.cow)
  await force(`UPDATE "PortalOrderRequest" SET status = 'SENT', number = 'PR-N33-0001', "sentAt" = now(), version = version + 1 WHERE id = $1`, [sentId])
  plainOrder = (await ok(owner, 'POST', '/sales/orders/manual', { companyId: companyA, partyId: P1, customerRef: 'PO-N33-1', promiseDate: PROMISE, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(3) }] }, 201)).order.id
  cowOrder = (await ok(owner, 'POST', '/sales/orders/manual', { companyId: companyA, partyId: P1, customerRef: 'PO-N33-2', promiseDate: PROMISE, lines: [{ styleId: JKT01, colourwayId: JKT01_BLK, sizes: grid(2), options: [{ valueId: seeded.leather.cow }] }] }, 201)).order.id
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('N33 F1 — the bar of the customer’s Prices, in the question', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no term: every row of the customer, the seeds’ orders and the five made here; `cut` comes back, false', async () => {
    const read = await ok(portal.buyer, 'GET', '/portal/pricing/prices')
    expect(sorted(read.orders.map((order: Json) => order.id))).toEqual(sorted([...seedOrders, cowDraftId, plainDraftId, sentId, plainOrder, cowOrder]))
    expect(read.cut).toBe(false)
  })

  it('state, order and ordered: a draft and a sent order are no order yet (neither a number nor a day of the order)', async () => {
    expect(await found('state:DRAFT')).toEqual(sorted([cowDraftId, plainDraftId]))
    expect(await found('state:SENT')).toEqual([sentId])
    expect(await found('state:DRAFT,SENT')).toEqual(sorted([cowDraftId, plainDraftId, sentId]))
    expect(await found(`order:${plainOrder}`)).toEqual([plainOrder])
    expect(await found(`order:${plainOrder},${cowOrder}`)).toEqual(sorted([plainOrder, cowOrder]))
    // Every order has its day (the seeds' too); no request has one.
    const ordered = await found('ordered>=2000-01-01')
    expect(ordered).toEqual(sorted([...seedOrders, plainOrder, cowOrder]))
    expect(await found('ordered<=2000-01-01')).toEqual([])
  })

  it('product and material: a line’s product; a line’s leather, and "No material" a line with none', async () => {
    expect(mine(await found(`product:${JKT01}`))).toEqual(sorted([cowDraftId, plainDraftId, sentId, plainOrder, cowOrder]))
    expect(await found(`product:${newId()}`)).toEqual([])
    expect(mine(await found(`material:${seeded.leather.cow}`))).toEqual(sorted([cowDraftId, sentId, cowOrder]))
    expect(mine(await found('material:NONE'))).toEqual(sorted([plainDraftId, plainOrder]))
    expect(mine(await found(`material:${seeded.leather.cow},NONE`))).toEqual(sorted([cowDraftId, plainDraftId, sentId, plainOrder, cowOrder]))
    expect(await found(`material:NONE;state:DRAFT`)).toEqual([plainDraftId])
  })

  it('the tabs and the KPIs count under the bar; one price state picked = its tab; a bad term 400 in words', async () => {
    const under = await prices(portal.buyer, 'material:NONE')
    expect(under.tabs.all).toBe(under.orders.length)
    for (const tab of ['neq', 'open', 'eq'] as const) {
      const byTab = (await ok(portal.buyer, 'GET', `/portal/pricing/prices?tab=${tab}`)).orders.map((order: Json) => order.id).sort()
      expect(await found(`price:${tab}`), tab).toEqual(byTab)
    }
    for (const f of [`customer:${P1}`, 'material:not-an-id', 'nonsense']) expect((await no(portal.buyer, `/portal/pricing/prices?f=${encodeURIComponent(f)}`, 400)).message, f).toEqual(expect.any(String))
  })

  it('the choices: the customer’s own orders by its own number and PO (never the office’s), its products, its leathers with "No material" first', async () => {
    const orders = await choices(portal.buyer, 'order')
    expect(sorted(orders.map((choice) => choice.value))).toEqual(sorted([...seedOrders, plainOrder, cowOrder]))
    const numbers = await admin<{ number: string }>(`SELECT number FROM "SalesOrder" WHERE id = ANY($1::uuid[])`, [[...seedOrders, plainOrder, cowOrder]])
    expect(numbers).toHaveLength(seedOrders.length + 2)
    for (const { number } of numbers) expect(JSON.stringify(orders)).not.toContain(number)
    expect(orders.map((choice) => choice.label).join(' ')).toContain('PO-N33-1')
    // Its products: the jacket of its rows here, and only products on a line of its own orders and requests (the seeds' orders bring theirs).
    const products = (await choices(portal.buyer, 'product')).map((choice) => choice.value)
    expect(products).toContain(JKT01)
    expect(new Set(products).size).toBe(products.length)
    const onItsLines = (
      await admin<{ styleId: string }>(
        `SELECT l."styleId" FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE o."companyId" = $1 AND o."partyId" = $2
         UNION SELECT l."styleId" FROM "PortalOrderRequestLine" l JOIN "PortalOrderRequest" r ON r.id = l."requestId" WHERE r."companyId" = $1 AND r."partyId" = $2 AND l."styleId" IS NOT NULL`,
        [companyA, P1],
      )
    ).map((row) => row.styleId)
    for (const product of products) expect(onItsLines, product).toContain(product)
    const materials = await choices(portal.buyer, 'material')
    expect(materials[0]).toMatchObject({ value: 'NONE', label: 'No material' })
    expect(materials.map((choice) => choice.value)).toContain(seeded.leather.cow)
    expect((await choices(portal.buyer, 'material', '?q=nessun')).map((choice) => choice.value)).toEqual(['NONE'])
    // A field of fixed values has nothing to read; `party` is never taken (the session's party only).
    expect((await portal.buyer.get('/portal/list-filters/portal.prices/state')).status).toBe(404)
    expect((await portal.buyer.get(`/portal/list-filters/portal.prices/order?party=${P1}`)).status).toBe(400)
    expect([401, 403]).toContain((await owner.get('/portal/list-filters/portal.prices/order')).status)
  })
})

describe('N33 F1 — the brand wall: customer B never finds customer A', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('A’s order, product and leather ids find nothing of A’s in B’s Prices; B’s choices hold none of A’s', async () => {
    for (const f of [`order:${plainOrder}`, `product:${JKT01}`, `material:${seeded.leather.cow}`, 'material:NONE', 'state:DRAFT,SENT']) {
      const read = await prices(portal.beta, f)
      for (const id of [cowDraftId, plainDraftId, sentId, plainOrder, cowOrder]) expect(JSON.stringify(read), `${f} ${id}`).not.toContain(id)
    }
    for (const field of ['order', 'product', 'material']) {
      const body = JSON.stringify(await choices(portal.beta, field, `?picked=${[plainOrder, cowOrder, JKT01].join(',')}`))
      for (const id of [plainOrder, cowOrder, JKT01, P1]) expect(body, `${field} ${id}`).not.toContain(id)
      expect(body).not.toContain('PO-N33')
    }
  })
})

describe('N33 F5 — the money wall: a person of the customer without the price grain', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the Designer is refused the page in words, with and without a term', async () => {
    expect((await no(portal.designer, '/portal/pricing/prices', 403)).message).toBe(AGREED_WORDS.forbiddenPortal.en)
    expect((await no(portal.designer, `/portal/pricing/prices?f=${encodeURIComponent(`product:${JKT01}`)}`, 403)).message).toEqual(expect.any(String))
  })

  it('every choice of the bar is refused (403), whatever is typed or picked', async () => {
    for (const field of PORTAL_PRICES_FILTERS.fields.filter((entry) => entry.kind === 'choice' && !('values' in entry && entry.values)).map((entry) => entry.key)) {
      await no(portal.designer, `/portal/list-filters/portal.prices/${field}`, 403)
      await no(portal.designer, `/portal/list-filters/portal.prices/${field}?q=jk&picked=${plainOrder}`, 403)
    }
  })
})
