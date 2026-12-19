import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/planning/buy'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * N33 F3 (PR-8) — the filter bar of the supplier's ship notices on the local stack: a throwaway PostgreSQL 17 database from the
 * migrations (row-level security and the partner role's grants are real), the real app with an office buyer who sends orders, and
 * two suppliers signed in to the portal by e-mail code (FAKE mailbox). The term keeps the notices by state, order and expected day,
 * beside the `?state=` chip; the counts are said of what it keeps; another supplier finds nothing of these orders, and the bar's orders
 * are this supplier's own. Every name and number is made up.
 * Written, not run (Owner rule: checks at the end). Run with `node scripts/factory/run-pg-tests.mjs modules/purchasing/ship-notices`.
 */

let h: Harness
let buyer: Browser
let anna: Browser
let otto: Browser
const NS = 'asn-bar'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA1 = seedId('site:A1')
const P2 = seedId('party:P2')
const P9 = newId()
const protector = seedId('product:item:protector')
const people = { anna: 'anna.orders@tannery-p2.example', otto: 'otto.orders@other-p9.example' }
const today = () => businessDate(h.clock.now())

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let counter = 0
const key = (label = 'k'): string => `asnb-${label}-${++counter}-${newId()}`

async function as(browser: Browser, method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': key() } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const list = (browser: Browser, f: string, state?: string) => as(browser, 'GET', `/portal/ship-notices?f=${encodeURIComponent(f)}${state ? `&state=${state}` : ''}`)
const idsOf = (answer: Json): string[] => answer.items.map((row: Json) => row.id).sort()

/** Every price-looking key in a JSON answer (none may reach a supplier: Owner answer C2). */
function priceTraces(body: unknown): string[] {
  const text = JSON.stringify(body)
  return [/price"\s*:/i, /unitPrice/i, /amount/i, /cost/i].filter((pattern) => pattern.test(text)).map(String)
}

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'SUPPLIER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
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

/** An order of 24 protectors for P2 at A1, sent and confirmed by the supplier in the portal (all as asked). */
async function confirmedOrder(): Promise<Json> {
  let draft = (await as(buyer, 'POST', '/purchasing/orders', { companyId: companyA, siteId: siteA1, partyId: P2, incoterms: 'EXW Seedville' }, 201)).order
  draft = (await as(buyer, 'POST', `/purchasing/orders/${draft.id}/lines`, { version: draft.version, itemId: protector, quantity: '24', needDate: addDays(today(), 10) }, 201)).order
  const order = (await as(buyer, 'POST', `/purchasing/orders/${draft.id}/send`, { version: draft.version })).order
  const page = await as(anna, 'GET', `/portal/purchase-orders/${order.id}`)
  await as(anna, 'POST', `/portal/purchase-orders/${order.id}/confirm`, { version: page.order.version, mode: 'ALL_AS_ASKED' })
  return order
}

/** A draft notice of the order's protectors, expected with us in `days`. */
async function draftNotice(order: Json, days: number): Promise<Json> {
  const shippable = await as(anna, 'GET', `/portal/ship-notices/shippable?purchaseOrderId=${order.id}`)
  const line = shippable.orders.find((entry: Json) => entry.id === order.id).lines[0]
  const body = { purchaseOrderId: order.id, lines: [{ purchaseOrderLineId: line.purchaseOrderLineId, quantity: '24' }], shipDate: addDays(today(), 1), expectedDate: addDays(today(), days), carrier: 'Made-up Freight', parcels: 1 }
  return (await as(anna, 'POST', '/portal/ship-notices', body, 201)).notice
}

beforeAll(async () => {
  h = await startHarness('asn_bar')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     VALUES ($1, $2, $3, 'CONVERSATION', 'mail.seed-a.example.com', 'acquisti@mail.seed-a.example.com', 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $4, 'SUCCESS', 'SUCCESS', true)`,
    [newId(), tenant, companyA, ses],
  )
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  await portalWorld(h, seedTenant)
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => {
    await client.portalSettings.create({ data: { id: P2, partyId: P2, portalOn: true }, select: { id: true } })
    await client.party.create({ data: { id: P9, code: `P${P9.slice(-6)}`, kind: 'ORGANISATION', legalName: 'Other Supplier S.r.l.', roles: ['SUPPLIER'] }, select: { id: true } })
    await client.portalSettings.create({ data: { id: P9, partyId: P9, portalOn: true }, select: { id: true } })
  })
  await partnerPerson(people.anna, P2, ['supplier-orders', 'partner-approve', 'partner-upload'])
  await partnerPerson(people.otto, P9, ['supplier-orders', 'partner-approve', 'partner-upload'])
  const buyerUser = await addUser(h, seedTenant, { email: 'bianca.buyer@seed-a.example.com', role: 'buyer' })
  buyer = new Browser(h.app)
  expect((await buyer.signIn(NS, buyerUser.email, buyerUser.password)).status).toBe(200)
  await enrolTotp(h, buyer)
  freshGuard(h)
  anna = await signedIn(people.anna)
  otto = await signedIn(people.otto)
}, 240_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('N33 F3 — the ship notices filter bar (PR-8)', () => {
  let first: Json
  let second: Json
  let soon: Json
  let later: Json

  it('keeps the notices by order, by expected day and by state, beside the `?state=` chip', async () => {
    first = await confirmedOrder()
    second = await confirmedOrder()
    soon = await draftNotice(first, 3)
    later = await draftNotice(second, 25)

    expect(idsOf(await list(anna, ''))).toEqual([soon.id, later.id].sort())
    expect(idsOf(await list(anna, `order:${first.id}`))).toEqual([soon.id])
    expect(idsOf(await list(anna, `expectedOn>=${addDays(today(), 2)};expectedOn<=${addDays(today(), 4)}`))).toEqual([soon.id])
    expect(idsOf(await list(anna, 'expectedOn:none'))).toEqual([])
    expect(idsOf(await list(anna, 'state:DRAFT'))).toEqual([soon.id, later.id].sort())
    expect(idsOf(await list(anna, 'state:ANNOUNCED,IN_TRANSIT'))).toEqual([])
    // The chip and the term together: both narrow.
    expect(idsOf(await list(anna, `order:${second.id}`, 'DRAFT'))).toEqual([later.id])
    expect(idsOf(await list(anna, `order:${second.id}`, 'ANNOUNCED'))).toEqual([])
  })

  it('counts each state under the term', async () => {
    const one = await list(anna, `order:${first.id}`)
    expect(one.counts).toMatchObject({ DRAFT: 1, ANNOUNCED: 0, IN_TRANSIT: 0, RECEIVED: 0, RECEIVED_WITH_DIFFERENCES: 0, CANCELLED: 0 })
    expect((await list(anna, '')).counts).toMatchObject({ DRAFT: 2 })
    expect(priceTraces(one)).toEqual([])
  })

  it('another supplier finds nothing of these orders, and a field the list does not have is refused in words', async () => {
    const other = await list(otto, `order:${first.id}`)
    expect(other.items).toEqual([])
    expect(other.counts).toMatchObject({ DRAFT: 0 })
    for (const f of [`customer:${newId()}`, 'price:eq', `brand:${newId()}`]) {
      const refused = await anna.send('GET', `/portal/ship-notices?f=${encodeURIComponent(f)}`)
      expect(refused.status, f).toBe(400)
      expect(refused.body.error.issues.map((issue: Json) => issue.path)).toEqual(['query/f'])
    }
  })

  it('the bar’s orders are this supplier’s own, by the number the list shows; another supplier’s are none', async () => {
    const mine = await as(anna, 'GET', '/portal/list-filters/portal.ship-notices/order')
    expect(mine.choices.map((choice: Json) => [choice.value, choice.label]).sort()).toEqual(
      [
        [first.id, first.number],
        [second.id, second.number],
      ].sort(),
    )
    expect(priceTraces(mine)).toEqual([])
    expect((await as(otto, 'GET', '/portal/list-filters/portal.ship-notices/order')).choices).toEqual([])
    expect((await anna.send('GET', `/portal/list-filters/portal.ship-notices/order?party=${P9}`)).status).toBe(400)
  })
})
