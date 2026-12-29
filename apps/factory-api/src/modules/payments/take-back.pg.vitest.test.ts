import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedBank, type BankSeed } from '../../../../../packages/factory-db/seed/bank'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedReceivables, type ReceivablesSeed } from '../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'

/**
 * Money that came in, written down and taken back, on the local stack through the app's real routes (a throwaway PostgreSQL 17, the
 * factory-db seeds of one tenant): cash and money by hand without the bank's words, the same money asked about, the customer's "I paid"
 * answered by the money itself, and the whole payment taken back in one press. Every name and amount is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/payments/take-back`.
 */

let h: Harness
let app: FastifyInstance
let bank: BankSeed
let receivables: ReceivablesSeed

const NS = 'money-take-back'
const id = (name: string) => seedUuid(NS, name)
const A = { tenant: id('tenant'), company: id('company:A'), P1: id('party:P1'), P2: id('party:P2'), SO2: id('production:sales-order:SO-0002') }
const TODAY = businessDate(new Date())
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const FINANCE: Permission[] = ['payments.view', 'payments.record', 'payments.void', 'payments.refund', 'payments.bank.view', 'payments.bank.match', 'invoices.view', 'orders.view', 'money.price']
const SESSIONS: Record<string, SessionContext> = { finance: office(FINANCE), clerk: office(FINANCE.filter((permission) => permission !== 'payments.void')) }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': randomUUID() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, 'POST', url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const openOf = async (invoiceId: string): Promise<number> => {
  const items = (await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)).items as Json[]
  return items.find((item) => item.id === invoiceId)?.openAmount ?? 0
}
const money = (over: Json = {}) => ({ companyId: A.company, partyId: A.P1, amount: 1_500, receivedOn: TODAY, method: 'CASH', ...over })

beforeAll(async () => {
  h = await startHarness('money_take_back')
  await seedCore({ db: h.database, namespace: NS })
  receivables = await seedReceivables({ db: h.database, namespace: NS })
  bank = await seedBank({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('money without the words of the bank', () => {
  it('cash and money by hand go in with a reference of their own', async () => {
    const cash = (await ok('finance', 'POST', '/payments', money({ amount: 700 }), 201)).payment
    expect(cash).toMatchObject({ method: 'CASH', amount: 700, externalRef: expect.stringMatching(/^APP-[0-9A-F]{12}$/) })
    expect((await ok('finance', 'POST', '/payments', money({ amount: 800, method: 'BY_HAND', externalRef: null }), 201)).payment).toMatchObject({ method: 'BY_HAND' })
  })

  it('the same customer, day and amount again is asked about, and goes in when it is other money', async () => {
    await ok('finance', 'POST', '/payments', money({ amount: 900 }), 201)
    expect((await refused('clerk', '/payments', money({ amount: 900 }), 409)).issues[0].path).toBe('body/externalRef/SAME_MONEY')
    await ok('clerk', 'POST', '/payments', money({ amount: 900, notTheSame: true }), 201)
  })

  it('two people book one envelope in the same second: one goes in, the other is asked; the same press again gets its own answer', async () => {
    const press = (session: string, key: string) => app.inject({ method: 'POST', url: '/payments', headers: { 'x-test-session': session, 'idempotency-key': key }, payload: money({ amount: 910 }) as object })
    const both = await Promise.all([press('finance', 'envelope-one'), press('clerk', 'envelope-two')])
    expect(both.map((answer) => answer.statusCode).sort()).toEqual([201, 409])
    const [went] = both.filter((answer) => answer.statusCode === 201)
    const again = went === both[0] ? await press('finance', 'envelope-one') : await press('clerk', 'envelope-two')
    expect([again.statusCode, again.json().payment.id], again.body).toEqual([201, went!.json().payment.id])
    expect(await admin(`SELECT id FROM "Payment" WHERE amount = 910`)).toHaveLength(1)
  })
})

describe('the customer’s "I paid" answered by the money', () => {
  const note = async (amount: number): Promise<string> => {
    const noticeId = randomUUID()
    await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) => client.$transaction(async (tx) => {
      await tx.paymentNotice.create({ data: { id: noticeId, companyId: A.company, partyId: A.P1, salesOrderId: A.SO2, amount, currency: 'EUR', paidOn: new Date(`${TODAY}T00:00:00.000Z`) }, select: { id: true } })
    })).catch(async () => {
      await admin(`INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", amount, currency, "paidOn", state, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 'EUR', $7, 'OPEN', 1, now(), now())`, [noticeId, A.tenant, A.company, A.P1, A.SO2, amount, TODAY])
    })
    return noticeId
  }
  const stateOf = async (noticeId: string) => (await admin<{ state: string }>(`SELECT state::text AS state FROM "PaymentNotice" WHERE id = $1`, [noticeId]))[0]!.state

  it('the only note of this amount is answered; of two with the same amount none is guessed, the named one is', async () => {
    const only = await note(31_00)
    await ok('finance', 'POST', '/payments', money({ amount: 31_00 }), 201)
    expect(await stateOf(only)).toBe('RECORDED')
    const [one, two] = [await note(32_00), await note(32_00)]
    await ok('finance', 'POST', '/payments', money({ amount: 32_00 }), 201)
    expect([await stateOf(one), await stateOf(two)]).toEqual(['OPEN', 'OPEN'])
    await ok('finance', 'POST', '/payments', money({ amount: 32_00, notTheSame: true, noticeId: two }), 201)
    expect([await stateOf(one), await stateOf(two)]).toEqual(['OPEN', 'RECORDED'])
    await refused('finance', '/payments', money({ amount: 33_00, partyId: A.P2, noticeId: one }), 404)
    expect(await admin(`SELECT id FROM "Payment" WHERE amount = 3300 AND "partyId" = $1`, [A.P2])).toEqual([])
  })
})

describe('the whole payment taken back in one press', () => {
  it('comes off its invoice and out of the books, with why; the invoice is open again; once only', async () => {
    const invoiceId = receivables.money.sampleInvoiceId
    const before = await openOf(invoiceId)
    expect(before).toBeGreaterThan(1_500)
    const payment = (await ok('finance', 'POST', '/payments', money({ allocations: [{ invoiceId, amount: 1_500 }] }), 201)).payment
    expect(await openOf(invoiceId)).toBe(before - 1_500)
    await refused('clerk', `/payments/${payment.id}/take-back`, { reason: 'Not mine' }, 403)
    await refused('finance', `/payments/${payment.id}/take-back`, { reason: '' }, 400)
    const answer = await ok('finance', 'POST', `/payments/${payment.id}/take-back`, { reason: 'Written on the wrong customer', version: payment.version })
    expect(answer).toMatchObject({ payment: { status: 'VOIDED', voidReason: 'Written on the wrong customer', allocated: 0 }, takenBack: { invoices: [{ id: invoiceId }], depositRequests: [], bankLine: false } })
    expect(await openOf(invoiceId)).toBe(before)
    expect((await refused('finance', `/payments/${payment.id}/take-back`, { reason: 'Again please' }, 409)).message).toBe('This payment is taken back already.')
  })

  it('off several invoices and what lies on none too; the rows stay', async () => {
    const invoiceId = receivables.money.sampleInvoiceId
    const payment = (await ok('finance', 'POST', '/payments', money({ amount: 2_100, allocations: [{ invoiceId, amount: 600 }] }), 201)).payment
    await ok('finance', 'POST', `/payments/${payment.id}/take-back`, { reason: 'Counted twice' })
    expect((await admin(`SELECT amount FROM "PaymentAllocation" WHERE "paymentId" = $1 ORDER BY amount`, [payment.id])).map((row) => row.amount)).toEqual([-600, 600])
  })

  it('money that is to be given back stays, said in words', async () => {
    const payment = (await ok('finance', 'POST', '/payments', money({ amount: 4_300 }), 201)).payment
    await ok('finance', 'POST', '/payments/refunds', { paymentId: payment.id, amount: 4_300, dueDate: TODAY }, 201)
    expect((await refused('finance', `/payments/${payment.id}/take-back`, { reason: 'A mistake' }, 409)).issues[0].path).toBe('refusal/REFUNDED')
  })

  it('a payment a line of the bank names goes back with that line first', async () => {
    const error = await refused('finance', `/payments/${receivables.money.onAccountPaymentId}/take-back`, { reason: 'A mistake' }, 409)
    expect(error.issues[0].path).toBe('refusal/BANK_LINE')
  })

  it('the payment a line of the bank recorded goes back the bank’s own way: its line is to match again', async () => {
    const line = { id: bank.lineIds.unplaced }
    const invoiceId = receivables.money.sampleInvoiceId
    const before = await openOf(invoiceId)
    const chosen = await ok('finance', 'POST', `/payments/bank/lines/${line.id}/match`, { partyId: A.P1, items: [{ invoiceId, amount: 12_500 }] }, 201)
    const answer = await ok('finance', 'POST', `/payments/${chosen.paymentId}/take-back`, { reason: 'Not their money' })
    expect(answer.takenBack).toMatchObject({ bankLine: true, invoices: [{ id: invoiceId }] })
    expect(await openOf(invoiceId)).toBe(before)
    expect(await admin(`SELECT id FROM "BankMatch" WHERE "bankLineId" = $1 AND "acceptedAt" IS NOT NULL AND "reversedAt" IS NULL`, [line.id])).toEqual([])
  })

  it('money of a bank line that was freed from a deposit goes back the bank’s own way too; the deposit stays as it is', async () => {
    // An order whose goods are invoiced and paid by other money, and a deposit without an invoice of its own that the bank line pays.
    const invoiceId = receivables.money.sampleInvoiceId
    const orderId = A.SO2
    const requestId = newId()
    const forced = (sql: string) => h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
    const [was] = await admin<Json>(`SELECT "salesOrderId", "grossTotal" FROM "Invoice" WHERE id = $1`, [invoiceId])
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, "depositPct", currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 30, 'EUR', 12500, $6, 'NONE', 'DEPOSIT_NONE')`, [requestId, A.tenant, A.company, A.P1, orderId, TODAY])
    const chosen = await ok('finance', 'POST', `/payments/bank/lines/${bank.lineIds.unplaced}/match`, { partyId: A.P1, items: [{ depositRequestId: requestId, amount: 12_500 }] }, 201)
    const lines = await admin<Json>(`SELECT id, quantity FROM "SalesOrderLine" WHERE "orderId" = $1`, [orderId])
    await forced(`UPDATE "Invoice" SET "salesOrderId" = '${orderId}' WHERE id = '${invoiceId}'; ${lines.map((line) => `UPDATE "SalesOrderLine" SET "closedShortQuantity" = quantity WHERE id = '${line.id}'`).join('; ')}`)
    const left = await openOf(invoiceId)
    if (left > 0) await ok('finance', 'POST', '/payments', money({ amount: left, notTheSame: true, allocations: [{ invoiceId, amount: left }] }), 201)
    await ok('finance', 'POST', `/payments/deposit-requests/${requestId}/free`, {})
    const answer = await ok('finance', 'POST', `/payments/${chosen.paymentId}/take-back`, { reason: 'Not their money' })
    expect(answer).toMatchObject({ payment: { status: 'VOIDED', allocated: 0 }, takenBack: { bankLine: true } })
    expect(await admin(`SELECT id FROM "BankMatch" WHERE "bankLineId" = $1 AND "acceptedAt" IS NOT NULL AND "reversedAt" IS NULL`, [bank.lineIds.unplaced])).toEqual([])
    expect(await admin(`SELECT status::text AS status FROM "DepositRequest" WHERE id = $1`, [requestId])).toEqual([{ status: 'WAIVED' }])
    await forced(`UPDATE "Invoice" SET "salesOrderId" = ${was!.salesOrderId ? `'${was!.salesOrderId}'` : 'NULL'} WHERE id = '${invoiceId}'`)
  })
})
