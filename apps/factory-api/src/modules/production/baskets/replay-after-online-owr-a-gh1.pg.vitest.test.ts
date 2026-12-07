import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-a-gh1 (glitch hunt 2026-12-07, row A5) — a kept act whose ONLINE try the office already wrote (its answer lost on the way back)
 * is answered `duplicate` by the queue, never written twice and never a 500 that holds the whole send. The phone's online try sends
 * the act's client event id as its Idempotency-Key; the queue replays it under `<device>.<client event id>`. Before: Will be late and
 * Tell the office ran their command again and hit the row's unique client id (P2002 → 500 for POST /floor/sync, every later act of
 * the device held for ever); a move or its undo ran again. Real routes, a throwaway PostgreSQL 17 database from the migrations (the
 * runtime logins and row-level security real), the factory-db seeds. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/replay-after-online-owr-a-gh1`.
 */

let h: Harness
let app: FastifyInstance

const ns = 'replay-after-online'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  sew: idOf('production:WO-0001:operation:20'),
  phone: newId(),
  leadPhone: newId(),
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
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move']),
  lead: floorAt(A.leadPhone, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move']),
}
const WORKER_OF: Record<string, string> = { worker: A.operator, lead: A.lead }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let cid = 0
const clientId = () => `evt-${run}-${String(++cid).padStart(4, '0')}`
let keys = 0
/** The phone's online try: its Idempotency-Key IS the act's client event id (floor/basket/api.ts, floor/me/api.ts). */
const online = (session: string, url: string, payload: Json, key: string) =>
  app.inject({ method: 'POST', url, headers: { 'x-test-session': session, 'idempotency-key': key }, payload })
let seq = 0
/** One send of the queue (POST /floor/sync): the signed-in person's acts, in the tablet's order. */
async function sync(session: string, acts: readonly { readonly clientEventId: string; readonly kind: string; readonly payload: Json }[]) {
  const events = acts.map((act) => ({ ...act, seq: ++seq, occurredAt: new Date().toISOString(), workerId: WORKER_OF[session] }))
  return app.inject({ method: 'POST', url: '/floor/sync', headers: { 'x-test-session': session, 'idempotency-key': `rp-${run}-${++keys}` }, payload: { sentAt: new Date().toISOString(), events } })
}

beforeAll(async () => {
  h = await startHarness('replay_after_online')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // A1 names workers: the team leader acknowledged the information notice too (the seeds acknowledge it for the operator only).
  await admin('INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2', [A.lead, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Leader phone', 'HANDHELD', 'ACTIVE', now())`, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('owr-a-gh1 — the queue replays an act its online try already wrote', () => {
  it('Will be late: duplicate (the try\'s warning), ONE row, and the next act of the same send is recorded', async () => {
    const id = clientId()
    const tried = await online('lead', '/production/baskets/late', { bundleIds: [A.bundle1], days: 2, reason: 'MATERIAL', clientEventId: id }, id)
    expect(tried.statusCode, tried.body).toBe(201)
    const warningId = tried.json().warnings[0].id as string
    const next = clientId()
    const sent = await sync('lead', [
      { clientEventId: id, kind: 'production.baskets.late', payload: { bundleIds: [A.bundle1], days: 2, reason: 'MATERIAL' } },
      { clientEventId: next, kind: 'production.baskets.flag', payload: { bundleIds: [A.bundle2], kind: 'FIRST', on: true } },
    ])
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().events.map((event: Json) => [event.clientEventId, event.status])).toEqual([[id, 'duplicate'], [next, 'accepted']])
    expect(sent.json().events[0].result).toEqual({ type: 'FloorLateWarning', id: warningId })
    expect(await admin('SELECT count(*)::int AS n FROM "FloorLateWarning" WHERE "clientEventId" = $1', [id])).toEqual([{ n: 1 }])
    expect(await admin('SELECT count(*)::int AS n FROM "BasketFlag" WHERE "clientEventId" = $1', [next])).toEqual([{ n: 1 }])
  })

  it('Tell the office with the name: duplicate (the try\'s suggestion), ONE row', async () => {
    const id = clientId()
    const tried = await online('worker', '/floor/suggestions', { kind: 'IDEA', words: 'A second glue pot at stitching.', withName: true, clientEventId: id }, id)
    expect(tried.statusCode, tried.body).toBe(201)
    const sent = await sync('worker', [{ clientEventId: id, kind: 'floor.suggestion', payload: { kind: 'IDEA', words: 'A second glue pot at stitching.', withName: true } }])
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().events[0]).toMatchObject({ status: 'duplicate', result: { type: 'FloorSuggestion', id: tried.json().suggestion.id } })
    expect(await admin('SELECT count(*)::int AS n FROM "FloorSuggestion" WHERE "clientEventId" = $1', [id])).toEqual([{ n: 1 }])
  })

  it('Tell the office WITHOUT the name: still refused by the queue (never looked up: the ledger never links it to the device)', async () => {
    const id = clientId()
    const tried = await online('worker', '/floor/suggestions', { kind: 'WRONG', words: 'The light at table 3 flickers.', withName: false, clientEventId: id }, id)
    expect(tried.statusCode, tried.body).toBe(201)
    const sent = await sync('worker', [{ clientEventId: id, kind: 'floor.suggestion', payload: { kind: 'WRONG', words: 'The light at table 3 flickers.', withName: false } }])
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().events[0]).toMatchObject({ status: 'refused', result: null, refusal: { code: 'ANON_ONLINE' } })
  })

  it('a move and its undo: duplicate (the try\'s group), the baskets move once', async () => {
    const id = clientId()
    const tried = await online('worker', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: A.sew, kind: 'TAKEN_HERE', clientEventId: id }, id)
    expect(tried.statusCode, tried.body).toBe(201)
    const groupId = tried.json().groupId as string
    const sent = await sync('worker', [{ clientEventId: id, kind: 'production.baskets.move', payload: { bundleIds: [A.bundle1], toOperationId: A.sew, kind: 'TAKEN_HERE' } }])
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().events[0]).toMatchObject({ status: 'duplicate', result: { type: 'BasketMove', id: groupId } })
    expect(await admin('SELECT count(*)::int AS n FROM "BasketMove" WHERE "clientEventId" = $1', [id])).toEqual([{ n: 1 }])
    const undo = clientId()
    const undone = await online('worker', `/production/baskets/moves/${groupId}/undo`, { clientEventId: undo }, undo)
    expect(undone.statusCode, undone.body).toBe(201)
    const again = await sync('worker', [{ clientEventId: undo, kind: 'production.baskets.moveUndo', payload: { groupId } }])
    expect(again.statusCode, again.body).toBe(200)
    expect(again.json().events[0]).toMatchObject({ status: 'duplicate', result: { type: 'BasketMove', id: undone.json().groupId } })
    expect(await admin('SELECT count(*)::int AS n FROM "BasketMove" WHERE "clientEventId" = $1', [undo])).toEqual([{ n: 1 }])
  })

  it('a kept act with NO online try runs as before (accepted, one row)', async () => {
    const id = clientId()
    const sent = await sync('lead', [{ clientEventId: id, kind: 'production.baskets.late', payload: { bundleIds: [A.bundle2], days: 1, reason: 'PEOPLE' } }])
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().events[0].status).toBe('accepted')
    expect(await admin('SELECT count(*)::int AS n FROM "FloorLateWarning" WHERE "clientEventId" = $1', [id])).toEqual([{ n: 1 }])
  })
})
