import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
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
import { callerFor } from '../../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
// owr-s5-15 (W-19 (2)): the Design desk's read of the floor's asks (S2's desk reads ONLY through it).
import { answerAsk, openDesignerAsks, takeAsk } from './asks'

/**
 * owr-s5-15 — "Ask the team leader" on a locked basket is ONE tap (design P/core.js:388 ASKS_F `access`, hidden from the Ask window;
 * P/floor.js:53 the yellow "Asked" chip; P/core.js:659 faskDone `gb.worker = a.by`; P/fsteps.js:138 Answered only), on the local
 * stack with the app's real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security
 * and the guards are real) and the factory-db seeds (plant A1 names workers; WO-0001 with its baskets and an order whose team L1-A is
 * led by A1's team leader). Written, not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/calls/ask-access`.
 *
 *   the data      the hand-written data migration (…_production_ask_access_type), run again after the seeds: one ASK_ACCESS type per
 *                 site, the HELP_CALL words once per tenant; again → nothing new
 *   the window    the Ask window keeps its five (the type is never a tile)
 *   the ask       the worker reads the restricted basket with `access` { typeId, asked: false }; one tap = today's
 *                 POST /production/calls/station with the type and the basket; then `asked` true, still RESTRICTED: the ask alone
 *                 gives nothing; a second tap answers the same call; another person of the station is refused ACCESS_ASKED
 *   refused       a site that names nobody (ACCESS_NO_NAME); the worker answering their own ask (ACCESS_OWN_ASK); the worker's station
 *                 closing it as solved (ACCESS_LEADER_ONLY); another site's leader (404); a give refused rolls the answer back
 *   the answer    the team leader's Answered (today's POST /production/calls/:id/solve, the phone queue's path too) solves the ask
 *                 AND gives the basket: the assignment row and its audit row exactly as Give to… writes them (action
 *                 production.assignOperator), dispatch.assignment_changed; the basket opens for the asker
 *   walls         the read's `access` names nobody; no price, no customer name, no person id in the floor's answers
 *   whom          (lead 14's yes, W-19 (2); P help window: the five needs under BOTH Designer and Team leader) an ask goes to the person
 *                 PICKED (HelpCall.askTo, set once): to the Team leader it reaches the Team card, not the Design desk; to the Designer it
 *                 reaches the desk, not the Team card; an ask that names nobody (every older call: null) still goes by its code; the
 *                 database keeps askTo once set (its own guard); a problem or the locked basket's ask names nobody else (400)
 */

let h: Harness
let app: FastifyInstance

const ns = 'ask-access'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  sew1: idOf('site:A1:station:SEW-01'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  teamA: idOf('people:team:A1:L1-A'),
  phone: newId(),
  phoneSession: newId(),
  otherPhone: newId(),
  otherPhoneSession: newId(),
  leadTablet: newId(),
  otherSiteTablet: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const LEADS: Permission[] = ['floor.work', 'floor.lead', 'production.scan', 'production.calls.answer', 'production.dispatch.manage']
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  // The same worker on the same phone, as if they held the team leader's rights: still never the answer to their own ask.
  workerAnswers: floorAt(A.phone, A.operator, LEADS),
  // Another person on a phone of the same department pick (SEW-01).
  otherPerson: floorAt(A.otherPhone, A.lead, ['floor.work', 'production.scan']),
  lead: floorAt(A.leadTablet, A.lead, LEADS),
  otherSiteLead: floorAt(A.otherSiteTablet, A.lead, LEADS, A.siteB1, A.companyB),
  owner: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['companies.view', 'sites.view', 'sites.manage'], companies: 'all', sites: 'all', parties: 'all' }] },
  // owr-s5-15 (W-19 (2)): an office person who answers the floor's asks (the Design desk's reader).
  designer: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: ['production.calls.view', 'production.calls.answer'], companies: 'all', sites: 'all', parties: 'all' }] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only another module reaches: the order's restriction, the site's rule). */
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
const eventId = () => `access-${run}-${String(++events).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = eventId()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** The refusal of an error answer (`{ error: { code, message, issues } }`): its `refusal/<CODE>` path. */
const refusalOf = (body: Json): string | undefined => (body.error?.issues as { path: string }[] | undefined)?.find((issue) => issue.path.startsWith('refusal/'))?.path
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i
const CUSTOMER_NAME = /Seed Customer One|Seed Racing/

/** The hand-written data migration, by its name (the lead renumbers its timestamp, never its name). */
const MIGRATIONS = fileURLToPath(new URL('../../../../../../packages/factory-db/prisma/migrations/', import.meta.url))
const dataMigration = (): string => {
  const folders = readdirSync(MIGRATIONS).filter((folder) => folder.endsWith('_production_ask_access_type'))
  expect(folders, 'one …_production_ask_access_type folder').toHaveLength(1)
  return readFileSync(`${MIGRATIONS}${folders[0]}/migration.sql`, 'utf8')
}
const accessTypes = () => admin<{ id: string; siteId: string; kind: string; active: boolean; responderTeamId: string | null; escalateAfterMinutes: number | null; offStandardCodeId: string | null }>(
  `SELECT id::text AS id, "siteId"::text AS "siteId", kind::text AS kind, active, "responderTeamId"::text AS "responderTeamId", "escalateAfterMinutes", "offStandardCodeId"::text AS "offStandardCodeId" FROM "HelpCallType" WHERE code = 'ASK_ACCESS' ORDER BY "siteId", id`,
)
const accessWords = () => admin<{ tenantId: string; labelEn: string; labelIt: string }>(`SELECT "tenantId"::text AS "tenantId", "labelEn", "labelIt" FROM "ReasonCode" WHERE list = 'HELP_CALL' AND code = 'ASK_ACCESS' ORDER BY "tenantId"`)
const givenTo = (workerId: string) => admin<{ id: string; workOrderOperationId: string | null; bundleIds: string[] }>(
  'SELECT id::text AS id, "workOrderOperationId"::text AS "workOrderOperationId", "bundleIds"::text[] AS "bundleIds" FROM "DispatchAssignment" WHERE "workerId" = $1 AND $2 = ANY("bundleIds")',
  [workerId, A.bundle1],
)
const callRow = async (id: string) => (await admin<{ status: string; workerId: string | null }>('SELECT status::text AS status, "workerId"::text AS "workerId" FROM "HelpCall" WHERE id = $1', [id]))[0]!

let orderId = ''
let typeId = ''
let askId = ''
let basketStep = ''

beforeAll(async () => {
  h = await startHarness('ask_access')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // The operator's own phone and another person's phone (PHONE mode, live sessions); the team leader's tablet; a B1 tablet.
  const phone = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`
  await admin(phone, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator, 'Operator phone'])
  await admin(phone, [A.otherPhone, A.tenant, A.companyA, A.siteA1, A.lead, 'Second phone'])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])
  const session = `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`
  await admin(session, [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')])
  await admin(session, [A.otherPhoneSession, A.tenant, A.siteA1, A.otherPhone, A.lead, randomBytes(32).toString('hex')])
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.otherPhone, A.otherPhoneSession])

  const [order] = await admin<{ id: string; companyId: string; partyId: string }>(
    'SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1',
    [A.bundle1],
  )
  expect(order, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  orderId = order!.id
  // The order is with team L1-A (in charge), led by A1's team leader: their Team card reads its baskets (help-take's set-up).
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
  await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order!.companyId, order!.partyId, A.siteA1, orderId, A.teamA])

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )

  // Both phones stand in the basket's department, at SEW-01 (the department pick: a phone's call goes to its station).
  const read = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
  const step = (read.route.steps as Json[]).find((one) => one.state === 'HERE')
  expect(step?.department?.id, 'bundle 1 stands at a step of a department').toBeTruthy()
  basketStep = step!.operationId
  await admin('UPDATE "FloorSession" SET "departmentId" = $2, "stationId" = $3, "placeToldAt" = now() WHERE id = ANY($1::uuid[])', [[A.phoneSession, A.otherPhoneSession], step!.department.id, A.sew1])
  // The order is restricted on the floor: only the team leader and the people given its baskets open them (need to know).
  await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [orderId])
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the data migration (…_production_ask_access_type: data only, additive)', () => {
  it('gives every site ONE ASK_ACCESS type and every tenant with a HELP_CALL list its words; run again, nothing changes', async () => {
    // The harness migrated an empty database (no site then): the seeded sites have none yet.
    expect(await accessTypes()).toEqual([])
    await h.db.admin.query(dataMigration())
    const sites = await admin<{ id: string }>('SELECT id::text AS id FROM "Site" ORDER BY id')
    const types = await accessTypes()
    expect(types.map((type) => type.siteId)).toEqual(sites.map((site) => site.id))
    for (const type of types) expect(type).toMatchObject({ kind: 'OTHER', active: true, responderTeamId: null, escalateAfterMinutes: null, offStandardCodeId: null })
    const tenants = await admin<{ tenantId: string }>(`SELECT DISTINCT "tenantId"::text AS "tenantId" FROM "ReasonCode" WHERE list = 'HELP_CALL' AND code <> 'ASK_ACCESS' ORDER BY 1`)
    const words = await accessWords()
    expect(words.map((row) => row.tenantId)).toEqual(tenants.map((row) => row.tenantId))
    for (const row of words) expect(row).toMatchObject({ labelEn: 'Ask: let me work on this basket', labelIt: expect.stringMatching(/cesto/) })

    await h.db.admin.query(dataMigration())
    expect(await accessTypes()).toEqual(types)
    expect(await accessWords()).toEqual(words)
    typeId = types.find((type) => type.siteId === A.siteA1)!.id
  })

  it('a site added later gets its type on the next run (the same file, ON CONFLICT DO NOTHING)', async () => {
    const siteId = newId()
    await replica(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, timezone) VALUES ($1, $2, $3, $4, 'Made-up plant A9', 'PLANT', 'Europe/Rome')`, [siteId, A.tenant, A.companyA, `A9-${run}`])
    await h.db.admin.query(dataMigration())
    expect((await accessTypes()).filter((type) => type.siteId === siteId)).toHaveLength(1)
  })

  it('a site made on the page gets it at once, with its other help buttons', async () => {
    const { site } = await ok('owner', 'POST', '/org/sites', { companyId: A.companyA, code: `N${run.slice(0, 4).toUpperCase()}`, name: 'Made-up new plant', kind: 'PLANT' }, 201)
    expect((await accessTypes()).filter((type) => type.siteId === site.id)).toMatchObject([{ kind: 'OTHER', active: true, responderTeamId: null, escalateAfterMinutes: null }])
    const codes = (await admin<{ code: string }>('SELECT code FROM "HelpCallType" WHERE "siteId" = $1', [site.id])).map((row) => row.code)
    expect(codes).toEqual(expect.arrayContaining(['SAFETY', 'TEAM_LEADER', 'MATERIAL', 'DAMAGED', 'ASK_LOGO']))
  })
})

describe('the Ask window keeps its five', () => {
  it('GET /production/calls/station/types?for=ASK never lists ASK_ACCESS', async () => {
    const asks = await ok('worker', 'GET', '/production/calls/station/types?for=ASK')
    expect((asks.types as Json[]).map((type) => type.code)).not.toContain('ASK_ACCESS')
  })
})

describe('the one tap on a locked basket', () => {
  it('the worker reads RESTRICTED with the one-tap ask: the site\'s type, nothing asked yet; it names nobody', async () => {
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.restricted).toBe('RESTRICTED')
    expect(read.access).toEqual({ typeId, asked: false })
    // The team leader opens it (need to know): no lock, no one-tap ask.
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    expect(lead).toMatchObject({ restricted: null, access: null })
  })

  it('REFUSED at a site that names nobody on the floor: ACCESS_NO_NAME (nobody to give it to), nothing written', async () => {
    await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      const refused = await call('worker', 'POST', '/production/calls/station', { typeId, clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1 })
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/ACCESS_NO_NAME')
    } finally {
      await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
    expect(await admin('SELECT id FROM "HelpCall" WHERE "typeId" = $1', [typeId])).toEqual([])
  })

  it('REFUSED without its basket: ACCESS_NO_BASKET', async () => {
    const refused = await call('worker', 'POST', '/production/calls/station', { typeId, clientEventId: eventId() })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/ACCESS_NO_BASKET')
  })

  it('a site without that ask calls the team leader, with the basket, in the same one tap; with neither the page offers its window', async () => {
    const read = async () => (await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).access
    const [leader] = await admin<{ id: string }>(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'TEAM_LEADER'`, [A.siteA1])
    await replica('UPDATE "HelpCallType" SET active = false WHERE id = $1', [typeId])
    try {
      expect(await read()).toEqual({ typeId: leader!.id, asked: false })
      const sent = await ok('worker', 'POST', '/production/calls/station', { typeId: leader!.id, clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
      expect(sent.call).toMatchObject({ status: 'SENT', bundle: { id: A.bundle1 } })
      expect(await read()).toEqual({ typeId: leader!.id, asked: true })
      await ok('worker', 'POST', `/production/calls/station/${sent.call.id}/cancel`, {})
      await replica('UPDATE "HelpCallType" SET active = false WHERE id = $1', [leader!.id])
      expect(await read()).toEqual({ typeId: null, asked: false })
    } finally {
      await replica('UPDATE "HelpCallType" SET active = true WHERE id = ANY($1)', [[typeId, leader!.id]])
    }
  })

  it('one tap sends it (today\'s path, no words): asked, still RESTRICTED — the ask alone gives nothing', async () => {
    const sent = await ok('worker', 'POST', '/production/calls/station', { typeId, clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
    askId = sent.call.id
    expect(sent).toMatchObject({ existing: false, call: { status: 'SENT', bundle: { id: A.bundle1 }, station: { id: A.sew1 } } })
    expect(await callRow(askId)).toEqual({ status: 'SENT', workerId: A.operator })
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.restricted).toBe('RESTRICTED')
    expect(read.access).toEqual({ typeId, asked: true })
    expect(await givenTo(A.operator)).toEqual([])
    // Walls: no price, no customer name, no person id in the floor's answers.
    for (const body of [JSON.stringify(sent), JSON.stringify(read)]) {
      expect(body).not.toMatch(PRICE_KEY)
      expect(body).not.toMatch(CUSTOMER_NAME)
      expect(body).not.toContain(A.operator)
    }
  })

  it('a second tap answers the same ask; another person of the station is refused ACCESS_ASKED (never shown as theirs)', async () => {
    const again = await ok('worker', 'POST', '/production/calls/station', { typeId, clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 200)
    expect(again).toMatchObject({ existing: true, call: { id: askId } })
    const other = await call('otherPerson', 'POST', '/production/calls/station', { typeId, clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1 })
    expect(other.statusCode, other.body).toBe(409)
    expect(refusalOf(other.json())).toBe('refusal/ACCESS_ASKED')
  })

  it('the team leader\'s Team card lists it as an ask (For you)', async () => {
    const team = await ok('lead', 'GET', '/production/baskets/team')
    expect((team.forYou as Json[]).filter((line) => line.kind === 'ASK' && line.bundleId === A.bundle1)).toHaveLength(1)
  })
})

describe('only the team leader answers it', () => {
  it('REFUSED: the worker answering their own ask (ACCESS_OWN_ASK), and their station closing it as solved (ACCESS_LEADER_ONLY)', async () => {
    const own = await call('workerAnswers', 'POST', `/production/calls/${askId}/solve`, {})
    expect(own.statusCode, own.body).toBe(409)
    expect(refusalOf(own.json())).toBe('refusal/ACCESS_OWN_ASK')
    const station = await call('worker', 'POST', `/production/calls/station/${askId}/solve`, {})
    expect(station.statusCode, station.body).toBe(409)
    expect(refusalOf(station.json())).toBe('refusal/ACCESS_LEADER_ONLY')
    expect((await callRow(askId)).status).toBe('SENT')
    expect(await givenTo(A.operator)).toEqual([])
  })

  it('REFUSED: another site\'s team leader (the call is not found)', async () => {
    expect((await call('otherSiteLead', 'POST', `/production/calls/${askId}/solve`, {})).statusCode).toBe(404)
    expect((await callRow(askId)).status).toBe('SENT')
  })

  it('a give the rules refuse rolls the answer back: the ask stays open (here the site stopped naming workers)', async () => {
    await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'STATION\' WHERE id = $1', [A.siteA1])
    try {
      const refused = await call('lead', 'POST', `/production/calls/${askId}/solve`, {})
      expect(refused.statusCode, refused.body).toBe(409)
      expect(refusalOf(refused.json())).toBe('refusal/SITE_NAMES_NO_WORKERS')
    } finally {
      await replica('UPDATE "ProductionSettings" SET "scanSubject" = \'WORKER\' WHERE id = $1', [A.siteA1])
    }
    expect((await callRow(askId)).status).toBe('SENT')
    expect(await givenTo(A.operator)).toEqual([])
  })
})

describe('Answered gives the basket', () => {
  it('the team leader\'s Answered solves the ask AND gives the basket at its step, logged exactly as Give to…; it opens for the asker', async () => {
    const before = await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'dispatch.assignment_changed'`, [A.tenant])
    const answered = await ok('lead', 'POST', `/production/calls/${askId}/solve`, {})
    expect(answered.call).toMatchObject({ id: askId, status: 'SOLVED' })
    expect((await callRow(askId)).status).toBe('SOLVED')

    // The assignment row: the asker, the basket, at the step it stands at (Give to… naming the basket only).
    const given = await givenTo(A.operator)
    expect(given).toEqual([{ id: expect.any(String), workOrderOperationId: basketStep, bundleIds: [A.bundle1] }])
    // Its audit row, as Give to… writes it (take-back.ts reads this action), and the dispatch boards hear the change.
    const logged = await admin<{ action: string; after: Json }>('SELECT action, after FROM "AuditLog" WHERE "recordType" = \'DispatchAssignment\' AND "recordId" = $1', [given[0]!.id])
    expect(logged).toEqual([{ action: 'production.assignOperator', after: expect.objectContaining({ workerId: A.operator, bundleIds: [A.bundle1], workOrderOperationId: basketStep, override: null }) }])
    const after = await admin<{ n: string }>(`SELECT count(*)::text AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'dispatch.assignment_changed'`, [A.tenant])
    expect(Number(after[0]!.n)).toBe(Number(before[0]!.n) + 1)

    // The basket opens for the one who asked; the lock and its one-tap ask are gone.
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read).toMatchObject({ restricted: null, access: null })
    // No answer card: the access ask carries no words (the basket opening is the answer).
    expect(read.flags.answer).toBeNull()
  })

  it('the same answer again is refused as a closed call; nothing is given twice', async () => {
    const again = await call('lead', 'POST', `/production/calls/${askId}/solve`, {})
    expect(again.statusCode, again.body).toBe(409)
    expect(await givenTo(A.operator)).toHaveLength(1)
  })

  it('a basket given already (Give to… before the answer) is solved without a second assignment', async () => {
    // A new ask on the open basket's twin: the restriction stands, the operator asks again after the leader gave it by hand.
    await replica('DELETE FROM "DispatchAssignment" WHERE "workerId" = $1 AND $2 = ANY("bundleIds")', [A.operator, A.bundle1])
    const sent = await ok('worker', 'POST', '/production/calls/station', { typeId, clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
    await ok('lead', 'POST', '/production/dispatch/assignments', { workerId: A.operator, bundleIds: [A.bundle1] }, 201)
    expect(await givenTo(A.operator)).toHaveLength(1)
    const answered = await ok('lead', 'POST', `/production/calls/${sent.call.id}/solve`, {})
    expect(answered.call.status).toBe('SOLVED')
    expect(await givenTo(A.operator)).toHaveLength(1)
  })
})

describe('owr-s5-15 (W-19 (2)) — the ask goes to the person PICKED in the Ask window', () => {
  const desk = () => callerFor(h.database, { ...(SESSIONS.designer as SessionContext), requestId: `access-${run}-desk-${++events}` } as RequestContext)
  const deskAsks = async () => (await desk().withClient((db) => openDesignerAsks(db, { companyId: A.companyA }))).map((ask) => ask.callId)
  const teamAsks = async () => ((await ok('lead', 'GET', '/production/baskets/team')).forYou as Json[]).filter((line) => line.kind === 'ASK').map((line) => line.call?.callId as string)
  const askToOf = async (id: string) => (await admin<{ askTo: string | null }>('SELECT "askTo"::text AS "askTo" FROM "HelpCall" WHERE id = $1', [id]))[0]!.askTo
  const typeIdOf = async (code: string) => (await admin<{ id: string }>('SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = $2', [A.siteA1, code]))[0]!.id
  const send = async (code: string, askTo?: 'DESIGNER' | 'TEAM_LEADER') => (await ok('worker', 'POST', '/production/calls/station', { typeId: await typeIdOf(code), clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1, ...(askTo ? { askTo } : {}) }, 201)).call.id as string

  it('"Logo missing" sent to the Team leader reaches the Team card, never the Design desk; the floor reads it as the team leader\'s', async () => {
    const id = await send('ASK_LOGO', 'TEAM_LEADER')
    expect(await askToOf(id)).toBe('TEAM_LEADER')
    expect(await teamAsks()).toContain(id)
    expect(await deskAsks()).not.toContain(id)
    const calls = await ok('worker', 'GET', `/production/baskets/${A.bundle1}/calls`)
    expect((calls.calls as Json[]).find((entry) => entry.id === id)).toMatchObject({ typeCode: 'ASK_LOGO', group: 'ASK', to: 'TEAM_LEADER' })
    // The designer's commands refuse it: it is no ask for the designer.
    const refused = await takeAsk(desk(), id, eventId()).then(() => null, (error: Error) => error.message)
    expect(refused).toMatch(/not an ask for the designer/)
  })

  it('"Something else" sent to the Designer reaches the Design desk (to: DESIGNER), never the Team card; the desk takes and answers it', async () => {
    const id = await send('ASK_OTHER', 'DESIGNER')
    expect(await askToOf(id)).toBe('DESIGNER')
    expect(await deskAsks()).toContain(id)
    expect(await teamAsks()).not.toContain(id)
    const listed = (await desk().withClient((db) => openDesignerAsks(db, { companyId: A.companyA }))).find((ask) => ask.callId === id)
    expect(listed).toMatchObject({ typeCode: 'ASK_OTHER', to: 'DESIGNER', state: 'ASKED', bundleId: A.bundle1 })
    await takeAsk(desk(), id, eventId())
    await answerAsk(desk(), id, 'Made-up answer: the zip is the black one.', eventId())
    expect((await callRow(id)).status).toBe('SOLVED')
    expect(await deskAsks()).not.toContain(id)
  })

  it('an ask that names nobody (as every older call: null) still goes by its code', async () => {
    const id = await send('ASK_PATCH')
    expect(await askToOf(id)).toBeNull()
    expect(await deskAsks()).toContain(id)
    expect(await teamAsks()).not.toContain(id)
    const calls = await ok('worker', 'GET', `/production/baskets/${A.bundle1}/calls`)
    expect((calls.calls as Json[]).find((entry) => entry.id === id)).toMatchObject({ typeCode: 'ASK_PATCH', to: 'DESIGNER' })
  })

  it('the database keeps whom the worker asked once set (its own guard, for every login); other changes of the call go on', async () => {
    const [row] = await admin<{ id: string }>('SELECT id::text AS id FROM "HelpCall" WHERE "askTo" = \'TEAM_LEADER\' ORDER BY "sentAt" DESC LIMIT 1')
    expect(row, 'the Team leader ask of the first test').toBeDefined()
    await expect(admin('UPDATE "HelpCall" SET "askTo" = \'DESIGNER\' WHERE id = $1', [row!.id])).rejects.toThrow(/keeps whom it was asked of/)
    await expect(admin('UPDATE "HelpCall" SET "askTo" = NULL WHERE id = $1', [row!.id])).rejects.toThrow(/keeps whom it was asked of/)
    // A null one may not be filled in later either (set when sent).
    const [none] = await admin<{ id: string }>('SELECT id::text AS id FROM "HelpCall" WHERE "askTo" IS NULL ORDER BY "sentAt" DESC LIMIT 1')
    await expect(admin('UPDATE "HelpCall" SET "askTo" = \'TEAM_LEADER\' WHERE id = $1', [none!.id])).rejects.toThrow(/keeps whom it was asked of/)
    await admin('UPDATE "HelpCall" SET note = $2 WHERE id = $1', [row!.id, 'Made-up words added later.'])
    expect(await askToOf(row!.id)).toBe('TEAM_LEADER')
  })

  it('only an ask of the window names whom it goes to: a problem, or the locked basket\'s ask to the Designer → 400', async () => {
    const problem = await call('worker', 'POST', '/production/calls/station', { typeId: await typeIdOf('DAMAGED'), clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1, askTo: 'DESIGNER' })
    expect(problem.statusCode, problem.body).toBe(400)
    const access = await call('worker', 'POST', '/production/calls/station', { typeId: await typeIdOf('ASK_ACCESS'), clientEventId: eventId(), workOrderId: A.wo1, bundleId: A.bundle1, askTo: 'DESIGNER' })
    expect(access.statusCode, access.body).toBe(400)
  })
})

