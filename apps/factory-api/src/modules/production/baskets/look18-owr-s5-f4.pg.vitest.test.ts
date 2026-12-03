import { createHash, randomBytes } from 'node:crypto'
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
 * owr-s5-f4 (the live walk look18; FLOOR finish plan rows 8, 14 N5, 18 N11) — on the local stack with the app's real routes (a throwaway
 * PostgreSQL 17 database from the migrations: the runtime logins, row-level security and the guards are real) and the factory-db seeds
 * (plant A1 names workers; WO-0001 with its two bundles, its steps 10 cut / 20 sew / 30 QC (INSPECTION: department 5 "Quality check", short
 * name "Quality") / 40 pack and an order; team L1-A "Line 1 team": the operator in it, A1's team leader its lead; the floor chat OFF, as
 * every site starts). Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/look18-owr-s5-f4`.
 *
 *   row 8  the basket's Photo button (tile PHOTO, P fplus.js:212 fphoto): the note says "Photo: ‹the step's department's SHORT name›"
 *          ("Photo: Quality" at 30 QC — never "Other (B-… at Op 30 Final inspection)"); its audit row names the basket and the step; the
 *          basket's "Photos n" counts it (the words name no basket: the audit row does); its photo is required; the note tiles never
 *          offer it
 *   N5     another team's basket that stands in ANOTHER department (P floor.js:50-53 `felse`): `can.moveForward` says Take it here may go
 *          (a worker with the move right), and it does; once it stands in the phone's department it is the other-team card again
 *          (no move: "Help: take it")
 *   N11    the board cards carry EVERY team of the basket (P ui.js:105 basketTeamBadges): two teams together both, in charge first; a
 *          split basket its own team only
 */

let h: Harness
let app: FastifyInstance

const ns = 'look18-f4'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  teamA: idOf('people:team:A1:L1-A'),
  teamB: newId(),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  qc: idOf('production:WO-0001:operation:30'),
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
  // A worker of Line 1 team (seed E1), forward moves only (D3 / R56).
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move']),
  // Line 1 team's leader (seed E2).
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route', 'production.dispatch.manage']),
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
const eventId = () => `l18f4-${run}-${String(++events).padStart(4, '0')}`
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
/** The cards the board shows (its columns, Ready to ship, elsewhere). */
const boardCards = (board: Json): Json[] => [...(board.columns as Json[]).flatMap((column) => column.baskets as Json[]), ...(board.readyToShip as Json[]), ...(board.elsewhere as Json[])]

let order = { id: '', companyId: '', partyId: '' }

/** The order's open team rows, replaced: `rows` each a team, in charge or not, and the baskets it names (none: the whole order). */
async function teamsAre(rows: readonly { readonly teamId: string; readonly inCharge: boolean; readonly bundleIds?: readonly string[] }[]): Promise<void> {
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [order.id])
  for (const row of rows) {
    await replica(
      `INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge", "basketShare", "bundleIds") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::uuid[])`,
      [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, order.id, row.teamId, row.inCharge, row.bundleIds && row.bundleIds.length > 0 ? row.bundleIds.length : null, [...(row.bundleIds ?? [])]],
    )
  }
}

beforeAll(async () => {
  h = await startHarness('look18_f4')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Look phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'Look leader tablet', 'TABLET', 'ACTIVE', now())`, [A.leadTablet, A.tenant, A.companyA, A.siteA1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  // The seeds' file store (a FAKE R2 account) at test rates (floor-chat.pg owr-s5-21).
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  const [found] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle2],
  )
  expect(found, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  order = found!
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L2-${run}', 'Line 2 team (made up)')`, [A.teamB, A.tenant, A.companyA, A.siteA1])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('row 8 — the Photo button\'s note says "Photo: ‹department›" (P fplus.js:212 fphoto)', () => {
  it('at 30 QC: "Photo: Quality" (the department\'s SHORT name); its audit row names the basket and the step; "Photos n" counts it', async () => {
    const before = (await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).basket.photos as number
    const fileId = await photoFile()
    const note = await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}`, { clientEventId: eventId(), tileCode: 'PHOTO', fileIds: [fileId], bundleId: A.bundle1, workOrderOperationId: A.qc }, 201)
    const [message] = await admin<{ bodyText: string; aboutKind: string | null }>('SELECT "bodyText", "aboutKind" FROM "Message" WHERE id = $1', [note.messageId])
    expect(message!.bodyText).toBe('Photo: Quality')
    // The floor chat is OFF: the note is not linked to the basket (owr-s5-25) — its audit row names it.
    expect(message!.aboutKind).toBeNull()
    const [audit] = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE action = 'production.postFloorNote' AND after->>'messageId' = $1`, [note.messageId])
    expect(audit!.after).toMatchObject({ tileCode: 'PHOTO', bundleId: A.bundle1, operationId: A.qc, files: 1 })
    const after = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(after.basket.photos).toBe(before + 1)
    expect(JSON.stringify(after.basket)).not.toContain(fileId)
    // Not the other basket's photo.
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)).basket.photos).toBe(0)
  })

  it('no step named: "Photo"; with no photo: refused in words (the Photo button\'s note IS its photo)', async () => {
    const note = await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}`, { clientEventId: eventId(), tileCode: 'PHOTO', fileIds: [await photoFile()], bundleId: A.bundle1 }, 201)
    expect((await admin<{ bodyText: string }>('SELECT "bodyText" FROM "Message" WHERE id = $1', [note.messageId]))[0]!.bodyText).toBe('Photo')
    const refused = await call('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}`, { clientEventId: eventId(), tileCode: 'PHOTO', bundleId: A.bundle1, workOrderOperationId: A.qc })
    expect(refused.statusCode, refused.body).toBe(400)
    expect(refused.body).toContain('A photo note needs the photo.')
  })

  it('the note tiles never offer it; "Other" still names the basket and the step', async () => {
    const tiles = await ok('worker', 'GET', '/production/floor-notes/tiles')
    expect((tiles.tiles as Json[]).map((tile) => tile.code)).not.toContain('PHOTO')
    expect((tiles.tiles as Json[]).map((tile) => tile.code)).toContain('OTHER')
    const other = await ok('worker', 'POST', `/production/floor-notes/work-orders/${A.wo1}`, { clientEventId: eventId(), tileCode: 'OTHER', note: 'Made-up: a seam', bundleId: A.bundle1, workOrderOperationId: A.qc }, 201)
    expect((await admin<{ bodyText: string }>('SELECT "bodyText" FROM "Message" WHERE id = $1', [other.messageId]))[0]!.bodyText).toMatch(/^Other \(B-\S+ at Op 30 Final inspection\): Made-up: a seam$/)
  })
})

describe('N11 — the board cards carry EVERY team of the basket (P ui.js:105 basketTeamBadges)', () => {
  it('two teams together (both rows of the whole order): both marks, in charge first; the one `team` stays the one in charge', async () => {
    await teamsAre([
      { teamId: A.teamA, inCharge: true },
      { teamId: A.teamB, inCharge: false },
    ])
    const floor = boardCards(await ok('lead', 'GET', '/production/baskets/board?scope=floor'))
    for (const bundleId of [A.bundle1, A.bundle2]) {
      const card = floor.find((one) => one.bundleId === bundleId)!
      expect((card.teams as Json[]).map((team) => team.id), bundleId).toEqual([A.teamA, A.teamB])
      expect(card.team).toMatchObject({ id: A.teamA })
      expect(card.teams[1]).toMatchObject({ id: A.teamB, name: 'Line 2 team (made up)' })
    }
    // "My team" (the leader's own team) lists the shared basket with both marks too.
    const mine = boardCards(await ok('lead', 'GET', '/production/baskets/board')).find((one) => one.bundleId === A.bundle1)!
    expect((mine.teams as Json[]).map((team) => team.id)).toEqual([A.teamA, A.teamB])
  })

  it('a split: the basket a row names carries that team only; the other basket the team in charge', async () => {
    await teamsAre([
      { teamId: A.teamA, inCharge: true },
      { teamId: A.teamB, inCharge: false, bundleIds: [A.bundle2] },
    ])
    const floor = boardCards(await ok('lead', 'GET', '/production/baskets/board?scope=floor'))
    expect((floor.find((one) => one.bundleId === A.bundle2)!.teams as Json[]).map((team) => team.id)).toEqual([A.teamB])
    expect((floor.find((one) => one.bundleId === A.bundle1)!.teams as Json[]).map((team) => team.id)).toEqual([A.teamA])
    // NEED TO KNOW (owr-s5-43): "My team" still holds its own baskets only.
    expect(boardCards(await ok('lead', 'GET', '/production/baskets/board')).map((one) => one.bundleId)).not.toContain(A.bundle2)
  })

  it('no team yet: no mark', async () => {
    await teamsAre([])
    const floor = boardCards(await ok('lead', 'GET', '/production/baskets/board?scope=floor'))
    expect(floor.find((one) => one.bundleId === A.bundle1)).toMatchObject({ team: null, teams: [] })
  })
})

describe('N5 — another team\'s basket in ANOTHER department: Take it here (P floor.js:50-53 `felse`)', () => {
  /** The department of each step of bundle 2's route, as the team leader reads it (the step it is at: HERE). */
  let steps: Json[] = []

  beforeAll(async () => {
    // Line 2 team names bundle 2 (a split): to the Line 1 worker it is another team's basket.
    await teamsAre([
      { teamId: A.teamA, inCharge: true },
      { teamId: A.teamB, inCharge: false, bundleIds: [A.bundle2] },
    ])
    steps = (await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)).route.steps as Json[]
  })

  const departmentOfPhone = (departmentId: string) => admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, departmentId])

  it('the phone in a department further on its route: OTHER_TEAM, not here, on its route — can.moveForward (Take it here) true, and the move goes', async () => {
    const at = steps.findIndex((step) => step.state === 'HERE')
    expect(at, 'bundle 2 stands at a step').toBeGreaterThanOrEqual(0)
    const ahead = steps.slice(at + 1).find((step) => step.department && step.department.id !== steps[at]!.department?.id)
    expect(ahead?.department?.id, 'a step of another department further on').toBeTruthy()
    await departmentOfPhone(ahead!.department.id)
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    expect(read.restricted).toBe('OTHER_TEAM')
    expect(read.here).toMatchObject({ departmentId: ahead!.department.id, sameDepartment: false, onRoute: true })
    expect(read.here.takeHereOperationId).toBeTruthy()
    expect(read.can.moveForward).toBe(true)
    // Nothing else opens: no start, no done, no route change.
    expect(read.can).toMatchObject({ start: false, done: false, moveBack: false, route: false })
    const moved = await ok('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle2], toOperationId: read.here.takeHereOperationId, kind: 'TAKEN_HERE', clientEventId: eventId() }, 201)
    expect(moved).toMatchObject({ moved: 1, stay: 0 })
    // The move is written (TAKEN_HERE, by this worker's device); where it stands now is the place rule's (a newer report at the step it
    // went to moves it on: factory-domain baskets/place basketPlace).
    const [row] = await admin<{ kind: string; toOperationId: string }>('SELECT kind, "toOperationId"::text AS "toOperationId" FROM "BasketMove" WHERE "bundleId" = $1 ORDER BY "serverTime" DESC LIMIT 1', [A.bundle2])
    expect(row).toEqual({ kind: 'TAKEN_HERE', toOperationId: read.here.takeHereOperationId })
    // In the phone's department now: the other-team card again ("Help: take it"), no move.
    const stands = ((await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)).route.steps as Json[]).find((step) => step.state === 'HERE')
    await departmentOfPhone(stands!.department.id)
    const here = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    expect(here.restricted).toBe('OTHER_TEAM')
    expect(here.here).toMatchObject({ sameDepartment: true })
    expect(here.can.moveForward).toBe(false)
  })

  /** A department of bundle 2's route other than the one it stands at now. */
  const anotherDepartment = async (): Promise<string> => {
    const now = ((await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)).route.steps as Json[]).find((step) => step.state === 'HERE')
    const other = steps.find((step) => step.department && step.department.id !== now?.department?.id)
    expect(other, 'another department on its route').toBeDefined()
    return other!.department.id as string
  }

  it('a worker without the move right: no Take it here (the right decides, as for any basket)', async () => {
    await departmentOfPhone(await anotherDepartment())
    const noMove = { ...SESSIONS.worker!, grants: [{ permissions: ['floor.work', 'production.scan'] as Permission[], companies: [A.companyA], sites: [A.siteA1], parties: 'all' as const }] }
    SESSIONS.nomove = noMove
    const read = await ok('nomove', 'GET', `/production/baskets/${A.bundle2}`)
    expect(read.restricted).toBe('OTHER_TEAM')
    expect(read.can.moveForward).toBe(false)
  })

  it('a RESTRICTED order keeps its lock: no Take it here', async () => {
    await departmentOfPhone(await anotherDepartment())
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order.id])
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
      expect(read.restricted).toBe('RESTRICTED')
      expect(read.can.moveForward).toBe(false)
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order.id])
    }
  })
})
