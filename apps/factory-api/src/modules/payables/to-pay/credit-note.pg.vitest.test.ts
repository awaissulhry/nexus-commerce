import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAccounting, type AccountingSeed } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedInventory } from '../../../../../../packages/factory-db/seed/inventory'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * A supplier's credit note is never "paid": said so by mistake it came off nothing any more, and we paid too much without a word. Every door that
 * says "paid" refuses it; the one other end it has is said by its own word (the supplier sent the money back); what was marked by mistake goes back;
 * and an invoice says itself what goes to the bank, its credit notes taken off. Real people in a throwaway PostgreSQL 17 database, copies of the
 * seeded invoice; every name and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payables/to-pay/credit-note`.
 */

let h: Harness
let app: FastifyInstance
let accounting: AccountingSeed
type Json = Record<string, any>
const ns = 'payables-credit'
const tenantId = seedUuid(ns, 'tenant')
const SESSIONS: Record<string, SessionContext> = {}
const people: Record<string, string> = {}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const FINANCE: Permission[] = ['purchasing.view', 'purchasing.claims.manage', 'payables.view', 'payables.manage', 'payables.differences.accept', 'payables.approve', 'payables.pay', 'money.cost', HOME_VIEW]

async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `credit-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

beforeAll(async () => {
  h = await startHarness('payables_credit')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedInventory({ db: h.database, namespace: ns })
  accounting = await seedAccounting({ db: h.database, namespace: ns })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  for (const [who, role] of [['franco', 'finance'], ['lucia', 'finance'], ['olga', 'owner'], ['sara', 'sales']] as const) {
    const user = await addUser(h, { id: tenantId, slug: ns, companies: [] }, { email: `${who}.demo@credit.example.com`, role })
    people[who] = user.id
    SESSIONS[who] = { audience: 'office', tenantId, actorId: user.id, grants: [{ permissions: who === 'sara' ? ['payables.view', HOME_VIEW] : FINANCE, companies: 'all', sites: 'all', parties: 'all' }] }
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const free = async (table: string, sql: string, values: unknown[]) => {
  await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
  await admin(sql, values)
  await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
}
const TODAY = new Date().toISOString().slice(0, 10)
/** The invoice asks 932.32, and the supplier's credit note takes 282.80 off it: 649.52 goes to the bank. */
const BILL = 93_232
const CREDIT = 28_280
let bill = ''
let credit = ''
const copy = async (number: string, kind: 'INVOICE' | 'CREDIT_NOTE', gross: number, over: Json = {}): Promise<string> => {
  const id = newId()
  await free('SupplierInvoice', `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', $3::text, 'sdiIdentifier', $3::text, 'kind', $4::text, 'status', 'APPROVED', 'matchStatus', 'MATCHED', 'approvedAt', now(), 'approvedById', $5::text, 'withholdingAmount', NULL, 'grossTotal', $6::int, 'netTotal', $7::int, 'vatTotal', $6::int - $7::int) || $8::jsonb)).* FROM "SupplierInvoice" i WHERE i.id = $1`, [accounting.supplierInvoiceId, id, number, kind, people.lucia, gross, Math.round(gross / 1.22), JSON.stringify(over)])
  return id
}
const version = async (id: string) => (await admin<{ version: number }>('SELECT version FROM "SupplierInvoice" WHERE id = $1', [id]))[0]!.version
const stands = async (id: string) => (await admin<Json>(`SELECT status::text AS status, "paidOn"::text AS day FROM "SupplierInvoice" WHERE id = $1`, [id]))[0]!
const row = async () => (await ok('franco', 'GET', '/payables/to-pay')).rows.find((entry: Json) => entry.id === bill) as Json
const read = async (id: string, who = 'franco') => (await ok(who, 'GET', `/payables/invoices/${id}`)).invoice as Json
const payOne = async (id: string, over: Json = {}, status = 200) => ok('franco', 'POST', `/payables/invoices/${id}/pay`, { version: await version(id), paidOn: TODAY, paymentRef: 'T-CRO-1', ...over }, status)
const payMany = async (ids: string[], over: Json = {}) => (await ok('franco', 'POST', '/payables/invoices/pay', { items: await Promise.all(ids.map(async (id) => ({ id, version: await version(id) }))), paidOn: TODAY, bankOther: true, ...over })).results as Json[]
const back = async (id: string) => (await ok('franco', 'POST', '/payables/invoices/take-back', { items: [{ id, version: await version(id) }], reason: 'Made-up: it was not paid' })).results[0] as Json

/**
 * Two presses at once, in this order: the row of the invoice is held until both stand and wait for it, as every press on it or on its credit note does.
 * So nobody overtakes: the one that came first is through first.
 */
async function oneAfterTheOther<A, B>(heldId: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  const waiting = async (count: number) => {
    for (let look = 0; look < 200 && (await admin<{ n: number }>('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted'))[0]!.n < count; look += 1) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  await admin('BEGIN')
  let both: [Promise<A>, Promise<B>]
  try {
    await admin('SELECT id FROM "SupplierInvoice" WHERE id = $1 FOR UPDATE', [heldId])
    const early = first()
    await waiting(1)
    both = [early, second()]
    await waiting(2)
  } finally {
    await admin('COMMIT')
  }
  return Promise.all(both)
}

describe('a supplier’s credit note', () => {
  it('comes off its invoice, and the invoice says itself what goes to the bank', async () => {
    bill = await copy('T-0498', 'INVOICE', BILL)
    credit = await copy('T-NC-0033', 'CREDIT_NOTE', CREDIT, { creditOfId: bill })
    expect(await row()).toMatchObject({ amount: BILL, transfer: BILL - CREDIT, creditNotes: [{ id: credit, amount: CREDIT, hasYes: true }] })
    expect(await read(bill)).toMatchObject({ transfer: BILL - CREDIT, settled: null, credits: [{ id: credit, amount: CREDIT }] })
    expect(await read(credit)).toMatchObject({ transfer: null, settled: null, actions: { pay: expect.stringMatching(/comes off what we pay/) } })
    // Who sees no costs reads no sum here either.
    const plain = await read(bill, 'sara')
    expect(['transfer' in plain, 'amount' in plain.credits[0]]).toEqual([false, false])
  })

  it('is never paid: not on its page, not among several, not with a bank’s line, not by the API; and nothing of the sum moves', async () => {
    expect((await payOne(credit, {}, 409)).error).toMatchObject({ message: expect.stringMatching(/A credit note is not paid: it comes off what we pay/), issues: [{ path: 'refusal/CREDIT_NOTE_NOT_PAID' }] })
    expect((await payOne(credit, { whole: true, bankOther: true }, 409)).error.issues[0].path).toBe('refusal/CREDIT_NOTE_NOT_PAID')
    const other = await copy('T-0499', 'INVOICE', 10_000)
    expect(await payMany([credit, other], { whole: true })).toMatchObject([{ paid: false, refusals: [{ code: 'CREDIT_NOTE_NOT_PAID' }] }, { paid: true }])
    await ok('franco', 'POST', `/payables/invoices/${credit}/pay-from-bank`, { version: await version(credit), matchId: newId() }, 409)
    expect(await stands(credit)).toEqual({ status: 'APPROVED', day: null })
    expect((await row()).transfer).toBe(BILL - CREDIT)
    // The other word is only for a credit note.
    expect((await payOne(bill, { moneyBack: true, bankOther: true }, 409)).error.issues[0].path).toBe('refusal/NOT_A_CREDIT_NOTE')
  })

  it('one that somebody marked paid before: it says so, and one press opens it again; the sum is right again', async () => {
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'PAID', "paidOn" = $2::date, "paymentRef" = 'by mistake' WHERE id = $1`, [credit, TODAY])
    // The walker's case: the invoice asks the whole again, and nobody says why.
    expect((await row()).transfer).toBe(BILL)
    expect(await read(credit)).toMatchObject({ status: 'PAID', settled: 'ALONE' })
    expect(await back(credit)).toMatchObject({ takenBack: true })
    expect(await stands(credit)).toEqual({ status: 'APPROVED', day: null })
    expect((await row()).transfer).toBe(BILL - CREDIT)
  })

  it('the invoice said paid takes it off, and it goes back only with that payment', async () => {
    expect(await payMany([bill])).toMatchObject([{ paid: true }])
    expect(await stands(credit)).toEqual({ status: 'PAID', day: TODAY })
    expect(await read(bill)).toMatchObject({ status: 'PAID', transfer: BILL - CREDIT })
    expect(await read(credit)).toMatchObject({ settled: 'WITH_INVOICE' })
    expect(await back(credit)).toMatchObject({ takenBack: false, refusals: [{ code: 'WITH_ITS_INVOICE' }] })
    expect(await back(bill)).toMatchObject({ takenBack: true })
    expect([(await stands(bill)).status, (await stands(credit)).status, (await row()).transfer]).toEqual(['APPROVED', 'APPROVED', BILL - CREDIT])
    // The invoice’s own page records the same: 649.52, not 932.32.
    await payOne(bill, { bankOther: true })
    expect([(await read(bill)).transfer, (await stands(credit)).status]).toEqual([BILL - CREDIT, 'PAID'])
    expect(await back(bill)).toMatchObject({ takenBack: true })
  })

  it('the supplier sent the money back by bank: said by its own word, it comes off nothing any more, and that word goes back too', async () => {
    expect((await payOne(credit, { moneyBack: true })).invoice).toMatchObject({ status: 'PAID', settled: 'ALONE' })
    expect((await row()).transfer).toBe(BILL)
    expect(await back(credit)).toMatchObject({ takenBack: true })
    expect((await row()).transfer).toBe(BILL - CREDIT)
  })

  it('the invoice is paid whole and the money of the credit note comes back alone, before it or after it: the whole left the bank, and the page says so', async () => {
    for (const first of ['invoice', 'credit'] as const) {
      const invoice = await copy(`T-05${first === 'invoice' ? 10 : 11}`, 'INVOICE', BILL)
      const note = await copy(`T-NC-05${first === 'invoice' ? 10 : 11}`, 'CREDIT_NOTE', CREDIT, { creditOfId: invoice })
      const steps = [() => payOne(invoice, { whole: true, bankOther: true, paymentRef: `T-CRO-${first}` }), () => payOne(note, { moneyBack: true, paymentRef: `T-IN-${first}` })]
      for (const step of first === 'invoice' ? steps : steps.toReversed()) await step()
      expect(await read(invoice)).toMatchObject({ status: 'PAID', transfer: BILL, credits: [{ id: note, status: 'PAID', wentWith: false }] })
      expect(await read(note)).toMatchObject({ settled: 'ALONE' })
    }
  })

  it('on one day with the same words: still alone; it goes back alone, and the invoice taken back leaves it closed', async () => {
    const invoice = await copy('T-0520', 'INVOICE', BILL)
    const note = await copy('T-NC-0520', 'CREDIT_NOTE', CREDIT, { creditOfId: invoice })
    const words = { paymentRef: 'BONIFICO' }
    await payOne(note, { ...words, moneyBack: true })
    await payOne(invoice, { ...words, bankOther: true })
    expect([(await read(invoice)).transfer, (await read(note)).settled]).toEqual([BILL, 'ALONE'])
    // The list says the same as the page.
    expect(((await ok('franco', 'GET', '/payables/to-pay')).paid as Json[]).find((entry) => entry.id === invoice)).toMatchObject({ wentOut: BILL })
    // The invoice's payment was wrong: only that one goes back. The money of the credit note is here and stays here.
    expect(await back(invoice)).toMatchObject({ takenBack: true })
    expect([(await stands(invoice)).status, (await stands(note)).status, (await read(invoice)).transfer]).toEqual(['APPROVED', 'PAID', BILL])
    await payOne(invoice, { ...words, bankOther: true })
    // The money did not come after all: said alone, taken back alone.
    expect(await back(note)).toMatchObject({ takenBack: true })
    expect([(await stands(invoice)).status, (await stands(note)).status]).toEqual(['PAID', 'APPROVED'])
  })
})

describe('two presses that cross', () => {
  // An open credit note of a test before stops every payment of this supplier.
  beforeEach(async () => free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE kind = 'CREDIT_NOTE' AND status <> 'PAID'`, []))

  it('the payment of the invoice came first: its credit note went off in it, and "the money came back" is told so', async () => {
    const invoice = await copy('T-0530', 'INVOICE', BILL)
    const note = await copy('T-NC-0530', 'CREDIT_NOTE', CREDIT, { creditOfId: invoice })
    const [bill, mine] = [await version(invoice), await version(note)]
    const press = (id: string, at: number, over: Json) => app.inject({ method: 'POST', url: `/payables/invoices/${id}/pay`, headers: { 'x-test-session': 'franco', 'idempotency-key': `cross-${newId()}` }, payload: { version: at, paidOn: TODAY, paymentRef: 'T-CRO-530', ...over } })
    const [paid, alone] = await oneAfterTheOther(invoice, () => press(invoice, bill, { bankOther: true }), () => press(note, mine, { moneyBack: true, paymentRef: 'T-IN-530' }))
    expect(paid.statusCode, paid.body).toBe(200)
    expect([alone.statusCode >= 400, alone.statusCode < 500], alone.body).toEqual([true, true])
    expect(await read(invoice)).toMatchObject({ status: 'PAID', transfer: BILL - CREDIT, credits: [{ wentWith: true }] })
    expect(await read(note)).toMatchObject({ settled: 'WITH_INVOICE' })
    expect(await back(invoice)).toMatchObject({ takenBack: true })
    expect((await stands(note)).status).toBe('APPROVED')
  })

  it('"the money came back" came first: it stands alone, and the invoice is paid whole', async () => {
    const invoice = await copy('T-0531', 'INVOICE', BILL)
    const note = await copy('T-NC-0531', 'CREDIT_NOTE', CREDIT, { creditOfId: invoice })
    const [bill, mine] = [await version(invoice), await version(note)]
    const press = (id: string, at: number, over: Json) => app.inject({ method: 'POST', url: `/payables/invoices/${id}/pay`, headers: { 'x-test-session': 'franco', 'idempotency-key': `cross-${newId()}` }, payload: { version: at, paidOn: TODAY, paymentRef: 'T-CRO-531', ...over } })
    const [alone, paid] = await oneAfterTheOther(invoice, () => press(note, mine, { moneyBack: true, paymentRef: 'T-IN-531' }), () => press(invoice, bill, { bankOther: true }))
    expect([alone.statusCode, paid.statusCode], paid.body).toEqual([200, 200])
    expect(await read(invoice)).toMatchObject({ status: 'PAID', transfer: BILL })
    expect(await read(note)).toMatchObject({ settled: 'ALONE' })
  })

  it('"the money came back" and "paid" at the same moment, twenty times: the credit note counts once, in one of the two', async () => {
    for (let round = 0; round < 20; round += 1) {
      const invoice = await copy(`T-06${round + 10}`, 'INVOICE', BILL)
      const note = await copy(`T-NC-06${round + 10}`, 'CREDIT_NOTE', CREDIT, { creditOfId: invoice })
      const [a, b] = [await version(invoice), await version(note)]
      const press = (id: string, at: number, over: Json) => app.inject({ method: 'POST', url: `/payables/invoices/${id}/pay`, headers: { 'x-test-session': 'franco', 'idempotency-key': `cross-${newId()}` }, payload: { version: at, paidOn: TODAY, paymentRef: 'BONIFICO', ...over } })
      const presses = [() => press(invoice, a, { bankOther: true }), () => press(note, b, { moneyBack: true })]
      const answers = await Promise.all((round % 2 === 0 ? presses : presses.toReversed()).map((entry) => entry()))
      expect(answers.map((answer) => answer.statusCode).filter((code) => code >= 500)).toEqual([])
      const [bill, credit] = [await read(invoice), await read(note)]
      expect(credit.status).toBe('PAID')
      expect(bill.status).toBe('PAID')
      expect([bill.transfer, answers.filter((answer) => answer.statusCode === 200).length]).toEqual(credit.settled === 'ALONE' ? [BILL, 2] : [BILL - CREDIT, 1])
    }
  }, 120_000)
})
