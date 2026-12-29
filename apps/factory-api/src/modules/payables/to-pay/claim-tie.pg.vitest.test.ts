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
import { callerFor } from '../../../core/command'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { wentOutFor } from './claims'

/**
 * Which claim of broken goods a supplier's credit note is for. With its yes the app says it by itself when supplier, order and sum are the same and
 * nothing else fits; else who looks after claims says yes or no, on either page, and hears that somebody waits. Every tie goes back with all it did:
 * the claim, its discrepancies, what was kept back. Real people in a throwaway PostgreSQL 17 database, copies of the seeded invoice and claim; every
 * name and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payables/to-pay/claim-tie`.
 */

let h: Harness
let app: FastifyInstance
let accounting: AccountingSeed
let sourcing: SourcingSeed
type Json = Record<string, any>
const ns = 'payables-tie'
const tenantId = seedUuid(ns, 'tenant')
const SESSIONS: Record<string, SessionContext> = {}
const people: Record<string, string> = {}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** Finance neither reads claims nor looks after them: the buyer does. */
const BUYER: Permission[] = ['purchasing.view', 'purchasing.claims.manage', 'payables.view', 'payables.manage', 'payables.differences.accept', 'money.cost', HOME_VIEW]
const FINANCE: Permission[] = ['payables.view', 'payables.manage', 'payables.differences.accept', 'payables.approve', 'payables.pay', 'money.cost', HOME_VIEW]

async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `tie-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

beforeAll(async () => {
  h = await startHarness('payables_tie')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedInventory({ db: h.database, namespace: ns })
  accounting = await seedAccounting({ db: h.database, namespace: ns })
  sourcing = await seedSourcing({ db: h.database, namespace: ns })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  for (const [who, role] of [['franco', 'finance'], ['lucia', 'finance'], ['bruno', 'buyer'], ['olga', 'owner'], ['sara', 'sales']] as const) {
    const user = await addUser(h, { id: tenantId, slug: ns, companies: [] }, { email: `${who}.demo@tie.example.com`, role })
    people[who] = user.id
    SESSIONS[who] = { audience: 'office', tenantId, actorId: user.id, grants: [{ permissions: who === 'sara' ? ['purchasing.view', HOME_VIEW] : who === 'bruno' ? BUYER : who === 'olga' ? [...new Set([...BUYER, ...FINANCE])] : FINANCE, companies: 'all', sites: 'all', parties: 'all' }] }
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
const done = async (claimId: string, is: boolean, status = 200) => ok('franco', 'POST', `/payables/claims/${claimId}/kept-back`, { invoiceVersion: (await kept(claimId))?.invoice.version ?? (await version((await admin<{ id: string }>(`SELECT after->>'supplierInvoiceId' AS id FROM "AuditLog" WHERE "recordId" = $1 AND action = 'payables.claimTakenOff' ORDER BY at DESC LIMIT 1`, [claimId]))[0]!.id)), done: is, ...(is ? { paidOn: TODAY } : {}) }, status)
/** Everything of the last case is out of the way of the next: a claim that a person closed, or a settled credit note, may be the one that is meant too. */
const clean = async () => {
  await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE number LIKE 'T-NC-%'`, [])
  await free('SupplierClaim', `UPDATE "SupplierClaim" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made up' WHERE number LIKE 'T-CLM-%'`, [])
}
beforeEach(clean)

/**
 * Two presses at once, in this order: the row of the invoice is held until both stand and wait for it, as every press on a credit note for a claim it kept back does.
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

const seen = new Set<string>()
/** The worker's fan-out, on every event nobody read yet; who heard what since then. */
async function ring(): Promise<Json[]> {
  const from = new Date((await admin<{ at: string }>('SELECT now() AS at'))[0]!.at)
  for (const row of await admin<{ id: string; type: string; version: number; payload: unknown; companyId: string | null }>(`SELECT id, type, version, payload, "companyId" FROM "OutboxEvent" WHERE type LIKE 'supplier_invoice.%' ORDER BY "occurredAt", id`)) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    await fanOut(callerFor(h.database, systemContext(tenantId, newId())), { eventId: row.id, type: row.type, version: row.version, tenantId, companyId: row.companyId, payload: row.payload } as never, [])
  }
  return admin<Json>(`SELECT "userId" AS who, "messageKey" AS key, "recordId" AS about, "doneAt" IS NOT NULL AS done FROM "Notification" WHERE "createdAt" >= $1 AND "messageKey" LIKE 'notifications.payables.claim%' ORDER BY "createdAt", id`, [from])
}
const claimRow = async (id: string) => (await admin<Json>(`SELECT status::text AS status, "closedAt" AS closed, "closeNote" AS note FROM "SupplierClaim" WHERE id = $1`, [id]))[0]!
const named = async (id: string) => (await admin<{ c: string | null }>('SELECT "claimId" AS c FROM "SupplierInvoice" WHERE id = $1', [id]))[0]!.c
/** A credit note as the tax office's channel brings it: the lines of the same order, no yes yet. */
async function arrives(net: number, over: Json = {}, withOrder = true, orderLineId: string | null = null): Promise<string> {
  const id = await newCredit(Math.round(net * 1.22), { status: 'RECEIVED', approvedAt: null, approvedById: null, netTotal: net, vatTotal: Math.round(net * 1.22) - net, ...over })
  await free('SupplierInvoiceLine', `INSERT INTO "SupplierInvoiceLine" SELECT (jsonb_populate_record(NULL::"SupplierInvoiceLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'invoiceId', $2::text) || CASE WHEN l."purchaseOrderLineId" IS NULL OR ($3::boolean AND $4::text IS NULL) THEN '{}'::jsonb ELSE jsonb_build_object('purchaseOrderLineId', $4::text) END)).* FROM "SupplierInvoiceLine" l WHERE l."invoiceId" = $1`, [accounting.supplierInvoiceId, id, withOrder, orderLineId])
  return id
}
/** Another line of the claim's order, or of quite another order of the same supplier. */
async function otherOrderLine(ofAnotherOrder: boolean): Promise<string> {
  const [line] = await admin<{ id: string; of: string }>(`SELECT l."purchaseOrderLineId" AS id, p."purchaseOrderId" AS of FROM "SupplierInvoiceLine" l JOIN "PurchaseOrderLine" p ON p.id = l."purchaseOrderLineId" WHERE l."invoiceId" = $1 LIMIT 1`, [accounting.supplierInvoiceId])
  const [id, order] = [newId(), ofAnotherOrder ? newId() : line!.of]
  if (ofAnotherOrder) await free('PurchaseOrder', `INSERT INTO "PurchaseOrder" SELECT (jsonb_populate_record(NULL::"PurchaseOrder", to_jsonb(o) || jsonb_build_object('id', $2::text, 'number', $3::text))).* FROM "PurchaseOrder" o WHERE o.id = $1`, [line!.of, order, `T-PO-${++counter}`])
  await free('PurchaseOrderLine', `INSERT INTO "PurchaseOrderLine" SELECT (jsonb_populate_record(NULL::"PurchaseOrderLine", to_jsonb(l) || jsonb_build_object('id', $2::text, 'purchaseOrderId', $3::text, 'seq', $4::int))).* FROM "PurchaseOrderLine" l WHERE l.id = $1`, [line!.id, id, order, 900 + ++counter])
  return id
}
/** An invoice of the claim's order and of another one. */
async function ofTwoOrders(): Promise<string> {
  const { id } = await newInvoice()
  await free('SupplierInvoiceLine', `INSERT INTO "SupplierInvoiceLine" SELECT (jsonb_populate_record(NULL::"SupplierInvoiceLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'seq', 900, 'purchaseOrderLineId', $2::text))).* FROM "SupplierInvoiceLine" l WHERE l."invoiceId" = $1 AND l."purchaseOrderLineId" IS NOT NULL LIMIT 1`, [id, await otherOrderLine(true)])
  return id
}
const approve = async (id: string, who = 'franco', status = 200) => ok(who, 'POST', `/payables/invoices/${id}/approve`, { version: await version(id) }, status)
const notFor = async (credit: string, claimId: string, who: string, status = 200) => ok(who, 'POST', `/payables/invoices/${credit}/not-for-claim`, { version: await version(credit), claimId }, status)
const says = (id: string, who = 'franco') => ok(who, 'GET', `/payables/invoices/${id}/claims`)
const ofClaim = (id: string, who = 'bruno', status = 200) => ok(who, 'GET', `/payables/claims/${id}/credit-notes`, undefined, status)
const history = (id: string, action: string) => admin<Json>('SELECT "actorId" AS who, reason, after FROM "AuditLog" WHERE "recordId" = $1 AND action = $2 ORDER BY at, id', [id, action])

describe('with its yes, the app ties a credit note to its claim by itself', () => {
  it('supplier, order and sum are the same, and only one fits: the claim closes; one press by who said the yes puts all of it back', async () => {
    const claim = await newClaim()
    const difference = newId()
    await free('ReceiptDiscrepancy', `INSERT INTO "ReceiptDiscrepancy" SELECT (jsonb_populate_record(NULL::"ReceiptDiscrepancy", to_jsonb(d) || jsonb_build_object('id', $2::text, 'seq', 900, 'status', 'AGREED', 'sentAt', now(), 'resolutionNote', 'Made up: they agree'))).* FROM "ReceiptDiscrepancy" d WHERE d.id = $1`, [sourcing.discrepancyId, difference])
    await free('SupplierClaimLine', `UPDATE "SupplierClaimLine" SET "discrepancyId" = $2 WHERE "claimId" = $1`, [claim, difference])
    const discrepancy = async () => (await admin<Json>(`SELECT status::text AS status, "closedAt" IS NULL AS open, "resolutionNote" AS note FROM "ReceiptDiscrepancy" WHERE id = $1`, [difference]))[0]!
    const credit = await arrives(NET)
    expect(await says(credit)).toMatchObject({ tied: null, mayBeFor: [], ask: { claims: [{ id: claim }] } })
    await approve(credit)
    expect([await named(credit), (await claimRow(claim)).status]).toEqual([claim, 'CLOSED'])
    expect(await discrepancy()).toMatchObject({ status: 'CLOSED', open: false })
    expect(await history(credit, 'payables.settleClaim')).toMatchObject([{ who: people.franco, after: { byItself: true, claimClosed: true } }])
    // Franco's yes made it: Franco may take that back. The buyer may anyway; another finance person may not.
    expect(await says(credit)).toMatchObject({ tied: { id: claim, byItself: true, may: true }, ask: null })
    expect((await says(credit, 'lucia')).tied).toMatchObject({ may: false })
    expect((await says(credit, 'bruno')).tied).toMatchObject({ may: true })
    await notFor(credit, claim, 'lucia', 403)
    expect(await notFor(credit, claim, 'franco')).toMatchObject({ claimOpened: true, invoice: { status: 'APPROVED', claim: null } })
    expect([await named(credit), await claimRow(claim)]).toEqual([null, { status: 'ACCEPTED', closed: null, note: null }])
    expect(await discrepancy()).toEqual({ status: 'AGREED', open: true, note: 'Made up: they agree' })
    // Somebody said no: the app does not say yes again by itself, whatever happens to its approval.
    await ok('franco', 'POST', `/payables/invoices/${credit}/withdraw-approval`, { version: await version(credit), reason: 'Made up' })
    await approve(credit)
    expect([await named(credit), (await claimRow(claim)).status]).toEqual([null, 'ACCEPTED'])
    // A person may still say yes.
    expect(await ok('bruno', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId: claim })).toMatchObject({ claimClosed: true })
    // Said by a person: only who looks after claims takes it off.
    await notFor(credit, claim, 'franco', 403)
    expect(await notFor(credit, claim, 'bruno')).toMatchObject({ claimOpened: true })
  })

  it('nobody guesses: two claims of that sum, another sum, another credit note of that sum, no order, a claim that is younger or not answered', async () => {
    const cases: [string, () => Promise<string>][] = [
      ['two claims of that sum', async () => (await newClaim(), await newClaim(), arrives(NET))],
      ['another sum', async () => (await newClaim(), arrives(NET - 100))],
      ['another credit note of that sum', async () => (await newClaim(), await arrives(NET), arrives(NET))],
      ['no order', async () => (await newClaim(), arrives(NET, { creditOfId: null }, false))],
      ['a claim a person closed, of that sum', async () => (await newClaim(), await free('SupplierClaim', `UPDATE "SupplierClaim" SET status = 'CLOSED', "closedAt" = now(), "closeNote" = 'Made up' WHERE id = $1`, [await newClaim()]), arrives(NET))],
      ['older than the claim', async () => (await newClaim(), arrives(NET, { issueDate: '2026-10-01' }))],
      ['a claim that is not answered beside it', async () => (await newClaim(), await free('SupplierClaim', `UPDATE "SupplierClaim" SET status = 'SENT', "answeredAt" = NULL, "supplierAnswer" = NULL WHERE id = $1`, [await newClaim()]), arrives(NET))],
      ['its own lines are of another order than its claim, though its invoice is of both', async () => (await newClaim(), arrives(NET, { creditOfId: await ofTwoOrders() }, true, await otherOrderLine(true)))],
      ['other goods of the same order', async () => (await newClaim(), arrives(NET, {}, true, await otherOrderLine(false)))],
      ['it names no order, and its invoice is of two', async () => (await newClaim(), arrives(NET, { creditOfId: await ofTwoOrders() }, false))],
      ['another currency', async () => (await newClaim(), arrives(NET, { currency: 'USD' }))],
    ]
    for (const [name, make] of cases) {
      await clean()
      const credit = await make()
      await approve(credit)
      expect([name, await named(credit), (await stands(credit)).status]).toEqual([name, null, 'APPROVED'])
    }
  })

  it('it names no order, and its invoice is of one: that one counts', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    const credit = await arrives(NET, { creditOfId: invoice.id }, false)
    await approve(credit)
    expect(await named(credit)).toBe(claim)
  })

  it('one credit note for one claim: a second one is refused until somebody says that the first is not for it', async () => {
    const [claim, first, second] = [await newClaim(), await newCredit(GROSS), await newCredit(5_000)]
    const tie = async (credit: string, status = 200) => ok('bruno', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId: claim }, status)
    await tie(first)
    expect((await tie(second, 409)).error.issues[0].path).toBe('refusal/CLAIM_HAS_CREDIT')
    await notFor(first, claim, 'bruno')
    expect(await tie(second)).toMatchObject({ claimClosed: true })
  })

  it('a person ties it at the very moment of its yes: one tie, one close, five times over', async () => {
    for (let round = 0; round < 5; round += 1) {
      await clean()
      const [claim, credit] = [await newClaim(), await arrives(NET)]
      const at = await version(credit)
      const press = (who: string, url: string, payload: Json) => app.inject({ method: 'POST', url: `/payables/invoices/${credit}/${url}`, headers: { 'x-test-session': who, 'idempotency-key': `race-${newId()}` }, payload: { version: at, ...payload } })
      const answers = await Promise.all([press('franco', 'approve', {}), press('bruno', 'settle-claim', { claimId: claim })])
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
      expect([await named(credit), (await claimRow(claim)).status, (await history(credit, 'payables.settleClaim')).length, (await history(claim, 'purchasing.claims.close')).length]).toEqual([claim, 'CLOSED', 1, 1])
    }
  })
})

describe('who bought the goods hears it', () => {
  it('that the claim is settled, that it was not, and that a credit note asks which claim it is for: once, and no more when it is said', async () => {
    const claim = await newClaim()
    const credit = await arrives(NET)
    await ring()
    await approve(credit)
    expect(await ring()).toEqual([{ who: people.olga, key: 'notifications.payables.claimSettled', about: claim, done: false }])
    await notFor(credit, claim, 'franco')
    expect(await ring()).toEqual([{ who: people.olga, key: 'notifications.payables.claimUntied', about: claim, done: false }])
    await clean()
    const [first] = [await newClaim(), await newClaim()]
    const unsure = await arrives(NET)
    await approve(unsure)
    expect(await ring()).toEqual([{ who: people.olga, key: 'notifications.payables.claimAsked', about: unsure, done: false }])
    await ok('franco', 'POST', `/payables/invoices/${unsure}/withdraw-approval`, { version: await version(unsure), reason: 'Made up' })
    await approve(unsure)
    expect(await ring()).toEqual([])
    await ok('bruno', 'POST', `/payables/invoices/${unsure}/settle-claim`, { version: await version(unsure), claimId: first })
    await ring()
    expect(await admin(`SELECT "doneAt" IS NOT NULL AS done FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'notifications.payables.claimAsked'`, [unsure])).toEqual([{ done: true }])
  })
})

describe('what was kept back for the claim', () => {
  it('is settled by the same yes; "it is not for this claim" makes it wait again, and the credit note is open where it was', async () => {
    const [invoice, other, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    const credit = await arrives(NET, { creditOfId: other.id })
    await approve(credit)
    expect([await stands(credit), await kept(claim), await out(invoice.id)]).toEqual([{ status: 'PAID', day: TODAY, of: invoice.id }, undefined, invoice.amount - GROSS])
    await notFor(credit, claim, 'franco')
    expect(await stands(credit)).toEqual({ status: 'APPROVED', day: null, of: other.id })
    expect(await kept(claim)).toMatchObject({ state: 'WAITS', open: GROSS, credit: null })
    expect([await out(invoice.id), (await row(other.id)).transfer]).toEqual([invoice.amount - GROSS, other.amount - GROSS])
  })

  it('its rest was said paid: that word goes back first', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    const credit = await arrives(NET - 500)
    await approve(credit)
    await ok('bruno', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId: claim })
    await done(claim, true)
    expect((await notFor(credit, claim, 'bruno', 409)).error.issues[0].path).toBe('refusal/REST_DONE')
    await ok('franco', 'POST', `/payables/claims/${claim}/kept-back`, { invoiceVersion: await version(invoice.id), done: false })
    expect(await notFor(credit, claim, 'bruno')).toMatchObject({ claimOpened: true })
    expect(await kept(claim)).toMatchObject({ state: 'WAITS', open: GROSS })
  })
})

describe('who looks after claims says it', () => {
  it('on the claim’s page: a credit note that was settled before is offered and tied there; who may not read it is refused', async () => {
    const claim = await newClaim()
    const [settled, far] = [await newCredit(GROSS), await newCredit(70_000)]
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'PAID', "paidOn" = '2026-10-20', "paymentRef" = 'made-up' WHERE id = $1`, [settled])
    const read = await ofClaim(claim)
    expect(read).toMatchObject({ may: true, tied: [] })
    expect(read.mayBe.slice(0, 2).map((entry: Json) => entry.id)).toContain(settled)
    expect(read.mayBe.find((entry: Json) => entry.id === settled)).toMatchObject({ status: 'PAID', gross: GROSS, fits: true, saidNo: false })
    expect(read.mayBe.find((entry: Json) => entry.id === far)).toMatchObject({ fits: false })
    await ofClaim(claim, 'franco', 404)
    await ofClaim(claim, 'sara', 403)
    await ok('bruno', 'POST', `/payables/invoices/${settled}/settle-claim`, { version: await version(settled), claimId: claim })
    expect(await ofClaim(claim)).toMatchObject({ mayBe: [], tied: [{ id: settled, byItself: false }] })
    // It stays settled: only what it is for was said.
    expect((await stands(settled)).status).toBe('PAID')
    await notFor(settled, claim, 'bruno')
    expect([(await stands(settled)).status, (await claimRow(claim)).status]).toEqual(['PAID', 'ACCEPTED'])
    expect((await ofClaim(claim)).mayBe.find((entry: Json) => entry.id === settled)).toMatchObject({ saidNo: true })
  })

  it('"no" ends the question: the claim can be kept back from its invoice while that credit note is still open', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    const credit = await newCredit(5_000)
    expect((await row(invoice.id)).claims).toMatchObject([{ keep: false, creditHere: { id: credit } }])
    await notFor(credit, claim, 'franco', 404)
    expect(await notFor(credit, claim, 'bruno')).toMatchObject({ claimOpened: false })
    expect((await row(invoice.id)).claims).toMatchObject([{ keep: true, creditHere: null }])
    expect((await claimRow(claim)).status).toBe('ACCEPTED')
  })

  it('finance reads which claim it may be for, and who can say so, by name', async () => {
    const [first, second] = [await newClaim(), await newClaim()]
    const credit = await arrives(NET)
    const read = await says(credit)
    expect(read).toMatchObject({ mayBeFor: [], may: false })
    expect(read.ask.claims.map((claim: Json) => claim.id).sort()).toEqual([first, second].sort())
    const names = await admin<{ name: string }>('SELECT "displayName" AS name FROM "User" WHERE id = ANY($1::uuid[])', [[people.bruno, people.olga]])
    expect([...read.ask.who].sort()).toEqual(names.map((row) => row.name).sort())
  })

  it('a typed credit note is voided: the claim it had closed is open again', async () => {
    const claim = await newClaim()
    const credit = await arrives(NET, { source: 'MANUAL', sdiIdentifier: null, sdiFileName: null, docType: null })
    await ok('bruno', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId: claim })
    expect((await claimRow(claim)).status).toBe('CLOSED')
    await ok('bruno', 'POST', `/payables/invoices/${credit}/void`, { version: await version(credit), reason: 'Made up: typed twice' })
    expect([await claimRow(claim), (await stands(credit)).status]).toEqual([{ status: 'ACCEPTED', closed: null, note: null }, 'VOIDED'])
  })
})

describe('the database holds it too', () => {
  it('never straight to another claim; a claim opens again only when no credit note names it; a discrepancy only with its claim', async () => {
    const [claim, other, credit] = [await newClaim(), await newClaim(), await newCredit(GROSS)]
    await ok('bruno', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId: claim })
    await expect(admin(`UPDATE "SupplierInvoice" SET "claimId" = $2 WHERE id = $1`, [credit, other])).rejects.toThrow(/taken off before another is named/)
    await expect(admin(`UPDATE "SupplierClaim" SET status = 'ACCEPTED', "closedAt" = NULL, "closeNote" = NULL WHERE id = $1`, [claim])).rejects.toThrow(/no credit note settles any more/)
    await expect(admin(`UPDATE "SupplierClaim" SET status = 'SENT', "closedAt" = NULL, "closeNote" = NULL WHERE id = $1`, [claim])).rejects.toThrow(/cannot move from CLOSED to SENT/)
    const difference = newId()
    await free('ReceiptDiscrepancy', `INSERT INTO "ReceiptDiscrepancy" SELECT (jsonb_populate_record(NULL::"ReceiptDiscrepancy", to_jsonb(d) || jsonb_build_object('id', $2::text, 'seq', 901, 'status', 'CLOSED', 'sentAt', now(), 'closedAt', now()))).* FROM "ReceiptDiscrepancy" d WHERE d.id = $1`, [sourcing.discrepancyId, difference])
    await expect(admin(`UPDATE "ReceiptDiscrepancy" SET status = 'AGREED', "closedAt" = NULL WHERE id = $1`, [difference])).rejects.toThrow(/only with the accepted claim/)
  })
})

describe('two presses that cross', () => {
  /** A payment less a claim, a credit note said to be for it, and a second one that really is. */
  const world = async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await pay(invoice.id, { lessClaims: [claim] })
    const [wrong, right] = [await newCredit(GROSS), await newCredit(GROSS)]
    await ok('bruno', 'POST', `/payables/invoices/${wrong}/settle-claim`, { version: await version(wrong), claimId: claim })
    const [a, b] = [await version(wrong), await version(right)]
    const press = (credit: string, url: string, at: number, who: string) => app.inject({ method: 'POST', url: `/payables/invoices/${credit}/${url}`, headers: { 'x-test-session': who, 'idempotency-key': `cross-${newId()}` }, payload: { version: at, claimId: claim } })
    return { invoice, claim, wrong, right, away: () => press(wrong, 'not-for-claim', a, 'bruno'), tie: () => press(right, 'settle-claim', b, 'olga') }
  }

  it('one credit note is not for the claim, then another one is: what was kept back is settled with the second', async () => {
    const { invoice, claim, wrong, right, away, tie } = await world()
    const answers = await oneAfterTheOther(invoice.id, away, tie)
    expect(answers.map((answer) => answer.statusCode), answers[1].body).toEqual([200, 200])
    expect([await kept(claim), await out(invoice.id)]).toEqual([undefined, invoice.amount - GROSS])
    expect([(await stands(wrong)).status, await stands(right)]).toEqual(['APPROVED', { status: 'PAID', day: TODAY, of: invoice.id }])
    // It goes back as itself: the first one is no part of it any more.
    await notFor(right, claim, 'bruno')
    expect(await kept(claim)).toMatchObject({ state: 'WAITS', open: GROSS, credit: null })
  })

  it('the other one came first, while the claim had its credit note: it is told so, and what was kept back waits again', async () => {
    const { invoice, claim, right, away, tie } = await world()
    const [told, gone] = await oneAfterTheOther(invoice.id, tie, away)
    expect([told.statusCode >= 400, told.statusCode < 500, gone.statusCode], told.body).toEqual([true, true, 200])
    expect([(await kept(claim))?.open, (await stands(right)).status, await out(invoice.id)]).toEqual([GROSS, 'APPROVED', invoice.amount - GROSS])
  })

  it('the same by chance, fifty times, each side first in turn: the claim has one credit note at most, and the sums are right', async () => {
    for (let round = 0; round < 50; round += 1) {
      await clean()
      const [invoice, claim] = [await newInvoice(), await newClaim()]
      await pay(invoice.id, { lessClaims: [claim] })
      const [wrong, right] = [await newCredit(GROSS), await newCredit(GROSS)]
      await ok('bruno', 'POST', `/payables/invoices/${wrong}/settle-claim`, { version: await version(wrong), claimId: claim })
      const [a, b] = [await version(wrong), await version(right)]
      const press = (credit: string, url: string, at: number, who: string) => app.inject({ method: 'POST', url: `/payables/invoices/${credit}/${url}`, headers: { 'x-test-session': who, 'idempotency-key': `cross-${newId()}` }, payload: { version: at, claimId: claim } })
      const presses = [() => press(wrong, 'not-for-claim', a, 'bruno'), () => press(right, 'settle-claim', b, 'olga')]
      const answers = await Promise.all((round % 2 === 0 ? presses : presses.toReversed()).map((entry) => entry()))
      expect(answers.map((answer) => answer.statusCode).filter((code) => code >= 500)).toEqual([])
      // Whichever was through first: with the second one settled nothing waits, else the whole sum does; the bank's sum never moves.
      expect(await out(invoice.id)).toBe(invoice.amount - GROSS)
      if ((await stands(right)).status === 'PAID') expect(await kept(claim)).toBeUndefined()
      else expect((await kept(claim))?.open).toBe(GROSS)
    }
  }, 120_000)
})
