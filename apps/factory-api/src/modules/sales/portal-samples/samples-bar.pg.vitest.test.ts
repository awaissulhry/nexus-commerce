import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedSamples, type SamplesSeed } from '../../../../../../packages/factory-db/seed/samples'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * N33 (session 7 of the Owner round 2026-12-17): the two filter bars of the brand's Samples page through the app's real routes and the
 * real portal sign-in, on a throwaway PostgreSQL 17 database from the migrations (row-level security and the partner role's grants are
 * real). Seeds: the samples (SEED-SR-0001 a FIT round of SEED-JKT-01 for the brand P1, SEED-SR-0003 a PRE_PRODUCTION round of SEED-JKT-02
 * for P1 under review, sent and received, with an OPEN request; two internal rounds; SEED-JKT-01 and -02 are P1's labels of season FW27).
 * GET /portal/samples?f= keeps the rounds and ?f2= the styles AFTER every row is built from every round (a style's stage and latest
 * round never follow the rounds' term), the counts stand under them and what waits follows neither; a term the lists do not know is
 * refused (400); the choices (GET /portal/list-filters/portal.samples.2/product, …/portal.samples/season) are this party's own, and a
 * second brand (Brand Alpha of portalWorld) reads none of them. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-samples`.
 */

vi.setConfig({ testTimeout: 90_000 })

type Json = Record<string, any>
const NS = 's7-samples-bar'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const people = { buyer: 'bruna.buyer@customer-p1-sbar.example', other: 'otto.buyer@brand-alpha-sbar.example' }

let h: Harness
let samples: SamplesSeed
let buyer: Browser
let other: Browser
/** A second brand: portalWorld's made-up customer (Brand Alpha). */
let otherBrand = ''
let jacket1 = ''
let jacket2 = ''

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!.replace('.', ' '), locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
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

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

/** The page under the rounds' term `f` and the styles' term `f2`. */
const page = (browser: Browser, terms: { f?: string; f2?: string } = {}): Promise<Json> => {
  const query = new URLSearchParams(Object.entries(terms).filter(([, value]) => value !== undefined) as [string, string][]).toString()
  return ok(browser, `/portal/samples${query ? `?${query}` : ''}`)
}
const idsOf = (rows: Json[]): string[] => rows.map((row) => row.id as string).sort()
const isOpen = (stage: string): boolean => stage !== 'DECIDED' && stage !== 'CANCELLED'
const choices = async (browser: Browser, list: string, field: string, query = ''): Promise<Json[]> => (await ok(browser, `/portal/list-filters/${list}/${field}${query}`)).choices as Json[]

beforeAll(async () => {
  h = await startHarness('samples_bar')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  samples = await seedSamples({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1`, [tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-sbar', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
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
  // The buyer reads the approvals (customer-buyer): the pre-production round waits for it.
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.other, otherBrand, ['customer-buyer'])
  jacket1 = (await one('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [tenant, 'SEED-JKT-01'])).id
  jacket2 = (await one('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [tenant, 'SEED-JKT-02'])).id
  freshGuard(h)
  buyer = await signedIn(people.buyer)
  other = await signedIn(people.other)
}, 900_000)

afterAll(async () => {
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('N33 — the rounds bar of Samples (f)', () => {
  it('keeps the rounds by each field; the counts stand under it; the styles and what waits do not follow it', async () => {
    const all = await page(buyer)
    expect(idsOf(all.rounds)).toEqual([samples.roundIds.fit, samples.roundIds.pp].sort())
    expect(all.counts).toMatchObject({ rounds: 2, open: 2 })

    const fit = await page(buyer, { f: 'kind:FIT' })
    expect(idsOf(fit.rounds)).toEqual([samples.roundIds.fit])
    expect(fit.counts).toEqual({ ...all.counts, rounds: 1, open: 1 })
    // A style's stage, latest round, next date and waiting read every round, whatever the rounds' term keeps.
    expect(fit.styles).toEqual(all.styles)
    expect(fit.waiting).toEqual(all.waiting)

    expect(idsOf((await page(buyer, { f: 'status:WAITING' })).rounds)).toEqual([samples.roundIds.pp])
    expect(idsOf((await page(buyer, { f: `product:${jacket1}` })).rounds)).toEqual([samples.roundIds.fit])
    expect(idsOf((await page(buyer, { f: `product:${jacket1},${jacket2}` })).rounds)).toEqual(idsOf(all.rounds))
    // Between fields AND.
    expect((await page(buyer, { f: `product:${jacket1};status:WAITING` })).rounds).toEqual([])
  })

  it('the days: due (late only while open, none), sent and received as the site’s days', async () => {
    const all = (await page(buyer)).rounds as Json[]
    const today = businessDate(h.clock.now())
    const late = all.filter((row) => row.dueDate !== null && row.dueDate < today && isOpen(row.stage)).map((row) => row.id as string)
    expect(idsOf((await page(buyer, { f: 'due:late' })).rounds)).toEqual(late.sort())
    expect(idsOf((await page(buyer, { f: 'due:none' })).rounds)).toEqual(all.filter((row) => row.dueDate === null).map((row) => row.id as string).sort())
    const pp = all.find((row) => row.id === samples.roundIds.pp)!
    const due = pp.dueDate as string
    expect(idsOf((await page(buyer, { f: `due>=${due};due<=${due}` })).rounds)).toEqual(all.filter((row) => row.dueDate === due).map((row) => row.id as string).sort())
    const sent = businessDate(new Date(pp.shipment.sentAt))
    const received = businessDate(new Date(pp.shipment.receivedAt))
    // The fit round has not been sent: only the pre-production round has those days.
    expect(idsOf((await page(buyer, { f: `sent>=${sent};sent<=${sent}` })).rounds)).toEqual([samples.roundIds.pp])
    expect(idsOf((await page(buyer, { f: `received>=${received};received<=${received}` })).rounds)).toEqual([samples.roundIds.pp])
  })
})

describe('N33 — the styles bar of Samples (f2)', () => {
  it('keeps the styles by each field; its count stands under it; the rounds do not follow it', async () => {
    const all = await page(buyer)
    const styles = all.styles as Json[]
    expect(styles.map((row) => row.code).sort()).toEqual(['SEED-JKT-01', 'SEED-JKT-02'])
    const fit = await page(buyer, { f2: 'stage:FIT' })
    expect((fit.styles as Json[]).map((row) => row.code)).toEqual(['SEED-JKT-01'])
    expect(fit.counts).toEqual({ ...all.counts, styles: 1 })
    expect(fit.rounds).toEqual(all.rounds)
    expect((await page(buyer, { f2: 'season:FW27' })).styles).toEqual(styles)
    expect((await page(buyer, { f2: 'season:SS30' })).styles).toEqual([])
    expect(idsOf((await page(buyer, { f2: 'needsYou:yes' })).styles)).toEqual(idsOf(styles.filter((row) => row.waiting > 0)))
    expect(idsOf((await page(buyer, { f2: 'next:none' })).styles)).toEqual(idsOf(styles.filter((row) => row.nextDate === null)))
    // Both terms at once: each keeps its own grid.
    const both = await page(buyer, { f: 'kind:FIT', f2: 'stage:PRE_PRODUCTION' })
    expect(idsOf(both.rounds)).toEqual([samples.roundIds.fit])
    expect((both.styles as Json[]).map((row) => row.code)).toEqual(['SEED-JKT-02'])
    expect(both.counts).toMatchObject({ rounds: 1, styles: 1 })
  })

  it('a term the lists do not know is refused (400): never a decision, an office number, a party or a price', async () => {
    for (const f of ['decision:APPROVED', 'number:SEED-SR-0001', `customer:${P1}`, 'stage:FIT', 'product:not-an-id', 'notAField:X']) expect((await buyer.get(`/portal/samples?f=${encodeURIComponent(f)}`)).status, f).toBe(400)
    for (const f2 of ['status:WAITING', 'price>=1', `product:${jacket1}`]) expect((await buyer.get(`/portal/samples?f2=${encodeURIComponent(f2)}`)).status, f2).toBe(400)
    expect((await buyer.get(`/portal/samples?party=${P1}`)).status).toBe(400)
  })
})

describe('N33 — the choices of the Samples bars', () => {
  it('the styles of the party’s rounds and the seasons of its own styles; another brand reads none, not even picked', async () => {
    const products = await choices(buyer, 'portal.samples.2', 'product')
    expect(products.map((entry) => entry.value).sort()).toEqual([jacket1, jacket2].sort())
    for (const entry of products) expect(entry.label).toMatch(/^SEED-JKT-0[12] · /)
    // Never the office's round series in a label.
    expect(JSON.stringify(products)).not.toMatch(/SEED-SR-/)
    expect(await choices(buyer, 'portal.samples', 'season')).toEqual([{ value: 'FW27', label: 'FW27' }])

    expect(await choices(other, 'portal.samples.2', 'product')).toEqual([])
    expect(await choices(other, 'portal.samples.2', 'product', `?picked=${jacket1},${jacket2}`)).toEqual([])
    expect(await choices(other, 'portal.samples', 'season')).toEqual([])
    expect((await page(other, { f: `product:${jacket1}` })).rounds).toEqual([])
    // The party is the session's; a field of fixed values has nothing to read.
    expect((await other.get(`/portal/list-filters/portal.samples.2/product?party=${P1}`)).status).toBe(400)
    expect((await buyer.get('/portal/list-filters/portal.samples.2/status')).status).toBe(404)
  })

  it('a round of the party on another brand’s label: that style is never a choice, and its rounds do not name it', async () => {
    await admin('UPDATE "Style" SET "brandPartyId" = $1 WHERE id = $2', [otherBrand, jacket2])
    try {
      expect((await choices(buyer, 'portal.samples.2', 'product')).map((entry) => entry.value)).toEqual([jacket1])
      const rounds = (await page(buyer, {})).rounds as Json[]
      expect(rounds.some((row) => row.style.id === jacket2)).toBe(true)
      for (const row of rounds.filter((entry) => entry.style.id === jacket2)) expect(row.style).toMatchObject({ code: '—', name: '—' })
      expect(JSON.stringify(rounds)).not.toMatch(/SEED-JKT-02/)
    } finally {
      await admin('UPDATE "Style" SET "brandPartyId" = $1 WHERE id = $2', [P1, jacket2])
    }
  })
})
