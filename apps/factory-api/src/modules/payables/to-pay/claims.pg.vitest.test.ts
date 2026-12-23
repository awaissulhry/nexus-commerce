import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { askOtherAmount } from './paid-by-bank'

/**
 * Broken goods and the full invoice: the claim of the same order stands beside it before a yes and before it is paid; paid less the claim, the
 * supplier's credit note is settled with that payment; a credit note is offered its claim, and who bought the goods hears that it is settled. Real
 * people in a throwaway PostgreSQL 17 database, the seeded invoice and claim; every name and amount is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/payables/to-pay/claims`.
 */

let h: Harness
let app: FastifyInstance
let accounting: AccountingSeed
let sourcing: SourcingSeed
type Json = Record<string, any>
const ns = 'payables-claims'
const tenantId = seedUuid(ns, 'tenant')
const SESSIONS: Record<string, SessionContext> = {}
const people: Record<string, string> = {}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const FINANCE: Permission[] = ['purchasing.view', 'purchasing.claims.manage', 'payables.view', 'payables.manage', 'payables.differences.accept', 'payables.approve', 'payables.pay', 'money.cost', HOME_VIEW]

async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `claims-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const url = (rest = '') => `/payables/invoices/${accounting.supplierInvoiceId}${rest}`

const seen = new Set<string>()
/** The worker's fan-out, on every event nobody read yet. */
async function ring(): Promise<void> {
  for (const row of await admin<{ id: string; type: string; version: number; payload: unknown; companyId: string | null }>(`SELECT id, type, version, payload, "companyId" FROM "OutboxEvent" WHERE type LIKE 'supplier_invoice.%' ORDER BY "occurredAt", id`)) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    await fanOut(callerFor(h.database, systemContext(tenantId, newId())), { eventId: row.id, type: row.type, version: row.version, tenantId, companyId: row.companyId, payload: row.payload } as never, [])
  }
}

beforeAll(async () => {
  h = await startHarness('payables_claims')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedInventory({ db: h.database, namespace: ns })
  accounting = await seedAccounting({ db: h.database, namespace: ns })
  sourcing = await seedSourcing({ db: h.database, namespace: ns })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  for (const [who, role] of [['franco', 'finance'], ['lucia', 'finance'], ['olga', 'owner'], ['sara', 'sales']] as const) {
    const user = await addUser(h, { id: tenantId, slug: ns, companies: [] }, { email: `${who}.demo@claims.example.com`, role })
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

const row = async (who = 'franco') => (await ok(who, 'GET', '/payables/to-pay')).rows.find((entry: Json) => entry.id === accounting.supplierInvoiceId) as Json
const paidRow = async () => (await ok('franco', 'GET', '/payables/to-pay')).paid.find((entry: Json) => entry.id === accounting.supplierInvoiceId) as Json
const version = async (id: string) => (await admin<{ version: number }>('SELECT version FROM "SupplierInvoice" WHERE id = $1', [id]))[0]!.version
const free = async (table: string, sql: string, values: unknown[]) => {
  await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
  await admin(sql, values)
  await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
}
const setInvoice = (id: string, status: string) => free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = $2::"SupplierInvoiceStatus", "approvedAt" = CASE WHEN $2 = 'APPROVED' THEN now() END, "approvedById" = CASE WHEN $2 = 'APPROVED' THEN $3::uuid END WHERE id = $1`, [id, status, people.lucia])
/** What a line of the bank of this sum is beside the invoice: it fits, or the word it needs first. */
const askedOf = (amount: number): Promise<string | undefined> =>
  h.database.withScope({ audience: 'office', tenantId, actorId: people.franco! }, async (client) => askOtherAmount({ tx: client as never }, accounting.supplierInvoiceId, { amount: -amount }).then(() => 'FITS', (error: { issues?: { path: string }[] }) => error.issues?.[0]?.path ?? String(error)))
const TODAY = new Date().toISOString().slice(0, 10)
const pay = async (over: Json = {}) => (await ok('franco', 'POST', '/payables/invoices/pay', { items: [{ id: accounting.supplierInvoiceId, version: await version(accounting.supplierInvoiceId), ...over }], paidOn: TODAY, bankOther: true })).results[0] as Json
const back = async () => (await ok('franco', 'POST', '/payables/invoices/take-back', { items: [{ id: accounting.supplierInvoiceId, version: await version(accounting.supplierInvoiceId) }], reason: 'Made-up: not yet' })).results[0] as Json
/** 18.90 of the seeded claim, with 22 % VAT. */
const NET = 1_890
const GROSS = 2_306

describe('a claim of broken goods beside the full invoice', () => {
  it('is said before the yes: with the supplier first, then with their yes; not for another order, nor once it is closed', async () => {
    expect((await row()).claims).toEqual([])
    await admin(`UPDATE "SupplierClaim" SET status = 'SENT', "sentAt" = now(), "sentById" = $2 WHERE id = $1`, [sourcing.claimId, people.olga])
    expect((await row()).claims).toEqual([{ id: sourcing.claimId, number: 'SEED-CLM-0001', status: 'SENT', net: NET, gross: GROSS }])
    await admin(`UPDATE "SupplierClaim" SET status = 'ACCEPTED', "supplierAnswer" = 'Made up: agreed', "answeredAt" = now() WHERE id = $1`, [sourcing.claimId])
    expect((await row()).claims).toMatchObject([{ status: 'ACCEPTED' }])
    expect(await ok('franco', 'GET', url('/claims'))).toMatchObject({ beside: [{ number: 'SEED-CLM-0001' }], mayBeFor: [], may: true })
    // Who sees no costs reads that there is one, and no sum.
    expect((await ok('sara', 'GET', url('/claims'))).beside).toEqual([{ id: sourcing.claimId, number: 'SEED-CLM-0001', status: 'ACCEPTED' }])
  })

  it('paid less it: less left the bank, the claim is no longer open beside it; taken back, it is; a claim that is none of its own is refused', async () => {
    await free('SupplierInvoiceMatch', `UPDATE "SupplierInvoiceMatch" SET "acceptedAt" = now(), "acceptedById" = $2, "acceptNote" = 'Made-up: agreed' WHERE "invoiceId" = $1`, [accounting.supplierInvoiceId, people.lucia])
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET "matchStatus" = 'MATCHED' WHERE id = $1`, [accounting.supplierInvoiceId])
    await setInvoice(accounting.supplierInvoiceId, 'APPROVED')
    expect(await pay({ lessClaims: [newId()] })).toMatchObject({ paid: false, refusals: [{ code: 'CLAIM_CHANGED' }] })
    expect(await pay({ lessClaims: [sourcing.claimId] })).toMatchObject({ paid: true })
    const paid = await paidRow()
    expect(paid.wentOut).toBe(paid.amount - GROSS)
    expect((await ok('franco', 'GET', url('/claims'))).beside).toEqual([])
    // The bank's line of that sum is the whole payment; a line of the full sum is, too; a cent beside is another amount.
    expect([await askedOf(paid.amount - GROSS), await askedOf(paid.amount), await askedOf(paid.amount - GROSS - 1)]).toEqual(['FITS', 'FITS', 'refusal/BANK_PAID_LESS'])
    expect(await back()).toMatchObject({ takenBack: true })
    expect((await row()).claims).toHaveLength(1)
    // Paid whole: the credit note comes after, and nothing is kept back.
    expect(await pay()).toMatchObject({ paid: true })
    expect((await paidRow()).wentOut).toBe(paid.amount)
    expect(await back()).toMatchObject({ takenBack: true })
  })

  it('the credit note is offered its claim, the sum that fits first; one press settles it with that payment, and who bought the goods hears it', async () => {
    expect(await pay({ lessClaims: [sourcing.claimId] })).toMatchObject({ paid: true })
    const credit = newId()
    await free(
      'SupplierInvoice',
      `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', 'T-NC-7', 'kind', 'CREDIT_NOTE', 'status', 'APPROVED', 'approvedAt', now(), 'approvedById', $5::text, 'netTotal', $3::int, 'grossTotal', $4::int, 'vatTotal', $4::int - $3::int, 'withholdingAmount', NULL, 'paidOn', NULL, 'paymentRef', NULL, 'sdiIdentifier', 'T-NC-SDI-7'))).* FROM "SupplierInvoice" i WHERE i.id = $1`,
      [accounting.supplierInvoiceId, credit, NET, GROSS, people.lucia],
    )
    const read = await ok('franco', 'GET', `/payables/invoices/${credit}/claims`)
    expect(read).toMatchObject({ beside: [], may: true, mayBeFor: [{ id: sourcing.claimId, number: 'SEED-CLM-0001', fits: true, net: NET }] })
    const settled = await ok('franco', 'POST', `/payables/invoices/${credit}/settle-claim`, { version: await version(credit), claimId: sourcing.claimId })
    expect(settled).toMatchObject({ claimClosed: true, claim: { status: 'CLOSED' }, invoice: { status: 'PAID' } })
    const [stands] = await admin<{ of: string; day: string; ref: string }>(`SELECT "creditOfId" AS of, "paidOn"::text AS day, "paymentRef" AS ref FROM "SupplierInvoice" WHERE id = $1`, [credit])
    const [bought] = await admin<{ day: string; ref: string }>(`SELECT "paidOn"::text AS day, "paymentRef" AS ref FROM "SupplierInvoice" WHERE id = $1`, [accounting.supplierInvoiceId])
    expect(stands).toEqual({ of: accounting.supplierInvoiceId, ...bought })
    // What left the bank is said once: the credit note is that sum, not another one less.
    expect(await askedOf((await paidRow()).amount - GROSS)).toBe('FITS')
    const paid = await paidRow()
    expect(paid.wentOut).toBe(paid.amount - GROSS)
    await ring()
    const heard = await admin<{ who: string; key: string }>(`SELECT "userId" AS who, "messageKey" AS key FROM "Notification" WHERE "recordType" = 'SupplierClaim' AND "recordId" = $1`, [sourcing.claimId])
    expect(heard).toEqual([{ who: people.olga, key: 'notifications.payables.claimSettled' }])
    expect((await ok('franco', 'GET', `/payables/invoices/${credit}/claims`)).mayBeFor).toEqual([])
    // The payment taken back: the credit note is open again beside its invoice, and comes off the next payment.
    expect(await back()).toMatchObject({ takenBack: true })
    expect((await row()).creditNotes).toMatchObject([{ number: 'T-NC-7', amount: GROSS, hasYes: true }])
    expect((await row()).claims).toEqual([])
  })
})
