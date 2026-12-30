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
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { readableText } from '../../../testing/readable'

/**
 * "Somebody else says yes" to an invoice of a supplier: the page says who, they have a row on Today and one bell, and who took the difference
 * hears the answer. Real people with real roles in a throwaway PostgreSQL 17 database, the seeded invoice with its price difference; every
 * name and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payables/to-pay`.
 */

let h: Harness
let app: FastifyInstance
let accounting: AccountingSeed
type Json = Record<string, any>
const ns = 'payables-yes'
const tenantId = seedUuid(ns, 'tenant')
const SESSIONS: Record<string, SessionContext> = {}
const people: Record<string, string> = {}
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const FINANCE: Permission[] = ['payables.view', 'payables.manage', 'payables.differences.accept', 'payables.approve', 'payables.pay', 'money.cost', HOME_VIEW]

async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `yes-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const url = (rest = '') => `/payables/invoices/${accounting.supplierInvoiceId}${rest}`
const invoice = async (who = 'franco') => (await ok(who, 'GET', url())).invoice
const onToday = async (who: string) => ((await ok(who, 'GET', '/home/today?limit=200&kind=SUPPLIER_INVOICE_YES')).items as Json[]).map((item) => ({ id: item.record.id, sentence: item.words.sentence }))

const seen = new Set<string>()
/** The worker's fan-out, on every event nobody read yet. */
async function ring(): Promise<void> {
  for (const row of await admin<{ id: string; type: string; version: number; payload: unknown; companyId: string | null }>(`SELECT id, type, version, payload, "companyId" FROM "OutboxEvent" WHERE type LIKE 'supplier_invoice.%' ORDER BY "occurredAt", id`)) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    await fanOut(callerFor(h.database, systemContext(tenantId, newId())), { eventId: row.id, type: row.type, version: row.version, tenantId, companyId: row.companyId, payload: row.payload } as never, [])
  }
}
const bells = async (who: string) => admin<{ key: string; by: string | null; done: boolean }>(`SELECT "messageKey" AS key, "actorId" AS by, "doneAt" IS NOT NULL AS done FROM "Notification" WHERE "userId" = $1 AND "recordType" = 'SupplierInvoice' ORDER BY "createdAt", id`, [people[who]])
const ASKED = 'notifications.payables.yesAsked'

beforeAll(async () => {
  h = await startHarness('payables_yes')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedInventory({ db: h.database, namespace: ns })
  accounting = await seedAccounting({ db: h.database, namespace: ns })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId, actorId }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId }))
  for (const [who, role] of [['franco', 'finance'], ['lucia', 'finance'], ['olga', 'owner'], ['sara', 'sales']] as const) {
    const user = await addUser(h, { id: tenantId, slug: ns, companies: [] }, { email: `${who}.demo@yes.example.com`, role })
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

describe('an invoice that waits for somebody else’s yes', () => {
  it('waits for its difference first: nobody is asked yet', async () => {
    expect((await invoice()).approval.whose).toBeNull()
    await ring()
    for (const who of ['franco', 'lucia', 'olga', 'sara']) {
      expect(await onToday(who), who).toEqual([])
      expect(await bells(who), who).toEqual([])
    }
  })

  it('the difference taken: the page names who may say yes, they have it on Today and one bell; who took it is not asked', async () => {
    const before = await invoice()
    const match = before.matches.find((row: Json) => !row.withinTolerance)
    const taken = (await ok('franco', 'POST', url(`/matches/${match.id}/accept`), { version: before.version, note: 'Made-up: the new price is agreed' })).invoice
    expect(taken.approval).toMatchObject({ ready: false, whose: ['lucia demo', 'olga demo'] })
    expect((await invoice('sara')).approval.whose).toEqual(['lucia demo', 'olga demo'])
    expect(await onToday('franco')).toEqual([])
    expect(await onToday('sara')).toEqual([])
    const [row] = await onToday('lucia')
    expect(row).toMatchObject({ id: accounting.supplierInvoiceId, sentence: { key: 'SUPPLIER_INVOICE_YES.WAITING' } })
    expect(readableText(row)).not.toMatch(/569|10[.,]50/)
    await ring()
    expect(await bells('lucia')).toEqual([{ key: ASKED, by: null, done: false }])
    expect(await bells('olga')).toEqual([{ key: ASKED, by: null, done: false }])
    expect(await bells('franco')).toEqual([])
    expect(await bells('sara')).toEqual([])
    // Looked at again: still one bell while it waits.
    await ok('franco', 'POST', url('/match'), { version: (await invoice()).version })
    await ring()
    expect(await bells('lucia')).toHaveLength(1)
  })

  it('yes: who took the difference hears it, nobody else is asked any more', async () => {
    await ok('lucia', 'POST', url('/approve'), { version: (await invoice()).version })
    await ring()
    expect(await bells('franco')).toEqual([{ key: 'notifications.payables.yesSaid', by: people.lucia, done: false }])
    expect(await bells('olga')).toEqual([{ key: ASKED, by: null, done: true }])
    expect(await onToday('olga')).toEqual([])
    expect((await invoice()).approval.whose).toBeNull()
  })

  it('no: heard too, by who prepared it', async () => {
    await ok('lucia', 'POST', url('/withdraw-approval'), { version: (await invoice()).version, reason: 'Made-up: look again' })
    expect((await onToday('olga')).map((row) => row.id)).toEqual([accounting.supplierInvoiceId])
    // It waits again: a new bell for the other one, none for who took the yes back.
    await ring()
    expect((await bells('olga')).map((bell) => bell.done)).toEqual([true, false])
    expect((await bells('lucia')).map((bell) => bell.done)).toEqual([true])
    await ok('olga', 'POST', url('/dispute'), { version: (await invoice()).version, reason: 'Made-up: not what we said' })
    await ring()
    expect((await bells('franco')).map((bell) => [bell.key, bell.by])).toEqual([['notifications.payables.yesSaid', people.lucia], ['notifications.payables.noSaid', people.olga]])
    expect(await onToday('lucia')).toEqual([])
  })
})

describe('the first invoice of a supplier somebody here added', () => {
  /** Everything taken by nobody, and the supplier written down by `who`: only the four eyes on a new supplier are left. */
  async function addedBy(who: string): Promise<Json> {
    const row = await invoice()
    if (row.status === 'DISPUTED') await ok('franco', 'POST', url('/reopen'), { version: row.version })
    await admin(`UPDATE "Party" SET "createdById" = $2 WHERE id = (SELECT "partyId" FROM "SupplierInvoice" WHERE id = $1)`, [accounting.supplierInvoiceId, people[who]])
    return invoice(who)
  }
  const codes = (row: Json) => (row.approval.problems as Json[]).map((problem) => problem.code)
  /** A line of the supplier's history, as the commands write it. */
  const wrote = async (who: string, action: string, before: unknown, after: unknown) => {
    const [party] = await admin<{ partyId: string; companyId: string }>(`SELECT "partyId", "companyId" FROM "SupplierInvoice" WHERE id = $1`, [accounting.supplierInvoiceId])
    await admin(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", "requestId", action, "recordType", "recordId", before, after) VALUES ($1, $2, $3, now(), 'OFFICE', $4, 'yes-test', $5, 'Party', $6, $7, $8)`, [newId(), tenantId, party!.companyId, people[who], action, party!.partyId, before ? JSON.stringify(before) : null, JSON.stringify(after)])
  }

  it('who added it reads who says yes; it is not on their Today; the server refuses them', async () => {
    const mine = await addedBy('lucia')
    expect(codes(mine)).toEqual(['OWN_SUPPLIER'])
    expect(mine.approval.whose).toEqual(['olga demo'])
    expect(await onToday('lucia')).toEqual([])
    expect((await onToday('olga')).map((row) => row.id)).toEqual([accounting.supplierInvoiceId])
    const no = await ok('lucia', 'POST', url('/approve'), { version: mine.version, knowsSupplier: true }, 409)
    expect(JSON.stringify(no)).toContain('OWN_SUPPLIER')
    expect(JSON.stringify(no)).toContain('olga demo')
    // Somebody else reads nothing of it.
    expect(codes(await invoice('olga'))).toEqual([])
  })

  it('nobody else may: they say it themself, with the word that they know the supplier', async () => {
    await admin(`UPDATE "User" SET status = 'SUSPENDED' WHERE id = $1`, [people.olga])
    const mine = await invoice('lucia')
    expect(codes(mine)).toEqual(['KNOW_SUPPLIER'])
    expect(mine.approval.whose).toEqual(['lucia demo'])
    expect((await onToday('lucia')).map((row) => row.id)).toEqual([accounting.supplierInvoiceId])
    expect(JSON.stringify(await ok('lucia', 'POST', url('/approve'), { version: mine.version }, 409))).toContain('KNOW_SUPPLIER')
    expect((await ok('lucia', 'POST', url('/approve'), { version: mine.version, knowsSupplier: true })).invoice.status).toBe('APPROVED')
    const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE action = 'payables.approve' AND "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [accounting.supplierInvoiceId])
    expect(audit!.after).toMatchObject({ knowsSupplier: true })
    await admin(`UPDATE "User" SET status = 'ACTIVE' WHERE id = $1`, [people.olga])
  })

  it('somebody we knew already, made a supplier too: whoever did that added the supplier', async () => {
    await ok('lucia', 'POST', url('/withdraw-approval'), { version: (await invoice()).version, reason: 'Made-up: look again' })
    const [party] = await admin<{ partyId: string; companyId: string }>(`SELECT "partyId", "companyId" FROM "SupplierInvoice" WHERE id = $1`, [accounting.supplierInvoiceId])
    await admin(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", "requestId", action, "recordType", "recordId", before, after) VALUES ($1, $2, $3, now(), 'OFFICE', $4, 'yes-test', 'parties.update', 'Party', $5, '{"roles":["CUSTOMER"]}', '{"roles":["CUSTOMER","SUPPLIER"]}')`, [newId(), tenantId, party!.companyId, people.olga, party!.partyId])
    expect(codes(await invoice('lucia'))).toEqual([])
    expect(codes(await invoice('olga'))).toEqual(['OWN_SUPPLIER'])
  })

  it('who said that the sender of an e-invoice is this supplier counts as who added them, until that yes is taken back', async () => {
    const number = { id: newId(), vatNumber: 'IT00000001016' }
    await wrote('lucia', 'payables.addNewSupplier', null, { taxIdentity: number })
    expect([codes(await invoice('lucia')), codes(await invoice('olga'))]).toEqual([['OWN_SUPPLIER'], []])
    // It stayed, because an invoice stands with it: still theirs. Taken back: who added them before counts again.
    await wrote('lucia', 'payables.takeNumbersBack', null, { taxIdentity: { stays: true } })
    expect(codes(await invoice('lucia'))).toEqual(['OWN_SUPPLIER'])
    await wrote('lucia', 'payables.takeNumbersBack', { taxIdentity: number }, { taxIdentity: { ...number, vatNumber: null } })
    expect([codes(await invoice('lucia')), codes(await invoice('olga'))]).toEqual([[], ['OWN_SUPPLIER']])
  })

  it('who writes the first number by hand on their page counts too; a second number, or a corrected one, does not', async () => {
    const [party] = await admin<{ partyId: string }>(`SELECT "partyId" FROM "SupplierInvoice" WHERE id = $1`, [accounting.supplierInvoiceId])
    const lines = await admin<{ id: string; vat: string | null; code: string | null }>(`SELECT id, "vatNumber" AS vat, "fiscalCode" AS code FROM "PartyTaxIdentity" WHERE "partyId" = $1`, [party!.partyId])
    expect(lines.some((line) => line.vat)).toBe(true)
    await wrote('lucia', 'parties.addTaxIdentity', null, { taxIdentity: { id: newId(), vatNumber: 'IT00000001016' } })
    await wrote('lucia', 'parties.updateTaxIdentity', { taxIdentity: { id: lines[0]!.id, vatNumber: 'IT00000001016' } }, { taxIdentity: { id: lines[0]!.id, vatNumber: lines[0]!.vat } })
    expect(codes(await invoice('lucia'))).toEqual([])
    await admin(`UPDATE "PartyTaxIdentity" SET "vatNumber" = NULL, "fiscalCode" = NULL WHERE "partyId" = $1`, [party!.partyId])
    await wrote('lucia', 'parties.addTaxIdentity', null, { taxIdentity: { id: newId(), vatNumber: 'IT00000001016' } })
    expect([codes(await invoice('lucia')), codes(await invoice('olga'))]).toEqual([['OWN_SUPPLIER'], []])
    // The older numbers stand again, so that one was no first number: olga made them a supplier.
    for (const line of lines) await admin(`UPDATE "PartyTaxIdentity" SET "vatNumber" = $2, "fiscalCode" = $3 WHERE id = $1`, [line.id, line.vat, line.code])
    expect([codes(await invoice('lucia')), codes(await invoice('olga'))]).toEqual([[], ['OWN_SUPPLIER']])
  })

  it('after the first paid invoice nothing is asked any more', async () => {
    const row = await invoice('lucia')
    const yes = (await ok('lucia', 'POST', url('/approve'), { version: row.version })).invoice
    await ok('franco', 'POST', url('/pay'), { version: yes.version, paidOn: yes.issueDate, paymentRef: 'T-FIRST-PAID' })
    const { addedFirstSupplier } = await import('./who-says-yes')
    const [party] = await admin<{ partyId: string }>(`SELECT "partyId" FROM "SupplierInvoice" WHERE id = $1`, [accounting.supplierInvoiceId])
    const added = () => callerFor(h.database, systemContext(tenantId, newId())).withClient((db) => addedFirstSupplier(db, party!))
    expect(await added()).toBeNull()
    // Then somebody says that an unknown sender is them: what was paid before, typed by hand, says nothing of that sender.
    await wrote('lucia', 'payables.addNewSupplier', null, { taxIdentity: { id: newId(), vatNumber: 'IT00000001016' } })
    expect(await added()).toBe(people.lucia)
  })
})
