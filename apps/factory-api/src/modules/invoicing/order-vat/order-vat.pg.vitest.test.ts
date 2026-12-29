import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedMoney, type MoneySeed } from '../../../../../../packages/factory-db/seed/money'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { processFiles } from '../../../platform/files/service'
import { systemContext } from '../../../platform/outbox/system'
import { allocatedDepositInvoiceHandler } from '../../payments/deposit-invoice'
import { runMoneySweep } from '../presses/sweep'
// The seeds as written, and the clock in their week (it runs on from there).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
afterAll(() => vi.useRealTimers())

/**
 * An order that says VAT 0 to a business of another EU country, and the money of its deposit. On the local stack: a throwaway PostgreSQL 17
 * with the seeds, a finance person signed in with a code, and the worker's own handler on the very event each payment wrote. All made up.
 *
 *   - the number never checked, not valid, or checked too long ago: no invoice goes by itself; it stands in what is to do and on the order
 *   - a person makes it with one press, with a fresh code, with the VAT of today
 *   - checked and valid between the payment and the ten minutes: goods for the EU need no deposit invoice, the money waits for the goods' invoice
 *   - an Italian customer and one outside the EU: as ever
 */

type Json = Record<string, any>
const ns = 'order-vat-a'
const A = { tenant: seedUuid(ns, 'tenant'), companyA: seedUuid(ns, 'company:A'), brand: seedUuid(ns, 'party:P1') }
const TODAY = () => businessDate(new Date())
let h: Harness
let finance: Browser
let secret: string
let money: MoneySeed

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function as(method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await finance.send(method as 'POST', url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}
const orderId = () => money.shipping.quality.production.salesOrderId
const depositInvoices = (requestId: string) => admin(`SELECT i.status::text AS status, i.number, i."grossTotal", i."vatTotal", (SELECT l."vatNature" FROM "InvoiceLine" l WHERE l."invoiceId" = i.id LIMIT 1) AS nature FROM "Invoice" i WHERE i."depositRequestId" = $1 AND i."docType" = 'TD02'`, [requestId])
const held = (requestId: string) => admin(`SELECT after->>'reason' AS reason FROM "AuditLog" WHERE action = 'payments.allocatedDepositInvoiceHeld' AND "recordId" = $1`, [requestId])

/** The customer's tax details, changed in place. */
async function identity(country: string, taxMode: string, vatNumber: string | null): Promise<string> {
  await admin('ALTER TABLE "PartyTaxIdentity" DISABLE TRIGGER USER')
  const [row] = await admin(`UPDATE "PartyTaxIdentity" SET country = $2, "taxMode" = $3::"PartyTaxMode", "vatNumber" = $4, "fiscalCode" = NULL, "sdiRecipientCode" = NULL, pec = NULL WHERE "partyId" = $1 RETURNING id`, [A.brand, country, taxMode, vatNumber])
  await admin('ALTER TABLE "PartyTaxIdentity" ENABLE TRIGGER USER')
  await admin(`UPDATE "PartyAddress" SET country = $2, province = NULL, "postalCode" = '10115' WHERE "partyId" = $1`, [A.brand, country])
  await admin(`UPDATE "Party" SET country = $2 WHERE id = $1`, [A.brand, country])
  return row!.id as string
}
async function says(vatNature: string | null): Promise<void> {
  await admin(`UPDATE "SalesOrderLine" SET "vatRatePct" = $2, "vatNature" = $3 WHERE "orderId" = $1`, [orderId(), vatNature ? 0 : 22, vatNature])
}
async function checked(taxIdentityId: string, result: 'VALID' | 'INVALID'): Promise<void> {
  await admin(
    `INSERT INTO "ViesCheck" (id, "tenantId", "partyId", "taxIdentityId", "companyId", "countryCode", "vatNumber", "requesterVatNumber", "requestedAt", result, "consultationNumber", "requestId", "createdAt")
     VALUES ($1, $2, $3, $4, $5, 'DE', '136695976', 'IT12345670009', $6, $7::"ViesCheckResult", $8, 'made-up', $6)`,
    [newId(), A.tenant, A.brand, taxIdentityId, A.companyA, new Date(), result, result === 'VALID' ? 'MADEUP000001' : null],
  )
}
async function deposit(amount: number): Promise<string> {
  const id = newId()
  await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 10, 'EUR', $6, '2026-12-01', 'TD02', 'DEPOSIT_INVOICE_IT')`, [id, A.tenant, A.companyA, A.brand, orderId(), amount])
  return id
}
async function pay(requestId: string, amount: number, reference: string): Promise<string> {
  const { payment } = await as('POST', '/payments', { companyId: A.companyA, partyId: A.brand, amount, currency: 'EUR', receivedOn: TODAY(), externalRef: reference, notTheSame: true, allocations: [{ depositRequestId: requestId, amount }] }, 201)
  return payment.id as string
}
/** The worker on that payment, its ten minutes over. */
async function worker(paymentId: string): Promise<void> {
  const [row] = await admin(`SELECT id, payload, source FROM "OutboxEvent" WHERE type = 'payment.allocated' AND payload->>'paymentId' = $1`, [paymentId])
  await allocatedDepositInvoiceHandler().handle({ eventId: row!.id, type: 'payment.allocated', payload: row!.payload, source: row!.source } as never, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
}
const toDo = async () => (await as('GET', '/invoicing/work')).vat
const onOrder = () => as('GET', `/invoicing/orders/${orderId()}/vat`)
const openItem = async (id: string) => (await as('GET', `/payments/open-items?companyId=${A.companyA}&partyId=${A.brand}`)).items.find((item: Json) => item.id === id)

beforeAll(async () => {
  h = await startHarness('order_vat')
  await seedCore({ db: h.database, namespace: ns })
  money = await seedMoney({ db: h.database, namespace: ns })
  // Made-up legal data and this year's series with no last date.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "regimeFiscale" = 'RF01', "reaOffice" = 'MI', "reaNumber" = '0000001', address = $2::jsonb WHERE id = $1`, [A.companyA, JSON.stringify({ line1: 'Via Esempio 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' })])
  for (const [kind, scope, reset, pattern, fiscal] of [['INVOICE', TODAY().slice(0, 4), 'YEARLY', 'FT-{YYYY}-{N:5}', true]] as const) {
    await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, $4::"NumberKind", 'MAIN', $5, $6::"NumberReset", $7, $8) ON CONFLICT DO NOTHING`, [newId(), A.tenant, A.companyA, kind, scope, reset, pattern, fiscal])
  }
  await admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'INVOICE'`, [A.tenant])
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  const user = await addUser(h, { id: A.tenant, slug: ns, companies: [{ id: A.companyA, code: 'SCA' }] }, { email: 'fiona.finance@order-vat.example.com', role: 'finance' })
  finance = new Browser(h.app)
  expect((await finance.signIn(ns, user.email, user.password)).status).toBe(200)
  secret = await enrolTotp(h, finance)
}, 300_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

describe('the order says VAT 0 and nothing proves the customer’s number', () => {
  let taxIdentity: string
  let request: string
  let payment: string

  it('said before anything is paid, on the order and beside the money', async () => {
    taxIdentity = await identity('DE', 'EU_B2B', 'DE136695976')
    await says('N3.2')
    request = await deposit(5000)
    expect(await onOrder()).toMatchObject({ stand: 'NOT_CHECKED', zero: true, number: 'DE136695976', vies: { state: 'UNCHECKED' }, waiting: [], words: { en: expect.stringContaining('is not checked'), it: expect.stringContaining('non è controllata') } })
    expect(await openItem(request)).toMatchObject({ ownInvoice: 'VAT_FIRST' })
    expect((await toDo()).rows).toEqual([])
  })

  it('paid: no invoice goes by itself, not from the worker and not from the sweep; it stands in what is to do', async () => {
    payment = await pay(request, 5000, 'TRN-VAT-0001')
    await worker(payment)
    await runMoneySweep({ database: h.database, log: { info() {}, error() {} }, runtime: () => ({ files: processFiles(), sdi: undefined as never, clock: { now: () => new Date(Date.now() + 20 * 60_000) } }) })
    expect(await depositInvoices(request)).toEqual([])
    expect(await held(request)).toEqual([{ reason: expect.stringContaining('The order says VAT 0') }])
    expect(await toDo()).toMatchObject({ count: 1, rows: [{ order: { id: orderId() }, stand: 'NOT_CHECKED', waiting: [{ depositRequestId: request, amount: 5000, currency: 'EUR' }], may: { invoice: true } }] })
  })

  it('checked and not valid: said so, and still nothing goes', async () => {
    await checked(taxIdentity, 'INVALID')
    await worker(payment)
    expect(await depositInvoices(request)).toEqual([])
    expect((await toDo()).rows[0]).toMatchObject({ stand: 'NOT_VALID', words: { en: expect.stringContaining('is not valid') } })
  })

  it('a person makes it with one press and a fresh code: the VAT of today, one number; the worker makes no second one', async () => {
    h.clock.set(new Date(h.clock.now().getTime() + 3_600_000))
    await as('POST', `/payments/deposit-requests/${request}/invoice`, {}, 403)
    await stepUp(h, finance, secret)
    // The month of today is closed softly: the press asks why it goes there all the same, and takes no number without it.
    const lock = newId()
    await admin(`INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, "lockedAt", "lockedById") SELECT $1, "tenantId", id, date_trunc('month', $3::date)::date, (date_trunc('month', $3::date) + interval '1 month - 1 day')::date, 'SOFT', now(), $4 FROM "Company" WHERE id = $2`, [lock, A.companyA, TODAY(), newId()])
    const asked = await as('POST', `/payments/deposit-requests/${request}/invoice`, {}, 409)
    expect(asked.error.issues.map((issue: { path: string }) => issue.path)).toContain('period/SOFT_LOCKED')
    expect(await depositInvoices(request)).toEqual([])
    const made = await as('POST', `/payments/deposit-requests/${request}/invoice`, { periodLockOverride: { reason: 'The money came late (made-up)' } })
    expect(await admin(`SELECT reason FROM "AuditLog" WHERE action = 'accounting.softLockOverride'`)).toEqual([{ reason: 'The money came late (made-up)' }])
    await admin(`UPDATE "PeriodLock" SET status = 'UNLOCKED', "unlockedAt" = now(), "unlockedById" = "lockedById", "unlockReason" = 'Made up', version = version + 1 WHERE id = $1`, [lock])
    expect(made.invoices).toEqual([{ id: expect.any(String), number: expect.stringMatching(/^FT-/), gross: 5000, currency: 'EUR' }])
    await worker(payment)
    expect(await depositInvoices(request)).toEqual([expect.objectContaining({ status: 'ISSUED', grossTotal: 5000, vatTotal: 902, nature: null })])
    expect((await toDo()).rows).toEqual([])
    await as('POST', `/payments/deposit-requests/${request}/invoice`, {}, 409)
  })

  it('checked and valid between the payment and the ten minutes: no deposit invoice is needed, the money waits for the goods’ invoice', async () => {
    const second = await deposit(4000)
    const paid = await pay(second, 4000, 'TRN-VAT-0002')
    expect((await toDo()).count).toBe(1)
    vi.setSystemTime(new Date(Date.now() + 60_000))
    await checked(taxIdentity, 'VALID')
    await worker(paid)
    expect(await depositInvoices(second)).toEqual([])
    expect((await toDo()).rows).toEqual([])
    expect(await onOrder()).toMatchObject({ stand: 'AGREES', zero: true, words: null, vies: { state: 'VALID', validUntil: expect.any(String) }, waiting: [] })
    expect(await openItem(await deposit(100))).toMatchObject({ ownInvoice: 'NOT_NEEDED' })
  })

  it('a check counts for thirty days: after that the same order asks again', async () => {
    const third = await deposit(3000)
    const now = Date.now()
    vi.setSystemTime(new Date(now + 31 * 86_400_000))
    try {
      expect(await openItem(third)).toMatchObject({ ownInvoice: 'VAT_FIRST' })
      expect(await onOrder()).toMatchObject({ stand: 'NOT_CHECKED', vies: { state: 'EXPIRED' } })
    } finally {
      vi.setSystemTime(new Date(now))
    }
  })
})

describe('everybody else: as ever', () => {
  it('a customer outside the EU: their deposit’s invoice goes by itself, without VAT', async () => {
    await identity('US', 'EXTRA_EU', 'US123456789')
    await says('N3.1')
    const request = await deposit(2000)
    await worker(await pay(request, 2000, 'TRN-VAT-0003'))
    expect(await onOrder()).toMatchObject({ stand: 'AGREES', zero: true })
    expect((await held(request)).map((row) => row.reason)).toEqual([])
    expect(await depositInvoices(request)).toEqual([expect.objectContaining({ status: 'ISSUED', grossTotal: 2000, vatTotal: 0, nature: 'N3.1' })])
  })

  it('a draft with VAT 0 for a business of the EU stops when the customer is none any more', async () => {
    await checked(await identity('DE', 'EU_B2B', 'DE136695976'), 'VALID')
    const draft = (await as('POST', '/invoicing/invoices', { companyId: A.companyA, buyerPartyId: A.brand, docType: 'TD01', payment: { method: 'MP05', dueDate: `${TODAY().slice(0, 4)}-12-31` }, lines: [{ description: 'Made-up jacket', quantity: '1', unitPrice: '100', vatNature: 'N3.2', vatLegalRef: 'Non imponibile art. 41 DL 331/1993', vatRatePct: '0' }] }, 201)).invoice
    const codes = async () => (await as('GET', `/invoicing/invoices/${draft.id}/checks`)).problems.map((problem: Json) => problem.code)
    expect(await codes()).not.toContain('VAT_CHANGED')
    await identity('US', 'EXTRA_EU', 'US123456789')
    expect(await codes()).toContain('VAT_CHANGED')
    await stepUp(h, finance, secret)
    const refused = await as('POST', `/invoicing/invoices/${draft.id}/issue`, { override: { reason: 'Only a test', codes: ['VAT_CHANGED'] } }, 409)
    expect(JSON.stringify(refused)).toContain('is none by its tax details of today')
  })

  it('an order with Italian VAT is asked nothing', async () => {
    await identity('DE', 'EU_B2B', 'DE136695976')
    await says(null)
    expect(await onOrder()).toMatchObject({ stand: 'AGREES', zero: false, words: null, may: { check: false, invoice: false } })
  })
})
