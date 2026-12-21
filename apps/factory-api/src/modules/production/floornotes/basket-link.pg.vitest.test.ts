import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { switchOnFloorChat } from '../../people/privacy/testing/performance-gate'

/**
 * owr-s5-25 step 1 (look S5-2 (6), S5-3 (8), S5-3b (4); prototype fplus.js:212 fphoto `basket: bid`; the lead's pick A) — a basket's photo
 * lives in THAT basket's chat only, on the local stack with the app's real routes (a throwaway PostgreSQL 17 database from the
 * migrations: the runtime logins, row-level security and the guards are real — the basket about check among them) and the factory-db
 * seeds (plant A1 names workers and its operator acknowledged the notice; WO-0001 with its baskets 1 and 2). The FLOOR_CHAT gate is a
 * made-up row (testing/performance-gate switchOnFloorChat). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/floornotes/basket-link`.
 *
 *   gate OFF   a floor note that names basket 1 carries no basket (today's rule): the other stations read it on My work
 *   gate ON    the same note is ABOUT basket 1 (aboutKind 'Bundle'): it stands in basket 1's chat, NOT in basket 2's chat of the same
 *              work order, Find names basket 1 (even when basket 2 comes first in the list), My work leaves it out (the chat is its one
 *              path); a note with no basket (the work order's own) stays in both chats; the note written while the gate was off stays
 *              unlinked and stands in both chats (the RISK named in the notes: no stored row is rewritten)
 *   the wall   a restricted order: a worker given only basket 2 never reads basket 1's photo in basket 2's chat (need to know)
 */

let h: Harness
let app: FastifyInstance

const ns = 'floornote-basket'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  actor: idOf('actor'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  phone: newId(),
  phoneSession: newId(),
  leadTablet: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan']),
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
let events = 0
const eventId = () => `fnb-${run}-${String(++events).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': eventId() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

/** A photo of WO-0001 shared with A1's floor, AVAILABLE (as an upload leaves it). */
async function photoFile(): Promise<string> {
  const id = newId()
  const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt")
     VALUES ($1, $2, $3, 'WorkOrder', $4, 'PHOTO', 'basket.jpg', 'image/jpeg', 100, $5, $6, $7, 'AVAILABLE', '{OFFICE,FLOOR}'::"FileAudience"[], $8, now())`,
    [id, A.tenant, A.companyA, A.wo1, createHash('sha256').update(id).digest('hex'), store, `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`, A.siteA1],
  )
  return id
}
/** The basket's Photo tile: the note "Other" with its photo, naming the basket (or none: the work order's own note). */
const photoNote = async (words: string, bundleId: string | null): Promise<string> =>
  (await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}`, { clientEventId: eventId(), tileCode: 'OTHER', note: words, fileIds: [await photoFile()], ...(bundleId ? { bundleId } : {}) }, 201)).messageId as string
const aboutOf = async (messageId: string) => (await admin<{ aboutKind: string | null; aboutId: string | null }>('SELECT "aboutKind", "aboutId"::text AS "aboutId" FROM "Message" WHERE id = $1', [messageId]))[0]!
const chatIds = async (session: string, bundleId: string): Promise<string[]> => (await ok(session, 'GET', `/floor/chat/${bundleId}/messages`)).messages.map((message: Json) => message.id as string)
/** Another station's My work, the notes of WO-0001 in hand (the leader's tablet: not the note's writer). */
const myWorkIds = async (): Promise<string[]> => (await ok('lead', 'GET', `/production/dispatch/mine/messages?workOrderId=${A.wo1}`)).messages.map((message: Json) => message.id as string)
/** The message's time, set by hand (the list's order never rests on two posts' milliseconds). */
const timeOf = (messageId: string, minutesAgo: number) => replica('UPDATE "Message" SET at = now() - make_interval(mins => $2::int) WHERE id = $1', [messageId, minutesAgo])

let gateOff: (() => Promise<void>) | null = null
const ids = {} as { offNote: string; onNote: string; orderNote: string }

beforeAll(async () => {
  h = await startHarness('floornote_basket')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // The operator's own phone (PHONE, their device) with a live session; the leader's tablet.
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  // The seeds' file store (a FAKE R2 account) at test rates (floor-chat.pg owr-s5-21): the messages read presigns each photo.
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await gateOff?.()
  await app?.close()
  await h?.close()
}, 60_000)

describe('the gate OFF at A1 (every site starts closed): today\'s rule', () => {
  it('a photo note naming basket 1 carries no basket; another station reads it on My work', async () => {
    expect(await ok('worker', 'GET', '/floor/chat/state')).toEqual({ on: false })
    ids.offNote = await photoNote('Made-up: a seam is open, gate off', A.bundle1)
    expect(await aboutOf(ids.offNote)).toEqual({ aboutKind: null, aboutId: null })
    expect(await myWorkIds()).toContain(ids.offNote)
  })
})

describe('the gate ON at A1: a basket\'s photo lives in THAT basket\'s chat only', () => {
  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: A.tenant, companyId: A.companyA, siteId: A.siteA1, byId: A.actor })
  })

  it('the note is about basket 1: in basket 1\'s chat, NOT in basket 2\'s chat of the same work order, not on My work', async () => {
    expect(await ok('worker', 'GET', '/floor/chat/state')).toEqual({ on: true })
    ids.onNote = await photoNote(`Made-up: Walrus${run} the logo is crooked`, A.bundle1)
    expect(await aboutOf(ids.onNote)).toEqual({ aboutKind: 'Bundle', aboutId: A.bundle1 })
    expect(await chatIds('lead', A.bundle1)).toContain(ids.onNote)
    expect(await chatIds('lead', A.bundle2)).not.toContain(ids.onNote)
    expect(await chatIds('worker', A.bundle2)).not.toContain(ids.onNote)
    // The basket's chat is its one path: My work leaves it out (as a basket chat message).
    expect(await myWorkIds()).not.toContain(ids.onNote)
  })

  it('Find names basket 1 — even when basket 2 stands first in the list (a newer chat line in basket 2)', async () => {
    const older = (await ok('worker', 'POST', `/floor/chat/${A.bundle1}/messages`, { clientEventId: eventId(), text: 'Made-up: basket 1 starts' }, 201)).messageId as string
    const newer = (await ok('worker', 'POST', `/floor/chat/${A.bundle2}/messages`, { clientEventId: eventId(), text: 'Made-up: basket 2 is next' }, 201)).messageId as string
    // The times by hand: the unlinked note of the gate-off case (in both chats) oldest, then basket 1's lines, basket 2's newest.
    await timeOf(ids.offNote, 30)
    await timeOf(older, 6)
    await timeOf(ids.onNote, 4)
    await timeOf(newer, 1)
    const list = (await ok('lead', 'GET', '/floor/chat')).chats.map((row: Json) => row.key as string)
    expect(list.indexOf(A.bundle2)).toBeGreaterThan(-1)
    expect(list.indexOf(A.bundle2)).toBeLessThan(list.indexOf(A.bundle1))
    for (const query of [`q=Walrus${run}`, `q=Walrus${run}&kind=PHOTO`, 'kind=PHOTO']) {
      const hits = (await ok('lead', 'GET', `/floor/chat/search?${query}`)).results.filter((result: Json) => result.messageId === ids.onNote)
      expect(hits.map((result: Json) => result.key), query).toEqual([A.bundle1])
    }
    // In basket 2's own chat Find never finds it.
    expect((await ok('lead', 'GET', `/floor/chat/search?q=Walrus${run}&key=${A.bundle2}`)).results).toEqual([])
  })

  it('a note with no basket (the work order\'s own) stays in both basket chats, unlinked, on My work', async () => {
    ids.orderNote = await photoNote('Made-up: the whole order waits for thread', null)
    expect(await aboutOf(ids.orderNote)).toEqual({ aboutKind: null, aboutId: null })
    expect(await chatIds('lead', A.bundle1)).toContain(ids.orderNote)
    expect(await chatIds('lead', A.bundle2)).toContain(ids.orderNote)
    expect(await myWorkIds()).toContain(ids.orderNote)
  })

  it('RISK (named): the note written while the gate was off is not rewritten — unlinked, it stands in both basket chats', async () => {
    expect(await aboutOf(ids.offNote)).toEqual({ aboutKind: null, aboutId: null })
    expect(await chatIds('lead', A.bundle1)).toContain(ids.offNote)
    expect(await chatIds('lead', A.bundle2)).toContain(ids.offNote)
  })

  it('the wall (need to know): a restricted order — a worker given only basket 2 never reads basket 1\'s photo there, and basket 1 is shut to them', async () => {
    const [order] = await admin<{ id: string }>('SELECT l."orderId"::text AS id FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE b.id = $1', [A.bundle1])
    const given = newId()
    // FR-13 (fix round 2026-12-21, R4 B): the give is of TODAY as the floor reads it (dispatch/gives.ts givenToday: the site's business day
    // on the server clock), per call — never the database session's current_date (UTC: still yesterday between 00:00 and 01:00 Rome).
    const [site] = await admin<{ timezone: string }>('SELECT timezone FROM "Site" WHERE id = $1', [A.siteA1])
    const workDate = businessDate(serverClock.now(), site!.timezone)
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order!.id])
    await replica(`INSERT INTO "DispatchAssignment" (id, "tenantId", "siteId", "workDate", "workOrderId", "bundleIds", "workerId", "updatedAt") VALUES ($1, $2, $3, $7::date, $4, ARRAY[$5]::uuid[], $6, now())`, [given, A.tenant, A.siteA1, A.wo1, A.bundle2, A.operator, workDate])
    try {
      expect(await chatIds('worker', A.bundle2)).not.toContain(ids.onNote)
      expect((await call('worker', 'GET', `/floor/chat/${A.bundle1}/messages`)).statusCode).toBe(404)
      const hits = (await ok('worker', 'GET', '/floor/chat/search?kind=PHOTO')).results.map((result: Json) => result.messageId)
      expect(hits).not.toContain(ids.onNote)
      // The team leader still reads it in basket 1's chat.
      expect(await chatIds('lead', A.bundle1)).toContain(ids.onNote)
    } finally {
      await replica('DELETE FROM "DispatchAssignment" WHERE id = $1', [given])
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order!.id])
    }
  })
})
