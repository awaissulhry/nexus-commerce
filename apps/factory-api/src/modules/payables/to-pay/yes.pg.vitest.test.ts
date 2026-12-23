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
    expect(JSON.stringify(row)).not.toMatch(/569|10[.,]50/)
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
    await ok('olga', 'POST', url('/dispute'), { version: (await invoice()).version, reason: 'Made-up: not what we said' })
    await ring()
    expect((await bells('franco')).map((bell) => [bell.key, bell.by])).toEqual([['notifications.payables.yesSaid', people.lucia], ['notifications.payables.noSaid', people.olga]])
    expect(await onToday('lucia')).toEqual([])
  })
})
