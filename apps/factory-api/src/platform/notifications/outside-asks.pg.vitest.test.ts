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
 * its own page and on an order, a workshop on its page, an inspector on a page opened by a link; an adviser's stays with who sees the accounting, whatever else its firm is. On the local stack, people with live roles, the real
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
const adviser = newId()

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
async function wrote(record: { type: string; id: string }, direction: 'INBOUND' | 'OUTBOUND', words = 'Made-up: a question.', name = 'Made-up outside person', approvalRequestId?: string): Promise<void> {
  const context = { ...sessions.get('sara')!, requestId: newId() } as RequestContext
  const { result } = await command(callerFor(h.database, context), { name: 'threads.postNote', input: { record, direction } }, async (tools) => {
    const { thread } = await ensureThread(tools, record, PEOPLE.sara)
    const author = direction === 'INBOUND' ? ({ kind: 'PARTY', id: null, name } as const) : ({ kind: 'USER', id: PEOPLE.sara, name: 'Made-up sara' } as const)
    const { id } = await writeMessage(tools, thread, { direction, channel: 'PORTAL', author, bodyText: words, approvalRequestId })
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
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SEED-A9', 'ORGANISATION', 'Seed Adviser Nine', '{CONSULTANT,SUPPLIER}', 'ACTIVE', now(), now())`, [adviser, T, companyA])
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
    // Opened by its id alone (a notice, Today), the chat says whose it is, to who may open it.
    expect(await ok('bob', 'GET', `/chat/threads/Party/${workshop}/info`)).toMatchObject({ kind: 'GENERAL', party: { id: workshop, name: 'Seed Workshop Nine' } })
    await ok('sara', 'GET', `/chat/threads/Party/${workshop}/info`, undefined, 404)
  })

  it('read, it rings again with the next question; answered, the row is gone', async () => {
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1`, [workshop])
    await wrote({ type: 'Party', id: workshop }, 'INBOUND', 'Made-up: and the thread?')
    expect(await bells(workshop)).toEqual({ bob: 2, sara: 0, fia: 0 })
    await wrote({ type: 'Party', id: workshop }, 'OUTBOUND', 'Made-up: it comes tomorrow.')
    expect((await rowsOf('bob')).map((row) => row[1])).toEqual([supplier, purchaseOrder.id])
  })

  it('a colleague who begins now: among their chats only what still waits for an answer is new', async () => {
    const nina = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ($1, $2, 'nina@outside-asks.example.com', 'Made-up nina', 'ACTIVE', 'en')`, [nina, T])
    sessions.set('nina', { audience: 'office', tenantId: T, actorId: nina, grants: [grantOf('bob')] })
    const rows = (await ok('nina' as Person, 'GET', '/chat/conversations?tab=ALL')).rows as Json[]
    const newOn = (recordId: string) => rows.find((row) => row.key.recordId === recordId)!.unread
    // The supplier wrote twice and waits; the workshop was answered.
    expect([newOn(supplier), newOn(workshop)]).toEqual([2, 0])
    expect((await ok('nina' as Person, 'GET', '/chat/count')).unread).toBe(rows.reduce((sum, row) => sum + (row.unread as number), 0))
  })

  it('answered, or read in the conversation itself, the next question rings again; the bell row was never pressed', async () => {
    const open = async () => (await admin(`SELECT "userId" FROM "Notification" WHERE "recordId" = $1 AND "userId" = $2 AND "messageKey" = 'notifications.outsideAsks' AND "readAt" IS NULL`, [workshop, PEOPLE.bob])).length
    const before = (await bells(workshop)).bob
    // The answer above settled what was open.
    expect(await open()).toBe(0)
    await wrote({ type: 'Party', id: workshop }, 'INBOUND', 'Made-up: a second question.')
    expect([(await bells(workshop)).bob, await open()]).toEqual([before + 1, 1])
    // Not read yet: the same bell stands for one more word of theirs.
    await wrote({ type: 'Party', id: workshop }, 'INBOUND', 'Made-up: and one word more.')
    expect((await bells(workshop)).bob).toBe(before + 1)
    // Read from the chats, not answered: a later question rings, and one notice is open, not two.
    const [last] = await admin(`SELECT m.id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 ORDER BY m.at DESC, m.id DESC LIMIT 1`, [workshop])
    await ok('bob', 'POST', `/threads/Party/${workshop}/read`, { messageId: last!.id })
    await wrote({ type: 'Party', id: workshop }, 'INBOUND', 'Made-up: a third question.')
    expect([(await bells(workshop)).bob, await open()]).toEqual([before + 2, 1])
  })

  it('a customer’s question is not asked here: the chats have it', async () => {
    await wrote({ type: 'Party', id: customer }, 'INBOUND')
    expect(await bells(customer)).toEqual({ bob: 0, sara: 0, fia: 0 })
    expect((await rowsOf('bob')).map((row) => row[1])).not.toContain(customer)
  })

  it('an adviser’s is for who sees the accounting: one row, and no other door says a word of it, whatever else the firm is', async () => {
    const words = 'Made-up: the wages of quillfeather.'
    await wrote({ type: 'Party', id: adviser }, 'INBOUND', words)
    expect(await bells(adviser)).toEqual({ bob: 0, sara: 0, fia: 1 })
    // What the worker writes for the search, and a file of the conversation.
    const [message] = await admin(`SELECT m.id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [adviser])
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "SearchEntry" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", title, subtitle, status, area, "viewPermission", "searchText", "everyParty", "indexedAt") VALUES ('${newId()}', '${T}', '${companyA}', '${adviser}', 'Message', '${message!.id}', 'Seed Adviser Nine', '${words}', 'INBOUND', 'home', 'threads.read', '${words.toLowerCase()}', false, now());
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "createdById", "availableAt", "createdAt", "updatedAt") VALUES ('${newId()}', '${T}', '${companyA}', '${adviser}', 'Party', '${adviser}', 'ATTACHMENT', 'quillfeather.pdf', 'application/pdf', 10, repeat('a', 64), '${newId()}', 't/${T}/c/${companyA}/2026/${newId()}', 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], '${PEOPLE.sara}', now(), now(), now());
      COMMIT`)
    const search = async (who: Person) => { const found = await ok(who, 'GET', '/search?q=quillfeather&type=Message'); return [found.results.length, found.total, found.counts.length] }
    const status = async (who: Person, url: string) => (await app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })).statusCode
    const doors = async (who: Person) => ({
      today: (await rowsOf(who)).filter((row) => row[1] === adviser).length,
      chats: (await chatsOf(who)).filter((id) => id === adviser).length,
      page: await status(who, `/threads/Party/${adviser}`),
      papers: await status(who, `/files/documents?recordType=Party&recordId=${adviser}`),
      search: await search(who),
    })
    const [open, shut] = [{ today: 1, chats: 1, page: 200, papers: 200, search: [1, 1, 1] }, { today: 0, chats: 0, page: 404, papers: 404, search: [0, 0, 0] }]
    expect([await doors('fia'), await doors('bob'), await doors('sara')]).toEqual([open, shut, shut])

    // It buys a jacket: a customer too now. Its own conversation stays where it was.
    const roles = async (who: Person, to: string[]) => {
      const [{ version }] = (await admin('SELECT version FROM "Party" WHERE id = $1', [adviser])) as [{ version: number }]
      return (await app.inject({ method: 'PATCH', url: `/parties/${adviser}`, headers: { 'x-test-session': who, 'idempotency-key': `oa-roles-${++serial}-${newId()}` }, payload: { roles: to, version } })).statusCode
    }
    expect(await roles('sara', ['CONSULTANT', 'SUPPLIER', 'CUSTOMER'])).toBe(200)
    expect([await doors('fia'), await doors('bob'), await doors('sara')]).toEqual([open, shut, shut])
    // The role that keeps it is taken off by somebody who reads it already.
    expect(await roles('sara', ['SUPPLIER', 'CUSTOMER'])).toBe(409)
    expect(await doors('sara')).toEqual(shut)
    expect(await roles('fia', ['SUPPLIER', 'CUSTOMER'])).toBe(200)
  })

  it('a supplier’s yes to a question of ours, with nothing beside it, rings for nobody; a yes with words does', async () => {
    const before = await bells(supplier)
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1`, [supplier])
    const answered = async (words: string | null) => {
      const id = newId()
      await admin(`BEGIN; SET LOCAL session_replication_role = replica;
        INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, answer, "typedName", "answeredAt", "createdAt", "updatedAt") VALUES ('${id}', '${T}', '${companyA}', 'Party', '${supplier}', '${supplier}', 'SAMPLE', 'Made-up: is it right?', now(), 'APPROVED', ${words === null ? 'NULL' : `'${words}'`}, 'Made-up supplier', now(), now(), now()); COMMIT`)
      await wrote({ type: 'Party', id: supplier }, 'INBOUND', ['Made-up sample: approved.', words].filter(Boolean).join(' '), 'Made-up supplier', id)
    }
    await answered(null)
    expect(await bells(supplier)).toEqual(before)
    await answered('Made-up: yes, but the lining comes later.')
    expect(await bells(supplier)).toEqual({ ...before, bob: before.bob + 1 })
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

  it('who invited them has left: whoever may invite people to this record hears it, never nobody; a colleague who follows it is enough', async () => {
    const [gone, order, CARRIER] = [newId(), seedUuid(NS, 'sales:SO1'), 'made-up.carrier@example.com']
    await admin(`BEGIN; SET LOCAL session_replication_role = replica;
      INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ('${gone}', '${T}', 'gone@outside-asks.example.com', 'Made-up who left', 'DEACTIVATED', 'en');
      INSERT INTO "RecordShare" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", email, permissions, "expiresAt", "createdById", "createdAt", "updatedAt") VALUES ('${newId()}', '${T}', '${companyA}', 'SalesOrder', '${order}', '${customer}', '${CARRIER}', '{VIEW,COMMENT}', now() + interval '5 days', '${gone}', now(), now()); COMMIT`)
    await wrote({ type: 'SalesOrder', id: order }, 'INBOUND', 'Made-up: the carrier asks.', CARRIER)
    // Sales keeps the orders; the buyer may invite people too, but not to an order.
    expect(await bells(order)).toEqual({ bob: 0, sara: 1, fia: 0 })
    await admin(`UPDATE "Notification" SET "readAt" = now() WHERE "recordId" = $1`, [order])
    await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, muted) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE', false)`, [newId(), T, order, PEOPLE.sara])
    await wrote({ type: 'SalesOrder', id: order }, 'INBOUND', 'Made-up: the carrier asks again.', CARRIER)
    expect(await bells(order)).toEqual({ bob: 0, sara: 1, fia: 0 })
  })
})
