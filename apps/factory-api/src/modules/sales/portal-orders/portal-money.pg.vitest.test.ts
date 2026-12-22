import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { MONEY_WORDS, PLAN_STATES } from '@nexus/factory-domain/sales/portal-orders/money'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from './progress'
import { atWarehouseOf } from '../../shipping/warehouse-leg/portal' // owb- po2.6

/**
 * The customer's Money tab and "I paid" (owb- order workflow, S1 po2.2; design § 5m; the S1 Shape "MONEY") on the local stack,
 * through the real app and the real portal sign-in by code: the factory-db seeds up to shipping (the brand SEED-C1 = P1 with its
 * orders), P1's portal and another customer's on; P1's buyer, viewer and designer, the other customer's buyer. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-orders/portal-money`.
 *
 *   - MONEY: the buyer reads its order's money (totals, plan, invoices, notices); the viewer and the designer (no price grain): 403
 *   - BRAND: another customer's order is not found (404) — read and notice alike
 *   - "I paid": a notice OPEN only, unanswered, amount marked price; nothing owed changes; refused above what is open, on a day
 *     ahead; 409 when nothing is still to pay; the event `payment_notice.sent` (ids only)
 *   - po2.6: a shipment through the factory's warehouse shows S3's `atWarehouse` (no person field); another customer's shipment is in
 *     no map; the sheet's waits ask for the label once it arrived there
 *   - the S1 lead's add: the order record's `subject` (none: null)
 */

let h: Harness
let tenant: TestTenant
let world: PortalWorld
const NS = 'owb-portal-money'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const people = { buyer: 'bruno.buyer@portal-money.example.com', viewer: 'vale.viewer@portal-money.example.com', designer: 'dafne.designer@portal-money.example.com', other: 'oreste.buyer@portal-money-two.example.com' }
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

const call = (browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown): Promise<Answer> => browser.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

let orders: string[] = []
let theirs = ''

beforeAll(async () => {
  h = await startHarness('owb_portal_money')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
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
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const key of Object.keys(people) as (keyof typeof people)[]) browsers[key] = await signedIn(people[key])
  orders = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND status NOT IN ('CANCELLED') ORDER BY number`, [T, P1])).map((row) => row.id)
  theirs = orders[0]!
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

describe('the Money tab and "I paid" (owb- po2.2)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('MONEY: the buyer reads totals, plan, invoices and notices; the viewer and the designer: 403', async () => {
    const money = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orders[0]}/money`)
    // owb-po-lms1: `payments` = how many payments were recorded on the order (a count, never money).
    expect(Object.keys(money.totals).sort()).toEqual(['invoiced', 'order', 'paid', 'payments', 'stillToPay'])
    expect(Number.isInteger(money.totals.payments) && money.totals.payments >= 0).toBe(true)
    // Next round 2026-12-18 (A4): every part of the ONE still-to-pay rule is a row (cancelled pieces, written off, paid too much too).
    expect(money.addsUp.map((entry: Json) => entry.key)).toEqual(['LINES', 'CHARGES', 'VAT', 'NEVER_BILLED', 'CANCELLED_CHARGES', 'CREDIT_NOTES', 'PAID', 'WRITTEN_OFF', 'PAID_TOO_MUCH'])
    for (const step of money.plan as Json[]) expect(PLAN_STATES).toContain(step.state)
    expect(money.may.notify).toBe(money.totals.stillToPay > 0)
    // No cost, no margin, no office person, no office series in the answer.
    expect(JSON.stringify(money)).not.toMatch(/cost|margin|SEED-SO-\d|createdById|answeredById/i)
    const viewer = await call(browsers.viewer, 'GET', `/portal/sales-orders/${orders[0]}/money`)
    expect(viewer.status).toBe(403)
    expect(viewer.body.error.message).toBe(MONEY_WORDS.NO_PRICES.en)
    // owb-b7: the designer reads the orders now (portal.salesOrders.view), so the route lets it in; the price grain refuses it, in words.
    const designer = await call(browsers.designer, 'GET', `/portal/sales-orders/${orders[0]}/money`)
    expect(designer.status).toBe(403)
    expect(designer.body.error.message).toBe(MONEY_WORDS.NO_PRICES.en)
  })

  it('BRAND: another customer’s order is not found — read and notice alike', async () => {
    expect((await call(browsers.other, 'GET', `/portal/sales-orders/${theirs}/money`)).status).toBe(404)
    expect((await call(browsers.other, 'POST', `/portal/sales-orders/${theirs}/payment-notices`, { stepId: null, amount: 1, paidOn: businessDate(new Date()) })).status).toBe(404)
  })

  it('"I paid": OPEN only, nothing owed changes; above what is open, a day ahead: 400; nothing to pay: 409; the viewer may not', async () => {
    const today = businessDate(h.clock.now())
    for (const orderId of orders) {
      const before = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/money`)
      const url = `/portal/sales-orders/${orderId}/payment-notices`
      if (before.totals.stillToPay <= 0) {
        const none = await call(browsers.buyer, 'POST', url, { stepId: null, amount: 1, paidOn: today })
        expect(none.status).toBe(409)
        expect(none.body.error.message).toBe(MONEY_WORDS.NOTHING_TO_PAY.en)
        continue
      }
      expect((await call(browsers.buyer, 'POST', url, { stepId: null, amount: before.totals.stillToPay + 1, paidOn: today })).status).toBe(400)
      expect((await call(browsers.buyer, 'POST', url, { stepId: null, amount: 1, paidOn: addDays(today, 2) })).status).toBe(400)
      expect((await call(browsers.buyer, 'POST', url, { stepId: newId(), amount: 1, paidOn: today })).status).toBe(400)
      expect((await call(browsers.viewer, 'POST', url, { stepId: null, amount: 1, paidOn: today })).status).toBe(403)
      const notice = await ok(browsers.buyer, 'POST', url, { stepId: null, amount: 1, paidOn: today, method: 'Bank transfer (made up)' })
      expect(notice).toMatchObject({ stepId: null, amount: 1, paidOn: today, state: 'OPEN' })
      expect(await one('SELECT state::text AS state, "answeredAt", amount FROM "PaymentNotice" WHERE id = $1', [notice.id])).toEqual({ state: 'OPEN', answeredAt: null, amount: 1 })
      const events = await admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2', ['payment_notice.sent', orderId])
      expect(events.map((row) => Object.keys(row.payload).sort())).toEqual([['noticeId', 'partyId', 'salesOrderId']])
      // Nothing owed changes: still to pay is as before; the notice is listed, the rest's step says one is open.
      const after = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/money`)
      expect(after.totals.stillToPay).toBe(before.totals.stillToPay)
      expect(after.notices.map((entry: Json) => entry.id)).toContain(notice.id)
      return
    }
  })

  // Next round 2026-12-18 (A4, walk T13): pieces cancelled (closed short) made "How it adds up" miss still to pay, and the Overview's "paid"
  // said total − still to pay (the cancelled pieces' value as paid). Now the rows come to still to pay, and the record's `paid` is Money's.
  it('A4: "How it adds up" comes to still to pay with a line closed short; the record\'s paid is the Money tab\'s paid; no price: no paid', async () => {
    const sumOf = (rows: Json[]) => rows.reduce((sum, row) => sum + (row.amount as number), 0)
    const [line] = await admin<{ id: string; quantity: number }>(`SELECT id, quantity FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' AND quantity >= 2 AND "closedShortQuantity" IS NULL AND NOT "takenOut" ORDER BY seq LIMIT 1`, [theirs])
    expect(line, 'a goods line of at least 2 pieces on the first order').toBeDefined()
    const before = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${theirs}/money`)
    expect(sumOf(before.addsUp)).toBe(before.totals.stillToPay)
    // A customer's cancel of one piece closes the line short (the database's rules off: a made-up row, as the office's close would leave it).
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await h.db.admin.query(`UPDATE "SalesOrderLine" SET "closedShortQuantity" = 1, "closedShortAt" = now(), "closeShortReason" = 'Made up: the customer cancelled one piece' WHERE id = $1`, [line!.id])
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
    forgetProgress()
    const money = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${theirs}/money`)
    const neverBilled = money.addsUp.find((entry: Json) => entry.key === 'NEVER_BILLED')
    expect(neverBilled.amount).toBeLessThan(0)
    expect(sumOf(money.addsUp)).toBe(money.totals.stillToPay)
    // The record's paid IS the Money tab's paid — never the total less still to pay.
    const record = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${theirs}`)
    expect(record.order.paid).toBe(money.totals.paid)
    expect(record.order.stillToPay).toBe(money.totals.stillToPay)
    // Next round 2026-12-18 (Owner Q1 = A): the total stays the agreed one; the line under it, "Cancelled pieces − € X", is the Money tab's
    // NEVER_BILLED row (a positive amount here) — so total − cancelled − paid comes to still to pay (no credit note, no write-off here).
    // Next round (Q1 = A, the words are the number): never billed is two rows — pieces (NEVER_BILLED) and credited charges
    // (CANCELLED_CHARGES); together the record's figure. No charge is credited here: its row is 0.
    const cancelledCharges = money.addsUp.find((entry: Json) => entry.key === 'CANCELLED_CHARGES')
    expect(cancelledCharges.amount).toBe(0)
    expect(record.order.neverBilled).toBe(-(neverBilled.amount + cancelledCharges.amount))
    expect(record.order.grossAmount).toBe(money.totals.order)
    // Lead's follow-up (the words are the number): the page names the parts of that figure — a credited charge is "Cancelled charges", by
    // its line's `feeCredited` (price grain). Here no charge is credited, so all of it is pieces: every line says false.
    expect(record.lines.length).toBeGreaterThan(0)
    for (const row of record.lines as Json[]) expect(row.feeCredited, `line ${row.seq}`).toBe(false)
    // B11: the order's pieces less what was closed short, as the office's.
    expect(record.pieces.closedShort).toBeGreaterThanOrEqual(1)
    // The money wall: a reader without the price grain reads no paid at all, and no cancelled amount.
    const viewer = await ok(browsers.viewer, 'GET', `/portal/sales-orders/${theirs}`)
    expect(viewer.order).not.toHaveProperty('paid')
    expect(viewer.order).not.toHaveProperty('stillToPay')
    expect(viewer.order).not.toHaveProperty('neverBilled')
    for (const row of viewer.lines as Json[]) expect(row, `line ${row.seq}`).not.toHaveProperty('feeCredited')
  })

  it('end check (walk T10): "I paid" on a step, RECORDED by the office while the step is not paid, keeps the step told (no second "I paid")', async () => {
    const today = businessDate(h.clock.now())
    let checked = 0
    for (const orderId of orders) {
      const before = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/money`)
      const step = before.plan.find((entry: Json) => entry.state !== 'PAID' && entry.id !== 'REST' && entry.noticeOpen === false)
      if (!step || before.totals.stillToPay <= 0) continue
      const notice = await ok(browsers.buyer, 'POST', `/portal/sales-orders/${orderId}/payment-notices`, { stepId: step.id, amount: 1, paidOn: today })
      expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/money`)).plan.find((entry: Json) => entry.id === step.id)).toMatchObject({ noticeOpen: true })
      // The office records it: that books no payment (orders/notices.ts), so the step is still not paid and still told.
      const office = newId()
      await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, 'money.office@example.com', 'Made-up office person', 'ACTIVE', 'OFFICE')`, [office, T])
      await admin(`UPDATE "PaymentNotice" SET state = 'RECORDED', "answeredAt" = now(), "answeredById" = $2 WHERE id = $1`, [notice.id, office])
      const after = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/money`)
      expect(after.notices.find((entry: Json) => entry.id === notice.id)).toMatchObject({ state: 'RECORDED' })
      expect(after.plan.find((entry: Json) => entry.id === step.id)).toMatchObject({ state: step.state, noticeOpen: true })
      checked += 1
      break
    }
    expect(checked).toBe(1)
  })
})

describe('at the factory’s warehouse (owb- po2.6) and the order’s subject', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a shipment through our warehouse shows where it is (no person field); another customer’s is in no map; SEND_LABEL waits', async () => {
    const shipment = await admin<{ id: string; companyId: string; siteId: string; orderId: string }>(`SELECT s.id, s."companyId", s."siteId", s."salesOrderId" AS "orderId" FROM "Shipment" s WHERE s."tenantId" = $1 AND s."partyId" = $2 AND s.status = 'SHIPPED' ORDER BY s.number LIMIT 1`, [T, P1])
    const warehouse = shipment[0] ? await admin<{ id: string }>(`SELECT id FROM "Site" WHERE "tenantId" = $1 AND "companyId" = $2 AND kind = 'WAREHOUSE' LIMIT 1`, [T, shipment[0].companyId]) : []
    if (shipment[0] && warehouse[0]) {
      await admin(`INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "arrivedAt", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, now(), 1, now(), now())`, [newId(), T, shipment[0].companyId, shipment[0].siteId, P1, shipment[0].id, warehouse[0].id])
      const read = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${shipment[0].orderId}/shipments`)
      const leg = read.shipments.find((row: Json) => row.id === shipment[0]!.id).atWarehouse
      expect(Object.keys(leg).sort()).toEqual(['city', 'labelSent', 'place', 'sentOn', 'since'])
      expect(leg).toMatchObject({ sentOn: false, labelSent: false })
      const sheet = await ok(browsers.buyer, 'GET', '/portal/sales-orders/sheet?chip=ALL')
      expect(sheet.items.find((row: Json) => row.id === shipment[0]!.orderId).waits).toEqual(expect.arrayContaining([{ kind: 'SEND_LABEL', count: 1 }]))
      // Another customer's id reads no leg of P1's shipment (S3's party filter: the brand wall).
      const map = await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, (client) => atWarehouseOf(client, { partyId: world.partyId, shipmentIds: [shipment[0]!.id] }))
      expect(map.size).toBe(0)
    }
    for (const orderId of orders) {
      const read = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/shipments`)
      for (const row of read.shipments as Json[]) if (row.atWarehouse) expect(JSON.stringify(row.atWarehouse)).not.toMatch(/ById|arrivedBy|forwardedBy/)
    }
    expect((await call(browsers.other, 'GET', `/portal/sales-orders/${orders[0]}/shipments`)).status).toBe(404)
  })

  // owr-s1-p3 (FINISH PORTAL H5; P/rec.js:520 "Send us the shipping label"): the order read counts the shipments that wait for the label —
  // arrived at our warehouse, not sent on, no label (the sheet's ONE rule). Made-up facts past the API: a warehouse site of the order's
  // company and the leg of one shipment that left (its arrival with when and who, the leg's own rule).
  it('owr-s1-p3: the order read says how many of its shipments at our warehouse wait for your label (labelWaits)', async () => {
    const shipment = await admin<{ id: string; companyId: string; siteId: string; orderId: string }>(`SELECT s.id, s."companyId", s."siteId", s."salesOrderId" AS "orderId" FROM "Shipment" s WHERE s."tenantId" = $1 AND s."partyId" = $2 AND s.status = 'SHIPPED' AND NOT EXISTS (SELECT 1 FROM "ShipmentWarehouseLeg" l WHERE l."shipmentId" = s.id) ORDER BY s.number LIMIT 1`, [T, P1])
    expect(shipment[0], 'a shipment of P1 that left').toBeDefined()
    const one = shipment[0]!
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${one.orderId}`)).order.labelWaits).toBe(0)
    const site = newId()
    await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, address) VALUES ($1, $2, $3, 'S1P3-WH', 'Made-up warehouse', 'WAREHOUSE', jsonb_build_object('line1', 'Via Finta 1', 'postalCode', '00000', 'city', 'Madeupton', 'country', 'IT'))`, [site, T, one.companyId])
    const by = newId()
    // The leg's own rules: a new leg has not arrived; its arrival comes once, with when and who.
    await admin(`INSERT INTO "ShipmentWarehouseLeg" (id, "tenantId", "companyId", "siteId", "partyId", "shipmentId", "warehouseSiteId", "createdById") VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [newId(), T, one.companyId, one.siteId, P1, one.id, site, by])
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${one.orderId}`)).order.labelWaits).toBe(0) // on its way: nothing to send yet
    await admin(`UPDATE "ShipmentWarehouseLeg" SET "arrivedAt" = now(), "arrivedById" = $2 WHERE "shipmentId" = $1`, [one.id, by])
    expect((await ok(browsers.buyer, 'GET', `/portal/sales-orders/${one.orderId}`)).order.labelWaits).toBe(1)
  })

  it('the order record says the subject of the request it came from; none: null', async () => {
    const record = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orders[0]}`)
    expect(record.order).toHaveProperty('subject')
    expect(record.order.subject === null || typeof record.order.subject === 'string').toBe(true)
  })
})

describe('the brand wall on the portal shipments read (owb-po2c)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no shipment answer carries a `number` key or a value of the office series (SH-…), but for the code printed on each of its own boxes', async () => {
    let seen = 0
    for (const orderId of orders) {
      const read = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${orderId}/shipments`)
      for (const shipment of read.shipments as Json[]) {
        seen += 1
        expect(shipment).not.toHaveProperty('number')
        // Box labels with a QR: the reader holds the box with this code in its hands (2026-12-22).
        for (const box of (shipment.boxes?.boxes ?? []) as Json[]) delete box.code
      }
      expect(JSON.stringify(read)).not.toMatch(/\bSH-\d|SEED-SH-\d/)
    }
    expect(seen).toBeGreaterThan(0)
  })
})

// FR-13 (fix round 2026-12-21, R2 #9): the Money tab read credit notes only for the goods invoices, so a credit note against the
// order's DEPOSIT invoice (TD04 on a TD02) was never listed and the deposit invoice still showed its whole amount open. Made-up facts
// past the API (the database's rules off, as the A4 test does): a deposit request of each of two orders of P1, its issued TD02, then a
// TD04 against that TD02. Each order lists its own credit note only (another order's never), and the other customer finds neither.
describe('FR-13 (R2 #9): a credit note against a deposit invoice is in the Money tab', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const INVOICE = `INSERT INTO "Invoice" (id, "tenantId", "companyId", "buyerPartyId", "partyId", "docType", status, number, year, "issueDate", "issuedAt", "billTo", "netTotal", "vatTotal", "grossTotal", "vatSummary", "salesOrderId", "depositRequestId", "creditOfId")
                   VALUES ($1, $2, $3, $4, $4, $5, 'ISSUED', $6, 2026, '2026-12-21', '2026-12-21T09:00:00Z', '{}'::jsonb, $7, $8, $9, '[]'::jsonb, $10, $11, $12)`
  async function replica(statements: readonly { readonly sql: string; readonly values: readonly unknown[] }[]): Promise<void> {
    await h.db.admin.query('BEGIN')
    try {
      await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
      for (const statement of statements) await h.db.admin.query(statement.sql, [...statement.values])
      await h.db.admin.query('COMMIT')
    } catch (error) {
      await h.db.admin.query('ROLLBACK')
      throw error
    }
  }
  const row = (money: Json, number: string) => (money.invoices as Json[]).find((entry) => entry.number === number)

  it('a TD04 against the order\'s TD02 is listed and the deposit invoice\'s open drops by it; another order\'s credit note never shows', async () => {
    expect(orders.length, 'two orders of P1').toBeGreaterThanOrEqual(2)
    const a = orders[orders.length - 1]!
    const b = orders[0]!
    const companyOf = new Map((await admin<{ id: string; companyId: string }>(`SELECT id, "companyId" FROM "SalesOrder" WHERE id = ANY($1::uuid[])`, [[a, b]])).map((entry) => [entry.id, entry.companyId]))
    const made = { A: { order: a, request: newId(), deposit: newId(), credit: newId() }, B: { order: b, request: newId(), deposit: newId(), credit: newId() } }
    const depositOf = (tag: 'A' | 'B') => {
      const ids = made[tag]
      const companyId = companyOf.get(ids.order)!
      return [
        { sql: `INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 30000, '2026-12-21', 'TD02', 'test.fr13.deposit')`, values: [ids.request, T, companyId, P1, ids.order] },
        { sql: INVOICE, values: [ids.deposit, T, companyId, P1, 'TD02', `FR13-TD02-${tag}`, 24590, 5410, 30000, ids.order, ids.request, null] },
      ]
    }
    const creditOf = (tag: 'A' | 'B') => {
      const ids = made[tag]
      return [{ sql: INVOICE, values: [ids.credit, T, companyOf.get(ids.order)!, P1, 'TD04', `FR13-TD04-${tag}`, 8197, 1803, 10000, ids.order, null, ids.deposit] }]
    }

    // The deposit invoice alone: listed, its whole amount open (nothing was paid on its request), no credit note.
    await replica(depositOf('A'))
    forgetProgress()
    const before = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${a}/money`)
    expect(row(before, 'FR13-TD02-A')).toMatchObject({ kind: 'DEPOSIT_INVOICE', amount: 30000, open: 30000 })
    expect(row(before, 'FR13-TD04-A')).toBeUndefined()

    // A credit note of 100.00 against it: listed as the order's credit note, and the deposit invoice's open is 300.00 − 100.00.
    await replica([...creditOf('A'), ...depositOf('B'), ...creditOf('B')])
    forgetProgress()
    const money = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${a}/money`)
    expect(row(money, 'FR13-TD04-A')).toMatchObject({ id: made.A.credit, kind: 'CREDIT_NOTE', date: '2026-12-21', amount: 10000, open: 0 })
    expect(row(money, 'FR13-TD02-A')).toMatchObject({ id: made.A.deposit, kind: 'DEPOSIT_INVOICE', amount: 30000, open: 20000 })
    // The answer names no credited document (no creditOfId): only the fields every row carries.
    expect(Object.keys(row(money, 'FR13-TD04-A')!).sort()).toEqual(['amount', 'date', 'documentId', 'id', 'kind', 'number', 'open'])

    // Another order's deposit invoice and credit note never show on this one — and this one's never on the other.
    expect(JSON.stringify(money)).not.toMatch(/FR13-TD0[24]-B/)
    expect(JSON.stringify(money)).not.toContain(made.B.credit)
    const other = await ok(browsers.buyer, 'GET', `/portal/sales-orders/${b}/money`)
    expect(row(other, 'FR13-TD04-B')).toMatchObject({ kind: 'CREDIT_NOTE', amount: 10000 })
    expect(row(other, 'FR13-TD02-B')).toMatchObject({ kind: 'DEPOSIT_INVOICE', open: 20000 })
    expect(JSON.stringify(other)).not.toMatch(/FR13-TD0[24]-A/)

    // The brand wall: another customer's buyer finds neither order's money.
    expect((await call(browsers.other, 'GET', `/portal/sales-orders/${a}/money`)).status).toBe(404)
    expect((await call(browsers.other, 'GET', `/portal/sales-orders/${b}/money`)).status).toBe(404)
  })
})
