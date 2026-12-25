import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-s4-f8 (finish audit PORTAL H10 + PRODUCTS row 3, the lead's yes of 2026-12-04; prototype prod.js:153-167 `prodNew`, :43, :64,
 * :147-151) through the app's real routes and the real portal sign-in by code, on a throwaway PostgreSQL 17 database (row-level security
 * and the partner role's grants real). Seeds: core, pricing (SEED-JKT-01 in P1's catalogue, P1's own label), numbering.
 *   - "A new design… → Ask the factory": a DRAFT Style of P1 (brandPartyId = the session's party, the portal's company), revision 1 DRAFT,
 *     no office creator, a code of the brand's letters and random digits (never the name's "-2"); one key = one design; P1's "Your designs" lists it with "The factory works on it", its page
 *     opens (no colourway, no Order)
 *   - WALL: another brand never sees it (not in its list; its page, sizes and change asks: the same 404 as an unknown style); our range's
 *     drafts are never offered; a viewer may not ask for one (403)
 *   - D1 = A (next round PR-12, C1): a PLAIN customer (no BRAND role: a shop, a club, a person) makes its own design too — its brand
 *     that customer; P1 never sees it (the same 404)
 * Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs product/portal-designs`.
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
const NS = 'owr-s4-f8-portal-designs'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const jkt01 = idOf('product:style:JKT-01')
const people = { buyer: 'bea.buyer@customer-p1.example', viewer: 'vito.viewer@customer-p1.example', other: 'oscar.buyer@brand-alpha.example' }

let h: Harness
/** portalWorld's "Brand Alpha": a plain customer (roles CUSTOMER only, no BRAND), oscar's party. */
let otherBrand: string
let buyer: Browser
let viewer: Browser
let other: Browser

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let counter = 0
const key = (): string => `s4f8-${++counter}-${newId()}`

async function send(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, idempotencyKey: string = key()) {
  return browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': idempotencyKey } })
}
async function ok(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = method === 'GET' ? 200 : 201): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant, key: roleKey } }, select: { id: true } })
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

beforeAll(async () => {
  h = await startHarness('s4_portal_designs')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-pd', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  for (const kind of ['CONVERSATION', 'NOTIFICATION']) {
    await admin(
      `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
       SELECT $1, $2, $3, $4::"EmailIdentityKind", 'mail.seed-a.example.com', $5, 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $6, 'SUCCESS', 'SUCCESS', true
       WHERE NOT EXISTS (SELECT 1 FROM "EmailIdentity" WHERE "tenantId" = $2 AND "companyId" = $3 AND kind = $4::"EmailIdentityKind" AND "isDefault")`,
      [newId(), tenant, companyA, kind, kind === 'CONVERSATION' ? 'vendite@mail.seed-a.example.com' : 'avvisi@mail.seed-a.example.com', ses],
    )
  }
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  otherBrand = (await portalWorld(h, seedTenant)).partyId
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => {
    const settings = await client.portalSettings.findFirst({ where: { partyId: P1 }, select: { id: true } })
    if (settings) await client.portalSettings.update({ where: { id: settings.id }, data: { portalOn: true }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  // SEED-JKT-01 (P1's own label, priced by the pricing seed) offered today: ACTIVE, as portal-sizes.pg does.
  await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [jkt01])
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.other, otherBrand, ['customer-buyer'])
  freshGuard(h)
  buyer = await signedIn(people.buyer)
  viewer = await signedIn(people.viewer)
  other = await signedIn(people.other)
}, 900_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

describe('"A new design… → Ask the factory" makes the customer\'s own draft product (owr-s4-f8)', () => {
  let made: Json
  it('a DRAFT style of P1 in the portal\'s company, revision 1 DRAFT, no office creator, its code the brand\'s letters and random digits; one key = one design', async () => {
    const once = key()
    const first = await send(buyer, 'POST', '/portal/catalogue/designs', { name: 'Race suit 2027, blue', kind: 'suit' }, once)
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    made = first.body as Json
    expect(made.code).toMatch(/^[A-Z0-9]{2,}-\d{6}$/)
    const again = await send(buyer, 'POST', '/portal/catalogue/designs', { name: 'Race suit 2027, blue', kind: 'suit' }, once)
    expect(again.status).toBe(201)
    expect((again.body as Json).styleId).toBe(made.styleId)
    const [style] = await admin<Json>('SELECT status::text, "brandPartyId"::text AS brand, "companyId"::text AS company, "productType"::text AS type, "mtmAllowed", sizes, "createdById" FROM "Style" WHERE id = $1', [made.styleId])
    expect(style).toEqual({ status: 'DRAFT', brand: P1, company: companyA, type: 'SUIT', mtmAllowed: true, sizes: [], createdById: null })
    const revisions = await admin<Json>('SELECT revision, status::text FROM "StyleRevision" WHERE "styleId" = $1', [made.styleId])
    expect(revisions).toEqual([{ revision: 1, status: 'DRAFT' }])
    expect((await admin('SELECT id FROM "Style" WHERE code = $1', [made.code])).length).toBe(1)
    // the same name again (another press, another key): another code of the same shape, never a "-2" (it would tell that a name is taken)
    const second = (await ok(buyer, 'POST', '/portal/catalogue/designs', { name: 'Race suit 2027, blue', kind: 'suit' })).code as string
    expect(second).toMatch(/^[A-Z0-9]{2,}-\d{6}$/)
    expect(second).not.toBe(made.code)
  })

  it('P1 sees it in "Your designs" with "The factory works on it", and its page opens with no colourway (no Order)', async () => {
    const list = await ok(buyer, 'GET', '/portal/catalogue')
    const card = list.styles.find((entry: Json) => entry.id === made.styleId)
    expect(card).toMatchObject({ ownLabel: true, worksOnIt: true, colours: [], orders: 0 })
    const page = await ok(buyer, 'GET', `/portal/catalogue/${made.styleId}`)
    expect(page.style).toMatchObject({ id: made.styleId, worksOnIt: true, colourways: [], revision: null })
    // an offered product stays as it was: no flag
    expect(list.styles.find((entry: Json) => entry.id === jkt01)?.worksOnIt ?? false).toBe(false)
  })

  it('WALL: another brand never sees it — not in its list; its page, sizes and change asks answer as an unknown style', async () => {
    const list = await ok(other, 'GET', '/portal/catalogue')
    expect(list.styles.map((entry: Json) => entry.id)).not.toContain(made.styleId)
    for (const url of [`/portal/catalogue/${made.styleId}`, `/portal/catalogue/${made.styleId}/sizes`, `/portal/catalogue/${made.styleId}/change-asks`]) {
      expect((await send(other, 'GET', url)).status, url).toBe(404)
    }
  })

  it('WALL: our range\'s drafts are never offered; a viewer may not ask for a design (403) and writes nothing', async () => {
    const range = newId()
    await admin(`INSERT INTO "Style" (id, "tenantId", code, name, "productType", "sizeScaleId", sizes, "ppeCategory", "protectionSaid", status) SELECT $1, $2, 'F8-RANGE-DRAFT', 'Range draft (made up)', 'JACKET', "sizeScaleId", '{}', 'NOT_PPE', true, 'DRAFT' FROM "Style" WHERE id = $3`, [range, tenant, jkt01])
    expect((await ok(buyer, 'GET', '/portal/catalogue')).styles.map((entry: Json) => entry.id)).not.toContain(range)
    expect((await send(buyer, 'GET', `/portal/catalogue/${range}`)).status).toBe(404)
    const before = (await admin('SELECT id FROM "Style"')).length
    expect((await send(viewer, 'POST', '/portal/catalogue/designs', { name: 'Viewer design', kind: 'tee' })).status).toBe(403)
    expect((await admin('SELECT id FROM "Style"')).length).toBe(before)
  })
})

// D1 = A (next round PR-12, C1; the Owner's answer of 2026-12-18): every customer may use "New design", a brand or a plain customer.
describe('D1 = A: a plain customer (no BRAND role) makes its own design too', () => {
  let mine: Json
  it("oscar's customer holds no BRAND role; its New design is a DRAFT style of its own party, revision 1 DRAFT", async () => {
    const [party] = await admin<Json>('SELECT roles::text[] AS roles FROM "Party" WHERE id = $1', [otherBrand])
    expect(party!.roles).toEqual(['CUSTOMER'])
    const answer = await send(other, 'POST', '/portal/catalogue/designs', { name: 'Club jersey 2027 (made up)', kind: 'tee' })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    mine = answer.body as Json
    const [style] = await admin<Json>('SELECT status::text, "brandPartyId"::text AS brand, "companyId"::text AS company, "createdById" FROM "Style" WHERE id = $1', [mine.styleId])
    expect(style).toEqual({ status: 'DRAFT', brand: otherBrand, company: companyA, createdById: null })
    expect(await admin<Json>('SELECT revision, status::text FROM "StyleRevision" WHERE "styleId" = $1', [mine.styleId])).toEqual([{ revision: 1, status: 'DRAFT' }])
    const list = await ok(other, 'GET', '/portal/catalogue')
    expect(list.styles.find((entry: Json) => entry.id === mine.styleId)).toMatchObject({ ownLabel: true, worksOnIt: true })
  })

  it('a design whose name says it can protect is made, and nobody said "not protective" about it: the factory answers', async () => {
    for (const [name, kind, expected] of [['Protettore spalla (made up)', 'molded', { ppe: 'CATEGORY_II', said: false }], ['Portachiavi (made up)', 'molded', { ppe: 'NOT_PPE', said: true }]] as const) {
      const answer = await send(other, 'POST', '/portal/catalogue/designs', { name, kind })
      expect(answer.status, JSON.stringify(answer.body)).toBe(201)
      expect(await admin<Json>('SELECT "ppeCategory"::text AS ppe, "protectionSaid" AS said FROM "Style" WHERE id = $1', [(answer.body as Json).styleId])).toEqual([expected])
    }
  })

  it("WALL: another customer (P1's buyer) never sees it — not in its list; its page, sizes and change asks answer 404", async () => {
    expect((await ok(buyer, 'GET', '/portal/catalogue')).styles.map((entry: Json) => entry.id)).not.toContain(mine.styleId)
    for (const url of [`/portal/catalogue/${mine.styleId}`, `/portal/catalogue/${mine.styleId}/sizes`, `/portal/catalogue/${mine.styleId}/change-asks`]) {
      expect((await send(buyer, 'GET', url)).status, url).toBe(404)
    }
  })
})
