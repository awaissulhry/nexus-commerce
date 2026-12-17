import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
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
import { backToAgreedPrice, PRICES_WRITE_WORDS, setOfficeLinePrice } from '../../pricing/prices-writes'
import { NOT_A_PRICE_HOLDER } from '../brand-prices/store'
import { acceptRequest } from './office'

/**
 * owb-of-wf4 — WALK FIX: OUR price on a SENT office order, as the design (the Owner 2026-11-30, "Follow the design": prototype
 * sheet.js:110 fprice and rec.js:328 lineMay — the office with the price right types our price on a line of ANY life; core.js
 * sheetSetLine / priceBack). The office's PUT /pricing/prices/lines/:lineId and POST …/back on a request line (modules/pricing
 * prices-writes.ts: the line's `handUnitPrice`), the read that shows it (prices.ts, the ONE price of the line: pricing/portal.ts
 * requestLinePricesOf), the Confirm that carries it (office.ts acceptInCommand) and the database's last word
 * (…_owb_wf4_hand_price_guards). On the local stack, through the real app and the real portal sign-in by code: the factory-db seeds
 * up to pricing (the brand SEED-C1 = P1, its own label SEED-JKT-02 on the base list), its portal and another customer's on; P1's
 * buyer, the other customer's buyer; the office through the module's functions. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-ordering/sent-price`.
 *
 *   - ALLOWED with the price right (pricelists.view + money.price) and orders.manage: our price on a SENT line saves (HAND); the order
 *     stays SENT under its number and its version; only the line's version moves; the audit row names the office
 *   - THE CUSTOMER sees our price on its own order before Confirm: its Prices read (the factory's price, HAND = "special") and its
 *     order's line (priceNow); customer B reads nothing of it (its Prices read, A's order 404)
 *   - REFUSED without the right: no price grain 403 (the money wall), orders.view only 403, an office person limited to customer B
 *     404 (the brand wall, as a wrong id); nothing written
 *   - "Back to the agreed price": our price goes, the live price again; a stale version 409; a DRAFT line takes our price too (any life)
 *   - THE DATABASE: the customer's portal never writes our price (a draft's line neither); on a SENT line the office changes our price
 *     alone (another column beside it: refused), at least 0; the Confirm makes it the order line's price (HAND); then frozen (the
 *     database refuses; the act answers 409 in words)
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owb-of-wf4-sent-price'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)

const people = { buyer: 'bea.buyer@sent-price.example.com', other: 'oskar.buyer@sent-price-two.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
let buyerId: string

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

const officeId = newId()
/** A typed price as the contract marks it (the price grain; the route's input marks it the same). */
const money = (text: string) => text as never
const PRICE_RIGHT = ['pricelists.view', 'money.price']
const officeAs = (permissions: string[], parties: 'all' | string[] = 'all') =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: permissions as never, companies: 'all', sites: 'all', parties }] }) as never
/** The office person who types our price: the price right and orders.manage over the order (the confirmed order's right). */
const priced = () => officeAs(['orders.view', 'orders.manage', ...PRICE_RIGHT])
/** The thrown error's code (a DomainError's: forbidden, not_found, validation_failed, conflict, invalid_state) and words, or null. */
async function thrown(work: Promise<unknown>): Promise<{ kind: string; message: string } | null> {
  try {
    await work
    return null
  } catch (error) {
    const domain = error as { code?: string; message: string }
    return { kind: domain.code ?? 'error', message: domain.message }
  }
}
const asOffice = <R>(work: (client: any) => Promise<R>) => h.database.withScope({ audience: 'office', tenantId: T, actorId: officeId }, work)
const asPartner = <R>(work: (client: any) => Promise<R>) => h.database.withScope({ audience: 'partner', tenantId: T, actorId: buyerId, partyId: P1 } as never, work)
const lineRow = (lineId: string) => one(`SELECT "handUnitPrice"::text AS hand, "brandUnitPrice"::text AS own, "unitPriceShown"::text AS shown, version FROM "PortalOrderRequestLine" WHERE id = $1`, [lineId])
const requestRow = (requestId: string) => one(`SELECT status::text AS status, number, version FROM "PortalOrderRequest" WHERE id = $1`, [requestId])
const linesOf = (read: Json, requestId: string): Json[] => (read.orders as Json[]).find((order) => order.id === requestId)?.lines ?? []

let jkt02: string, blk02: string

/** A draft of P1 with one catalogue line (SEED-JKT-02 black, 2 × 50): its id and its line's id. */
async function draftOrder(subject: string): Promise<{ id: string; version: number; lineId: string }> {
  const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject }, 201)
  const added = await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.request.id}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
  return { id: made.request.id, version: added.request.version, lineId: added.request.lines[0].id }
}
/** The same, sent by the buyer. */
async function sentOrder(subject: string): Promise<{ id: string; number: string; lineId: string }> {
  const draft = await draftOrder(subject)
  const sent = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.id}/send`, { version: draft.version })).request
  // owr-s2-9c (the portal series wall; pin moved from the portal's `number`): the portal reads no RQ- number; the office's is the row's.
  expect(sent.number).toBeNull()
  return { id: sent.id, number: (await one<{ number: string }>('SELECT number FROM "PortalOrderRequest" WHERE id = $1', [sent.id])).number, lineId: draft.lineId }
}

beforeAll(async () => {
  h = await startHarness('owb_wf4_sent_price')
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
    await client.user.create({ data: { id: officeId, email: 'paula.prices@sent-price.example.com', displayName: 'Made-up Paula Prices', locale: 'en', status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
  })
  world = await portalWorld(h, tenant)
  freshGuard(h)
  buyerId = await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  // The office's acts (callerFor) run on the real clock: the harness just behind it (a decision is never before the send).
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

describe('owb-of-wf4: the office types OUR price on a SENT order', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('allowed with the price right and orders.manage: HAND on the line; the order stays SENT under its number and version; the audit names the office', async () => {
    const sent = await sentOrder('Made-up sent order, our price')
    const before = await requestRow(sent.id)
    const line = await lineRow(sent.lineId)
    const { line: view } = await setOfficeLinePrice(priced(), sent.lineId, { orderId: sent.id, price: money('415'), version: line.version })
    expect([view.factory.price, view.factory.source, view.factory.version]).toEqual(['415', 'HAND', line.version + 1])
    expect(await lineRow(sent.lineId)).toEqual({ ...line, hand: '415.000000', version: line.version + 1 })
    expect(await requestRow(sent.id)).toEqual(before)
    const audit = await admin(`SELECT audience::text AS audience, "actorId" AS actor, before, after FROM "AuditLog" WHERE "tenantId" = $1 AND "recordType" = 'PortalOrderRequest' AND "recordId" = $2 AND action = 'pricing.requestLinePrice'`, [T, sent.id])
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ audience: 'OFFICE', actor: officeId, after: { lineId: sent.lineId, status: 'SENT' } })
    // Typed again the same: nothing changes (no second row, no version).
    await setOfficeLinePrice(priced(), sent.lineId, { orderId: sent.id, price: money('415.00'), version: line.version + 1 })
    expect((await lineRow(sent.lineId)).version).toBe(line.version + 1)
  })

  it('the customer sees our price on its own order before Confirm (the factory price, HAND); customer B reads nothing of it', async () => {
    const sent = await sentOrder('Made-up sent order the customer reads')
    await setOfficeLinePrice(priced(), sent.lineId, { orderId: sent.id, price: money('420'), version: (await lineRow(sent.lineId)).version })
    const prices = await ok(browsers.buyer, 'GET', '/portal/pricing/prices')
    const theirs = linesOf(prices, sent.id).find((line) => line.lineId === sent.lineId)!
    expect([theirs.factory.price, theirs.factory.source, theirs.factory.version]).toEqual(['420', 'HAND', null])
    expect(theirs.own).toMatchObject({ price: null })
    const order = await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)
    expect(order.request.status).toBe('SENT')
    expect(Number((order.request.lines as Json[]).find((line) => line.id === sent.lineId)!.priceNow)).toBe(420)
    // B: never A's order, its line or our price on it.
    expect(JSON.stringify(await ok(browsers.other, 'GET', '/portal/pricing/prices'))).not.toContain(sent.id)
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${sent.id}`)).status).toBe(404)
  })

  it('s2-lines-tabs (PR 4): our price on a DESCRIBED line — with a product and colour or with none — is its price now in the read, and each line says where its price comes from', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up order, where the prices come from' }, 201)
    const id = made.request.id as string
    const listed = await ok(browsers.buyer, 'POST', `/portal/order-requests/${id}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }] })
    const named = await ok(browsers.buyer, 'POST', `/portal/order-requests/${id}/custom-lines`, { version: listed.request.version, line: { kind: 'DESCRIBED', description: 'Made-up club jacket', styleId: jkt02, colourwayId: blk02, quantity: 3 } })
    const plain = await ok(browsers.buyer, 'POST', `/portal/order-requests/${id}/custom-lines`, { version: named.request.version, line: { kind: 'DESCRIBED', description: 'Made-up caps', quantity: 20 } })
    const [club, caps] = plain.request.customLines as Json[]
    const sourceOf = (record: Json, lineId: string) => {
      const line = [...(record.request.lines as Json[]), ...(record.request.customLines as Json[])].find((entry) => entry.id === lineId)!
      return [line.priceNow === null ? null : Number(line.priceNow), line.priceSource]
    }
    const listPrice = Number(plain.request.lines[0].priceNow)
    expect([sourceOf(plain, plain.request.lines[0].id), sourceOf(plain, club!.id), sourceOf(plain, caps!.id)]).toEqual([[listPrice, 'LIST'], [listPrice, 'LIST'], [null, null]])
    await setOfficeLinePrice(priced(), club!.id, { orderId: id, price: money('333'), version: (await lineRow(club!.id)).version })
    await setOfficeLinePrice(priced(), caps!.id, { orderId: id, price: money('12.5'), version: (await lineRow(caps!.id)).version })
    const draft = await ok(browsers.buyer, 'GET', `/portal/order-requests/${id}`)
    expect([sourceOf(draft, draft.request.lines[0].id), sourceOf(draft, club!.id), sourceOf(draft, caps!.id)]).toEqual([[listPrice, 'LIST'], [333, 'HAND'], [12.5, 'HAND']])
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${id}/send`, { version: draft.request.version })
    expect([sourceOf(sent, club!.id), sourceOf(sent, caps!.id)]).toEqual([[333, 'HAND'], [12.5, 'HAND']])
  })

  it('refused without the right: no price grain 403, orders.view only 403, limited to customer B 404 (as a wrong id); nothing written', async () => {
    const sent = await sentOrder('Made-up sent order out of reach')
    const { version } = await lineRow(sent.lineId)
    const body = { orderId: sent.id, price: money('399'), version }
    expect(await thrown(setOfficeLinePrice(officeAs(['orders.view', 'orders.manage', 'pricelists.view']), sent.lineId, body))).toEqual({ kind: 'forbidden', message: NOT_A_PRICE_HOLDER })
    expect(await thrown(setOfficeLinePrice(officeAs(['orders.view', ...PRICE_RIGHT]), sent.lineId, body))).toMatchObject({ kind: 'forbidden' })
    const outOfReach = await thrown(setOfficeLinePrice(officeAs(['orders.view', 'orders.manage', ...PRICE_RIGHT], [world.partyId]), sent.lineId, body))
    expect(outOfReach?.message).toMatch(/not found/)
    expect(outOfReach?.message).not.toContain(sent.number)
    expect(await thrown(backToAgreedPrice(officeAs(['orders.view', ...PRICE_RIGHT]), sent.lineId, { orderId: sent.id, version }))).toMatchObject({ kind: 'forbidden' })
    expect(await lineRow(sent.lineId)).toMatchObject({ hand: null, version })
  })

  it('"Back to the agreed price": our price goes, the live price again; a stale version 409; a DRAFT line takes our price too (any life)', async () => {
    const sent = await sentOrder('Made-up sent order, back to the agreed price')
    const start = await lineRow(sent.lineId)
    const live = (await setOfficeLinePrice(priced(), sent.lineId, { orderId: sent.id, price: money('430'), version: start.version })).line
    expect(await thrown(backToAgreedPrice(priced(), sent.lineId, { orderId: sent.id, version: start.version }))).toEqual({ kind: 'conflict', message: AGREED_WORDS.stale.en })
    expect(await thrown(setOfficeLinePrice(priced(), sent.lineId, { orderId: sent.id, price: money('431'), version: start.version }))).toEqual({ kind: 'conflict', message: AGREED_WORDS.stale.en })
    const back = (await backToAgreedPrice(priced(), sent.lineId, { orderId: sent.id, version: live.factory.version! })).line
    expect(back.factory.source).not.toBe('HAND')
    expect(back.factory.price).toBe(live.factory.agreed)
    expect(await lineRow(sent.lineId)).toMatchObject({ hand: null, version: start.version + 2 })
    // The design types our price on a line of any life: a draft's line too (the customer's draft stays hers).
    const draft = await draftOrder('Made-up draft, our price')
    const onDraft = (await setOfficeLinePrice(priced(), draft.lineId, { orderId: draft.id, price: money('440'), version: (await lineRow(draft.lineId)).version })).line
    expect([onDraft.factory.price, onDraft.factory.source]).toEqual(['440', 'HAND'])
    expect((await requestRow(draft.id)).status).toBe('DRAFT')
  })

  it('the database: the portal never writes our price; the office changes our price alone on a SENT line, at least 0; the Confirm makes it the order line\'s (HAND); then frozen', async () => {
    const draft = await draftOrder('Made-up draft the portal cannot price')
    await expect(asPartner((client) => client.portalOrderRequestLine.update({ where: { id: draft.lineId }, data: { handUnitPrice: '1', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/typed by the factory only/)
    const sent = await sentOrder('Made-up sent order, the walls')
    const { version } = await lineRow(sent.lineId)
    await expect(asPartner((client) => client.portalOrderRequestLine.update({ where: { id: sent.lineId }, data: { handUnitPrice: '1', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT|typed by the factory only/)
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.lineId }, data: { handUnitPrice: '410', note: 'Made-up later note', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.lineId }, data: { handUnitPrice: '-1', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/our price of at least 0/)
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.lineId }, data: { handUnitPrice: '410', version: { increment: 1 } }, select: { id: true } }))).resolves.toEqual({ id: sent.lineId })
    expect(await lineRow(sent.lineId)).toMatchObject({ hand: '410.000000', version: version + 1 })
    // The Confirm carries our price onto the order line: HAND (the price typed by the office).
    await acceptRequest(priced(), sent.id, { version: (await requestRow(sent.id)).version, as: 'ORDER' } as never)
    const decided = await one<{ status: string; order: string }>(`SELECT status::text AS status, "salesOrderId" AS order FROM "PortalOrderRequest" WHERE id = $1`, [sent.id])
    expect(decided.status).toBe('ACCEPTED')
    expect(await admin(`SELECT "unitPrice"::text AS price, "priceSource"::text AS source FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq`, [decided.order])).toEqual([{ price: '410.000000', source: 'HAND' }])
    // Then frozen: the database refuses; the act answers 409 in words.
    await expect(asOffice((client) => client.portalOrderRequestLine.update({ where: { id: sent.lineId }, data: { handUnitPrice: '405', version: { increment: 1 } }, select: { id: true } }))).rejects.toThrow(/change only while it is a DRAFT/)
    expect(await thrown(setOfficeLinePrice(priced(), sent.lineId, { orderId: sent.id, price: money('405'), version: version + 1 }))).toEqual({ kind: 'conflict', message: PRICES_WRITE_WORDS.notOpen.en })
  })
})
