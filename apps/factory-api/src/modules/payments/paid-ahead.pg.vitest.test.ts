import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedBank, type BankSeed } from '../../../../../packages/factory-db/seed/bank'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedReceivables } from '../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'

/**
 * Money that came in for an order nobody asked a deposit for, on the local stack through the app's real routes (a throwaway PostgreSQL 17, the
 * factory-db seeds of one tenant): the order offers itself, the money becomes its deposit in one press, and taken back nobody asks for it. Every name
 * and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payments/paid-ahead`.
 */

let h: Harness
let app: FastifyInstance
let bank: BankSeed

const NS = 'money-paid-ahead'
const id = (name: string) => seedUuid(NS, name)
const A = { tenant: id('tenant'), company: id('company:A'), P1: id('party:P1'), P2: id('party:P2') }
const TODAY = businessDate(new Date())
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const FINANCE: Permission[] = ['payments.view', 'payments.record', 'payments.void', 'invoices.view', 'orders.view', 'orders.moneyPlan', 'payments.bank.view', 'payments.bank.import', 'payments.bank.match', 'files.upload', 'files.read', 'money.price']
const SESSIONS: Record<string, SessionContext> = {
  finance: office(FINANCE),
  /** Writes money down, and may not change what an order asks. */
  clerk: office(FINANCE.filter((permission) => permission !== 'orders.moneyPlan')),
  /** Every right, over another customer alone. */
  other: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: FINANCE, companies: 'all', sites: 'all', parties: [A.P2] }] },
}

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
const papers = async (session = 'finance') => ok(session, 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)
const offered = async (session?: string): Promise<Json | undefined> => ((await papers(session)).orders as Json[]).find((order) => order.id === orderId)
/** The order as it stands: what it asks, step by step, and whether production waits for a deposit. */
const plan = async () => (await admin<{ kind: string; status: string; amount: number }>(`SELECT kind::text AS kind, status::text AS status, amount FROM "SalesOrderMilestone" WHERE "orderId" = $1 AND status <> 'CANCELLED' ORDER BY seq`, [orderId])).map((step) => `${step.kind} ${step.status} ${step.amount}`)
const requests = async () => (await admin<{ status: string; amount: number }>(`SELECT status::text AS status, amount FROM "DepositRequest" WHERE "orderId" = $1 ORDER BY "createdAt", id`, [orderId])).map((row) => `${row.status} ${row.amount}`)
let orderId = ''
let gross = 0
const money = (over: Json = {}) => ({ companyId: A.company, partyId: A.P1, amount: 30_000, receivedOn: TODAY, method: 'CASH', notTheSame: true, ...over })
const takeBack = async (payment: Json) => ok('finance', 'POST', `/payments/${payment.id}/take-back`, { reason: 'Made-up: not this one' })

beforeAll(async () => {
  h = await startHarness('money_paid_ahead')
  await seedCore({ db: h.database, namespace: NS })
  await seedReceivables({ db: h.database, namespace: NS })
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

describe('money paid ahead for an order that asked for no deposit', () => {
  beforeAll(async () => {
    // An order nobody asked a deposit for and nothing was invoiced of: it has no steps, all of it falls due with its invoice.
    const [order] = await admin<{ id: string; gross: number }>(`SELECT o.id, o."grossAmount" AS gross FROM "SalesOrder" o WHERE o."partyId" = $1 AND o."companyId" = $2 AND NOT o."depositRequired" AND NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."salesOrderId" = o.id)`, [A.P1, A.company])
    orderId = order!.id
    gross = order!.gross
  })

  it('the order offers itself, and only what can take it: not one with a deposit or an invoice, and to nobody who may not change what an order asks', async () => {
    expect(await offered()).toMatchObject({ currency: 'EUR', upTo: gross })
    expect((await papers()).orders).toHaveLength(1)
    expect((await papers('clerk')).orders).toEqual([])
    expect((await papers()).items.filter((item: Json) => item.orderId === orderId)).toEqual([])
  })

  it('one press: the money is written down, asked and paid as the deposit of the order, and the rest stays with the invoice', async () => {
    const { payment } = await ok('finance', 'POST', '/payments', money({ forOrder: { orderId, amount: 30_000 } }), 201)
    expect(payment).toMatchObject({ amount: 30_000, status: 'RECEIVED' })
    expect(payment.placedOn).toMatchObject([{ target: 'DEPOSIT_REQUEST', amount: 30_000 }])
    expect([await plan(), await requests()]).toEqual([['DEPOSIT PAID 30000', `ON_INVOICE OPEN ${gross - 30_000}`], ['PAID 30000']])
    // It has its deposit now: it offers itself no more, and a second one is refused in words, with nothing written.
    expect(await offered()).toBeUndefined()
    const before = (await admin('SELECT id FROM "Payment"')).length
    expect((await refused('finance', '/payments', money({ amount: 5_000, forOrder: { orderId, amount: 5_000 } }), 409)).issues[0].path).toBe('refusal/ORDER_TAKES_NONE')
    expect((await admin('SELECT id FROM "Payment"')).length).toBe(before)

    // Taken back, nobody asks for it: the order stands as before.
    expect(await takeBack(payment)).toMatchObject({ payment: { status: 'VOIDED' } })
    expect([await plan(), await requests(), (await offered())?.upTo]).toEqual([[`ON_INVOICE OPEN ${gross}`], ['CANCELLED 30000'], gross])
    expect((await papers()).items.filter((item: Json) => item.orderId === orderId)).toEqual([])
  })

  it('all of it paid ahead: the deposit is everything the order asks; taken back, the invoice asks everything again', async () => {
    const { payment } = await ok('finance', 'POST', '/payments', money({ amount: gross, forOrder: { orderId, amount: gross } }), 201)
    expect(await plan()).toEqual([`DEPOSIT PAID ${gross}`])
    await takeBack(payment)
    expect([await plan(), (await offered())?.upTo]).toEqual([[`ON_INVOICE OPEN ${gross}`], gross])
  })

  it('more than the order asks, another customer’s order, an order of nobody: refused, and no money is written', async () => {
    const before = (await admin('SELECT id FROM "Payment"')).length
    expect((await refused('finance', '/payments', money({ amount: gross + 100, forOrder: { orderId, amount: gross + 100 } }), 409)).issues[0].path).toBe('refusal/ORDER_TAKES_NONE')
    expect((await refused('clerk', '/payments', money({ forOrder: { orderId, amount: 30_000 } }), 404)).code).toBe('not_found')
    expect((await refused('other', '/payments', money({ partyId: A.P2, forOrder: { orderId, amount: 30_000 } }), 404)).code).toBe('not_found')
    expect((await refused('finance', '/payments', money({ forOrder: { orderId: newId(), amount: 30_000 } }), 404)).code).toBe('not_found')
    // More for the order than came in.
    await refused('finance', '/payments', money({ amount: 1_000, forOrder: { orderId, amount: 2_000 } }), 409)
    expect([(await admin('SELECT id FROM "Payment"')).length, await requests()]).toEqual([before, ['CANCELLED 30000', `CANCELLED ${gross}`]])
  })

  it('money for an invoice and for the order in one: each gets its part, and one way back for both', async () => {
    const invoice = (await papers()).items.find((item: Json) => item.target === 'INVOICE' && item.openAmount > 1_000)
    const { payment } = await ok('finance', 'POST', '/payments', money({ amount: 21_000, allocations: [{ invoiceId: invoice.id, amount: 1_000 }], forOrder: { orderId, amount: 20_000 } }), 201)
    expect(payment.placedOn.map((place: Json) => [place.target, place.amount]).sort()).toEqual([['DEPOSIT_REQUEST', 20_000], ['INVOICE', 1_000]])
    await takeBack(payment)
    const after = (await papers()).items.find((item: Json) => item.id === invoice.id)
    expect([after.openAmount, await plan(), (await offered())?.upTo]).toEqual([invoice.openAmount, [`ON_INVOICE OPEN ${gross}`], gross])
  })

  it('two people at once, for one order: one deposit, and the other is told so; nobody reads "busy"', async () => {
    for (let round = 0; round < 8; round += 1) {
      const answers = await Promise.all([1, 2].map((part) => call('finance', 'POST', '/payments', money({ amount: 1_000 * part + round, forOrder: { orderId, amount: 1_000 * part + round } }))))
      expect(answers.map((answer) => answer.statusCode).sort(), answers.map((answer) => answer.body).join()).toEqual([201, 409])
      const went = answers.find((answer) => answer.statusCode === 201)!.json().payment
      expect((await plan())[0]).toBe(`DEPOSIT PAID ${went.amount}`)
      await takeBack(went)
      expect(await plan()).toEqual([`ON_INVOICE OPEN ${gross}`])
    }
  }, 60_000)

  it('a plan somebody changed since stays as they left it: the money goes back, and what they ask stays asked', async () => {
    const { payment } = await ok('finance', 'POST', '/payments', money({ forOrder: { orderId, amount: 30_000 } }), 201)
    await admin(`UPDATE "SalesOrderMilestone" SET status = 'CANCELLED', "statusNote" = 'Made-up: changed by hand' WHERE "orderId" = $1 AND kind = 'ON_INVOICE' AND status = 'OPEN'`, [orderId])
    await takeBack(payment)
    expect([await plan(), (await requests()).at(-1)]).toEqual([['DEPOSIT OPEN 30000'], 'OPEN 30000'])
    expect((await papers()).items.filter((item: Json) => item.orderId === orderId)).toMatchObject([{ target: 'DEPOSIT_REQUEST', openAmount: 30_000 }])
  })
})

describe('a line of the bank for an order nobody asked a deposit for', () => {
  let serial = 0
  /** The bank's file with one movement in; answers its line, read again whenever it is asked. */
  const cameIn = async (cents: number, words: string) => {
    const reference = `T-AHEAD-${++serial}`
    const day = `${TODAY.slice(8, 10)}/${TODAY.slice(5, 7)}/${TODAY.slice(0, 4)}`
    const body = Buffer.from(['Data contabile;Data valuta;Importo;Causale;Ordinante;IBAN ordinante;Riferimento banca', `${day};${day};${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')};${words};Made-up payer;;${reference}`].join('\n'), 'utf8')
    const announced = await ok('finance', 'POST', '/payments/bank/statements/uploads', { companyId: A.company, originalName: `${reference}.csv`, sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
    expect((await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })).statusCode).toBe(200)
    await ok('finance', 'POST', `/files/${announced.file.id}/complete`)
    await ok('finance', 'POST', '/payments/bank/statements', { fileId: announced.file.id, bankAccountId: bank.bankAccountIds.companyA }, 201)
    const [line] = await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE "bankReference" = $1', [reference])
    return { id: line!.id, reference, read: async (session = 'finance') => (await ok(session, 'GET', `/payments/bank/lines/${line!.id}`)).line as Json }
  }
  let orderNumber = ''

  beforeAll(async () => {
    // The plan somebody left as they wanted it (the last case) is over: the order stands with nothing asked again.
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM "SalesOrderMilestone" WHERE "orderId" = '${orderId}'; UPDATE "DepositRequest" SET status = 'CANCELLED', "statusNote" = 'Made-up: over' WHERE "orderId" = '${orderId}'; COMMIT`)
    orderNumber = (await admin<{ number: string }>('SELECT number FROM "SalesOrder" WHERE id = $1', [orderId]))[0]!.number
  })

  it('its words name the order: the line says so, to who may do it', async () => {
    const line = await cameIn(30_000, `Acconto ordine ${orderNumber}`)
    expect((await line.read()).paidAhead).toMatchObject({ orderId, number: orderNumber, partyId: A.P1 })
    expect((await line.read('clerk')).paidAhead).toBeNull()
    // More than the order asks, and words that name nothing: no offer.
    expect((await (await cameIn(gross + 1, `Acconto ordine ${orderNumber}`)).read()).paidAhead).toBeNull()
    expect((await (await cameIn(30_100, 'Acconto')).read()).paidAhead).toBeNull()

    const said = await ok('finance', 'POST', `/payments/bank/lines/${line.id}/match`, { partyId: A.P1, forOrder: { orderId, amount: 30_000 } }, 201)
    expect(said).toMatchObject({ recorded: true, paymentId: expect.any(String) })
    expect([await plan(), (await requests()).at(-1)]).toEqual([['DEPOSIT PAID 30000', `ON_INVOICE OPEN ${gross - 30_000}`], 'PAID 30000'])
    const after = await line.read()
    expect([after.state, after.paidAhead, after.accepted.items.length]).toEqual(['MATCHED', null, 1])

    // Taken back in Bank: the line is to match again and names the order again, and nobody asks for a deposit.
    await ok('finance', 'POST', `/payments/bank/matches/${after.accepted.id}/reverse`, { version: after.accepted.version, reason: 'Made-up: not this one' })
    expect([await plan(), (await requests()).at(-1), (await line.read()).paidAhead?.orderId]).toEqual([[`ON_INVOICE OPEN ${gross}`], 'CANCELLED 30000', orderId])
  })

  it('by whichever of the three doors it goes back, in Money, in Bank or on the order, the order stands as if it had never come', async () => {
    const stands = async () => [
      await plan(),
      (await offered())?.upTo,
      (await papers()).items.filter((item: Json) => item.orderId === orderId),
      await admin('SELECT "depositRequired", status::text AS status FROM "SalesOrder" WHERE id = $1', [orderId]),
      await admin(`SELECT count(*)::int AS open FROM "DepositRequest" WHERE "orderId" = $1 AND status IN ('OPEN', 'PAID')`, [orderId]),
    ]
    const before = await stands()
    const requestOf = async (paymentId: string) => (await admin<{ id: string }>('SELECT "depositRequestId" AS id FROM "PaymentAllocation" WHERE "paymentId" = $1 AND "depositRequestId" IS NOT NULL LIMIT 1', [paymentId]))[0]!.id
    const undo = async (paymentId: string) => ok('finance', 'POST', `/payments/${paymentId}/undo`, { depositRequestId: await requestOf(paymentId), reason: 'Made-up: not this one' })
    const byHand = async () => (await ok('finance', 'POST', '/payments', money({ forOrder: { orderId, amount: 30_000 } }), 201)).payment.id as string
    const doors: Record<string, () => Promise<unknown>> = {
      money: async () => takeBack({ id: await byHand() }),
      order: async () => undo(await byHand()),
      bank: async () => {
        const line = await cameIn(30_000, `Deposit ${orderNumber}`)
        await ok('finance', 'POST', `/payments/bank/lines/${line.id}/match`, { partyId: A.P1, forOrder: { orderId, amount: 30_000 } }, 201)
        const { accepted } = await line.read()
        await ok('finance', 'POST', `/payments/bank/matches/${accepted.id}/reverse`, { version: accepted.version, reason: 'Made-up: not this one' })
      },
    }
    for (const [door, back] of Object.entries(doors)) {
      await back()
      expect(await stands(), door).toEqual(before)
    }
    // Money for an invoice and for the order in one: on the order its own part goes back, the invoice keeps the other.
    const invoice = (await papers()).items.find((item: Json) => item.target === 'INVOICE' && item.openAmount > 1_000)
    const { payment } = await ok('finance', 'POST', '/payments', money({ amount: 21_000, allocations: [{ invoiceId: invoice.id, amount: 1_000 }], forOrder: { orderId, amount: 20_000 } }), 201)
    expect((await undo(payment.id)).payment).toMatchObject({ status: 'RECEIVED' })
    const kept = await admin<{ sum: number }>('SELECT sum(amount)::int AS sum FROM "PaymentAllocation" WHERE "paymentId" = $1', [payment.id])
    expect([await plan(), (await offered())?.upTo, kept[0]!.sum]).toEqual([before[0], before[1], 1_000])
    await takeBack(payment)
    expect(await stands()).toEqual(before)
  })

  it('from Money it goes the same way back; the clerk is told no; money out is no deposit', async () => {
    const line = await cameIn(12_345, `Deposit ${orderNumber}`)
    const said = await ok('finance', 'POST', `/payments/bank/lines/${line.id}/match`, { partyId: A.P1, forOrder: { orderId, amount: 12_345 } }, 201)
    await takeBack({ id: said.paymentId })
    expect([await plan(), (await line.read()).state]).toEqual([[`ON_INVOICE OPEN ${gross}`], 'TO_MATCH'])
    expect((await refused('clerk', `/payments/bank/lines/${line.id}/match`, { partyId: A.P1, forOrder: { orderId, amount: 12_345 } }, 404)).code).toBe('not_found')
    const [out] = await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE amount < 0 AND "companyId" = $1 LIMIT 1', [A.company])
    await refused('finance', `/payments/bank/lines/${out!.id}/match`, { partyId: A.P1, forOrder: { orderId, amount: 1_000 } }, 400)
  })
})
