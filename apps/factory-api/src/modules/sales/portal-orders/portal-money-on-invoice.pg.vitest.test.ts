import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedOrderPage } from '../../../../../../packages/factory-db/seed/order-page'
import { seedDay } from '../../../../../../packages/factory-db/src/seed-calendar'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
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
