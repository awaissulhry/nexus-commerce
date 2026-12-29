import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct, seedDepartmentId } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { switchOnFloorChat } from '../../../modules/people/privacy/testing/performance-gate'
import { applySystemRoleChanges, systemRoleChanges } from '../../auth/roles/system-roles'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
// owr-s5-16 (E): the test file store, as the other upload PG tests set it (modules/production/instructions/instructions.pg): the files
// runtime on a local folder through the gateway — the uploads (POST /floor/chat/:key/files) and the photos' short links need it.
import { createFilesRuntime, useFiles } from '../../files/service'
import { createGateway } from '../../gateway/gateway'
import { testRedis, type TestRedis } from '../../outbox/testing'
import { createSecretsService } from '../../secrets/envelope'
import { localKeyProvider } from '../../secrets/local'
import { SITE_TODAY } from '../../../testing/site-day'
// owr-s5-8: the page size the older page walks by.
import { FLOOR_CHAT_LIMITS } from './rules'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * owr-s5-1 — the floor chat SERVER, on the local stack with the app's real routes: a throwaway PostgreSQL 17 database from the
 * migrations (the runtime logins, row-level security and the guards are real: the FloorRoom and Thread_chat_record guards, the
 * basket about check, Message_floor_mention), the factory-db seeds up to the line's calls (plant A1 names workers and its operator
 * acknowledged the notice; WO-0001 with its baskets and its order line; the help-call types include ASK_UNCLEAR and ASK_OTHER at A1;
 * plant B1 is another site). The FLOOR_CHAT gate is written as a made-up row (testing/performance-gate switchOnFloorChat).
 * Written, not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/floor/floor-chat`.
 *
 * Walls: the gate OFF → every route refused (409 gate/FLOOR_CHAT), the state says off; ON → the list order, a post, a resend made
 * once; the faces (You · a name where the site names workers · nameless at a station site); @ on a basket → ONE ask call; @ on
 * "everybody" → the chip, no call; tablets' My work never lists a chat message; a photo and a voice message carry a short link (a
 * file being checked none); a voice message over 2 minutes refused; a restricted order's basket hidden from a worker not given
 * it, "everybody" never names it; another site's key = unknown; a partner login reads nothing; no read row is written; no price
 * key and no customer name in any answer.
 */

let h: Harness
let app: FastifyInstance
let redis: TestRedis
let localRoot: string

const ns = 'floor-chat'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  actor: idOf('actor'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  sew1: idOf('site:A1:station:SEW-01'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  party: idOf('party:P1'),
  molding: seedDepartmentId(ns, 8),
  phone: newId(),
  phoneSession: newId(),
  leadTablet: newId(),
  otherSiteTablet: newId(),
  portalPerson: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan']),
  otherSite: floorAt(A.otherSiteTablet, A.operator, ['floor.work', 'production.scan'], A.siteB1, A.companyB),
  partner: { audience: 'partner', tenantId: A.tenant, actorId: A.portalPerson, partyId: A.party, grants: [{ permissions: ['threads.read', 'portal.comment'] as Permission[], companies: 'all', sites: 'all', parties: [A.party] }] } as unknown as SessionContext,
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only another module reaches). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `chat-${run}-${++keys}`
let events = 0
const clientId = () => `chat-${run}-${++events}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  bodies.push(response.body)
  return response.json()
}
async function no(session: string, method: 'GET' | 'POST', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error ?? response.json()
}
const refusalOf = (error: Json): string => String(error.issues?.[0]?.path ?? '')
/** Every floor chat answer the tests read: the wall test scans them all at the end. */
const bodies: string[] = []
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total|currency)[A-Za-z]*"\s*:/i
const CUSTOMER_NAMES = ['Seed Customer One', 'Seed Racing', 'S.r.l.']
const PERSON_KEYS = /"(userId|workerId|employeeId|authorId|actorId|deviceId|partyId)"\s*:/

const post = (session: string, key: string, payload: Json, status = 201) => ok(session, 'POST', `/floor/chat/${key}/messages`, { clientEventId: clientId(), ...payload }, status)
const messagesOf = (session: string, key: string) => ok(session, 'GET', `/floor/chat/${key}/messages`)
const orderOfBundle = async (bundleId: string): Promise<string> =>
  (await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1', [bundleId]))[0]!.id
const typeOf = async (code: string) => (await admin<{ id: string }>('SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND code = $2', [A.siteA1, code]))[0]!.id
const callsOf = async (bundleId: string, code: string) => (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "HelpCall" WHERE "bundleId" = $1 AND "typeId" = $2', [bundleId, await typeOf(code)]))[0]!.n
/**
 * A photo or a voice message of WO-0001 shared with A1's floor, AVAILABLE (as an upload leaves it), with a name that names a person.
 * owr-s5-9 `seconds`: a voice note's kept length (StoredFile.durationSeconds); left out: none (a voice kept before owr-s5-9).
 */
async function chatFile(kind: 'PHOTO' | 'AUDIO', contentType: string, seconds: number | null = null): Promise<string> {
  const id = newId()
  const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt", "durationSeconds")
     VALUES ($1, $2, $3, 'WorkOrder', $4, $5, 'Made-up Mario Bianchi.bin', $6, 100, $7, $8, $9, 'AVAILABLE', '{OFFICE,FLOOR}'::"FileAudience"[], $10, now(), $11)`,
    [id, A.tenant, A.companyA, A.wo1, kind, contentType, createHash('sha256').update(id).digest('hex'), store, `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`, A.siteA1, seconds],
  )
  return id
}
const readRows = async () => (await admin<{ n: number }>('SELECT (SELECT count(*) FROM "ThreadRead") + (SELECT count(*) FROM "MessageHide") AS n'))[0]!.n

let gateOffA1: (() => Promise<void>) | null = null

beforeAll(async () => {
  h = await startHarness('floor_chat')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // The operator's own phone (PHONE, their device) with a live session whose department pick is molding (no basket of WO-0001 is
  // there: the worker's list holds only what talk and need to know give) and whose station for calls is SEW-01; the leader's tablet;
  // a tablet at plant B1.
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  await replica('UPDATE "FloorSession" SET "departmentId" = $2, "stationId" = $3, "placeToldAt" = now() WHERE id = $1', [A.phoneSession, A.molding, A.sew1])
  // The team leader acknowledged the notice too (a copy of the operator's), so A1 names them in a message.
  await admin(
    'INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2',
    [A.lead, A.operator],
  )
  // owr-s5-16 (E): the tenant's file store (FAKE: the local folder, room for every call of this file in its rate limit) and the files
  // runtime, as instructions.pg sets them: without it an upload answers 503 "the file store is not available" and a photo has no link.
  if ((await admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])).length === 0) {
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), A.tenant])
  }
  // owr-s5-21: the seeds ALREADY make the tenant's file store (seed/andon → people → privacy → files: a FAKE R2 account), so the insert
  // above never runs, and the seeded account keeps the production rate of 60 calls a minute with a burst of 10. This file presigns far
  // more within its first seconds: a run on 2026-11-30 ledgered 12 presigns SUCCEEDED, then 47 REFUSED `rate_limited` (45 downloads, 2
  // uploads) — the owr-s5-8 PHOTO hit without its link and owr-s5-9's uploads answered 503 "the file store is not available". The
  // tenant's R2 account at test rates (as urgency-world, price-words.pg, portal-replies.pg do).
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  redis = testRedis()
  const connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-floor-chat-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await gateOffA1?.()
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await h?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('the gate OFF (every site starts closed)', () => {
  it('the state says off; every other floor chat route is refused in the gate\'s words (409 gate/FLOOR_CHAT)', async () => {
    expect(await ok('worker', 'GET', '/floor/chat/state')).toEqual({ on: false })
    for (const [method, url, payload] of [
      ['GET', '/floor/chat', undefined],
      ['GET', '/floor/chat/everybody/messages', undefined],
      ['GET', `/floor/chat/${A.bundle1}/messages`, undefined],
      // owr-s5-7 step 3: the search asks the gate too.
      ['GET', '/floor/chat/search?q=Made-up', undefined],
      ['POST', '/floor/chat/everybody/messages', { clientEventId: clientId(), text: 'Made-up hello' }],
      ['POST', '/floor/chat/everybody/files', { originalName: 'a.jpg', contentType: 'image/jpeg', sizeBytes: 10, sha256: 'a'.repeat(64) }],
    ] as const) {
      const error = await no('worker', method, url, payload, 409)
      expect(refusalOf(error), url).toBe('gate/FLOOR_CHAT')
    }
    // Nothing was made: no room, no message.
    expect(await admin('SELECT id FROM "FloorRoom" WHERE "siteId" = $1', [A.siteA1])).toHaveLength(0)
  })
})

describe('the gate ON at A1', () => {
  beforeAll(async () => {
    gateOffA1 = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })

  it('the state says on; the list holds "Floor · everybody" first, with no unread count', async () => {
    expect(await ok('worker', 'GET', '/floor/chat/state')).toEqual({ on: true })
    const list = await ok('worker', 'GET', '/floor/chat')
    expect(list.chats[0]).toMatchObject({ key: 'everybody', kind: 'EVERYBODY', title: null, sub: null, basketId: null })
    for (const row of list.chats) expect(Object.keys(row).sort()).toEqual(['basketId', 'key', 'kind', 'last', 'lastAt', 'picture', 'sub', 'title'])
  })

  it('a message to "everybody": the room is made (one per site), the message is an office note on its thread, never shared; a resend is made once', async () => {
    const clientEventId = clientId()
    const first = await ok('worker', 'POST', '/floor/chat/everybody/messages', { clientEventId, text: 'Made-up: the cutting table is free' }, 201)
    expect(first).toMatchObject({ key: 'everybody', ask: null })
    const again = await ok('worker', 'POST', '/floor/chat/everybody/messages', { clientEventId, text: 'Made-up: the cutting table is free' }, 200)
    expect(again.messageId).toBe(first.messageId)
    const rooms = await admin<{ id: string; companyId: string }>('SELECT id, "companyId" FROM "FloorRoom" WHERE "siteId" = $1', [A.siteA1])
    expect(rooms).toHaveLength(1)
    const [row] = await admin('SELECT t."recordType", t."recordId", t."partyId", m.audience::text AS audience, m.direction::text AS direction, m."forFloor", m."partyId" AS "messageParty", m."aboutKind", m."floorMention", m."authorKind"::text AS "authorKind" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m.id = $1', [first.messageId])
    expect(row).toMatchObject({ recordType: 'FloorRoom', recordId: rooms[0]!.id, partyId: null, audience: 'OFFICE', direction: 'INTERNAL_NOTE', forFloor: false, messageParty: null, aboutKind: null, floorMention: null, authorKind: 'WORKER' })
    expect((await admin('SELECT id FROM "Message" WHERE id = $1', [first.messageId])).length).toBe(1)
  })

  it('the faces: the writer reads "You"; the leader reads the name (A1 names workers); at a STATION site nobody is named', async () => {
    const mine = (await messagesOf('worker', 'everybody')).messages.at(-1)
    expect(mine).toMatchObject({ face: 'YOU', name: null, kind: 'TEXT', erased: false, mention: null })
    const theirs = (await messagesOf('lead', 'everybody')).messages.at(-1)
    expect(theirs.face).toBe('WORKER')
    expect(typeof theirs.name).toBe('string')
    await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      const nameless = (await messagesOf('lead', 'everybody')).messages.at(-1)
      expect(nameless).toMatchObject({ face: 'FLOOR', name: null })
    } finally {
      await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
  })

  it('a worker deletes their own message for everyone: the line stays, its words are gone, on every tablet; another person\'s: not found; twice is the same', async () => {
    const mine = await post('worker', 'everybody', { text: 'Made-up: the wrong words' })
    const path = `/floor/chat/everybody/messages/${mine.messageId}/delete`
    await no('lead', 'POST', path, {}, 404)
    expect(await ok('worker', 'POST', path, {})).toMatchObject({ messageId: mine.messageId })
    expect(await ok('worker', 'POST', path, {})).toMatchObject({ messageId: mine.messageId })
    const [row] = await admin<{ n: number; worker: boolean }>('SELECT count(*)::int AS n, bool_and("byId" IS NULL AND "byWorkerId" IS NOT NULL) AS worker FROM "MessageErasure" WHERE "messageId" = $1', [mine.messageId])
    expect(row).toEqual({ n: 1, worker: true })
    for (const session of ['worker', 'lead']) {
      const seen = (await messagesOf(session, 'everybody')).messages.find((message: Json) => message.id === mine.messageId)
      expect(seen).toMatchObject({ erased: true })
      expect(JSON.stringify(seen)).not.toContain('the wrong words')
    }
    // In a basket\'s chat too; the key of another chat does not find it.
    const basket = await post('worker', A.bundle1, { text: 'Made-up: on the basket' })
    await no('worker', 'POST', `/floor/chat/everybody/messages/${basket.messageId}/delete`, {}, 404)
    expect(await ok('worker', 'POST', `/floor/chat/${A.bundle1}/messages/${basket.messageId}/delete`, {})).toMatchObject({ messageId: basket.messageId })
  })

  it('one tap: OK or Later under a message of the chat, counted without a name; the same tap takes it back; in another chat: not found', async () => {
    const asked = await post('lead', 'everybody', { text: 'Made-up: finish it first, please' })
    const path = `/floor/chat/everybody/messages/${asked.messageId}/ok`
    expect(await ok('worker', 'POST', path, { word: 'OK' })).toEqual({ messageId: asked.messageId, oks: { ok: 1, later: 0, mine: 'OK' } })
    expect((await messagesOf('lead', 'everybody')).messages.find((message: Json) => message.id === asked.messageId).oks).toEqual({ ok: 1, later: 0, mine: null })
    expect((await ok('worker', 'POST', path, { word: 'LATER' })).oks).toEqual({ ok: 0, later: 1, mine: 'LATER' })
    expect((await ok('worker', 'POST', path, { word: null })).oks).toEqual({ ok: 0, later: 0, mine: null })
    await no('worker', 'POST', `/floor/chat/${A.bundle1}/messages/${asked.messageId}/ok`, { word: 'OK' }, 404)
  })

  it('a basket\'s chat lives on its work order\'s thread, about that basket, for the floor; the other basket\'s chat does not hold it', async () => {
    const sent = await post('worker', A.bundle1, { text: 'Made-up: the left sleeve has no logo yet' })
    const [row] = await admin('SELECT t."recordType", t."recordId", m.audience::text AS audience, m."forFloor", m."aboutKind", m."aboutId" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m.id = $1', [sent.messageId])
    expect(row).toMatchObject({ recordType: 'WorkOrder', recordId: A.wo1, audience: 'OFFICE', forFloor: true, aboutKind: 'Bundle', aboutId: A.bundle1 })
    expect((await messagesOf('worker', A.bundle1)).messages.map((message: Json) => message.id)).toContain(sent.messageId)
    expect((await messagesOf('lead', A.bundle2)).messages.map((message: Json) => message.id)).not.toContain(sent.messageId)
  })

  it('tablets\' My work never lists a basket chat message (another worker\'s); an office note for the floor still shows there', async () => {
    const chat = await post('lead', A.bundle1, { text: 'Made-up: a chat line, not a note' })
    const [thread] = await admin<{ id: string }>(`SELECT id FROM "Thread" WHERE "recordType" = 'WorkOrder' AND "recordId" = $1`, [A.wo1])
    const note = newId()
    await replica(
      `INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "forFloor", at, "createdAt") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $4, 'Made-up Office', 'Made-up: the office note for the floor', true, now(), now())`,
      [note, A.tenant, thread!.id, newId()],
    )
    const ids = (await ok('worker', 'GET', `/production/dispatch/mine/messages?workOrderId=${A.wo1}`)).messages.map((message: Json) => message.id)
    expect(ids).not.toContain(chat.messageId)
    expect(ids).toContain(note)
  })

  it('a quote: a message of this chat; a message of another chat is refused (409 refusal/NOT_THIS_CHAT)', async () => {
    const base = await post('worker', A.bundle1, { text: 'Made-up: which patch goes here?' })
    const reply = await post('lead', A.bundle1, { text: 'Made-up: the round one', replyToMessageId: base.messageId })
    const read = (await messagesOf('worker', A.bundle1)).messages.find((message: Json) => message.id === reply.messageId)
    expect(read.quote).toMatchObject({ id: base.messageId, face: 'YOU', erased: false })
    const room = (await messagesOf('worker', 'everybody')).messages[0]
    expect(refusalOf(await no('worker', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: clientId(), text: 'Made-up', replyToMessageId: room.id }, 409))).toBe('refusal/NOT_THIS_CHAT')
  })

  it('@ Designer on a basket\'s chat sends ONE ask (ASK_UNCLEAR, the words as its note) in the same command; again → the open ask answers', async () => {
    const before = await callsOf(A.bundle1, 'ASK_UNCLEAR')
    const first = await post('worker', A.bundle1, { text: 'Made-up: is the logo on the left or the right?', mention: 'DESIGNER' })
    expect(first.ask).toMatchObject({ existing: false })
    expect(await callsOf(A.bundle1, 'ASK_UNCLEAR')).toBe(before + 1)
    const [callRow] = await admin('SELECT note, "stationId", "standsElsewhere", place, "workOrderId", "bundleId", status::text AS status FROM "HelpCall" WHERE id = $1', [first.ask.callId])
    // The phone picked a department: the place is the department in words. The session's station is none of that department's, so it says
    // nothing of the place (a station picked by hand there: calls/who-hears.pg); the ask hangs where the people who answer it are.
    expect(callRow).toMatchObject({ note: 'Made-up: is the logo on the left or the right?', stationId: A.sew1, standsElsewhere: true, place: 'Stampaggio a iniezione', workOrderId: A.wo1, bundleId: A.bundle1, status: 'SENT' })
    const [message] = await admin('SELECT "floorMention" FROM "Message" WHERE id = $1', [first.messageId])
    expect(message!.floorMention).toBe('DESIGNER')
    expect((await messagesOf('worker', A.bundle1)).messages.find((one: Json) => one.id === first.messageId).mention).toBe('DESIGNER')
    const second = await post('worker', A.bundle1, { text: 'Made-up: still waiting', mention: 'DESIGNER' })
    expect(second.ask).toEqual({ callId: first.ask.callId, existing: true })
    expect(await callsOf(A.bundle1, 'ASK_UNCLEAR')).toBe(before + 1)
    // @ Team leader → ASK_OTHER.
    const leader = await post('worker', A.bundle1, { text: 'Made-up: send it to the patch team?', mention: 'TEAM_LEADER' })
    expect(leader.ask).toMatchObject({ existing: false })
    expect(await callsOf(A.bundle1, 'ASK_OTHER')).toBeGreaterThan(0)
  })

  it('@ on "everybody" (walk 29): the chip on the message, no call (no basket)', async () => {
    const calls = (await admin<{ n: number }>('SELECT count(*)::int AS n FROM "HelpCall"'))[0]!.n
    const sent = await post('lead', 'everybody', { text: 'Made-up: who has the new patch file?', mention: 'DESIGNER' })
    expect(sent.ask).toBeNull()
    expect((await admin<{ n: number }>('SELECT count(*)::int AS n FROM "HelpCall"'))[0]!.n).toBe(calls)
    expect((await messagesOf('worker', 'everybody')).messages.find((one: Json) => one.id === sent.messageId).mention).toBe('DESIGNER')
  })

  it('a photo and a voice message carry a short link (src, inline, never the uploaded name); a file being checked carries none', async () => {
    const photo = await chatFile('PHOTO', 'image/jpeg')
    const voice = await chatFile('AUDIO', 'audio/webm')
    const held = await chatFile('PHOTO', 'image/png')
    const sent = await post('worker', A.bundle1, { text: 'Made-up: the patch, and what I said', fileIds: [photo, voice, held] })
    await replica(`UPDATE "StoredFile" SET status = 'QUARANTINED', "quarantineReason" = 'Made-up: being checked' WHERE id = $1`, [held])
    const response = await call('lead', 'GET', `/floor/chat/${A.bundle1}/messages`)
    expect(response.statusCode, response.body).toBe(200)
    bodies.push(response.body)
    const message = response.json().messages.find((one: Json) => one.id === sent.messageId)
    expect(message.kind).toBe('VOICE')
    const byId = new Map<string, Json>(message.files.map((file: Json) => [file.id, file]))
    for (const id of [photo, voice]) {
      expect(typeof byId.get(id)!.src, id).toBe('string')
      expect(typeof byId.get(id)!.expiresAt, id).toBe('string')
    }
    expect(byId.get(photo)).toMatchObject({ kind: 'PHOTO' })
    expect(byId.get(voice)).toMatchObject({ kind: 'AUDIO' })
    expect(byId.get(held)).toMatchObject({ kind: 'PHOTO', src: null, expiresAt: null })
    // The uploaded name (it could name a person) is never in the answer, nor in a link.
    expect(response.body).not.toContain('Mario')
    expect(response.body).not.toContain('Bianchi')
  })

  it('a voice message over 2 minutes is refused (400 refusal/VOICE_TOO_LONG); a file that is neither picture, sound nor paper too', async () => {
    const voice = { originalName: 'note.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: 'b'.repeat(64) }
    expect(refusalOf(await no('worker', 'POST', `/floor/chat/${A.bundle1}/files`, { ...voice, durationSeconds: 121 }, 400))).toBe('refusal/VOICE_TOO_LONG')
    // Pin moved (session 5 N24, to the new truth): a PDF is a chat file now (platform/threads/floor/team-room.pg); a zip still is not.
    expect(refusalOf(await no('worker', 'POST', '/floor/chat/everybody/files', { originalName: 'x.zip', contentType: 'application/zip', sizeBytes: 10, sha256: 'c'.repeat(64) }, 409))).toBe('refusal/NOT_A_CHAT_FILE')
  })

  it('words that look like a price are refused (the floor never reads money); an empty message too', async () => {
    expect(refusalOf(await no('worker', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: clientId(), text: 'Made-up: it costs € 45' }, 409))).toBe('refusal/FLOOR_PRICE')
    expect(refusalOf(await no('worker', 'POST', '/floor/chat/everybody/messages', { clientEventId: clientId(), text: '   ' }, 409))).toBe('refusal/EMPTY')
  })

  it('the leader lists a basket with talk; the worker (another department, not given it) does not, until it is given to them', async () => {
    expect((await ok('lead', 'GET', '/floor/chat')).chats.map((row: Json) => row.key)).toContain(A.bundle1)
    const row = (await ok('lead', 'GET', '/floor/chat')).chats.find((one: Json) => one.key === A.bundle1)
    expect(row).toMatchObject({ kind: 'BASKET', basketId: A.bundle1 })
    expect(typeof row.title).toBe('string')
    expect(row.last).not.toBeNull()
    expect((await ok('worker', 'GET', '/floor/chat')).chats.map((one: Json) => one.key)).not.toContain(A.bundle1)
    const given = newId()
    await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, ${SITE_TODAY}, $4, ARRAY[$5]::uuid[], $6, now())`, [given, A.tenant, A.siteA1, A.wo1, A.bundle1, A.operator])
    try {
      expect((await ok('worker', 'GET', '/floor/chat')).chats.map((one: Json) => one.key)).toContain(A.bundle1)
    } finally {
      await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [given])
    }
  })

  it('a restricted order\'s basket: hidden from a worker not given it (404, as an unknown chat); the leader and the person given it read it; "everybody" names no basket', async () => {
    const order = await orderOfBundle(A.bundle1)
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order])
    try {
      expect((await no('worker', 'GET', `/floor/chat/${A.bundle1}/messages`, undefined, 404)).message).toBe('Chat not found.')
      await no('worker', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: clientId(), text: 'Made-up' }, 404)
      await ok('lead', 'GET', `/floor/chat/${A.bundle1}/messages`)
      expect((await ok('worker', 'GET', '/floor/chat')).chats.map((one: Json) => one.key)).not.toContain(A.bundle1)
      const given = newId()
      await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, ${SITE_TODAY}, $4, ARRAY[$5]::uuid[], $6, now())`, [given, A.tenant, A.siteA1, A.wo1, A.bundle1, A.operator])
      try {
        await ok('worker', 'GET', `/floor/chat/${A.bundle1}/messages`)
      } finally {
        await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [given])
      }
      // "Floor · everybody" carries no basket on a message, and its row in the list names none.
      const room = await messagesOf('worker', 'everybody')
      for (const message of room.messages) expect(Object.keys(message)).not.toContain('basket')
      expect((await ok('worker', 'GET', '/floor/chat')).chats[0]).toMatchObject({ key: 'everybody', basketId: null, title: null })
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order])
    }
  })

  it("a restricted order another team has: its basket's chat is closed to this leader, in the list too; an order that no team has they open", async () => {
    const order = await orderOfBundle(A.bundle1)
    const [team, has] = [newId(), newId()]
    const list = async () => ((await ok('lead', 'GET', '/floor/chat')).chats as Json[]).map((one) => one.key)
    await post('lead', A.bundle1, { text: 'Made-up: a line before another team has it' })
    await replica(`UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1`, [order])
    try {
      expect(await list()).toContain(A.bundle1)
      await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'T-OTHER', 'Made-up other team')`, [team, A.tenant, A.companyA, A.siteA1])
      await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") SELECT $1, o."tenantId", o."companyId", o."partyId", $2, o.id, $3, true FROM "SalesOrder" o WHERE o.id = $4`, [has, A.siteA1, team, order])
      expect((await no('lead', 'GET', `/floor/chat/${A.bundle1}/messages`, undefined, 404)).message).toBe('Chat not found.')
      await no('lead', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: clientId(), text: 'Made-up' }, 404)
      expect(await list()).not.toContain(A.bundle1)
    } finally {
      await replica('DELETE FROM "OrderTeam" WHERE id = $1', [has])
      await replica('DELETE FROM "Team" WHERE id = $1', [team])
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order])
    }
  })

  it('S5 N25: a restricted basket\'s chat opens on the day of the give only, in the list too; a basket that is not restricted stays listed after its day', async () => {
    const order = await orderOfBundle(A.bundle1)
    const given = newId()
    const keys = async () => (await ok('worker', 'GET', '/floor/chat')).chats.map((one: Json) => one.key)
    const restrict = (on: boolean) => replica(`UPDATE "SalesOrder" SET "floorRestricted" = $2, "floorRestrictedAt" = CASE WHEN $2 THEN now() END WHERE id = $1`, [order, on])
    const onDay = (day: string) => replica(`UPDATE "DispatchAssignment" SET "workDate" = ${day} WHERE id = $1`, [given])
    await post('lead', A.bundle1, { text: 'Made-up: a line of a restricted basket' })
    await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, ${SITE_TODAY} - 1, $4, ARRAY[$5]::uuid[], $6, now())`, [given, A.tenant, A.siteA1, A.wo1, A.bundle1, A.operator])
    try {
      // Given yesterday, not restricted: listed and open, as before.
      expect(await keys()).toContain(A.bundle1)
      await restrict(true)
      expect((await no('worker', 'GET', `/floor/chat/${A.bundle1}/messages`, undefined, 404)).message).toBe('Chat not found.')
      await no('worker', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: clientId(), text: 'Made-up' }, 404)
      expect(await keys()).not.toContain(A.bundle1)
      await ok('lead', 'GET', `/floor/chat/${A.bundle1}/messages`)
      await onDay(SITE_TODAY)
      await ok('worker', 'GET', `/floor/chat/${A.bundle1}/messages`)
      expect(await keys()).toContain(A.bundle1)
    } finally {
      await restrict(false)
      await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [given])
    }
  })

  it('another site\'s basket is an unknown chat (404), its own gate open or not; an unknown key too', async () => {
    const offB1 = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyB, siteId: A.siteB1, byId: A.actor })
    try {
      await no('otherSite', 'GET', `/floor/chat/${A.bundle1}/messages`, undefined, 404)
      await no('otherSite', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: clientId(), text: 'Made-up' }, 404)
      // B1's "everybody" is its own room: A1's messages are not there.
      const ours = (await messagesOf('worker', 'everybody')).messages.map((one: Json) => one.id)
      const theirs = (await messagesOf('otherSite', 'everybody')).messages.map((one: Json) => one.id)
      expect(theirs.filter((id: string) => ours.includes(id))).toEqual([])
      await no('worker', 'GET', '/floor/chat/B-0405/messages', undefined, 404)
      await no('worker', 'GET', `/floor/chat/${newId()}/messages`, undefined, 404)
    } finally {
      await offB1()
    }
  })

  it('a partner login reads nothing of the floor chat (the routes are the floor\'s)', async () => {
    for (const url of ['/floor/chat/state', '/floor/chat', '/floor/chat/everybody/messages', `/floor/chat/${A.bundle1}/messages`]) {
      const response = await call('partner', 'GET', url)
      expect([401, 403], url).toContain(response.statusCode)
      expect(response.body).not.toContain('Made-up')
    }
  })

  it('no read row is written: reading every chat leaves ThreadRead and MessageHide as they were', async () => {
    const before = await readRows()
    await ok('worker', 'GET', '/floor/chat')
    await messagesOf('worker', 'everybody')
    await messagesOf('lead', A.bundle1)
    expect(await readRows()).toBe(before)
  })

  it('the wall: no price key, no customer name and no person id in any floor chat answer read here', async () => {
    expect(bodies.length).toBeGreaterThan(10)
    for (const body of bodies) {
      expect(body).not.toMatch(PRICE_KEY)
      expect(body).not.toMatch(PERSON_KEYS)
      for (const name of CUSTOMER_NAMES) expect(body).not.toContain(name)
    }
  })

  it('switched off again: every route is shut; the room and its messages stay', async () => {
    await gateOffA1?.()
    gateOffA1 = null
    expect(await ok('worker', 'GET', '/floor/chat/state')).toEqual({ on: false })
    expect(refusalOf(await no('worker', 'GET', '/floor/chat', undefined, 409))).toBe('gate/FLOOR_CHAT')
    expect(await admin('SELECT id FROM "FloorRoom" WHERE "siteId" = $1', [A.siteA1])).toHaveLength(1)
  })
})

// ---- owr-s5-7 step 3 (lane owr-, S5; prototype chat.js:93-104 chatSearchBar / chatHits, :198 the list's search, :204 the pinned line) --
describe('owr-s5-7 — search across the floor chats, and the pinned line', () => {
  let gateOff: (() => Promise<void>) | null = null
  /** A made-up word only these cases write. */
  const word = `Zebra${run}`
  const search = (session: string, query: string) => ok(session, 'GET', `/floor/chat/search?${query}`)
  const threadOfMessage = async (messageId: string) => (await admin<{ threadId: string }>('SELECT "threadId"::text AS "threadId" FROM "Message" WHERE id = $1', [messageId]))[0]!.threadId
  /** The message's time, set by hand (the order of the cases' messages never rests on two posts' milliseconds). */
  const timeOf = (messageId: string, minutesAgo: number) => replica('UPDATE "Message" SET at = now() - make_interval(mins => $2::int) WHERE id = $1', [messageId, minutesAgo])
  /** Pinned in the office (threads pins: PUT /threads/<type>/<id>/pins/<messageId>), written as a made-up row. */
  async function pin(messageId: string, minutesAgo: number): Promise<void> {
    const threadId = await threadOfMessage(messageId)
    await replica('INSERT INTO "ThreadPin" (id, "tenantId", "threadId", "messageId", key, "pinnedById", "pinnedAt") VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(mins => $7::int))', [newId(), A.tenant, threadId, messageId, `pin:${threadId}:${messageId}`, A.actor, minutesAgo])
  }
  /** "Delete for everyone" (MessageErasure), written as a made-up row. */
  async function erase(messageId: string): Promise<void> {
    await replica('INSERT INTO "MessageErasure" (id, "tenantId", "threadId", "messageId", "byId", at) VALUES ($1, $2, $3, $4, $5, now())', [newId(), A.tenant, await threadOfMessage(messageId), messageId, A.actor])
  }
  const ids = {} as { room: string; basket: string; photo: string; voice: string }

  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })
  afterAll(async () => {
    await gateOff?.()
  })

  it('no words and no kind: an empty answer, never an error', async () => {
    expect(await search('worker', '')).toEqual({ results: [] })
    expect(await search('worker', 'q=%20%20%20')).toEqual({ results: [] })
  })

  it('words find the messages of "everybody" and of the list\'s baskets, any case, newest first, each once: chat, words around the hit, face, name, kind', async () => {
    ids.room = (await post('worker', 'everybody', { text: `Made-up: who has the ${word} file for the patch?` })).messageId
    ids.basket = (await post('lead', A.bundle1, { text: `Made-up: the ${word} patch goes on the left sleeve` })).messageId
    await timeOf(ids.room, 3)
    await timeOf(ids.basket, 2)
    const found = await search('lead', `q=${word.toLowerCase()}`)
    expect(found.results.map((result: Json) => [result.key, result.messageId])).toEqual([
      [A.bundle1, ids.basket],
      ['everybody', ids.room],
    ])
    expect(found.results[0]).toMatchObject({ face: 'YOU', name: null, kind: 'TEXT' })
    expect(found.results[1]).toMatchObject({ face: 'WORKER', kind: 'TEXT' })
    expect(typeof found.results[1].name).toBe('string')
    expect(found.results[1].text).toContain(word)
    // Pin moved (owr-s5-8 step 2, to the new truth): `file` too — null on a text.
    for (const result of found.results) expect(Object.keys(result).sort()).toEqual(['at', 'face', 'file', 'key', 'kind', 'messageId', 'name', 'seconds', 'text'])
    for (const result of found.results) expect(result.file).toBeNull()
    // Upper case finds the same.
    expect((await search('lead', `q=${word.toUpperCase()}`)).results.map((result: Json) => result.messageId)).toEqual([ids.basket, ids.room])
    // A word nobody wrote: nothing.
    expect((await search('lead', `q=Quagga${run}`)).results).toEqual([])
  })

  it('need to know: the worker (another department, not given the basket) finds only what its list holds; given it, it finds it', async () => {
    expect((await search('worker', `q=${word}`)).results.map((result: Json) => result.key)).toEqual(['everybody'])
    const given = newId()
    await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, ${SITE_TODAY}, $4, ARRAY[$5]::uuid[], $6, now())`, [given, A.tenant, A.siteA1, A.wo1, A.bundle1, A.operator])
    try {
      expect((await search('worker', `q=${word}`)).results.map((result: Json) => result.key)).toEqual([A.bundle1, 'everybody'])
    } finally {
      await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [given])
    }
  })

  it('key: "Search in this chat" looks in that chat only; an unknown key, another site\'s basket → 404 as its messages', async () => {
    expect((await search('lead', `q=${word}&key=everybody`)).results.map((result: Json) => result.messageId)).toEqual([ids.room])
    expect((await search('lead', `q=${word}&key=${A.bundle1}`)).results.map((result: Json) => result.messageId)).toEqual([ids.basket])
    expect((await search('lead', `q=${word}&key=${A.bundle2}`)).results).toEqual([])
    expect((await no('worker', 'GET', `/floor/chat/search?q=${word}&key=B-0405`, undefined, 404)).message).toBe('Chat not found.')
    await no('worker', 'GET', `/floor/chat/search?q=${word}&key=${newId()}`, undefined, 404)
    const offB1 = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyB, siteId: A.siteB1, byId: A.actor })
    try {
      await no('otherSite', 'GET', `/floor/chat/search?q=${word}&key=${A.bundle1}`, undefined, 404)
      // B1's own chats hold none of A1's words.
      expect((await search('otherSite', `q=${word}`)).results).toEqual([])
    } finally {
      await offB1()
    }
  })

  it('a restricted order\'s basket is never found by a worker not given it (its key: 404); the team leader finds it', async () => {
    const order = await orderOfBundle(A.bundle1)
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order])
    try {
      expect((await search('worker', `q=${word}`)).results.map((result: Json) => result.key)).not.toContain(A.bundle1)
      expect((await no('worker', 'GET', `/floor/chat/search?q=${word}&key=${A.bundle1}`, undefined, 404)).message).toBe('Chat not found.')
      expect((await search('lead', `q=${word}`)).results.map((result: Json) => result.key)).toContain(A.bundle1)
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order])
    }
  })

  it('"Find in" Photos · Voice with or without words; a message deleted for everyone never hits', async () => {
    ids.photo = (await post('lead', A.bundle1, { text: `Made-up: the ${word} patch, photo`, fileIds: [await chatFile('PHOTO', 'image/jpeg')] })).messageId
    ids.voice = (await post('lead', A.bundle1, { fileIds: [await chatFile('AUDIO', 'audio/webm')] })).messageId
    const photos = (await search('lead', 'kind=PHOTO')).results
    expect(photos.map((result: Json) => result.messageId)).toContain(ids.photo)
    expect(photos.every((result: Json) => result.kind === 'PHOTO')).toBe(true)
    const voices = (await search('lead', 'kind=VOICE')).results
    expect(voices.map((result: Json) => result.messageId)).toContain(ids.voice)
    expect(voices.every((result: Json) => result.kind === 'VOICE')).toBe(true)
    expect((await search('lead', `q=${word}&kind=PHOTO`)).results.map((result: Json) => result.messageId)).toEqual([ids.photo])
    // S5 N24 (#3255): a paper shared with the floor is a FILE search kind too; an unknown kind is still refused.
    expect((await search('lead', 'kind=FILE')).results.every((result: Json) => result.kind === 'FILE')).toBe(true)
    expect((await call('lead', 'GET', '/floor/chat/search?kind=VIDEO')).statusCode).toBe(400)
    await erase(ids.room)
    expect((await search('lead', `q=${word}`)).results.map((result: Json) => result.messageId)).not.toContain(ids.room)
  })

  it('the pinned line: none → null; the newest pinned by its time (not by when it was pinned); deleted → the one before; a basket\'s pin only in its chat', async () => {
    const first = (await post('lead', 'everybody', { text: 'Made-up: basket B-0405 is late, finish it first' })).messageId
    expect((await messagesOf('worker', 'everybody')).pinned).toBeNull()
    const second = (await post('lead', 'everybody', { text: 'Made-up: the new patch file is on the table' })).messageId
    await timeOf(first, 2)
    await timeOf(second, 1)
    await pin(second, 5)
    await pin(first, 1)
    const read = await messagesOf('worker', 'everybody')
    expect(read.pinned).toEqual({ messageId: second, text: 'Made-up: the new patch file is on the table', face: 'WORKER', name: expect.any(String), kind: 'TEXT' })
    expect(JSON.stringify(read)).not.toMatch(/pinnedBy|pinnedAt/)
    expect((await messagesOf('lead', 'everybody')).pinned).toMatchObject({ messageId: second, face: 'YOU', name: null })
    // `after` reads carry it too.
    expect((await ok('worker', 'GET', `/floor/chat/everybody/messages?after=${first}`)).pinned).toMatchObject({ messageId: second })
    await erase(second)
    expect((await messagesOf('worker', 'everybody')).pinned).toMatchObject({ messageId: first, text: 'Made-up: basket B-0405 is late, finish it first' })
    // A basket's pinned message: in its own chat, never in the other basket's.
    await pin(ids.photo, 0)
    expect((await messagesOf('lead', A.bundle1)).pinned).toMatchObject({ messageId: ids.photo, kind: 'PHOTO' })
    expect((await messagesOf('lead', A.bundle2)).pinned).toBeNull()
    // The floor has no pin command: not built, no original design (the prototype draws no pin action; chat.js:204 only shows the line).
  })

  it('the wall: no price key, no customer name and no person id in any search or messages answer', async () => {
    for (const body of bodies) {
      expect(body).not.toMatch(PRICE_KEY)
      expect(body).not.toMatch(PERSON_KEYS)
      for (const name of CUSTOMER_NAMES) expect(body).not.toContain(name)
    }
  })
})
// ---- end owr-s5-7 step 3

// ---- owr-s5-8 step 1 (lane owr-, S5; prototype chat.js chatFind / chatJump: the whole chat — older messages, a jump to an old one) --
describe('owr-s5-8 — older messages: GET /floor/chat/:key/messages?before=', () => {
  let gateOff: (() => Promise<void>) | null = null
  const page = FLOOR_CHAT_LIMITS.page
  const room = (query = '') => `/floor/chat/everybody/messages${query}`
  /**
   * Copies of a message in its own chat at made-up old times (2020-01-01 08:00 UTC plus `minute` minutes each, older than anything else
   * in the chat: the chat's oldest lines), with made-up words; written as made-up rows. Their ids, in the order of `minutes`.
   */
  async function oldLines(sourceId: string, minutes: readonly number[]): Promise<string[]> {
    const ids = minutes.map(() => newId())
    await replica(
      `INSERT INTO "Message"
       SELECT (jsonb_populate_record(m, jsonb_build_object('id', c.id, 'bodyText', 'Made-up old line ' || c.minute::text, 'at', timestamptz '2020-01-01 08:00:00+00' + make_interval(mins => c.minute), 'createdAt', now()))).*
       FROM "Message" m, unnest($2::uuid[], $3::int[]) AS c(id, minute) WHERE m.id = $1`,
      [sourceId, ids, [...minutes]],
    )
    return ids
  }
  const roomCount = async () =>
    (
      await admin<{ n: number }>(
        `SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" JOIN "FloorRoom" r ON r.id = t."recordId"
         WHERE t."recordType" = 'FloorRoom' AND r."siteId" = $1 AND m.direction = 'INTERNAL_NOTE' AND m.channel = 'APP' AND m.amount IS NULL`,
        [A.siteA1],
      )
    )[0]!.n

  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })
  afterAll(async () => {
    await gateOff?.()
  })

  it('the page just before a message of this chat: oldest first, the newest page\'s shape (`pinned` too); the edge at exactly one page', async () => {
    const source = (await post('lead', 'everybody', { text: 'Made-up: the source of the old lines' })).messageId
    // The room's oldest lines: page + 1 made-up ones, oldest first.
    const block = await oldLines(source, Array.from({ length: page + 1 }, (_, index) => index + 1))
    const newest = await ok('lead', 'GET', room())
    expect(newest.messages).toHaveLength(page)
    expect(newest.more).toBe(true)
    // Exactly one page is older than the block's newest line: all of it, oldest first, and nothing older.
    const edge = await ok('lead', 'GET', room(`?before=${block[page]}`))
    expect(Object.keys(edge).sort()).toEqual(['key', 'messages', 'more', 'pinned'])
    expect(edge.key).toBe('everybody')
    expect(edge.messages.map((message: Json) => message.id)).toEqual(block.slice(0, page))
    expect(edge.more).toBe(false)
    expect(edge.messages[0]).toMatchObject({ kind: 'TEXT', text: 'Made-up old line 1', erased: false, cut: false, files: [] })
    // One line less: page - 1; before the oldest line: nothing, and nothing more.
    expect((await ok('lead', 'GET', room(`?before=${block[page - 1]}`))).messages).toHaveLength(page - 1)
    expect(await ok('lead', 'GET', room(`?before=${block[0]}`))).toMatchObject({ messages: [], more: false })
    // One line older still: the edge read now says `more`, and the page before the block's oldest holds that line alone.
    const [oldest] = await oldLines(source, [0])
    expect(await ok('lead', 'GET', room(`?before=${block[page]}`))).toMatchObject({ more: true })
    const tail = await ok('lead', 'GET', room(`?before=${block[0]}`))
    expect(tail.messages.map((message: Json) => message.id)).toEqual([oldest])
    expect(tail.more).toBe(false)
  })

  it('walking back page by page reads the whole chat once, oldest first, and stops at `more` false', async () => {
    let read = await ok('lead', 'GET', room())
    const all: Json[] = [...read.messages]
    for (let pages = 0; read.more && pages < 20; pages += 1) {
      read = await ok('lead', 'GET', room(`?before=${all[0]!.id}`))
      all.unshift(...read.messages)
    }
    expect(read.more).toBe(false)
    const ids = all.map((message) => message.id as string)
    expect(new Set(ids).size).toBe(ids.length)
    const times = all.map((message) => Date.parse(message.at))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(ids).toHaveLength(await roomCount())
  })

  it('`before` of another chat reads as an unknown chat (404), never that chat\'s page; not a message id, or with `after`: 400', async () => {
    const roomLine = (await ok('lead', 'GET', room())).messages.at(-1).id as string
    const basketLine = (await post('lead', A.bundle1, { text: 'Made-up: a line of the basket chat' })).messageId as string
    expect((await no('lead', 'GET', `/floor/chat/${A.bundle1}/messages?before=${roomLine}`, undefined, 404)).message).toBe('Chat not found.')
    await no('lead', 'GET', room(`?before=${basketLine}`), undefined, 404)
    // The other basket of the same work order: its chat does not hold this basket's line.
    await no('lead', 'GET', `/floor/chat/${A.bundle2}/messages?before=${basketLine}`, undefined, 404)
    // A message of no chat at all.
    await no('lead', 'GET', room(`?before=${newId()}`), undefined, 404)
    expect((await call('lead', 'GET', room('?before=B-0405'))).statusCode).toBe(400)
    expect((await call('lead', 'GET', room(`?before=${roomLine}&after=${roomLine}`))).statusCode).toBe(400)
    // Its own chat reads it.
    expect((await ok('lead', 'GET', `/floor/chat/${A.bundle1}/messages?before=${basketLine}`)).messages.map((message: Json) => message.id)).not.toContain(basketLine)
    // Another site: A1's line is not of B1's room (its own gate open).
    const offB1 = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyB, siteId: A.siteB1, byId: A.actor })
    try {
      await no('otherSite', 'GET', room(`?before=${roomLine}`), undefined, 404)
      await no('otherSite', 'GET', `/floor/chat/${A.bundle1}/messages?before=${basketLine}`, undefined, 404)
    } finally {
      await offB1()
    }
  })

  it('a restricted order\'s basket: a worker not given it is refused its older page (404, as the chat); the team leader and the person given it read it', async () => {
    const line = (await post('lead', A.bundle1, { text: 'Made-up: a line before the restricted read' })).messageId as string
    const order = await orderOfBundle(A.bundle1)
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order])
    try {
      expect((await no('worker', 'GET', `/floor/chat/${A.bundle1}/messages?before=${line}`, undefined, 404)).message).toBe('Chat not found.')
      await ok('lead', 'GET', `/floor/chat/${A.bundle1}/messages?before=${line}`)
      const given = newId()
      await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, ${SITE_TODAY}, $4, ARRAY[$5]::uuid[], $6, now())`, [given, A.tenant, A.siteA1, A.wo1, A.bundle1, A.operator])
      try {
        await ok('worker', 'GET', `/floor/chat/${A.bundle1}/messages?before=${line}`)
      } finally {
        await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [given])
      }
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order])
    }
  })

  it('the gate OFF refuses the older page as every read (409 gate/FLOOR_CHAT); no read row is written', async () => {
    const before = await readRows()
    const line = (await ok('lead', 'GET', room())).messages[0].id as string
    await ok('worker', 'GET', room(`?before=${line}`))
    expect(await readRows()).toBe(before)
    await gateOff?.()
    gateOff = null
    try {
      expect(refusalOf(await no('worker', 'GET', room(`?before=${line}`), undefined, 409))).toBe('gate/FLOOR_CHAT')
    } finally {
      gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
    }
  })

  // ---- owr-s5-8 step 2 (prototype chat.js:89-90 hitRow: a photo hit draws the photo; a voice hit its length) ----
  it('a PHOTO hit carries its photo as the message view gives it (a 60-second short link, never the uploaded name); words and voice carry none', async () => {
    const word = `Okapi${run}`
    const photo = await chatFile('PHOTO', 'image/jpeg')
    const held = await chatFile('PHOTO', 'image/png')
    const shown = (await post('lead', A.bundle1, { text: `Made-up: the ${word} patch, in a photo`, fileIds: [photo] })).messageId as string
    const checked = (await post('lead', A.bundle1, { text: `Made-up: the ${word} label, in a photo`, fileIds: [held] })).messageId as string
    const voice = (await post('lead', A.bundle1, { text: `Made-up: the ${word} note`, fileIds: [await chatFile('AUDIO', 'audio/webm')] })).messageId as string
    const words = (await post('lead', A.bundle1, { text: `Made-up: the ${word} words` })).messageId as string
    await replica(`UPDATE "StoredFile" SET status = 'QUARANTINED', "quarantineReason" = 'Made-up: being checked' WHERE id = $1`, [held])
    const response = await call('lead', 'GET', `/floor/chat/search?q=${word}`)
    expect(response.statusCode, response.body).toBe(200)
    bodies.push(response.body)
    const byId = new Map<string, Json>(response.json().results.map((result: Json) => [result.messageId, result]))
    // The link is made as the message view's (read.ts linksOf: PREVIEW_URL_SECONDS, inline, served as "photo").
    expect(byId.get(shown)).toMatchObject({ kind: 'PHOTO', file: { id: photo, kind: 'PHOTO', src: expect.any(String), expiresAt: expect.any(String) } })
    // Pin moved (owr-s5-21, to the new truth): the file of a hit says `seconds` since owr-s5-9 (asserted null for this photo below); this
    // line was never reached before (the store refused the link at its rate limit, see beforeAll).
    // Session 5 N24: + `type` (a paper's short type; null for a photo).
    expect(Object.keys(byId.get(shown)!.file).sort()).toEqual(['expiresAt', 'id', 'kind', 'seconds', 'src', 'type'])
    // The same file the chat's own read gives for that message.
    const inChat = (await ok('lead', 'GET', `/floor/chat/${A.bundle1}/messages`)).messages.find((message: Json) => message.id === shown)
    expect(inChat.files.map((file: Json) => file.id)).toEqual([byId.get(shown)!.file.id])
    // A photo being checked: its file, no link (the camera mark).
    expect(byId.get(checked)).toMatchObject({ kind: 'PHOTO', file: { id: held, src: null, expiresAt: null } })
    // A voice message: no file; words: no file.
    // Pin moved (owr-s5-9 step 2, to the new truth): every result says `seconds` — a voice kept before owr-s5-9 (this one: no length)
    // null, words and photos null (owr-s5-9's own cases below give a voice its length).
    expect(byId.get(voice)).toMatchObject({ kind: 'VOICE', file: null, seconds: null })
    expect(byId.get(words)).toMatchObject({ kind: 'TEXT', file: null, seconds: null })
    expect(byId.get(shown)).toMatchObject({ seconds: null, file: { seconds: null } })
    // "Find in" Photos: both photos, each with its file.
    const photos = (await ok('lead', 'GET', `/floor/chat/search?q=${word}&kind=PHOTO`)).results
    expect(photos.map((result: Json) => result.messageId).sort()).toEqual([shown, checked].sort())
    expect(photos.every((result: Json) => result.file !== null)).toBe(true)
    // The uploaded name (it could name a person) is never in the answer.
    expect(response.body).not.toContain('Mario')
    expect(response.body).not.toContain('Bianchi')
  })

  it('the wall: no price key, no customer name and no person id in any answer read here', async () => {
    for (const body of bodies) {
      expect(body).not.toMatch(PRICE_KEY)
      expect(body).not.toMatch(PERSON_KEYS)
      for (const name of CUSTOMER_NAMES) expect(body).not.toContain(name)
    }
  })
})
// ---- end owr-s5-8

// ---- owr-s5-9 step 2 (prototype chat.js:90 hitRow "Voice · 0:06", :56 the bubble's length) ------------------------------------
describe('owr-s5-9 — a voice message keeps its length (StoredFile.durationSeconds)', () => {
  let gateOff: (() => Promise<void>) | null = null
  const voiceBody = (seconds: number | undefined) => ({ originalName: 'note.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: createHash('sha256').update(newId()).digest('hex'), ...(seconds === undefined ? {} : { durationSeconds: seconds }) })
  const lengthOf = async (fileId: string) => (await admin<{ seconds: number | null }>('SELECT "durationSeconds" AS seconds FROM "StoredFile" WHERE id = $1', [fileId]))[0]!.seconds
  const auditsOf = async (fileId: string) => admin<{ action: string; after: Json }>(`SELECT action, after FROM "AuditLog" WHERE "recordType" = 'StoredFile' AND "recordId" = $1 AND action = 'files.voiceLength'`, [fileId])

  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })
  afterAll(async () => {
    await gateOff?.()
  })

  it('the upload keeps the device\'s length in whole seconds on the voice file, once (one audit row); a resent announce changes nothing', async () => {
    const key = freshKey()
    const body = voiceBody(6.4)
    const send = () => app.inject({ method: 'POST', url: `/floor/chat/${A.bundle1}/files`, headers: { 'x-test-session': 'worker', 'idempotency-key': key }, payload: body })
    const first = await send()
    expect(first.statusCode, first.body).toBe(201)
    const fileId = first.json().file.id as string
    expect(await lengthOf(fileId)).toBe(6)
    expect(await auditsOf(fileId)).toEqual([{ action: 'files.voiceLength', after: { durationSeconds: 6 } }])
    const again = await send()
    expect(again.statusCode, again.body).toBe(201)
    expect(again.json().file.id).toBe(fileId)
    expect(await lengthOf(fileId)).toBe(6)
    expect(await auditsOf(fileId)).toHaveLength(1)
    // "Floor · everybody" keeps it too (the room's own file).
    const room = await ok('worker', 'POST', '/floor/chat/everybody/files', voiceBody(75), 201)
    expect(await lengthOf(room.file.id)).toBe(75)
    // The answer of the announce is the files platform's, as before: no length in it.
    expect(first.body).not.toMatch(/"(durationSeconds|seconds)"/)
  })

  it('a non-voice file never gets one (a photo with a length said); a voice whose length the device did not say keeps none (0)', async () => {
    const photo = await ok('worker', 'POST', `/floor/chat/${A.bundle1}/files`, { originalName: 'p.jpg', contentType: 'image/jpeg', sizeBytes: 2048, sha256: createHash('sha256').update(newId()).digest('hex'), durationSeconds: 9 }, 201)
    expect(await lengthOf(photo.file.id)).toBeNull()
    expect(await auditsOf(photo.file.id)).toEqual([])
    const unsaid = await ok('worker', 'POST', `/floor/chat/${A.bundle1}/files`, voiceBody(0), 201)
    expect(await lengthOf(unsaid.file.id)).toBeNull()
    // No length at all: refused as before (a voice message says its length).
    expect(refusalOf(await no('worker', 'POST', `/floor/chat/${A.bundle1}/files`, voiceBody(undefined), 400))).toBe('body/durationSeconds')
  })

  it('a message\'s voice file and a voice search hit say the kept length; a voice kept before it says none; a photo none', async () => {
    const word = `Ibex${run}`
    const kept = await chatFile('AUDIO', 'audio/webm', 6)
    const old = await chatFile('AUDIO', 'audio/webm')
    const photo = await chatFile('PHOTO', 'image/jpeg')
    const told = (await post('lead', A.bundle1, { text: `Made-up: the ${word} sleeve`, fileIds: [kept] })).messageId as string
    const before = (await post('lead', A.bundle1, { text: `Made-up: the ${word} collar`, fileIds: [old] })).messageId as string
    const shown = (await post('lead', A.bundle1, { text: `Made-up: the ${word} zip`, fileIds: [photo] })).messageId as string
    const read = (await ok('lead', 'GET', `/floor/chat/${A.bundle1}/messages`)).messages as Json[]
    const fileOf = (messageId: string) => read.find((message) => message.id === messageId)!.files[0]
    expect(fileOf(told)).toMatchObject({ id: kept, kind: 'AUDIO', seconds: 6 })
    expect(fileOf(before)).toMatchObject({ id: old, kind: 'AUDIO', seconds: null })
    expect(fileOf(shown)).toMatchObject({ id: photo, kind: 'PHOTO', seconds: null })
    const found = new Map<string, Json>((await ok('lead', 'GET', `/floor/chat/search?q=${word}`)).results.map((result: Json) => [result.messageId, result]))
    expect(found.get(told)).toMatchObject({ kind: 'VOICE', file: null, seconds: 6 })
    expect(found.get(before)).toMatchObject({ kind: 'VOICE', file: null, seconds: null })
    expect(found.get(shown)).toMatchObject({ kind: 'PHOTO', seconds: null, file: { id: photo, seconds: null } })
    // "Find in" Voice in this chat: the same lengths.
    const voices = (await ok('lead', 'GET', `/floor/chat/search?q=${word}&kind=VOICE&key=${A.bundle1}`)).results as Json[]
    expect(voices.map((result) => [result.messageId, result.seconds]).sort()).toEqual([[before, null], [told, 6]].sort())
  })

  it('the walls stay: the worker not given the basket finds none of its voices; a partner login reads nothing; no read row is written', async () => {
    const rows = await readRows()
    const partner = await call('partner', 'GET', '/floor/chat/search?kind=VOICE')
    expect([401, 403]).toContain(partner.statusCode)
    expect(partner.body).not.toContain('Made-up')
    // The worker (another department, not given basket 1) finds none of basket 1's voices, with or without a length.
    const theirs = (await ok('worker', 'GET', '/floor/chat/search?kind=VOICE')).results as Json[]
    expect(theirs.filter((result) => result.key === A.bundle1)).toEqual([])
    expect(await readRows()).toBe(rows)
  })

  it('the wall: no price key, no customer name and no person id in any answer read here', async () => {
    for (const body of bodies) {
      expect(body).not.toMatch(PRICE_KEY)
      expect(body).not.toMatch(PERSON_KEYS)
      for (const name of CUSTOMER_NAMES) expect(body).not.toContain(name)
    }
  })
})
// ---- end owr-s5-9 step 2

/**
 * owr-s5-20 step 9 (look S5-4 (1); P/chat.js chatBubble "Petra Printer · Patch & print"): a named worker's bubble carries the department
 * their phone picked in its open session (here the worker's phone: Molding, set in beforeAll); the reader's own bubble ("You"), a bubble
 * at a site that names nobody and the office's carry none. Nothing else of the person (no id, no station).
 */
describe('owr-s5-20 step 9 — a worker\'s bubble names the department their phone picked', () => {
  // Check red 6 (a): the gate ON at A1 for this block, as every block that reads or writes the chat does (each switches it back off).
  let gateOff: (() => Promise<void>) | null = null
  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })
  afterAll(async () => {
    await gateOff?.()
  })

  it('the team leader reads the worker\'s message with the worker\'s department; "You" and a site that names nobody: none', async () => {
    const words = `Made-up: department check ${run}`
    await post('worker', 'everybody', { text: words })
    const molding = (await admin<{ number: number; name: string }>('SELECT number, name FROM "Department" WHERE id = $1', [A.molding]))[0]!
    const theirs = (await ok('lead', 'GET', '/floor/chat/everybody/messages')).messages.find((message: Json) => message.text === words)
    expect(theirs).toMatchObject({ face: 'WORKER', department: { number: molding.number, name: molding.name } })
    expect(Object.keys(theirs.department).sort()).toEqual(['name', 'nameI18n', 'number', 'shortName'])
    const mine = (await ok('worker', 'GET', '/floor/chat/everybody/messages')).messages.find((message: Json) => message.text === words)
    expect(mine).toMatchObject({ face: 'YOU', department: null })
    await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      const nameless = (await ok('lead', 'GET', '/floor/chat/everybody/messages')).messages.find((message: Json) => message.text === words)
      expect(nameless).toMatchObject({ face: 'FLOOR', name: null, department: null })
    } finally {
      await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
  })
})

// ---- owr-f1-wall (the floor chat file WALL): POST /floor/chat/:key/files/:fileId/complete takes only a file shared with the floor ----
/**
 * Before: complete looked the file up by id, the chat's record and kind only, then answered the file's view through the site's SYSTEM
 * uploader — a floor device that sent the id of an OFFICE-ONLY photo of its basket's work order got that file's name, checksum, size
 * and sharing back (a priced one too: B-CP-014 never names it), and a pending office upload was confirmed by the floor. Now such a file
 * is the same "File not found." as an unknown id, and nothing of it changes; the floor's own upload (born OFFICE + FLOOR) completes.
 */
describe('owr-f1-wall — the floor completes only a file shared with the floor', () => {
  let gateOff: (() => Promise<void>) | null = null
  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })
  afterAll(async () => {
    await gateOff?.()
  })

  /** An OFFICE-ONLY photo of WO-0001 (the chat record of A.bundle1's basket), priced, with a name and checksum of its own. */
  async function officeOnlyPhoto(status: 'AVAILABLE' | 'PENDING_UPLOAD'): Promise<{ id: string; name: string; sha: string }> {
    const id = newId()
    const name = `Made-up office price sheet ${run} ${status}.jpg`
    const sha = createHash('sha256').update(`office-only ${id}`).digest('hex')
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    await admin(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt", priced)
       VALUES ($1, $2, $3, 'WorkOrder', $4, 'PHOTO', $5, 'image/jpeg', 100, $6, $7, $8, $9::"FileStatus", '{OFFICE}'::"FileAudience"[], NULL, CASE WHEN $9 = 'AVAILABLE' THEN now() END, true)`,
      [id, A.tenant, A.companyA, A.wo1, name, sha, store, `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`, status],
    )
    return { id, name, sha }
  }
  const complete = (fileId: string) => call('worker', 'POST', `/floor/chat/${A.bundle1}/files/${fileId}/complete`)
  const rowOf = async (fileId: string) => (await admin<{ status: string; version: number; visibility: string[] }>('SELECT status::text AS status, version, visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [fileId]))[0]!

  it('the allowed side: the floor\'s own photo, announced, sent and completed (200), shared OFFICE + FLOOR; no `priced` key in either answer', async () => {
    const body = madeUpJpeg(`made-up floor photo ${run} ${newId()}`)
    const announced = await ok('worker', 'POST', `/floor/chat/${A.bundle1}/files`, { originalName: 'patch.jpg', contentType: 'image/jpeg', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
    expect(announced.file).toMatchObject({ status: 'PENDING_UPLOAD', visibility: ['OFFICE', 'FLOOR'] })
    const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
    expect(sent.statusCode, sent.body).toBe(200)
    const done = await complete(announced.file.id)
    expect(done.statusCode, done.body).toBe(200)
    bodies.push(done.body)
    expect(done.json().file).toMatchObject({ id: announced.file.id, status: 'AVAILABLE', visibility: ['OFFICE', 'FLOOR'] })
    for (const answer of [announced.file, done.json().file]) expect(answer).not.toHaveProperty('priced')
  })

  it('an OFFICE-ONLY (priced) photo of the same chat record, AVAILABLE: 404 "File not found." as an unknown id — no name, no checksum, nothing changed', async () => {
    const office = await officeOnlyPhoto('AVAILABLE')
    const before = await rowOf(office.id)
    const refused = await complete(office.id)
    expect(refused.statusCode, refused.body).toBe(404)
    expect(refused.json().error.message).toBe('File not found.')
    for (const secret of [office.name, office.sha, 'price sheet']) expect(refused.body).not.toContain(secret)
    // The same answer as an id nobody has.
    const unknown = await complete(newId())
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json().error.message).toBe(refused.json().error.message)
    expect(await rowOf(office.id)).toEqual(before)
  })

  it('a PENDING office-only upload of the same chat record: the same 404, and its row is still pending (the floor confirms nothing of the office)', async () => {
    const pending = await officeOnlyPhoto('PENDING_UPLOAD')
    const refused = await complete(pending.id)
    expect(refused.statusCode, refused.body).toBe(404)
    expect(refused.json().error.message).toBe('File not found.')
    for (const secret of [pending.name, pending.sha]) expect(refused.body).not.toContain(secret)
    expect(await rowOf(pending.id)).toEqual({ status: 'PENDING_UPLOAD', version: 1, visibility: ['OFFICE'] })
  })
})
// ---- end owr-f1-wall
