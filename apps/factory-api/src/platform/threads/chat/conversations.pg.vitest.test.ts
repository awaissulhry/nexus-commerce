import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedOwrChat } from '../../../../../../packages/factory-db/seed/owr-chat-rest'
import { seed as seedPortalSales } from '../../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor, command } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { writeQuietLine } from '../quiet-lines'

/**
 * owr-s1-1 step 2 (S1 THE CHAT; LF2 plan/S1-contract.md § 2): the office's chat list and its top-bar count, through the app's real
 * routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), on the factory-db
 * seeds up to owr-b-1's chat rows (P1's orders SEED-SO-0001…0003, its SENT request SEED-RQ-0001, the ACCEPTED SEED-RQ-0002 that made
 * SEED-SO-0002, its REFUSED SEED-RQ-0003, its DRAFTs; P1's groups "Sizes and fit" and "Logos 2027"). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/conversations`.
 */

vi.setConfig({ testTimeout: 180_000 })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s1-conversations'
const id = (key: string): string => seedUuid(NS, key)
const tenant = id('tenant')
const P1 = id('party:P1')
const P3 = id('party:P3')

const PEOPLE = { outsider: newId(), designer: newId(), admin: newId(), salesOfB: newId() }
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const office = (actorId: string, ...grants: Grant[]) => (): SessionContext => ({ audience: 'office', tenantId: tenant, actorId, grants })
let SESSIONS: Record<string, () => SessionContext> = {}

type Json = Record<string, any>
const run = randomBytes(4).toString('hex')
let serial = 0
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })
const post = (who: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-test-session': who, 'idempotency-key': `owr-cv-${run}-${++serial}` } })
const key = (row: Json): string => `${row.key.recordType}:${row.key.recordId}`

/** Every page of the list for a reader and tab, `limit` rows a page. */
async function allPages(who: string, tab: string, limit: number): Promise<Json[]> {
  const rows: Json[] = []
  let cursor: string | null = null
  for (let page = 0; page < 500; page += 1) {
    const answer = await get(who, `/chat/conversations?tab=${tab}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    expect(answer.statusCode, answer.body).toBe(200)
    rows.push(...answer.json().rows)
    cursor = answer.json().nextCursor
    if (!cursor) break
  }
  return rows
}

/** Rows written with the database's rules off (replica): what the reads read. */
async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await db.admin.query(row.sql, row.values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

const seeded = { owner: '', so1: '', so2: '', so3: '', rq1: '', rq2: '', rq3: '', drafts: [] as string[], sizes: '', logos: '', gone: newId(), companyA: '' }

beforeAll(async () => {
  db = await migratedDatabase('owr_s1_conversations')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  const core = await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  await seedPortalSales({ db: database, namespace: NS })
  const chat = await seedOwrChat({ db: database, namespace: NS })
  seeded.owner = core.actorId
  seeded.sizes = chat.groupIds.sizes
  seeded.logos = chat.groupIds.logos
  const order = async (number: string) => (await admin<{ id: string; companyId: string }>(`SELECT id, "companyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2`, [tenant, number]))[0]!
  const so1 = await order('SEED-SO-0001')
  seeded.so1 = so1.id
  seeded.companyA = so1.companyId
  seeded.so2 = (await order('SEED-SO-0002')).id
  seeded.so3 = (await order('SEED-SO-0003')).id
  const request = async (number: string) => (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = $2`, [tenant, number]))[0]!.id
  seeded.rq1 = await request('SEED-RQ-0001')
  seeded.rq2 = await request('SEED-RQ-0002')
  seeded.rq3 = await request('SEED-RQ-0003')
  seeded.drafts = (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND status = 'DRAFT'`, [tenant])).map((row) => row.id)
  await planted([
    ...Object.entries(PEOPLE).map(([name, userId]) => ({
      sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`,
      values: [userId, tenant, `cv.${name}@example.com`, `Made-up ${name}`],
    })),
    // The designer is ON SEED-SO-0001 only (a follow), and holds orders.view.own (the owb- R20 wall).
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, values: [newId(), tenant, seeded.so1, PEOPLE.designer] },
    // A deleted group of P1 (its owner a member): never a row.
    { sql: `INSERT INTO "ChatGroup" (id, "tenantId", "companyId", "partyId", name, tone, icon, "createdById", "createdAt", "updatedAt", "deletedAt", "deletedById") VALUES ($1, $2, NULL, $3, 'Made-up gone', 'red', 'flag', $4, now(), now(), now(), $4)`, values: [seeded.gone, tenant, P1, seeded.owner] },
    { sql: `INSERT INTO "ChatGroupMember" (id, "tenantId", "groupId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $5, now())`, values: [newId(), tenant, seeded.gone, P1, seeded.owner] },
  ])
  const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view']
  SESSIONS = {
    owner: office(seeded.owner, grant([...READER, 'orders.view', 'threads.groups.manage', 'threads.groups.manageOwn'])),
    outsider: office(PEOPLE.outsider, grant([...READER, 'orders.view'])),
    designer: office(PEOPLE.designer, grant([...READER, 'orders.view.own'])),
    admin: office(PEOPLE.admin, grant(['home.view', 'threads.read', 'files.read'])),
    salesOfB: office(PEOPLE.salesOfB, grant([...READER, 'orders.view', 'threads.groups.manageOwn'], [P3])),
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
  // Two notes: SEED-SO-0003 first, SEED-SO-0001 after it (the newest).
  for (const [orderId, body] of [[seeded.so3, 'Made-up: the leather arrived.'], [seeded.so1, 'Made-up: please check the sizes.']] as const) {
    const note = await post('owner', `/threads/SalesOrder/${orderId}/notes`, { body })
    expect(note.statusCode, note.body).toBe(201)
  }
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the office chat list', () => {
  it('every order the reader may read is listed, also with no message; a sent request with no order too', async () => {
    const keys = (await allPages('owner', 'ORDERS', 50)).map(key)
    for (const orderId of [seeded.so1, seeded.so2, seeded.so3]) expect(keys).toContain(`SalesOrder:${orderId}`)
    expect(keys).toContain(`PortalOrderRequest:${seeded.rq1}`)
    // A request that became an order (its order is the chat), and a refused one (not SENT), are no rows of their own.
    expect(keys).not.toContain(`PortalOrderRequest:${seeded.rq2}`)
    expect(keys).not.toContain(`PortalOrderRequest:${seeded.rq3}`)
  })

  it('chats with a message come first, newest first; then no-message chats newest first', async () => {
    const rows = await allPages('owner', 'ORDERS', 50)
    expect(rows[0]!.key).toEqual({ recordType: 'SalesOrder', recordId: seeded.so1 })
    expect(rows[1]!.key).toEqual({ recordType: 'SalesOrder', recordId: seeded.so3 })
    const firstEmpty = rows.findIndex((row) => row.last === null)
    if (firstEmpty >= 0) expect(rows.slice(firstEmpty).every((row) => row.last === null)).toBe(true)
    const withMessage = firstEmpty >= 0 ? rows.slice(0, firstEmpty) : rows
    for (let index = 1; index < withMessage.length; index += 1) expect(Date.parse(withMessage[index - 1]!.last.at)).toBeGreaterThanOrEqual(Date.parse(withMessage[index]!.last.at))
    expect(rows[0]!.last).toMatchObject({ kind: 'TEXT', excerpt: 'Made-up: please check the sizes.', author: { you: true, hidden: false } })
  })

  it('the cursor pages across both parts with no row twice or lost', async () => {
    for (const tab of ['ALL', 'ORDERS', 'GROUPS']) {
      const big = (await allPages('owner', tab, 50)).map(key)
      const small = (await allPages('owner', tab, 2)).map(key)
      expect(small, tab).toEqual(big)
      expect(new Set(small).size, tab).toBe(small.length)
    }
  })

  it('a DRAFT order and a draft request are never listed', async () => {
    expect(seeded.drafts.length).toBeGreaterThan(0)
    const keys = (await allPages('owner', 'ALL', 50)).map(key)
    for (const draft of seeded.drafts) expect(keys).not.toContain(`PortalOrderRequest:${draft}`)
  })

  it('the groups tab holds General rows and groups (never a deleted one); an office row carries companyId and party { id, name }', async () => {
    const rows = await allPages('owner', 'GROUPS', 50)
    expect(rows.every((row) => row.kind === 'GENERAL' || row.kind === 'GROUP')).toBe(true)
    const keys = rows.map(key)
    expect(keys).toContain(`ChatGroup:${seeded.sizes}`)
    expect(keys).toContain(`ChatGroup:${seeded.logos}`)
    expect(keys).not.toContain(`ChatGroup:${seeded.gone}`)
    const sizes = rows.find((row) => row.key.recordId === seeded.sizes)!
    expect(sizes).toMatchObject({ kind: 'GROUP', title: { groupName: 'Sizes and fit' }, picture: { kind: 'GROUP', tone: 'blue', icon: 'layers' }, memberCount: 2, last: null, unread: 0 })
    expect(sizes).toHaveProperty('companyId')
    expect(sizes.party).toMatchObject({ id: P1 })
    expect(typeof sizes.party.name).toBe('string')
    const order = (await allPages('owner', 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so1)!
    expect(order).toMatchObject({ companyId: seeded.companyA, party: { id: P1 }, title: { ref: 'SEED-SO-0001' }, picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: seeded.so1 } })
    expect(order.life).toMatchObject({ life: expect.any(String) })
    expect(JSON.stringify(rows)).not.toContain('"amount"')
  })

  it('ORDER WALL: neither orders.view nor orders.view.own → no order row, count 0', async () => {
    const rows = await allPages('admin', 'ALL', 50)
    expect(rows.filter((row) => row.kind === 'ORDER')).toEqual([])
    const count = await get('admin', '/chat/count')
    expect(count.statusCode, count.body).toBe(200)
    expect(count.json()).toMatchObject({ unread: 0, mentions: 0 })
  })

  it('ORDER WALL: orders.view.own lists only his orders', async () => {
    const keys = (await allPages('designer', 'ORDERS', 50)).map(key)
    expect(keys).toEqual([`SalesOrder:${seeded.so1}`])
  })

  it('GROUP WALL: an office person outside a group without the D2 roles neither lists nor counts it', async () => {
    const before = (await get('outsider', '/chat/count')).json()
    const note = await post('owner', `/threads/ChatGroup/${seeded.sizes}/notes`, { body: 'Made-up: a note in the group.' })
    expect(note.statusCode, note.body).toBe(201)
    expect((await allPages('outsider', 'ALL', 50)).map(key).filter((value) => value.startsWith('ChatGroup:'))).toEqual([])
    expect((await get('outsider', '/chat/count')).json()).toEqual(before)
    // The owner (threads.groups.manage) lists it, now with its last line.
    const sizes = (await allPages('owner', 'GROUPS', 50)).find((row) => row.key.recordId === seeded.sizes)!
    expect(sizes.last).toMatchObject({ excerpt: 'Made-up: a note in the group.' })
  })

  it('a person limited to customer B lists nothing of customer A', async () => {
    const rows = await allPages('salesOfB', 'ALL', 50)
    for (const row of rows) expect(row.party?.id ?? null, key(row)).not.toBe(P1)
    const text = JSON.stringify(rows)
    for (const marker of [P1, seeded.so1, seeded.so2, seeded.so3, seeded.rq1, seeded.sizes, 'SEED-SO-0001', 'Sizes and fit', 'please check the sizes']) expect(text).not.toContain(marker)
    const count = await get('salesOfB', '/chat/count')
    expect(count.statusCode).toBe(200)
    expect(count.body).not.toContain(P1)
  })

  it('a quiet line is never `last`, never unread; a list read writes no read row', async () => {
    const note = await post('owner', `/threads/SalesOrder/${seeded.so2}/notes`, { body: 'Made-up: it ships soon.' })
    expect(note.statusCode, note.body).toBe(201)
    const before = (await allPages('outsider', 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so2)!
    expect(before.last.messageId).toBe(note.json().message.id)
    const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: seeded.owner, grants: [], requestId: newId() })
    await command(caller, { name: 'threads.quietLine', input: { test: run } }, async (tools) => writeQuietLine(tools, { record: { type: 'SalesOrder', id: seeded.so2 }, eventKey: 'quiet.lineAdded', eventArgs: { lineId: newId() }, actorId: seeded.owner }))
    const marks = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ThreadRead" WHERE "tenantId" = $1`, [tenant])
    const after = (await allPages('outsider', 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so2)!
    expect(after.last.messageId).toBe(note.json().message.id)
    expect(after.unread).toBe(before.unread)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ThreadRead" WHERE "tenantId" = $1`, [tenant]))[0]!.n).toBe(marks[0]!.n)
  })

  it('UNREAD lists only chats with unread messages; unreadChats counts them', async () => {
    const answer = await get('outsider', '/chat/conversations?tab=UNREAD&limit=50')
    expect(answer.statusCode).toBe(200)
    expect(answer.json().rows.length).toBeGreaterThan(0)
    expect(answer.json().rows.every((row: Json) => row.unread > 0)).toBe(true)
    expect(answer.json().unreadChats).toBeGreaterThanOrEqual(answer.json().rows.length)
  })

  it('a cursor that is not ours is refused (400)', async () => {
    expect((await get('owner', '/chat/conversations?cursor=not-a-cursor')).statusCode).toBe(400)
  })
})

describe('the top-bar count', () => {
  it('count stops at 500 threads (`capped`)', async () => {
    // 501 group threads of P1, each with a note of another person (made with the database's rules off).
    await planted([
      {
        sql: `WITH g AS (
                INSERT INTO "ChatGroup" (id, "tenantId", "companyId", "partyId", name, tone, icon, "createdById", "createdAt", "updatedAt")
                SELECT gen_random_uuid(), $1, NULL, $2, 'Made-up group ' || n, 'blue', 'users', $3, now(), now() FROM generate_series(1, 501) n
                RETURNING id
              ), t AS (
                INSERT INTO "Thread" (id, "tenantId", "companyId", "siteId", "partyId", "recordType", "recordId", "replyToken", status, "createdAt", "updatedAt", "lastMessageAt")
                SELECT gen_random_uuid(), $1, NULL, NULL, $2, 'ChatGroup', g.id, md5(random()::text || g.id::text), 'OPEN', now(), now(), now() FROM g
                RETURNING id
              )
              INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt")
              SELECT gen_random_uuid(), $1, t.id, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $4, 'Made-up outsider', 'Made-up note.', '{}', '{}', now(), now() FROM t`,
        values: [tenant, P1, seeded.owner, PEOPLE.outsider],
      },
    ])
    const count = await get('owner', '/chat/count')
    expect(count.statusCode, count.body).toBe(200)
    expect(count.json().capped).toBe(true)
    expect(count.json().unread).toBeGreaterThanOrEqual(500)
    // Someone outside those groups (no D2 roles) is not capped by them.
    expect((await get('outsider', '/chat/count')).json().capped).toBe(false)
  })
})
