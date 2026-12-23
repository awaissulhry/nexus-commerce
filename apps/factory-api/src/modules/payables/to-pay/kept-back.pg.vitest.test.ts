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
import { seed as seedSourcing, type SourcingSeed } from '../../../../../../packages/factory-db/seed/sourcing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { wentOutFor } from './claims'

/**
 * An invoice paid less a claim of broken goods: one claim is kept back once, whoever presses at the same moment; the supplier's credit note is settled
 * with that payment and with no other; what it gives more or less, or that none comes, is said until a person says it is settled; every step has a
 * way back. Real people in a throwaway PostgreSQL 17 database, copies of the seeded invoice and claim; every name and amount is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/payables/to-pay/kept-back`.
 */

let h: Harness
let app: FastifyInstance
let accounting: AccountingSeed
let sourcing: SourcingSeed
type Json = Record<string, any>
const ns = 'payables-kept'
const tenantId = seedUuid(ns, 'tenant')
const companyId = seedUuid(ns, 'company:A')
const SESSIONS: Record<string, SessionContext> = {}
const people: Record<string, string> = {}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const FINANCE: Permission[] = ['purchasing.view', 'purchasing.claims.manage', 'payables.view', 'payables.manage', 'payables.differences.accept', 'payables.approve', 'payables.pay', 'money.cost', HOME_VIEW]

async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `kept-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

beforeAll(async () => {
  h = await startHarness('payables_kept')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedInventory({ db: h.database, namespace: ns })
  accounting = await seedAccounting({ db: h.database, namespace: ns })
  sourcing = await seedSourcing({ db: h.database, namespace: ns })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  for (const [who, role] of [['franco', 'finance'], ['lucia', 'finance'], ['olga', 'owner'], ['sara', 'sales']] as const) {
    const user = await addUser(h, { id: tenantId, slug: ns, companies: [] }, { email: `${who}.demo@kept.example.com`, role })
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
/** 18.90 of broken goods, with 22 % VAT. */
const NET = 1_890
const GROSS = 2_306
const version = async (id: string) => (await admin<{ version: number }>('SELECT version FROM "SupplierInvoice" WHERE id = $1', [id]))[0]!.version
const row = async (id: string) => (await ok('franco', 'GET', '/payables/to-pay')).rows.find((entry: Json) => entry.id === id) as Json
const kept = async (claimId: string) => (await ok('franco', 'GET', '/payables/to-pay')).kept.find((entry: Json) => entry.claim.id === claimId) as Json | undefined
const out = (id: string): Promise<number> => h.database.withScope({ audience: 'office', tenantId, actorId: people.franco! }, async (client) => wentOutFor(client as never, (await client.supplierInvoice.findUniqueOrThrow({ where: { id } })) as never))
const stands = async (id: string) => (await admin<Json>(`SELECT status::text AS status, "paidOn"::text AS day, "creditOfId" AS of FROM "SupplierInvoice" WHERE id = $1`, [id]))[0]!
let counter = 0

/** Another invoice of the same order, with its yes. */
async function newInvoice(over: Json = {}): Promise<{ id: string; amount: number }> {
  const id = newId()
  const number = `T-INV-${++counter}`
  await free('SupplierInvoice', `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', $3::text, 'sdiIdentifier', $3::text, 'status', 'APPROVED', 'matchStatus', 'MATCHED', 'approvedAt', now(), 'approvedById', $4::text, 'withholdingAmount', NULL, 'issueDate', '2026-10-01', 'receivedOn', '2026-10-02') || $5::jsonb)).* FROM "SupplierInvoice" i WHERE i.id = $1`, [accounting.supplierInvoiceId, id, number, people.lucia, JSON.stringify(over)])
  await free('SupplierInvoiceLine', `INSERT INTO "SupplierInvoiceLine" SELECT (jsonb_populate_record(NULL::"SupplierInvoiceLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'invoiceId', $2::text))).* FROM "SupplierInvoiceLine" l WHERE l."invoiceId" = $1`, [accounting.supplierInvoiceId, id])
  return { id, amount: (await admin<{ n: number }>('SELECT "grossTotal" AS n FROM "SupplierInvoice" WHERE id = $1', [id]))[0]!.n }
}
/** Another claim about the same goods, to which the supplier said yes. */
async function newClaim(): Promise<string> {
  const id = newId()
  await free('SupplierClaim', `INSERT INTO "SupplierClaim" SELECT (jsonb_populate_record(NULL::"SupplierClaim", to_jsonb(c) || jsonb_build_object('id', $2::text, 'number', $3::text, 'status', 'ACCEPTED', 'sentAt', '2026-10-05T08:00:00Z', 'sentById', $4::text, 'supplierAnswer', 'Made up: agreed', 'answeredAt', '2026-10-06T08:00:00Z'))).* FROM "SupplierClaim" c WHERE c.id = $1`, [sourcing.claimId, id, `T-CLM-${++counter}`, people.olga])
  await free('SupplierClaimLine', `INSERT INTO "SupplierClaimLine" SELECT (jsonb_populate_record(NULL::"SupplierClaimLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'claimId', $2::text, 'discrepancyId', NULL))).* FROM "SupplierClaimLine" l WHERE l."claimId" = $1`, [sourcing.claimId, id])
  return id
}
/** The supplier's credit note. */
async function newCredit(gross: number, over: Json = {}): Promise<string> {
  const id = newId()
  const number = `T-NC-${++counter}`
  const net = Math.round(gross / 1.22)
  await free('SupplierInvoice', `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', $3::text, 'sdiIdentifier', $3::text, 'kind', 'CREDIT_NOTE', 'status', 'APPROVED', 'matchStatus', 'MATCHED', 'approvedAt', now(), 'approvedById', $4::text, 'withholdingAmount', NULL, 'issueDate', '2026-10-12', 'receivedOn', '2026-10-12', 'netTotal', $5::int, 'grossTotal', $6::int, 'vatTotal', $6::int - $5::int) || $7::jsonb)).* FROM "SupplierInvoice" i WHERE i.id = $1`, [accounting.supplierInvoiceId, id, number, people.lucia, net, gross, JSON.stringify(over)])
  return id
}
const pay = async (id: string, over: Json = {}, paidOn = TODAY, who = 'franco') => (await ok(who, 'POST', '/payables/invoices/pay', { items: [{ id, version: await version(id), ...over }], paidOn, bankOther: true })).results[0] as Json
const back = async (id: string) => (await ok('franco', 'POST', '/payables/invoices/take-back', { items: [{ id, version: await version(id) }], reason: 'Made-up: not yet' })).results[0] as Json
const settle = async (credit: string, claimId: string, status = 200) => ok('franco', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId }, status)
const done = async (claimId: string, is: boolean, status = 200) => ok('franco', 'POST', `/payables/claims/${claimId}/kept-back`, { invoiceVersion: (await kept(claimId))?.invoice.version ?? (await version((await admin<{ id: string }>(`SELECT after->>'supplierInvoiceId' AS id FROM "AuditLog" WHERE "recordId" = $1 AND action = 'payables.claimTakenOff' ORDER BY at DESC LIMIT 1`, [claimId]))[0]!.id)), done: is, ...(is ? { paidOn: TODAY } : {}) }, status)
/** Everything of the last case is out of the way of the next: no open credit note, no open claim. */
const clean = async () => {
  await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE number LIKE 'T-NC-%' AND status <> 'PAID'`, [])
  await free('SupplierClaim', `UPDATE "SupplierClaim" SET status = 'CLOSED', "closedAt" = now(), "closeNote" = 'Made up' WHERE number LIKE 'T-CLM-%' AND status <> 'CLOSED'`, [])
}
beforeEach(clean)

/**
 * `first` begins first and waits for its turn: the row of this invoice is held, as a press holds it; `then` begins later and is through before it. So the press that came
 * first has the earlier time and is the last one to be written.
 */
async function overtaken<T>(heldId: string, first: () => Promise<T>, then: () => Promise<unknown>): Promise<T> {
  await admin('BEGIN')
  await admin('SELECT id FROM "SupplierInvoice" WHERE id = $1 FOR NO KEY UPDATE', [heldId])
  const early = first()
  for (let look = 0; look < 200 && (await admin<{ n: number }>('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted'))[0]!.n === 0; look += 1) await new Promise((resolve) => setTimeout(resolve, 10))
  try {
    await then()
  } finally {
    await admin('COMMIT')
  }
  return early
}

describe('an invoice paid less a claim', () => {
  it('two people, two invoices, one claim, the same moment: it is kept back once, five times over', async () => {
    for (let round = 0; round < 5; round += 1) {
      await clean()
      const [first, second, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
      const answers = await Promise.all([pay(first.id, { lessClaims: [claim] }), pay(second.id, { lessClaims: [claim] }, TODAY, 'lucia')])
      expect(answers.map((answer) => answer.paid).sort()).toEqual([false, true])
      expect(answers.find((answer) => !answer.paid)!.refusals).toMatchObject([{ code: 'CLAIM_CHANGED' }])
      const winner = answers[0]!.paid ? first : second
      expect(await out(winner.id)).toBe(winner.amount - GROSS)
      expect(await kept(claim)).toMatchObject({ state: 'WAITS', amount: GROSS, open: GROSS, credit: null, invoice: { id: winner.id }, since: TODAY })
      expect(await row((answers[0]!.paid ? second : first).id)).toMatchObject({ claims: [] })
    }
  })

  it('the payment is taken back at the moment its credit note is settled: never a settled credit note beside an open invoice', async () => {
    for (let round = 0; round < 5; round += 1) {
      await clean()
      const [invoice, claim] = [await newInvoice(), await newClaim()]
      await pay(invoice.id, { lessClaims: [claim] })
      const credit = await newCredit(GROSS)
      const [taken, settled] = await Promise.all([back(invoice.id), app.inject({ method: 'POST', url: `/payables/invoices/${credit}/settle-claim`, headers: { 'x-test-session': 'lucia', 'idempotency-key': `race-${newId()}` }, payload: { version: await version(credit), claimId: claim } })])
      // Both, one after the other; or one of them is asked to press again. Never a 500.
      expect(settled.statusCode, settled.body).toBeLessThan(504)
      expect(settled.statusCode, settled.body).not.toBe(500)
      const [bill, note] = [await stands(invoice.id), await stands(credit)]
      expect(taken.takenBack).toBe(bill.status === 'APPROVED')
      if (bill.status === 'APPROVED') expect([note.status, await kept(claim)]).toEqual(['APPROVED', undefined])
      else expect(note.status === 'PAID' ? await kept(claim) : (await kept(claim))?.state).toBe(note.status === 'PAID' ? undefined : 'WAITS')
    }
  })

  it('while a credit note is here that names no claim, nothing is kept back: one that is open, or one that is settled and has the claim’s sum', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    expect((await row(invoice.id)).claims).toMatchObject([{ id: claim, keep: true, creditHere: null }])
    // It comes off this very invoice: with the claim kept back too, the same money would stay with us twice.
    const credit = await newCredit(GROSS, { creditOfId: invoice.id })
    expect((await row(invoice.id)).claims).toMatchObject([{ id: claim, keep: false, creditHere: { id: credit } }])
    expect(await pay(invoice.id, { lessClaims: [claim] })).toMatchObject({ paid: false, refusals: [{ code: 'CLAIM_CREDIT_HERE' }] })
    expect((await stands(invoice.id)).status).toBe('APPROVED')
    // Settled with another payment before anybody said what it was for: it may have been this claim's.
    const other = await newInvoice()
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'PAID', "paidOn" = '2026-10-20', "paymentRef" = 'made-up', "creditOfId" = $2 WHERE id = $1`, [credit, other.id])
    expect((await row(invoice.id)).claims).toMatchObject([{ keep: false, creditHere: { id: credit } }])
    // Of quite another sum: it was for something else.
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET "netTotal" = 90000, "grossTotal" = 109800, "vatTotal" = 19800 WHERE id = $1`, [credit])
    expect((await row(invoice.id)).claims).toMatchObject([{ keep: true, creditHere: null }])
    expect(await pay(invoice.id, { lessClaims: [claim] })).toMatchObject({ paid: true })
  })

  it('a page that was opened before the credit note came still has the tick: refused, whatever the sum and the day of the credit note, and nothing is settled by the way', async () => {
    for (const [gross, issueDate] of [[1_830, TODAY], [GROSS, '2026-10-01'], [109_80, '2026-10-12']] as const) {
      await clean()
      const [invoice, claim] = [await newInvoice(), await newClaim()]
      const credit = await newCredit(gross, { creditOfId: invoice.id, issueDate })
      expect(await pay(invoice.id, { lessClaims: [claim] })).toMatchObject({ paid: false, refusals: [{ code: 'CLAIM_CREDIT_HERE' }] })
      expect([(await stands(invoice.id)).status, (await stands(credit)).status, await kept(claim)]).toEqual(['APPROVED', 'APPROVED', undefined])
    }
  })

  it('the credit note that fits is settled with that payment, whether it names the claim before its yes or after; it comes off nothing else and stops nothing', async () => {
    const [invoice, next, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
    expect(await pay(invoice.id, { lessClaims: [claim] })).toMatchObject({ paid: true })
    const credit = await newCredit(GROSS, { status: 'RECEIVED', approvedAt: null, approvedById: null })
    expect(await settle(credit, claim)).toMatchObject({ invoice: { status: 'RECEIVED' } })
    expect(await kept(claim)).toMatchObject({ state: 'CREDIT_WAITS', credit: { id: credit } })
    expect(await stands(credit)).toMatchObject({ status: 'RECEIVED', of: invoice.id })
    // Another invoice is paid just like that: this credit note is not its business.
    expect((await row(next.id)).creditNotes).toEqual([])
    const elsewhere = await ok('franco', 'POST', `/payables/invoices/${credit}/names`, { version: await version(credit), creditOfId: next.id }, 409)
    expect(elsewhere.error.issues[0].path).toBe('refusal/KEPT_WITH_PAYMENT')
    // Its yes, by somebody who did not say which claim it is for. (It has its one line, of no order.)
    await free('SupplierInvoiceLine', `INSERT INTO "SupplierInvoiceLine" SELECT (jsonb_populate_record(NULL::"SupplierInvoiceLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'invoiceId', $2::text, 'purchaseOrderLineId', NULL, 'quantity', 1, 'unitPrice', $3::numeric / 100, 'netAmount', $3::int, 'discountPct', NULL))).* FROM "SupplierInvoiceLine" l WHERE l."invoiceId" = $1 ORDER BY l.seq LIMIT 1`, [accounting.supplierInvoiceId, credit, NET])
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET "matchStatus" = 'NO_PO' WHERE id = $1`, [credit])
    await ok('lucia', 'POST', `/payables/invoices/${credit}/approve`, { version: await version(credit) })
    expect(await stands(credit)).toEqual({ status: 'PAID', day: TODAY, of: invoice.id })
    expect((await ok('franco', 'GET', `/payables/invoices/${credit}`)).invoice).toMatchObject({ settled: 'WITH_INVOICE' })
    expect([await out(invoice.id), await kept(claim)]).toEqual([invoice.amount - GROSS, undefined])
    // Not alone: with its payment, or not at all.
    expect(await back(credit)).toMatchObject({ takenBack: false, refusals: [{ code: 'KEPT_WITH_PAYMENT' }] })
    expect(await back(invoice.id)).toMatchObject({ takenBack: true })
    expect(await stands(credit)).toMatchObject({ status: 'APPROVED', day: null, of: invoice.id })
    expect((await row(invoice.id)).creditNotes).toMatchObject([{ id: credit, amount: GROSS, hasYes: true }])
  })

  it('a credit note of less: the rest is said until a person says it is paid; it never comes off the next invoice; each word has its way back', async () => {
    const [invoice, next, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    const credit = await newCredit(1_830)
    // Said before the press.
    expect((await ok('franco', 'GET', `/payables/invoices/${credit}/claims`)).mayBeFor.find((entry: Json) => entry.id === claim)).toMatchObject({ kept: { invoice: expect.stringMatching(/^T-INV-/), amount: GROSS, open: 476 } })
    await settle(credit, claim)
    expect(await stands(credit)).toMatchObject({ status: 'PAID', of: invoice.id })
    expect((await row(next.id)).creditNotes).toEqual([])
    expect(await kept(claim)).toMatchObject({ state: 'REST', open: 476, amount: GROSS, credit: { id: credit } })
    expect((await ok('franco', 'GET', `/payables/invoices/${invoice.id}/claims`)).kept).toMatchObject([{ state: 'REST', open: 476 }])
    expect(await out(invoice.id)).toBe(invoice.amount - GROSS)
    expect(await done(claim, true)).toMatchObject({ done: true })
    expect([await kept(claim), await out(invoice.id)]).toEqual([undefined, invoice.amount - 1_830])
    // The payment does not go back under it.
    expect(await back(invoice.id)).toMatchObject({ takenBack: false, refusals: [{ code: 'REST_DONE' }] })
    await done(claim, false)
    expect(await kept(claim)).toMatchObject({ state: 'REST', open: 476 })
    expect(await back(invoice.id)).toMatchObject({ takenBack: true })
    expect([await kept(claim), (await stands(credit)).status]).toEqual([undefined, 'APPROVED'])
  })

  it('a credit note of more: what is theirs to give back is said', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    await settle(await newCredit(3_000), claim)
    expect(await kept(claim)).toMatchObject({ state: 'MORE', open: 694 })
    await done(claim, true)
    expect([await kept(claim), await out(invoice.id)]).toEqual([undefined, invoice.amount - 3_000])
  })

  it('no credit note comes: it waits, and once the claim ends another way it is to pay after all; paid, the claim is free again', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    expect(await kept(claim)).toMatchObject({ state: 'WAITS' })
    await free('SupplierClaim', `UPDATE "SupplierClaim" SET remedy = 'REPLACEMENT', "expectedCreditAmount" = NULL WHERE id = $1`, [claim])
    expect(await kept(claim)).toMatchObject({ state: 'NO_CREDIT', open: GROSS })
    await done(claim, true)
    expect([await kept(claim), await out(invoice.id)]).toEqual([undefined, invoice.amount])
    // The same word twice changes nothing.
    expect((await done(claim, true, 409)).error.issues[0].path).toBe('refusal/KEPT_CHANGED')
    // They give a credit after all: the claim can be kept back from the next invoice, and then the old word stays as it is.
    await free('SupplierClaim', `UPDATE "SupplierClaim" SET remedy = 'CREDIT', "expectedCreditAmount" = $2 WHERE id = $1`, [claim, NET])
    const next = await newInvoice()
    expect((await row(next.id)).claims).toMatchObject([{ id: claim, keep: true }])
    expect(await pay(next.id, { lessClaims: [claim] })).toMatchObject({ paid: true })
    expect([await out(invoice.id), await out(next.id)]).toEqual([invoice.amount, next.amount - GROSS])
  })

  it('the month of the payment is closed when the credit note comes: it is settled on its own day, or today, and it still goes back with its payment', async () => {
    const lock = async (level: 'HARD' | 'SOFT', act: () => Promise<void>) => {
      const id = newId()
      await free('PeriodLock', `INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, "lockedAt", "lockedById") VALUES ($1, $2, $3, '2026-10-01', '2026-10-31', $4::"PeriodLockLevel", now(), $5)`, [id, tenantId, companyId, level, people.olga])
      try {
        await act()
      } finally {
        await free('PeriodLock', 'DELETE FROM "PeriodLock" WHERE id = $1', [id])
      }
    }
    for (const level of ['HARD', 'SOFT'] as const) {
      await clean()
      const [invoice, claim] = [await newInvoice(), await newClaim()]
      expect(await pay(invoice.id, { lessClaims: [claim] }, '2026-10-20')).toMatchObject({ paid: true })
      const credit = await newCredit(GROSS)
      await lock(level, async () => {
        await settle(credit, claim)
      })
      // Its own day (12 October) and the payment's lie in the closed month: nothing is written into it.
      expect(await stands(credit)).toEqual({ status: 'PAID', day: TODAY, of: invoice.id })
      expect((await ok('franco', 'GET', `/payables/invoices/${credit}`)).invoice).toMatchObject({ settled: 'WITH_INVOICE' })
      expect([await out(invoice.id), await kept(claim)]).toEqual([invoice.amount - GROSS, undefined])
      expect(await back(invoice.id)).toMatchObject({ takenBack: true })
      expect(await stands(credit)).toMatchObject({ status: 'APPROVED', day: null })
    }
    // An open month, and a credit note of a later day than the payment: never settled before it was written.
    await clean()
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] }, '2026-10-20')
    const credit = await newCredit(GROSS, { issueDate: '2026-11-03', receivedOn: '2026-11-04' })
    await settle(credit, claim)
    expect(await stands(credit)).toEqual({ status: 'PAID', day: '2026-11-03', of: invoice.id })
  })

  it('a payment list with its yes counts that credit note for another invoice: it stays there, and the claim is not closed', async () => {
    const [invoice, other, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    const credit = await newCredit(GROSS, { creditOfId: other.id, approvedAt: '2026-10-13T08:00:00Z' })
    const list = newId()
    await free('PaymentProposal', `INSERT INTO "PaymentProposal" (id, "tenantId", "companyId", "weekStart", status, "approvedAt", "approvedById", "createdById") VALUES ($1, $2, $3, '2026-10-19', 'APPROVED', now(), $4, $5)`, [list, tenantId, companyId, people.lucia, people.franco])
    await free('PaymentProposalLine', `INSERT INTO "PaymentProposalLine" (id, "tenantId", "companyId", "proposalId", "partyId", "supplierInvoiceId", amount) SELECT $1, i."tenantId", i."companyId", $2, i."partyId", i.id, i."grossTotal" - $4 FROM "SupplierInvoice" i WHERE i.id = $3`, [newId(), list, other.id, GROSS])
    expect((await settle(credit, claim, 409)).error.issues[0].path).toBe('refusal/IN_PAYMENT_LIST')
    expect(await stands(credit)).toMatchObject({ status: 'APPROVED', of: other.id })
    expect((await admin<{ status: string }>('SELECT status::text AS status FROM "SupplierClaim" WHERE id = $1', [claim]))[0]!.status).toBe('ACCEPTED')
    expect(await kept(claim)).toMatchObject({ state: 'WAITS' })
  })

  it('who does not pay suppliers, or sees no costs: no word about it is theirs', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    const seen = (await ok('sara', 'GET', '/payables/to-pay')).kept.find((entry: Json) => entry.claim.id === claim) as Json
    expect([seen.state, 'amount' in seen, 'open' in seen]).toEqual(['WAITS', false, false])
    await ok('sara', 'POST', `/payables/claims/${claim}/kept-back`, { invoiceVersion: seen.invoice.version, done: true, paidOn: TODAY }, 403)
    await ok('franco', 'POST', `/payables/claims/${newId()}/kept-back`, { invoiceVersion: 1, done: true }, 404)
  })
})

describe('two presses that cross: the one that began first is written last', () => {
  it('one invoice is taken back, another is paid less the same claim: what is kept back stands with the second', async () => {
    const [first, second, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
    expect(await pay(first.id, { lessClaims: [claim] })).toMatchObject({ paid: true })
    expect(await overtaken(second.id, () => pay(second.id, { lessClaims: [claim] }, TODAY, 'lucia'), async () => expect(await back(first.id)).toMatchObject({ takenBack: true }))).toMatchObject({ paid: true })
    expect(await kept(claim)).toMatchObject({ state: 'WAITS', open: GROSS, invoice: { id: second.id } })
    expect(await out(second.id)).toBe(second.amount - GROSS)
    // And it is not free a second time.
    expect(await pay(first.id, { lessClaims: [claim] })).toMatchObject({ paid: false, refusals: [{ code: 'CLAIM_CHANGED' }] })
  })

  it('the same by chance, fifty times, each side first in turn: never free while it is kept back, never kept back twice', async () => {
    for (let round = 0; round < 50; round += 1) {
      await clean()
      const [first, second, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
      await pay(first.id, { lessClaims: [claim] })
      const presses = [() => back(first.id), () => pay(second.id, { lessClaims: [claim] }, TODAY, 'lucia')]
      const answers = await Promise.all((round % 2 === 0 ? presses : presses.toReversed()).map((press) => press()))
      const paid = answers.find((answer) => 'paid' in answer)!
      expect(answers.find((answer) => 'takenBack' in answer)).toMatchObject({ takenBack: true })
      const now = await kept(claim)
      if (paid.paid) expect([now?.invoice.id, await out(second.id)]).toEqual([second.id, second.amount - GROSS])
      else expect([now, (await stands(second.id)).status]).toEqual([undefined, 'APPROVED'])
    }
  }, 120_000)
})
