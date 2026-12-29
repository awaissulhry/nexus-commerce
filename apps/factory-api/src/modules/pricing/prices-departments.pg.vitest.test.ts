import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules' // owr-s4-23: the office discard's held words
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedShipping } from '../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { seedSecondBrand, type SecondBrand } from '../../../../../packages/factory-db/src/testing/second-brand'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'

/**
 * owr-s4-20d (look S4 K17, P1 / P8; prototype js/sheet.js:127 `deptBar(o)` after the order's name): the Prices reads carry each ORDER row's
 * department bar — `departments: [{ no, state }]` from S2's ONE rule (sales/portal-orders/departments.ts `orderDepartmentsIn`) — behind the
 * walls that rule has today. On the local stack, through the real app: the factory-db seeds up to shipping (brand A = SEED-C1 / P1 with
 * SEED-SO-0001/0002/0003; SEED-SO-0003 in work with no basket yet: its lines' route, the first department NOW) and the second brand's
 * fixture (Seed Brand Two, SEED-SO-B001), both portals on, a buyer of each signed in by code; the office through test sessions on the
 * same database (a second app, `x-test-session`). Every name is made up.
 *
 *   DP-1  the field: at the portal each ORDER row says the SAME departments as the portal orders list (GET /portal/sales-orders/sheet),
 *         at the office the SAME as the office orders sheet (GET /sales/orders/sheet) — the ONE rule, numbers and states only; a DRAFT /
 *         SENT row none (null)
 *   DP-2  the portal's share level: a "Status" customer reads no department on any row (the rows stay the same)
 *   DP-3  the brand wall: brand A never reads brand B's orders or departments, nor B A's (portal); an office reader limited to one
 *         customer reads only that customer's rows and bars
 *   DP-4  the production wall at the office: orders.view OR workorders.view on the customer reads the bars; a price reader without
 *         either (pricelists.view + the price grain only) reads the same rows with no department
 *   DS    owr-s4-23 (S2's yes 2026-12-01): the office read's `mayDiscard` on each DRAFT row = S2's office discard rule (orders.manage on
 *         the customer AND an office person started it): a draft the office started → true; the customer's own draft → false; no
 *         orders.manage → false; only DRAFT rows; the portal none — and S2's own DELETE agrees (the customer's draft held, the office's gone)
 *
 * Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/prices-departments`. Written, not run (Owner rule: checks at the end).
 */

let h: Harness
let officeApp: FastifyInstance
let tenant: TestTenant
let second: SecondBrand
const NS = 'owr-s4-20d-departments'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const orderId = (number: string) => one<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [T, number]).then((row) => row.id)
/** owr-s2-21: the customer's share level (a new PortalSettings row starts at STATUS), set past the API. */
const setLevel = (partyId: string, level: 'STATUS' | 'PROGRESS' | 'GATES' | 'QUALITY') => admin(`UPDATE "PortalSettings" SET "productionLevel" = $2::"ProductionShareLevel", version = version + 1 WHERE "partyId" = $1`, [partyId, level])

// ---- the portal: a buyer of each brand (the price grain: the Prices read answers only a price holder) ------------------------------
const people = { buyer: 'bice.buyer@owr-s4-20d.example.com', beta: 'berta.buyer@owr-s4-20d-two.example.com' } as const
const browsers = {} as Record<keyof typeof people, Browser>

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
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

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

// ---- the office: test sessions on the same database --------------------------------------------------------------------------
const OFFICE = ['works', 'floorLead', 'pricesOnly', 'onlyBrandTwo'] as const
type OfficeKey = (typeof OFFICE)[number]
const officePeople = Object.fromEntries(OFFICE.map((key) => [key, seedUuid(NS, `office:${key}`)])) as Record<OfficeKey, string>
const PRICES = ['pricelists.view', 'money.price', 'files.read'] as const
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const sessionOf = (key: OfficeKey, permissions: readonly string[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId: officePeople[key], grants: [grant(permissions, parties)] })
const SESSIONS: Record<OfficeKey, () => SessionContext> = {
  // The production wall held: orders.view (+ the Sales template's order rights) and workorders.view — the office sheet's reader too.
  works: () => sessionOf('works', [...PRICES, 'orders.view', 'orders.manage', 'workorders.view', 'threads.read', 'threads.post', 'sales.inquiries.view']),
  // The wall's other half alone: workorders.view (the office sheet's `seesProduction` is orders.view OR workorders.view).
  floorLead: () => sessionOf('floorLead', [...PRICES, 'workorders.view']),
  // A price reader outside the production wall (Finance's price pages: pricelists.view + the price grain, no order or work right).
  pricesOnly: () => sessionOf('pricesOnly', [...PRICES]),
  // The production wall and prices, limited to the second brand only.
  onlyBrandTwo: () => sessionOf('onlyBrandTwo', [...PRICES, 'orders.view', 'workorders.view'], [second.partyId]),
}
async function office(who: OfficeKey, url: string): Promise<Json> {
  const answer = await officeApp.inject({ method: 'GET', url, headers: { 'x-test-session': who } })
  expect(answer.statusCode, `${who} ${url}: ${answer.body.slice(0, 300)}`).toBe(200)
  return answer.json() as Json
}

/** The rows of a Prices read by id, and its ORDER rows' departments. */
const rowsById = (read: Json): Map<string, Json> => new Map((read.orders as Json[]).map((row) => [row.id as string, row]))
const barsOf = (read: Json): Map<string, unknown> => new Map((read.orders as Json[]).filter((row) => row.kind === 'ORDER').map((row) => [row.id as string, row.departments ?? null]))

/** Every step of every bar: its number and state only (never a worker, a team, a work order or a basket). */
function onlyNumbersAndStates(read: Json): void {
  for (const row of read.orders as Json[]) {
    expect(row, row.id).toHaveProperty('departments')
    if (row.departments === null) continue
    for (const step of row.departments as Json[]) {
      expect(Object.keys(step).sort()).toEqual(['no', 'state'])
      expect(Number.isInteger(step.no)).toBe(true)
      expect(['DONE', 'NOW', 'TO_COME']).toContain(step.state)
    }
  }
  expect(JSON.stringify((read.orders as Json[]).map((row) => row.departments))).not.toMatch(/WO-|SEED-|worker|team|basket/i)
}

beforeAll(async () => {
  h = await startHarness('s4_prices_depts')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  second = await seedSecondBrand({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-owr-s4-20d', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    for (const partyId of [P1, second.partyId]) {
      const settings = await client.portalSettings.findUnique({ where: { id: partyId }, select: { id: true, version: true } })
      if (settings) await client.portalSettings.update({ where: { id: partyId }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
      else await client.portalSettings.create({ data: { id: partyId, partyId, portalOn: true }, select: { id: true } })
    }
  })
  await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.beta, second.partyId, ['customer-buyer'])
  for (const person of Object.keys(people) as (keyof typeof people)[]) browsers[person] = await signedIn(people[person])
  // The office people, as rows (their sessions name them) — written with the database's rules off.
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const key of OFFICE) await h.db.admin.query(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`, [officePeople[key], T, `owr-s4-20d.${key.toLowerCase()}@example.com`, `Made-up ${key}`])
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
  officeApp = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    // owr-s4-23: the harness's office sign-in, so S2's office DELETE answers (without it: 503 `not_ready`), as walk-gaps.pg (owr-s2-fx7) does.
    { database: h.database, officeAuth: h.auth, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session']) as OfficeKey]?.() ?? null) },
  )
  for (const partyId of [P1, second.partyId]) await setLevel(partyId, 'PROGRESS') // the departments are read from PROGRESS on (owr-s2-21)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await officeApp?.close()
  await h?.close()
}, 60_000)

describe('DP-1 the field: the ONE rule at both doors', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the portal: each ORDER row says the same departments as the portal orders list; the order in work its route with the first department NOW; a request none', async () => {
    const prices = await ok(browsers.buyer, '/portal/pricing/prices')
    const list = await ok(browsers.buyer, '/portal/sales-orders/sheet?chip=ALL')
    const listed = new Map((list.items as Json[]).filter((item) => item.kind === 'ORDER').map((item) => [item.id as string, item.departments ?? null]))
    const bars = barsOf(prices)
    expect(bars.size).toBeGreaterThan(0)
    for (const [id, departments] of bars) if (listed.has(id)) expect(departments, id).toEqual(listed.get(id))
    // SEED-SO-0003 (in work, no basket yet): its lines' route, the first department NOW (the portal list's pin, portal-sheet.pg).
    const inWork = await orderId('SEED-SO-0003')
    expect(bars.get(inWork)).toEqual([{ no: expect.any(Number), state: 'NOW' }])
    // A request (DRAFT / SENT) is no order: none.
    for (const row of prices.orders as Json[]) if (row.kind !== 'ORDER') expect(row.departments, row.id).toBeNull()
    onlyNumbersAndStates(prices)
  })

  it('the office: each ORDER row says the same departments as the office orders sheet (the production wall held); a request none', async () => {
    const prices = await office('works', `/pricing/prices?partyId=${P1}`)
    const sheet = await office('works', '/sales/orders/sheet?limit=100')
    const listed = new Map((sheet.rows as Json[]).filter((row) => row.kind === 'ORDER').map((row) => [row.id as string, row.departments ?? null]))
    const bars = barsOf(prices)
    expect(bars.size).toBeGreaterThan(0)
    for (const [id, departments] of bars) if (listed.has(id)) expect(departments, id).toEqual(listed.get(id))
    const inWork = await orderId('SEED-SO-0003')
    expect(bars.get(inWork)).toEqual([{ no: expect.any(Number), state: 'NOW' }])
    expect([...bars.values()].some((departments) => Array.isArray(departments) && departments.length > 0)).toBe(true)
    for (const row of prices.orders as Json[]) if (row.kind !== 'ORDER') expect(row.departments, row.id).toBeNull()
    onlyNumbersAndStates(prices)
    // owr-s4-f6 (row 17; prototype sheet.js:105): each ORDER line says its slowest basket's department (a number; none in work: null)
    // and, at the office only, whether one of its baskets has a problem.
    const officeLines = (prices.orders as Json[]).filter((row) => row.kind === 'ORDER').flatMap((row) => row.lines as Json[])
    expect(officeLines.length).toBeGreaterThan(0)
    for (const line of officeLines) {
      expect(line.where.department === null || Number.isInteger(line.where.department), line.lineId).toBe(true)
      expect(typeof line.where.problem, line.lineId).toBe('boolean')
    }
    expect(officeLines.some((line) => Number.isInteger(line.where.department))).toBe(true)
  })

  it('a tab shows its rows with their bars; the count and the KPIs never needed one (unchanged by the bar)', async () => {
    const all = await ok(browsers.buyer, '/portal/pricing/prices')
    for (const tab of ['neq', 'open', 'eq'] as const) {
      const read = await ok(browsers.buyer, `/portal/pricing/prices?tab=${tab}`)
      for (const row of read.orders as Json[]) expect(row.departments ?? null, `${tab} ${row.id}`).toEqual(rowsById(all).get(row.id)?.departments ?? null)
    }
    expect((await ok(browsers.buyer, '/portal/pricing/prices/not-equal')).notEqual).toBe(all.kpis.notEqual)
  })
})

describe('DP-2 the portal share level', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a customer at "Status" reads no department on any row; the rows stay the same; back at PROGRESS the bar returns', async () => {
    const shared = await ok(browsers.buyer, '/portal/pricing/prices')
    expect([...barsOf(shared).values()].some((departments) => Array.isArray(departments) && departments.length > 0)).toBe(true)
    await setLevel(P1, 'STATUS')
    try {
      const status = await ok(browsers.buyer, '/portal/pricing/prices')
      expect((status.orders as Json[]).map((row) => row.id)).toEqual((shared.orders as Json[]).map((row) => row.id))
      for (const row of status.orders as Json[]) expect(row.departments, row.id).toBeNull()
      expect(JSON.stringify((status.orders as Json[]).map((row) => row.departments))).not.toMatch(/NOW|DONE|TO_COME/)
      // owr-s4-f6: nor any piece row's department; the portal never reads the problem flag
      for (const line of (status.orders as Json[]).filter((row) => row.kind === 'ORDER').flatMap((row) => row.lines as Json[])) {
        expect(line.where?.department ?? null, line.lineId).toBeNull()
        expect(line.where ?? {}, line.lineId).not.toHaveProperty('problem')
      }
    } finally {
      await setLevel(P1, 'PROGRESS')
    }
    expect(barsOf(await ok(browsers.buyer, '/portal/pricing/prices'))).toEqual(barsOf(shared))
  })
})

describe('DP-3 the brand wall', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('brand A never reads brand B’s orders or departments; B reads only its own, the same bar as its own orders list', async () => {
    const a = await ok(browsers.buyer, '/portal/pricing/prices')
    const b = await ok(browsers.beta, '/portal/pricing/prices')
    const aIds = new Set((a.orders as Json[]).map((row) => row.id as string))
    const bIds = new Set((b.orders as Json[]).map((row) => row.id as string))
    expect(bIds.has(second.salesOrderId)).toBe(true)
    expect(aIds.has(second.salesOrderId)).toBe(false)
    for (const id of aIds) expect(bIds.has(id), id).toBe(false)
    for (const word of [second.salesOrderId, 'SEED-SO-B001', 'Seed Brand Two']) expect(JSON.stringify(a), word).not.toContain(word)
    for (const number of ['SEED-SO-0001', 'SEED-SO-0002', 'SEED-SO-0003']) expect(JSON.stringify(b), number).not.toContain(await orderId(number))
    // B's bar is B's own orders list's (the ONE rule, read for B's party only).
    const bList = await ok(browsers.beta, '/portal/sales-orders/sheet?chip=ALL')
    const bListed = new Map((bList.items as Json[]).filter((item) => item.kind === 'ORDER').map((item) => [item.id as string, item.departments ?? null]))
    for (const [id, departments] of barsOf(b)) if (bListed.has(id)) expect(departments, id).toEqual(bListed.get(id))
    onlyNumbersAndStates(b)
  })

  it('an office reader limited to the second brand reads only its rows and bars — none of brand A’s', async () => {
    const read = await office('onlyBrandTwo', '/pricing/prices')
    for (const row of read.orders as Json[]) expect(row.customer?.id, row.id).toBe(second.partyId)
    for (const number of ['SEED-SO-0001', 'SEED-SO-0002', 'SEED-SO-0003']) expect(rowsById(read).has(await orderId(number)), number).toBe(false)
    const all = barsOf(await office('works', '/pricing/prices'))
    for (const [id, departments] of barsOf(read)) expect(departments, id).toEqual(all.get(id) ?? null)
  })
})

describe('DP-4 the production wall at the office', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('workorders.view alone reads the bars (orders.view OR workorders.view, as the office orders sheet)', async () => {
    const works = barsOf(await office('works', `/pricing/prices?partyId=${P1}`))
    const floor = barsOf(await office('floorLead', `/pricing/prices?partyId=${P1}`))
    expect(floor).toEqual(works)
  })

  it('a price reader without orders.view or workorders.view reads the same rows with no department at all', async () => {
    const works = await office('works', `/pricing/prices?partyId=${P1}`)
    const priced = await office('pricesOnly', `/pricing/prices?partyId=${P1}`)
    expect((priced.orders as Json[]).map((row) => row.id)).toEqual((works.orders as Json[]).map((row) => row.id))
    expect([...barsOf(works).values()].some((departments) => Array.isArray(departments) && departments.length > 0)).toBe(true)
    for (const row of priced.orders as Json[]) expect(row.departments, row.id).toBeNull()
    expect(JSON.stringify((priced.orders as Json[]).map((row) => row.departments))).not.toMatch(/NOW|DONE|TO_COME/)
    // The prices themselves are the same (the bar is the only difference).
    expect(priced.kpis).toEqual(works.kpis)
  })
})

// owr-s4-23 (S2's yes 2026-12-01; prototype js/sheet.js:127 the draft's bin `maySell()`; lead af: honest UI) — the office read says, on each
// DRAFT row, whether this person may delete it: S2's office discard rule (sales/portal-ordering requests.ts `mayOn`: orders.manage on the
// customer AND `officeStartedIds`). Last in the file: it adds two drafts for P1.
describe('DS owr-s4-23 — who may delete each office DRAFT row (mayDiscard)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a draft the office started → true; the customer’s own → false; without orders.manage → false; only DRAFT rows; the portal none; S2’s DELETE agrees', async () => {
    // the customer's own draft (P1's buyer, at the portal)
    const theirs = await browsers.buyer.post('/portal/order-requests', {})
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(201)
    const customerDraft = { id: theirs.body.request.id as string, version: theirs.body.request.version as number }
    // a draft the office started for the same customer ("works": orders.manage, an OFFICE user row)
    const started = await officeApp.inject({ method: 'POST', url: '/sales/order-requests', headers: { 'x-test-session': 'works', 'idempotency-key': newId() }, payload: { companyId: companyA, partyId: P1, subject: 'Made-up: rain covers for the team' } })
    expect(started.statusCode, started.body.slice(0, 300)).toBe(201)
    const officeDraft = { id: (started.json() as Json).request.id as string, version: (started.json() as Json).request.version as number }

    // orders.manage on P1: the office's draft may go, the customer's may not
    const works = rowsById(await office('works', `/pricing/prices?partyId=${P1}`))
    expect(works.get(officeDraft.id)?.kind).toBe('DRAFT')
    expect(works.get(officeDraft.id)?.mayDiscard).toBe(true)
    expect(works.get(customerDraft.id)?.kind).toBe('DRAFT')
    expect(works.get(customerDraft.id)?.mayDiscard).toBe(false)
    // only a DRAFT row carries it
    for (const row of works.values()) if (row.kind !== 'DRAFT') expect(row, row.id).not.toHaveProperty('mayDiscard')

    // no orders.manage (pricelists.view + the price grain only): false on both, the office's own draft too
    const priced = rowsById(await office('pricesOnly', `/pricing/prices?partyId=${P1}`))
    expect(priced.get(officeDraft.id)?.mayDiscard).toBe(false)
    expect(priced.get(customerDraft.id)?.mayDiscard).toBe(false)

    // the portal door sends none, on any row
    const portal = await ok(browsers.buyer, '/portal/pricing/prices')
    for (const row of portal.orders as Json[]) expect(row, row.id).not.toHaveProperty('mayDiscard')

    // S2's own office DELETE: the customer's draft is held — owr-s2-ov1a (BLOCKS A4; the Owner 12-04): no longer a refusal but the
    // warning override/CUSTOMER_DRAFT (409), passed with a reason below; the office's own draft goes (and leaves the read)
    const held = await officeApp.inject({ method: 'DELETE', url: `/sales/order-requests/${customerDraft.id}?version=${customerDraft.version}`, headers: { 'x-test-session': 'works', 'idempotency-key': newId() } })
    expect(held.statusCode, held.body.slice(0, 300)).toBe(409)
    expect((held.json() as Json).error.issues).toEqual([{ path: 'override/CUSTOMER_DRAFT', message: OFFICE_DRAFT_WORDS.CUSTOMER_DRAFT.en, words: OFFICE_DRAFT_WORDS.CUSTOMER_DRAFT }])
    const gone = await officeApp.inject({ method: 'DELETE', url: `/sales/order-requests/${officeDraft.id}?version=${officeDraft.version}`, headers: { 'x-test-session': 'works', 'idempotency-key': newId() } })
    expect(gone.statusCode, gone.body.slice(0, 300)).toBe(200)
    expect(gone.json()).toEqual({ discarded: true, withdrawn: false })
    const after = rowsById(await office('works', `/pricing/prices?partyId=${P1}`))
    expect(after.has(officeDraft.id)).toBe(false)
    expect(after.get(customerDraft.id)?.mayDiscard).toBe(false)
    // owr-s2-ov1a: "Delete the draft" anyway — the POST door with a reason: the customer's draft goes, the reason on the audit row.
    const override = { reason: 'The customer asked us by mail to drop this draft (made up).', codes: ['CUSTOMER_DRAFT'] }
    const short = await officeApp.inject({ method: 'POST', url: `/sales/order-requests/${customerDraft.id}/discard`, payload: { version: customerDraft.version, override: { reason: 'no', codes: ['CUSTOMER_DRAFT'] } }, headers: { 'x-test-session': 'works', 'idempotency-key': newId() } })
    expect(short.statusCode, short.body.slice(0, 300)).toBe(400)
    const anyway = await officeApp.inject({ method: 'POST', url: `/sales/order-requests/${customerDraft.id}/discard`, payload: { version: customerDraft.version, override }, headers: { 'x-test-session': 'works', 'idempotency-key': newId() } })
    expect(anyway.statusCode, anyway.body.slice(0, 300)).toBe(200)
    expect(anyway.json()).toEqual({ discarded: true, withdrawn: false })
    const [audit] = (await h.db.admin.query(`SELECT after FROM "AuditLog" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1 AND after ? 'discarded'`, [customerDraft.id])).rows
    expect(audit?.after.overridden).toEqual(override)
    expect(rowsById(await office('works', `/pricing/prices?partyId=${P1}`)).has(customerDraft.id)).toBe(false)
  })
})
