import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { acceptRequest, confirmRequest, officeRequestView } from './office'

/**
 * owr-s2-22 — "Your order n" for a SENT portal order (lead 14, 2026-11-30; design prototype core.js:352 `portalNo`), on the local
 * stack through the real app and the real portal sign-in by code: the factory-db seeds up to pricing (the brand SEED-C1 = P1, its own
 * label SEED-JKT-02), P1's buyer and another customer's buyer; the office decides through the module's functions. Every name and
 * number is made up. Written, not run (the Owner's rule); run with `node scripts/factory/run-pg-tests.mjs portal-ordering/owr-s2-22`.
 *
 *   - a draft has none (D7): its record, the list of requests and the sheet's DRAFT row say no number
 *   - Send gives the customer's next number of its ONE series with its orders: the record, the list, the orders list and the sheet say
 *     "Your order n" (`yourNumber { seq, words }`), a number alone finds it, and no answer holds an office series (SO- / RQ- / SH-)
 *   - Send gives it once: Take it back shows none (a draft again), the Send after keeps the SAME number; a Send meanwhile takes the next
 *   - another customer's numbers start at its own next and never move P1's; P1's request is not found for it
 *   - Confirm: the order made from the request says the SAME number in the portal; the accepted request too; the office keeps its RQ-
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owr-s2-22-portal-no'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const SERIES = /\b(SO|RQ|SH)-\d/

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)
/** The customer's highest own number in company A: of its orders and of its requests (the ONE series). */
const highest = async (partyId: string): Promise<number> =>
  Number(
    (
      await one<{ n: number }>(
        `SELECT greatest((SELECT coalesce(max("customerSeq"), 0) FROM "SalesOrder" WHERE "tenantId" = $1 AND "companyId" = $2 AND "partyId" = $3),
                         (SELECT coalesce(max("customerSeq"), 0) FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "companyId" = $2 AND "partyId" = $3)) AS n`,
        [T, companyA, partyId],
      )
    ).n,
  )
const yours = (seq: number) => ({ seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })

const people = { buyer: 'bea.buyer@portal-no.example.com', other: 'oscar.buyer@portal-no-two.example.com' }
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

const call = (browser: Browser, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' || method === 'DELETE' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const officeId = newId()
const office = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage', 'money.price'], companies: 'all', sites: 'all', parties: 'all' }] })

let jkt02: string, blk02: string

/** A draft of the browser's customer (with a catalogue line for P1's buyer: SEED-JKT-02 black, 2 × 50), its record. */
async function draft(browser: Browser, subject: string, line = true): Promise<Json> {
  const made = await ok(browser, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)
  if (!line) return made.request
  const added = await ok(browser, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
  return added.request
}
/** Send a draft: its record after the send. */
const send = async (browser: Browser, request: Json): Promise<Json> => (await ok(browser, 'POST', `/portal/order-requests/${request.id}/send`, { version: request.version })).request
const listRow = async (browser: Browser, id: string): Promise<Json | undefined> => ((await ok(browser, 'GET', '/portal/order-requests?status=ALL')).requests as Json[]).find((row) => row.id === id)
const ordersRow = async (browser: Browser, id: string, q = ''): Promise<Json | undefined> => ((await ok(browser, 'GET', `/portal/sales-orders?chip=ALL${q ? `&q=${encodeURIComponent(q)}` : ''}`)).items as Json[]).find((row) => row.id === id)
// owr-f1-s2: the sheet lists the DRAFT rows only when asked with drafts=true (owb- po1.1, sheet.ts: an older web reads no DRAFT kind) —
// the web asks it so; without it a draft has no row to read.
const sheetRow = async (browser: Browser, id: string): Promise<Json | undefined> => ((await ok(browser, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')).items as Json[]).find((row) => row.id === id)
const seqOf = async (table: 'PortalOrderRequest' | 'SalesOrder', id: string) => (await one<{ seq: number | null }>(`SELECT "customerSeq" AS seq FROM "${table}" WHERE id = $1`, [id])).seq

beforeAll(async () => {
  h = await startHarness('owr_s2_22_portal_no')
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
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  // The office's commands (callerFor) run on the real clock: the harness just behind it (a decision is never before the send).
  h.clock.set(new Date(Date.now() - 2_000))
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

describe('"Your order n" for a SENT portal order (owr-s2-22)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a draft has none (D7): its record, the list of requests and the sheet’s DRAFT row', async () => {
    const made = await draft(browsers.buyer, 'Made-up draft, no number')
    expect(made.yourNumber).toBeNull()
    expect(await seqOf('PortalOrderRequest', made.id)).toBeNull()
    expect((await listRow(browsers.buyer, made.id))?.yourNumber).toBeNull()
    const row = await sheetRow(browsers.buyer, made.id)
    expect(row).toMatchObject({ kind: 'DRAFT', number: null, yourNumber: null })
  })

  it('Send gives the next of the customer’s ONE series: "Your order n" on the record, the lists and the sheet; a number alone finds it; no office series', async () => {
    const next = (await highest(P1)) + 1
    const sent = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up spring jackets'))
    expect(sent).toMatchObject({ status: 'SENT', number: null, yourNumber: yours(next) })
    expect(await seqOf('PortalOrderRequest', sent.id)).toBe(next)
    expect((await listRow(browsers.buyer, sent.id))?.yourNumber).toEqual(yours(next))
    expect(await ordersRow(browsers.buyer, sent.id)).toMatchObject({ kind: 'REQUEST', number: null, yourNumber: yours(next) })
    expect(await sheetRow(browsers.buyer, sent.id)).toMatchObject({ kind: 'REQUEST', number: null, yourNumber: yours(next) })
    // pg-s1 S1.3's search: a number alone ("7", "#7") is the customer's own number — the sent order is found by it now.
    expect(await ordersRow(browsers.buyer, sent.id, String(next))).toBeDefined()
    expect(await ordersRow(browsers.buyer, sent.id, `#${next}`)).toBeDefined()
    // The portal series wall still holds: no SO- / RQ- / SH- in any of these answers.
    for (const url of [`/portal/order-requests/${sent.id}`, '/portal/order-requests?status=ALL', '/portal/sales-orders?chip=ALL', '/portal/sales-orders/sheet?chip=ALL']) {
      expect(JSON.stringify(await ok(browsers.buyer, 'GET', url)), url).not.toMatch(SERIES)
    }
  })

  it('Send gives it once: Take it back shows none, the Send after keeps the SAME number; a Send meanwhile takes the next', async () => {
    const sent = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up taken back'))
    const n = sent.yourNumber.seq as number
    const back = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${sent.id}/take-back`, { version: sent.version })).request
    expect(back).toMatchObject({ status: 'DRAFT', yourNumber: null })
    expect(await seqOf('PortalOrderRequest', sent.id)).toBe(n) // kept in the database, shown again once sent
    const meanwhile = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up meanwhile'))
    expect(meanwhile.yourNumber).toEqual(yours(n + 1))
    const again = await send(browsers.buyer, back)
    expect(again.yourNumber).toEqual(yours(n))
    // A second press of the same Send: refused (already sent), the number unchanged.
    expect((await call(browsers.buyer, 'POST', `/portal/order-requests/${sent.id}/send`, { version: back.version })).status).toBeGreaterThanOrEqual(400)
    expect(await seqOf('PortalOrderRequest', sent.id)).toBe(n)
  })

  it('another customer: its own next, never moving P1’s; P1’s request is not found for it, its lists name none of P1’s', async () => {
    const mineBefore = await highest(P1)
    const theirsBefore = await highest(world.partyId)
    const theirs = await send(browsers.other, await draft(browsers.other, 'Made-up other brand order', false))
    expect(theirs.yourNumber).toEqual(yours(theirsBefore + 1))
    expect(await highest(P1)).toBe(mineBefore)
    const mine = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up after the other brand'))
    expect(mine.yourNumber).toEqual(yours(mineBefore + 1))
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${mine.id}`)).status).toBe(404)
    const listed = (await ok(browsers.other, 'GET', '/portal/order-requests?status=ALL')).requests as Json[]
    expect(listed.map((row) => row.id)).not.toContain(mine.id)
    expect(((await ok(browsers.other, 'GET', '/portal/sales-orders?chip=ALL')).items as Json[]).map((row) => row.id)).not.toContain(mine.id)
  })

  it('Confirm: the order made from the request says the SAME number in the portal; the accepted request too; the office keeps its RQ-', async () => {
    const sent = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up confirmed order'))
    const n = sent.yourNumber.seq as number
    // The office door: its RQ- number, and the customer's own number beside it.
    const officeView = await officeRequestView(office(), sent.id)
    expect(officeView.request.number).toBe((await one<{ number: string }>('SELECT number FROM "PortalOrderRequest" WHERE id = $1', [sent.id])).number)
    const decided = await acceptRequest(office(), sent.id, { version: sent.version, as: 'ORDER' })
    expect(decided.request.status).toBe('ACCEPTED')
    const orderId = (await one<{ salesOrderId: string }>('SELECT "salesOrderId" FROM "PortalOrderRequest" WHERE id = $1', [sent.id])).salesOrderId
    expect(await seqOf('SalesOrder', orderId)).toBe(n)
    const record = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}`)
    expect(record.order.yourNumber).toEqual(yours(n))
    expect(await listRow(browsers.buyer, sent.id)).toMatchObject({ status: 'ACCEPTED', yourNumber: yours(n), salesOrder: { id: orderId, number: `Your order ${n}` } })
    expect((await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)).request.yourNumber).toEqual(yours(n))
    // The series goes on after it: the next Send takes the next, never the order's number again.
    const later = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up after the confirm'))
    expect(later.yourNumber.seq).toBe((await highest(P1)))
    expect(later.yourNumber.seq).toBeGreaterThan(n)
  })

  it('the office Confirm of a draft taken back: the number of its first Send, on the order too', async () => {
    const sent = await send(browsers.buyer, await draft(browsers.buyer, 'Made-up office confirm'))
    const n = sent.yourNumber.seq as number
    const back = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${sent.id}/take-back`, { version: sent.version })).request
    const confirmed = await confirmRequest(office(), sent.id, { version: back.version, as: 'ORDER' })
    expect(confirmed.request.status).toBe('ACCEPTED')
    const orderId = (await one<{ salesOrderId: string }>('SELECT "salesOrderId" FROM "PortalOrderRequest" WHERE id = $1', [sent.id])).salesOrderId
    expect(await seqOf('PortalOrderRequest', sent.id)).toBe(n)
    expect(await seqOf('SalesOrder', orderId)).toBe(n)
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}`)).order.yourNumber).toEqual(yours(n))
  })
})
