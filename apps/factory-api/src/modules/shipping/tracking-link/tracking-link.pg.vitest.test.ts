import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
import { newId } from '@nexus/factory-domain/core/ids'
import { TRACKING_NOTES } from '@nexus/factory-domain/shipping/tracking-link/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { headerOf, textOf } from '../../../adapters/ses/fake'
import { callerFor } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { processEmail } from '../../../platform/email-out/service'
import { bounceTask, notSentTask, notSentTaskIdOf } from '../../../platform/email-out/delivery-status/tasks'
import { readShipment } from '../store'
import { mailParcelLeft } from './handler'

/**
 * Track an order on the local stack (B-W2b-170; LOG-062; design links.tracking, SCR-194), through the real app, the real
 * link authenticator, a real portal sign-in by code and the FAKE mailbox: the factory-db seeds up to shipping (SEED-SH-0001
 * of SEED-SO-0002 — the customer's reference SEED-PO-78 — SHIPPED, two parcels, labels created then in transit, to
 * Seedville 00000), the customer P1's buyer contact (ORDERS, Italian), its portal on, a portal buyer of P1 and one of
 * another customer, an office person of the warehouse and a viewer. Every name, number and address is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/shipping/tracking-link`.
 */

let h: Harness
const NS = 'tracking-link-a'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const SH1 = seedUuid(NS, 'shipping:shipment:SH-0001')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
const BUYER_MAIL = 'buyer.p1@example.com'

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const events = async (type: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [T, type])).map((row) => row.payload)
const trackingMails = (to: string) => h.ses.mails.filter((mail) => mail.templateKey === 'shipping.tracking_link' && mail.to.includes(to))
const tokenOfMail = (raw: string): string => decodeURIComponent(/#token=(\S+)/.exec(textOf(raw))![1]!)
const tokenOf = (url: string): string => decodeURIComponent(url.split('#token=')[1] ?? '')

let keyCount = 0
const key = () => `w2b170-${process.pid}-${++keyCount}-${Date.now()}`
const linkCall = (token: string, method: 'GET' | 'POST', url: string, payload?: unknown, idempotencyKey = key()) =>
  h.app.inject({ method, url, headers: { 'x-factory-link': token, 'user-agent': 'SeedPhone/1.0', ...(method === 'POST' ? { 'idempotency-key': idempotencyKey } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
const search = (body: Json, remoteAddress = '203.0.113.7') => h.app.inject({ method: 'POST', url: '/tracking/search', payload: body, remoteAddress })

let office: Browser
let viewer: Browser
const portal = {} as Record<'buyer' | 'other', Browser>
const MONEY_KEY = /"(price|unitPrice|amount|total|netValue|freightCharge|freightCost|value)"/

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

async function officeBrowser(email: string, role: string): Promise<Browser> {
  await addUser(h, tenant, { email, role })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(NS, email, 'quiet-harbour-lantern-58')
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  return browser
}

/** The mail that the goods left, as the worker's job sends it for the event of the ship command. */
async function shippedEvent(eventId = newId()) {
  const caller = callerFor(h.database, systemContext(T, newId()))
  const shipment = await caller.withClient((client) => readShipment(client, SH1))
  await mailParcelLeft({ caller, email: processEmail, clock: h.clock }, { eventId }, shipment!)
  return eventId
}

beforeAll(async () => {
  h = await startHarness('tracking_link')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-tracking', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    for (const kind of ['NOTIFICATION', 'CONVERSATION'] as const) {
      await client.emailIdentity.create({
        data: { id: newId(), companyId: companyA, kind, domain, fromAddress: `${kind.toLowerCase()}@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
      })
    }
    await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  // The letterhead the packing list needs (c.c. art. 2250), made up.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT00000003038', "fiscalCode" = '00000003038', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson('bianca.buyer.170@seed-racing.example', P1, ['customer-buyer'])
  await partnerPerson('otto.buyer.170@brand-alpha.example', world.partyId, ['customer-buyer'])
  portal.buyer = await signedIn('bianca.buyer.170@seed-racing.example')
  portal.other = await signedIn('otto.buyer.170@brand-alpha.example')
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'warehouse-170', 'Warehouse (test)', $3, false), ($4, $2, 'viewer-170', 'Viewer (test)', $5, false)`, [
    newId(),
    T,
    ['home.view', 'shipping.view', 'shipping.manage', 'shipping.pack', 'files.read'],
    newId(),
    ['home.view', 'shipping.view'],
  ])
  office = await officeBrowser('wanda.warehouse.170@example.com', 'warehouse-170')
  viewer = await officeBrowser('vera.viewer.170@example.com', 'viewer-170')
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

let mailedToken = ''

describe('the tracking link when the goods leave (B-W2b-170)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('mails the customer\'s orders contact its own link once, in its language, never storing the link', async () => {
    const eventId = await shippedEvent()
    const mails = trackingMails(BUYER_MAIL)
    expect(mails).toHaveLength(1)
    const text = textOf(mails[0]!.raw)
    expect(text).toMatch(/il vostro ordine SEED-PO-78 è in viaggio( \(DDT [^)]+\))?\./)
    // Never the office's number of the shipment.
    expect(text).not.toContain('SEED-SH')
    expect(text).toContain('Corriere: Seed Express.')
    mailedToken = tokenOfMail(mails[0]!.raw)
    const link = await one(`SELECT purpose::text, email, "maxUses", uses, note, "createdById", "expiresAt" FROM "OneOffLink" WHERE "recordId" = $1 AND purpose = 'SHIPMENT_TRACK'`, [SH1])
    expect(link).toMatchObject({ purpose: 'SHIPMENT_TRACK', email: BUYER_MAIL, maxUses: 1, uses: 0, note: TRACKING_NOTES.SHIPPED })
    expect(new Date(link.expiresAt).getTime() - h.clock.now().getTime()).toBe(180 * 24 * 60 * 60 * 1000)
    // The outbound row keeps the subject only; no row anywhere holds the token.
    const outbound = await one(`SELECT subject, "templateKey", "recordType" FROM "EmailOutbound" WHERE "templateKey" = 'shipping.tracking_link'`)
    expect(outbound).toEqual({ subject: 'Il vostro ordine SEED-PO-78 è in viaggio', templateKey: 'shipping.tracking_link', recordType: 'Shipment' })
    // The papers' own link stands in the same mail, under its text: the parcel's page never shows the delivery note and ends sooner.
    const tokens = [...new Set([...text.matchAll(/#token=(\S+)/g)].map((found) => decodeURIComponent(found[1]!)))]
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).toBe(mailedToken)
    expect(text).toMatch(/si leggono e si scaricano qui fino al \d+ \S+ \d{4}:\s+- I documenti: https?:/i)
    // It stands in the shipment's own conversation, without a link, and an answer to it comes in there.
    const said = await one<{ bodyText: string; direction: string; channel: string }>(`SELECT m."bodyText", m.direction::text AS direction, m.channel::text AS channel FROM "EmailOutbound" o JOIN "Message" m ON m.id = o."messageId" JOIN "Thread" t ON t.id = o."threadId" WHERE o."templateKey" = 'shipping.tracking_link' AND t."recordType" = 'Shipment' AND t."recordId" = $1`, [SH1])
    expect(said).toMatchObject({ direction: 'OUTBOUND', channel: 'EMAIL' })
    expect(said.bodyText).not.toContain('#token=')
    expect(said.bodyText).toContain('- I documenti: [Link personale inviato solo per e-mail.]')
    expect(headerOf(mails[0]!.raw, 'Reply-To')).toMatch(/^r-[a-z2-7]{26}@/)
    const paperLink = await one(`SELECT email, note, "expiresAt" FROM "OneOffLink" WHERE "recordId" = $1 AND purpose = 'DOCUMENT_VIEW' AND "createdAt" = $2`, [SH1, h.clock.now()])
    expect(paperLink).toMatchObject({ email: BUYER_MAIL, note: 'Sent when the goods left.' })
    expect(new Date(paperLink.expiresAt).getTime() - h.clock.now().getTime()).toBe(365 * 24 * 60 * 60 * 1000)
    const papers = await h.app.inject({ method: 'GET', url: '/shipping/link/documents', headers: { 'x-factory-link': tokens[1]! } })
    expect(papers.statusCode, papers.body).toBe(200)
    expect((await events('shipment.documents_link_sent')).at(-1)).toMatchObject({ shipmentId: SH1, links: 1, reason: 'SHIPPED' })
    for (const secret of tokens.map((token) => token.split('.').at(-1)!))
      for (const table of ['AuditLog', 'OutboxEvent', 'EmailOutbound', 'IdempotencyReceipt', 'OneOffLink']) {
        expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE row_to_json("${table}")::text LIKE $1`, [`%${secret}%`])).n, table).toBe(0)
      }
    // B-SA-004: the event names the shipment's own customer (for the office's live wall).
    const { partyId } = await one<{ partyId: string }>(`SELECT "partyId" FROM "Shipment" WHERE id = $1`, [SH1])
    expect((await events('shipment.tracking_link_made')).at(-1)).toEqual({ shipmentId: SH1, number: 'SEED-SH-0001', links: 1, via: 'SHIPPED', mailed: 1, partyId })
    // A repeated job answers from its receipt; another event of the same move mails nothing (the address has its link).
    await shippedEvent(eventId)
    await shippedEvent()
    expect(trackingMails(BUYER_MAIL)).toHaveLength(1)
  })
})

describe('the tracking page by link (links.tracking)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('opens without using the link, and says where it is in codes: no street, no name, no money, no carrier text', async () => {
    expect((await linkCall(mailedToken, 'POST', '/link/open', {})).statusCode).toBe(200)
    const read = await linkCall(mailedToken, 'GET', '/link/tracking')
    expect(read.statusCode, read.body).toBe(200)
    const page = read.json()
    expect(page.shipment).toMatchObject({ noteNumber: expect.stringMatching(/^\d+\/\d{4}$/), status: 'SHIPPED', transportBy: 'CARRIER', carrierName: 'Seed Express' })
    // Nothing on the page is a number of our own series (a paper's own number stands on the paper).
    expect(ourSeriesIn(JSON.stringify({ ...page, papers: null }))).toBeNull()
    // fix-portal-numbers-1 (B-TH-303): the customer's own order number ("#N"), never the office's SEED-SO-0002.
    expect(page.order).toEqual({ customerRef: 'SEED-PO-78', number: expect.stringMatching(/^#\d+$/), /* B-OP-042, R-18 */ otherPieces: 0 })
    expect(page.pill).toBe('IN_TRANSIT')
    expect(page.steps.map((step: Json) => [step.code, step.state])).toEqual([
      ['PACKED', 'DONE'],
      ['COLLECTED', 'DONE'],
      ['IN_TRANSIT', 'CURRENT'],
      ['OUT_FOR_DELIVERY', 'TODO'],
      ['DELIVERED', 'TODO'],
    ])
    expect(page.parcels).toHaveLength(2)
    expect(page.events.length).toBeGreaterThan(0)
    expect(Object.keys(page.events[0]).sort()).toEqual(['id', 'occurredAt', 'parcelSeq', 'place', 'status'])
    expect(page.delivery).toEqual({ city: 'Seedville', postcode: '00000', country: 'IT' })
    expect(page.claim).toEqual({ held: null })
    expect(page.link.via).toBe('SHIPPED')
    expect(page.papers.shown).toBe(true)
    expect(read.body).not.toMatch(/Via Esempio|Seed Racing workshop|description/)
    expect(read.body).not.toMatch(MONEY_KEY)
    expect((await one(`SELECT uses FROM "OneOffLink" WHERE "recordId" = $1 AND email = $2 AND purpose = 'SHIPMENT_TRACK'`, [SH1, BUYER_MAIL])).uses).toBe(0)
  })

  it('lists the packing list as a paper and downloads it as evidence, never a use; nothing else of the shipment', async () => {
    const printed = await office.post(`/shipping/shipments/${SH1}/packing-list`, {}, { headers: { 'idempotency-key': key() } })
    expect(printed.status, JSON.stringify(printed.body)).toBe(201)
    const papers = (await linkCall(mailedToken, 'GET', '/link/tracking')).json().papers
    expect(papers.files.map((file: Json) => file.kind)).toEqual(['PACKING_LIST'])
    const fileId = papers.files[0].fileId
    const download = await linkCall(mailedToken, 'POST', `/link/tracking/papers/${fileId}/download`, {})
    expect(download.statusCode, download.body).toBe(200)
    expect(download.json().download.url).toBeTruthy()
    const actions = await admin<{ action: string }>(`SELECT action::text FROM "LinkEvidence" WHERE "linkId" = (SELECT id FROM "OneOffLink" WHERE "recordId" = $1 AND email = $2 AND purpose = 'SHIPMENT_TRACK')`, [SH1, BUYER_MAIL])
    expect(actions.map((row) => row.action).sort()).toEqual(['DOWNLOADED', 'OPENED'])
    expect((await one(`SELECT uses FROM "OneOffLink" WHERE "recordId" = $1 AND email = $2 AND purpose = 'SHIPMENT_TRACK'`, [SH1, BUYER_MAIL])).uses).toBe(0)
    // REFUSED: a file of the shipment that is no paper of the page (a carrier label of a parcel), and a made-up id.
    const label = await admin(`SELECT id FROM "StoredFile" WHERE "recordType" = 'Parcel' LIMIT 1`)
    for (const other of [...label.map((row) => row.id as string), newId()]) expect((await linkCall(mailedToken, 'POST', `/link/tracking/papers/${other}/download`, {})).statusCode).toBe(404)
  })
})

let copied = ''

describe('the office: send, pass on, withdraw (warehouse.shipments › Tracking & delivery)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lists who gets it and the links made, never a token', async () => {
    const read = await office.get(`/shipping/shipments/${SH1}/tracking-links`)
    expect(read.status, JSON.stringify(read.body)).toBe(200)
    const tracking = read.body.tracking
    expect(tracking.recipients).toEqual([{ contactId: seedUuid(NS, 'party-contact:P1:buyer'), name: 'Seed Buyer One', email: BUYER_MAIL }])
    expect(tracking.links).toHaveLength(1)
    expect(tracking.links[0]).toMatchObject({ email: BUYER_MAIL, via: 'SHIPPED', state: 'LIVE', automatic: true })
    expect(tracking).toMatchObject({ held: null, mayManage: true, searches: { count: 0, lastAt: null } })
    expect(JSON.stringify(read.body)).not.toContain('token')
  })

  it('makes a link to pass on (its address once) and mails one to an address; a viewer may do neither', async () => {
    const made = await office.post(`/shipping/shipments/${SH1}/tracking-links`, { send: false }, { headers: { 'idempotency-key': key() } })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body.links).toEqual([expect.objectContaining({ email: null, delivery: null })])
    copied = tokenOf(made.body.url)
    expect((await linkCall(copied, 'GET', '/link/tracking')).json().link.via).toBe('OFFICE')
    const mailed = await office.post(`/shipping/shipments/${SH1}/tracking-links`, { send: true, email: 'Shop.Front@brand-store.example', language: 'en' }, { headers: { 'idempotency-key': key() } })
    expect(mailed.status, JSON.stringify(mailed.body)).toBe(201)
    expect(mailed.body).toMatchObject({ url: null, links: [{ email: 'shop.front@brand-store.example', delivery: 'SENT' }] })
    expect(textOf(trackingMails('shop.front@brand-store.example')[0]!.raw)).toContain('your order SEED-PO-78 is on its way')
    expect(mailed.body.tracking.links.map((link: Json) => link.via)).toEqual(['OFFICE', 'OFFICE', 'SHIPPED'])
    // REFUSED: a viewer (shipping.view only).
    expect((await viewer.post(`/shipping/shipments/${SH1}/tracking-links`, { send: false }, { headers: { 'idempotency-key': key() } })).status).toBe(403)
    expect((await viewer.get(`/shipping/shipments/${SH1}/tracking-links`)).body.tracking.mayManage).toBe(false)
  })

  it('withdraws the link passed on: it opens nothing from now on (the one 404)', async () => {
    const linkId = (await one(`SELECT id FROM "OneOffLink" WHERE "recordId" = $1 AND email IS NULL AND note = $2`, [SH1, TRACKING_NOTES.OFFICE])).id
    const revoked = await office.post(`/shipping/shipments/${SH1}/tracking-links/${linkId}/revoke`, {}, { headers: { 'idempotency-key': key() } })
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(200)
    expect(revoked.body.tracking.links.find((link: Json) => link.id === linkId).state).toBe('REVOKED')
    expect((await linkCall(copied, 'GET', '/link/tracking')).statusCode).toBe(404)
  })
})

describe('Copy tracking link in the portal (portal.customer.orders › Shipments)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('gives the customer a link to pass on; another customer finds nothing', async () => {
    const orderId = (await one(`SELECT "salesOrderId" FROM "Shipment" WHERE id = $1`, [SH1]))['salesOrderId']
    const url = `/portal/sales-orders/${orderId}/shipments/${SH1}/tracking-link`
    const made = await portal.buyer.post(url, {}, { headers: { 'idempotency-key': key() } })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const page = await linkCall(tokenOf(made.body.url), 'GET', '/link/tracking')
    expect(page.json()).toMatchObject({ link: { via: 'PORTAL' }, papers: { shown: true } })
    expect((await portal.other.post(url, {}, { headers: { 'idempotency-key': key() } })).status).toBe(404)
  })
})

describe('Find your order: the public search by order reference and postcode (sec:search)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('finds the shipment by the customer\'s reference and the postcode as typed, with a one-day link that shows no papers and opens no claim', async () => {
    const found = await search({ tenant: NS, company: 'SCA', reference: ' seed-po-78 ', postcode: '000 00' })
    expect(found.statusCode, found.body).toBe(200)
    const [hit] = found.json().shipments
    expect(hit).toMatchObject({ name: expect.stringMatching(/^\d+\/\d{4}$/), status: 'SHIPPED' })
    const page = (await linkCall(hit.token, 'GET', '/link/tracking')).json()
    expect(page).toMatchObject({ link: { via: 'SEARCH' }, papers: { shown: false, files: [] }, claim: { held: 'SEARCH' } })
    const row = await one(`SELECT "expiresAt", "createdAt", email FROM "OneOffLink" WHERE note = $1 ORDER BY "createdAt" DESC LIMIT 1`, [TRACKING_NOTES.SEARCH])
    expect(new Date(row.expiresAt).getTime() - new Date(row.createdAt).getTime()).toBe(24 * 60 * 60 * 1000)
    expect(row.email).toBeNull()
    // The brand wall: our own order number, with the right postcode, finds nothing (our series runs across the brands).
    expect((await search({ tenant: NS, company: 'SCA', reference: 'SEED-SO-0002', postcode: '00000' })).body).toBe('{"shipments":[]}')
    expect((await search({ tenant: NS, company: 'SCA', reference: 'SEED-PO-78', postcode: '00000' })).json().shipments).toHaveLength(1)
    // The office counts the search's links apart from its own.
    const tracking = (await office.get(`/shipping/shipments/${SH1}/tracking-links`)).body.tracking
    expect(tracking.searches.count).toBe(2)
    expect(tracking.links.every((link: Json) => link.via !== 'SEARCH')).toBe(true)
  })

  it('answers ONE thing for a miss, whatever was wrong, and asks a proof of work after repeated misses from one network', async () => {
    const misses = [
      { tenant: NS, company: 'SCA', reference: 'SEED-PO-78', postcode: '40100' },
      { tenant: NS, company: 'SCA', reference: 'NO-SUCH-ORDER', postcode: '00000' },
      { tenant: 'no-such-tenant', company: 'SCA', reference: 'SEED-PO-78', postcode: '00000' },
      // The tenant has two companies: without the company's code the search names none.
      { tenant: NS, reference: 'SEED-PO-78', postcode: '00000' },
      { tenant: NS, company: 'ZZZ', reference: 'SEED-PO-78', postcode: '00000' },
    ]
    for (const body of misses) {
      const answer = await search(body, '198.51.100.20')
      expect(answer.statusCode, answer.body).toBe(200)
      expect(answer.body).toBe('{"shipments":[]}')
    }
    // REFUSED in words at the field before anything is looked up.
    const empty = await search({ tenant: NS, company: 'SCA', reference: ' ', postcode: '' }, '198.51.100.20')
    expect(empty.statusCode).toBe(400)
    expect(empty.json().error.issues.map((issue: Json) => issue.path)).toEqual(['body/reference', 'body/postcode'])
    for (let i = 0; i < 5; i++) await search({ tenant: NS, company: 'SCA', reference: `GUESS-${i}`, postcode: '00000' }, '198.51.100.20')
    const challenged = await search({ tenant: NS, company: 'SCA', reference: 'GUESS-X', postcode: '00000' }, '198.51.100.20')
    expect(challenged.statusCode, challenged.body).toBe(429)
    expect(challenged.json().error.issues.map((issue: Json) => issue.path)).toContain('challenge')
    // Another network is not held.
    expect((await search({ tenant: NS, company: 'SCA', reference: 'SEED-PO-78', postcode: '00000' }, '192.0.2.44')).json().shipments).toHaveLength(1)
  })
})

// B-OP-042 (order page N6, lines-derived; R-18): a link may be passed on to a third party (the customer's own shop): the page
// names the one order it was made for and only HOW MANY pieces of the customer's other orders travel with it. SEED-SH-0001
// (SEED-SO-0002) gets one garment of SEED-SO-0003 past the guards (the API refuses a second order until B-OP-047).
describe('B-OP-042: a shared shipment\'s tracking link names one order and counts the others (R-18)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const forced = async (sql: string, values: unknown[] = []) => {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }
  const lineId = newId()

  it('the page names SEED-SO-0002 (its own reference and number) and "1 piece of other orders", never the other order', async () => {
    const other = await one<{ id: string; number: string; customerRef: string | null; customerSeq: number | null }>(`SELECT id, number, "customerRef", "customerSeq" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'`, [T])
    const cell = await one<{ id: string }>(`SELECT c.id FROM "WorkOrderSize" c JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE l."orderId" = $1 LIMIT 1`, [other.id])
    await forced(
      `INSERT INTO "ShipmentLine" (id, "tenantId", "siteId", "partyId", "shipmentId", "workOrderId", "workOrderSizeId", "salesOrderLineId", size, quantity)
       SELECT $1, c."tenantId", c."siteId", s."partyId", s.id, c."workOrderId", c.id, c."salesOrderLineId", c.size, 1 FROM "WorkOrderSize" c, "Shipment" s WHERE c.id = $2 AND s.id = $3`,
      [lineId, cell.id, SH1],
    )
    const made = await office.post(`/shipping/shipments/${SH1}/tracking-links`, { send: false }, { headers: { 'idempotency-key': key() } })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const read = await linkCall(tokenOf(made.body.url), 'GET', '/link/tracking')
    expect(read.statusCode, read.body).toBe(200)
    const page = read.json()
    expect(page.order).toEqual({ customerRef: 'SEED-PO-78', number: expect.stringMatching(/^#\d+$/), otherPieces: 1 })
    const text = JSON.stringify(page)
    expect(text).not.toContain('SEED-SO-0003')
    expect(text).not.toContain(other.id)
    if (other.customerRef) expect(text).not.toContain(other.customerRef)
    if (other.customerSeq !== null && other.customerSeq !== undefined) expect(page.order.number).not.toBe(`#${other.customerSeq}`)
  })

  it('the brand wall: two customers with the same reference and postcode — the search shows neither', async () => {
    const before = await one<{ id: string; partyId: string; status: string; shipTo: unknown; shippedAt: unknown; packedAt: unknown }>(`SELECT id, "partyId", status, "shipTo", "shippedAt", "packedAt" FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0002'`, [T])
    const ask = async () => (await search({ tenant: NS, company: 'SCA', reference: 'SEED-PO-78', postcode: '00000' }, '203.0.113.77')).json().shipments as Json[]
    await forced(`UPDATE "SalesOrder" SET "customerRef" = 'SEED-PO-78' WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'`, [T])
    await forced(`UPDATE "Shipment" s SET status = 'SHIPPED', "shippedAt" = now(), "packedAt" = now(), "shipTo" = f."shipTo" FROM "Shipment" f WHERE f.id = $1 AND s.id = $2`, [SH1, before.id])
    // One has its note; the other has none, and stands there by the customer's own order.
    expect((await ask()).map((row) => row.name).sort()).toEqual([expect.stringMatching(/^\d+\/\d{4}$/), 'SEED-PO-78'])
    await forced(`UPDATE "Shipment" SET "partyId" = (SELECT id FROM "Party" WHERE "tenantId" = $2 AND id <> $3 LIMIT 1) WHERE id = $1`, [before.id, T, before.partyId])
    expect(await ask()).toEqual([])
    await forced(`UPDATE "Shipment" SET "partyId" = $2, status = $3::"ShipmentStatus", "shipTo" = $4::jsonb, "shippedAt" = $5, "packedAt" = $6 WHERE id = $1`, [before.id, before.partyId, before.status, before.shipTo === null ? null : JSON.stringify(before.shipTo), before.shippedAt, before.packedAt])
  })

  it('the public search finds the shipment by the other order too, and its page still names only the one order', async () => {
    await forced(`UPDATE "SalesOrder" SET "customerRef" = 'SEED-PO-OTHER' WHERE number = 'SEED-SO-0003'`)
    const found = await search({ tenant: NS, company: 'SCA', reference: 'SEED-PO-OTHER', postcode: '00000' }, '203.0.113.42')
    expect(found.statusCode, found.body).toBe(200)
    const hit = (found.json().shipments as Json[]).find((row) => /^\d+\/\d{4}$/.test(row.name))
    expect(hit).toBeDefined()
    const page = (await linkCall(hit!.token, 'GET', '/link/tracking')).json()
    expect(page.order).toMatchObject({ customerRef: 'SEED-PO-78', otherPieces: 1 })
    expect(JSON.stringify(page)).not.toContain('SEED-SO-0003')
    await forced(`DELETE FROM "ShipmentLine" WHERE id = $1`, [lineId])
  })
})

// B-OP-034 (order page plan N5, set C): the tracking page shows a carrier's page typed by hand ("Track ›", https only).
describe('B-OP-034: the typed tracking link on the tracking page', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a typed number with its https link shows both; an unsafe link is never shown', async () => {
    const set = async (number: string | null, url: string | null) => {
      await admin('SET session_replication_role = replica')
      try {
        await admin(`UPDATE "Shipment" SET "manualTrackingNumber" = $2, "manualTrackingUrl" = $3 WHERE id = $1`, [SH1, number, url])
      } finally {
        await admin('SET session_replication_role = DEFAULT')
      }
    }
    await set('T-OP034-BRT-1', 'https://track.example.com/T-OP034-BRT-1')
    try {
      const made = await office.post(`/shipping/shipments/${SH1}/tracking-links`, { send: false }, { headers: { 'idempotency-key': key() } })
      expect(made.status, JSON.stringify(made.body)).toBe(201)
      const page = (await linkCall(tokenOf(made.body.url), 'GET', '/link/tracking')).json()
      expect(page.shipment).toMatchObject({ typedTrackingNumber: 'T-OP034-BRT-1', typedTrackingUrl: 'https://track.example.com/T-OP034-BRT-1' })
      // Written past the guards as javascript: — the page never offers it.
      await set('T-OP034-BRT-1', 'javascript:alert(1)')
      expect((await linkCall(tokenOf(made.body.url), 'GET', '/link/tracking')).json().shipment.typedTrackingUrl).toBeNull()
    } finally {
      await set(null, null)
    }
  })
})

// ---- B-OP-031 (order page plan N5): the tracking page shows the number typed for a carrier booked by hand -------------------------
// op-fx2 (end check): before the dead link below — it moves the clock 181 days on, past the office's sign-in and the mailed
// link this block reads.
describe('B-OP-031: the tracking page shows the typed number; a TEST label’s stays hidden', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a carrier booked by hand: its typed number on the page (no carrier feeds it); the labelled shipment has none typed', async () => {
    const SH2 = (await one<{ id: string }>(`SELECT id FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0002'`, [T])).id
    // SEED-SH-0002 left (written around the guards); its number typed by the warehouse after it left, as today.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Shipment" SET status = 'SHIPPED', "packedAt" = now() - interval '1 day', "shippedAt" = now() - interval '1 day' WHERE id = '${SH2}'; COMMIT;`)
    const version = (await one<{ version: number }>(`SELECT version FROM "Shipment" WHERE id = $1`, [SH2])).version
    const typed = await office.send('PUT', `/shipping/shipments/${SH2}/own-transport/tracking`, { version, trackingNumber: 'T-OP031-GLS-0001' }, { headers: { 'idempotency-key': key() } })
    expect(typed.status, JSON.stringify(typed.body)).toBe(200)
    const made = await office.post(`/shipping/shipments/${SH2}/tracking-links`, { send: false }, { headers: { 'idempotency-key': key() } })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const page = (await linkCall(tokenOf(made.body.url), 'GET', '/link/tracking')).json()
    expect(page.shipment).toMatchObject({ noteNumber: null, transportBy: 'CARRIER', typedTrackingNumber: 'T-OP031-GLS-0001' })
    const labelled = (await linkCall(mailedToken, 'GET', '/link/tracking')).json()
    expect(labelled.shipment.typedTrackingNumber).toBeNull()
  })

  it('a TEST label (test mode) is never shown, as today', async () => {
    const [parcel] = await admin<{ id: string }>(`SELECT id FROM "Parcel" WHERE "shipmentId" = $1 ORDER BY seq LIMIT 1`, [SH1])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Parcel" SET "carrierParcelId" = 'test:T-OP031' WHERE id = '${parcel!.id}'; COMMIT;`)
    const page = (await linkCall(mailedToken, 'GET', '/link/tracking')).json()
    expect(page.parcels[0]).toMatchObject({ seq: 1, trackingNumber: null, carrierPage: null })
  })
})
// ---- end B-OP-031

describe('Ask for a new link on a dead tracking link', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('mails a new link to the address the dead one went to, once; a withdrawn one gets nothing', async () => {
    const before = trackingMails(BUYER_MAIL).length
    const all = () => h.ses.mails.filter((mail) => mail.templateKey === 'shipping.tracking_link').length
    const sentBefore = all()
    // REFUSED (silently): the withdrawn link passed on.
    expect((await linkCall(copied, 'POST', '/link/renew', {})).statusCode).toBe(202)
    await h.auth.settled()
    expect(all()).toBe(sentBefore)
    h.clock.advance(181 * 24 * 60 * 60 * 1000)
    expect((await linkCall(mailedToken, 'GET', '/link/tracking')).statusCode).toBe(404)
    expect((await linkCall(mailedToken, 'POST', '/link/renew', {})).statusCode).toBe(202)
    await h.auth.settled()
    const mails = trackingMails(BUYER_MAIL)
    expect(mails).toHaveLength(before + 1)
    expect(textOf(mails.at(-1)!.raw)).toContain('come richiesto, ecco un nuovo link per seguire il vostro ordine SEED-PO-78')
    const renewed = await one(`SELECT "renewalOfId", note FROM "OneOffLink" WHERE "recordId" = $1 AND note = $2`, [SH1, TRACKING_NOTES.RENEWED])
    expect(renewed.renewalOfId).toBe((await one(`SELECT id FROM "OneOffLink" WHERE "recordId" = $1 AND note = $2`, [SH1, TRACKING_NOTES.SHIPPED])).id)
    expect((await linkCall(tokenOfMail(mails.at(-1)!.raw), 'GET', '/link/tracking')).statusCode).toBe(200)
  })
})

describe('the one mail of the goods leaving, when it does not arrive', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  /** A row as only an accident leaves it. */
  const forced = (sql: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)

  it('a mail that did not go, or came back, makes its task on the shipment: the papers were in it too', async () => {
    const { id } = await one<{ id: string }>(`SELECT id FROM "EmailOutbound" WHERE "templateKey" = 'shipping.tracking_link' AND "recordType" = 'Shipment'`)
    const system = () => callerFor(h.database, systemContext(T, newId()))
    const taskOf = (taskId: string) => one(`SELECT "recordType", "recordId", status FROM "Task" WHERE id = $1`, [taskId])
    const bounced = await bounceTask(system(), T, id, 'PERMANENT')
    expect(await taskOf(bounced!)).toEqual({ recordType: 'Shipment', recordId: SH1, status: 'OPEN' })
    await forced(`UPDATE "EmailOutbound" SET status = 'FAILED', "failedAt" = now(), "sentAt" = NULL, "sesMessageId" = NULL WHERE id = '${id}'`)
    expect(await notSentTask(system(), T, id)).toBe('MADE')
    expect(await taskOf(notSentTaskIdOf(id))).toEqual({ recordType: 'Shipment', recordId: SH1, status: 'OPEN' })
  })

  it('the office had sent the page while the goods were here: they are told all the same that it left; a mail the worker never came to send is one that did not go', async () => {
    const before = trackingMails(BUYER_MAIL).length
    await forced(`UPDATE "Parcel" SET "carrierParcelId" = 'made-up:' || id WHERE "shipmentId" = '${SH1}'`)
    await admin(`UPDATE "OneOffLink" SET note = $2 WHERE "recordId" = $1 AND purpose = 'SHIPMENT_TRACK'`, [SH1, TRACKING_NOTES.OFFICE])
    const eventId = await shippedEvent()
    expect(trackingMails(BUYER_MAIL)).toHaveLength(before + 1)
    const { id } = await one<{ id: string }>(`SELECT id FROM "EmailOutbound" WHERE "templateKey" = 'shipping.tracking_link' AND "recordType" = 'Shipment' ORDER BY "createdAt" DESC, id DESC LIMIT 1`)
    await forced(`UPDATE "EmailOutbound" SET status = 'QUEUED', "sentAt" = NULL, "sesMessageId" = NULL WHERE id = '${id}'`)
    await shippedEvent(eventId)
    expect(await one(`SELECT status::text AS status FROM "EmailOutbound" WHERE id = $1`, [id])).toEqual({ status: 'FAILED' })
    expect(trackingMails(BUYER_MAIL)).toHaveLength(before + 1)
  })
})
