import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { shareOf } from '@nexus/factory-domain/sales/orders/later-columns'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Answer, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from './progress'

/**
 * FR-3 (fix round 2026-12-21, R1 l.111 and the hard review's R1 l.111 / Q9): the customer's order Overview now says "Order total", the
 * Money tab's word — so the two must show ONE figure, also on an order without tax details (VAT later) whose invoices already added
 * some VAT. Through the real app and the real portal sign-in by code, on the factory-db seeds up to shipping (P1 = the brand SEED-C1
 * with its orders), P1's buyer. Made-up facts past the API (the database's rules off, as the A4 test of portal-money does): P1's first
 * order made VAT-later, then an ISSUED goods invoice billing about half of one of its lines with 22 % VAT. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-orders/fr21-one-total` (one file, through heavy.sh: the Owner's memory rule).
 *
 *   - before the invoice: the record's grossAmount = Money's totals.order = the order's net; both say VAT later
 *   - after it: both = the order's net + the VAT the invoice added (still VAT later: not all is billed) — never two figures
 */

let h: Harness
const NS = 'fr21-one-total'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const BUYER = 'bea.buyer@fr21-one-total.example.com'

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let buyer: Browser

/** Rows written past the API with the database's rules off (made-up facts, as an office act would leave them). */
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

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer: Answer = await browser.send('GET', url)
  expect(answer.status, `GET ${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

beforeAll(async () => {
  h = await startHarness('fr21_one_total')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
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
    const id = newId()
    await client.user.create({ data: { id, email: BUYER, displayName: 'bea.buyer', locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId: P1, partnerKind: 'CUSTOMER' }, select: { id: true } })
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: 'customer-buyer' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [P1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  await portalWorld(h, tenant)
  freshGuard(h)
  buyer = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await buyer.post('/portal/signin/start', { tenant: NS, company: 'SCA', email: BUYER })).status).toBe(200)
  await h.auth.settled()
  const signed = await buyer.post('/portal/signin/code', { tenant: NS, company: 'SCA', email: BUYER, code: mailedCode(h, BUYER)!.code })
  expect(signed.status, JSON.stringify(signed.body)).toBe(200)
  const terms = await buyer.get('/portal/terms?locale=en')
  expect((await buyer.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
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

describe('FR-3 l.111: "Order total" names ONE figure — the Overview\'s (the record) and the Money tab\'s', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a VAT-later order, before and after a part is invoiced: the record\'s grossAmount IS Money\'s totals.order; both say VAT later', async () => {
    const [row] = await admin<{ orderId: string; companyId: string; net: number; lineId: string; lineNet: number }>(
      `SELECT o.id AS "orderId", o."companyId", o."netAmount" AS net, l.id AS "lineId", l."netAmount" AS "lineNet"
         FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."orderId" = o.id
        WHERE o."tenantId" = $1 AND o."partyId" = $2 AND o.status <> 'CANCELLED' AND l.kind <> 'FEE' AND l."netAmount" >= 200
          AND NOT l."takenOut" AND l."closedShortQuantity" IS NULL
        ORDER BY o.number, l.seq LIMIT 1`,
      [T, P1],
    )
    expect(row, 'a goods line of P1 worth at least 2.00').toBeDefined()
    const { orderId, companyId, net, lineId, lineNet } = row!

    // The order is made without tax details (VAT later): its own total is net.
    await replica([
      { sql: `UPDATE "SalesOrder" SET "taxMode" = NULL, "vatAmount" = 0, "grossAmount" = "netAmount" WHERE id = $1`, values: [orderId] },
      { sql: `UPDATE "SalesOrderLine" SET "vatAmount" = 0 WHERE "orderId" = $1`, values: [orderId] },
    ])
    forgetProgress()
    const before = { record: await ok(buyer, `/portal/sales-orders/${orderId}`), money: await ok(buyer, `/portal/sales-orders/${orderId}/money`) }
    expect([before.record.order.vatLater, before.money.vatLater]).toEqual([true, true])
    expect(before.money.totals.order).toBe(net)
    expect(before.record.order.grossAmount).toBe(before.money.totals.order)

    // An ISSUED goods invoice bills about half of the line, with 22 % VAT: the VAT it adds is part of the order's total now.
    const billed = Math.floor(lineNet / 2)
    const vat = shareOf(billed, 2200, 10000)
    expect(vat).toBeGreaterThan(0)
    const invoiceId = newId()
    await replica([
      {
        sql: `INSERT INTO "Invoice" (id, "tenantId", "companyId", "buyerPartyId", "partyId", "docType", status, number, year, "issueDate", "issuedAt", "billTo", "netTotal", "vatTotal", "grossTotal", "vatSummary", "salesOrderId")
              VALUES ($1, $2, $3, $4, $4, 'TD01', 'ISSUED', 'FR21-TD01-1', 2026, '2026-12-21', '2026-12-21T09:00:00Z', '{}'::jsonb, $5, $6, $7, $8::jsonb, $9)`,
        values: [invoiceId, T, companyId, P1, billed, vat, billed + vat, JSON.stringify([{ rate: '22.00', nature: null, legalRef: null, taxable: billed, vat, rounding: 0 }]), orderId],
      },
      {
        sql: `INSERT INTO "InvoiceLine" (id, "tenantId", "invoiceId", "buyerPartyId", "partyId", seq, kind, description, quantity, "unitPrice", "netAmount", "vatRatePct", "salesOrderLineId")
              VALUES ($1, $2, $3, $4, $4, 1, 'GOODS', 'FR-3 made-up part of a line', 1, $5, $6, 22, $7)`,
        values: [newId(), T, invoiceId, P1, billed / 100, billed, lineId],
      },
    ])
    forgetProgress()
    const after = { record: await ok(buyer, `/portal/sales-orders/${orderId}`), money: await ok(buyer, `/portal/sales-orders/${orderId}/money`) }
    // Not all of it is billed: still VAT later, in both places.
    expect([after.record.order.vatLater, after.money.vatLater]).toEqual([true, true])
    // Money's total is the order's net + the VAT the invoice added …
    expect(after.money.totals.order).toBe(net + vat)
    // … and the Overview's figure (the record's grossAmount, drawn under the same word) is that same figure: never two numbers.
    expect(after.record.order.grossAmount).toBe(after.money.totals.order)
  })
})
