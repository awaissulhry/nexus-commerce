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
 * N33 F3 (PR-8) — the filter bar of the supplier's purchase orders on the local stack: a throwaway PostgreSQL 17 database from the
 * migrations (row-level security and the partner role's column grants are real), the real app with an office buyer who sends orders,
 * and two suppliers signed in to the portal by e-mail code (FAKE mailbox). The term keeps the orders by state, article and next
 * delivery; the chips, "to confirm" and the chip the list opens with are counted under it; another supplier's articles find nothing
 * there, and the bar's choices are this supplier's own articles, never a price. Every name, number and price is made up.
 * Written, not run (Owner rule: checks at the end). Run with `node scripts/factory/run-pg-tests.mjs modules/purchasing/portal-orders`.
 */

let h: Harness
let buyer: Browser
let anna: Browser
let otto: Browser
const NS = 'po-bar'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA1 = seedId('site:A1')
const P2 = seedId('party:P2')
const P9 = newId()
const leather = seedId('product:item:leather')
const protector = seedId('product:item:protector')
const leatherBLK = seedId('product:item-colour:leather:BLK')
/**
 * The seeds' own order to P2 (seed/supply.ts SEED-PO-0001, made by seedProduction through inventory → supply): leather and protectors,
 * sent on 30 October 2026, confirmed for 13 November 2026 (history: the day never moves), partly received by seed/inventory.ts. It is
 * the supplier's order too, so every answer holds it where it belongs: PARTLY_RECEIVED, both articles, sent long ago, and late (its
 * lines still wait for goods after their confirmed day).
 */
const PO1 = seedId('link:P2:record')
const people = { anna: 'anna.orders@tannery-p2.example', otto: 'otto.orders@other-p9.example' }
const today = () => businessDate(h.clock.now())

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let counter = 0
const key = (label = 'k'): string => `pob-${label}-${++counter}-${newId()}`

async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'POST' ? { 'idempotency-key': key() } : {} })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const list = (browser: Browser, f: string, chip?: string) => as(browser, 'GET', `/portal/purchase-orders?f=${encodeURIComponent(f)}${chip ? `&chip=${chip}` : ''}`)
const idsOf = (answer: Json): string[] => answer.items.map((row: Json) => row.id).sort()
const chipCount = (answer: Json, chip: string): number => answer.chips.find((entry: Json) => entry.chip === chip).count

/** Every price-looking key in a JSON answer (none may reach a supplier: Owner answer C2). */
function priceTraces(body: unknown): string[] {
  const text = JSON.stringify(body)
  return [/price"\s*:/i, /unitPrice/i, /amount/i, /cost/i, /"6\.5/, /"4\.2/, /"5\.5/].filter((pattern) => pattern.test(text)).map(String)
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

/** An order for P2 at A1 with these lines, sent. */
async function sentOrder(lines: readonly Json[]): Promise<Json> {
  let draft = (await as(buyer, 'POST', '/purchasing/orders', { companyId: companyA, siteId: siteA1, partyId: P2, incoterms: 'EXW Seedville' }, 201)).order
  for (const line of lines) draft = (await as(buyer, 'POST', `/purchasing/orders/${draft.id}/lines`, { version: draft.version, ...line }, 201)).order
  return (await as(buyer, 'POST', `/purchasing/orders/${draft.id}/send`, { version: draft.version })).order
}

const leatherLine = () => ({ itemId: leather, itemColourId: leatherBLK, quantity: '105', uom: 'FT2', needDate: addDays(today(), 30) })
const protectorLine = (days: number) => ({ itemId: protector, quantity: '24', needDate: addDays(today(), days) })

beforeAll(async () => {
  h = await startHarness('po_bar')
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
  await partnerPerson(people.anna, P2, ['supplier-orders', 'partner-approve'])
  await partnerPerson(people.otto, P9, ['supplier-orders', 'partner-approve'])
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

describe('N33 F3 — the supplier’s orders filter bar (PR-8)', () => {
  // A: leather and protectors, sent (to confirm). B: protectors only, confirmed by the supplier. PO1: the seeds' (above).
  let a: Json
  let b: Json

  it('keeps the orders by state, by article and by next delivery', async () => {
    a = await sentOrder([leatherLine(), protectorLine(35)])
    b = await sentOrder([protectorLine(10)])
    const page = await as(anna, 'GET', `/portal/purchase-orders/${b.id}`)
    await as(anna, 'POST', `/portal/purchase-orders/${b.id}/confirm`, { version: page.order.version, mode: 'ALL_AS_ASKED' })

    expect(idsOf(await list(anna, '', 'ALL'))).toEqual([a.id, b.id, PO1].sort())
    expect(idsOf(await list(anna, 'state:CONFIRMED', 'ALL'))).toEqual([b.id])
    expect(idsOf(await list(anna, 'state:TO_CONFIRM,CONFIRMED', 'ALL'))).toEqual([a.id, b.id].sort())
    expect(idsOf(await list(anna, `material:${leather}`, 'ALL'))).toEqual([a.id, PO1].sort())
    expect(idsOf(await list(anna, `material:${protector}`, 'ALL'))).toEqual([a.id, b.id, PO1].sort())
    // A's next delivery is its leather's day (in 30 days), B's its protectors' (in 10); PO1's is 13 November, past and still waiting.
    expect(idsOf(await list(anna, `delivery>=${addDays(today(), 25)};delivery<=${addDays(today(), 31)}`, 'ALL'))).toEqual([a.id])
    expect(idsOf(await list(anna, 'delivery:late', 'ALL'))).toEqual([PO1])
    expect(idsOf(await list(anna, 'sent:today', 'ALL'))).toEqual([a.id, b.id].sort())
  })

  it('counts the chips under the term, and opens on the chip that has the orders it keeps', async () => {
    const leatherOnly = await list(anna, `material:${leather}`)
    expect(leatherOnly.chip).toBe('TO_CONFIRM')
    // A to confirm, PO1 partly delivered (and late).
    expect([chipCount(leatherOnly, 'ALL'), chipCount(leatherOnly, 'TO_CONFIRM'), chipCount(leatherOnly, 'CONFIRMED'), chipCount(leatherOnly, 'PARTLY_DELIVERED')]).toEqual([2, 1, 0, 1])
    expect(leatherOnly.counts).toEqual({ toConfirm: 1, late: 1 })
    // Nothing to confirm under the term: the list opens on every order the term keeps.
    const confirmed = await list(anna, 'state:CONFIRMED')
    expect(confirmed.chip).toBe('ALL')
    expect(idsOf(confirmed)).toEqual([b.id])
    expect([chipCount(confirmed, 'ALL'), chipCount(confirmed, 'TO_CONFIRM'), chipCount(confirmed, 'CONFIRMED')]).toEqual([1, 0, 1])
    // A chip asked stays beside the term.
    expect(idsOf(await list(anna, `material:${protector}`, 'CONFIRMED'))).toEqual([b.id])
    expect(priceTraces(confirmed)).toEqual([])
  })

  it('another supplier finds nothing of these articles, and a field the list does not have is refused in words', async () => {
    const other = await list(otto, `material:${leather}`, 'ALL')
    expect(other.items).toEqual([])
    expect(other.counts).toEqual({ toConfirm: 0, late: 0 })
    for (const f of [`customer:${newId()}`, 'price:eq', `brand:${newId()}`, 'amount>=1']) {
      const refused = await anna.send('GET', `/portal/purchase-orders?f=${encodeURIComponent(f)}`)
      expect(refused.status, f).toBe(400)
      expect(refused.body.error.issues.map((issue: Json) => issue.path)).toEqual(['query/f'])
    }
  })

  it('the bar’s articles are this supplier’s own, by code and name, never a price; another supplier’s are none', async () => {
    const mine = await as(anna, 'GET', '/portal/list-filters/portal.purchase-orders/material')
    expect(mine.choices.map((choice: Json) => choice.value).sort()).toEqual([leather, protector].sort())
    for (const choice of mine.choices) expect(choice.label).toMatch(/ · /)
    expect(priceTraces(mine)).toEqual([])
    expect((await as(otto, 'GET', '/portal/list-filters/portal.purchase-orders/material')).choices).toEqual([])
    // The party is always the session's: the door takes none.
    expect((await anna.send('GET', `/portal/list-filters/portal.purchase-orders/material?party=${P9}`)).status).toBe(400)
    // A field with fixed values has no choices to read.
    expect((await anna.send('GET', '/portal/list-filters/portal.purchase-orders/state')).status).toBe(404)
  })
})
