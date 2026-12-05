import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
// owr-s2-fx9: the pricing seed (it runs money, and money runs shipping): the price lists put SEED-JKT-01 / SEED-JKT-02 on P1's chain.
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from '../portal-orders/progress'
import { NEW_PRODUCT_NEEDS_COLOUR } from './requests'
import { callerFor } from '../../../core/command' // owr-buildc-f5f6s (row 13): the office's read of the draft
import { officeDraftView } from './office-drafts' // owr-buildc-f5f6s (row 13)

/**
 * owr-s2-2 P4 + P13 (R5 P4, P13; prototype core.js:499 "Remake of order 13"; sheet.js:67-87 a draft's cells type) on the local stack,
 * through the real app and the real portal sign-in by code (the seeds up to pricing: the brand SEED-C1 = P1, its orders SEED-SO-0001…3,
 * SEED-JKT-02 on the base list P1's list falls back to, SEED-JKT-01 on P1's list but a DRAFT style until the office makes it active;
 * another customer's portal on). Every name is made up. Tests WRITTEN, run at the end run (the Owner's rule):
 * `node scripts/factory/run-pg-tests.mjs portal-ordering/owr-s2-2`.
 * owr-s2-fx9: up to shipping only, no price list priced any style, so the catalogue was empty (P4 "SEED-JKT-02 is no longer sold.",
 * P13 "Not a style of your catalogue."); the catalogue test portal-ordering.pg seeds up to pricing and activates SEED-JKT-01 the same way.
 *
 *   P4    POST …/remake { version, yourNumber }: the customer's own order by its own number is copied into the draft (today's past-order
 *         copy) and the draft says `remakeOf` (by the customer's number); a number it has no order for: 404
 *   P13   PUT …/lines/:lineId { styleId, colourwayId }: another product of its catalogue on the SAME line (the version check); a new
 *         product without its colour: 400 in words; a product not in its catalogue: refused
 *   WALLS customer B never remakes A's order (its number is not B's) and never patches A's draft (404); no office series in the answers
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-s2-2-portal-ordering'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const people = { buyer: 'bea.buyer@owr-ordering.example.com', other: 'omar.buyer@owr-ordering-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const key of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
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

const call = (browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const one = async (sql: string, values: unknown[]): Promise<Json> => (await h.db.admin.query(sql, values)).rows[0] as Json
const S = { so2: '', so2Seq: 0, jkt01: '', jkt01Blk: '', jkt02: '', jkt02Blk: '' }

beforeAll(async () => {
  h = await startHarness('s22_portal_ordering') // a test database label holds at most 20 characters (factory-db testing/database.ts)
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
    const settings = await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true, version: true } })
    if (settings) await client.portalSettings.update({ where: { id: P1 }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  const so2 = await one(`SELECT id, "customerSeq" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [T])
  S.so2 = so2.id
  S.so2Seq = so2.customerSeq
  S.jkt01 = (await one(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-01'`, [T])).id
  S.jkt02 = (await one(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [T])).id
  S.jkt01Blk = (await one(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, S.jkt01])).id
  S.jkt02Blk = (await one(`SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = 'BLK'`, [T, S.jkt02])).id
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  forgetProgress()
  await h?.close()
})

/** A draft of the browser's party; its record. */
const draft = (browser: Browser, subject: string) => ok(browser, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)

describe('owr-s2-2 P4 Remake of order N', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the customer\'s own order by its own number is copied into the draft, and the draft says remakeOf', async () => {
    const made = await draft(browsers.buyer, `Remake of order ${S.so2Seq}`)
    const done = await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.request.id}/remake`, { version: made.request.version, yourNumber: S.so2Seq })
    expect(done.added).toBeGreaterThan(0)
    expect(done.request.remakeOf).toMatchObject({ id: S.so2, yourNumber: { seq: S.so2Seq } })
    const copied = (await h.db.admin.query(`SELECT count(*)::int AS n FROM "PortalOrderRequestLine" l JOIN "SalesOrderLine" s ON s.id = l."sourceOrderLineId" WHERE l."requestId" = $1 AND s."orderId" = $2`, [made.request.id, S.so2])).rows[0].n
    expect(copied).toBe(done.added)
    expect(JSON.stringify(done)).not.toMatch(/SEED-SO-\d|SEED-RQ-\d/)
  })

  it('a number the customer has no order for: 404; WALL: customer B never remakes A\'s order, nor into A\'s draft', async () => {
    const made = await draft(browsers.buyer, 'Remake of order 999999')
    expect((await call(browsers.buyer, 'POST', `/portal/order-requests/${made.request.id}/remake`, { version: made.request.version, yourNumber: 999_999 })).status).toBe(404)
    const theirs = await draft(browsers.other, `Remake of order ${S.so2Seq}`)
    const refused = await call(browsers.other, 'POST', `/portal/order-requests/${theirs.request.id}/remake`, { version: theirs.request.version, yourNumber: S.so2Seq })
    expect(refused.status).toBe(404)
    expect(JSON.stringify(refused.body)).not.toContain(S.so2)
    expect((await call(browsers.other, 'POST', `/portal/order-requests/${made.request.id}/remake`, { version: made.request.version, yourNumber: S.so2Seq })).status).toBe(404)
  })

  // owr-buildc-f5f6s (OFFICE-ORDERS row 13; P rec.js:110 "Remake of SEED-SO-0013"): the office names the past order by its OFFICE number.
  it('the office\'s read of that draft adds the past order\'s office number; the portal\'s read never; another customer\'s office role: not found', async () => {
    const made = await draft(browsers.buyer, `Remake of order ${S.so2Seq} (the office reads it)`)
    await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.request.id}/remake`, { version: made.request.version, yourNumber: S.so2Seq })
    const office = (parties: 'all' | string[]) => callerFor(h.database, { audience: 'office', tenantId: T, actorId: newId(), requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage'] as never, companies: 'all', sites: 'all', parties }] }) as never
    const read = (await officeDraftView(h.app, office('all'), made.request.id)) as Json
    expect(read.request.remakeOf).toMatchObject({ id: S.so2, number: 'SEED-SO-0002', yourNumber: { seq: S.so2Seq } })
    const portal = await ok(browsers.buyer, 'GET', `/portal/order-requests/${made.request.id}`)
    expect(portal.request.remakeOf).toMatchObject({ id: S.so2 })
    expect(portal.request.remakeOf.number).toBeUndefined()
    expect(JSON.stringify(portal)).not.toMatch(/SEED-SO-\d|SEED-RQ-\d/)
    await expect(officeDraftView(h.app, office([world.partyId]), made.request.id)).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('owr-s2-2 P13 another product on the same line', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('styleId with its colour: the SAME line names the new product; without its colour: 400 in words; B never patches A\'s draft', async () => {
    const made = await draft(browsers.buyer, 'Made-up one-line patch')
    const added = await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: S.jkt02, colourwayId: S.jkt02Blk, sizes: [{ size: '50', quantity: 2 }] }] })
    const lineId = added.request.lines[0].id
    const url = `/portal/order-requests/${made.request.id}/lines/${lineId}`
    const noColour = await call(browsers.buyer, 'PUT', url, { version: added.request.version, styleId: S.jkt01 })
    expect(noColour.status).toBe(400)
    expect((noColour.body as Json).error.message).toBe(NEW_PRODUCT_NEEDS_COLOUR)
    // owr-s2-fx9: a product not in its catalogue is refused — SEED-JKT-01 is still a DRAFT style (the product seed), so not sold.
    const notSold = await call(browsers.buyer, 'PUT', url, { version: added.request.version, styleId: S.jkt01, colourwayId: S.jkt01Blk })
    expect(notSold.status).toBe(400)
    expect((notSold.body as Json).error.message).toBe('Not a style of your catalogue.')
    // The office makes SEED-JKT-01 active (as portal-ordering.pg's catalogue case): it is sold at P1's own list price.
    await h.db.admin.query(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [S.jkt01])
    expect((await call(browsers.other, 'PUT', url, { version: added.request.version, styleId: S.jkt01, colourwayId: S.jkt01Blk })).status).toBe(404)
    const changed = await ok(browsers.buyer, 'PUT', url, { version: added.request.version, styleId: S.jkt01, colourwayId: S.jkt01Blk })
    expect(changed.request.lines.map((line: Json) => line.id)).toEqual([lineId])
    const row = (await h.db.admin.query(`SELECT "styleId", "colourwayId", "sourceOrderLineId" FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])).rows[0]
    expect(row).toMatchObject({ styleId: S.jkt01, colourwayId: S.jkt01Blk, sourceOrderLineId: null })
    // A stale version is the draft's 409.
    expect((await call(browsers.buyer, 'PUT', url, { version: added.request.version, styleId: S.jkt02, colourwayId: S.jkt02Blk })).status).toBe(409)
  })
})

describe('owr-s2-2 web C\'s ask: the portal order read names its request and its waiting design approval', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('order.requestId = the customer\'s own Draft/Sent order it came from; designApproval null when none waits; B never reads it', async () => {
    const from = (await h.db.admin.query(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "salesOrderId" = $2 ORDER BY "decidedAt" DESC NULLS LAST, id LIMIT 1`, [T, S.so2])).rows[0]
    const waiting = (await h.db.admin.query(`SELECT count(*)::int AS n FROM "ApprovalRequest" WHERE status = 'OPEN' AND kind IN ('ARTWORK', 'PROOF') AND ("recordId" = $1 OR "recordId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1))`, [S.so2])).rows[0].n
    const record = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${S.so2}`)
    expect(record.order.requestId).toBe(from?.id ?? null)
    if (waiting === 0) expect(record.order.designApproval).toBeNull()
    else expect(record.order.designApproval).toEqual({ requestId: expect.any(String) })
    expect(JSON.stringify(record.order)).not.toMatch(/SEED-RQ-\d|RQ-\d{4}/)
    expect((await call(browsers.other, 'GET', `/portal/sales-orders/${S.so2}`)).status).toBe(404)
  })
})
