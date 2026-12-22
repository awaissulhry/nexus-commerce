import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seed as seedCapa } from '../../../../../../packages/factory-db/seed/capa'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedReturnsGrid } from '../../../../../../packages/factory-db/src/testing/returns-grid'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * N33 (session 7 of the Owner round 2026-12-17): the filter bar of the customer's Orders & requests through the real app and the real
 * portal sign-in, on the seeds of the returns grid (testing/returns-grid.ts: the customer P1's orders). P1's buyer and quality person,
 * another brand's buyer (Brand Alpha of portalWorld: the brand wall), an office person. The server keeps the rows of the term BEFORE
 * the search and the page: the sheet's rows and count, its next page, its file and the requests beside it (GET /portal/inquiries);
 * the product choices are this party's own; a term the list does not know is refused (400). Every name, number and amount is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-orders`.
 */

let h: Harness
const NS = 's7-orders-bar'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

const people = { buyer: 'bruna.buyer@seed-obar.example', quality: 'quirino.quality@seed-obar.example', other: 'olga.buyer@brand-alpha-obar.example' }
const browsers = {} as Record<keyof typeof people, Browser>
let office: Browser


/** An office person's role (it only shows that the office has no way into the portal's lists); the price grain is the role's `grains`. */
const OFFICE: Permission[] = ['sales.returns.view', 'files.read', 'audit.read']

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
}

/** One sign-in by the mailed code: a new session each time. */
async function codeIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return browser
}

/** A person's first sign-in, with the terms read. */
async function signedIn(email: string): Promise<Browser> {
  const browser = await codeIn(email)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

beforeAll(async () => {
  h = await startHarness('orders_bar')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedCapa({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedReturnsGrid({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload'])
  await partnerPerson(people.quality, P1, ['customer-quality'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer', 'partner-upload'])
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains, "requireMfa") VALUES ($1, $2, 'orders-desk-s7', 'Orders desk (test)', $3, $4, false)`, [newId(), T, ['home.view', ...OFFICE], ['price']])
  await addUser(h, tenant, { email: 'otto.orders.s7@example.com', role: 'orders-desk-s7' })
  office = new Browser(h.app)
  const signed = await office.signIn(NS, 'otto.orders.s7@example.com', 'quiet-harbour-lantern-58')
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

const sheet = (browser: Browser, query = '') => ok(browser, `/portal/sales-orders/sheet?chip=ALL${query}`)
const idsOf = (answer: Json): string[] => (answer.items as Json[]).map((row) => row.id as string)
const choices = async (browser: Browser, field: string, query = ''): Promise<Json[]> => (await ok(browser, `/portal/list-filters/portal.orders/${field}${query}`)).choices as Json[]

describe('N33 — the Orders & requests bar', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the sheet keeps the rows of the term before its page: its rows, its count and its next page', async () => {
    const all = await sheet(browsers.buyer)
    expect((all.items as Json[]).length).toBeGreaterThan(0)
    const orders = await sheet(browsers.buyer, '&f=kind:ORDER')
    expect((orders.items as Json[]).every((row) => row.kind === 'ORDER')).toBe(true)
    const status = (all.items as Json[])[0]!.status as string
    const one = await sheet(browsers.buyer, `&f=status:${status}`)
    expect((one.items as Json[]).every((row) => row.status === status)).toBe(true)
    expect(one.count).toBe((one.items as Json[]).length)
    // A kind the sheet's own rows never have: nothing, and nothing counted.
    const none = await sheet(browsers.buyer, '&f=kind:INQUIRY')
    expect(none.items).toEqual([])
    expect(none.count).toBe(0)
    // The next page under the term: no row twice, none skipped.
    const first = await sheet(browsers.buyer, '&f=kind:ORDER&limit=1&offset=0')
    const second = await sheet(browsers.buyer, '&f=kind:ORDER&limit=1&offset=1')
    if (orders.count > 1) {
      expect(idsOf(second)).toHaveLength(1)
      expect(idsOf(second)).not.toEqual(idsOf(first))
    }
    // What only the rows' windows and news say is read on the server too.
    for (const f of ['unread:yes', 'waits:you', 'waits:other', 'needsYou:yes', 'promised:late,none', 'ordered:last-30-days']) {
      const kept = await sheet(browsers.buyer, `&f=${f}`)
      expect(idsOf(kept).every((id) => idsOf(all).includes(id)), f).toBe(true)
    }
  })

  it('the requests beside the orders and the file follow the term; a term the list does not know is refused everywhere', async () => {
    const requests = await ok(browsers.buyer, '/portal/inquiries?state=ALL&limit=200')
    const kept = await ok(browsers.buyer, '/portal/inquiries?state=ALL&limit=200&f=kind:INQUIRY')
    expect(kept.rows).toEqual(requests.rows)
    expect((await ok(browsers.buyer, '/portal/inquiries?state=ALL&limit=200&f=kind:ORDER')).rows).toEqual([])
    expect((await browsers.buyer.get('/portal/sales-orders/sheet/download?chip=ALL&f=kind:INQUIRY&format=CSV')).status).toBe(200)
    for (const url of ['/portal/sales-orders/sheet?chip=ALL&f=', '/portal/sales-orders?chip=ALL&f=', '/portal/sales-orders/sheet/download?chip=ALL&format=CSV&f=', '/portal/inquiries?state=ALL&f='])
      for (const f of [`customer:${P1}`, 'price>=1', 'notAField:X']) expect((await browsers.buyer.get(`${url}${f}`)).status, `${url}${f}`).toBe(400)
  })

  it('the product choices are this party’s own; another brand reads none of them, not even picked; the party is the session’s', async () => {
    const own = await choices(browsers.buyer, 'product')
    const other = await choices(browsers.other, 'product')
    for (const entry of own) expect(JSON.stringify(other)).not.toContain(entry.value as string)
    if (own.length > 0) {
      const picked = await choices(browsers.other, 'product', `?picked=${own.map((entry) => entry.value).join(',')}`)
      expect(picked.filter((entry) => own.some((mine) => mine.value === entry.value))).toEqual([])
      // A product of the term keeps only rows that hold it.
      const kept = await sheet(browsers.buyer, `&f=product:${own[0]!.value}`)
      expect(kept.count).toBe((kept.items as Json[]).length)
    }
    expect((await browsers.other.get(`/portal/list-filters/portal.orders/product?party=${P1}`)).status).toBe(400)
    expect((await browsers.buyer.get('/portal/list-filters/portal.orders/status')).status).toBe(404) // fixed values: nothing to read
    expect([401, 403]).toContain((await office.get('/portal/list-filters/portal.orders/product')).status)
    expect((await office.get('/list-filters/portal.orders/product')).status).toBe(404)
  })
})
