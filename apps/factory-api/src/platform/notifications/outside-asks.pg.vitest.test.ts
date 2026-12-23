import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedNotifyDepth } from '../../../../../packages/factory-db/seed/notify-depth'
import { seed as seedSalesIntake } from '../../../../../packages/factory-db/seed/sales-intake'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor, command } from '../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { startHarness, type Harness } from '../auth/sessions/testing/harness'
import { systemContext } from '../outbox/system'
import { ensureThread, writeMessage } from '../threads/threads'
import { fanOut } from './fan-out'

/**
 * A question from outside reaches somebody (platform/notifications/rules/outside-asks.ts, modules/insights/sources/outside-asks.ts): a supplier writes on
 * its own page and on an order, a workshop on its page, an inspector on a page opened by a link. On the local stack, people with live roles, the real
 * routes; the accountant's own is in modules/accounting/guest/guest.pg.vitest.test.ts, through a real portal sign-in. Made-up data only.
 */

vi.setConfig({ testTimeout: 180_000 })

type Json = Record<string, any>
const NS = 'outside-asks'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const siteA1 = seedUuid(NS, 'site:A1')
const [customer, supplier] = [seedUuid(NS, 'party:P1'), seedUuid(NS, 'party:P2')]
const workshop = newId()

const PEOPLE = { bob: newId(), sara: newId(), fia: newId() } as const
type Person = keyof typeof PEOPLE
const ROLE_OF: Record<Person, string> = { bob: 'buyer', sara: 'sales', fia: 'finance' }

let h: Harness
let app: FastifyInstance
let purchaseOrder: Json
let serial = 0
const sessions = new Map<string, SessionContext>()
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const grantOf = (person: Person): Grant => {
  const template = templateOf(ROLE_OF[person])!
  return { permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }
}
async function ok(who: Person, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `oa-key-${++serial}-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}

/** A shared message on a record as its page writes it, and the bells the worker makes of it. */
async function wrote(record: { type: string; id: string }, direction: 'INBOUND' | 'OUTBOUND', words = 'Made-up: a question.', name = 'Made-up outside person'): Promise<void> {
  const context = { ...sessions.get('sara')!, requestId: newId() } as RequestContext
  const { result } = await command(callerFor(h.database, context), { name: 'threads.postNote', input: { record, direction } }, async (tools) => {
    const { thread } = await ensureThread(tools, record, PEOPLE.sara)
    const author = direction === 'INBOUND' ? ({ kind: 'PARTY', id: null, name } as const) : ({ kind: 'USER', id: PEOPLE.sara, name: 'Made-up sara' } as const)
    const { id } = await writeMessage(tools, thread, { direction, channel: 'PORTAL', author, bodyText: words })
    return { id }
  })
  const [event] = await admin(`SELECT * FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'thread.message_posted' AND payload->>'messageId' = $2`, [T, result.id])
  await fanOut(callerFor(h.database, systemContext(T, `test-${newId()}`)), { eventId: event!.id, type: event!.type, tenantId: T, companyId: event!.companyId, siteId: event!.siteId, payload: event!.payload } as never)
}

/** How many bells of this kind each person has on a record. */
async function bells(recordId: string): Promise<Record<Person, number>> {
  const rows = await admin<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "recordId" = $1 AND "messageKey" = 'notifications.outsideAsks'`, [recordId])
  return Object.fromEntries((Object.keys(PEOPLE) as Person[]).map((person) => [person, rows.filter((row) => row.userId === PEOPLE[person]).length])) as Record<Person, number>
}
const rowsOf = async (who: Person) => ((await ok(who, 'GET', '/home/today')).items as Json[]).filter((item) => item.kind === 'OUTSIDE_ASKS').map((item) => [item.record.type, item.record.id, item.words.sentence.key])
const chatsOf = async (who: Person) => ((await ok(who, 'GET', '/chat/conversations?tab=ALL')).rows as Json[]).map((row) => row.key.recordId)

beforeAll(async () => {
  h = await startHarness('outside_asks')
  await seedCore({ db: h.database, namespace: NS })
  await seedNotifyDepth({ db: h.database, namespace: NS })
  await seedSalesIntake({ db: h.database, namespace: NS })
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SEED-W9', 'ORGANISATION', 'Seed Workshop Nine', '{SUBCONTRACTOR}', 'ACTIVE', now(), now())`, [workshop, T, companyA])
  for (const [key, id] of Object.entries(PEOPLE) as [Person, string][]) {
    const [role] = await admin(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = $2`, [T, ROLE_OF[key]])
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ($1, $2, $3, $4, 'ACTIVE', 'en')`, [id, T, `${key}@outside-asks.example.com`, `Made-up ${key}`])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], '{}'::uuid[], now() - interval '1 day')`, [newId(), T, id, role!.id])
    sessions.set(key, { audience: 'office', tenantId: T, actorId: id, grants: [grantOf(key)] })
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => sessions.get(String(request.headers['x-test-session'])) ?? null) },
  )
  purchaseOrder = (await ok('bob', 'POST', '/purchasing/orders', { companyId: companyA, siteId: siteA1, partyId: supplier }, 201)).order
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
})

describe('a question from outside reaches who answers it', () => {
  it('a supplier’s and a workshop’s own page, and an order: the buyer hears it once and has it on Today; Sales and finance do not', async () => {
    await wrote({ type: 'Party', id: supplier }, 'INBOUND')
    await wrote({ type: 'Party', id: supplier }, 'INBOUND', 'Made-up: one more thing.')
    await wrote({ type: 'Party', id: workshop }, 'INBOUND')
    await wrote({ type: 'PurchaseOrder', id: purchaseOrder.id }, 'INBOUND')
    for (const recordId of [supplier, workshop, purchaseOrder.id]) expect(await bells(recordId)).toEqual({ bob: 1, sara: 0, fia: 0 })
    expect(await rowsOf('bob')).toEqual([
      ['Party', supplier, 'OUTSIDE_ASKS.OWN'],
      ['Party', workshop, 'OUTSIDE_ASKS.OWN'],
      ['PurchaseOrder', purchaseOrder.id, 'OUTSIDE_ASKS.RECORD'],
    ])
    expect([await rowsOf('sara'), await rowsOf('fia')]).toEqual([[], []])
    // Their own page's conversation is among the buyer's chats, and in no list of who has nothing to do with purchases.
    expect(await chatsOf('bob')).toEqual(expect.arrayContaining([supplier, workshop]))
    expect((await chatsOf('sara')).filter((id) => [supplier, workshop].includes(id))).toEqual([])
  })

  it('read, it rings again with the next question; answered, the row is gone', async () => {
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1`, [workshop])
    await wrote({ type: 'Party', id: workshop }, 'INBOUND', 'Made-up: and the thread?')
    expect(await bells(workshop)).toEqual({ bob: 2, sara: 0, fia: 0 })
    await wrote({ type: 'Party', id: workshop }, 'OUTBOUND', 'Made-up: it comes tomorrow.')
    expect((await rowsOf('bob')).map((row) => row[1])).toEqual([supplier, purchaseOrder.id])
  })

  it('a customer’s question is not asked here: the chats have it', async () => {
    await wrote({ type: 'Party', id: customer }, 'INBOUND')
    expect(await bells(customer)).toEqual({ bob: 0, sara: 0, fia: 0 })
    expect((await rowsOf('bob')).map((row) => row[1])).not.toContain(customer)
  })

  it('on a page opened by a link: who invited them hears it, while the invitation stands', async () => {
    const [share, INSPECTOR] = [newId(), 'made-up.inspector@example.com']
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "RecordShare" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", email, permissions, "expiresAt", "createdById", "createdAt", "updatedAt") VALUES ('${share}', '${T}', '${companyA}', 'Party', '${customer}', '${customer}', '${INSPECTOR}', '{VIEW,COMMENT}', now() + interval '5 days', '${PEOPLE.sara}', now(), now()); COMMIT`)
    // The customer's own people write there too: that is no question of the inspector.
    await wrote({ type: 'Party', id: customer }, 'INBOUND')
    expect(await bells(customer)).toEqual({ bob: 0, sara: 0, fia: 0 })
    await wrote({ type: 'Party', id: customer }, 'INBOUND', 'Made-up: the inspector asks.', INSPECTOR)
    expect(await bells(customer)).toEqual({ bob: 0, sara: 1, fia: 0 })
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1`, [customer])
    await admin(`UPDATE "RecordShare" SET "revokedAt" = now() WHERE id = $1`, [share])
    await wrote({ type: 'Party', id: customer }, 'INBOUND', 'Made-up: and later.', INSPECTOR)
    expect(await bells(customer)).toEqual({ bob: 0, sara: 1, fia: 0 })
  })
})
