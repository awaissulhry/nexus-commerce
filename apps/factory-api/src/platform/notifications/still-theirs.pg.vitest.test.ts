import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { textOf } from '../../adapters/ses/fake'
import { callerFor } from '../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { addTenant, startHarness, type Harness, type TestTenant } from '../auth/sessions/testing/harness'
import { runDigests } from '../email-out/digest/digest'
import { systemContext } from '../outbox/system'
import { loadIndexers } from '../search/registry'
import { useThreadRecords } from '../threads/records'
import { deliverInstant } from './preferences/deliver'
import { RECORD_RIGHTS, stillTheirs } from './still-theirs'

/**
 * What a mail to the office says when something was taken away between the notice and the mail (./still-theirs), on the local stack: a role that ended,
 * one given again for one customer only, a role that lost a right, a chat group somebody left. Every name and number is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/notifications/still-theirs`.
 */

type Json = Record<string, any>
const HOUR = 3_600_000
const log = { info() {}, warn() {}, error() {} }
let h: Harness
let tenant: TestTenant
let company: string
const [brandA, brandB] = [newId(), newId()]
const [orderA, orderB] = [newId(), newId()]
const partyOf = new Map([
  [orderA, brandA],
  [orderB, brandB],
])
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
/** The owner, with every guard off for one statement: a fact another module makes. */
const replica = async (sql: string, values: unknown[] = []): Promise<void> => {
  await admin(`SET session_replication_role = 'replica'`)
  try {
    await admin(sql, values)
  } finally {
    await admin(`SET session_replication_role = 'origin'`)
  }
}
const system = () => callerFor(h.database, systemContext(tenant.id, `still-${newId()}`))
const roleId = async (key: string): Promise<string> => (await admin(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = $2`, [tenant.id, key]))[0]!.id

let people = 0
async function person(key: string): Promise<{ id: string; email: string }> {
  const id = newId()
  const email = `still-${++people}@still-theirs.example.com`
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ($1, $2, $3, $4, 'ACTIVE', 'en')`, [id, tenant.id, email, `Made-up person ${people}`])
  await give(id, key)
  return { id, email }
}
const give = async (userId: string, key: string, partyIds: readonly string[] = [], since = '2 days') =>
  admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}', $5, now() - $6::interval)`, [newId(), tenant.id, userId, await roleId(key), partyIds, since])
/** As the page "People" takes a role away: the assignment ends. */
const takeAway = (userId: string) => admin(`UPDATE "RoleAssignment" SET "endedAt" = now(), "endedById" = "userId" WHERE "userId" = $1 AND "endedAt" IS NULL`, [userId])

/** A notice in the bell since three hours, not mailed yet; its event. */
async function told(userId: string, key: MessageKey, record: { readonly type: string; readonly id: string; readonly label: string }): Promise<string> {
  const eventId = newId()
  const at = new Date(Date.now() - 3 * HOUR)
  await system().withClient((client) =>
    client.notification.create({ data: { id: newId(), userId, companyId: company, category: 'ASSIGNMENT', eventType: 'made.up', eventId, recordType: record.type, recordId: record.id, recordLabel: record.label, messageKey: key, params: { title: 'A made-up task' }, groupKey: newId(), createdAt: at, updatedAt: at }, select: { id: true } }),
  )
  return eventId
}
const order = (id: string, label: string) => ({ type: 'SalesOrder', id, label })
const summaryTo = async (who: { readonly id: string; readonly email: string }): Promise<string | null> => {
  await replica(
    `INSERT INTO "ReportSubscription" (id, "tenantId", "userId", locale, "reportKey", params, channel, weekdays, "sendTime", active) VALUES ($1, $2, $3, 'en', 'notifications.digest', '{"categories":["ASSIGNMENT","APPROVAL","ALERT","MENTION"]}', 'EMAIL', '{1,2,3,4,5,6,7}', '00:00', true)`,
    [newId(), tenant.id, who.id],
  )
  const before = h.ses.mails.length
  await runDigests({ database: h.database, log, runtime: () => h.email })
  const mail = h.ses.mails.slice(before).find((one) => one.to.includes(who.email))
  return mail ? textOf(mail.raw) : null
}

beforeAll(async () => {
  h = await startHarness('still_theirs_office')
  h.clock.set(new Date())
  tenant = await addTenant(h, 'still-theirs-office', 1)
  company = tenant.companies[0]!.id
  for (const [id, code] of [[brandA, 'BRAND-ALPHA'], [brandB, 'BRAND-BETA']] as const) await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, $3, $4, 'ORGANISATION', $4, '{CUSTOMER}')`, [id, tenant.id, company, code])
  useThreadRecords({ SalesOrder: async (_client, id) => (partyOf.has(id) ? { companyId: company, siteId: null, partyId: partyOf.get(id)! } : null) })
}, 180_000)

afterAll(async () => {
  useThreadRecords(undefined)
  await h?.close()
})

describe('the summary and the mails of the office after something was taken away', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a role given again for one customer only: the other customer’s order is in no summary; nothing was taken away: both are', async () => {
    const [kept, narrowed] = [await person('sales'), await person('sales')]
    for (const who of [kept, narrowed]) for (const [id, label] of [[orderA, 'SO-MADE-UP-A'], [orderB, 'SO-MADE-UP-B']] as const) await told(who.id, 'notifications.assigned.task', order(id, label))
    await takeAway(narrowed.id)
    await give(narrowed.id, 'sales', [brandA], '1 second')
    const [all, some] = [await summaryTo(kept), await summaryTo(narrowed)]
    expect([all?.includes('SO-MADE-UP-A'), all?.includes('SO-MADE-UP-B')]).toEqual([true, true])
    expect([some?.includes('SO-MADE-UP-A'), some?.includes('SO-MADE-UP-B')]).toEqual([true, false])
  })

  it('no role left: no summary at all, and no mail that waited; the news nobody can switch off and a call for help go all the same', async () => {
    const gone = await person('sales')
    const waited = await told(gone.id, 'notifications.assigned.task', order(orderA, 'SO-MADE-UP-C'))
    const mailAtOnce = async (who: string) => replica(`INSERT INTO "NotificationPreference" (id, "tenantId", "userId", event, channel, cadence, key) VALUES ($1, $2, $3, 'ASSIGNED', 'EMAIL', 'INSTANT', $4)`, [newId(), tenant.id, who, `made-up|${who}`])
    await mailAtOnce(gone.id)
    await takeAway(gone.id)
    expect(await deliverInstant(system(), waited)).toEqual({ mailed: 0, pushed: 0 })
    // The same mail goes to who still holds their role: the question is a true one.
    const here = await person('sales')
    await mailAtOnce(here.id)
    expect(await deliverInstant(system(), await told(here.id, 'notifications.assigned.task', order(orderA, 'SO-MADE-UP-C')))).toEqual({ mailed: 1, pushed: 0 })
    expect(await summaryTo(gone)).toBeNull()
    const notice = (messageKey: string, recordType: string) => ({ userId: gone.id, messageKey, recordType, recordId: orderA, companyId: company, createdAt: new Date(Date.now() - HOUR) })
    const asked = [notice('notifications.bank.changed', 'Company'), notice('notifications.assigned.task', 'HelpCall'), notice('notifications.assigned.task', 'SalesOrder')]
    expect((await system().withClient((client) => stillTheirs(client, tenant.id, asked, new Date()))).map((one) => one.recordType)).toEqual(['Company', 'HelpCall'])
  })

  it('what somebody was told of and could never open is still told: it asks what was lost, not what a notice needs', async () => {
    const buyer = await person('warehouse')
    await told(buyer.id, 'notifications.purchasing.requestRefused', { type: 'Quote', id: newId(), label: 'Q-MADE-UP-1' })
    // Another role ends; they never read quotes, before or after.
    await give(buyer.id, 'planner')
    await admin(`UPDATE "RoleAssignment" SET "endedAt" = now() WHERE "userId" = $1 AND "roleId" = $2`, [buyer.id, await roleId('planner')])
    expect(await summaryTo(buyer)).toContain('Q-MADE-UP-1')
  })

  it('a right taken out of the role itself: the history says what the role was, and the record is told no more', async () => {
    const [custom, who] = [newId(), await person('warehouse')]
    const rights = ['home.view', 'orders.view', 'threads.read']
    await replica(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains) VALUES ($1, $2, 'made-up-role', 'Made-up role', $3, '{}')`, [custom, tenant.id, rights])
    await takeAway(who.id)
    await give(who.id, 'made-up-role')
    const notice = { userId: who.id, messageKey: 'notifications.assigned.task', recordType: 'SalesOrder', recordId: orderA, companyId: company, createdAt: new Date(Date.now() - HOUR) }
    const heard = async () => (await system().withClient((client) => stillTheirs(client, tenant.id, [notice], new Date()))).length
    expect(await heard()).toBe(1)
    await replica(`UPDATE "Role" SET permissions = $2 WHERE id = $1`, [custom, ['home.view', 'threads.read']])
    await replica(`INSERT INTO "AuditLog" (id, "tenantId", at, audience, "actorId", action, "recordType", "recordId", before, after, "requestId") VALUES ($1, $2, now(), 'OFFICE', $1, 'roles.update', 'Role', $3, $4, $5, 'made-up')`, [newId(), tenant.id, custom, JSON.stringify({ permissions: rights, grains: [] }), JSON.stringify({ permissions: ['home.view', 'threads.read'], grains: [] })])
    expect(await heard()).toBe(0)
  })

  it('the rights by kind of record are those of the search: a new kind there needs its line here', async () => {
    const indexers = await loadIndexers(fileURLToPath(new URL('../..', import.meta.url)))
    expect({ ...RECORD_RIGHTS }).toEqual(Object.fromEntries(indexers.filter((indexer) => indexer.recordType !== 'Message').map((indexer) => [indexer.recordType, indexer.viewPermission])))
  })
})
