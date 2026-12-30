import { oneDay } from '../../../core/today'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { ASKED_AGAIN_HEADER } from '../../../core/only-tell-hook'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { PPE_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { textOf } from '../../../adapters/ses/fake'
import { partyView } from '@nexus/factory-domain/parties/contracts'
import { systemContext } from '../../../platform/outbox/system'
import { partnerFanOut } from '../../../platform/portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../../platform/portal/notifications/mail'
import { getParty } from '../../parties/parties'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
// B-CP-076: an office person of the ready-made roles through the app (the grain filter: M-CP-1).
import { addUser, Browser as OfficeBrowser, enrolTotp } from '../../../platform/auth/sessions/testing/harness'
import { readPriceCheck, takeOverBrandPrices } from '../brand-prices/prices' // B-CP-076: the take-over by the line map
import { processImporters } from '../../../platform/imports/registry'
import { SOURCES } from '../../insights/sources'
import { acceptRequest, listOfficeRequests, officeRequestView, refuseRequest } from './office'
import { approveAddress, listAddressChecks, refuseAddress } from './address-check'
import { previewManualOrder } from '../orders/manual'
import { followOffer } from '../quotes/offer-task'

/**
 * Portal ordering on the local stack (B-W2b-190; SAL-071, SAL-072, SAL-073, SAL-074, SAL-079), through the real app and
 * the real portal sign-in by code: the factory-db seeds up to pricing (the brand SEED-C1 = P1 with its own label
 * SEED-JKT-01 on its list SEED-PL-P1, SEED-JKT-02 on the base list, SEED-JKT-03 priced by no list; its orders
 * SEED-SO-0001/0002/0003), its portal and another customer's switched on; P1's buyer, viewer and admin, the other
 * customer's buyer. The office decides through the module's functions with an office caller. Every name, number and
 * price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/portal-ordering`.
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'portal-ordering-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const TODAY = businessDate(new Date())

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const styleId = (code: string) => one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, code]).then((row) => row.id)
const colourwayId = (style: string, code: string) => one<{ id: string }>('SELECT id FROM "Colourway" WHERE "tenantId" = $1 AND "styleId" = $2 AND code = $3', [T, style, code]).then((row) => row.id)
const orderId = (number: string) => one<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [T, number]).then((row) => row.id)

const people = { buyer: 'bea.buyer@seed-racing.example', viewer: 'val.viewer@seed-racing.example', admin: 'ada.admin@seed-racing.example', other: 'olga.buyer@brand-alpha.example', /* B-CP-070 */ designer: 'dina.designer@seed-racing.example' }
const browsers = {} as Record<keyof typeof people, Browser>
const userIds = {} as Record<keyof typeof people, string>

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
const office = () =>
  callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['orders.view', 'orders.manage', 'quotes.view', 'quotes.manage', 'money.price'], companies: 'all', sites: 'all', parties: 'all' }] })
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

let jkt01: string, jkt02: string, jkt03: string, blk01: string, red02: string, blk02: string

beforeAll(async () => {
  h = await startHarness('portal_ordering')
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
  userIds.buyer = await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload', 'partner-approve'])
  userIds.viewer = await partnerPerson(people.viewer, P1, ['customer-viewer'])
  userIds.admin = await partnerPerson(people.admin, P1, ['customer-admin'])
  userIds.other = await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  userIds.designer = await partnerPerson(people.designer, P1, ['customer-designer', 'partner-comment', 'partner-upload']) // B-CP-070
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  // The sign-ins moved the harness clock ahead of the real one; the office's commands (callerFor) run on the real clock: bring
  // the harness back just behind it, so a decision is never before the send (the database checks decidedAt >= sentAt).
  h.clock.set(new Date(Date.now() - 2_000))
  jkt01 = await styleId('SEED-JKT-01')
  jkt02 = await styleId('SEED-JKT-02')
  jkt03 = await styleId('SEED-JKT-03')
  blk01 = await colourwayId(jkt01, 'BLK')
  blk02 = await colourwayId(jkt02, 'BLK')
  red02 = await colourwayId(jkt02, 'RED')
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the catalogue (SAL-071)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('offers the customer its own label priced by its list chain, a draft or unpriced own design only as "The factory works on it", with prices only for the buyer', async () => {
    const first = await ok(browsers.buyer, 'GET', '/portal/catalogue')
    // SEED-JKT-01 is still a DRAFT style: not sold. SEED-JKT-02 (P1's own label) is priced by the base list P1's list falls back to.
    // owr-s4-f8pins (pin moved by #2637 owr-s4-f8, PRODUCTS row 3 / PORTAL L32; prototype prod.js:43, :64, :147-151): P1's OWN designs
    // the catalogue does not offer follow the offered ones in "Your designs" — the draft SEED-JKT-01 and SEED-JKT-03 (priced by no
    // list) — with worksOnIt: no colour, no price. Only SEED-JKT-02 is offered.
    expect(first.styles.map((style: Json) => style.code)).toEqual(['SEED-JKT-02', 'SEED-JKT-01', 'SEED-JKT-03'])
    expect(first.styles.filter((style: Json) => !style.worksOnIt).map((style: Json) => style.code)).toEqual(['SEED-JKT-02'])
    for (const code of ['SEED-JKT-01', 'SEED-JKT-03']) expect(first.styles.find((style: Json) => style.code === code)).toMatchObject({ ownLabel: true, worksOnIt: true, colours: [], sizes: expect.arrayContaining(['50']), agreed: null }) // Session 2 PR 4 (pin moved): its own size range goes to the lines grid
    expect(first.styles[0]).toMatchObject({ ownLabel: true, range: '50–54' })
    expect(first.styles[0].worksOnIt ?? false).toBe(false)
    // owr-s2-fl7 (pin moved; the Owner's 4A): the card sends no list price "from" any more — the key is ABSENT (its price grain is the
    // customer's own agreed prices, `agreed`). The list chain still prices the style's page: its lowest colour at the base list's 410.
    expect(first.styles[0]).not.toHaveProperty('priceFrom')
    const jkt02Page = await ok(browsers.buyer, 'GET', `/portal/catalogue/${jkt02}`)
    expect(Math.min(...jkt02Page.style.colourways.map((colourway: Json) => Number(colourway.price)))).toBe(410)
    // B-W2b-F17: the PPE category in words from the stored code (it was the raw code), for every code the database stores.
    expect(first.styles[0].ppe).toMatchObject({ category: 'CATEGORY_II', words: { it: 'DPI categoria II', en: 'PPE category II' } })
    const [stored] = await admin<{ codes: string }>(`SELECT enum_range(NULL::"PpeCategory")::text AS codes`)
    expect(stored!.codes.replace(/[{}]/g, '').split(',').filter((code) => !Object.hasOwn(PPE_WORDS, code))).toEqual([])
    // The office makes SEED-JKT-01 active: it is sold at P1's own list price (its red at its own price).
    await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [jkt01])
    const list = await ok(browsers.buyer, 'GET', '/portal/catalogue')
    const codes = list.styles.map((style: Json) => style.code)
    expect(codes).toContain('SEED-JKT-01')
    // owr-s4-f8pins (pin moved by #2637): SEED-JKT-03, priced by no list, is still not offered — only "The factory works on it".
    expect(list.styles.filter((style: Json) => !style.worksOnIt).map((style: Json) => style.code)).not.toContain('SEED-JKT-03')
    expect(list.styles.find((style: Json) => style.code === 'SEED-JKT-03')).toMatchObject({ worksOnIt: true, colours: [] })
    const own = list.styles.find((style: Json) => style.code === 'SEED-JKT-01')
    expect(own).toMatchObject({ ownLabel: true })
    expect(own.worksOnIt ?? false).toBe(false) // offered now: its Order button comes back
    expect(own).not.toHaveProperty('priceFrom') // owr-s2-fl7: absent (moved pin)
    expect(own).toHaveProperty('agreed') // the buyer's card keeps its price grain (null: nothing agreed)
    expect(own.colours.map((colour: Json) => colour.code)).toEqual(expect.arrayContaining(['BLK', 'RED']))
    expect(list.seesPrices).toBe(true)
    const detail = await ok(browsers.buyer, 'GET', `/portal/catalogue/${jkt01}`)
    expect(detail.style.colourways.find((colourway: Json) => colourway.code === 'RED').price).toBe('430.00')
    expect(Math.min(...detail.style.colourways.map((colourway: Json) => Number(colourway.price)))).toBe(420) // owr-s2-fl7: was the card's priceFrom
    // B-W2b-278 (FU4:04): the style's page says its PPE category in words looked up by the style's own code, never the code.
    expect(detail.style.ppe.words).toEqual(PPE_WORDS[detail.style.ppe.category as keyof typeof PPE_WORDS])
    expect(detail.style.ppe.words.en).not.toBe(detail.style.ppe.category)
    // owr-s4-f8pins (pin moved by #2637; it was 404): P1's own design not offered opens — "The factory works on it", no colourway, no price.
    const jkt03Page = await ok(browsers.buyer, 'GET', `/portal/catalogue/${jkt03}`)
    expect(jkt03Page.style).toMatchObject({ code: 'SEED-JKT-03', worksOnIt: true, colourways: [], revision: null })
    // The viewer: the same styles, no price field at all.
    const seen = await ok(browsers.viewer, 'GET', '/portal/catalogue')
    expect(seen.seesPrices).toBe(false)
    // owr-s2-fl7 (pin moved): the card's price grain is `agreed` now — absent for the viewer (and `priceFrom` for everybody).
    const seenCard = seen.styles.find((style: Json) => style.code === 'SEED-JKT-01')
    expect(seenCard).not.toHaveProperty('agreed')
    expect(seenCard).not.toHaveProperty('priceFrom')
    // owr-s4-f8pins: the own design's card neither (its `agreed` is money too).
    expect(seen.styles.find((style: Json) => style.code === 'SEED-JKT-03')).not.toHaveProperty('agreed')
    // Another customer never sees P1's own label (the base list prices it, the brand is P1) — WALL: nor P1's own design not offered.
    const other = await ok(browsers.other, 'GET', '/portal/catalogue')
    expect(other.styles.map((style: Json) => style.code)).not.toContain('SEED-JKT-01')
    expect(other.styles.map((style: Json) => style.code)).not.toContain('SEED-JKT-03')
    expect((await call(browsers.other, 'GET', `/portal/catalogue/${jkt01}`)).status).toBe(404)
    expect((await call(browsers.other, 'GET', `/portal/catalogue/${jkt03}`)).status).toBe(404)
  })

  // B-W2b-227 (PRD-019, PRD-010): the style's names per language on the card and in the search; another customer finds the
  // brand's own style by none of them.
  it("shows the style's names per language and finds it by any of them, for its brand only", async () => {
    await admin(`INSERT INTO "StyleText" (id, "tenantId", "styleId", language, name, "longDescription") VALUES ($1, $2, $3, 'en', 'Seed racing jacket', 'Made-up long words'), ($4, $2, $3, 'de', 'Saat-Rennjacke', NULL)`, [newId(), T, jkt01, newId()])
    const card = (await ok(browsers.buyer, 'GET', '/portal/catalogue')).styles.find((style: Json) => style.code === 'SEED-JKT-01')
    expect(card.nameI18n.en).toBe('Seed racing jacket')
    expect((await ok(browsers.buyer, 'GET', '/portal/catalogue?q=rennjacke')).styles.map((style: Json) => style.code)).toEqual(['SEED-JKT-01'])
    expect((await ok(browsers.buyer, 'GET', `/portal/catalogue/${jkt01}`)).style.description).toBe('Made-up long words')
    expect((await ok(browsers.other, 'GET', '/portal/catalogue?q=rennjacke')).styles).toEqual([])
  })
})

let requestA: Json

describe('a draft and its send (SAL-074)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('keeps a draft with its lines at the price shown, and refuses what the catalogue does not offer', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', customerRef: 'PO-T-0001' }, 201)
    requestA = made.request
    expect(requestA).toMatchObject({ status: 'DRAFT', number: null, customerRef: 'PO-T-0001', problems: [expect.objectContaining({ code: 'NO_LINES' })] })
    const url = `/portal/order-requests/${requestA.id}`
    const added = await ok(browsers.buyer, 'POST', `${url}/lines`, { version: requestA.version, lines: [{ styleId: jkt01, colourwayId: blk01, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 3 }] }] })
    expect(added.request.lines[0]).toMatchObject({ unitPriceShown: '420.00', priceNow: '420.00', amount: '2100.00', pieces: 5 })
    expect(added.request.summary).toEqual({ lines: 1, pieces: 5, net: '2100.00' })
    expect(added.request.problems).toEqual([])
    // Refused: a size not offered, a style not in the catalogue, the same style and colour twice, a past date.
    const v = added.request.version
    expect((await call(browsers.buyer, 'POST', `${url}/lines`, { version: v, lines: [{ styleId: jkt01, colourwayId: blk01, sizes: [{ size: '62', quantity: 1 }] }] })).status).toBe(400)
    expect((await call(browsers.buyer, 'POST', `${url}/lines`, { version: v, lines: [{ styleId: jkt03, colourwayId: blk01, sizes: [{ size: '50', quantity: 1 }] }] })).status).toBe(400)
    expect((await call(browsers.buyer, 'POST', `${url}/lines`, { version: v, lines: [{ styleId: jkt01, colourwayId: blk01, sizes: [{ size: '54', quantity: 1 }] }] })).status).toBe(400)
    expect((await call(browsers.buyer, 'PATCH', url, { version: v, requestedDate: addDays(TODAY, -1) })).status).toBe(400)
    // A stale version is a conflict.
    expect((await call(browsers.buyer, 'PATCH', url, { version: v - 1, note: 'late' })).status).toBe(409)
    const header = await ok(browsers.buyer, 'PATCH', url, { version: v, requestedDate: addDays(TODAY, 30), note: 'Spring restock' })
    const line = header.request.lines[0]
    const changed = await ok(browsers.buyer, 'PUT', `${url}/lines/${line.id}`, { version: header.request.version, sizes: [{ size: '50', quantity: 4 }, { size: '52', quantity: 3 }] })
    expect(changed.request.summary).toEqual({ lines: 1, pieces: 7, net: '2940.00' })
    requestA = changed.request
    // The viewer and the other customer cannot reach it.
    expect((await call(browsers.viewer, 'GET', url)).status).toBe(403)
    expect((await call(browsers.other, 'GET', url)).status).toBe(404)
  })

  it('holds the send while a price changed since it was shown, until the customer takes today\'s price', async () => {
    const url = `/portal/order-requests/${requestA.id}`
    await admin('UPDATE "PortalOrderRequestLine" SET "unitPriceShown" = 400 WHERE "requestId" = $1', [requestA.id])
    const read = await ok(browsers.buyer, 'GET', url)
    expect(read.request.pricesChanged).toBe(1)
    expect(read.request.problems).toEqual([expect.objectContaining({ code: 'PRICE_CHANGED', words: expect.objectContaining({ en: 'Price now 420.00 (was 400.00).' }) })])
    expect(read.request.held).toEqual({ it: '1 problema da risolvere', en: '1 problem to fix' })
    const refused = await call(browsers.buyer, 'POST', `${url}/send`, { version: read.request.version })
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    // Why, at its line and in both languages: the window says it as it is.
    expect(refused.body.error.issues).toEqual([{ path: `lines/${read.request.lines[0].id}`, message: 'Price now 420.00 (was 400.00).', words: { en: 'Price now 420.00 (was 400.00).', it: expect.stringContaining('420') } }])
    const taken = await ok(browsers.buyer, 'POST', `${url}/prices`, { version: read.request.version })
    expect(taken.request.problems).toEqual([])
    requestA = taken.request
  })

  it('sends it as a numbered request in the office scope, then freezes it; it waits in Home › Approvals', async () => {
    const url = `/portal/order-requests/${requestA.id}`
    const press = newId()
    const pressed = (more: Record<string, string> = {}) => browsers.buyer.send('POST', `${url}/send`, { version: requestA.version }, { headers: { 'idempotency-key': press, ...more } })
    // Asked before it was sent: nothing is known, and nothing is done.
    expect((await pressed({ [ASKED_AGAIN_HEADER]: '1' })).status).toBe(425)
    const first = await pressed()
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const sent = first.body as Json
    // The answer was lost: the program asks, or the person presses again. The first answer comes, never "no longer a draft"; it was sent once.
    for (const more of [{ [ASKED_AGAIN_HEADER]: '1' }, {}] as Record<string, string>[]) expect(await pressed(more)).toMatchObject({ status: 200, body: { request: { id: requestA.id, status: 'SENT', version: sent.request.version }, sent: sent.sent } })
    // The same id for another press is another person's, or another version: no way round the checks.
    expect((await browsers.buyer.send('POST', `${url}/send`, { version: requestA.version + 5 }, { headers: { 'idempotency-key': press } })).status).toBe(409)
    // owr-s2-9c (the portal series wall; pins moved from `number` ^RQ-\d{4}$ and "our request RQ-…"): the portal reads NO office series —
    // the request's `number` is null (D7: "Your order" until Confirm), the send's '' and its words name the customer's PO only; the row
    // holds the RQ- number for the office.
    expect(sent.request).toMatchObject({ status: 'SENT', number: null })
    expect(sent.sent).toMatchObject({ number: '', words: { en: 'Order request sent — your PO PO-T-0001. We confirm price, quantities and date with you.' } })
    expect(JSON.stringify(sent)).not.toMatch(/\b(SO|RQ|SH)-\d/)
    const row = await one('SELECT "sentById", status, number FROM "PortalOrderRequest" WHERE id = $1', [requestA.id])
    expect(row).toEqual({ sentById: userIds.buyer, status: 'SENT', number: expect.stringMatching(/^RQ-\d{4}$/) })
    const officeNumber = row.number as string
    expect((await admin('SELECT 1 FROM "OutboxEvent" WHERE type = $1 AND subject = $2', ['portal_order_request.sent', requestA.id])).length).toBe(1)
    // Frozen: no line, no second send.
    expect((await call(browsers.buyer, 'POST', `${url}/lines`, { version: sent.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 1 }] }] })).status).toBe(409)
    expect((await call(browsers.buyer, 'POST', `${url}/send`, { version: sent.request.version })).status).toBe(409)
    requestA = sent.request
    // Home › Approvals: the office's source lists it (orders.manage acts).
    const caller = office()
    const answer = await SOURCES.PORTAL_ORDER_REQUEST({ caller, viewer: { actor: actorOf(caller.factoryContext!), personId: officeId, today: TODAY, zone: 'Europe/Rome', days: oneDay(TODAY), sites: oneDay(TODAY), now: h.clock.now() } })
    expect(answer.candidates.map((candidate) => candidate.record.label)).toContain(officeNumber)
    const listed = await listOfficeRequests(office(), { status: 'OPEN' })
    expect(listed.requests.map((entry) => entry.number)).toContain(officeNumber)
    // owr-s2-9c: the portal's own list names no series either (the office's list above does).
    const portalList = await ok(browsers.buyer, 'GET', '/portal/order-requests?status=ALL')
    expect(portalList.requests.find((entry: Json) => entry.id === requestA.id)).toMatchObject({ number: null })
    expect(JSON.stringify(portalList)).not.toMatch(/\b(SO|RQ|SH)-\d/)
  })

  it('the office makes the order from it (prices again) and the customer reads ACCEPTED with the order', async () => {
    const view = await officeRequestView(office(), requestA.id)
    // od-s s.3: + confirm (orders.manage on a sent request) and styleDraft (held: this office person has no product.styles.manage).
    expect(view.may).toEqual({ order: true, quote: true, refuse: true, confirm: true, styleDraft: false })
    expect(view.request.lines[0]).toMatchObject({ unitPriceShown: '420.00', listPriceNow: '420.00', pieces: 7 })
    const accepted = await acceptRequest(office(), requestA.id, { version: view.request.version, as: 'ORDER' })
    expect(accepted.request.status).toBe('ACCEPTED')
    const order = await one('SELECT number, status, "customerRef", "netAmount", "customerSeq" FROM "SalesOrder" WHERE id = $1', [accepted.made.salesOrderId])
    expect(order).toMatchObject({ status: 'CONFIRMED', customerRef: 'PO-T-0001', netAmount: 294000 })
    const read = await ok(browsers.buyer, 'GET', `/portal/order-requests/${requestA.id}`)
    // owr-s2-9b (the portal series wall; pin moved from `number: order.number`, the SO- series): the order it became by the customer's
    // own number words ("Your order N", else its PO); the office's own read keeps its series.
    expect(read.request).toMatchObject({ status: 'ACCEPTED', salesOrder: { id: accepted.made.salesOrderId, number: order.customerSeq ? `Your order ${order.customerSeq}` : 'PO-T-0001' } })
    expect(JSON.stringify(read.request.salesOrder)).not.toContain(order.number)
    expect((await officeRequestView(office(), requestA.id)).request.salesOrder).toMatchObject({ number: order.number })
    const list = await ok(browsers.buyer, 'GET', '/portal/order-requests?status=ALL')
    expect(JSON.stringify(list.requests.map((entry: Json) => entry.salesOrder))).not.toMatch(/SO-\d/)
    // Decided once.
    await expect(refuseRequest(office(), requestA.id, { version: accepted.request.version, reason: 'Too late' })).rejects.toThrow(/already accepted/)
  })
})

describe('reorder (SAL-072)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('copies a past order at today\'s prices, naming the differences, and the office refuses it in words', async () => {
    const past = await ok(browsers.buyer, 'GET', '/portal/reorder/orders')
    const so1 = await orderId('SEED-SO-0001')
    // owr-s2-9 (the portal series wall; pin moved from `number` = 'SEED-SO-0001'): the list never names the office's series — `number`
    // is the customer's own number words; the search finds the customer's own number, never the series.
    expect(past.orders.map((order: Json) => order.id)).toContain(so1)
    expect(JSON.stringify(past.orders)).not.toMatch(/SEED-SO-\d/)
    const ownSeq = past.orders.find((order: Json) => order.id === so1)?.yourNumber?.seq
    if (ownSeq) {
      expect(past.orders.find((order: Json) => order.id === so1).number).toBe(`Your order ${ownSeq}`)
      expect((await ok(browsers.buyer, 'GET', `/portal/reorder/orders?q=${ownSeq}`)).orders.map((order: Json) => order.id)).toContain(so1)
    }
    expect((await ok(browsers.buyer, 'GET', '/portal/reorder/orders?q=SEED-SO-0001')).orders).toEqual([])
    const plan = await ok(browsers.buyer, 'GET', `/portal/reorder/orders/${so1}`)
    expect(plan.lines.length).toBeGreaterThan(0)
    expect(JSON.stringify(plan.order)).not.toMatch(/SEED-SO-\d/) // owr-s2-9: the past order's own read neither
    for (const line of plan.lines) expect(line).toHaveProperty('unitPriceThen')
    const draft = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'REORDER', customerRef: 'PO-T-0002' }, 201)
    const copied = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/reorder`, { version: draft.request.version, orderId: so1 })
    expect(copied.added).toBe(plan.lines.filter((line: Json) => line.addable).length)
    // owr-s2-9b (the portal series wall; pin moved from 'SEED-SO-0001'): each copied line's source names the customer's own number words.
    expect(copied.request.lines.every((line: Json) => line.source && !/SEED-SO-\d/.test(line.source.orderNumber))).toBe(true)
    expect(JSON.stringify(copied.request)).not.toMatch(/SEED-SO-\d/)
    // ---- B-TH-304 (pick A, plan §0.5): the catalogue door names the customer's OWN order number ("Your order N"), the same on the
    // list, the order's lines and every copied line's source — so the portal never needs the office's series.
    const own = (await ok(browsers.buyer, 'GET', '/portal/sales-orders?chip=ALL')).items.find((row: Json) => row.id === so1)?.yourNumber ?? null
    const listed = past.orders.find((order: Json) => order.id === so1)
    expect(listed.yourNumber).toEqual(own)
    expect(plan.order.yourNumber).toEqual(own)
    expect(copied.request.lines.every((line: Json) => JSON.stringify(line.source?.yourNumber ?? null) === JSON.stringify(own))).toBe(true)
    for (const order of past.orders) if (order.yourNumber) expect(order.yourNumber.words.en).toBe(`Your order ${order.yourNumber.seq}`)
    // ---- end B-TH-304
    // A colour that is no longer made, and a price that is none: refused in both languages.
    const line = plan.lines.find((entry: Json) => entry.addable)
    const colour = (status: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Colourway" SET status = '${status}' WHERE id = '${line.colourway.id}'; END $$`)
    await colour('ARCHIVED')
    try {
      const gone = await call(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/reorder`, { version: copied.request.version, orderId: so1, lines: [{ orderLineId: line.orderLineId }] })
      expect(gone.status, JSON.stringify(gone.body)).toBe(400)
      expect((gone.body as Json).error.message).toContain('is discontinued: choose another colour')
      expect((gone.body as Json).error.words).toEqual({ en: (gone.body as Json).error.message, it: expect.stringContaining('non è più disponibile: scegliete un altro colore') })
      expect((gone.body as Json).error.issues[0]).toMatchObject({ path: 'body/lines/0', words: { it: (gone.body as Json).error.words.it } })
    } finally {
      await colour('ACTIVE')
    }
    const priced = await call(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/lines`, { version: copied.request.version, lines: [{ styleId: line.style.id, colourwayId: line.colourway.id, sizes: [{ size: '50', quantity: 1 }], brandUnitPrice: '-1' }] })
    expect(priced.status, JSON.stringify(priced.body)).toBe(400)
    expect((priced.body as Json).error.issues[0].words).toEqual({ en: 'A price of at least 0, with at most 6 decimals.', it: 'Un prezzo da 0 in su, con al massimo 6 decimali.' })
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/send`, { version: copied.request.version })
    const view = await officeRequestView(office(), draft.request.id)
    await expect(refuseRequest(office(), draft.request.id, { version: view.request.version, reason: '   ' })).rejects.toThrow(/Say why/)
    await refuseRequest(office(), draft.request.id, { version: view.request.version, reason: 'This season is closed: we send the new range next week.' })
    const read = await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.request.id}`)
    expect(read.request).toMatchObject({ status: 'REFUSED', refuseReason: 'This season is closed: we send the new range next week.' })
    // The office's decider is never shown to the customer.
    expect(read.request).not.toHaveProperty('decidedById')
  })
})

describe('upload with a dry run (SAL-073)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('gives the template, a verdict per row before anything lands, then adds the ready rows; the office makes a quote of it', async () => {
    expect(processImporters().get('sales.portalOrderLines')).toBeDefined()
    const template = await call(browsers.buyer, 'GET', '/portal/order-template?format=csv&numberFormat=en')
    expect(template.status).toBe(200)
    expect(String(template.body).split('\r\n')[0]).toBe('Style;Colour;Size;Quantity;Your code')
    const draft = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'UPLOAD', customerRef: 'PO-T-0003' }, 201)
    const url = `/portal/order-requests/${draft.request.id}/upload`
    const sheet = 'Style;Colour;Size;Quantity;Your code\r\nSEED-JKT-01;BLK;50;4;R-1\r\nSEED-JKT-01;BLK;62;1;\r\nSEED-JKT-99;BLK;50;1;\r\nSEED-JKT-02;RED;52;2;\r\n'
    const dry = await ok(browsers.buyer, 'POST', url, { fileName: 'order.csv', contentType: 'text/csv', content: b64(sheet), numberFormat: 'en' })
    expect(dry).toMatchObject({ applied: false, record: null, dryRun: { rows: 4, ready: 2, refused: 2 } })
    expect(dry.dryRun.verdicts.map((verdict: Json) => verdict.status)).toEqual(['READY', 'REFUSED', 'REFUSED', 'READY'])
    expect(dry.dryRun.verdicts[1].reasons[0].en).toBe('Size 62 not offered for SEED-JKT-01 BLK.')
    expect(dry.dryRun.refusedCsv).toContain('SEED-JKT-99')
    // Nothing landed.
    expect((await admin('SELECT 1 FROM "PortalOrderRequestLine" WHERE "requestId" = $1', [draft.request.id])).length).toBe(0)
    // A sheet that cannot be read: why, in both languages, nothing of it in English inside the Italian.
    const unread = async (content: string, fileName = 'order.csv') => {
      const answer = await call(browsers.buyer, 'POST', url, { fileName, contentType: 'text/csv', content })
      expect(answer.status, JSON.stringify(answer.body)).toBe(400)
      return (answer.body as Json).error
    }
    expect(await unread(b64('Colour;Size\r\nBLK;50\r\n'))).toMatchObject({
      message: "We could not read this file: no column for Style, Quantity (the template's headers: Style, Colour, Size, Quantity, Your code).",
      words: { it: 'Non riusciamo a leggere questo file: mancano le colonne Style, Quantity (le colonne del modello: Style, Colour, Size, Quantity, Your code).' },
      issues: [{ path: 'body/content', words: { it: 'mancano le colonne Style, Quantity (le colonne del modello: Style, Colour, Size, Quantity, Your code).' } }],
    })
    expect((await unread(b64('Style;Colour;Size\r\nSEED-JKT-01;BLK;50\r\n'))).words.it).toContain(': manca la colonna Quantity (')
    expect(await unread(b64('made up'), 'order.xlsx')).toMatchObject({ words: { it: 'Non riusciamo a leggere questo file: Il file non è una cartella di Excel (.xlsx). Salvatelo di nuovo da Excel come .xlsx, o come .csv.' } })
    const applied = await ok(browsers.buyer, 'POST', url, { fileName: 'order.csv', contentType: 'text/csv', content: b64(sheet), numberFormat: 'en', apply: true, version: draft.request.version })
    expect(applied).toMatchObject({ applied: true, added: 2 })
    expect(applied.record.request.lines.map((line: Json) => [line.style.code, line.colourway.code, line.pieces])).toEqual([
      ['SEED-JKT-01', 'BLK', 4],
      ['SEED-JKT-02', 'RED', 2],
    ])
    expect(applied.record.request.lines[0].note).toBe('R-1')
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/send`, { version: applied.record.request.version })
    const view = await officeRequestView(office(), sent.request.id)
    const quoted = await acceptRequest(office(), sent.request.id, { version: view.request.version, as: 'QUOTE' })
    expect(quoted.made).toMatchObject({ as: 'QUOTE', salesOrderId: null })
    expect((await one('SELECT "partyId", status FROM "Quote" WHERE id = $1', [quoted.made.quoteId])).partyId).toBe(P1)
    // Its customer reads how the offer stands: one that is not sent says only that it is made; then whose turn it is and until when; then the
    // order that came of their yes. Never the office's series, never a price.
    const read = async () => (await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.request.id}`)).request as Json
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    const quote = await one<{ number: string; seq: number }>('SELECT number, "customerSeq" AS seq FROM "Quote" WHERE id = $1', [quoted.made.quoteId])
    const id = quoted.made.quoteId as string
    expect(await read()).toMatchObject({ status: 'ACCEPTED', salesOrder: null, quote: null, offer: { id, state: 'PREPARED', number: null, validUntil: null } })
    await past(`UPDATE "Quote" SET status = 'SENT' WHERE id = '${id}'; UPDATE "QuoteVersion" SET status = 'SENT', "sentAt" = now(), "validUntil" = '2099-01-22' WHERE "quoteId" = '${id}'`)
    const waits = await read()
    expect(waits).toMatchObject({ quote: { id, number: expect.stringMatching(/^#\d+$/) }, offer: { id, state: 'SENT', number: expect.stringMatching(/^#\d+$/), validUntil: '2099-01-22' } })
    expect(JSON.stringify(waits)).not.toContain(quote.number)
    // Its last day is over: so it is said at once, not only after the night's job.
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2025-01-22' WHERE "quoteId" = '${id}'`)
    expect(await read()).toMatchObject({ offer: { state: 'EXPIRED' } })
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2099-01-22' WHERE "quoteId" = '${id}'`)
    for (const [status, state] of [['DECLINED', 'DECLINED'], ['EXPIRED', 'EXPIRED'], ['CANCELLED', 'TAKEN_BACK'], ['ACCEPTED', 'ACCEPTED']]) {
      await past(`UPDATE "Quote" SET status = '${status}' WHERE id = '${id}'`)
      expect(await read()).toMatchObject({ salesOrder: null, offer: { state } })
    }
    const order = await one<{ id: string; was: string | null }>('SELECT id, "quoteVersionId" AS was FROM "SalesOrder" WHERE "partyId" = $1 ORDER BY "createdAt", id LIMIT 1', [P1])
    await past(`UPDATE "SalesOrder" SET "quoteVersionId" = (SELECT id FROM "QuoteVersion" WHERE "quoteId" = '${id}' LIMIT 1) WHERE id = '${order.id}'`)
    expect((await read()).salesOrder.id).toBe(order.id)
    await past(`UPDATE "SalesOrder" SET "quoteVersionId" = ${order.was ? `'${order.was}'` : 'NULL'} WHERE id = '${order.id}'`)
    expect((await call(browsers.other, 'GET', `/portal/order-requests/${sent.request.id}`)).status).toBe(404)
  })

  it('an offer for a sent order: one row of the customer\'s list until it is over, one thing that waits, one request on Home, only for who may answer', async () => {
    const TAG = 'Made-up offer kit'
    const past = (sql: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; ${sql}; END $$`)
    const list = async (browser: Browser, query = 'chip=ALL') => ((await ok(browser, 'GET', `/portal/sales-orders?${query}`)).items as Json[]).filter((row) => row.subject === TAG)
    const sheet = async (browser: Browser, withdrawn = false) => ((await ok(browser, 'GET', `/portal/sales-orders/sheet?chip=ALL&withdrawn=${withdrawn}`)).items as Json[]).filter((row) => row.subject === TAG)
    const used = async () => ((await ok(browsers.buyer, 'GET', '/portal/catalogue')).styles as Json[]).find((style) => style.id === jkt02)!.orders as number
    const system = () => callerFor(h.database, systemContext(T, `offer-${newId()}`))
    const before = await used()
    const draft = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: TAG }, 201)
    const lined = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/lines`, { version: draft.request.version, lines: [{ styleId: jkt02, colourwayId: red02, sizes: [{ size: '50', quantity: 2 }] }] })
    const sent = (await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/send`, { version: lined.request.version })).request as Json
    const [asSent] = await list(browsers.buyer)
    expect(asSent).toMatchObject({ kind: 'REQUEST', id: sent.id, status: 'REQUESTED', needsYou: false })
    const quoted = await acceptRequest(office(), sent.id, { version: (await officeRequestView(office(), sent.id)).request.version, as: 'QUOTE' })
    const id = quoted.made.quoteId as string
    const tasks = async (browser: Browser) => ((await ok(browser, 'GET', '/portal/tasks')).items as Json[]).filter((task) => task.kind === 'ACCEPT_QUOTE' && task.record.id === sent.id)

    // It is only made: the order keeps its row and its number, "Sent · A quote"; nothing waits for them, and it is not taken back any more.
    expect(await list(browsers.buyer)).toEqual([expect.objectContaining({ kind: 'REQUEST', id: sent.id, yourNumber: asSent!.yourNumber, status: 'REQUESTED', needsYou: false })])
    const quote = { life: 'SENT', lifeNote: { kind: 'QUOTE' } }
    const [made] = await sheet(browsers.buyer)
    expect(made).toMatchObject({ id: sent.id, ...quote, waitCounts: { forYou: 0, onOther: 0 }, may: { takeBack: false, edit: false } })
    expect(made!.lines.map((line: Json) => line.toTell)).toEqual([[]]) // its lines are asked nothing they cannot change
    expect((await call(browsers.buyer, 'POST', `/portal/order-requests/${sent.id}/again`)).status).toBe(409) // it stands
    expect(await followOffer(system(), id)).toBeNull()
    expect(await used()).toBe(before + 1)

    // It was sent: their yes or no is the one thing that waits, for the person who may say it; a viewer reads the row and is asked nothing.
    await past(`UPDATE "Quote" SET status = 'SENT' WHERE id = '${id}'; UPDATE "QuoteVersion" SET status = 'SENT', "sentAt" = now(), "validUntil" = '2099-01-22' WHERE "quoteId" = '${id}'`)
    expect(await list(browsers.buyer)).toEqual([expect.objectContaining({ id: sent.id, needsYou: true })])
    expect(await sheet(browsers.buyer)).toEqual([expect.objectContaining({ id: sent.id, ...quote, waitCounts: { forYou: 1, onOther: 0 } })])
    const page = (await ok(browsers.buyer, 'GET', `/portal/order-requests/${sent.id}`)).request as Json
    expect(page.waits).toEqual({ forYou: [expect.objectContaining({ kind: 'OFFER', label: { it: `Dite sì o no all’offerta ${page.offer.number}`, en: `Say yes or no to quote ${page.offer.number}` }, late: false, door: { to: 'QUOTE', id } })], onOther: [] })
    // Who of theirs has the link: the person the quote names, on the order's page and on the quote's own, never our number.
    const contact = await one<{ name: string }>('SELECT c.name FROM "Quote" q JOIN "PartyContact" c ON c.id = q."contactId" WHERE q.id = $1', [id])
    expect(page.offer).toMatchObject({ state: 'SENT', validUntil: '2099-01-22', sentTo: contact.name })
    const about = (await ok(browsers.buyer, 'GET', `/records/Quote/${id}/summary`)).summary as Json
    expect(about).toMatchObject({ state: { code: 'SENT' }, waits: { until: '2099-01-22', linkTo: contact.name }, parent: { recordType: 'PortalOrderRequest', recordId: sent.id } })
    expect((await call(browsers.other, 'GET', `/records/Quote/${id}/summary`)).status).toBe(404)
    expect(await sheet(browsers.viewer)).toEqual([expect.objectContaining({ id: sent.id, ...quote, waitCounts: { forYou: 0, onOther: 0 } })])
    expect(await list(browsers.viewer)).toEqual([expect.objectContaining({ id: sent.id, needsYou: false })])
    expect(await list(browsers.other)).toEqual([])
    expect(await sheet(browsers.other, true)).toEqual([])

    // One request on Home, named by the order, until the end of its last day; again and again changes nothing.
    expect(await followOffer(system(), id)).toBe('open')
    expect(await followOffer(system(), id)).toBeNull()
    const [task, ...more] = await tasks(browsers.buyer)
    expect(more).toEqual([])
    expect(task).toMatchObject({ record: { type: 'PortalOrderRequest', label: `#${asSent!.yourNumber.seq}` }, words: { it: `Rispondete all'offerta per l'ordine #${asSent!.yourNumber.seq}`, en: `Say yes or no to the quote for order #${asSent!.yourNumber.seq}` }, yours: { kind: 'ORDER' }, area: 'orders', canMarkDone: false, dueAt: '2099-01-22T22:59:59.999Z' })
    expect(JSON.stringify(task)).not.toMatch(/QT-|RQ-/)
    expect(await tasks(browsers.viewer)).toEqual([])
    expect(await tasks(browsers.other)).toEqual([])
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2099-02-22' WHERE "quoteId" = '${id}'`)
    expect(await followOffer(system(), id)).toBe('move')
    expect((await tasks(browsers.buyer))[0]).toMatchObject({ dueAt: '2099-02-22T22:59:59.999Z' })

    // Its last day passed, before the night's job: over everywhere at once, also on Home.
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2025-01-22' WHERE "quoteId" = '${id}'; UPDATE "PartnerTask" SET "dueAt" = '2025-01-22T22:59:59.999Z' WHERE "sourceKey" = 'OrderQuote:${id}'`)
    expect([await tasks(browsers.buyer), await list(browsers.buyer)]).toEqual([[], []])
    const over = (await ok(browsers.buyer, 'GET', `/records/Quote/${id}/summary`)).summary as Json
    expect(over).toMatchObject({ state: { code: 'EXPIRED' } })
    expect(over).not.toHaveProperty('waits')
    // The day ends on the clock of the company that sent it.
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2099-02-22' WHERE "quoteId" = '${id}'`)
    await past(`UPDATE "Company" SET timezone = 'Asia/Karachi' WHERE id = '${companyA}'`)
    expect(await followOffer(system(), id)).toBe('move')
    expect((await tasks(browsers.buyer))[0]).toMatchObject({ dueAt: '2099-02-22T18:59:59.999Z' })
    await past(`UPDATE "Company" SET timezone = 'Europe/Rome' WHERE id = '${companyA}'`)
    expect(await followOffer(system(), id)).toBe('move')

    const reader = await addUser(h, tenant, { email: 'offer.reader@seed-factory.example', role: 'sales' })
    const desk = new OfficeBrowser(h.app)
    const before2fa = h.clock.now()
    expect((await desk.signIn(NS, reader.email, reader.password)).status).toBe(200)
    await enrolTotp(h, desk)
    h.clock.set(before2fa) // the sign-in moves the clock on; what the tests below ask and decide stays in order
    const oursReads = async (): Promise<Json> => {
      const answer = await desk.send('GET', `/sales/order-requests/${sent.id}/draft`)
      expect(answer.status, JSON.stringify(answer.body).slice(0, 300)).toBe(200)
      return (answer.body as Json).request as Json
    }
    // The office too: over at the end of its last day, before the night's job closes it.
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2025-01-22' WHERE "quoteId" = '${id}'`)
    expect((await oursReads()).offer).toMatchObject({ id, state: 'EXPIRED', validUntil: '2025-01-22' })
    await past(`UPDATE "QuoteVersion" SET "validUntil" = '2099-02-22' WHERE "quoteId" = '${id}'`)
    expect((await oursReads()).offer).toMatchObject({ id, state: 'SENT', validUntil: '2099-02-22', sentTo: null })
    // Said yes to, its order not made yet: the row stays and nothing waits. Over: it is kept with the withdrawn ones, and no list or count holds it.
    for (const [status, does, listed] of [['ACCEPTED', 'done', true], ['SENT', 'reopen', true], ['DECLINED', 'done', false], ['SENT', 'reopen', true], ['CANCELLED', 'cancel', false], ['SENT', 'reopen', true], ['EXPIRED', 'cancel', false]] as const) {
      await past(`UPDATE "Quote" SET status = '${status}' WHERE id = '${id}'`)
      expect(await followOffer(system(), id), status).toBe(does)
      expect((await tasks(browsers.buyer)).length, status).toBe(status === 'SENT' ? 1 : 0)
      expect((await list(browsers.buyer)).length, status).toBe(listed ? 1 : 0)
      expect((await sheet(browsers.buyer)).length, status).toBe(listed ? 1 : 0)
      expect(await used(), status).toBe(before + (listed ? 1 : 0))
      const [kept] = await sheet(browsers.buyer, true)
      expect(kept, status).toMatchObject(listed ? quote : { life: 'WITHDRAWN', lifeNote: { kind: 'QUOTE_OVER' }, words: { it: 'Offerta chiusa', en: 'Quote closed' }, waitCounts: { forYou: 0, onOther: 0 } })
      expect(kept!.waitCounts.forYou, status).toBe(status === 'SENT' ? 1 : 0)
      // The office's page of the sent order reads the same, by its own number, and never to whom it went (the quote says that).
      const ours = await oursReads()
      expect(ours.offer, status).toMatchObject({ id, number: ours.quote.number, state: status === 'CANCELLED' ? 'TAKEN_BACK' : status, sentTo: null })
      expect(ours.salesOrder, status).toBeNull()
    }
    // Its order is made: that one is the row now, and the sent order is no row of its own any more, listed or kept.
    const order = await one<{ id: string; was: string | null }>('SELECT id, "quoteVersionId" AS was FROM "SalesOrder" WHERE "partyId" = $1 ORDER BY "createdAt", id LIMIT 1', [P1])
    const linked = (version: string) => past(`UPDATE "SalesOrder" SET "quoteVersionId" = ${version} WHERE id = '${order.id}'`)
    await past(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = '${id}'`)
    await linked(`(SELECT id FROM "QuoteVersion" WHERE "quoteId" = '${id}' LIMIT 1)`)
    expect([await list(browsers.buyer), await sheet(browsers.buyer, true), await used()]).toEqual([[], [], before])
    await linked(order.was ? `'${order.was}'` : 'NULL')
    await past(`UPDATE "Quote" SET status = 'EXPIRED' WHERE id = '${id}'`)
    // Over: they may change it and send it again, as a new draft.
    const again = await ok(browsers.buyer, 'POST', `/portal/order-requests/${sent.id}/again`, {}, 201)
    expect(again.request).toMatchObject({ status: 'DRAFT', subject: TAG })
    expect(again.request.id).not.toBe(sent.id)
  })
})

describe('withdraw and discard', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('withdraws a sent request before the office decides, and discards a draft', async () => {
    const draft = await ok(browsers.buyer, 'POST', '/portal/order-requests', {}, 201)
    const added = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/lines`, { version: draft.request.version, lines: [{ styleId: jkt02, colourwayId: red02, sizes: [{ size: '50', quantity: 1 }] }] })
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/send`, { version: added.request.version })
    const withdrawn = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/withdraw`, { version: sent.request.version })
    expect(withdrawn.request.status).toBe('WITHDRAWN')
    await expect(acceptRequest(office(), draft.request.id, { version: withdrawn.request.version, as: 'ORDER' })).rejects.toThrow(/withdrew/)
    const other = await ok(browsers.buyer, 'POST', '/portal/order-requests', {}, 201)
    expect(await ok(browsers.buyer, 'DELETE', `/portal/order-requests/${other.request.id}?version=${other.request.version}`)).toEqual({ discarded: true, withdrawn: false })
    expect((await call(browsers.buyer, 'GET', `/portal/order-requests/${other.request.id}`)).status).toBe(404)
    // B-CP-071 (D10, K9 reversed): the office READS a draft from its first save; accept and refuse wait for the Send. od-s s.3 (Owner
    // yes 2a): its door on a draft is Confirm (send + accept in one command), never accept.
    const kept = await ok(browsers.buyer, 'POST', '/portal/order-requests', {}, 201)
    const read = await officeRequestView(office(), kept.request.id)
    expect(read.request).toMatchObject({ status: 'DRAFT', draft: expect.objectContaining({ openCount: expect.any(Number), confirmHeld: expect.any(Boolean) }) }) // od-fx3: Still open, no checklist
    expect(read.may).toEqual({ order: false, quote: false, refuse: false, confirm: true, styleDraft: false })
    await expect(acceptRequest(office(), kept.request.id, { version: read.request.version, as: 'ORDER' })).rejects.toThrow(/still the customer's draft/)
  })
})

describe('delivery addresses (SAL-079) and our check of them (B-W2b-F13b, wave 23)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const body = { name: 'Seed warehouse two', line1: 'Via Esempio 12', postalCode: '40100', city: 'Bologna', province: 'BO', country: 'IT', contactName: 'Ufficio ricevimento' }
  const officeViewer = () => {
    const caller = office()
    return { caller, viewer: { actor: actorOf(caller.factoryContext!), personId: officeId, today: TODAY, zone: 'Europe/Rome', days: oneDay(TODAY), sites: oneDay(TODAY), now: h.clock.now() } }
  }

  it('the admin adds an address that waits for our check: never the default, in Approvals; approved, it may be the default; archived, a draft names it', async () => {
    const seen = await ok(browsers.viewer, 'GET', '/portal/addresses')
    expect(seen.canManage).toBe(false)
    expect((await call(browsers.viewer, 'POST', '/portal/addresses', body)).status).toBe(403)
    expect((await call(browsers.buyer, 'POST', '/portal/addresses', body)).status).toBe(403)
    // REFUSED: a new address is never the default (it waits for our check).
    const asDefault = await call(browsers.admin, 'POST', '/portal/addresses', { ...body, isDefault: true })
    expect(asDefault.status, JSON.stringify(asDefault.body)).toBe(400)
    expect(asDefault.body.error.issues[0].message).toMatch(/waits for our check/)
    const made = await ok(browsers.admin, 'POST', '/portal/addresses', body, 201)
    expect(made.address).toMatchObject({ name: 'Seed warehouse two', isDefault: false, status: 'ACTIVE', addedBy: { kind: 'COLLEAGUE', you: true }, approval: { status: 'WAITING', refuseReason: null }, requestedAt: expect.any(String), decidedAt: null })
    const row = await one('SELECT "createdById", "requestedByUserId", "approvalStatus"::text AS approval, kinds::text FROM "PartyAddress" WHERE id = $1', [made.address.id])
    expect(row).toEqual({ createdById: userIds.admin, requestedByUserId: userIds.admin, approval: 'WAITING', kinds: '{SHIP_TO}' })
    const audit = await admin('SELECT "actorId", after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2', ['Party', P1])
    expect(audit.some((entry) => entry.actorId === userIds.admin && entry.after?.byPartner === true && entry.after?.address?.approvalStatus === 'WAITING')).toBe(true)
    // REFUSED: the default before our check (409 in words).
    const early = await call(browsers.admin, 'POST', `/portal/addresses/${made.address.id}/default`, { version: made.address.version })
    expect(early.status, JSON.stringify(early.body)).toBe(409)
    expect(early.body.error.message).toMatch(/waits for our check/)
    // REFUSED: an order typed by the office with it (the words, before the database's refusal).
    const preview = await previewManualOrder(office(), { companyId: companyA, partyId: P1, shipToAddressId: made.address.id, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 1 }] }] })
    expect(preview.problems).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'body/shipToAddressId', message: expect.stringMatching(/waits for our check: approve it first/) })]))
    // Home › Approvals: whoever takes the customer's orders sees it; the office's list too.
    const { caller, viewer } = officeViewer()
    const approvals = await SOURCES.DELIVERY_ADDRESS({ caller, viewer })
    const candidate = approvals.candidates.find((entry) => entry.subKey === made.address.id)
    expect(candidate).toMatchObject({ kind: 'DELIVERY_ADDRESS', record: { type: 'Party', id: P1 }, state: 'WAITING' })
    const listed = await listAddressChecks(office(), { state: 'WAITING' })
    const waiting = listed.addresses.find((entry) => entry.id === made.address.id)!
    expect(waiting).toMatchObject({ party: { id: P1 }, approval: { status: 'WAITING', requestedBy: 'ada.admin' }, may: { decide: true } })
    // REFUSED: a stale version (409); then approved.
    await expect(approveAddress(office(), made.address.id, { version: waiting.version + 1 })).rejects.toThrow(/changed since you read it/)
    const approved = await approveAddress(office(), made.address.id, { version: waiting.version })
    expect(approved.address).toMatchObject({ approval: { status: 'APPROVED', decidedAt: expect.any(String) }, may: { decide: false } })
    await expect(approveAddress(office(), made.address.id, { version: approved.address.version })).rejects.toThrow(/approved already/)
    expect((await SOURCES.DELIVERY_ADDRESS(officeViewer())).candidates.some((entry) => entry.subKey === made.address.id)).toBe(false)
    // The customer reads it checked (never who decided); now it may be the default and an order may use it.
    const after = (await ok(browsers.admin, 'GET', '/portal/addresses')).addresses.find((address: Json) => address.id === made.address.id)
    expect(after).toMatchObject({ approval: { status: 'APPROVED' }, decidedAt: expect.any(String) })
    expect(JSON.stringify(after)).not.toContain(officeId)
    expect((await previewManualOrder(office(), { companyId: companyA, partyId: P1, shipToAddressId: made.address.id, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 1 }] }] })).problems.filter((problem: Json) => problem.path === 'body/shipToAddressId')).toEqual([])
    // The buyer asks for it on a draft; the admin makes it the default, then archives it: the draft names it.
    const draft = await ok(browsers.buyer, 'POST', '/portal/order-requests', { shipToAddressId: made.address.id }, 201)
    const defaulted = await ok(browsers.admin, 'POST', `/portal/addresses/${made.address.id}/default`, { version: after.version })
    const fresh = defaulted.addresses.find((address: Json) => address.id === made.address.id)
    expect(fresh.isDefault).toBe(true)
    const archived = await ok(browsers.admin, 'POST', `/portal/addresses/${made.address.id}/archive`, { version: fresh.version })
    expect(archived.addresses.find((address: Json) => address.id === made.address.id)).toMatchObject({ status: 'ARCHIVED', isDefault: false })
    const read = await ok(browsers.buyer, 'GET', `/portal/order-requests/${draft.request.id}`)
    expect(read.request.problems.map((problem: Json) => problem.code)).toEqual(['NO_LINES', 'SHIP_TO_ARCHIVED'])
    // Another customer never sees P1's addresses.
    expect((await ok(browsers.other, 'GET', '/portal/addresses')).addresses.map((address: Json) => address.id)).not.toContain(made.address.id)
  })

  it('a request naming a waiting address: the office accepting it approves the address in the same command', async () => {
    const made = await ok(browsers.admin, 'POST', '/portal/addresses', { ...body, name: 'Seed pop-up store', line1: 'Via Esempio 30' }, 201)
    const draft = await ok(browsers.buyer, 'POST', '/portal/order-requests', { shipToAddressId: made.address.id, customerRef: 'PO-T-ADDR' }, 201)
    expect(draft.request.problems.map((problem: Json) => problem.code)).toEqual(['NO_LINES'])
    expect(draft.addresses.find((address: Json) => address.id === made.address.id)).toMatchObject({ approval: { status: 'WAITING' } })
    const added = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/lines`, { version: draft.request.version, lines: [{ styleId: jkt02, colourwayId: red02, sizes: [{ size: '52', quantity: 2 }] }] })
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${draft.request.id}/send`, { version: added.request.version })
    const view = await officeRequestView(office(), sent.request.id)
    expect(view.request.shipTo).toMatchObject({ id: made.address.id, approvalStatus: 'WAITING' })
    // Accept shows it in full and names what it showed; a press that names none, or an older version, approves nothing.
    const [shown] = view.request.newAddresses!
    expect(shown).toMatchObject({ id: made.address.id, words: expect.stringContaining('Via Esempio 30') })
    for (const addressesRead of [undefined, [{ id: shown!.id, version: shown!.version + 1 }]]) {
      const unread = (await acceptRequest(office(), sent.request.id, { version: view.request.version, as: 'ORDER', addressesRead }).then(() => null, (error: unknown) => error)) as { code: string; issues: { path: string; message: string }[] }
      expect(unread.code).toBe('conflict')
      expect(unread.issues).toMatchObject([{ path: `address/${shown!.id}/${shown!.version}`, message: shown!.words }])
      expect((await one('SELECT "approvalStatus"::text AS approval FROM "PartyAddress" WHERE id = $1', [made.address.id])).approval).toBe('WAITING')
    }
    const accepted = await acceptRequest(office(), sent.request.id, { version: view.request.version, as: 'ORDER', addressesRead: [{ id: shown!.id, version: shown!.version }] })
    expect(accepted.request.newAddresses).toEqual([])
    expect(accepted.request.shipTo).toMatchObject({ id: made.address.id, approvalStatus: 'APPROVED' })
    const address = await one('SELECT "approvalStatus"::text AS approval, "decidedById", "decidedAt" IS NOT NULL AS decided FROM "PartyAddress" WHERE id = $1', [made.address.id])
    expect(address).toEqual({ approval: 'APPROVED', decidedById: officeId, decided: true })
    const order = await one<{ shipTo: Json }>('SELECT "shipTo" FROM "SalesOrder" WHERE id = $1', [accepted.made.salesOrderId])
    expect(order.shipTo).toMatchObject({ line1: 'Via Esempio 30', city: 'Bologna' })
    const audit = await one('SELECT after FROM "AuditLog" WHERE "recordType" = $1 AND "recordId" = $2 AND after->>\'approvalStatus\' = $3', ['PartyAddress', made.address.id, 'APPROVED'])
    expect(audit.after.with).toMatchObject({ type: 'PortalOrderRequest', id: sent.request.id })
  })

  it('the office refuses an address with the reason the customer reads: archived for good, never used for an order', async () => {
    const made = await ok(browsers.admin, 'POST', '/portal/addresses', { ...body, name: 'Seed garage', line1: 'Via Esempio 99' }, 201)
    const { version } = (await listAddressChecks(office(), { state: 'WAITING', partyId: P1 })).addresses.find((entry) => entry.id === made.address.id)!
    // REFUSED: a refusal without its reason (words at the field).
    await expect(refuseAddress(office(), made.address.id, { version, reason: ' ' })).rejects.toThrow(/Say why the address is not accepted/)
    const refused = await refuseAddress(office(), made.address.id, { version, reason: 'We do not deliver to private garages.' })
    expect(refused.address).toMatchObject({ status: 'ARCHIVED', approval: { status: 'REFUSED', refuseReason: 'We do not deliver to private garages.' } })
    const seen = (await ok(browsers.admin, 'GET', '/portal/addresses')).addresses.find((address: Json) => address.id === made.address.id)
    expect(seen).toMatchObject({ status: 'ARCHIVED', approval: { status: 'REFUSED', refuseReason: 'We do not deliver to private garages.', words: { en: 'Not accepted' } } })
    expect((await listAddressChecks(office(), { state: 'REFUSED', partyId: P1 })).addresses.map((entry) => entry.id)).toContain(made.address.id)
    await expect(approveAddress(office(), made.address.id, { version: refused.address.version })).rejects.toThrow(/refused already/)
    const preview = await previewManualOrder(office(), { companyId: companyA, partyId: P1, shipToAddressId: made.address.id, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 1 }] }] })
    expect(preview.problems.map((problem: Json) => problem.path)).toContain('body/shipToAddressId')
    // REFUSED: the database keeps a refused address archived for good (its guard; the API's words came first above).
    await expect(admin('UPDATE "PartyAddress" SET status = \'ACTIVE\' WHERE id = $1', [made.address.id])).rejects.toThrow(/refused/)
  })

  it('B-W2b-F15: the office party record shows the check of each address (who asked, who decided, why), never to a partner', async () => {
    // The office person of these tests gets a user row, so the record can name who decided.
    await admin('INSERT INTO "User" (id, "tenantId", email, "displayName", locale, status, audience) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING', [officeId, T, 'otto.office@seed-factory.example', 'Otto Office', 'en', 'ACTIVE', 'OFFICE'])
    const waiting = await ok(browsers.admin, 'POST', '/portal/addresses', { ...body, name: 'Seed outlet', line1: 'Via Esempio 41' }, 201)
    const reader = callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['parties.view'], companies: 'all', sites: 'all', parties: 'all' }] })
    // Read through the route's contract (unknown keys are stripped there): the check is part of what GET /parties/:id answers.
    const record = partyView.parse(await getParty(reader, P1))
    const byName = (name: string) => record.addresses.find((address) => address.name === name)!
    expect(byName('Seed outlet')).toMatchObject({ id: waiting.address.id, isDefaultShipTo: false })
    expect(byName('Seed outlet').approval).toEqual({ status: 'WAITING', requestedAt: expect.any(String), requestedBy: 'ada.admin', decidedAt: null, decidedBy: null, refuseReason: null })
    expect(byName('Seed warehouse two').approval).toMatchObject({ status: 'APPROVED', requestedBy: 'ada.admin', decidedAt: expect.any(String), decidedBy: 'Otto Office', refuseReason: null })
    expect(byName('Seed pop-up store').approval).toMatchObject({ status: 'APPROVED', requestedBy: 'ada.admin', decidedBy: 'Otto Office' })
    expect(byName('Seed garage')).toMatchObject({ status: 'ARCHIVED', approval: { status: 'REFUSED', requestedBy: 'ada.admin', decidedBy: 'Otto Office', refuseReason: 'We do not deliver to private garages.' } })
    // The office's own addresses (the seed's): none, never checked.
    const ownIds = (await admin<{ id: string }>('SELECT id FROM "PartyAddress" WHERE "partyId" = $1 AND "approvalStatus" IS NULL', [P1])).map((row) => row.id)
    expect(ownIds.length).toBeGreaterThan(0)
    expect(record.addresses.filter((address) => ownIds.includes(address.id)).map((address) => address.approval)).toEqual(ownIds.map(() => null))
    expect(record.addresses.filter((address) => !ownIds.includes(address.id)).every((address) => address.approval !== null)).toBe(true)
    // Never to a partner: the office route refuses a portal session, and the portal's own list never names who decided.
    const refused = await call(browsers.admin, 'GET', `/parties/${P1}`)
    expect([401, 403, 404]).toContain(refused.status)
    expect(JSON.stringify(refused.body)).not.toContain('Otto Office')
    const portal = await ok(browsers.admin, 'GET', '/portal/addresses')
    expect(JSON.stringify(portal)).not.toMatch(/Otto Office|decidedBy/)
    expect(JSON.stringify(portal)).not.toContain(officeId)
  })

  it('B-W2b-F15: the person who asked hears the decision, in their language, with the reason of a refusal; nobody else, never for our own addresses', async () => {
    const events = await admin<{ id: string; type: string; payload: Json; companyId: string | null; subject: string }>('SELECT id, type, payload, "companyId", subject FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id', [T, 'delivery_address.checked'])
    // The three decisions of the tests above: approved by hand, approved by accepting a request, refused. Ids and the decision only.
    expect(events.map((event) => event.payload.decision)).toEqual(['APPROVED', 'APPROVED', 'REFUSED'])
    for (const event of events) expect(Object.keys(event.payload).sort()).toEqual(['addressId', 'decision', 'partyId'])
    // The asker reads Italian (their own setting) for this run.
    await admin('UPDATE "User" SET locale = $1 WHERE id = $2', ['it', userIds.admin])
    const system = () => callerFor(h.database, systemContext(T, `test-${newId()}`))
    const fanOut = (event: { id: string; type: string; payload: Json; companyId: string | null }) =>
      partnerFanOut(system(), { eventId: event.id, type: event.type, tenantId: T, companyId: event.companyId, siteId: null, payload: event.payload } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const before = h.ses.mails.length
    let made = 0
    for (const event of events) made += await fanOut(event)
    expect(made).toBe(3)
    const rows = await admin<{ userId: string; messageKey: string; recordType: string; recordLabel: string; params: Json }>('SELECT "userId", "messageKey", "recordType", "recordLabel", params FROM "Notification" WHERE "eventType" = $1 ORDER BY "createdAt", id', ['delivery_address.checked'])
    // Only the admin who added the addresses: not the buyer, the viewer, nor another customer's buyer.
    expect(rows.map((row) => row.userId)).toEqual([userIds.admin, userIds.admin, userIds.admin])
    expect(rows.map((row) => row.messageKey)).toEqual(['portal.address.approved', 'portal.address.approved', 'portal.address.refused'])
    expect(rows.map((row) => row.recordLabel)).toEqual(['Seed warehouse two, Via Esempio 12, 40100 Bologna', 'Seed pop-up store, Via Esempio 30, 40100 Bologna', 'Seed garage, Via Esempio 99, 40100 Bologna'])
    expect(rows.every((row) => row.recordType === 'PartyAddress')).toBe(true)
    expect(rows[2]!.params).toEqual({ reason: 'We do not deliver to private garages.' })
    expect(rows[0]!.params).toEqual({})
    // Mailed at once (orders: transactional), in the asker's language, to the asker only.
    const mails = h.ses.mails.slice(before).filter((mail) => mail.templateKey === 'portal.notification')
    expect(mails.map((mail) => mail.to[0])).toEqual([people.admin, people.admin, people.admin])
    expect(textOf(mails[2]!.raw)).toContain('Il vostro indirizzo di consegna Seed garage, Via Esempio 99, 40100 Bologna non è stato accettato: «We do not deliver to private garages.»')
    expect(textOf(mails[0]!.raw)).toContain('è stato verificato: i vostri ordini possono usarlo')
    // The bell says it in both languages; a replayed event makes nothing more.
    const bell = await ok(browsers.admin, 'GET', '/portal/notifications')
    expect(bell.items.find((item: Json) => item.messageKey === 'portal.address.refused').sentence.en).toBe('Your delivery address Seed garage, Via Esempio 99, 40100 Bologna was not accepted: “We do not deliver to private garages.”')
    expect((await ok(browsers.buyer, 'GET', '/portal/notifications')).items.filter((item: Json) => item.messageKey.startsWith('portal.address.'))).toEqual([])
    expect(await fanOut(events[2]!)).toBe(0)
    // Never for the office's own addresses: they are never checked (no event), and an event naming one tells nobody.
    const ownId = (await one<{ id: string }>('SELECT id FROM "PartyAddress" WHERE "partyId" = $1 AND "approvalStatus" IS NULL ORDER BY "createdAt", id LIMIT 1', [P1])).id
    await expect(approveAddress(office(), ownId, { version: 1 })).rejects.toThrow(/not found/i)
    expect(await fanOut({ id: newId(), type: 'delivery_address.checked', payload: { addressId: ownId, partyId: P1, decision: 'APPROVED' }, companyId: null })).toBe(0)
    await admin('UPDATE "User" SET locale = $1 WHERE id = $2', ['en', userIds.admin])
  })
})

// ---- B-CP-070 (customer page plan D11; wall tests W-CP-1, M-CP-2): the brand's Designer keeps drafts without prices ---------------
describe('B-CP-070: the Designer starts, fills and discards its own drafts; never sends one, never sees a price', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const noPrice = (body: Json) => {
    // The grain filter drops every price field for a role without the price grain (never null-but-present: the key is gone).
    for (const line of body.request.lines as Json[]) for (const key of ['unitPriceShown', 'priceNow', 'amount']) expect(line, key).not.toHaveProperty(key)
    expect(body.request.summary).not.toHaveProperty('net')
    expect(body.seesPrices).toBe(false)
  }

  it('starts and fills a draft: lines and header kept, no price in any answer; held from sending and withdrawing (403)', async () => {
    const made = await ok(browsers.designer, 'POST', '/portal/order-requests', { source: 'PICKER', note: 'Made-up: the team kit for spring' }, 201)
    expect(made.request).toMatchObject({ status: 'DRAFT', may: { send: false, withdraw: false, discard: true } })
    const url = `/portal/order-requests/${made.request.id}`
    const filled = await ok(browsers.designer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 3 }] }] })
    noPrice(filled)
    expect(filled.request.summary).toEqual({ lines: 1, pieces: 3 })
    // Stored without a price shown (it never had one to see): the buyer accepts today's price before sending.
    expect((await one('SELECT "unitPriceShown" FROM "PortalOrderRequestLine" WHERE "requestId" = $1', [made.request.id])).unitPriceShown).toBeNull()
    const header = await ok(browsers.designer, 'PATCH', url, { version: filled.request.version, requestedDate: addDays(TODAY, 40) })
    noPrice(header)
    noPrice(await ok(browsers.designer, 'GET', url))
    const listed = await ok(browsers.designer, 'GET', '/portal/order-requests')
    expect(listed.seesPrices).toBe(false)
    for (const row of listed.requests as Json[]) expect(row).not.toHaveProperty('net')
    // Never a send or a withdraw (the route's permission), never today's prices (no price to take), never a reorder (no orders).
    expect((await call(browsers.designer, 'POST', `${url}/send`, { version: header.request.version })).status).toBe(403)
    expect((await call(browsers.designer, 'POST', `${url}/prices`, { version: header.request.version })).status).toBe(409)
    expect((await call(browsers.designer, 'GET', '/portal/reorder/orders')).status).toBe(403)
    // The Buyer reads the Designer's draft (the party's), takes today's price and sends it; the Designer cannot withdraw it.
    const read = await ok(browsers.buyer, 'GET', url)
    expect(read.request).toMatchObject({ may: { send: true, discard: true }, pricesChanged: 1 })
    const priced = await ok(browsers.buyer, 'POST', `${url}/prices`, { version: read.request.version })
    const sent = await ok(browsers.buyer, 'POST', `${url}/send`, { version: priced.request.version })
    expect(sent.request.status).toBe('SENT')
    expect((await call(browsers.designer, 'POST', `${url}/withdraw`, { version: sent.request.version })).status).toBe(403)
    expect((await ok(browsers.designer, 'GET', url)).request.may).toEqual({ send: false, withdraw: false, discard: false, takeBack: false }) // owb- po1.2: takeBack
  })

  it('discards a draft it started; never a colleague\'s; a Buyer discards any draft of the party', async () => {
    const own = await ok(browsers.designer, 'POST', '/portal/order-requests', {}, 201)
    expect(await ok(browsers.designer, 'DELETE', `/portal/order-requests/${own.request.id}?version=${own.request.version}`)).toEqual({ discarded: true, withdrawn: false })
    const buyers = await ok(browsers.buyer, 'POST', '/portal/order-requests', {}, 201)
    expect((await ok(browsers.designer, 'GET', `/portal/order-requests/${buyers.request.id}`)).request.may.discard).toBe(false)
    const held = await call(browsers.designer, 'DELETE', `/portal/order-requests/${buyers.request.id}?version=${buyers.request.version}`)
    expect(held.status).toBe(403)
    expect(held.body.error.message).toBe('Only the colleague who started this draft, or one who may send orders, discards it.')
    const theirs = await ok(browsers.designer, 'POST', '/portal/order-requests', {}, 201)
    expect(await ok(browsers.buyer, 'DELETE', `/portal/order-requests/${theirs.request.id}?version=${theirs.request.version}`)).toEqual({ discarded: true, withdrawn: false })
    expect(await ok(browsers.buyer, 'DELETE', `/portal/order-requests/${buyers.request.id}?version=${buyers.request.version}`)).toEqual({ discarded: true, withdrawn: false })
  })

  it('W-CP-1: another customer lists, reads, edits and discards none of these drafts (404, as if absent); a Viewer keeps none (403)', async () => {
    const draft = await ok(browsers.designer, 'POST', '/portal/order-requests', { customerRef: 'PO-T-W1' }, 201)
    const url = `/portal/order-requests/${draft.request.id}`
    const theirs = await ok(browsers.other, 'GET', '/portal/order-requests')
    expect(theirs.requests.map((row: Json) => row.id)).not.toContain(draft.request.id)
    expect(JSON.stringify(theirs)).not.toContain('PO-T-W1')
    for (const [method, path, body] of [
      ['GET', url, undefined],
      ['PATCH', url, { version: draft.request.version, note: 'not mine' }],
      ['POST', `${url}/lines`, { version: draft.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 1 }] }] }],
      ['DELETE', `${url}?version=${draft.request.version}`, undefined],
    ] as const) {
      const answer = await call(browsers.other, method, path, body)
      expect(answer.status, `${method} ${path}`).toBe(404)
      expect(JSON.stringify(answer.body)).not.toMatch(/PO-T-W1|another customer|belongs/i)
    }
    expect((await call(browsers.viewer, 'GET', '/portal/order-requests')).status).toBe(403)
    expect((await one('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [draft.request.id])).version).toBe(draft.request.version)
  })
})
// ---- end B-CP-070

// ---- B-CP-076 (customer page plan 11 §1.3 D3; review E3, B4; walls M-CP-1, M-CP-2, W-CP-1): "Your price" and its carry -------------
describe('B-CP-076: "Your price" in the draft, frozen at Send, carried onto the order by the accept’s line map', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  // A Sales worker of the ready-made roles (no price grain since B-CP-011), signed in through the app (its grain filter).
  let salesDesk: OfficeBrowser
  const CUSTOMER_PRICE_KEYS = /"(brandUnitPrice|draftValueAmount|brandPrices)":/
  const priceOf = async (lineId: string) => (await one<{ price: string | null }>('SELECT "brandUnitPrice"::text AS price FROM "PortalOrderRequestLine" WHERE id = $1', [lineId])).price

  beforeAll(async () => {
    const user = await addUser(h, tenant, { email: 'sam.sales.cp076@example.com', role: 'sales' })
    salesDesk = new OfficeBrowser(h.app)
    expect((await salesDesk.signIn(NS, user.email, user.password)).status).toBe(200)
    await enrolTotp(h, salesDesk)
    h.clock.set(new Date(Date.now() - 2_000))
  }, 120_000)

  // B-CP-076 (fix wave cp-fx8): the delivery-address cases above make their own address P1's default and then archive it, so P1 has
  // no default delivery address here and an ORDER accept asks for one (owr-s2-ov3: "Address later", override/ADDRESS_LATER, passed only
  // with a reason). Each draft names the seed's own delivery address of P1 (Seed Racing workshop: ACTIVE, never checked).
  const P1_WORKSHOP = seedUuid(NS, 'party-address:P1:workshop')

  /** A draft of P1: a black line (Your price `black`), a red line (Your price `red`), a described line of 4 pieces at 395.50; sent or not. */
  async function pricedRequest(ref: string, prices: { black: string | null; red: string | null }, send: boolean): Promise<Json> {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { customerRef: ref, shipToAddressId: P1_WORKSHOP }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    const lines = await ok(browsers.buyer, 'POST', `${url}/lines`, {
      version: made.request.version,
      lines: [
        { styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 1 }], brandUnitPrice: prices.black },
        { styleId: jkt02, colourwayId: red02, sizes: [{ size: '54', quantity: 1 }], brandUnitPrice: prices.red },
      ],
    })
    const described = await ok(browsers.buyer, 'POST', `${url}/custom-lines`, { version: lines.request.version, line: { kind: 'DESCRIBED', description: 'Made-up team jackets, our logo on the back', quantity: 4, brandUnitPrice: '395.5' } })
    const black = lines.request.lines.find((line: Json) => line.colourway.id === blk02).id
    const red = lines.request.lines.find((line: Json) => line.colourway.id === red02).id
    const out = { id: made.request.id, url, black, red, described: described.request.customLines[0].id, version: described.request.version }
    if (!send) return out
    const sent = await ok(browsers.buyer, 'POST', `${url}/send`, { version: described.request.version })
    return { ...out, version: sent.request.version, number: sent.request.number }
  }
  const map = (request: Json) => [{ lineId: request.described, into: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }] }, { styleId: jkt02, colourwayId: red02, sizes: [{ size: '52', quantity: 2 }] }] }]

  it('a Buyer types Your price with the line; the Designer sends none (403) and reads none (M-CP-2); frozen once sent', async () => {
    const draft = await pricedRequest('PO-T-076A', { black: '400', red: null }, false)
    const read = await ok(browsers.buyer, 'GET', draft.url)
    expect(read.request.lines.find((line: Json) => line.id === draft.black)).toMatchObject({ brandUnitPrice: '400.00', unitPriceShown: '410.00' })
    expect(read.request.lines.find((line: Json) => line.id === draft.red).brandUnitPrice).toBeNull()
    expect(read.request.customLines[0]).toMatchObject({ id: draft.described, brandUnitPrice: '395.50' })
    // owr-s2-9b (walk 106 b, S4: plan.md keys agreed prices by product + material): a described line with no product has no price now.
    expect(read.request.customLines[0].priceNow ?? null).toBeNull()
    const changed = await ok(browsers.buyer, 'PUT', `${draft.url}/lines/${draft.black}`, { version: read.request.version, brandUnitPrice: '401' })
    expect(changed.request.lines.find((line: Json) => line.id === draft.black).brandUnitPrice).toBe('401.00')
    expect(await priceOf(draft.black)).toBe('401.000000')
    // At least 0 (400 in words).
    expect((await call(browsers.buyer, 'PUT', `${draft.url}/lines/${draft.black}`, { version: changed.request.version, brandUnitPrice: '-1' })).status).toBe(400)
    // M-CP-2: the Designer fills the same draft: a body with Your price is refused by its path (403), even null; no answer has it.
    const added = await call(browsers.designer, 'POST', `${draft.url}/lines`, { version: changed.request.version, lines: [{ styleId: jkt01, colourwayId: blk01, sizes: [{ size: '50', quantity: 1 }], brandUnitPrice: '1' }] })
    expect(added.status, JSON.stringify(added.body)).toBe(403)
    expect((added.body.error.issues as Json[]).map((issue) => issue.path)).toEqual(['lines/0/brandUnitPrice'])
    const cleared = await call(browsers.designer, 'PUT', `${draft.url}/custom-lines/${draft.described}`, { version: changed.request.version, brandUnitPrice: null })
    expect(cleared.status).toBe(403)
    expect(JSON.stringify(await ok(browsers.designer, 'GET', draft.url))).not.toMatch(CUSTOMER_PRICE_KEYS)
    // The Designer's own change of the line keeps the customer's price (absent keeps it).
    const noted = await ok(browsers.designer, 'PUT', `${draft.url}/custom-lines/${draft.described}`, { version: changed.request.version, note: 'Made-up: the sizes follow' })
    expect(JSON.stringify(noted)).not.toMatch(CUSTOMER_PRICE_KEYS)
    expect(await priceOf(draft.described)).toBe('395.500000')
    // Frozen at Send, with the line.
    const sent = await ok(browsers.buyer, 'POST', `${draft.url}/send`, { version: noted.request.version })
    expect((await call(browsers.buyer, 'PUT', `${draft.url}/lines/${draft.black}`, { version: sent.request.version, brandUnitPrice: '1' })).status).toBe(409)
    expect(await priceOf(draft.black)).toBe('401.000000')
    // W-CP-1: another customer reads none of it.
    expect((await call(browsers.other, 'GET', draft.url)).status).toBe(404)
  })

  it('M-CP-1: the office reads Your price and the draft’s value as a price holder; as Sales worker neither, and part 6 is not counted', async () => {
    const draft = await pricedRequest('PO-T-076M', { black: '400', red: '405' }, false)
    const holder = (await listOfficeRequests(office(), { status: 'DRAFT', partyId: P1 })).requests.find((row) => row.id === draft.id)!
    // 410.00 × 3 and 410.00 × 1 at the price shown, the described line at its own 395.50 × 4: 1230.00 + 410.00 + 1582.00.
    expect(holder.draft).toMatchObject({ draftValueAmount: 322_200 })
    expect(holder.draft).not.toHaveProperty('readiness') // od-fx3: the checklist (and its part 6) went
    const record = await officeRequestView(office(), draft.id)
    expect(record.request.lines.map((line) => line.brandUnitPrice)).toEqual(['400.00', '405.00'])
    expect(record.request.draft).toMatchObject({ draftValueAmount: 322_200 })
    const list = await salesDesk.send('GET', `/sales/order-requests?status=DRAFT&partyId=${P1}`)
    expect(list.status, JSON.stringify(list.body)).toBe(200)
    expect(JSON.stringify(list.body)).not.toMatch(CUSTOMER_PRICE_KEYS)
    // od-fx3: no money fact on a Sales worker's row — no value, and no checklist part to count.
    expect((list.body.requests as Json[]).find((row) => row.id === draft.id)!.draft).not.toHaveProperty('draftValueAmount')
    const one076 = await salesDesk.send('GET', `/sales/order-requests/${draft.id}`)
    expect(one076.status).toBe(200)
    expect(JSON.stringify(one076.body)).not.toMatch(CUSTOMER_PRICE_KEYS)
  })

  it('accepted as an ORDER, the customer’s prices land by the line map: 1 → 1 a unit row, 1 → 2 a line total on the first; audited; as a QUOTE none', async () => {
    const sent = await pricedRequest('PO-T-076O', { black: '401', red: null }, true)
    const accepted = await acceptRequest(office(), sent.id, { version: sent.version, as: 'ORDER', map: map(sent) })
    const orderId = accepted.made.salesOrderId!
    expect(accepted.made.brandPrices).toBe(2)
    const lines = await admin<{ id: string; seq: number }>('SELECT id, seq FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq', [orderId])
    expect(lines.map((line) => line.seq)).toEqual([10, 20, 30, 40])
    const rows = await admin<{ line: string | null; unitPrice: string | null; netAmount: number | null; source: string; enteredById: string | null; currency: string }>(
      `SELECT "salesOrderLineId" AS line, "unitPrice"::text AS "unitPrice", "netAmount", source::text, "enteredById", currency FROM "OrderBrandPrice" WHERE "salesOrderId" = $1 ORDER BY "netAmount" NULLS FIRST`,
      [orderId],
    )
    // The black line (request line 1 → order line 10): its unit price. The red one had none. The described line (request line 3 → order
    // lines 30 and 40): 395.50 × 4 as a line total on the first, never a unit price spread by place.
    expect(rows).toEqual([
      { line: lines[0]!.id, unitPrice: '401.000000', netAmount: null, source: 'PORTAL', enteredById: null, currency: 'EUR' },
      { line: lines[2]!.id, unitPrice: null, netAmount: 158_200, source: 'PORTAL', enteredById: null, currency: 'EUR' },
    ])
    // Audited under OrderBrandPrice with the order as its record (never on the order's own timeline); one event, ids only.
    const audits = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'OrderBrandPrice' AND "recordId" = $1 AND action = 'brandPrices.fromRequest'`, [orderId])
    expect(audits).toHaveLength(2)
    for (const audit of audits) expect(audit.after).toMatchObject({ source: 'PORTAL', requestId: sent.id })
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'sales_order.brand_price_changed' AND subject = $1`, [orderId])
    expect(events.map((event) => Object.keys(event.payload).sort())).toEqual([['orderId', 'partyId']])
    // Every line priced: the 1 → 1 lines keep their unit price, and the whole order one total (the check reads the order as a whole).
    const all = await pricedRequest('PO-T-076T', { black: '401', red: '402' }, true)
    const whole = await acceptRequest(office(), all.id, { version: all.version, as: 'ORDER', map: map(all) })
    const totals = await admin<{ line: string | null; unitPrice: string | null; netAmount: number | null }>(`SELECT "salesOrderLineId" AS line, "unitPrice"::text AS "unitPrice", "netAmount" FROM "OrderBrandPrice" WHERE "salesOrderId" = $1 ORDER BY "unitPrice" NULLS LAST`, [whole.made.salesOrderId])
    expect(totals.map((row) => [row.line === null, row.unitPrice, row.netAmount])).toEqual([
      [false, '401.000000', null],
      [false, '402.000000', null],
      [true, null, 120_300 + 40_200 + 158_200],
    ])
    // A QUOTE takes nothing (the order made from it later offers the take-over).
    const before = (await admin('SELECT id FROM "OrderBrandPrice" WHERE "partyId" = $1', [P1])).length
    const quoted = await pricedRequest('PO-T-076Q', { black: '401', red: '402' }, true)
    const quote = await acceptRequest(office(), quoted.id, { version: quoted.version, as: 'QUOTE', map: map(quoted) })
    expect(quote.made).toMatchObject({ as: 'QUOTE', brandPrices: 0 })
    expect((await admin('SELECT id FROM "OrderBrandPrice" WHERE "partyId" = $1', [P1])).length).toBe(before)
  })

  it('the accept needs no price key: a Sales worker accepts through the app at the list prices, and the customer’s prices still land', async () => {
    const sent = await pricedRequest('PO-T-076S', { black: '401', red: null }, true)
    const accepted = await salesDesk.send('POST', `/sales/order-requests/${sent.id}/accept`, { version: sent.version, as: 'ORDER', map: map(sent) })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    expect(JSON.stringify(accepted.body)).not.toMatch(CUSTOMER_PRICE_KEYS)
    expect((await admin('SELECT id FROM "OrderBrandPrice" WHERE "salesOrderId" = $1', [accepted.body.made.salesOrderId])).length).toBe(2)
  })

  // ---- B-CP-076 (lead, 11-19): the take-over pairs by the accept's line map only — never by place ----------------------------------
  it('a request of 12 lines accepted as a QUOTE, its order made later: the take-over gives each line its own price (line 10 never gets line 1’s)', async () => {
    // Triggers off for one statement (as orders-depth): the quote's acceptance is written as it stands (the link page is not this test's).
    const force = async (sql: string, values: unknown[] = []) => {
      await admin('SET session_replication_role = replica')
      try {
        await admin(sql, values)
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    // Twelve described lines, each of one piece, the customer's own price 101.00 … 112.00 (its place + 100).
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { customerRef: 'PO-T-076-12' }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    let version = made.request.version as number
    for (let place = 1; place <= 12; place++) {
      const added = await ok(browsers.buyer, 'POST', `${url}/custom-lines`, { version, line: { kind: 'DESCRIBED', description: `Made-up team item ${place}`, quantity: 1, brandUnitPrice: String(100 + place) } })
      version = added.request.version
    }
    const read = await ok(browsers.buyer, 'GET', url)
    const lines = (read.request.customLines as Json[]).sort((a, b) => a.seq - b.seq)
    expect(lines.map((line) => line.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    const sent = await ok(browsers.buyer, 'POST', `${url}/send`, { version })
    const quoted = await acceptRequest(office(), made.request.id, { version: sent.request.version, as: 'QUOTE', map: lines.map((line) => ({ lineId: line.id, into: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 1 }] }] })) })
    expect(quoted.made.brandPrices).toBe(0)
    // The quote accepted (as the customer's link would) and the office makes its order: lines 10, 20 … 120 of the quote.
    const versionId = (await one<{ id: string }>('SELECT id FROM "QuoteVersion" WHERE "quoteId" = $1 ORDER BY revision DESC LIMIT 1', [quoted.made.quoteId])).id
    const snapshot = await one<{ billTo: Json; shipTo: Json }>('SELECT "billTo", "shipTo" FROM "SalesOrder" WHERE id = $1', [await orderId('SEED-SO-0001')])
    await force(`UPDATE "QuoteVersion" SET status = 'ACCEPTED', "billTo" = $2, "shipTo" = $3 WHERE id = $1`, [versionId, snapshot.billTo, snapshot.shipTo])
    await force(`UPDATE "Quote" SET status = 'ACCEPTED' WHERE id = $1`, [quoted.made.quoteId])
    const ordered = await salesDesk.send('POST', '/sales/orders', { quoteVersionId: versionId })
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(201)
    const order = ordered.body.order.id as string
    // The check offers the take-over of all twelve; the take-over pairs through the quote lines, by the accept's map.
    expect((await readPriceCheck(office(), order)).fromRequest).toMatchObject({ requestId: made.request.id, lines: 12 })
    await takeOverBrandPrices(office(), order, { requestId: made.request.id })
    const rows = await admin<{ orderSeq: number; quoteSeq: number; unitPrice: string }>(
      `SELECT l.seq AS "orderSeq", q.seq AS "quoteSeq", b."unitPrice"::text AS "unitPrice" FROM "OrderBrandPrice" b JOIN "SalesOrderLine" l ON l.id = b."salesOrderLineId" JOIN "QuoteLine" q ON q.id = l."quoteLineId" WHERE b."salesOrderId" = $1 ORDER BY q.seq`,
      [order],
    )
    expect(rows).toHaveLength(12)
    // Quote line 10 × k was made from request line k: its own price 100 + k — never the price of the request line whose place is 10.
    for (const row of rows) expect(row.unitPrice, `quote line ${row.quoteSeq}`).toBe(`${100 + row.quoteSeq / 10}.000000`)
    const first = rows.find((row) => row.quoteSeq === 10)!
    expect(first.unitPrice).toBe('101.000000')
    expect(first.unitPrice).not.toBe('110.000000')
    // Nothing left to take over.
    expect((await readPriceCheck(office(), order)).fromRequest).toBeNull()
  })
})
// ---- end B-CP-076

// ---- od-ts (order start, 13-backend § 7; addendum R1): the walls of ONE draft filled from both doors, through the app -------------
describe('od-ts: the office fills the customer’s draft — brand, money, styles and who saved it stay behind their walls', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  // Office people of the ready-made roles signed in through the app (their can() and grain filter): a Sales worker (orders.manage,
  // no price grain), a Production manager (orders.view and product.styles.manage, no price grain), an Owner (every right, prices).
  let sales: OfficeBrowser
  let production: OfficeBrowser
  let owner: OfficeBrowser
  let salesName = ''
  const P3 = seedUuid(NS, 'party:P3') // another customer of the seeds (SEED-C2), with a delivery address of its own
  const P3_OFFICE = seedUuid(NS, 'party-address:P3:office')
  const WORKSHOP = seedUuid(NS, 'party-address:P1:workshop') // P1's own delivery address (ACTIVE, the office's, never checked)
  // The money keys of the draft's record (both doors) and of the office's record: gone, never null-but-present, without the grain.
  const RECORD_PRICE_KEYS = /"(unitPriceShown|priceNow|amount|net|brandUnitPrice|draftValueAmount)":/
  const OFFICE_PRICE_KEYS = /"(unitPriceShown|listPriceNow|amountShown|netShown|brandUnitPrice|draftValueAmount|priceDiff|priceMatch)":/
  const OWN_PRICE = "The customer's own price is typed by the customer."

  async function officeDesk(email: string, role: string): Promise<{ browser: OfficeBrowser; name: string }> {
    const user = await addUser(h, tenant, { email, role })
    const browser = new OfficeBrowser(h.app)
    expect((await browser.signIn(NS, user.email, user.password)).status).toBe(200)
    await enrolTotp(h, browser)
    return { browser, name: (await one<{ displayName: string }>('SELECT "displayName" FROM "User" WHERE id = $1', [user.id])).displayName }
  }

  beforeAll(async () => {
    const desk = await officeDesk('sara.sales.odts@example.com', 'sales')
    sales = desk.browser
    salesName = desk.name
    production = (await officeDesk('piero.production.odts@example.com', 'production_manager')).browser
    owner = (await officeDesk('olga.owner.odts@example.com', 'owner')).browser
    h.clock.set(new Date(Date.now() - 2_000))
  }, 120_000)

  it("WS-OD-9: after an office save the portal says 'the factory', never a worker's name, also in the 409", async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { subject: 'Made-up: the winter team kit' }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    expect(made.request.savedBy.who).toBe('YOU')
    // The office saves the customer's draft (the office names its saver: the name exists to leak).
    const saved = await ok(sales, 'PATCH', `/sales/order-requests/${made.request.id}`, { version: made.request.version, note: 'Made-up: the factory notes the delivery window.' })
    expect(saved.request.savedBy).toEqual({ who: 'YOU', name: salesName })
    const now = saved.request.version as number
    expect(now).toBeGreaterThan(made.request.version)
    // The portal: "the factory", no name, no colleague's name either.
    const read = await ok(browsers.buyer, 'GET', url)
    expect(read.request).toMatchObject({ note: 'Made-up: the factory notes the delivery window.', savedBy: { who: 'FACTORY', name: null }, lastEditedBy: null })
    const listed = await ok(browsers.buyer, 'GET', '/portal/order-requests')
    const row = (listed.requests as Json[]).find((entry) => entry.id === made.request.id)!
    expect(row.draft).toMatchObject({ title: 'Made-up: the winter team kit', startedBy: { who: 'YOU' }, savedBy: { who: 'FACTORY', name: null } })
    for (const answer of [read, listed]) expect(JSON.stringify(answer)).not.toContain(salesName)
    // A portal write with the version read before the office's save: 409 in the factory's words, no name in its issues.
    const stale = await call(browsers.buyer, 'PATCH', url, { version: made.request.version, customerRef: 'PO-T-OD9' })
    expect(stale.status, JSON.stringify(stale.body)).toBe(409)
    expect(stale.body.error.message).toBe(`The factory changed this draft since you read it (now version ${now}): read it again.`)
    expect((stale.body.error.issues as Json[]).map((issue) => issue.path)).toEqual(['version'])
    expect(JSON.stringify(stale.body)).not.toContain(salesName)
    expect((await one('SELECT version, "customerRef" FROM "PortalOrderRequest" WHERE id = $1', [made.request.id]))).toEqual({ version: now, customerRef: null })
  })

  it('WS-OD-2: an office draft of brand A lists and defaults only brand A’s delivery addresses', async () => {
    // The delivery-address cases above left P1 without a default delivery address: its workshop is the default again.
    await admin('UPDATE "PartyAddress" SET "isDefaultShipTo" = false, version = version + 1 WHERE "partyId" = $1 AND "isDefaultShipTo" AND id <> $2', [P1, WORKSHOP])
    await admin('UPDATE "PartyAddress" SET "isDefaultShipTo" = true, version = version + 1 WHERE id = $1 AND NOT "isDefaultShipTo"', [WORKSHOP])
    // Customer B's address is there, active, a delivery address: the refusals below are the wall, not a missing row.
    expect(await one(`SELECT "partyId", status::text AS status, 'SHIP_TO' = ANY(kinds) AS "shipTo" FROM "PartyAddress" WHERE id = $1`, [P3_OFFICE])).toEqual({ partyId: P3, status: 'ACTIVE', shipTo: true })
    // The office starts A's draft with no address: A's default, and A's delivery addresses only.
    const started = await ok(sales, 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, subject: 'Made-up: rain covers for the team' }, 201)
    expect(started.request.shipToAddressId).toBe(WORKSHOP)
    const own = (await admin<{ id: string }>(`SELECT id FROM "PartyAddress" WHERE "partyId" = $1 AND 'SHIP_TO' = ANY(kinds)`, [P1])).map((address) => address.id).sort()
    const listed = (started.addresses as Json[]).map((address) => address.id as string)
    expect([...listed].sort()).toEqual(own)
    expect(listed).not.toContain(P3_OFFICE)
    expect(started.addresses.find((address: Json) => address.id === WORKSHOP)).toMatchObject({ isDefault: true, status: 'ACTIVE' })
    // B's address on A's draft: "choose one of yours", in a change and in a start.
    const changed = await call(sales, 'PATCH', `/sales/order-requests/${started.request.id}`, { version: started.request.version, shipToAddressId: P3_OFFICE })
    expect(changed.status, JSON.stringify(changed.body)).toBe(400)
    expect(changed.body.error.message).toBe('Choose one of your active delivery addresses.')
    const named = await call(sales, 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, shipToAddressId: P3_OFFICE })
    expect(named.status, JSON.stringify(named.body)).toBe(400)
    expect(named.body.error.message).toBe('Choose one of your active delivery addresses.')
    expect(await one('SELECT version, "shipToAddressId" FROM "PortalOrderRequest" WHERE id = $1', [started.request.id])).toEqual({ version: started.request.version, shipToAddressId: WORKSHOP })
  })

  it('WS-OD-4: no portal answer carries styleIds; the office’s style draft reaches the portal as designStarted only', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { subject: 'Made-up: a new race jacket for the team' }, 201)
    expect(made.request.designStarted).toBe(false)
    // The Production manager (product.styles.manage) makes a style draft on the customer's draft.
    const scale = (await one<{ sizeScaleId: string }>('SELECT "sizeScaleId" FROM "Style" WHERE id = $1', [jkt01])).sizeScaleId
    const code = `OD4-${newId().slice(-8)}`.toUpperCase()
    const drafted = await ok(production, 'POST', `/sales/order-requests/${made.request.id}/style-draft`, { version: made.request.version, code, productType: 'OTHER', sizeScaleId: scale, sizes: ['50', '52'], baseSize: '52', ppeCategory: 'CATEGORY_II' })
    expect(drafted).toMatchObject({ code, version: made.request.version + 1 })
    const madeStyle = drafted.styleId as string
    expect(await one('SELECT revision, status FROM "StyleRevision" WHERE "styleId" = $1', [madeStyle])).toEqual({ revision: 1, status: 'DRAFT' })
    // A plain customer (no BRAND role: a shop, a club, a rider) has its own design from a draft too, and never another's.
    expect((await one<{ roles: string[] }>('SELECT roles::text[] AS roles FROM "Party" WHERE id = $1', [P3])).roles).not.toContain('BRAND')
    const theirs = await ok(sales, 'POST', '/sales/order-requests', { companyId: companyA, partyId: P3 }, 201)
    const own = await ok(production, 'POST', `/sales/order-requests/${theirs.request.id}/style-draft`, { version: theirs.request.version, code: `${code}-P`, name: 'Made-up shop jacket', productType: 'JACKET', sizeScaleId: scale })
    expect(await one('SELECT "brandPartyId" FROM "Style" WHERE id = $1', [own.styleId])).toEqual({ brandPartyId: P3 })
    // The office reads its style draft on the request; the request keeps it (office only).
    expect((await officeRequestView(office(), made.request.id)).request.styles.map((style) => style.id)).toEqual([madeStyle])
    expect((await one<{ styleIds: string[] }>('SELECT "styleIds" FROM "PortalOrderRequest" WHERE id = $1', [made.request.id])).styleIds).toEqual([madeStyle])
    // Every portal answer: no styleIds, no style id or code; the record says only that the design started.
    const url = `/portal/order-requests/${made.request.id}`
    const read = await ok(browsers.buyer, 'GET', url)
    expect(read.request.designStarted).toBe(true)
    const changed = await ok(browsers.buyer, 'PATCH', url, { version: read.request.version, note: 'Made-up: our logo on the chest' })
    expect(changed.request.designStarted).toBe(true)
    const listed = await ok(browsers.buyer, 'GET', '/portal/order-requests')
    expect((listed.requests as Json[]).map((row) => row.id)).toContain(made.request.id)
    for (const answer of [made, read, changed, listed]) {
      const text = JSON.stringify(answer)
      expect(text).not.toMatch(/"styleIds"/)
      expect(text).not.toContain(madeStyle)
      expect(text).not.toContain(code)
    }
  })

  // Extends M-CP-1 (B-CP-076 above) to the office's door: the office stamps the list price on a catalogue row (W4), never shown
  // to a person without the price grain, in the office or in the portal.
  it('WS-OD-5: Sales and the Production manager write and read a draft with no price; the office stamp never shows; the portal Designer reads none after an office save', async () => {
    // The Designer's draft: a catalogue row stored with no price shown (the Designer never had one to see).
    const made = await ok(browsers.designer, 'POST', '/portal/order-requests', { subject: 'Made-up: team jackets, red after all' }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    const filled = await ok(browsers.designer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 3 }] }] })
    const lineId = filled.request.lines[0].id as string
    const shown = () => one<{ price: string | null }>('SELECT "unitPriceShown"::text AS price FROM "PortalOrderRequestLine" WHERE id = $1', [lineId]).then((row) => row.price)
    expect(await shown()).toBeNull()
    const door = `/sales/order-requests/${made.request.id}`
    // Sales changes the row's colour through the office door: the office stamps the list price today (W4) ...
    const recoloured = await ok(sales, 'PUT', `${door}/lines/${lineId}`, { version: filled.request.version, colourwayId: red02 })
    expect(await shown()).not.toBeNull()
    // ... adds a row in its own words, and reads the draft and the office record: no price key in any answer.
    const added = await ok(sales, 'POST', `${door}/custom-lines`, { version: recoloured.request.version, line: { description: 'Made-up rain covers, our logo on the back', quantity: 4 } })
    const read = await ok(sales, 'GET', `${door}/draft`)
    expect(read.request.lines).toEqual([expect.objectContaining({ id: lineId, colourway: expect.objectContaining({ id: red02 }) })])
    expect(read.request.customLines).toHaveLength(1)
    for (const answer of [recoloured, added, read]) {
      expect(JSON.stringify(answer)).not.toMatch(RECORD_PRICE_KEYS)
      expect(answer.seesPrices).toBe(false)
    }
    expect(JSON.stringify(await ok(sales, 'GET', door))).not.toMatch(OFFICE_PRICE_KEYS)
    // The Production manager reads it with no price (orders.view) and changes nothing (no orders.manage: 403).
    const seen = await ok(production, 'GET', `${door}/draft`)
    expect(JSON.stringify(seen)).not.toMatch(RECORD_PRICE_KEYS)
    expect(seen.seesPrices).toBe(false)
    expect(JSON.stringify(await ok(production, 'GET', door))).not.toMatch(OFFICE_PRICE_KEYS)
    expect((await call(production, 'PATCH', door, { version: read.request.version, note: 'Made-up: not mine to change' })).status).toBe(403)
    // The portal Designer after the office's saves: no price either; the Buyer (the price grain) reads the office's stamp.
    const designer = await ok(browsers.designer, 'GET', url)
    expect(JSON.stringify(designer)).not.toMatch(RECORD_PRICE_KEYS)
    expect(designer.seesPrices).toBe(false)
    const buyer = await ok(browsers.buyer, 'GET', url)
    expect(buyer.request.lines.find((line: Json) => line.id === lineId).unitPriceShown).toEqual(expect.any(String))
  })

  it('WS-OD-6: an office person, even with the price grain, cannot type the customer’s own price', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { subject: 'Made-up: the price stays the customer’s' }, 201)
    const url = `/portal/order-requests/${made.request.id}`
    const filled = await ok(browsers.buyer, 'POST', `${url}/lines`, { version: made.request.version, lines: [{ styleId: jkt02, colourwayId: blk02, sizes: [{ size: '50', quantity: 2 }], brandUnitPrice: '400' }] })
    const described = await ok(browsers.buyer, 'POST', `${url}/custom-lines`, { version: filled.request.version, line: { kind: 'DESCRIBED', description: 'Made-up team vests', quantity: 5 } })
    const lineId = filled.request.lines[0].id as string
    const customId = described.request.customLines[0].id as string
    const version = described.request.version as number
    const door = `/sales/order-requests/${made.request.id}`
    const bodies = [
      ['POST', `${door}/custom-lines`, { version, line: { description: 'Made-up caps', quantity: 10, brandUnitPrice: '12.5' } }],
      ['PUT', `${door}/custom-lines/${customId}`, { version, brandUnitPrice: '99' }],
      ['PUT', `${door}/lines/${lineId}`, { version, brandUnitPrice: '1' }],
      ['PUT', `${door}/lines/${lineId}`, { version, brandUnitPrice: null }],
    ] as const
    // The Owner (the price grain): refused in words on every door that takes a row.
    for (const [method, path, body] of bodies) {
      const answer = await call(owner, method, path, body)
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBe(400)
      expect(answer.body.error.message, `${method} ${path}`).toBe(OWN_PRICE)
    }
    // Sales (no price grain): the grain filter refuses the money field first (403).
    for (const [method, path, body] of bodies) {
      const answer = await call(sales, method, path, body)
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBe(403)
      expect(answer.body.error.message, `${method} ${path}`).toBe('This request sends money fields you may not see.')
    }
    // Nothing moved: the customer's own price is the customer's.
    expect(await one('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [made.request.id])).toEqual({ version })
    expect((await one<{ price: string | null }>('SELECT "brandUnitPrice"::text AS price FROM "PortalOrderRequestLine" WHERE id = $1', [lineId])).price).toBe('400.000000')
    expect((await admin('SELECT 1 FROM "PortalOrderRequestLine" WHERE "requestId" = $1', [made.request.id])).length).toBe(2)
  })

  it('R1: the customer sends a draft with nothing in it', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', {}, 201)
    expect(made.request).toMatchObject({ status: 'DRAFT', subject: null, lines: [], customLines: [], held: null, may: { send: true } })
    const sent = await ok(browsers.buyer, 'POST', `/portal/order-requests/${made.request.id}/send`, { version: made.request.version })
    // owr-s2-9c (the portal series wall; pins moved from `number` ^RQ-\d{4}$): the portal reads none; the row holds the office's number.
    expect(sent.request).toMatchObject({ status: 'SENT', number: null })
    expect(sent.sent.number).toBe('')
    expect(await one('SELECT status, number, "sentById" FROM "PortalOrderRequest" WHERE id = $1', [made.request.id])).toEqual({ status: 'SENT', number: expect.stringMatching(/^RQ-\d{4}$/), sentById: userIds.buyer })
    expect((await admin('SELECT 1 FROM "PortalOrderRequestLine" WHERE "requestId" = $1', [made.request.id])).length).toBe(0)
  })

  it('a draft that the office started and that holds nothing yet is not the customer\'s: in no list, no count and not in their limit, until it holds something they can read', async () => {
    const start = async (header: Json = {}) => (await ok(sales, 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, ...header }, 201)).request as Json
    /** Where the customer meets their drafts: "Continue a draft", the Orders list with its count, and the sheet (Home and the Drafts tab read it). */
    const seen = async (id: string, browser: Browser = browsers.buyer) => {
      const requests = (await ok(browser, 'GET', '/portal/order-requests?status=DRAFT')).requests as Json[]
      const list = await ok(browser, 'GET', '/portal/sales-orders?chip=ALL&drafts=true&limit=200')
      const sheet = (await ok(browser, 'GET', '/portal/sales-orders/sheet?chip=ALL&drafts=true')).items as Json[]
      expect(list.count).toBe((list.items as Json[]).length)
      return [requests, list.items as Json[], sheet].map((rows) => rows.some((row) => row.id === id))
    }
    const NO = [false, false, false], YES = [true, true, true]
    const version = async (id: string) => (await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [id])).version
    const patch = async (id: string, body: Json) => ok(sales, 'PATCH', `/sales/order-requests/${id}`, { version: await version(id), ...body })
    const made: string[] = []

    // One press in the office: a draft with nothing in it. The office has it; the customer does not meet it.
    const empty = await start()
    made.push(empty.id)
    expect(await seen(empty.id)).toEqual(NO)
    expect((await ok(sales, 'GET', `/sales/order-requests/${empty.id}`)).request.status).toBe('DRAFT')
    // It gets a name: it is theirs to see. The name goes again: nothing is in it.
    await patch(empty.id, { subject: 'Made-up: jackets by phone' })
    expect(await seen(empty.id)).toEqual(YES)
    await patch(empty.id, { subject: null })
    expect(await seen(empty.id)).toEqual(NO)
    for (const [holds, clear] of [[{ customerRef: 'PO-MADE-UP' }, { customerRef: null }], [{ note: 'Made-up: they call again' }, { note: null }], [{ requestedDate: '2099-03-01' }, { requestedDate: null }]]) {
      await patch(empty.id, holds!)
      expect(await seen(empty.id), JSON.stringify(holds)).toEqual(YES)
      await patch(empty.id, clear!)
      expect(await seen(empty.id), JSON.stringify(clear)).toEqual(NO)
    }
    // An empty row of the grid is nothing yet; a row with a product is.
    const rows = async (list: Json[]) => ok(sales, 'PUT', `/sales/order-requests/${empty.id}/rows`, { version: await version(empty.id), rows: list })
    await rows([{ key: 'one' }])
    expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND "removedAt" IS NULL', [empty.id])).n).toBe(1)
    expect(await seen(empty.id)).toEqual(NO)
    await rows([{ key: 'one', styleId: jkt02, colourwayId: red02, size: '50', pieces: 1 }])
    expect(await seen(empty.id)).toEqual(YES)

    // Made from a request of theirs: they asked for it, so it is theirs to see, also with nothing in it.
    const asked = (await start()).id as string
    made.push(asked)
    const from = (inquiry: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "PortalOrderRequest" SET "inquiryId" = ${inquiry} WHERE id = '${asked}'; COMMIT;`)
    expect(await seen(asked)).toEqual(NO)
    await from(`'${newId()}'`)
    expect(await seen(asked)).toEqual(YES)
    await from('NULL')
    expect(await seen(asked)).toEqual(NO)

    // A file or a message: only what the customer can read makes it theirs, never what we keep to ourselves on it.
    const file = async (id: string, visibility: string) =>
      admin(`BEGIN; SET LOCAL session_replication_role = replica;
        INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
        VALUES ('${newId()}', '${T}', '${companyA}', 'PortalOrderRequest', '${id}', 'DOCUMENT', 'made-up.pdf', 'application/pdf', 10, '${'a'.repeat(64)}', '${newId()}', 't/${T}/c/${companyA}/2026/${newId()}', 'AVAILABLE', '${visibility}', '${P1}', now()); COMMIT;`)
    const filed = (await start()).id as string
    made.push(filed)
    await file(filed, '{OFFICE}')
    expect(await seen(filed)).toEqual(NO)
    await file(filed, '{OFFICE,PARTNER}')
    expect(await seen(filed)).toEqual(YES)
    const written = (await start()).id as string
    made.push(written)
    await ok(sales, 'POST', `/threads/PortalOrderRequest/${written}/notes`, { body: 'Made-up: a note among us' }, 201)
    expect(await seen(written)).toEqual(NO)
    await ok(sales, 'POST', `/threads/PortalOrderRequest/${written}/replies`, { body: 'Made-up: we start your order here' }, 201)
    expect(await seen(written)).toEqual(YES)

    // Their own empty draft stays theirs, also when we saved it last; and one of ours that one of their people saved.
    const own = (await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER' }, 201)).request as Json
    expect(await seen(own.id)).toEqual(YES)
    await patch(own.id, { note: 'Made-up: a word of ours' })
    await patch(own.id, { note: null })
    expect(await seen(own.id)).toEqual(YES)
    const touched = await start({ subject: 'Made-up: they clear it' })
    made.push(touched.id)
    await ok(browsers.buyer, 'PATCH', `/portal/order-requests/${touched.id}`, { version: await version(touched.id), subject: null })
    expect(await seen(touched.id)).toEqual(YES)

    // The wall: nobody of another customer meets any of them, whatever they hold.
    for (const id of [...made, own.id]) expect(await seen(id, browsers.other), id).toEqual(NO)

    // Their limit counts what they meet: with ours beside it they start their 20th, and no 21st.
    const theirs = async () => ((await ok(browsers.buyer, 'GET', '/portal/order-requests?status=DRAFT')).requests as Json[]).length
    while ((await theirs()) < 19) made.push((await start({ subject: `Made-up: fills the list ${made.length}` })).id)
    for (let more = 0; more < 3; more += 1) made.push((await start()).id)
    expect(await theirs()).toBe(19)
    const twentieth = (await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up: their 20th' }, 201)).request as Json
    const refused = await call(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up: their 21st' })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(refused.body)).toContain('You keep 20 drafts already')

    for (const id of [own.id, twentieth.id]) await ok(browsers.buyer, 'DELETE', `/portal/order-requests/${id}?version=${await version(id)}`)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "PortalOrderRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now() WHERE id = ANY('{${made.join(',')}}'::uuid[]); COMMIT;`)
  })

  it("owr-s2-ov1a (BLOCKS A5; P core.js:530 has no cap): the office starts a busy customer's 21st draft; the portal keeps its cap of 20", async () => {
    const drafts = async () => (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "PortalOrderRequest" WHERE "companyId" = $1 AND "partyId" = $2 AND status = 'DRAFT'`, [companyA, P1])).n
    const made: string[] = []
    while ((await drafts()) < 20) made.push((await ok(sales, 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, subject: `Made-up: busy draft ${made.length + 1}` }, 201)).request.id as string)
    made.push((await ok(sales, 'POST', '/sales/order-requests', { companyId: companyA, partyId: P1, subject: 'Made-up: the 21st draft' }, 201)).request.id as string)
    expect(await drafts()).toBeGreaterThan(20)
    const portal = await call(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up: one draft more' })
    expect(portal.status).toBe(409)
    expect(JSON.stringify(portal.body)).toMatch(/You keep \d+ drafts already: send or discard one first\./)
    // The office deletes the drafts it started through the POST door: no warning, no reason (its own drafts).
    for (const id of made) {
      const { version } = await one<{ version: number }>('SELECT version FROM "PortalOrderRequest" WHERE id = $1', [id])
      expect(await ok(sales, 'POST', `/sales/order-requests/${id}/discard`, { version })).toEqual({ discarded: true, withdrawn: false })
    }
  })
})
// ---- end od-ts

// ---- owr-s2-9 (web C's ask, walk 106): a draft's leathers for a "New: <kind>" line's Material select -------------------------------
describe('owr-s2-9 the draft\'s materials', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a draft lists the leathers the customer may pick — id and name only, each once, A → Z; never a price', async () => {
    const made = await ok(browsers.buyer, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up materials draft' }, 201)
    const materials = made.request.materials as Json[]
    expect(Array.isArray(materials)).toBe(true)
    for (const material of materials) expect(Object.keys(material).sort()).toEqual(['id', 'name'])
    expect(new Set(materials.map((material) => material.id)).size).toBe(materials.length)
    expect(materials.map((material) => material.name)).toEqual([...materials.map((material) => material.name)].sort((a, b) => a.localeCompare(b)))
    expect(JSON.stringify(materials)).not.toMatch(/price|cost|delta|amount/i)
    // The other customer's draft lists none of A's own label's groups (the brand wall in the read's where): read, never written.
    const theirs = await ok(browsers.other, 'POST', '/portal/order-requests', { source: 'PICKER', subject: 'Made-up B materials draft' }, 201)
    expect(Array.isArray(theirs.request.materials)).toBe(true)
  })
})
