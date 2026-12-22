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
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { SYSTEM_ACTOR_ID, testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { applyBasketSignal } from './queued'

/**
 * owb-fl3 (S5 server B) — the team leader's Do this first and Will be late, Tell the office and the Me page, on the local stack
 * with the app's real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security and
 * the …_floor_baskets_2 / …_order_workflow guards are real) and the factory-db seeds up to the line's signals (plant A1 names
 * workers; its operator acknowledged the notice; WO-0001 with its bundles). Written, not run (Owner rule: checks at the end).
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/signals`.
 *
 * Walls: a worker (not a leader) cannot set FIRST or late; another site's basket is not found; a suggestion without the name
 * keeps no worker, employee or device (row, audit actor) and never goes through the queue; the Me page's done count waits for
 * the PIN step-up.
 */

let h: Harness
let app: FastifyInstance

const ns = 'basket-signals'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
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
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `sig-${run}-${++keys}`
let cid = 0
const clientId = () => `evt-${run}-${String(++cid).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

beforeAll(async () => {
  h = await startHarness('basket_signals')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('Do this first (floor.lead)', () => {
  it('REFUSED for a worker who is not a team leader (403)', async () => {
    expect((await call('worker', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: true, clientEventId: clientId() })).statusCode).toBe(403)
    expect((await call('worker', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1], days: 2, reason: 'MATERIAL', clientEventId: clientId() })).statusCode).toBe(403)
  })

  it('sets one open FIRST per basket under one event, keeps the one that has it, clears once', async () => {
    const first = await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1, A.bundle2], kind: 'FIRST', on: true, clientEventId: clientId() })
    expect(first).toMatchObject({ changed: 2, stay: 0 })
    const again = await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: true, clientEventId: clientId() })
    expect(again).toMatchObject({ changed: 0, stay: 1 })
    const open = await admin('SELECT "bundleId", "setByWorkerId", "deviceId" FROM "BasketFlag" WHERE "bundleId" = ANY($1::uuid[]) AND "clearedAt" IS NULL ORDER BY "bundleId"', [[A.bundle1, A.bundle2]])
    expect(open).toHaveLength(2)
    const cleared = await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: false, clientEventId: clientId() })
    expect(cleared).toMatchObject({ changed: 1, flags: [{ bundleId: A.bundle1, first: false }] })
    expect((await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: false, clientEventId: clientId() })).changed).toBe(0)
  })

  it('REFUSED: more than 50 baskets (400), a basket that does not exist here (404)', async () => {
    const many = Array.from({ length: 51 }, () => newId())
    expect((await call('lead', 'POST', '/production/baskets/flags', { bundleIds: many, kind: 'FIRST', on: true, clientEventId: clientId() })).statusCode).toBe(400)
    expect((await call('lead', 'POST', '/production/baskets/flags', { bundleIds: [newId()], kind: 'FIRST', on: true, clientEventId: clientId() })).statusCode).toBe(404)
  })
})

describe('Will be late (floor.lead)', () => {
  it('writes ONE OPEN warning per work order (the whole work order for two of its baskets); days 1·2·3·5 only', async () => {
    const answer = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1, A.bundle2], days: 3, reason: 'MACHINE', clientEventId: clientId() }, 201)
    expect(answer.warnings).toHaveLength(1)
    expect(answer.warnings[0]).toMatchObject({ workOrderId: A.wo1, bundleId: null, days: 3, reason: 'MACHINE', state: 'OPEN' })
    const one = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1], days: 1, reason: 'PEOPLE', clientEventId: clientId() }, 201)
    expect(one.warnings[0]).toMatchObject({ bundleId: A.bundle1 })
    const row = (await admin('SELECT state::text AS state, "answeredAt", "deviceId" FROM "FloorLateWarning" WHERE id = $1', [answer.warnings[0].id]))[0]!
    expect(row).toMatchObject({ state: 'OPEN', answeredAt: null, deviceId: A.leadTablet })
    expect((await call('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1], days: 4, reason: 'PEOPLE', clientEventId: clientId() })).statusCode).toBe(400)
  })
})

describe('Tell the office', () => {
  it('WITHOUT the name: no worker, no employee, no device on the row; the audit actor is the system', async () => {
    const answer = await ok('worker', 'POST', '/floor/suggestions', { kind: 'IDEA', words: 'A second glue pot at stitching.', withName: false, clientEventId: clientId() }, 201)
    expect(answer.suggestion).toMatchObject({ kind: 'IDEA', withName: false })
    const row = (await admin('SELECT "workerId", "employeeId", "deviceId", words FROM "FloorSuggestion" WHERE id = $1', [answer.suggestion.id]))[0]!
    expect(row).toMatchObject({ workerId: null, employeeId: null, deviceId: null, words: 'A second glue pot at stitching.' })
    const audit = await admin('SELECT "actorId" FROM "AuditLog" WHERE "recordId" = $1', [answer.suggestion.id])
    expect(audit.map((entry) => entry.actorId)).toEqual([SYSTEM_ACTOR_ID])
  })

  it('WITH the name: the worker (the site names workers) and the device; the kind alone is enough', async () => {
    const answer = await ok('worker', 'POST', '/floor/suggestions', { kind: 'THANKS', withName: true, clientEventId: clientId() }, 201)
    expect(answer.suggestion.withName).toBe(true)
    expect((await admin('SELECT "workerId", "deviceId" FROM "FloorSuggestion" WHERE id = $1', [answer.suggestion.id]))[0]).toMatchObject({ workerId: A.operator, deviceId: A.phone })
  })

  it('the offline queue takes a named one and REFUSES one without the name (its ledger names the worker)', async () => {
    const caller = callerFor(h.database, { ...(SESSIONS.worker as SessionContext), requestId: `sig-${run}` } as RequestContext)
    const anonymous = clientId()
    const refused = await applyBasketSignal(caller, { kind: 'floor.suggestion', clientEventId: anonymous, payload: { kind: 'WRONG', words: 'The light at table 3 flickers.', withName: false } }, `${A.phone}.${anonymous}`)
    expect(refused).toMatchObject({ status: 'refused', refusal: { code: 'ANON_ONLINE' } })
    const named = clientId()
    expect((await applyBasketSignal(caller, { kind: 'floor.suggestion', clientEventId: named, payload: { kind: 'IDEA', withName: true } }, `${A.phone}.${named}`)).status).toBe('accepted')
  })
})

describe('the Me page (GET /floor/me/profile)', () => {
  it('my team, the languages, the departments; the done count only after the PIN step-up', async () => {
    const before = await ok('worker', 'GET', '/floor/me/profile')
    expect(before).toMatchObject({ subject: 'WORKER', doneToday: null })
    expect(Array.isArray(before.departments) && before.departments.length > 0).toBe(true)
    expect(['SKILLS', 'ALL']).toContain(before.departmentsFrom)
    expect(before.floorLocales).toEqual(expect.arrayContaining(['it']))
    await admin('UPDATE "FloorSession" SET "pinVerifiedAt" = now() WHERE id = $1', [A.phoneSession])
    const after = await ok('worker', 'GET', '/floor/me/profile')
    expect(typeof after.doneToday).toBe('number')
  })

  // owr-s5-20 step 8 (look F7; P/floor.js floorMe `T.lead !== UI.person`): the leader carries `self` — by identity (the same employee),
  // never by role and name; nothing else of the leader goes back (no id).
  it('owr-s5-20 step 8: `self` says whether the team\'s leader is the reader herself; the leader carries a name and that only', async () => {
    const isLead = async (workerId: string): Promise<boolean> =>
      (await admin<{ yes: boolean }>(`SELECT EXISTS (SELECT 1 FROM "Worker" w JOIN "TeamMember" m ON m."employeeId" = w."employeeId" WHERE w.id = $1 AND m."isLead" AND m."until" IS NULL) AS yes`, [workerId]))[0]!.yes
    for (const [session, workerId] of [['worker', A.operator], ['lead', A.lead]] as const) {
      const profile = await ok(session, 'GET', '/floor/me/profile')
      if (!profile.leader) continue
      expect(Object.keys(profile.leader).sort(), session).toEqual(['name', 'self'])
      expect(profile.leader.self, session).toBe(await isLead(workerId))
    }
  })
})

describe('owb-fl-lm8 — My day\'s numbers (GET /floor/me/day; look row 14: counts only, no money, no PIN)', () => {
  const day = async (session: string) => (await ok(session, 'GET', '/floor/me/day')).counts as { started: number; done: number; problems: number } | null
  /** One operation of WO-0001 (any: a START counts wherever it is). */
  const operationOf = async () => (await admin<{ id: string }>('SELECT id::text AS id FROM "WorkOrderOperation" WHERE "workOrderId" = $1 ORDER BY seq LIMIT 1', [A.wo1]))[0]!.id
  /** A START by this worker now (the terminal's command writes it; here by hand, the triggers off for the one statement). */
  async function startBy(workerId: string, deviceId: string): Promise<string> {
    const id = newId()
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(
        `INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "workerId", "deviceId", "clientScanId", "serverTime") VALUES ($1, $2, $3, $4, $5, $6, 'START', $7, $8, $9, now())`,
        [id, A.tenant, A.siteA1, A.wo1, await operationOf(), A.bundle2, workerId, deviceId, `lm8-day-${run}-${id.slice(0, 8)}`],
      )
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    return id
  }

  it('the signed-in worker\'s own counts, without the PIN step-up; no money key', async () => {
    await admin('UPDATE "FloorSession" SET "pinVerifiedAt" = NULL WHERE id = $1', [A.phoneSession])
    const response = await call('worker', 'GET', '/floor/me/day')
    expect(response.statusCode, response.body).toBe(200)
    expect(Object.keys(response.json())).toEqual(['counts'])
    expect(response.body).not.toMatch(/price|amount|cost|pay|earn|money|currency/i)
    const counts = response.json().counts
    expect(counts).toEqual({ started: expect.any(Number), done: expect.any(Number), problems: expect.any(Number) })
    // Done is the profile's count: today's REPORTs of this worker that stand (the profile shows it after the PIN only).
    await admin('UPDATE "FloorSession" SET "pinVerifiedAt" = now() WHERE id = $1', [A.phoneSession])
    expect(counts.done).toBe((await ok('worker', 'GET', '/floor/me/profile')).doneToday)
  })

  it('a START of mine counts once in Started; another worker\'s never (each reads only their own)', async () => {
    const before = (await day('worker'))!
    const leadBefore = (await day('lead'))!
    const id = await startBy(A.operator, A.phone)
    let again: string | null = null
    try {
      expect((await day('worker'))!.started).toBe(before.started + 1)
      expect((await day('lead'))!.started).toBe(leadBefore.started)
      // Started again (after a pause, or when it came back): the same basket, once. Else "Started 8 · Done 5" says that three are lost.
      again = await startBy(A.operator, A.phone)
      expect((await day('worker'))!.started).toBe(before.started + 1)
    } finally {
      await admin('BEGIN')
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin('DELETE FROM "OperationScan" WHERE id = ANY($1::uuid[])', [[id, again].filter(Boolean)])
      await admin('COMMIT')
    }
  })

  it('Problems: the problems I told today (the floor\'s problem types), as SQL counts them', async () => {
    const counted = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM "HelpCall" c JOIN "HelpCallType" t ON t.id = c."typeId"
        WHERE c."siteId" = $1 AND c."workerId" = $2 AND t.code = ANY($3::text[])
          AND c."sentAt" >= (date_trunc('day', now() AT TIME ZONE (SELECT timezone FROM "Site" WHERE id = $1)) AT TIME ZONE (SELECT timezone FROM "Site" WHERE id = $1))`,
      [A.siteA1, A.operator, ['MATERIAL', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER']],
    )
    expect((await day('worker'))!.problems).toBe(counted[0]!.n)
  })

  it('a site that records stations: no person\'s numbers (null, never a zero that is not true)', async () => {
    await admin('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      expect(await day('worker')).toBeNull()
    } finally {
      await admin('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
  })
})

// ---- owr-s5-2 step 1 (lane owr-, S5 the floor; plan.md § 1 "Floor": live Do this first · Will be late) ---------------------------------
describe('owr-s5-2 — the live events: each command writes its outbox row (ids only; the customer for the wall; no person, no device)', () => {
  type Row = { subject: string; siteId: string | null; companyId: string | null; payload: Json }
  const rowsOf = (type: string) => admin<Row>('SELECT subject, "siteId", "companyId", payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id', [A.tenant, type])
  const partyOfWo1 = async () => (await admin<{ partyId: string | null }>('SELECT "partyId" FROM "WorkOrder" WHERE id = $1', [A.wo1]))[0]!.partyId
  const PERSON = /worker|employee|device|user|name|actor|reason|days|code/i

  it('Do this first: one production.basket_flag_changed per work order of the baskets that changed; none when nothing changed', async () => {
    // Off first, whatever the tests before left (clearing what is off writes no row of this act).
    await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1, A.bundle2], kind: 'FIRST', on: false, clientEventId: clientId() })
    const before = (await rowsOf('production.basket_flag_changed')).length
    const set = await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1, A.bundle2], kind: 'FIRST', on: true, clientEventId: clientId() })
    expect(set.changed).toBe(2)
    const afterSet = await rowsOf('production.basket_flag_changed')
    expect(afterSet).toHaveLength(before + 1)
    const row = afterSet.at(-1)!
    expect(row).toMatchObject({ subject: A.wo1, siteId: A.siteA1, companyId: A.companyA })
    expect(Object.keys(row.payload).sort()).toEqual(['bundleIds', 'kind', 'on', 'partyId', 'workOrderId'])
    expect(row.payload).toMatchObject({ workOrderId: A.wo1, kind: 'FIRST', on: true, partyId: await partyOfWo1() })
    expect([...row.payload.bundleIds].sort()).toEqual([A.bundle1, A.bundle2].sort())
    for (const key of Object.keys(row.payload)) expect(key, 'no person, device, reason or code on the event').not.toMatch(PERSON)
    // Set again: nothing changed, nothing emitted.
    expect((await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: true, clientEventId: clientId() })).changed).toBe(0)
    expect(await rowsOf('production.basket_flag_changed')).toHaveLength(before + 1)
    // Cleared: one more row, on false, naming only the basket that changed.
    await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: false, clientEventId: clientId() })
    const cleared = await rowsOf('production.basket_flag_changed')
    expect(cleared).toHaveLength(before + 2)
    expect(cleared.at(-1)!.payload).toMatchObject({ workOrderId: A.wo1, bundleIds: [A.bundle1], on: false })
  })

  it('a resent act (the same key) answers from its receipt and writes no second row', async () => {
    await ok('lead', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: false, clientEventId: clientId() })
    const before = (await rowsOf('production.basket_flag_changed')).length
    const body = { bundleIds: [A.bundle1], kind: 'FIRST', on: true, clientEventId: clientId() }
    const key = freshKey()
    const send = () => app.inject({ method: 'POST', url: '/production/baskets/flags', headers: { 'x-test-session': 'lead', 'idempotency-key': key }, payload: body })
    expect((await send()).statusCode).toBe(200)
    const again = await send()
    expect(again.statusCode, again.body).toBe(200)
    expect(again.json().replayed).toBe(true)
    expect(await rowsOf('production.basket_flag_changed')).toHaveLength(before + 1)
  })

  it('Will be late: one production.basket_late_told per warning, naming its basket (or none) — never the reason, the days, the person or the device', async () => {
    const before = (await rowsOf('production.basket_late_told')).length
    const whole = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1, A.bundle2], days: 2, reason: 'MATERIAL', clientEventId: clientId() }, 201)
    const one = await ok('lead', 'POST', '/production/baskets/late', { bundleIds: [A.bundle2], days: 5, reason: 'REDO', clientEventId: clientId() }, 201)
    const rows = await rowsOf('production.basket_late_told')
    expect(rows).toHaveLength(before + 2)
    const [first, second] = rows.slice(-2)
    expect(first).toMatchObject({ subject: A.wo1, siteId: A.siteA1, companyId: A.companyA })
    expect(first!.payload).toMatchObject({ workOrderId: A.wo1, warningId: whole.warnings[0].id, bundleId: null, partyId: await partyOfWo1() })
    expect([...first!.payload.bundleIds].sort()).toEqual([A.bundle1, A.bundle2].sort())
    expect(second!.payload).toMatchObject({ warningId: one.warnings[0].id, bundleId: A.bundle2, bundleIds: [A.bundle2] })
    for (const row of [first!, second!]) {
      expect(Object.keys(row.payload).sort()).toEqual(['bundleId', 'bundleIds', 'partyId', 'warningId', 'workOrderId'])
      expect(JSON.stringify(row.payload)).not.toMatch(/MATERIAL|REDO|Leader tablet/)
      for (const key of Object.keys(row.payload)) expect(key).not.toMatch(PERSON)
    }
  })

  it('a worker who is not a team leader writes nothing (403, no row)', async () => {
    const flags = (await rowsOf('production.basket_flag_changed')).length
    const late = (await rowsOf('production.basket_late_told')).length
    expect((await call('worker', 'POST', '/production/baskets/flags', { bundleIds: [A.bundle1], kind: 'FIRST', on: true, clientEventId: clientId() })).statusCode).toBe(403)
    expect((await call('worker', 'POST', '/production/baskets/late', { bundleIds: [A.bundle1], days: 1, reason: 'PEOPLE', clientEventId: clientId() })).statusCode).toBe(403)
    expect(await rowsOf('production.basket_flag_changed')).toHaveLength(flags)
    expect(await rowsOf('production.basket_late_told')).toHaveLength(late)
  })
})
// ---- end owr-s5-2 step 1

// ---- owr-s5-2 step 5b (lane owr-, S5 the floor; R6 C13; BASE owr-b-1 ProductTypeProfile.smallParts) ---------------------------------------
describe('owr-s5-2 — a molded part (its product type profile marked small parts) reads as small parts on the floor', () => {
  /** Writes a row by hand, the triggers off for the one statement (the office's product settings write it in real life). */
  async function byHand(sql: string, values: unknown[]): Promise<void> {
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(sql, values)
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
  }

  it('the basket page says small parts once the style\'s profile is marked; never before (the floor role reads no profile: the system view does)', async () => {
    const style = (await admin<{ styleId: string; productType: string; productTypeProfileId: string | null }>('SELECT s.id AS "styleId", s."productType"::text AS "productType", s."productTypeProfileId" FROM "WorkOrder" w JOIN "Style" s ON s.id = w."styleId" WHERE w.id = $1', [A.wo1]))[0]!
    const before = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(before.basket.smallParts).toBe(false)
    const profile = newId()
    await byHand(`INSERT INTO "ProductTypeProfile" (id, "tenantId", "companyId", code, name, "productType", "smallParts", "updatedAt") VALUES ($1, $2, $3, $4, 'Molded part (made up)', $5::"ProductType", true, now())`, [profile, A.tenant, A.companyA, `OWR-MOLDED-${run}`, style.productType])
    await byHand('UPDATE "Style" SET "productTypeProfileId" = $2 WHERE id = $1', [style.styleId, profile])
    try {
      const after = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(after.basket.smallParts).toBe(true)
      // The answer carries a yes or no, nothing of the profile itself.
      expect(JSON.stringify(after)).not.toContain('Molded part (made up)')
    } finally {
      await byHand('UPDATE "Style" SET "productTypeProfileId" = $2 WHERE id = $1', [style.styleId, style.productTypeProfileId])
      await byHand('DELETE FROM "ProductTypeProfile" WHERE id = $1', [profile])
    }
  })
})
// ---- end owr-s5-2 step 5b

describe('what the basket page needs for "By mistake" and for the counts', () => {
  const codeOf = async (bundleId: string) => (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [bundleId]))[0]!.code
  const readBasket = async (session: string, bundleId: string) => ok(session, 'GET', `/production/baskets/${await codeOf(bundleId)}`)

  it('a problem says whether THIS device sent it: only there it is taken back, and then it is gone', async () => {
    const typeId = (await ok('worker', 'GET', '/production/calls/station')).tiles.find((tile: Json) => tile.type.code === 'DAMAGED').type.id as string
    const sent = await ok('worker', 'POST', '/production/calls/station', { typeId, clientEventId: clientId(), bundleId: A.bundle1, workOrderId: A.wo1 }, 201)
    expect((await readBasket('worker', A.bundle1)).flags.problem).toMatchObject({ callId: sent.call.id, state: 'SENT', mine: true })
    expect((await readBasket('lead', A.bundle1)).flags.problem).toMatchObject({ callId: sent.call.id, mine: false })
    await ok('worker', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
    expect((await readBasket('worker', A.bundle1)).flags.problem).toBeNull()
  })

  it('a garment counted bad at the step before is none to count at the next one', async () => {
    // Basket 1: none of its steps is reported yet, so the next step's step before is the one reported here. (Basket 2 was sewn already: what
    // reaches its inspection is what sewing passed, whatever is counted at cutting afterwards.)
    const before = await readBasket('worker', A.bundle1)
    expect(before.basket.atStep).toBeLessThanOrEqual(before.basket.quantity)
    const good = before.basket.atStep - 1
    const id = newId()
    await admin('BEGIN')
    try {
      await admin("SET LOCAL session_replication_role = 'replica'")
      await admin(
        `INSERT INTO "OperationScan" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", kind, "goodQuantity", "scrapQuantity", "workerId", "deviceId", "clientScanId", "serverTime") VALUES ($1, $2, $3, $4, $5, $6, 'REPORT', $7, 1, $8, $9, $10, now())`,
        [id, A.tenant, A.siteA1, A.wo1, before.place.operationId, A.bundle1, good, A.operator, A.phone, `at-step-${run}`],
      )
      await admin('COMMIT')
    } catch (error) {
      await admin('ROLLBACK')
      throw error
    }
    const after = await readBasket('worker', A.bundle1)
    expect(after.place.operationId).not.toBe(before.place.operationId)
    expect(after.basket).toMatchObject({ quantity: before.basket.quantity, atStep: good })
  })
})
