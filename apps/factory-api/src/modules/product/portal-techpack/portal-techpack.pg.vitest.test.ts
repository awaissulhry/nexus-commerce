import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { keysOf, partnerForbiddenKey } from '@nexus/factory-domain/product/techpack/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedSamples } from '../../../../../../packages/factory-db/seed/samples'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { TECH_PACK_OPEN_ACTION } from '../../sales/portal-samples/download'

/**
 * owr-s4-7s step 5 (round 38 techPortalCard, techPdfGet; R75 a; walk 134) through the app's real routes, the real portal sign-in by
 * code and a real office sign-in, on a throwaway PostgreSQL 17 database (row-level security and the partner role's grants real).
 * Seeds: the file store (FAKE) and the samples (SEED-JKT-01 and -02 are P1's private labels). The office makes copies of
 * SEED-JKT-01 revision 1 for each reader (two Customer ones); P1's buyer reads ONLY the Customer PDFs of its own design — labels
 * N.x, Superseded, parts — and opens one (today's brand-copy open: logged, a 60 s address); another brand, a range style and an
 * unknown id are the same 404; another reader's PDF or another style's PDF is not found. No person, no factory code.
 * Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs product/portal-techpack`. Written, not run
 * (Owner rule: checks at the end).
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
const NS = 'owr-s4-7s-portal-techpack'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const people = { buyer: 'bea.buyer@customer-p1.example', other: 'oscar.buyer@brand-alpha.example', manager: 'pino.pm@seed-a.example.com' }

let h: Harness
let manager: Browser
let buyer: Browser
let other: Browser
let jacket1 = ''
let jacket2 = ''
let rev1 = ''
const copies = { brand: '', brandNewer: '', internal: '', workshop: '', jacket2Brand: '' }

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
let counter = 0
const key = (): string => `s47s-${++counter}-${newId()}`

async function as(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method as never, url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': key() } })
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
  h = await startHarness('owr_s4_7s_portal_techpack')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedSamples({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-tp', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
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
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.other, otherBrand, ['customer-buyer'])
  const user = await addUser(h, seedTenant, { email: people.manager, role: 'production_manager' })
  manager = new Browser(h.app)
  expect((await manager.signIn(NS, user.email, user.password)).status).toBe(200)
  await enrolTotp(h, manager)
  jacket1 = (await one('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [tenant, 'SEED-JKT-01'])).id
  jacket2 = (await one('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [tenant, 'SEED-JKT-02'])).id
  rev1 = (await one('SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = 1', [jacket1])).id
  const rev2 = (await one('SELECT id FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY revision DESC LIMIT 1', [jacket2])).id
  // The office's copies (the make route): two Customer ones (the newer supersedes the older), an internal and a workshop one.
  const make = async (styleId: string, revisionId: string, body: Json) => (await as(manager, 'POST', `/product/styles/${styleId}/revisions/${revisionId}/tech-pack/pdf`, { language: 'en', companyId: companyA, ...body }, 201)).pdf.version.id as string
  copies.brand = await make(jacket1, rev1, { audience: 'BRAND', sections: ['COVER', 'BOM', 'SIZE_SPEC'] })
  copies.internal = await make(jacket1, rev1, { audience: 'INTERNAL', sections: ['COVER', 'BOM'] })
  copies.workshop = await make(jacket1, rev1, { audience: 'SUBCONTRACTOR', sections: ['COVER', 'BOM'] })
  copies.brandNewer = await make(jacket1, rev1, { audience: 'BRAND', sections: ['COVER', 'BOM'] })
  copies.jacket2Brand = await make(jacket2, rev2, { audience: 'BRAND', sections: ['COVER'] })
  freshGuard(h)
  buyer = await signedIn(people.buyer)
  other = await signedIn(people.other)
}, 900_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

describe("the customer's tech packs on its own design (owr-s4-7s step 5)", () => {
  it('lists only the Customer PDFs, newest first, with the design\'s label, Superseded and parts — no person, no factory code', async () => {
    const { packs } = await as(buyer, 'GET', `/portal/catalogue/${jacket1}/tech-packs`)
    expect(packs.map((pack: Json) => [pack.id, pack.label, pack.superseded, pack.parts])).toEqual([
      [copies.brandNewer, '1.3', false, 2],
      [copies.brand, '1.0', true, 3],
    ])
    expect(packs.map((pack: Json) => pack.id)).not.toContain(copies.internal)
    expect(packs.map((pack: Json) => pack.id)).not.toContain(copies.workshop)
    expect([...keysOf(packs)].filter(partnerForbiddenKey)).toEqual([])
    expect(JSON.stringify(packs)).not.toMatch(/SEED-JKT-01|createdBy|code/)
  })

  it('another brand, an unknown id: the same 404', async () => {
    const theirs = await other.send('GET' as never, `/portal/catalogue/${jacket1}/tech-packs`, undefined, {})
    expect(theirs.status).toBe(404)
    const unknown = await buyer.send('GET' as never, `/portal/catalogue/${newId()}/tech-packs`, undefined, {})
    expect(unknown.status).toBe(404)
    // A range style (no brand) is not the customer's design either.
    const [range] = await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND "brandPartyId" IS NULL LIMIT 1`, [tenant])
    if (range) expect((await buyer.send('GET' as never, `/portal/catalogue/${range.id}/tech-packs`, undefined, {})).status).toBe(404)
  })

  it('opens a Customer PDF of this design (logged, a 60 s address, no factory code); another reader\'s or another style\'s is not found', async () => {
    const opened = await as(buyer, 'POST', `/portal/catalogue/${jacket1}/tech-packs/${copies.brandNewer}/download`, { mode: 'download' })
    expect(opened.techPack).toMatchObject({ id: copies.brandNewer, revision: 1, language: 'en' })
    expect(opened.techPack).not.toHaveProperty('styleCode')
    expect(opened.download).toMatchObject({ mode: 'download', method: 'GET' })
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE action = $1 AND after->>'generatedDocumentId' = $2`, [TECH_PACK_OPEN_ACTION, copies.brandNewer])
    expect(audit).toHaveLength(1)
    for (const documentId of [copies.internal, copies.workshop, copies.jacket2Brand]) {
      const refused = await buyer.send('POST' as never, `/portal/catalogue/${jacket1}/tech-packs/${documentId}/download`, { mode: 'download' }, { headers: { 'idempotency-key': key() } })
      expect(refused.status, documentId).toBe(404)
    }
    const theirs = await other.send('POST' as never, `/portal/catalogue/${jacket1}/tech-packs/${copies.brandNewer}/download`, { mode: 'download' }, { headers: { 'idempotency-key': key() } })
    expect(theirs.status).toBe(404)
  })
})
