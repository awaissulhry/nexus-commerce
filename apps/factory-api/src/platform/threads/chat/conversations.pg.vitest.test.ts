import { waitingFrom } from '../first-day'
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

// owr-f1-cap: + lina (threads over P3 only, in three P3 groups of her own) and many (every P3 group: threads.groups.manage over P3).
const PEOPLE = { outsider: newId(), designer: newId(), admin: newId(), salesOfB: newId(), lina: newId(), many: newId() }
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
      // They have worked here for a year: what this file writes in the past is new to them (../first-day.ts).
      sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "createdAt") VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE', now() - interval '1 year')`,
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
    // owr-f1-cap
    lina: office(PEOPLE.lina, grant(READER, [P3])),
    many: office(PEOPLE.many, grant([...READER, 'threads.groups.manage'], [P3])),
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

  it('a sent order answered with a quote keeps its chat while the quote stands, and after it, or after a no, while the customer waits for an answer; then it is gone', async () => {
    const listed = async () => (await allPages('owner', 'ALL', 50)).find((row) => key(row) === `PortalOrderRequest:${seeded.rq1}`)
    const unread = async () => (await get('owner', '/chat/count')).json().unread as number
    const [quote, version, message] = [newId(), newId(), newId()]
    const before = await listed()
    expect(before).toMatchObject({ life: { life: 'SENT', note: null } })
    await planted([
      { sql: `INSERT INTO "Quote" SELECT q.* FROM (SELECT to_jsonb(o) || jsonb_build_object('id', $1::text, 'number', 'SEED-QT-9001', 'customerSeq', 9001, 'status', 'SENT') AS made FROM "Quote" o WHERE o."tenantId" = $2 LIMIT 1) one, jsonb_populate_record(NULL::"Quote", one.made) q`, values: [quote, tenant] },
      { sql: `INSERT INTO "QuoteVersion" SELECT v.* FROM (SELECT to_jsonb(o) || jsonb_build_object('id', $1::text, 'quoteId', $2::text, 'status', 'SENT', 'sentAt', now(), 'validUntil', '2099-01-22') AS made FROM "QuoteVersion" o WHERE o."tenantId" = $3 LIMIT 1) one, jsonb_populate_record(NULL::"QuoteVersion", one.made) v`, values: [version, quote, tenant] },
      { sql: `UPDATE "PortalOrderRequest" SET status = 'ACCEPTED', "decidedAt" = now(), "quoteId" = $2 WHERE id = $1`, values: [seeded.rq1, quote] },
    ])
    try {
      // The sent order it was, "A quote" beside it; its own chat, for nothing else is about it yet.
      expect(await listed()).toMatchObject({ key: before!.key, title: before!.title, life: { life: 'SENT', note: 'QUOTE' } })
      const count = await unread()
      const note = await post('owner', `/threads/PortalOrderRequest/${seeded.rq1}/notes`, { body: 'Made-up: we sent a quote.' })
      expect(note.statusCode, note.body).toBe(201)
      await planted([{ sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt") SELECT $1, $2, t.id, 'INBOUND', 'PARTNER', 'PORTAL', 'PARTY', 'Made-up buyer', 'Made-up: and in blue?', '{}', '{}', now() + interval '1 second', now() FROM "Thread" t WHERE t."recordType" = 'PortalOrderRequest' AND t."recordId" = $3`, values: [message, tenant, seeded.rq1] }])
      expect(await listed()).toMatchObject({ unread: 1, last: { excerpt: 'Made-up: and in blue?' } })
      expect(await unread()).toBe(count + 1)
      // It ended: its last day passed, the customer said no, or we refused the order. While nobody answered their question the chat stays; then it is gone.
      const theirs = `SELECT id FROM "Thread" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $2`
      for (const over of [`UPDATE "QuoteVersion" SET "validUntil" = '2020-01-22' WHERE "quoteId" = $1`, `UPDATE "Quote" SET status = 'DECLINED' WHERE id = $1`, `UPDATE "PortalOrderRequest" SET status = 'REFUSED', "refuseReason" = 'Made-up: no place this month' WHERE "quoteId" = $1`]) {
        await planted([{ sql: over, values: [quote] }])
        expect(await listed(), over).toMatchObject({ unread: 1, last: { excerpt: 'Made-up: and in blue?' } })
        expect(await unread(), over).toBe(count + 1)
        const answer = newId()
        await planted([{ sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt") SELECT $1, $4, t.id, 'OUTBOUND', 'PARTNER', 'PORTAL', 'USER', $3, 'Made-up sales', 'Made-up: yes, in blue too.', '{}', '{}', now() + interval '2 seconds', now() FROM (${theirs}) t`, values: [answer, seeded.rq1, PEOPLE.salesOfB, tenant] }])
        expect(await listed(), over).toBeUndefined()
        expect(await unread(), over).toBe(count)
        await planted([{ sql: `DELETE FROM "Message" WHERE id = $1`, values: [answer] }])
      }
    } finally {
      await planted([
        { sql: `UPDATE "PortalOrderRequest" SET status = 'SENT', "decidedAt" = NULL, "quoteId" = NULL, "refuseReason" = NULL WHERE id = $1`, values: [seeded.rq1] },
        { sql: `DELETE FROM "Message" WHERE "threadId" IN (SELECT id FROM "Thread" WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1)`, values: [seeded.rq1] },
        { sql: `UPDATE "Thread" SET "lastMessageAt" = NULL WHERE "recordType" = 'PortalOrderRequest' AND "recordId" = $1`, values: [seeded.rq1] },
      ])
    }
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

  it('owr-s1-c4b: a quiet line IS `last` (its event: key, who, line), never unread; a list read writes no read row', async () => {
    const note = await post('owner', `/threads/SalesOrder/${seeded.so2}/notes`, { body: 'Made-up: it ships soon.' })
    expect(note.statusCode, note.body).toBe(201)
    const before = (await allPages('outsider', 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so2)!
    expect(before.last.messageId).toBe(note.json().message.id)
    const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: seeded.owner, grants: [], requestId: newId() })
    await command(caller, { name: 'threads.quietLine', input: { test: run } }, async (tools) => writeQuietLine(tools, { record: { type: 'SalesOrder', id: seeded.so2 }, eventKey: 'quiet.lineAdded', eventArgs: { lineId: newId() }, actorId: seeded.owner }))
    const marks = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ThreadRead" WHERE "tenantId" = $1`, [tenant])
    const after = (await allPages('outsider', 'ORDERS', 50)).find((row) => row.key.recordId === seeded.so2)!
    // owr-s1-c4b (prototype chat.js:50): the quiet line is the chat's last line now — the office names who made it; a line of another
    // order: no line words; never an id in its args.
    expect(after.last.messageId).not.toBe(note.json().message.id)
    expect(after.last.event).toMatchObject({ key: 'quiet.lineAdded', line: null })
    // The office names who made it when that person has a login (a name + you); the seed's actor may have none (then null, the side).
    expect(after.last.event.who === null || (typeof after.last.event.who.name === 'string' && after.last.event.who.you === false)).toBe(true)
    expect(after.last.event.args).not.toHaveProperty('actorId')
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

// ---- owr-f1-cap (OWNER-YES.md, addendum 2026-12-01 16:21 "the chat count at the top": the Owner picked A) ---------------------
/**
 * "500+" (`capped`) only when the reader's OWN readable chats are more than 500: the walls before the cap. 502 groups of customer P3
 * with a note each (a minute ago) — lina (threads over P3, in none of them, no group right) may read none; many (threads.groups.manage
 * over P3) reads every one — and lina's three own P3 groups with a note each, an hour OLDER than all 502.
 */
describe('owr-f1-cap — the count walls before its cap', () => {
  const linaGroups: string[] = []

  beforeAll(async () => {
    const group = (name: string, ago: string) => `WITH g AS (
          INSERT INTO "ChatGroup" (id, "tenantId", "companyId", "partyId", name, tone, icon, "createdById", "createdAt", "updatedAt")
          SELECT gen_random_uuid(), $1, NULL, $2, ${name}, 'blue', 'users', $3, now(), now() FROM generate_series(1, $5::int) n
          RETURNING id
        ), t AS (
          INSERT INTO "Thread" (id, "tenantId", "companyId", "siteId", "partyId", "recordType", "recordId", "replyToken", status, "createdAt", "updatedAt", "lastMessageAt")
          SELECT gen_random_uuid(), $1, NULL, NULL, $2, 'ChatGroup', g.id, md5(random()::text || g.id::text), 'OPEN', now(), now(), now() - interval '${ago}' FROM g
          RETURNING id, "recordId"
        ), m AS (
          INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt")
          SELECT gen_random_uuid(), $1, t.id, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $4, 'Made-up outsider', 'Made-up note.', '{}', '{}', now() - interval '${ago}', now() FROM t
        )
        SELECT "recordId"::text AS id FROM t`
    await planted([{ sql: group(`'Made-up P3 group ' || n`, '1 minute'), values: [tenant, P3, seeded.owner, PEOPLE.outsider, 502] }])
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      const own = await db.admin.query(group(`'Made-up Lina group ' || n`, '1 hour'), [tenant, P3, seeded.owner, PEOPLE.outsider, 3])
      linaGroups.push(...own.rows.map((row: { id: string }) => row.id))
      for (const groupId of linaGroups) {
        await db.admin.query(`INSERT INTO "ChatGroupMember" (id, "tenantId", "groupId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, [newId(), tenant, groupId, P3, PEOPLE.lina, seeded.owner])
      }
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
    expect(linaGroups).toHaveLength(3)
  })

  it('a reader with a few own chats OLDER than 502 chats he may not read: his count is exactly his own chats, never "500+"', async () => {
    const count = await get('lina', '/chat/count')
    expect(count.statusCode, count.body).toBe(200)
    // Three own groups, one note each by another person: 3 unread, no mention; the 502 newer groups neither cap nor count.
    expect(count.json()).toEqual({ unread: 3, mentions: 0, capped: false })
    // The list (not changed by owr-f1-cap) lists her three groups and none of the 502.
    const groups = (await allPages('lina', 'GROUPS', 50)).filter((row) => row.key.recordType === 'ChatGroup').map((row) => row.key.recordId as string)
    expect(groups.sort()).toEqual([...linaGroups].sort())
  })

  it('a reader who may read more than 500 chats: "500+" (capped) and the count stops at 500 chats (one unread note each)', async () => {
    const count = await get('many', '/chat/count')
    expect(count.statusCode, count.body).toBe(200)
    // many reads 505 P3 groups (the 502 and lina's 3), each with one unread note: the 500 newest are counted, no more.
    expect(count.json()).toEqual({ unread: 500, mentions: 0, capped: true })
  })

  it('the wall holds: a reader of P1 only (the outsider: no group right) is neither capped nor counted by any of P3\'s groups', async () => {
    const before = (await get('outsider', '/chat/count')).json()
    expect(before.capped).toBe(false)
    // Lina's groups get one more note, by salesOfB (not the outsider: his own words never count for him): his answer does not move; lina's does.
    await planted(linaGroups.map((groupId) => ({
      sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt")
            SELECT gen_random_uuid(), $1, t.id, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $3, 'Made-up sales of B', 'Made-up second note.', '{}', '{}', now(), now() FROM "Thread" t WHERE t."recordType" = 'ChatGroup' AND t."recordId" = $2`,
      values: [tenant, groupId, PEOPLE.salesOfB],
    })))
    expect((await get('outsider', '/chat/count')).json()).toEqual(before)
    expect((await get('lina', '/chat/count')).json()).toEqual({ unread: 6, mentions: 0, capped: false })
  })
})
// ---- end owr-f1-cap

describe('who waits for us, for a colleague who began now (../first-day.ts)', () => {
  it('a group waits only with the floor in it, as in Sales › Customer replies: else its people talk among themselves', async () => {
    const group = seeded.sizes
    const [{ id: threadId, at }] = (await db.admin.query(`SELECT id, now() - interval '9 days' AS at FROM "Thread" WHERE "recordType" = 'ChatGroup' AND "recordId" = $1`, [group])).rows as [{ id: string; at: Date }]
    await planted([{ sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt") VALUES ($1, $2, $3, 'INBOUND', 'PARTNER', 'PORTAL', 'PARTY', 'Made-up buyer', 'Made-up: and the sizes?', '{}', '{}', $4, $4)`, values: [newId(), tenant, threadId, at] }])
    const now = new Date()
    const waits = () => database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => waitingFrom(client, newId(), now, [threadId]))
    expect([...(await waits()).keys()]).toEqual([])
    await planted([{ sql: `INSERT INTO "ChatFloorBridge" (id, "tenantId", "groupId", "partyId", "companyId", "openedById") VALUES ($1, $2, $3, $4, $5, $6)`, values: [newId(), tenant, group, newId(), newId(), newId()] }])
    // We never answered: from the sixtieth day before they began.
    expect(await waits()).toEqual(new Map([[threadId, { at: new Date(now.getTime() - 60 * 86_400_000), id: '00000000-0000-0000-0000-000000000000' }]]))
  })
})
