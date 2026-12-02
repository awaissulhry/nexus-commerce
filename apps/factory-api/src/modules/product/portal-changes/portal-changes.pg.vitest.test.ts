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
 * owr-s4-34 (full list row 12, design/full-list-2026-12-02/plan.md; the Owner's 3A of 2026-12-02; prototype prod.js:133-138 `prodChanges`,
 * :181 `prodChange`) through the app's real routes and the real portal sign-in by code, on a throwaway PostgreSQL 17 database (row-level
 * security and the partner role's grants real). Seeds: core, pricing (SEED-JKT-01 in P1's catalogue, P1's own label), numbering.
 *   - the Buyer asks on its own design: a product CHANGE REQUEST of source CUSTOMER (P1), numbered, title = reason = the words, no office
 *     creator, `change_request.raised` for the office; the page lists it (Open → Done → Closed as the office decides)
 *   - WALL: the list holds ONLY this party's asks made on the product page — never an office request (even of source CUSTOMER), a floor
 *     request, an order's design change, or another customer's; only words, time and state (no number, person, decision note)
 *   - WALL: another brand gets the same 404 for P1's design and writes nothing; a viewer reads, may not ask (NO_RIGHT, 403); a range
 *     product (not the customer's own design) may not take an ask (NOT_OWN, 403: the Owner's 3A)
 * Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs product/portal-changes`.
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
const NS = 'owr-s4-34-portal-changes'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const companyB = idOf('company:B')
const P1 = idOf('party:P1')
const jkt01 = idOf('product:style:JKT-01')
const people = { buyer: 'bea.buyer@customer-p1.example', viewer: 'vito.viewer@customer-p1.example', other: 'oscar.buyer@brand-alpha.example' }

let h: Harness
let buyer: Browser
let viewer: Browser
let other: Browser

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (set-up only: rows another module or time reaches). */
async function replica(text: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(text, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
let counter = 0
const key = (): string => `s434-${++counter}-${newId()}`
const asks = (styleId = jkt01) => `/portal/catalogue/${styleId}/change-asks`

async function send(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, idempotencyKey: string = key()) {
  return browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': idempotencyKey } })
}
async function ok(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = method === 'GET' ? 200 : 201): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const rowsOf = (styleId = jkt01) =>
  admin<{ id: string; source: string; partyId: string | null; title: string; reason: string; createdById: string | null; orderChangeRequestId: string | null; number: string | null; companyId: string; status: string }>(
    `SELECT id::text, source::text, "partyId"::text AS "partyId", title, reason, "createdById"::text AS "createdById", "orderChangeRequestId"::text AS "orderChangeRequestId", number, "companyId"::text AS "companyId", status::text FROM "ChangeRequest" WHERE "styleId" = $1 ORDER BY "createdAt", id`,
    [styleId],
  )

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
  h = await startHarness('s4_portal_changes')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-pc', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  for (const kind of ['CONVERSATION', 'NOTIFICATION']) {
    await admin(
      `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
       SELECT $1, $2, $3, $4::"EmailIdentityKind", 'mail.seed-a.example.com', $5, 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $6, 'SUCCESS', 'SUCCESS', true
       WHERE NOT EXISTS (SELECT 1 FROM "EmailIdentity" WHERE "tenantId" = $2 AND "companyId" = $3 AND kind = $4::"EmailIdentityKind" AND "isDefault")`,
      [newId(), tenant, companyA, kind, kind === 'CONVERSATION' ? 'vendite@mail.seed-a.example.com' : 'avvisi@mail.seed-a.example.com', ses],
    )
  }
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const otherBrand = (await portalWorld(h, seedTenant)).partyId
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

describe('the customer asks for a change of its own design (owr-s4-34, row 12)', () => {
  it('none yet: an empty list, and the Buyer may ask', async () => {
    expect(await ok(buyer, 'GET', asks())).toEqual({ asks: [], may: { ask: true, held: null } })
  })

  it('"Ask for the change": a product CHANGE REQUEST of source CUSTOMER for P1, numbered, title = reason = the words, no office creator; the office is told', async () => {
    const answer = await ok(buyer, 'POST', asks(), { words: '  A wider collar, please  ' })
    expect(answer.asks).toEqual([{ id: expect.any(String), words: 'A wider collar, please', state: 'OPEN', at: expect.any(String) }])
    expect(answer.may).toEqual({ ask: true, held: null })
    const [row] = await rowsOf()
    expect(row).toMatchObject({ id: answer.asks[0].id, source: 'CUSTOMER', partyId: P1, title: 'A wider collar, please', reason: 'A wider collar, please', createdById: null, orderChangeRequestId: null, status: 'OPEN' })
    expect(row!.number).toMatch(/\S/)
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'change_request.raised' AND subject = $2`, [tenant, row!.id])
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toMatchObject({ changeRequestId: row!.id, styleId: jkt01, source: 'CUSTOMER' })
    const audit = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'ChangeRequest' AND "recordId" = $1`, [row!.id])
    expect(audit.map((entry) => entry.after.by)).toEqual(['portal.product.askChange'])
  })

  it('the same Idempotency-Key twice makes ONE ask; empty words and 201 characters are refused (400)', async () => {
    const before = (await rowsOf()).length
    const same = key()
    expect((await send(buyer, 'POST', asks(), { words: 'Reflective piping on the back' }, same)).status).toBe(201)
    expect((await send(buyer, 'POST', asks(), { words: 'Reflective piping on the back' }, same)).status).toBe(201)
    expect((await rowsOf()).length).toBe(before + 1)
    expect((await send(buyer, 'POST', asks(), { words: '   ' })).status).toBe(400)
    expect((await send(buyer, 'POST', asks(), { words: 'x'.repeat(201) })).status).toBe(400)
    expect((await rowsOf()).length).toBe(before + 1)
  })

  it('newest first; the office decides: OPEN → DONE (accepted, done) and CLOSED (rejected)', async () => {
    const list = (await ok(buyer, 'GET', asks())).asks
    expect(list.map((entry: Json) => entry.words)).toEqual(['Reflective piping on the back', 'A wider collar, please'])
    await replica(`UPDATE "ChangeRequest" SET status = 'ACCEPTED' WHERE id = $1`, [list[1].id])
    await replica(`UPDATE "ChangeRequest" SET status = 'REJECTED' WHERE id = $1`, [list[0].id])
    expect((await ok(buyer, 'GET', asks())).asks.map((entry: Json) => entry.state)).toEqual(['CLOSED', 'DONE'])
    await replica(`UPDATE "ChangeRequest" SET status = 'DONE' WHERE id = $1`, [list[1].id])
    expect((await ok(buyer, 'GET', asks())).asks.map((entry: Json) => entry.state)).toEqual(['CLOSED', 'DONE'])
  })

  it('WALL: only this party\'s asks made on the product page — never an office request (even CUSTOMER), a floor request, an order\'s design change, or another customer\'s; only words, time and state', async () => {
    const shown = (await ok(buyer, 'GET', asks())).asks.map((entry: Json) => entry.id).sort()
    const others = { office: newId(), officeCustomer: newId(), floor: newId(), fromOrder: newId(), otherParty: newId() }
    const insert = (id: string, source: string, partyId: string | null, createdById: string | null, orderChangeRequestId: string | null, title: string) =>
      replica(
        `INSERT INTO "ChangeRequest" (id, "tenantId", "companyId", number, source, "partyId", "styleId", title, reason, "createdById", "orderChangeRequestId", "decisionNote") VALUES ($1, $2, $3, $4, $5::"ChangeRequestSource", $6, $7, $8, 'Internal: keep it quiet', $9, $10, 'Office only note')`,
        [id, tenant, companyA, `CR-WALL-${id}`, source, partyId, jkt01, title, createdById, orderChangeRequestId],
      )
    const [otherParty] = await admin<{ id: string }>(`SELECT id::text FROM "Party" WHERE "tenantId" = $1 AND id <> $2 ORDER BY id LIMIT 1`, [tenant, P1])
    await insert(others.office, 'OFFICE', null, newId(), null, 'Office: change the lining')
    await insert(others.officeCustomer, 'CUSTOMER', P1, newId(), null, 'Typed by the office for P1')
    await insert(others.floor, 'FLOOR', null, null, null, 'Floor: seam too tight')
    await insert(others.fromOrder, 'CUSTOMER', P1, newId(), newId(), 'Customer design change · from an order')
    await insert(others.otherParty, 'CUSTOMER', otherParty!.id, null, null, 'Another customer asks')
    const answer = await ok(buyer, 'GET', asks())
    expect(answer.asks.map((entry: Json) => entry.id).sort()).toEqual(shown)
    const body = JSON.stringify(answer)
    for (const words of ['Office: change the lining', 'Typed by the office for P1', 'Floor: seam too tight', 'from an order', 'Another customer asks', 'Internal: keep it quiet', 'Office only note', 'CR-']) expect(body, words).not.toContain(words)
    for (const entry of answer.asks) expect(Object.keys(entry).sort()).toEqual(['at', 'id', 'state', 'words'])
  })

  it('WALL (the lead, D 12): the same party\'s ask made in company B\'s portal — and B\'s decision on it — is absent from company A\'s list', async () => {
    const before = (await ok(buyer, 'GET', asks())).asks.map((entry: Json) => entry.id).sort()
    const inB = newId()
    // Made as company B's portal makes it (the system, no creator, numbered in B), on the same product and party; decided by B.
    await replica(
      `INSERT INTO "ChangeRequest" (id, "tenantId", "companyId", number, source, "partyId", "styleId", title, reason, "createdById", "orderChangeRequestId", status) VALUES ($1, $2, $3, $4, 'CUSTOMER', $5, $6, 'Asked in company B', 'Asked in company B', NULL, NULL, 'ACCEPTED')`,
      [inB, tenant, companyB, `CR-B-${inB}`, P1, jkt01],
    )
    const answer = await ok(buyer, 'GET', asks())
    expect(answer.asks.map((entry: Json) => entry.id).sort()).toEqual(before)
    expect(JSON.stringify(answer)).not.toContain('Asked in company B')
    // And every ask this portal made is numbered in company A (the portal's own company).
    const companies = await admin<{ companyId: string }>(`SELECT DISTINCT "companyId"::text AS "companyId" FROM "ChangeRequest" WHERE id = ANY($1::uuid[])`, [before])
    expect(companies.map((row) => row.companyId)).toEqual([companyA])
  })

  it('WALL: another brand gets the same 404 for P1\'s design (read and ask) and writes nothing; an unknown product 404', async () => {
    const before = (await rowsOf()).length
    expect((await send(other, 'GET', asks())).status).toBe(404)
    expect((await send(other, 'POST', asks(), { words: 'Not mine to ask' })).status).toBe(404)
    expect((await send(buyer, 'GET', asks(newId()))).status).toBe(404)
    expect((await send(buyer, 'POST', asks(newId()), { words: 'Unknown' })).status).toBe(404)
    expect((await rowsOf()).length).toBe(before)
  })

  it('a viewer reads the asks but may not ask (NO_RIGHT; the POST 403); nothing written', async () => {
    const before = (await rowsOf()).length
    const read = await ok(viewer, 'GET', asks())
    expect(read.may).toEqual({ ask: false, held: 'NO_RIGHT' })
    expect(read.asks.length).toBeGreaterThan(0)
    expect((await send(viewer, 'POST', asks(), { words: 'May I?' })).status).toBe(403)
    expect((await rowsOf()).length).toBe(before)
  })

  it('the Owner\'s 3A: a product of the factory\'s range (not the customer\'s own design) takes no ask (NOT_OWN; 403 in words)', async () => {
    const before = (await rowsOf()).length
    await replica(`UPDATE "Style" SET "brandPartyId" = NULL WHERE id = $1`, [jkt01])
    try {
      expect((await ok(buyer, 'GET', asks())).may).toEqual({ ask: false, held: 'NOT_OWN' })
      const refused = await send(buyer, 'POST', asks(), { words: 'A range change' })
      expect(refused.status).toBe(403)
      expect(JSON.stringify(refused.body)).toContain('A change is asked only on your own designs.')
      expect((await rowsOf()).length).toBe(before)
    } finally {
      await replica(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [jkt01, P1])
    }
    expect((await ok(buyer, 'GET', asks())).may).toEqual({ ask: true, held: null })
  })
})
