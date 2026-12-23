import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedOrderPage } from '../../../../../../packages/factory-db/seed/order-page'
import { seedDay } from '../../../../../../packages/factory-db/src/seed-calendar'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { callerFor } from '../../../core/command'
import { systemContext } from '../../../platform/outbox/system'
import { moneyOfMail } from '../../invoicing/presses/mail'
import { readInvoice } from '../../invoicing/store'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { forgetProgress } from './progress'

/**
 * owr-s1-money (the lead 2026-12-04, from S1's portal re-walk; P rec.js:620-630 payPlan: the rest "on the invoice" is ASKED once the order
 * is invoiced) on the local stack, the real portal sign-in by code: the core seed and the order-page seed's MONTHLY INVOICE (an issued
 * TD24 of P1 that bills two of its orders, a payment placed on it; its terms' day seedDay('2026-11-30'): the seeds' future, after today).
 * Payment steps paid with the goods' invoice are made up past the API (as Confirm makes them with invoice terms):
 *   - an order with no goods invoice: its ON_INVOICE step stays LATER, no day (unchanged)
 *   - the invoiced order: an ON_INVOICE step with no day of its own takes the invoice terms' day and is asked (DUE before that day);
 *     what the goods' invoices paid is given out in seq order (money-plan coverageOf, the office's ONE rule): the first step PART_PAID,
 *     the next one nothing; an on-goods step whose own day passed is LATE
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs portal-orders/portal-money-on-invoice`.
 */

let h: Harness
let tenant: TestTenant
const NS = 'owr-s1-money'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const BUYER = 'bea.buyer@on-invoice.example.com'
let buyer: Browser
let monthlyOrders: readonly string[] = []
let invoiced = ''
let notInvoiced = ''

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

async function goodsStep(orderId: string, amount: number, kind: 'ON_INVOICE' | 'ON_DELIVERY' = 'ON_INVOICE', dueDate: string | null = null): Promise<string> {
  const id = newId()
  const [order] = await admin<{ companyId: string; partyId: string }>('SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1', [orderId])
  const [seq] = await admin<{ next: number }>('SELECT coalesce(max(seq), 0) + 10 AS next FROM "SalesOrderMilestone" WHERE "orderId" = $1', [orderId])
  await admin(`INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, "dueDate", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, now(), now())`, [id, T, order!.companyId, orderId, order!.partyId, seq!.next, kind, amount, dueDate])
  return id
}
const stepOf = async (orderId: string, stepId: string): Promise<Json> => {
  const answer = await buyer.get(`/portal/sales-orders/${orderId}/money`)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return (answer.body.plan as Json[]).find((step) => step.id === stepId)!
}

beforeAll(async () => {
  h = await startHarness('owr_s1_money')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  const { monthly } = await seedOrderPage({ db: h.database, namespace: NS })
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
    const id = newId()
    await client.user.create({ data: { id, email: BUYER, displayName: 'Made-up Bea Buyer', locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId: P1, partnerKind: 'CUSTOMER' }, select: { id: true } })
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: 'customer-buyer' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [P1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  await portalWorld(h, tenant)
  freshGuard(h)
  buyer = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await buyer.post('/portal/signin/start', { tenant: NS, company: 'SCA', email: BUYER })).status).toBe(200)
  await h.auth.settled()
  expect((await buyer.post('/portal/signin/code', { tenant: NS, company: 'SCA', email: BUYER, code: mailedCode(h, BUYER)!.code })).status).toBe(200)
  const terms = await buyer.get('/portal/terms?locale=en')
  expect((await buyer.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  invoiced = monthly.salesOrderIds[0]
  monthlyOrders = monthly.salesOrderIds
  const others = await admin<{ id: string }>(
    `SELECT so.id FROM "SalesOrder" so WHERE so."tenantId" = $1 AND so."partyId" = $2 AND so.status NOT IN ('CANCELLED', 'CLOSED') AND so.id <> ALL($3::uuid[])
       AND NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."salesOrderId" = so.id AND i.status <> 'DRAFT') ORDER BY so.number LIMIT 1`,
    [T, P1, monthly.salesOrderIds],
  )
  notInvoiced = others[0]?.id ?? ''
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

describe('owr-s1-money: a step paid on the invoice is due from its invoice (P: the rest is asked once invoiced)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no goods invoice yet: the step stays LATER, no day', async () => {
    expect(notInvoiced, 'an order of P1 with no issued invoice').not.toBe('')
    const step = await stepOf(notInvoiced, await goodsStep(notInvoiced, 10_000))
    expect(step).toMatchObject({ kind: 'MILESTONE', due: null, paid: 0, state: 'LATER' })
  })

  it('an order without steps: its rest has the day of its invoice; what no invoice asks yet is not due, also when the one before was paid', async () => {
    // Past the guards of an issued invoice, in one go.
    const past = (...sql: string[]) => admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql.join('; ')}; COMMIT;`)
    const money = async (): Promise<Json> => {
      const answer = await buyer.get(`/portal/sales-orders/${invoiced}/money`)
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      return answer.body as Json
    }
    const rest = async () => (await money()).plan.find((step: Json) => step.id === 'REST') as Json
    const invoice = (await money()).invoices.find((row: Json) => row.kind === 'INVOICE') as Json
    // One bill for the month's orders: its whole sum stands on each of them, so it says for how many.
    expect(monthlyOrders.length).toBeGreaterThan(1)
    expect(invoice.orders).toBe(monthlyOrders.length)
    const termsDay = seedDay('2026-11-30')
    const dayOf = (day: string) => `UPDATE "Invoice" SET "paymentTerms" = jsonb_set("paymentTerms", '{installments,0,dueDate}', '"${day}"') WHERE id = '${invoice.id}'`
    expect(await rest()).toMatchObject({ kind: 'REST', due: termsDay, state: 'PART_PAID' })
    await past(dayOf('2026-11-02'))
    expect(await rest()).toMatchObject({ due: '2026-11-02' })
    await past(dayOf(termsDay))
    // The invoice is paid and more of the order is not invoiced yet: no day, not late, not due now.
    const added = newId()
    await past(
      `UPDATE "SalesOrder" SET "grossAmount" = "grossAmount" + 100000 WHERE id = '${invoiced}'`,
      `INSERT INTO "PaymentAllocation" (id, "tenantId", "companyId", "partyId", "paymentId", "invoiceId", amount, "createdAt", "createdById")
       SELECT '${added}', "tenantId", "companyId", "partyId", "paymentId", "invoiceId", ${invoice.open}, "createdAt", "createdById" FROM "PaymentAllocation" WHERE "invoiceId" = '${invoice.id}' LIMIT 1`,
    )
    const open = await rest()
    expect(open).toMatchObject({ due: null, state: 'LATER' })
    expect(open.paid).toBeGreaterThan(0)
    await past(`DELETE FROM "PaymentAllocation" WHERE id = '${added}'`, `UPDATE "SalesOrder" SET "grossAmount" = "grossAmount" - 100000 WHERE id = '${invoiced}'`)
  })

  it('its goods invoice issued: asked from the invoice on (the terms’ day), the invoice’s money given out in seq order; its own day past: LATE', async () => {
    const termsDay = seedDay('2026-11-30')
    const first = await goodsStep(invoiced, 1_000_000_000) // more than the invoice's payment: never PAID here, takes all of it
    const second = await goodsStep(invoiced, 1_000_000_000)
    const pastOwnDay = await goodsStep(invoiced, 5_000, 'ON_DELIVERY', '2026-11-01')
    const a = await stepOf(invoiced, first)
    expect(a).toMatchObject({ kind: 'MILESTONE', due: termsDay, state: 'PART_PAID' })
    expect(a.paid).toBeGreaterThan(0)
    expect(a.paid).toBeLessThanOrEqual(60_000) // the seed's payment on the TD24, shared by its two orders
    expect(await stepOf(invoiced, second)).toMatchObject({ due: termsDay, paid: 0, state: 'DUE' }) // asked before its day (else LATER)
    expect(await stepOf(invoiced, pastOwnDay)).toMatchObject({ due: '2026-11-01', paid: 0, state: 'LATE' })
  })
})

/**
 * A deposit that never has an invoice of its own (NONE) and the invoice of its goods, whatever came first: 370.00 in all, 111.00 asked before,
 * 259.00 on the invoice. The money is written down and moved as people do it. Once it lies on the invoice it is still the deposit's money: the
 * office's order, its plan and the customer's page all say 111.00 paid and 259.00 to pay, at every moment.
 */
describe('a deposit that was moved onto the invoice of its goods is counted once', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const [ALL, DEPOSIT, REST] = [37_000, 11_100, 25_900]
  let office: Browser
  const as = async (method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> => {
    const answer = method === 'GET' ? await office.get(url) : await office.send('POST', url, body ?? {})
    expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
    return answer.body as Json
  }
  beforeAll(async () => {
    office = new Browser(h.app)
    const user = await addUser(h, tenant, { email: 'fiona.finance@on-invoice.example.com', role: 'finance' })
    expect((await office.signIn(NS, user.email, user.password)).status).toBe(200)
    await enrolTotp(h, office)
  })

  /** Written past the API with the database's rules off: the reads are what is tested. */
  async function made(name: string) {
    const ids = { order: newId(), line: newId(), request: newId(), deposit: newId(), rest: newId(), invoice: newId() }
    const [style] = await admin<{ styleId: string; colourwayId: string }>('SELECT "styleId", "colourwayId" FROM "SalesOrderLine" WHERE "tenantId" = $1 AND "colourwayId" IS NOT NULL LIMIT 1', [T])
    const step = (id: string, seq: number, kind: string, amount: number, request: string | null) =>
      `INSERT INTO "SalesOrderMilestone" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, amount, "depositRequestId", "createdAt", "updatedAt") VALUES ('${id}', '${T}', '${companyA}', '${ids.order}', '${P1}', ${seq}, '${kind}', ${amount}, ${request ? `'${request}'` : 'NULL'}, now(), now());`
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "SalesOrder" (id, "tenantId", "companyId", "partyId", number, status, "orderDate", "taxMode", "billTo", "shipTo", "netAmount", "vatAmount", "grossAmount") VALUES ('${ids.order}', '${T}', '${companyA}', '${P1}', 'T-MOVED-${name}', 'SHIPPED', '2026-11-02', 'IT_B2B', '{}'::jsonb, '{}'::jsonb, ${ALL}, 0, ${ALL});
      INSERT INTO "SalesOrderLine" (id, "tenantId", "companyId", "orderId", "partyId", seq, kind, "styleId", "colourwayId", quantity, "unitPrice", "netAmount", "vatRatePct", "vatAmount") VALUES ('${ids.line}', '${T}', '${companyA}', '${ids.order}', '${P1}', 10, 'SIZE_GRID', '${style!.styleId}', '${style!.colourwayId}', 1, 370, ${ALL}, 0, 0);
      INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ('${ids.request}', '${T}', '${companyA}', '${P1}', '${ids.order}', 'ACCONTO', 'EUR', ${DEPOSIT}, '2026-11-20', 'NONE', 'MADE_UP');
      ${step(ids.deposit, 10, 'DEPOSIT', DEPOSIT, ids.request)} ${step(ids.rest, 20, 'ON_INVOICE', REST, null)} COMMIT;`)
    return ids
  }
  const issue = (ids: Awaited<ReturnType<typeof made>>, name: string) =>
    admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "Invoice" (id, "tenantId", "companyId", "buyerPartyId", "partyId", "docType", status, number, year, "issueDate", "issuedAt", "billTo", "netTotal", "vatTotal", "grossTotal", "vatSummary", "salesOrderId") VALUES ('${ids.invoice}', '${T}', '${companyA}', '${P1}', '${P1}', 'TD01', 'ISSUED', 'T-MOVED-${name}', 2026, '2026-11-05', '2026-11-05T09:00:00Z', '{}'::jsonb, ${ALL}, 0, ${ALL}, '[]'::jsonb, '${ids.order}');
      INSERT INTO "InvoiceLine" (id, "tenantId", "invoiceId", "buyerPartyId", "partyId", seq, kind, description, quantity, "unitPrice", "netAmount", "vatRatePct", "salesOrderLineId") VALUES ('${newId()}', '${T}', '${ids.invoice}', '${P1}', '${P1}', 1, 'GOODS', 'Made-up goods', 1, 370, ${ALL}, 0, '${ids.line}'); COMMIT;`)
  const pay = (ids: Awaited<ReturnType<typeof made>>, amount: number, reference: string) =>
    as('POST', '/payments', { companyId: companyA, partyId: P1, amount, currency: 'EUR', receivedOn: '2026-11-10', externalRef: reference, notTheSame: true, allocations: [{ depositRequestId: ids.request, amount }] }, 201)

  /** Every place that says the order's money. */
  async function everywhere(ids: Awaited<ReturnType<typeof made>>, paid: number, moment: string) {
    const left = ALL - paid
    const { money } = (await as('GET', `/sales/orders/${ids.order}`)).order
    expect(money, `${moment}: the office's order`).toMatchObject({ paid, stillToPay: left, depositsPaid: paid })
    const plan = await as('GET', `/sales/orders/${ids.order}/schedule`)
    expect(plan.requests, `${moment}: the deposit in the plan`).toEqual([expect.objectContaining({ paid, acceptedShort: null, status: paid === DEPOSIT ? 'PAID' : 'OPEN' })])
    expect(plan.stillOpen, `${moment}: the plan's still to pay`).toBe(left)
    expect((plan.steps as Json[]).find((step) => step.id === ids.rest), `${moment}: the step on the invoice`).toMatchObject({ amount: REST, coveredByInvoices: 0, settledBy: null })
    const page = await buyer.get(`/portal/sales-orders/${ids.order}/money`)
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    expect(page.body.totals, `${moment}: the customer's page`).toMatchObject({ order: ALL, paid, stillToPay: left })
    const steps = page.body.plan as Json[]
    expect([steps.find((step) => step.id === ids.deposit)!.paid, steps.find((step) => step.id === ids.rest)!.paid], `${moment}: the customer's steps`).toEqual([paid, 0])
    const record = await buyer.get(`/portal/sales-orders/${ids.order}`)
    expect(record.body.order, `${moment}: the customer's order`).toMatchObject({ paid, stillToPay: left })
    // The mail of its invoice, sent now: what they paid, wherever it lies, and what is left. (A deposit paid by half stays the deposit's until all of it came.)
    const invoice = await callerFor(h.database, systemContext(T, newId())).withClient(async (db) => {
      const row = await readInvoice(db, ids.invoice)
      return row && (await moneyOfMail(db, row))
    })
    if (invoice && paid === DEPOSIT) expect([invoice.paid + invoice.before, invoice.open - invoice.before], `${moment}: the mail`).toEqual([paid, left])
  }

  it.each([
    ['BEFORE', [DEPOSIT], []],
    ['AFTER', [], [DEPOSIT]],
    ['HALF', [5_000], [6_100]],
  ] as const)('%s the invoice of the goods: the same numbers everywhere, also once the money lies on that invoice', async (name, before, after) => {
    const ids = await made(name)
    let paid = 0
    for (const amount of before) {
      await pay(ids, amount, `TRN-MOVED-${name}-A`)
      paid += amount
      await everywhere(ids, paid, 'paid before the invoice')
    }
    await issue(ids, name)
    await everywhere(ids, paid, 'the invoice is out')
    for (const amount of after) {
      await pay(ids, amount, `TRN-MOVED-${name}-B`)
      paid += amount
      await everywhere(ids, paid, 'paid after the invoice')
    }
    await as('POST', `/payments/deposit-requests/${ids.request}/carry`, {})
    await everywhere(ids, DEPOSIT, 'the money lies on the invoice')
    expect((await as('GET', `/payments/open-items?companyId=${companyA}&partyId=${P1}`)).items.find((item: Json) => item.id === ids.invoice).openAmount).toBe(REST)
  })
})
