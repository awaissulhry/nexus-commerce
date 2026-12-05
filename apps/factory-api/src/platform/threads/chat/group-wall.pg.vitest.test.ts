import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedOwrChat } from '../../../../../../packages/factory-db/seed/owr-chat-rest'
import { seed as seedPortalAuth } from '../../../../../../packages/factory-db/seed/portal-auth'
import { seed as seedPortalSales } from '../../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { systemContext } from '../../outbox/system'
import { rebuildIndex } from '../../search/indexing'
import { loadIndexers } from '../../search/registry'
import { createFilesRuntime, useFiles } from '../../files/service'
import type { Gateway } from '../../gateway/gateway'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owr-s1-1 step 1 (S1 THE CHAT; LF2 plan.md § 3 D2 a; lead's answer 1): the group wall INSIDE the threads' mayOnThread, through the
 * app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), on
 * the factory-db seeds up to owr-b-1's chat rows: customer P1 has two groups — "Sizes and fit" (P1's buyer and the owner in it) and
 * "Logos 2027" (the owner in it). Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/group-wall`.
 *
 *   GW-1  an office person outside the group without the D2 roles: the thread, a note and the pins are refused (404 / not found)
 *   GW-2  the group's files: GET /files of the group and GET /files/:id (+ download) refused for that person; a member opens it
 *   GW-3  sales (threads.groups.manageOwn) reads every group of the customer it reaches; sales limited to customer B reads none
 *   GW-4  the portal: customer B's buyer reads nothing of A's group (thread, files); a portal person of A outside the group without
 *         portal.chatGroups.manage reads nothing; A's buyer (a member) reads it
 *   GW-5  owr-s1-l48 (P chat.js:227 "The group and its messages go away for everyone. The history keeps who deleted it and when."):
 *         a deleted group answers at every door exactly as an id that never existed — before the delete each door opens; its rows
 *         stay; only its own history (audit.read) still reads it; a file carried to an order keeps the order's own access
 */

vi.setConfig({ testTimeout: 120_000 })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s1-group-wall'
const id = (key: string): string => seedUuid(NS, key)
const tenant = id('tenant')
const P1 = id('party:P1')
const P3 = id('party:P3')

const PEOPLE = { member: newId(), outsider: newId(), sales: newId(), salesOfB: newId(), outsideBuyerB: newId(), auditorOfP1: newId() /* owr-s1-l48 */ }
const OFFICE: Permission[] = ['home.view', 'files.read', 'files.upload', 'threads.read', 'threads.post', 'parties.view'] as Permission[]
const grant = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (actorId: string, ...grants: Grant[]) => (): SessionContext => ({ audience: 'office', tenantId: tenant, actorId, grants })
const portal = (actorId: string, partyId: string, more: readonly Permission[] = []) => (): SessionContext => ({ audience: 'partner', tenantId: tenant, actorId, partyId, grants: [grant(['threads.read', 'files.read', 'portal.comment', ...more] as Permission[], [partyId])] })
let SESSIONS: Record<string, () => SessionContext> = {}

type Json = Record<string, any>
const run = randomBytes(4).toString('hex')
let serial = 0
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })
const post = (who: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-test-session': who, 'idempotency-key': `owr-gw-${run}-${++serial}` } })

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

const seeded = { sizes: '', logos: '', owner: '', buyer: '', viewer: '', file: '' }

beforeAll(async () => {
  db = await migratedDatabase('owr_s1_group_wall')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  const core = await seedCore({ db: database, namespace: NS })
  await seedFiles({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  await seedPortalSales({ db: database, namespace: NS })
  const portalAuth = await seedPortalAuth({ db: database, namespace: NS })
  const chat = await seedOwrChat({ db: database, namespace: NS })
  seeded.sizes = chat.groupIds.sizes
  seeded.logos = chat.groupIds.logos
  seeded.owner = core.actorId
  seeded.buyer = portalAuth.userIds.p1Buyer
  seeded.viewer = portalAuth.userIds.p1Viewer
  const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [tenant]))[0]!.id
  seeded.file = newId()
  await planted([
    ...Object.entries(PEOPLE).map(([key, userId]) => ({
      sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`,
      values: [userId, tenant, `gw.${key}@example.com`, `Made-up ${key}`],
    })),
    // The member: an office person in "Sizes and fit" and in "Logos 2027", WITHOUT the D2 roles (no threads.groups.*).
    { sql: `INSERT INTO "ChatGroupMember" (id, "tenantId", "groupId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), tenant, seeded.sizes, P1, PEOPLE.member, seeded.owner] },
    { sql: `INSERT INTO "ChatGroupMember" (id, "tenantId", "groupId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), tenant, seeded.logos, P1, PEOPLE.member, seeded.owner] },
    // "Logos 2027" deleted by the owner (the thread and its messages stay).
    { sql: `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2 WHERE id = $1`, values: [seeded.logos, seeded.owner] },
    // A file of "Sizes and fit", shared with P1.
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
            VALUES ($1, $2, NULL, 'ChatGroup', $3, 'DOCUMENT', 'Made-up size chart.pdf', 'application/pdf', 100, $4, $5, $6, 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], $7, now())`,
      values: [seeded.file, tenant, seeded.sizes, createHash('sha256').update(seeded.file).digest('hex'), store, `t/${tenant}/chat/${newId()}`, P1],
    },
  ])
  SESSIONS = {
    owner: office(seeded.owner, grant([...OFFICE, 'threads.groups.manage', 'threads.groups.manageOwn'] as Permission[])),
    member: office(PEOPLE.member, grant(OFFICE)),
    outsider: office(PEOPLE.outsider, grant(OFFICE)),
    sales: office(PEOPLE.sales, grant([...OFFICE, 'threads.groups.manageOwn'] as Permission[])),
    salesOfB: office(PEOPLE.salesOfB, grant([...OFFICE, 'threads.groups.manageOwn'] as Permission[], [P3])),
    buyerA: portal(seeded.buyer, P1, ['portal.chatGroups.manage'] as Permission[]),
    viewerA: portal(seeded.viewer, P1),
    buyerB: portal(PEOPLE.outsideBuyerB, P3, ['portal.chatGroups.manage'] as Permission[]),
    // owr-s1-l48: an office person limited to customer A who reads its audit (and its groups by the role): the delete stays in the history.
    auditorOfP1: office(PEOPLE.auditorOfP1, grant([...OFFICE, 'audit.read', 'threads.groups.manageOwn'] as Permission[], [P1])),
  }
  // F1 (end run 1, GW-2 / GW-4: 500 where 404 is due): the download route asks for the process's file store before it reads the file.
  // This app has none (no environment), so a refused download answered 500 before the wall could refuse. A store that NO case
  // reaches (every download here is a refusal): the wall answers first; a call would throw and say so.
  const unreached = new Proxy({}, { get: () => () => { throw new Error('group-wall: no case reaches the file store') } }) as unknown as Gateway
  useFiles(createFilesRuntime({ gateway: unreached, local: null }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
  // The group's conversation starts with the owner's note (the thread is made with its first message).
  const first = await post('owner', `/threads/ChatGroup/${seeded.sizes}/notes`, { body: 'Made-up: the new size chart is in this group.' })
  expect(first.statusCode, first.body).toBe(201)
  const onLogos = await post('owner', `/threads/ChatGroup/${seeded.logos}/notes`, { body: 'Made-up: logos for next year.' })
  // The group was deleted before its first note: not found (owr-s1-l48: a deleted group is gone), so plant the thread and one note for GW-5.
  expect(onLogos.statusCode).toBe(404)
  const thread = newId()
  await planted([
    { sql: `INSERT INTO "Thread" (id, "tenantId", "companyId", "siteId", "partyId", "recordType", "recordId", "replyToken", status, "createdAt", "updatedAt", "lastMessageAt") VALUES ($1, $2, NULL, NULL, $3, 'ChatGroup', $4, $5, 'OPEN', now(), now(), now())`, values: [thread, tenant, P1, seeded.logos, `rt-${newId()}`] },
    { sql: `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "attachmentFileIds", "mentionedUserIds", at, "createdAt") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $4, 'Seed Owner', 'Made-up: logos for next year.', '{}', '{}', now(), now())`, values: [newId(), tenant, thread, seeded.owner] },
  ])
}, 900_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('GW-1: an office person outside the group without the D2 roles', () => {
  it('GET /threads/ChatGroup/:id → 404, POST …/notes refused, GET …/pins refused', async () => {
    const read = await get('outsider', `/threads/ChatGroup/${seeded.sizes}`)
    expect(read.statusCode, read.body).toBe(404)
    expect(read.body).not.toContain('Sizes and fit')
    expect(read.body).not.toContain('size chart')
    expect((await post('outsider', `/threads/ChatGroup/${seeded.sizes}/notes`, { body: 'Can I write here?' })).statusCode).toBe(404)
    expect((await get('outsider', `/threads/ChatGroup/${seeded.sizes}/pins`)).statusCode).toBe(404)
    expect((await get('outsider', `/threads/ChatGroup/${seeded.sizes}/followers`)).statusCode).toBe(404)
    expect((await get('outsider', `/records/ChatGroup/${seeded.sizes}/summary`)).statusCode).toBe(404)
  })

  it('the member (no D2 roles) and the owner read it', async () => {
    for (const who of ['member', 'owner']) {
      const read = await get(who, `/threads/ChatGroup/${seeded.sizes}`)
      expect(read.statusCode, `${who}: ${read.body}`).toBe(200)
      expect(read.body).toContain('the new size chart is in this group')
    }
    expect((await post('member', `/threads/ChatGroup/${seeded.sizes}/notes`, { body: 'Made-up: thank you.' })).statusCode).toBe(201)
  })
})

describe('GW-2: the group\'s files keep the wall (GET /files, by id, download)', () => {
  it('refused for the person outside the group; a member without the D2 roles opens the same file (200)', async () => {
    // A record out of reach lists nothing (files.ts listFiles: the office's record scope first).
    const list = await get('outsider', `/files?recordType=ChatGroup&recordId=${seeded.sizes}`)
    expect(list.statusCode, list.body).toBe(200)
    expect(list.json().files).toEqual([])
    expect(list.body).not.toContain('size chart')
    const listed = await get('member', `/files?recordType=ChatGroup&recordId=${seeded.sizes}`)
    expect(listed.json().files.map((file: Json) => file.id)).toContain(seeded.file)
    const refused = await get('outsider', `/files/${seeded.file}`)
    expect(refused.statusCode, refused.body).toBe(404) // F1: say the answer when it is not the refusal
    const noDownload = await get('outsider', `/files/${seeded.file}/download`)
    expect(noDownload.statusCode, noDownload.body).toBe(404) // F1: say the answer when it is not the refusal
    const open = await get('member', `/files/${seeded.file}`)
    expect(open.statusCode, open.body).toBe(200)
    expect(open.body).toContain('Made-up size chart.pdf')
  })
})

describe('GW-3: sales reads every group of the customers it reaches (D2 a)', () => {
  it('sales with threads.groups.manageOwn reads; sales limited to customer B reads none of A\'s', async () => {
    expect((await get('sales', `/threads/ChatGroup/${seeded.sizes}`)).statusCode).toBe(200)
    const ofB = await get('salesOfB', `/threads/ChatGroup/${seeded.sizes}`)
    expect(ofB.statusCode).toBe(404)
    expect(ofB.body).not.toContain('Sizes and fit')
  })
})

describe('GW-4: the portal (brand wall + group wall)', () => {
  it('customer B\'s buyer reads nothing of A\'s group (portal thread, files)', async () => {
    const read = await get('buyerB', `/threads/ChatGroup/${seeded.sizes}`)
    expect([200, 404]).toContain(read.statusCode)
    if (read.statusCode === 200) expect(read.json()).toMatchObject({ thread: null, messages: [] })
    expect(read.body).not.toContain('Sizes and fit')
    expect(read.body).not.toContain('size chart')
    expect((await get('buyerB', `/files/${seeded.file}`)).statusCode).toBe(404)
    const list = await get('buyerB', `/files?recordType=ChatGroup&recordId=${seeded.sizes}`)
    expect(list.body).not.toContain('size chart')
  })

  it('a portal person of A outside the group without portal.chatGroups.manage reads nothing; A\'s buyer reads it', async () => {
    const viewer = await get('viewerA', `/threads/ChatGroup/${seeded.sizes}`)
    expect([200, 404]).toContain(viewer.statusCode)
    if (viewer.statusCode === 200) expect(viewer.json()).toMatchObject({ thread: null, messages: [] })
    const buyer = await get('buyerA', `/threads/ChatGroup/${seeded.sizes}`)
    expect(buyer.statusCode, buyer.body).toBe(200)
    // An office note never reaches the portal: the buyer reads the thread, not the note.
    expect(buyer.body).not.toContain('the new size chart is in this group')
  })
  // owr-s1-2 (the wall before any group write opens): a group's file for a PORTAL reader too — its people and the buyer only.
  it('owr-s1-2: a portal person of A outside the group (no portal.chatGroups.manage) neither lists nor opens a group file; the buyer does', async () => {
    const listed = await get('viewerA', `/files?recordType=ChatGroup&recordId=${seeded.sizes}`)
    expect(listed.statusCode, listed.body).toBe(200)
    expect(listed.json().files).toEqual([])
    expect(listed.body).not.toContain('size chart')
    expect((await get('viewerA', `/files/${seeded.file}`)).statusCode).toBe(404)
    expect((await get('viewerA', `/files/${seeded.file}/download`)).statusCode).toBe(404)
    const buyer = await get('buyerA', `/files/${seeded.file}`)
    expect(buyer.statusCode, buyer.body).toBe(200)
    expect(buyer.body).toContain('Made-up size chart.pdf')
    expect((await get('buyerA', `/files?recordType=ChatGroup&recordId=${seeded.sizes}`)).json().files.map((file: Json) => file.id)).toContain(seeded.file)
  })
})

describe('GW-5: a deleted group goes away for everyone (owr-s1-l48)', () => {
  /** A door's answer, as the reader sees it: the status and the error's code and words (a list's rows when it answers 200). */
  const answerOf = async (who: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown): Promise<Json> => {
    const response = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}), headers: { 'x-test-session': who, 'idempotency-key': `owr-gw-${run}-${++serial}` } })
    let body: Json = {}
    try {
      body = response.json()
    } catch {
      body = {}
    }
    return { status: response.statusCode, code: body.error?.code ?? null, words: body.error?.message ?? null, rows: body.files ?? body.items ?? body.hits ?? body.messages ?? null }
  }

  it('the seeded deleted group: nobody opens it, not even its member or the owner; its note stays in the database', async () => {
    for (const who of ['member', 'owner', 'outsider']) {
      expect((await get(who, `/threads/ChatGroup/${seeded.logos}`)).statusCode, who).toBe(404)
      expect((await post(who, `/threads/ChatGroup/${seeded.logos}/notes`, { body: 'Made-up: one more?' })).statusCode, who).toBe(404)
    }
    const count = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [seeded.logos])
    expect(count[0]!.n).toBe(1)
  })

  it('every door, before and after a real delete: open before; after, the same answer as an id that never existed', async () => {
    const WORD = `gonegroupword${run}`
    // A group of customer A made by the owner, a note in it, its member (no D2 roles), a file of it and that file carried to an order.
    const made = await post('owner', '/chat/groups', { partyId: P1, name: 'Made-up Gone soon' })
    expect(made.statusCode, made.body).toBe(201)
    const gone = made.json().group.key.recordId as string
    expect((await post('owner', `/threads/ChatGroup/${gone}/notes`, { body: `Made-up: the ${WORD} sketch is here.` })).statusCode).toBe(201)
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [tenant]))[0]!.id
    const order = (await admin<{ id: string; companyId: string }>(`SELECT id, "companyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY number LIMIT 1`, [tenant, P1]))[0]!
    const file = newId()
    const copy = newId()
    await planted([
      { sql: `INSERT INTO "ChatGroupMember" (id, "tenantId", "groupId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), tenant, gone, P1, PEOPLE.member, seeded.owner] },
      {
        sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
              VALUES ($1, $2, NULL, 'ChatGroup', $3, 'DOCUMENT', 'Made-up gone sketch.pdf', 'application/pdf', 100, $4, $5, $6, 'AVAILABLE', ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], $7, now())`,
        values: [file, tenant, gone, createHash('sha256').update(file).digest('hex'), store, `t/${tenant}/chat/${newId()}`, P1],
      },
      // "Use on…" carried it to the order before the delete: a copy of the order's own, naming its source (sourceFileId).
      {
        sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", "sourceFileId")
              VALUES ($1, $2, $3, 'SalesOrder', $4, 'DOCUMENT', 'Made-up gone sketch.pdf', 'application/pdf', 100, $5, $6, $7, 'AVAILABLE', ARRAY['OFFICE']::"FileAudience"[], $8, now(), $9)`,
        values: [copy, tenant, order.companyId, order.id, createHash('sha256').update(file).digest('hex'), store, `t/${tenant}/orders/${newId()}`, P1, file],
      },
    ])
    const system = () => callerFor(database, systemContext(tenant, `owr-gw-${newId()}`))
    await rebuildIndex(system(), await loadIndexers(fileURLToPath(new URL('../../..', import.meta.url))), { recordTypes: ['Message'], key: `owr-gw-index-${run}` })
    const searchHits = async (who: string): Promise<string[]> => ((await get(who, `/search?q=${WORD}&type=Message&limit=50`)).json().results as Json[]).map((row) => String(row.record?.id ?? ''))
    const never = newId()
    const doors = (group: string, fileId: string): [string, string, 'GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?][] => [
      ['office thread', 'member', 'GET', `/threads/ChatGroup/${group}`],
      ['office thread (the owner)', 'owner', 'GET', `/threads/ChatGroup/${group}`],
      ['office pins', 'member', 'GET', `/threads/ChatGroup/${group}/pins`],
      ['office note', 'owner', 'POST', `/threads/ChatGroup/${group}/notes`, { body: 'Made-up: after?' }],
      ['chat info', 'owner', 'GET', `/chat/threads/ChatGroup/${group}/info`],
      ['chat people', 'owner', 'GET', `/chat/threads/ChatGroup/${group}/people`],
      ['chat media', 'owner', 'GET', `/chat/threads/ChatGroup/${group}/media?kind=FILE`],
      ['chat search in the chat', 'owner', 'GET', `/chat/search?chat=ChatGroup:${group}&q=${WORD}`],
      ['the group\'s files', 'member', 'GET', `/files?recordType=ChatGroup&recordId=${group}`],
      ['a group file by id', 'member', 'GET', `/files/${fileId}`],
      ['a group file download', 'member', 'GET', `/files/${fileId}/download`],
      ['portal thread (the buyer)', 'buyerA', 'GET', `/threads/ChatGroup/${group}`],
      ['portal file by id (the buyer)', 'buyerA', 'GET', `/files/${fileId}`],
      ['rename', 'owner', 'PATCH', `/chat/groups/${group}`, { version: 1, name: 'Made-up back' }],
    ]
    // BEFORE: each door opens (a read answers 200; the note is written; the search finds it).
    for (const [door, who, method, url] of doors(gone, file).filter(([, , method]) => method === 'GET')) {
      if (door === 'a group file download') continue // no file store in this app: the download is only asked after the delete
      const before = await answerOf(who, method, url)
      expect(before.status, `before · ${door}`).toBe(200)
    }
    expect(await searchHits('owner')).toContain(gone)
    const orderFiles = async (who: string): Promise<Json[]> => (await get(who, `/files?recordType=SalesOrder&recordId=${order.id}`)).json().files as Json[]
    expect((await orderFiles('owner')).find((one) => one.id === copy)).toMatchObject({ origin: { recordType: 'ChatGroup', recordId: gone } })

    const deleted = await answerOf('owner', 'DELETE', `/chat/groups/${gone}?version=1`)
    expect(deleted.status, JSON.stringify(deleted)).toBe(204)

    // AFTER: every door answers as for a group that never existed (the never-made id gets the same file id's twin: a random one).
    const neverFile = newId()
    const pairs = doors(gone, file).map((door, index) => [door, doors(never, neverFile)[index]!] as const)
    for (const [[door, who, method, url, payload], [, , , neverUrl, neverPayload]] of pairs) {
      const after = await answerOf(who, method, url, payload)
      const none = await answerOf(who, method, neverUrl, neverPayload)
      expect(after, `after · ${door}`).toEqual(none)
      expect(after.status === 200 ? (after.rows ?? []) : [], `after · ${door}: nothing of it`).toEqual([])
    }
    expect(await answerOf('owner', 'DELETE', `/chat/groups/${gone}?version=2`)).toEqual(await answerOf('owner', 'DELETE', `/chat/groups/${never}?version=2`))
    expect(await searchHits('owner')).not.toContain(gone)
    // Lists already left it out (conversations); the portal's own feed: groups.pg.

    // A file carried to an order keeps the order's own access; only the group's door to it closed (its origin is no longer named).
    const carried = await get('owner', `/files/${copy}`)
    expect(carried.statusCode, carried.body).toBe(200)
    expect(carried.json().file.id).toBe(copy)
    const listed = (await orderFiles('owner')).find((one) => one.id === copy)
    expect(listed, 'the copy stays on the order').toBeDefined()
    expect(listed!.origin ?? null).toBeNull()
    expect((await get('member', `/files/${copy}`)).statusCode).toBe(200)

    // The history keeps who deleted it and when — for a person limited to customer A too (audit.read, the group's own rows only):
    const history = await get('auditorOfP1', `/audit/ChatGroup/${gone}`)
    expect(history.statusCode, history.body).toBe(200)
    expect((history.json().entries as Json[]).map((entry) => entry.action)).toEqual(expect.arrayContaining(['threads.chatGroup.create', 'threads.chatGroup.delete']))
    // … and that reader still opens nothing else of it: its thread and its file as an id that never existed.
    expect(await answerOf('auditorOfP1', 'GET', `/threads/ChatGroup/${gone}`)).toEqual(await answerOf('auditorOfP1', 'GET', `/threads/ChatGroup/${never}`))
    expect(await answerOf('auditorOfP1', 'GET', `/files/${file}`)).toEqual(await answerOf('auditorOfP1', 'GET', `/files/${neverFile}`))

    // Nothing is erased: the group's row (marked), its member, its note and its file stay in the database.
    expect((await admin<{ deletedAt: Date | null }>(`SELECT "deletedAt" FROM "ChatGroup" WHERE id = $1`, [gone]))[0]!.deletedAt).not.toBeNull()
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroupMember" WHERE "groupId" = $1 AND "endedAt" IS NULL`, [gone]))[0]!.n).toBeGreaterThanOrEqual(2)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."bodyText" LIKE $2`, [gone, `%${WORD}%`]))[0]!.n).toBe(1)
    expect((await admin<{ status: string }>(`SELECT status FROM "StoredFile" WHERE id = $1`, [file]))[0]!.status).toBe('AVAILABLE')
  })
})
