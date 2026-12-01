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
 *   GW-5  a deleted group: a member still reads it; a new note is refused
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

const PEOPLE = { member: newId(), outsider: newId(), sales: newId(), salesOfB: newId(), outsideBuyerB: newId() }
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
  // The group was deleted before its first note: refused (a write on a deleted group), so plant the thread and one note for GW-5.
  expect(onLogos.statusCode).toBe(403)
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

describe('GW-5: a deleted group', () => {
  it('a member still reads it; a new note is refused', async () => {
    for (const who of ['member', 'owner']) {
      const read = await get(who, `/threads/ChatGroup/${seeded.logos}`)
      expect(read.statusCode, `${who}: ${read.body}`).toBe(200)
      expect(read.body).toContain('logos for next year')
      const refused = await post(who, `/threads/ChatGroup/${seeded.logos}/notes`, { body: 'Made-up: one more?' })
      expect(refused.statusCode, who).toBe(403)
    }
    // Someone outside it still reads nothing of it.
    expect((await get('outsider', `/threads/ChatGroup/${seeded.logos}`)).statusCode).toBe(404)
    const count = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [seeded.logos])
    expect(count[0]!.n).toBe(1)
  })
})
