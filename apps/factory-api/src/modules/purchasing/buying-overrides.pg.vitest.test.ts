import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/planning/buy'
import { SENT_OUTSIDE_WORDS } from '@nexus/factory-domain/purchasing/send-overrides'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type OfficeContext, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { whatWaited } from '../../platform/email-out/mailbox/waited'
import { OLDER_PLAN_CANCEL_REASON } from './lines'

// The seeds' story as written, on a fixed day of it (as purchasing.pg: the plan reads the seeds' fixed days).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())

/**
 * owr-ov-f1 — the first rows of BLOCKS F (design/finish-audit-2026-12-03; the Owner 2026-12-04: "in manufacturing, everything
 * should be able to be overridden") on the local stack: a throwaway PostgreSQL 17 from the migrations (row-level security and
 * the …_supply / …_buying_depth / planning triggers are real), the real app with the real office sign-in (a buyer with
 * two-factor: the buyer template, purchasing.supplier.override included), and a second app with test sessions. Each row:
 * without a reason refused as today (409, `override/<CODE>`), with a reason done and the audit row's `after.overridden`, and
 * a KEEP neighbour still refused.
 *
 *   F7, F8  no price, a past need date: stops passed with a reason; the delivery address (F10) stays hard
 *   F6      Mark as sent (outside the app): no mail, no link, no confirm-by; the order SENT; the mail path still needs its contact
 *   F15     the office records the supplier's confirmation (channel OFFICE), as asked or line by line; its link stops
 *   F3      Remove on a line drafted from a replaced plan cancels it on the draft; the Undo still refuses it
 *   F9      the supplier's standing: passed by a holder of purchasing.supplier.override; an ARCHIVED party never
 *
 * Every name, number and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/purchasing/buying-overrides`.
 */

let h: Harness
let walls: FastifyInstance
let buyer: Browser

const NS = 'buying-overrides'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const companyA = seedId('company:A')
const siteA1 = seedId('site:A1')
const P2 = seedId('party:P2')
const protector = seedId('product:item:protector')
const leather = seedId('product:item:leather')
const leatherBLK = seedId('product:item-colour:leather:BLK')
const ORDERS_P2 = 'orders.p2@example.com'
const FAKE_VAT = '12345670009'
const REASON = 'Ordered by phone with Mario, price to follow'
const today = () => businessDate(new Date())

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
let counter = 0
const key = (label = 'k'): string => `ovf1-${label}-${++counter}-${newId()}`

async function as(method: Method, url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await buyer.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}), { headers: method === 'GET' ? {} : { 'idempotency-key': key() } })
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const refusedAs = async (method: Method, url: string, body: unknown, status: number): Promise<Json> => (await as(method, url, body, status)).error

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, () => SessionContext> = {
  // May send, but not to a supplier whose standing stops it (no purchasing.supplier.override).
  sender: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['purchasing.view', 'purchasing.manage', 'purchasing.send', 'money.cost'])] }),
  // Reads the page Connections, and may send purchase orders.
  keeper: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['integrations.view', 'purchasing.view', 'purchasing.send', 'money.cost'])] }),
  manageOnly: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['purchasing.view', 'purchasing.manage', 'money.cost'])] }),
}
const wall = async (session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> => {
  const answer = await walls.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key('wall') }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json()
}

const orderUrl = (id: string) => `/purchasing/orders/${id}`
const latestPlan = () => as('GET', `/planning/runs/latest?siteId=${siteA1}`)
const planLine = (plan: Json, itemId: string, colourId: string | null = null): Json => {
  const line = (plan.lines as Json[]).find((entry) => entry.item.id === itemId && (entry.colour?.id ?? null) === colourId)
  expect(line, `no plan line for ${itemId}`).toBeDefined()
  return line!
}
/** The audit row of an act on the order (the newest). */
const auditOf = (orderId: string, action: string) => one<{ after: Json; reason: string | null }>(`SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1 AND action = $2 ORDER BY at DESC, id DESC LIMIT 1`, [orderId, action])
const eventOf = (orderId: string, type: string) => one<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE subject = $1 AND type = $2 ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [orderId, type])

/** A draft for P2 at A1 with one protector line (24 pieces, needed in 30 days; `unitPrice` given or the source's). */
async function manualOrder(unitPrice?: string): Promise<Json> {
  const created = (await as('POST', '/purchasing/orders', { companyId: companyA, siteId: siteA1, partyId: P2, incoterms: 'EXW Seedville' }, 201)).order
  return (await as('POST', `${orderUrl(created.id)}/lines`, { version: created.version, itemId: protector, quantity: '24', needDate: addDays(today(), 30), ...(unitPrice === undefined ? {} : { unitPrice }) }, 201)).order
}
const reread = async (order: Json): Promise<Json> => (await as('GET', orderUrl(order.id))).order

beforeAll(async () => {
  h = await startHarness('buying_overrides')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  await seedProduction({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenant])
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     VALUES ($1, $2, $3, 'CONVERSATION', 'mail.seed-a.example.com', 'acquisti@mail.seed-a.example.com', 'Seed A', 'COMPANY', 'reply.seed-a.example.com', $4, 'SUCCESS', 'SUCCESS', true)`,
    [newId(), tenant, companyA, ses],
  )
  await admin(`UPDATE "Company" SET "vatNumber" = $2, "fiscalCode" = $3, "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA, `IT${FAKE_VAT}`, FAKE_VAT])
  // The jacket's revision is released: the plan explodes the seeds' orders (F3's plan lines).
  await admin(`UPDATE "Style" SET status = 'ACTIVE' WHERE id = $1`, [seedId('product:style:JKT-01')])
  await admin(`UPDATE "StyleRevision" SET status = 'RELEASED', "releasedAt" = now(), "releasedById" = $2 WHERE id = $1`, [seedId('product:revision:JKT-01:1'), actorId])
  const seedTenant: TestTenant = { id: tenant, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const buyerUser = await addUser(h, seedTenant, { email: 'bianca.buyer@seed-a.example.com', role: 'buyer' })
  buyer = new Browser(h.app)
  expect((await buyer.signIn(NS, buyerUser.email, buyerUser.password)).status).toBe(200)
  await enrolTotp(h, buyer)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

describe('F7 + F8: no price and a past need date are stops passed with a reason', () => {
  it('without a reason: refused (409) naming both; a KEEP neighbour (no delivery address) stays hard; with a reason: sent, the reason kept', async () => {
    let order = await manualOrder('0')
    await admin(`UPDATE "PurchaseOrderLine" SET "needDate" = $2::date WHERE "purchaseOrderId" = $1`, [order.id, addDays(today(), -3)])
    order = await reread(order)

    const check = await as('GET', `${orderUrl(order.id)}/send-check`)
    expect(check.ready).toBe(false)
    expect(check.checks.filter((entry: Json) => entry.severity === 'BLOCKS').map((entry: Json) => [entry.code, entry.overridable])).toEqual([['LINE_NOT_PRICED', true], ['NEED_DATE_PAST', true]])
    // The record's own checks say it too (its band's Send is not held by them).
    expect(order.send.checks.map((entry: Json) => [entry.code, entry.overridable])).toEqual(expect.arrayContaining([['LINE_NOT_PRICED', true], ['NEED_DATE_PAST', true]]))

    const refused = await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version }, 409)
    expect(refused.issues.map((issue: Json) => issue.path)).toEqual(['override/LINE_NOT_PRICED', 'override/NEED_DATE_PAST'])
    expect(refused.message).toMatch(/^Line 10 \(.+\) has no price\.$/)
    // One code named: the other still stops it; a reason under 3 characters is refused by the contract.
    expect((await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: REASON, codes: ['LINE_NOT_PRICED'] } }, 409)).issues.map((issue: Json) => issue.path)).toEqual(['override/NEED_DATE_PAST'])
    await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: 'ok', codes: ['LINE_NOT_PRICED', 'NEED_DATE_PAST'] } }, 400)

    // KEEP (BLOCKS F10): a site without an address is never passed, even named: refused as today, every stop in words.
    const { address } = await one<{ address: unknown }>('SELECT address FROM "Site" WHERE id = $1', [siteA1])
    await admin('UPDATE "Site" SET address = NULL WHERE id = $1', [siteA1])
    try {
      const hard = await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: REASON, codes: ['NO_DELIVERY_ADDRESS', 'LINE_NOT_PRICED', 'NEED_DATE_PAST'] } }, 409)
      expect(hard.message).toMatch(/^The order cannot be sent yet\. The delivery site has no address.*has no price\./)
      expect(hard.issues.some((issue: Json) => String(issue.path).startsWith('override/'))).toBe(false)
    } finally {
      await admin('UPDATE "Site" SET address = $2::jsonb WHERE id = $1', [siteA1, JSON.stringify(address)])
    }
    expect((await reread(order)).status).toBe('DRAFT')

    const answer = await as('POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: `  ${REASON}  `, codes: ['LINE_NOT_PRICED', 'NEED_DATE_PAST'] } })
    expect(answer).toMatchObject({ order: { status: 'SENT' }, sent: { to: ORDERS_P2, outside: false, link: { id: expect.any(String) } } })
    const row = await auditOf(order.id, 'purchasing.send')
    expect(row.after).toMatchObject({ status: 'SENT', outside: false, to: ORDERS_P2, overridden: { codes: ['LINE_NOT_PRICED', 'NEED_DATE_PAST'], reason: REASON } })
    expect(row.reason).toBe(REASON)
  })
})

describe('F6: Mark as sent (outside the app)', () => {
  let outsideOrder: Json

  it('asks for how it was placed (409 SENT_OUTSIDE); with it: SENT, the PDF kept, no mail, no link, no confirm-by', async () => {
    const order = await manualOrder()
    const refused = await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version, outside: true }, 409)
    expect(refused).toMatchObject({ message: SENT_OUTSIDE_WORDS, issues: [{ path: 'override/SENT_OUTSIDE', message: SENT_OUTSIDE_WORDS }] })

    const answer = await as('POST', `${orderUrl(order.id)}/send`, { version: order.version, outside: true, override: { reason: REASON, codes: ['SENT_OUTSIDE'] } })
    expect(answer).toMatchObject({ order: { status: 'SENT' }, sent: { to: null, link: null, emailId: null, confirmBy: null, outside: true, documentFileId: expect.any(String) }, delivery: null })
    outsideOrder = answer.order
    expect(await one('SELECT status, "confirmBy", "sentAt" IS NOT NULL AS sent FROM "PurchaseOrder" WHERE id = $1', [order.id])).toEqual({ status: 'SENT', confirmBy: null, sent: true })
    expect(await admin(`SELECT id FROM "EmailOutbound" WHERE "recordType" = 'PurchaseOrder' AND "recordId" = $1`, [order.id])).toEqual([])
    expect(await admin(`SELECT id FROM "OneOffLink" WHERE "recordType" = 'PurchaseOrder' AND "recordId" = $1`, [order.id])).toEqual([])
    expect(await one(`SELECT kind FROM "StoredFile" WHERE id = $1`, [answer.sent.documentFileId])).toEqual({ kind: 'FISCAL_ARCHIVE' })
    const row = await auditOf(order.id, 'purchasing.send')
    expect(row.after).toMatchObject({ outside: true, linkId: null, outboundId: null, to: null, confirmBy: null, overridden: { codes: ['SENT_OUTSIDE'], reason: REASON } })
    expect((await eventOf(order.id, 'purchase_order.sent')).payload).toMatchObject({ outside: true, linkId: null, outboundId: null })
  })

  it('stands in the list of what was made without mail, and goes from there with a link by its own command', async () => {
    const order = await manualOrder()
    const answer = await as('POST', `${orderUrl(order.id)}/send`, { version: order.version, outside: true, override: { reason: REASON, codes: ['SENT_OUTSIDE'] } })
    const waited = async () => ((await whatWaited(callerFor(h.database, { ...(SESSIONS.keeper!() as OfficeContext), requestId: newId() }), new Date())).papers as Json[]).filter((paper) => paper.id === order.id)
    const [paper] = await waited()
    expect(paper).toMatchObject({ kind: 'PURCHASE_ORDER', number: answer.order.number, to: ORDERS_P2, newLink: true, blocked: false, version: answer.order.version })
    expect(await as('POST', `${orderUrl(order.id)}/send-link`, { version: paper!.version })).toMatchObject({ delivery: 'sent', link: { to: ORDERS_P2 } })
    expect(await waited()).toEqual([])
  })

  it('an order with no contact: the e-mail send is refused as today (KEEP); marked sent outside the app it goes', async () => {
    let order = await manualOrder()
    order = (await as('PATCH', orderUrl(order.id), { version: order.version, contactId: null })).order
    const mail = await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: REASON, codes: ['NO_CONTACT'] } }, 409)
    expect(mail.message).toMatch(/^The order cannot be sent yet\. Choose the contact at the supplier who receives purchase orders\./)
    expect(mail.issues.some((issue: Json) => String(issue.path).startsWith('override/'))).toBe(false)
    const answer = await as('POST', `${orderUrl(order.id)}/send`, { version: order.version, outside: true, override: { reason: 'Sent on WhatsApp to the owner', codes: ['SENT_OUTSIDE'] } })
    expect(answer.order.status).toBe('SENT')
  })

  it('F15 on it: the office records the confirmation that came by phone (channel OFFICE); a second one is refused in words', async () => {
    const order = outsideOrder
    // purchasing.send is the right: a manager who may not send records nothing (403).
    await wall('manageOnly', 'POST', `${orderUrl(order.id)}/confirmation`, { version: order.version, mode: 'ALL_AS_ASKED' }, 403)
    const confirmed = await as('POST', `${orderUrl(order.id)}/confirmation`, { version: order.version, mode: 'ALL_AS_ASKED', byName: 'Mario Rossi', supplierRef: 'OC-77', note: 'Confirmed on the phone' })
    expect(confirmed.order.status).toBe('CONFIRMED')
    expect(await one('SELECT "confirmedVia", "confirmedByName", "supplierRef", "confirmNote", "confirmLinkId", "confirmedByUserId" FROM "PurchaseOrder" WHERE id = $1', [order.id])).toEqual({
      confirmedVia: 'OFFICE',
      confirmedByName: 'Mario Rossi',
      supplierRef: 'OC-77',
      confirmNote: 'Confirmed on the phone',
      confirmLinkId: null,
      confirmedByUserId: null,
    })
    const line = await one<{ confirmedQuantity: string; quantity: string; confirmed: boolean }>('SELECT "confirmedQuantity"::text, quantity::text, "confirmedDate" = "needDate" AS confirmed FROM "PurchaseOrderLine" WHERE "purchaseOrderId" = $1', [order.id])
    expect(line).toEqual({ confirmedQuantity: line.quantity, quantity: line.quantity, confirmed: true })
    expect((await auditOf(order.id, 'purchasing.confirmByOffice')).after).toMatchObject({ status: 'CONFIRMED', channel: 'OFFICE', byName: 'Mario Rossi', supplierRef: 'OC-77' })
    expect((await eventOf(order.id, 'purchase_order.confirmed')).payload).toMatchObject({ channel: 'OFFICE', linkId: null, proposalAccepted: false })
    expect((await as('GET', `${orderUrl(order.id)}/answer`)).confirmation).toMatchObject({ via: 'OFFICE', byName: 'Mario Rossi', supplierRef: 'OC-77' })
    const again = await refusedAs('POST', `${orderUrl(order.id)}/confirmation`, { version: confirmed.order.version, mode: 'ALL_AS_ASKED' }, 409)
    expect(again.message).toMatch(/^The order is confirmed.*: only an order waiting for its supplier's answer is confirmed\.$/)
  })
})

describe("F15: the office records the supplier's confirmation of a mailed order", () => {
  it('a draft is refused in words; line by line with the supplier’s later date; its live link stops working', async () => {
    const draft = await manualOrder()
    expect((await refusedAs('POST', `${orderUrl(draft.id)}/confirmation`, { version: draft.version, mode: 'ALL_AS_ASKED' }, 409)).message).toMatch(/^The order is not sent yet/)
    const sent = (await as('POST', `${orderUrl(draft.id)}/send`, { version: draft.version })).order
    expect(await admin(`SELECT id FROM "OneOffLink" WHERE "recordType" = 'PurchaseOrder' AND "recordId" = $1 AND "revokedAt" IS NULL`, [sent.id])).toHaveLength(1)
    const later = addDays(today(), 40)
    const lineId = sent.lines[0].id
    // A line the supplier cannot deliver is cancelled first: the office records "as asked" or "other" only.
    await refusedAs('POST', `${orderUrl(sent.id)}/confirmation`, { version: sent.version, mode: 'BY_LINE', lines: [{ lineId, answer: 'CANNOT_DELIVER', reason: 'Out of stock' }] }, 400)
    const confirmed = await as('POST', `${orderUrl(sent.id)}/confirmation`, { version: sent.version, mode: 'BY_LINE', lines: [{ lineId, answer: 'OTHER', date: later }], supplierRef: 'OC-88' })
    expect(confirmed.order.status).toBe('CONFIRMED')
    expect(await one<{ date: string }>(`SELECT to_char("confirmedDate", 'YYYY-MM-DD') AS date FROM "PurchaseOrderLine" WHERE id = $1`, [lineId])).toEqual({ date: later })
    expect(await admin(`SELECT id FROM "OneOffLink" WHERE "recordType" = 'PurchaseOrder' AND "recordId" = $1 AND "revokedAt" IS NULL`, [sent.id])).toEqual([])
    expect((await auditOf(sent.id, 'purchasing.confirmByOffice')).after.lines).toEqual([expect.objectContaining({ lineId, kind: 'OTHER', date: later, changes: ['LATER'] })])
  })
})

describe('F3: a line drafted from a replaced plan', () => {
  it('Remove cancels it on the draft (not sent; the old plan keeps it); the Undo still refuses it (KEEP)', async () => {
    await as('POST', '/planning/runs', { siteId: siteA1 }, 201)
    // The black leather (the protectors are on this file's orders already: nothing of them is short).
    const fresh = planLine(await latestPlan(), leather, leatherBLK)
    const drafted = await as('POST', '/purchasing/from-plan', { lines: [{ id: fresh.id, version: fresh.version }], into: [{ supplierId: P2, purchaseOrderId: null }] })
    const lineId = drafted.lines[0].purchaseOrderLineId
    const orderId = drafted.orders[0].id
    await as('POST', '/planning/runs', { siteId: siteA1 }, 201)
    expect((await refusedAs('POST', '/purchasing/from-plan/undo', { lines: [lineId] }, 409)).message).toMatch(/^A newer plan replaced the plan line \d+ was drafted from/)

    const before = (await as('GET', orderUrl(orderId))).order
    const after = (await as('DELETE', `${orderUrl(orderId)}/lines/${lineId}?version=${before.version}`)).order
    expect(after.lines.find((line: Json) => line.id === lineId)).toMatchObject({ ended: { kind: 'CANCELLED', reason: OLDER_PLAN_CANCEL_REASON } })
    expect(after.netAmount).toBe(0)
    // The old plan's requirement keeps pointing at the line, as history.
    expect(await one('SELECT decision, "purchaseOrderLineId" FROM "MaterialRequirement" WHERE id = $1', [fresh.id])).toEqual({ decision: 'ORDERED', purchaseOrderLineId: lineId })
    expect((await auditOf(orderId, 'purchasing.lines.remove')).after).toMatchObject({ cancelled: true, cancelReason: OLDER_PLAN_CANCEL_REASON })
    // Removed again: it is cancelled already.
    await refusedAs('DELETE', `${orderUrl(orderId)}/lines/${lineId}?version=${after.version}`, undefined, 409)
  })
})

// Last: P2 stays on hold after it (a new draft for it is refused until it is approved again).
describe("F9: the supplier's standing", () => {
  it('on hold: refused as today without the right; passed by its holder with a reason; an ARCHIVED party never', async () => {
    const order = await manualOrder()
    const spare = await manualOrder()
    await admin(`UPDATE "Party" SET "supplierStatus" = 'ON_HOLD', "supplierStatusReason" = 'Late deliveries under review', "supplierStatusChangedAt" = now() WHERE id = $1`, [P2])

    // Without purchasing.supplier.override: refused as today (every stop in words, nothing to pass).
    const hard = await wall('sender', 'POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: REASON, codes: ['SUPPLIER_NOT_ACTIVE'] } }, 409)
    expect(hard.error.message).toMatch(/^The order cannot be sent yet\. .*is on hold as a supplier/)
    expect(hard.error.issues.some((issue: Json) => String(issue.path).startsWith('override/'))).toBe(false)
    expect((await wall('sender', 'GET', `${orderUrl(order.id)}/send-check`)).checks).toContainEqual(expect.objectContaining({ code: 'SUPPLIER_NOT_ACTIVE', overridable: false }))

    // The buyer holds it: without a reason 409 override/SUPPLIER_NOT_ACTIVE; with one, sent.
    const refused = await refusedAs('POST', `${orderUrl(order.id)}/send`, { version: order.version }, 409)
    expect(refused.issues).toEqual([{ path: 'override/SUPPLIER_NOT_ACTIVE', message: expect.stringMatching(/is on hold as a supplier .*Late deliveries under review/), words: { en: expect.any(String), it: expect.stringContaining('Late deliveries under review): nessun ordine d’acquisto nuovo; scegli un’altra fonte approvata') } }])
    const answer = await as('POST', `${orderUrl(order.id)}/send`, { version: order.version, override: { reason: 'The only tannery with this colour this week', codes: ['SUPPLIER_NOT_ACTIVE'] } })
    expect(answer.order.status).toBe('SENT')
    expect((await auditOf(order.id, 'purchasing.send')).after).toMatchObject({ overridden: { codes: ['SUPPLIER_NOT_ACTIVE'], reason: 'The only tannery with this colour this week' } })

    // owr-ov-f2 (BLOCKS F9, the draft side): a new draft for the supplier on hold — refused as today without the right; the
    // buyer holds it: 409 override/SUPPLIER_NOT_ACTIVE without a reason, a draft with one (the reason on its audit row).
    const newDraft = { companyId: companyA, siteId: siteA1, partyId: P2 }
    const noRight = await wall('sender', 'POST', '/purchasing/orders', { ...newDraft, override: { reason: REASON, codes: ['SUPPLIER_NOT_ACTIVE'] } }, 409)
    expect(noRight.error.message).toMatch(/is on hold as a supplier .*no new purchase order goes to it/)
    expect(noRight.error.issues.some((issue: Json) => String(issue.path).startsWith('override/'))).toBe(false)
    expect((await refusedAs('POST', '/purchasing/orders', newDraft, 409)).issues).toEqual([{ path: 'override/SUPPLIER_NOT_ACTIVE', message: expect.stringMatching(/is on hold as a supplier .*Late deliveries under review/), words: { en: expect.any(String), it: expect.stringContaining('Late deliveries under review): nessun ordine d’acquisto nuovo; scegli un’altra fonte approvata') } }])
    const held = (await as('POST', '/purchasing/orders', { ...newDraft, override: { reason: 'Samples only, agreed with the owner', codes: ['SUPPLIER_NOT_ACTIVE'] } }, 201)).order
    expect(held).toMatchObject({ status: 'DRAFT', partyId: P2 })
    expect((await auditOf(held.id, 'purchasing.create')).after).toMatchObject({ overridden: { codes: ['SUPPLIER_NOT_ACTIVE'], reason: 'Samples only, agreed with the owner' } })

    // KEEP: an archived supplier is restored first, whoever asks.
    await admin(`UPDATE "Party" SET status = 'ARCHIVED' WHERE id = $1`, [P2])
    try {
      const archived = await refusedAs('POST', `${orderUrl(spare.id)}/send`, { version: spare.version, override: { reason: REASON, codes: ['SUPPLIER_NOT_ACTIVE'] } }, 409)
      expect(archived.message).toMatch(/^The order cannot be sent yet\. .* is archived/)
      expect(archived.issues.some((issue: Json) => String(issue.path).startsWith('override/'))).toBe(false)
      // …and gets no new draft either (BLOCKS F9: ARCHIVED stays a stop).
      expect((await refusedAs('POST', '/purchasing/orders', { ...newDraft, override: { reason: REASON, codes: ['SUPPLIER_NOT_ACTIVE'] } }, 409)).message).toMatch(/is archived: no purchase order goes to it/)
    } finally {
      await admin(`UPDATE "Party" SET status = 'ACTIVE' WHERE id = $1`, [P2])
    }
  })
})
