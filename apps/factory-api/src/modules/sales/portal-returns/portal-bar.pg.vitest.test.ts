import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seed as seedCapa } from '../../../../../../packages/factory-db/seed/capa'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedReturnsGrid, type ReturnsGridFixture } from '../../../../../../packages/factory-db/src/testing/returns-grid'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * N33 (session 7 of the Owner round 2026-12-17): the filter bars of the customer's portal through the real app and the real portal
 * sign-in, on the seeds of the returns grid (testing/returns-grid.ts). The customer P1's buyer and quality person, another brand's
 * buyer (Brand Alpha of portalWorld: the brand wall), an office person. What the bar keeps on the server (Returns & claims: the cases
 * and the tabs' counts; My production: ONE term for the List and the Board), the choices door GET /portal/list-filters/:list/:field
 * (this party's own rows only, never a party asked, never for the office) and a term the list does not know (400). Every name,
 * number and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-returns`.
 */

let h: Harness
let grid: ReturnsGridFixture
const NS = 's7-portal-bar'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

const people = { buyer: 'bruna.buyer@seed-bar.example', quality: 'quirino.quality@seed-bar.example', other: 'olga.buyer@brand-alpha-bar.example' }
const browsers = {} as Record<keyof typeof people, Browser>
let office: Browser


/** The office person's role: the returns' rights; the price grain is the role's `grains`. */
const OFFICE: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.inspect', 'files.read', 'files.upload', 'files.manage', 'audit.read']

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

/** The grid as one browser reads it. */
const readGrid = (browser: Browser, query = 'tab=ALL') => ok(browser, `/portal/returns/grid?${query}`)
const caseIn = (answer: Json, returnId: string): Json | undefined => (answer.cases as Json[]).find((entry) => entry.id === returnId)

beforeAll(async () => {
  h = await startHarness('portal_bar')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedCapa({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  grid = await seedReturnsGrid({ db: h.database, namespace: NS })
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
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains, "requireMfa") VALUES ($1, $2, 'returns-desk-s7', 'Returns desk (test)', $3, $4, false)`, [newId(), T, ['home.view', ...OFFICE], ['price']])
  await addUser(h, tenant, { email: 'rita.returns.s7@example.com', role: 'returns-desk-s7' })
  office = new Browser(h.app)
  const signed = await office.signIn(NS, 'rita.returns.s7@example.com', 'quiet-harbour-lantern-58')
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

const choices = async (browser: Browser, list: string, field: string, query = ''): Promise<Json[]> => (await ok(browser, `/portal/list-filters/${list}/${field}${query}`)).choices as Json[]
const ids = (answer: Json): string[] => [...(answer.cases as Json[]).map((entry) => entry.id as string)].sort()
const countOf = (answer: Json, tab: string): number => (answer.tabs as Json[]).find((entry) => entry.tab === tab)!.count as number

describe('N33 — the portal bars', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('Returns & claims: the server keeps the cases of the term, and the tabs count only those', async () => {
    const all = await readGrid(browsers.buyer, 'tab=ALL')
    expect(ids(all)).toEqual(expect.arrayContaining([grid.freeReturnId, grid.soldReturnId]))
    // Only the returns: no complaint, and the ALL tab counts them.
    const returns = await readGrid(browsers.buyer, 'tab=ALL&f=kind:RETURN')
    expect(returns.complaints).toEqual([])
    expect(countOf(returns, 'ALL')).toBe((returns.cases as Json[]).length)
    // A reason of one row of the free return keeps that return, and the tabs follow.
    const reason = (caseIn(all, grid.freeReturnId)!.rows as Json[])[0]!.reason.code as string
    const byReason = await readGrid(browsers.buyer, `tab=ALL&f=reason:${reason}`)
    expect(ids(byReason)).toContain(grid.freeReturnId)
    expect((byReason.cases as Json[]).every((entry) => (entry.rows as Json[]).some((row) => row.reason.code === reason))).toBe(true)
    expect(countOf(byReason, 'ALL')).toBe((byReason.cases as Json[]).length + (byReason.complaints as Json[]).length)
    // Asked: REQUESTED only.
    const asked = await readGrid(browsers.buyer, 'tab=ALL&f=status:REQUESTED')
    expect((asked.cases as Json[]).every((entry) => entry.state === 'REQUESTED')).toBe(true)
    expect(ids(asked)).toContain(grid.freeReturnId)
    // A field the list does not know (the office's customer, its owner): refused in words, never a wider list.
    for (const f of [`customer:${P1}`, `owner:${P1}`, 'notAField:X']) expect((await browsers.buyer.get(`/portal/returns/grid?tab=ALL&f=${f}`)).status, f).toBe(400)
  })

  it('Returns & claims: the choices are this party’s own, named by its own numbers; another brand reads none of them', async () => {
    const own = { reason: await choices(browsers.buyer, 'portal.returns', 'reason'), order: await choices(browsers.buyer, 'portal.returns', 'order'), product: await choices(browsers.buyer, 'portal.returns', 'product') }
    expect(own.reason.length).toBeGreaterThan(0)
    // An order is named by the customer's own number and PO: never the office's series.
    expect(JSON.stringify(own.order)).not.toMatch(/SO-|SEED-SO/)
    const other = { reason: await choices(browsers.other, 'portal.returns', 'reason'), order: await choices(browsers.other, 'portal.returns', 'order'), product: await choices(browsers.other, 'portal.returns', 'product') }
    const text = JSON.stringify(other)
    for (const entry of [...own.order, ...own.product]) expect(text).not.toContain(entry.value as string)
    // P1's ids asked as picked answer nothing of them either.
    if (own.order.length > 0) {
      const picked = await choices(browsers.other, 'portal.returns', 'order', `?picked=${own.order.map((entry) => entry.value).join(',')}`)
      expect(picked.filter((entry) => own.order.some((mine) => mine.value === entry.value))).toEqual([])
    }
  })

  it('the choices door: the party is the session’s (a party asked is refused), an unknown list or field is 404, the office has no way in', async () => {
    expect((await browsers.other.get(`/portal/list-filters/portal.returns/order?party=${P1}`)).status).toBe(400)
    expect((await browsers.buyer.get('/portal/list-filters/portal.returns/status')).status).toBe(404) // fixed values: nothing to read
    expect((await browsers.buyer.get('/portal/list-filters/sales.returns/customer')).status).toBe(404) // the office's list
    expect((await browsers.buyer.get('/portal/list-filters/portal.returns/nothing')).status).toBe(404)
    expect([401, 403]).toContain((await office.get('/portal/list-filters/portal.returns/order')).status)
    // The office's door does not open the portal's lists.
    expect((await office.get('/list-filters/portal.returns/order')).status).toBe(404)
  })

  it('My production: ONE term keeps the same orders in the List and the Board; another brand’s products are never a choice', async () => {
    for (const f of ['', 'stage:READY,SEWING', 'waitingOn:YOU', 'problem:NONE', 'promised:late,none']) {
      const query = f ? `?f=${f}` : ''
      const list = await ok(browsers.buyer, `/portal/production${query}`)
      const board = await ok(browsers.buyer, `/portal/production/board${query}`)
      expect((board.items as Json[]).map((row) => row.id), f).toEqual((list.items as Json[]).map((row) => row.id))
      expect(list.count, f).toBe((list.items as Json[]).length)
    }
    const own = await choices(browsers.buyer, 'portal.production', 'product')
    const other = JSON.stringify(await choices(browsers.other, 'portal.production', 'product'))
    for (const entry of own) expect(other).not.toContain(entry.value as string)
    expect((await browsers.buyer.get('/portal/production?f=customer:X')).status).toBe(400)
    expect((await browsers.buyer.get('/portal/production/board?f=notAField:X')).status).toBe(400)
  })
})
