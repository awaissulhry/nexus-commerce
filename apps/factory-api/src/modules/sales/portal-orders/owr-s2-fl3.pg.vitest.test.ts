import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-s2-fl3 — the portal counts and lists a draft keeper's DRAFT orders (plan row 8, the Owner's yes 2026-12-02; design prod.js:34
 * `prodOrders` counts drafts — the card :148, the product page :72-85 — and ui.js:137 the menu's Orders count), on the local stack
 * through the real app and the real portal sign-in by code: the factory-db seeds up to pricing (the brand SEED-C1 = P1, its own label
 * SEED-JKT-02), P1's Buyer (keeps drafts), P1's Viewer (no draft right) and another customer's Buyer. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-orders/owr-s2-fl3`.
 *
 *   - the Buyer's draft with SEED-JKT-02 counts on the catalogue card and in the style read (+1), and is a row of the list with
 *     drafts=true (kind DRAFT, no number, status null, "Draft"), found by the product of its line, first, in `count` and the OPEN and
 *     ALL chips (never another chip); the menu's count (chip ALL, limit 1, drafts=true) holds it; without drafts=true the list is as before
 *   - the Viewer of the same customer: the card, the style read, the list and the menu's count never hold a draft
 *   - another customer's Buyer: never P1's draft (its list with drafts=true), and P1's design answers 404
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-s2-fl3-drafts'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)

const people = { buyer: 'bea.buyer@fl3-drafts.example.com', viewer: 'vera.viewer@fl3-drafts.example.com', other: 'oscar.buyer@fl3-drafts-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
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

const call = (browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

let jkt02: string, blk02: string

/** A draft of the browser's customer — with a catalogue line of SEED-JKT-02 black (2 × 50) unless `line` is false — its record. */
async function draft(browser: Browser, subject: string, line = true): Promise<Json> {
  const made = await ok(browser, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)
  if (!line) return made.request
  const added = await ok(browser, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
  return added.request
}

/** The style read's count (GET /portal/catalogue/:styleId, the product page's) and the card's (GET /portal/catalogue) of SEED-JKT-02. */
const styleOrders = async (browser: Browser): Promise<number> => (await ok(browser, 'GET', `/portal/catalogue/${jkt02}`)).style.orders as number
const cardOrders = async (browser: Browser): Promise<number> => ((await ok(browser, 'GET', '/portal/catalogue')).styles as Json[]).find((style) => style.id === jkt02)!.orders as number
/** GET /portal/sales-orders with a query. */
const list = (browser: Browser, query: string): Promise<Json> => ok(browser, 'GET', `/portal/sales-orders?${query}`)
const chipCount = (answer: Json, chip: string): number => (answer.chips as Json[]).find((entry) => entry.chip === chip)!.count as number
const drafted = (answer: Json): Json[] => (answer.items as Json[]).filter((row) => row.kind === 'DRAFT')
const BY_PRODUCT = `chip=ALL&q=${encodeURIComponent('SEED-JKT-02')}`

beforeAll(async () => {
  h = await startHarness('owr_s2_fl3_drafts')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    if (!(await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true } }))) await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  jkt02 = await styleId('SEED-JKT-02')
  blk02 = await colourwayId(jkt02, 'BLK')
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s2-fl3 — a draft keeper\'s DRAFT orders in the card, the product page\'s read and the menu\'s count', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the Buyer (keeps drafts): its draft with the product counts on the card and the style read, and is a row of the list with drafts=true', async () => {
    const before = { style: await styleOrders(browsers.buyer), card: await cardOrders(browsers.buyer), list: await list(browsers.buyer, `${BY_PRODUCT}&drafts=true`), plain: await list(browsers.buyer, BY_PRODUCT), menu: (await list(browsers.buyer, 'chip=ALL&limit=1&drafts=true')).count as number }
    // Its subject names no product: the list finds it by the product of its line (the list's own search).
    const made = await draft(browsers.buyer, 'Made-up club kit fl3')
    expect(await styleOrders(browsers.buyer)).toBe(before.style + 1)
    expect(await cardOrders(browsers.buyer)).toBe(before.card + 1)

    const after = await list(browsers.buyer, `${BY_PRODUCT}&drafts=true&pictures=true`)
    const row = (after.items as Json[]).find((item) => item.id === made.id)
    // D7: no number before its Send; no customer status yet; the Sheet's word; no price.
    expect(row).toMatchObject({ kind: 'DRAFT', number: null, yourNumber: null, status: null, words: { it: 'Bozza', en: 'Draft' }, subject: 'Made-up club kit fl3', orderedOn: null, nextShipment: null, needsYou: false })
    expect(row?.netAmount ?? null).toBeNull()
    expect(row).toHaveProperty('picture') // the ONE order picture rule (a Draft order is a request of the party)
    // first in the order, as the Orders page shows the drafts; counted in `count` and in OPEN and ALL only
    expect((after.items as Json[])[0]!.kind).toBe('DRAFT')
    expect(after.count).toBe(before.list.count + 1)
    expect(chipCount(after, 'ALL')).toBe(chipCount(before.list, 'ALL') + 1)
    expect(chipCount(after, 'OPEN')).toBe(chipCount(before.list, 'OPEN') + 1)
    for (const chip of ['REQUESTED', 'CONFIRMED', 'IN_PRODUCTION', 'DELIVERED', 'CANCELLED', 'DATE_MOVED']) expect(chipCount(after, chip), chip).toBe(chipCount(before.list, chip))
    expect(drafted(await list(browsers.buyer, `chip=DELIVERED&q=${encodeURIComponent('SEED-JKT-02')}&drafts=true`))).toEqual([])

    // Without drafts=true the list is as before (an older web; the sheet adds its drafts its own way).
    const plain = await list(browsers.buyer, BY_PRODUCT)
    expect(drafted(plain)).toEqual([])
    expect(plain.count).toBe(before.plain.count)

    // The menu's Orders count (chip ALL, one row read) holds it.
    expect((await list(browsers.buyer, 'chip=ALL&limit=1&drafts=true')).count).toBe(before.menu + 1)
  })

  it('the Buyer: a draft with no line of the product is not one of the product\'s rows; its subject still finds it', async () => {
    const bare = await draft(browsers.buyer, 'Made-up words only fl3', false)
    expect(drafted(await list(browsers.buyer, `${BY_PRODUCT}&drafts=true`)).map((row) => row.id)).not.toContain(bare.id)
    expect(drafted(await list(browsers.buyer, `chip=ALL&q=${encodeURIComponent('words only fl3')}&drafts=true`)).map((row) => row.id)).toEqual([bare.id])
  })

  it('the Viewer (no draft right): the card, the style read, the list and the menu\'s count never hold a draft', async () => {
    const before = { style: await styleOrders(browsers.viewer), card: await cardOrders(browsers.viewer), list: await list(browsers.viewer, `${BY_PRODUCT}&drafts=true`), menu: (await list(browsers.viewer, 'chip=ALL&limit=1&drafts=true')).count as number }
    await draft(browsers.buyer, 'Made-up second kit fl3')
    expect(await styleOrders(browsers.viewer)).toBe(before.style)
    expect(await cardOrders(browsers.viewer)).toBe(before.card)
    const after = await list(browsers.viewer, `${BY_PRODUCT}&drafts=true`)
    expect(drafted(after)).toEqual([])
    expect(after.count).toBe(before.list.count)
    expect(after.count).toBe((await list(browsers.viewer, BY_PRODUCT)).count)
    expect((await list(browsers.viewer, 'chip=ALL&limit=1&drafts=true')).count).toBe(before.menu)
    expect((await list(browsers.viewer, 'chip=ALL&limit=1&drafts=true')).count).toBe((await list(browsers.viewer, 'chip=ALL&limit=1')).count)
    // The Buyer's counts hold the drafts the Viewer's leave out.
    expect(await styleOrders(browsers.buyer)).toBeGreaterThan(await styleOrders(browsers.viewer))
  })

  it('WALLS: another customer\'s Buyer never reads P1\'s drafts (its list with drafts=true), and P1\'s design answers it 404', async () => {
    const mine = await draft(browsers.buyer, 'Made-up P1 only fl3')
    const theirs = await list(browsers.other, 'chip=ALL&drafts=true')
    expect((theirs.items as Json[]).map((row) => row.id)).not.toContain(mine.id)
    expect(JSON.stringify(theirs)).not.toContain('Made-up P1 only fl3')
    expect((await call(browsers.other, 'GET', `/portal/catalogue/${jkt02}`)).status).toBe(404)
    // its own draft is its own row, never P1's
    const own = await draft(browsers.other, 'Made-up other brand fl3', false)
    expect(drafted(await list(browsers.other, 'chip=ALL&drafts=true')).map((row) => row.id)).toContain(own.id)
    expect(drafted(await list(browsers.buyer, 'chip=ALL&drafts=true')).map((row) => row.id)).not.toContain(own.id)
  })
})
