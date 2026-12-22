import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAccounting } from '../../../../../packages/factory-db/seed/accounting'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedReceivables, type ReceivablesSeed } from '../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../platform/outbox/system'
import { openInvoices } from '../receivables/store'
// B-W2b-F55: the worker's step for money placed on a deposit request by any other command.
import { afterDepositAllocation, allocatedDepositInvoiceHandler } from './deposit-invoice'
// B-W2b-GB02 (G088): the automatic carry.
import { autoCarryHandler } from './auto-carry'

/**
 * B-W2b-21 — payments follow-ups on the local stack, through the app's real routes: a throwaway PostgreSQL 17 database from
 * the migrations (the runtime login: row-level security and the …_money_guards / …_followups_quality_money_w2b_guards
 * triggers are real), the factory-db seeds of one tenant (P1's SEED-SO-0002; FT-2026-00001 paid in part on account; a
 * duplicate transfer of 100.00 with 50.00 to refund; September 2026 HARD-locked), test sessions.
 *   Z8:01  a PAID deposit that issues no deposit invoice (NONE) carried onto its order's invoice in ONE command (B-W2b-F55:
 *          the worker's deposit-invoice step on its allocation makes no TD02 for it)
 *   Z8:02  refunds carry a reason: the source's by default, a person's while DUE, fixed once PAID
 *   Z8:10  a HARD-locked month answers 409 in words on payments (B-W2a-F8's guard), never a 500
 * Every name, number and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payments/followups`.
 */

let h: Harness
let app: FastifyInstance
let receivables: ReceivablesSeed

const NS = 'w2b21-payments-a'
const id = (name: string) => seedUuid(NS, name)
const A = { tenant: id('tenant'), company: id('company:A'), P1: id('party:P1'), SO2: id('production:sales-order:SO-0002'), actor: id('actor') }
const TODAY = businessDate(new Date())
const SELLER = { vatNumber: '00000003038', name: 'Seed Company A', taxRegime: 'RF01' }
const BILL_TO = { kind: 'IT_BUSINESS', vatNumber: '00000001016', name: 'Seed Customer One S.r.l.', sdiCode: 'SEEDC01' }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, SessionContext> = {
  finance: office(['payments.view', 'payments.record', 'payments.refund', 'payments.void', 'invoices.view', 'money.price']),
  viewer: office(['payments.view', 'invoices.view']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let keys = 0
const call = (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `w2b21-pay-${++keys}-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const insertSql = (table: string, row: Record<string, unknown>): [string, string] => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return [`INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row)]
}

/** An issued TD01 of SEED-SO-0002, written as the issuing command writes it (the …_money_guards accept it). */
async function issuedInvoiceOfOrder(net: number): Promise<string> {
  const invoiceId = randomUUID()
  const vat = Math.round((net * 22) / 100)
  const number = `T-W2B21-${invoiceId.slice(0, 6)}`
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.actor }, (client) =>
    client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(...insertSql('Invoice', { id: invoiceId, companyId: A.company, buyerPartyId: A.P1, docType: 'TD01', priceBasis: 'NET', billTo: BILL_TO, netTotal: net, vatTotal: vat, grossTotal: net + vat, vatSummary: [{ rate: '22.00', nature: null, taxable: net, vat, rounding: 0 }], salesOrderId: A.SO2 }))
      await tx.$executeRawUnsafe(...insertSql('InvoiceLine', { id: randomUUID(), invoiceId, buyerPartyId: A.P1, seq: 1, kind: 'GOODS', description: 'Test jacket', quantity: '1', unitPrice: `${net / 100}`, netAmount: net, vatRatePct: '22.00' }))
      await tx.$executeRawUnsafe(
        ...insertSql('NumberAllocation', { id: randomUUID(), companyId: A.company, seriesId: receivables.money.invoiceSeriesId, kind: 'INVOICE', value: 400_000 + ++keys, formatted: number, documentDate: '2026-11-15', recordType: 'Invoice', recordId: invoiceId, allocatedAt: new Date().toISOString(), allocatedById: A.actor, requestId: `test-${invoiceId.slice(0, 8)}` }),
      )
      await tx.$executeRawUnsafe(
        `UPDATE "Invoice" SET status = 'ISSUED', "numberSeriesId" = $2::uuid, number = $3, year = 2026, "issueDate" = '2026-11-15'::date, "issuedAt" = now(), "issuedById" = $4::uuid, "partyId" = "buyerPartyId", seller = $5::jsonb WHERE id = $1::uuid`,
        invoiceId,
        receivables.money.invoiceSeriesId,
        number,
        A.actor,
        JSON.stringify(SELLER),
      )
    }),
  )
  return invoiceId
}

beforeAll(async () => {
  h = await startHarness('payments_followups')
  await seedCore({ db: h.database, namespace: NS })
  receivables = await seedReceivables({ db: h.database, namespace: NS })
  await seedAccounting({ db: h.database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('a deposit paid without a deposit invoice, carried onto its order’s invoice (Z8:01)', () => {
  const request = randomUUID()
  let paymentId = ''
  let invoiceId = ''

  it('the deposit is paid; before the order’s invoice exists nothing can be carried, and a reversal is refused in words', async () => {
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 30000, $6, 'NONE', 'test.deposit.EU_B2B_VIES')`, [request, A.tenant, A.company, A.P1, A.SO2, TODAY])
    const { payment } = await ok('finance', 'POST', '/payments', { companyId: A.company, partyId: A.P1, amount: 30000, receivedOn: TODAY, externalRef: 'TRN-W2B21-DEPOSIT', allocations: [{ depositRequestId: request }] }, 201)
    paymentId = payment.id
    expect((await admin(`SELECT status FROM "DepositRequest" WHERE id = $1`, [request]))[0]!.status).toBe('PAID')
    // B-W2b-F55: the worker's step, run on this typed payment's payment.allocated event, makes no TD02: the request issues none (NONE).
    const [allocated] = await admin<{ id: string; source: string; payload: Json }>(`SELECT id, source, payload FROM "OutboxEvent" WHERE type = 'payment.allocated' AND payload->>'paymentId' = $1`, [paymentId])
    expect(allocated).toMatchObject({ source: 'payments.record', payload: { allocationId: payment.allocations[0].id, target: 'DEPOSIT_REQUEST', targetId: request } })
    const system = () => callerFor(h.database, systemContext(A.tenant, newId()))
    await allocatedDepositInvoiceHandler().handle({ eventId: allocated!.id, type: 'payment.allocated', version: 1, tenantId: A.tenant, companyId: A.company, source: allocated!.source, payload: allocated!.payload } as never, { caller: system(), attempt: 1 } as never)
    expect(await afterDepositAllocation(system(), { ...(allocated!.payload as { paymentId: string; allocationId: string; target: string; targetId: string }), placedBy: allocated!.source }, newId())).toBe('not_required')
    expect(await admin(`SELECT id FROM "Invoice" WHERE "depositRequestId" = $1`, [request])).toEqual([])
    const early = await refused('finance', 'POST', `/payments/deposit-requests/${request}/carry`, {}, 409)
    expect(early.message).toContain('has no issued invoice (TD01 or TD24) open yet')
    // B-W2b-GB02 (G088): the preview says the same, as a normal state of a read (200), and writes nothing.
    const preview = await ok('finance', 'GET', `/payments/deposit-requests/${request}/carry`)
    expect(preview).toMatchObject({ depositRequestId: request, orderId: A.SO2, problem: expect.stringContaining('has no issued invoice (TD01 or TD24) open yet'), amount: 0, steps: [], invoices: [] })
    const reversal = await refused('finance', 'POST', `/payments/${paymentId}/allocations/${payment.allocations[0].id}/reverse`, { note: 'Try' }, 409)
    expect(reversal.message).toContain('carry it onto the order')
  })

  it('the open items name the deposit waiting for the invoice; the ladder holds the invoice', async () => {
    invoiceId = await issuedInvoiceOfOrder(100_000)
    const { items } = await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)
    const row = items.find((item: Json) => item.id === invoiceId)
    expect(row).toMatchObject({ openAmount: 122_000, noInvoiceDepositAmount: 30_000, depositToCarry: [{ depositRequestId: request, amount: 30_000 }], carriedDepositAmount: 0 })
    const held = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.actor }, (client) => openInvoices(client, { companyId: A.company, partyId: A.P1, asOf: '2026-12-31' }))
    expect(held.find((invoice) => invoice.id === invoiceId)).toMatchObject({ depositToCarry: true })
  })

  it('refused onto an invoice that cannot take it, or onto another order’s invoice; without the money grain nothing moves', async () => {
    const other = await refused('finance', 'POST', `/payments/deposit-requests/${request}/carry`, { invoiceId: receivables.money.sampleInvoiceId }, 409)
    expect(other.message).toContain('not an issued invoice (TD01 or TD24) of order')
    expect((await call('viewer', 'POST', `/payments/deposit-requests/${request}/carry`, {})).statusCode).toBe(403)
  })

  it('carried in ONE command: the reversal and the carry, the invoice open for less, the request still PAID at 0', async () => {
    // B-W2b-GB02 (G088): first the preview: the same plan, nothing written.
    const preview = await ok('finance', 'GET', `/payments/deposit-requests/${request}/carry?invoiceId=${invoiceId}`)
    expect(preview).toMatchObject({ problem: null, amount: 30_000, steps: [{ paymentId, invoiceId, amount: 30_000 }], invoices: [{ id: invoiceId, openAmount: 122_000, openAfter: 92_000 }] })
    expect(await admin(`SELECT id FROM "PaymentAllocation" WHERE "paymentId" = $1`, [paymentId])).toHaveLength(1)
    const carried = await ok('finance', 'POST', `/payments/deposit-requests/${request}/carry`, { invoiceId })
    expect(carried).toMatchObject({ depositRequestId: request, orderId: A.SO2, amount: 30_000, carried: [{ paymentId, invoiceId, amount: 30_000 }], invoices: [{ id: invoiceId, openAmount: 92_000 }] })
    const rows = await admin<{ amount: number; depositRequestId: string | null; invoiceId: string | null; reversalOfId: string | null; carriedFromId: string | null }>(`SELECT amount, "depositRequestId", "invoiceId", "reversalOfId", "carriedFromId" FROM "PaymentAllocation" WHERE "paymentId" = $1 ORDER BY "createdAt", amount`, [paymentId])
    expect(rows).toHaveLength(3)
    const reversal = rows.find((row) => row.amount === -30_000)!
    expect(rows.find((row) => row.invoiceId === invoiceId)).toMatchObject({ amount: 30_000, carriedFromId: expect.any(String) })
    expect(reversal).toMatchObject({ depositRequestId: request, reversalOfId: expect.any(String) })
    expect((await admin(`SELECT status FROM "DepositRequest" WHERE id = $1`, [request]))[0]!.status).toBe('PAID')
    const { items } = await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)
    expect(items.find((item: Json) => item.id === invoiceId)).toMatchObject({ openAmount: 92_000, noInvoiceDepositAmount: null, depositToCarry: [], carriedDepositAmount: 30_000 })
    const held = await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.actor }, (client) => openInvoices(client, { companyId: A.company, partyId: A.P1, asOf: '2026-12-31' }))
    expect(held.find((invoice) => invoice.id === invoiceId)).toMatchObject({ depositToCarry: false })
    const events = await admin<{ type: string; payload: Json }>(`SELECT type, payload FROM "OutboxEvent" WHERE subject IN ($1, $2) AND type IN ('payment.deposit_carried', 'payment.allocated', 'payment.allocation_reversed') ORDER BY "occurredAt", id`, [request, paymentId])
    expect(events.map((row) => row.type)).toEqual(expect.arrayContaining(['payment.allocation_reversed', 'payment.allocated', 'payment.deposit_carried']))
    expect(events.find((row) => row.type === 'payment.deposit_carried')!.payload).toEqual({ depositRequestId: request, partyId: A.P1, orderId: A.SO2, invoiceIds: [invoiceId], allocations: 1 })
    const { payment } = await ok('finance', 'GET', `/payments/${paymentId}`)
    expect(payment.allocations.find((row: Json) => row.target === 'INVOICE')).toMatchObject({ carriedFromId: expect.any(String) })
  })

  it('twice: nothing is left to carry', async () => {
    const again = await refused('finance', 'POST', `/payments/deposit-requests/${request}/carry`, { invoiceId }, 409)
    expect(again.message).toContain('carried onto the invoice already')
  })

  it('money of the wrong customer: off the invoice first, then the payment back; the deposit is asked for again, not paid with nothing', async () => {
    const held = await refused('finance', 'POST', `/payments/${paymentId}/take-back`, { reason: 'The wrong customer' }, 409)
    expect(held.issues[0].path).toBe('refusal/CARRIED')
    const { payment } = await ok('finance', 'GET', `/payments/${paymentId}`)
    await ok('finance', 'POST', `/payments/${paymentId}/allocations/${payment.allocations.find((row: Json) => row.carriedFromId !== null).id}/reverse`, { note: 'Off the invoice first' })
    expect((await ok('finance', 'POST', `/payments/${paymentId}/take-back`, { reason: 'The wrong customer' })).payment.status).toBe('VOIDED')
    expect(await admin(`SELECT status::text AS status, "paidAt" FROM "DepositRequest" WHERE id = $1`, [request])).toEqual([{ status: 'OPEN', paidAt: null }])
  })

  // ---- B-W2b-GB02 (G088; B-W2b-21's gap "no auto-carry"): the system carries it when the order's invoice is issued, only
  // while the company's switch is on.
  it('carried by the system when the order’s invoice is issued, only while the switch is on', async () => {
    const second = randomUUID()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 20000, $6, 'NONE', 'test.deposit.EU_B2B_VIES')`, [second, A.tenant, A.company, A.P1, A.SO2, TODAY])
    const { payment } = await ok('finance', 'POST', '/payments', { companyId: A.company, partyId: A.P1, amount: 20000, receivedOn: TODAY, externalRef: 'TRN-GB02-AUTOCARRY', allocations: [{ depositRequestId: second }] }, 201)
    const issued = await issuedInvoiceOfOrder(50_000)
    const system = () => callerFor(h.database, systemContext(A.tenant, newId()))
    const event = { eventId: newId(), type: 'invoice.issued', version: 1, tenantId: A.tenant, companyId: A.company, payload: { invoiceId: issued } } as never
    const onInvoice = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "PaymentAllocation" WHERE "paymentId" = $1 AND "invoiceId" IS NOT NULL`, [payment.id]))[0]!.n
    // Off (the default): nothing moves.
    await autoCarryHandler().handle(event, { caller: system(), attempt: 1 } as never)
    expect(await onInvoice()).toBe(0)
    // On: carried onto the oldest invoice of the order that takes it whole, as a person's carry.
    const switched = await admin(`UPDATE "ReceivablesSettings" SET "depositAutoCarryOn" = true WHERE "tenantId" = $1 AND ("companyId" = $2 OR "companyId" IS NULL) RETURNING id`, [A.tenant, A.company])
    if (switched.length === 0) await admin(`INSERT INTO "ReceivablesSettings" (id, "tenantId", "companyId", "depositAutoCarryOn") VALUES ($1, $2, $1, true)`, [A.company, A.tenant])
    await autoCarryHandler().handle(event, { caller: system(), attempt: 1 } as never)
    expect(await onInvoice()).toBe(1)
    expect(await admin(`SELECT action FROM "AuditLog" WHERE action = 'payments.carryDeposit' AND after->>'depositRequestId' = $1`, [second])).toHaveLength(1)
    // A repeat finds nothing left to carry.
    await autoCarryHandler().handle(event, { caller: system(), attempt: 1 } as never)
    expect(await onInvoice()).toBe(1)
    await admin(`UPDATE "ReceivablesSettings" SET "depositAutoCarryOn" = false WHERE "tenantId" = $1`, [A.tenant])
  })
  // ---- end B-W2b-GB02
})

describe('refunds carry a reason (Z8:02)', () => {
  it('the source’s reason by default, a person’s while DUE, fixed once PAID', async () => {
    const { refund } = await ok('finance', 'POST', '/payments/refunds', { paymentId: receivables.overpaymentId, amount: 1_000 }, 201)
    expect(refund).toMatchObject({ status: 'DUE', reasonCode: 'OVERPAYMENT', reasonWords: { en: 'Paid too much' } })
    const changed = await ok('finance', 'PATCH', `/payments/refunds/${refund.id}`, { version: refund.version, reasonCode: 'OTHER' })
    expect(changed.refund).toMatchObject({ reasonCode: 'OTHER' })
    const paid = await ok('finance', 'POST', `/payments/refunds/${refund.id}/paid`, { version: changed.refund.version, paidOn: TODAY, externalRef: 'OUT-W2B21-1' })
    expect(paid.refund).toMatchObject({ status: 'PAID', reasonCode: 'OTHER' })
    const frozen = await refused('finance', 'PATCH', `/payments/refunds/${refund.id}`, { version: paid.refund.version, reasonCode: 'RETURN' }, 409)
    expect(frozen.message).toContain('what was paid never changes')
    const said = await ok('finance', 'POST', '/payments/refunds', { paymentId: receivables.overpaymentId, amount: 500, reasonCode: 'PRICE_ADJUSTMENT' }, 201)
    expect(said.refund.reasonCode).toBe('PRICE_ADJUSTMENT')
  })
})

describe('a HARD-locked month answers 409 in words on payments (Z8:10)', () => {
  it('a payment dated in closed September is refused in words, never a 500', async () => {
    const answer = await call('finance', 'POST', '/payments', { companyId: A.company, partyId: A.P1, amount: 1_000, receivedOn: '2026-09-15', externalRef: 'CRO-W2B21-HARD' })
    expect(answer.statusCode, answer.body).toBe(409)
    expect(answer.json().error.message).toMatch(/closed for good/)
  })
})

describe('the days a person reads are Rome days, not UTC days (B-W2b-F35)', () => {
  // 23:30 UTC on 12 November is 00:30 on 13 November in Rome: for that hour the UTC day and the business day differ.
  const AFTER_MIDNIGHT_IN_ROME = new Date('2026-11-12T23:30:00.000Z')
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a bank reference recorded at 00:30 in Rome is refused later as recorded on that Rome day', async () => {
    // The command's "now" is `Date`, pinned here.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(AFTER_MIDNIGHT_IN_ROME)
    const { payment } = await ok('finance', 'POST', '/payments', { companyId: A.company, partyId: A.P1, amount: 1_000, receivedOn: '2026-11-12', externalRef: 'TRN-W2BF35-ROME' }, 201)
    expect(payment.createdAt).toBe('2026-11-12T23:30:00.000Z')
    vi.useRealTimers()
    const twice = await refused('finance', 'POST', '/payments', { companyId: A.company, partyId: A.P1, amount: 1_000, receivedOn: '2026-11-12', externalRef: 'TRN-W2BF35-ROME' }, 409)
    expect(twice.message).toBe(`This bank reference was recorded on 2026-11-13 (payment ${payment.id}, received 2026-11-12): a transfer is counted once.`)
  })

  it('a deposit request made at 00:30 in Rome is an open item of that Rome day', async () => {
    // Its createdAt as a command at that clock writes it; its due date is a DATE column, read as it is.
    const request = randomUUID()
    await admin(`INSERT INTO "DepositRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, currency, amount, "dueDate", "fiscalDocument", "fiscalRule", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'ACCONTO', 'EUR', 20000, '2026-11-20', 'NONE', 'test.deposit.EU_B2B_VIES', $6, $6)`, [request, A.tenant, A.company, A.P1, A.SO2, AFTER_MIDNIGHT_IN_ROME])
    const { items } = await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)
    expect(items.find((item: Json) => item.id === request)).toMatchObject({ target: 'DEPOSIT_REQUEST', date: '2026-11-13', dueDate: '2026-11-20' })
  })
})
