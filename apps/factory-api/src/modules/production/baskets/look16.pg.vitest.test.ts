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
 * owr-s5-43 (look16: F5, F2 (1), W-85 (2)) — the basket read and the floor's lists, on the local stack with the app's real routes (a
 * throwaway PostgreSQL 17 database from the migrations: the runtime logins, row-level security and the guards are real) and the
 * factory-db seeds (plant A1 names workers; WO-0001 with its two bundles, its steps 10 cut / 20 sew / 30 QC (INSPECTION) / 40 pack and
 * an order; team L1-A "Line 1 team": the operator E1 in it, A1's team leader E2 its lead). Written, not run (Owner rule: checks at the
 * end). Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/look16`.
 *
 *   step 1  a held basket (its work order ON_HOLD) answers AS A BASKET — no refusal, `basket.onHold`, `hold` in words, its route, work
 *           and flags — with every act held (`can`); the commands still refuse exactly as today: the terminal's START (ON_HOLD), the
 *           scans' REPORT (409), a FORWARD move (it stays: "on hold"); nothing written
 *   step 2  NEED TO KNOW: a worker's home and the team leader's "My team" (the team home, the board's team scope) hold ONLY their
 *           team's baskets — a basket a made-up "Line 2 team" row names is in none of them, though Line 1's row of the whole order
 *           reached it; a basket of their team is listed; "Whole floor" still shows every basket; the single basket read of the other
 *           team's basket stays the one card (OTHER_TEAM); a basket given by name ("Help: take it") is listed
 *   step 5  the quality part belongs to the quality step: at 20 sew a check of optional steps answers none (no "Quality check 0 / n",
 *           no Passed); a REQUIRED step there keeps it (it holds the Done: CHECKLIST_OPEN, unchanged) with `atQuality` false; at 30 QC
 *           `atQuality` true
 *   walls   no price key and no customer name in a floor answer
 */

let h: Harness
let app: FastifyInstance

const ns = 'look16-floor'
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
  sew: idOf('production:WO-0001:operation:20'),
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
  // Omar: a worker of Line 1 team (seed E1), forward moves only (D3 / R56).
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan', 'production.baskets.move']),
  // Tilde: Line 1 team's leader (seed E2).
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.baskets.move', 'production.baskets.route', 'production.dispatch.manage']),
  // owr-a-ns5 (no-stops S5): the same team leader with the right to sign "No photo possible" (production.scan.override, at A1).
  leadSigns: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.scan.override', 'production.baskets.move', 'production.baskets.route', 'production.dispatch.manage']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only time or another module reaches). */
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
const eventId = () => `l16-${run}-${String(++events).padStart(4, '0')}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key: string | null = eventId()) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' || key === null ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
/** The refusal of an error answer: its first issue's path (`refusal/<CODE>`). */
const refusalOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')
const codeOf = async (bundleId: string): Promise<string> => (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [bundleId]))[0]!.code
const quantityOf = async (bundleId: string): Promise<number> => (await admin<{ quantity: number }>('SELECT quantity FROM "Bundle" WHERE id = $1', [bundleId]))[0]!.quantity
const countOf = async (table: 'OperationScan' | 'BasketMove', bundleId: string): Promise<number> => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE "bundleId" = $1`, [bundleId]))[0]!.n
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i
const CUSTOMER_NAME = /Seed Customer One|Seed Racing/

/** The baskets a worker's home lists (In this department and Coming next). */
const homeIds = (home: Json): string[] => [...(home.here as Json[]), ...(home.comingNext as Json[])].map((row) => row.bundleId as string)
/** The baskets the leader's team home lists (every order's rows). */
const teamIds = (team: Json): string[] => (team.orders as Json[]).flatMap((order) => order.baskets as Json[]).map((row) => row.bundleId as string)
/** The baskets the board shows (its columns, Ready to ship, elsewhere). */
const boardIds = (board: Json): string[] => [...(board.columns as Json[]).flatMap((column) => column.baskets as Json[]), ...(board.readyToShip as Json[]), ...(board.elsewhere as Json[])].map((card) => card.bundleId as string)

let order = { id: '', companyId: '', partyId: '' }

beforeAll(async () => {
  h = await startHarness('look16_floor')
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
  const [found] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle2],
  )
  expect(found, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  order = found!
  // The worker is in Line 1 team and the team leader leads it (seed/people.ts), as the lists read them.
  const [member] = await admin<{ teamId: string }>(`SELECT m."teamId"::text AS "teamId" FROM "TeamMember" m JOIN "Worker" w ON w."employeeId" = m."employeeId" WHERE w.id = $1 AND m.until IS NULL`, [A.operator])
  expect(member?.teamId, 'the operator works in Line 1 team (seed/people.ts)').toBe(A.teamA)

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

// ---- step 1 ---------------------------------------------------------------------------------------------------------------------

describe('owr-s5-43 step 1 (look F5) — a held basket answers as a basket; every act held; the commands refuse as today', () => {
  const hold = () => replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: an open technical question', "heldAt" = now() WHERE id = $1`, [A.wo1])
  const lift = () => replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])

  it('the read: no refusal, the basket (`onHold`), its route, work and flags, the hold in words — and can.* all held', async () => {
    const open = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(open.basket.onHold).toBe(false)
    await hold()
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read.refusal).toBeNull()
      expect(read.basket).toMatchObject({ id: A.bundle1, onHold: true })
      expect((read.route.steps as Json[]).some((step) => step.state === 'HERE')).toBe(true)
      expect(read.work).toMatchObject({ state: expect.any(String) })
      expect(read.flags).toMatchObject({ first: expect.any(Boolean) })
      expect(read.hold).toMatchObject({ kind: 'HOLD' })
      expect(read.hold.words).toMatch(/not scanned/)
      expect(read.can).toMatchObject({ start: false, takeOver: false, done: false, moveForward: false, moveBack: false })
      // The team leader reads it the same way: every act held for her too.
      const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
      expect(lead).toMatchObject({ refusal: null, basket: { onHold: true }, can: { start: false, takeOver: false, done: false, moveForward: false, moveBack: false } })
      // Walls: no price key, no customer name.
      const body = (await call('worker', 'GET', `/production/baskets/${A.bundle1}`)).body
      expect(body).not.toMatch(PRICE_KEY)
      expect(body).not.toMatch(CUSTOMER_NAME)
    } finally {
      await lift()
    }
  })

  it('the commands still refuse exactly as today: START (ON_HOLD), REPORT (409), a FORWARD move stays ("on hold") — nothing written', async () => {
    const before = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    const here = (before.place.operationId as string | null) ?? ''
    const next = before.next.operationId as string | null
    expect(here, 'bundle 1 stands at a step').not.toBe('')
    const scans = await countOf('OperationScan', A.bundle1)
    const moves = await countOf('BasketMove', A.bundle1)
    await hold()
    try {
      const started = await call('worker', 'POST', '/production/terminal/start', { clientScanId: eventId(), bundleId: A.bundle1, workOrderOperationId: here }, null)
      expect(started.statusCode, started.body).toBe(409)
      expect(refusalOf(started.json())).toBe('refusal/ON_HOLD')
      const clientScanId = eventId()
      const reported = await call('worker', 'POST', '/production/scans', { code: await codeOf(A.bundle1), workOrderOperationId: here, good: await quantityOf(A.bundle1), clientScanId }, clientScanId)
      expect(reported.statusCode, reported.body).toBe(409)
      expect(refusalOf(reported.json())).toMatch(/^refusal\/(ON_HOLD|WORK_ORDER_NOT_OPEN)$/)
      if (next) {
        const moved = await call('worker', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: next, kind: 'FORWARD', clientEventId: eventId() })
        expect(moved.statusCode, moved.body).toBeLessThan(300)
        expect(moved.json()).toMatchObject({ moved: 0, stay: 1 })
        expect((moved.json().stayWords as string[])[0]).toMatch(/on hold/)
      }
      expect(await countOf('OperationScan', A.bundle1)).toBe(scans)
      expect(await countOf('BasketMove', A.bundle1)).toBe(moves)
    } finally {
      await lift()
    }
  })

  it('the hold lifted: the same basket answers open again (no onHold, no hold)', async () => {
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read).toMatchObject({ refusal: null, hold: null, basket: { onHold: false } })
  })
})

// ---- step 2 ---------------------------------------------------------------------------------------------------------------------

describe('owr-s5-43 step 2 (look F2 (1)) — NEED TO KNOW: the lists hold only the reader\'s own team\'s baskets', () => {
  /** The order's teams: Line 1 team in charge with a row of the WHOLE order; the made-up "Line 2 team" names one basket (a split). */
  const teamsAre = async (lineTwo: string) => {
    await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [order.id])
    await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, order.id, A.teamA])
    await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge", "basketShare", "bundleIds") VALUES ($1, $2, $3, $4, $5, $6, $7, false, 1, $8::uuid[])`, [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, order.id, A.teamB, [lineTwo]])
  }

  beforeAll(async () => {
    await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L2-${run}', 'Line 2 team (made up)')`, [A.teamB, A.tenant, A.companyA, A.siteA1])
    // The phone stands in the department of bundle 2's step (as the department pick leaves it).
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)
    const step = (lead.route.steps as Json[]).find((one) => one.state === 'HERE')
    expect(step?.department?.id, 'bundle 2 stands at a step of a department').toBeTruthy()
    await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, step!.department.id])
    await teamsAre(A.bundle2)
  })

  it('Omar\'s home: no basket of Line 2 team in its lists, though Line 1\'s row of the whole order reaches it; its read stays the ONE card (OTHER_TEAM)', async () => {
    const home = await ok('worker', 'GET', '/production/baskets/home')
    expect(homeIds(home)).not.toContain(A.bundle2)
    expect(JSON.stringify(home)).not.toContain(A.bundle2)
    const read = await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)
    expect(read.restricted).toBe('OTHER_TEAM')
    expect(read.basket.team).toMatchObject({ id: A.teamB })
  })

  it('it waits for hands: Omar\'s home says one basket of another team waits here, a number and nothing of it; the team leader sees the basket itself', async () => {
    const home = await ok('worker', 'GET', '/production/baskets/home')
    expect(home.otherTeam).toBe(1)
    expect(JSON.stringify(home)).not.toContain(await codeOf(A.bundle2))
    expect((await ok('lead', 'GET', '/production/baskets/home')).otherTeam).toBe(0)
  })

  it('a basket of a restricted order is not counted (need to know), nor one whose order is on hold (it cannot be taken up now)', async () => {
    await replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order.id])
    try {
      expect((await ok('worker', 'GET', '/production/baskets/home')).otherTeam).toBe(0)
    } finally {
      await replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order.id])
    }
    await replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: a question', "heldAt" = now() WHERE id = $1`, [A.wo1])
    try {
      expect((await ok('worker', 'GET', '/production/baskets/home')).otherTeam).toBe(0)
    } finally {
      await replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])
    }
    expect((await ok('worker', 'GET', '/production/baskets/home')).otherTeam).toBe(1)
  })

  it('Tilde\'s "My team": the team home and the board\'s team scope hold no basket of Line 2 team; "Whole floor" still shows it', async () => {
    const team = await ok('lead', 'GET', '/production/baskets/team')
    expect(teamIds(team)).not.toContain(A.bundle2)
    expect(teamIds(team)).toContain(A.bundle1)
    const myTeam = await ok('lead', 'GET', '/production/baskets/board')
    expect(boardIds(myTeam)).not.toContain(A.bundle2)
    expect(boardIds(myTeam)).toContain(A.bundle1)
    const floor = await ok('lead', 'GET', '/production/baskets/board?scope=floor')
    expect(boardIds(floor)).toEqual(expect.arrayContaining([A.bundle1, A.bundle2]))
    // The single basket read of it: the team leader reads it whole (as today), with its team chip.
    const read = await ok('lead', 'GET', `/production/baskets/${A.bundle2}`)
    expect(read.restricted).toBeNull()
    expect(read.basket.team).toMatchObject({ id: A.teamB })
  })

  it('a basket of their own team IS listed: Line 2 team names bundle 1 instead — bundle 2 is Line 1\'s again, on Omar\'s home and in Tilde\'s "My team"', async () => {
    await teamsAre(A.bundle1)
    const home = await ok('worker', 'GET', '/production/baskets/home')
    expect(homeIds(home)).toContain(A.bundle2)
    expect(homeIds(home)).not.toContain(A.bundle1)
    const team = await ok('lead', 'GET', '/production/baskets/team')
    expect(teamIds(team)).toContain(A.bundle2)
    expect(teamIds(team)).not.toContain(A.bundle1)
    expect(boardIds(await ok('lead', 'GET', '/production/baskets/board'))).not.toContain(A.bundle1)
    await teamsAre(A.bundle2)
  })

  it('a basket of no team (the order given to no team yet): listed, as before', async () => {
    await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [order.id])
    try {
      expect(homeIds(await ok('worker', 'GET', '/production/baskets/home'))).toContain(A.bundle2)
    } finally {
      await teamsAre(A.bundle2)
    }
  })

  it('given by name ("Help: take it"): the other team\'s basket Omar took is on his home', async () => {
    expect(homeIds(await ok('worker', 'GET', '/production/baskets/home'))).not.toContain(A.bundle2)
    const key = eventId()
    const taken = await call('worker', 'POST', `/production/baskets/${A.bundle2}/help-take`, { clientEventId: key }, key)
    expect(taken.statusCode, taken.body).toBe(201)
    expect(homeIds(await ok('worker', 'GET', '/production/baskets/home'))).toContain(A.bundle2)
    expect((await ok('worker', 'GET', '/production/baskets/home')).otherTeam).toBe(0)
    expect((await ok('worker', 'GET', `/production/baskets/${A.bundle2}`)).restricted).toBeNull()
  })

  it('walls: the home and the team home carry no price key and no customer name', async () => {
    for (const [session, url] of [['worker', '/production/baskets/home'], ['lead', '/production/baskets/team']] as const) {
      const body = (await call(session, 'GET', url)).body
      expect(body, url).not.toMatch(PRICE_KEY)
      expect(body, url).not.toMatch(CUSTOMER_NAME)
    }
  })
})

// ---- step 5 ---------------------------------------------------------------------------------------------------------------------

describe('owr-s5-43 step 5 (look W-85 (2)) — the quality part belongs to the quality step', () => {
  /** A routing step's typed checklist lines (no instruction of WO-0001's operations is published by these seeds). */
  const typed = (operationId: string, lines: string | null) =>
    replica(`UPDATE "RoutingOperation" r SET instructions = $2 FROM "WorkOrderOperation" o WHERE o.id = $1 AND r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq"`, [operationId, lines])
  const linesOf = async (operationId: string): Promise<string | null> =>
    (await admin<{ instructions: string | null }>(`SELECT r.instructions FROM "RoutingOperation" r JOIN "WorkOrderOperation" o ON r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq" WHERE o.id = $1`, [operationId]))[0]?.instructions ?? null
  /** The team leader brings bundle 1 to a step by hand ("Take it here": a move, never a scan). */
  const bring = (operationId: string) => call('lead', 'POST', '/production/baskets/move', { bundleIds: [A.bundle1], toOperationId: operationId, kind: 'TAKEN_HERE', clientEventId: eventId() })
  let sewLines: string | null = null
  let qcLines: string | null = null

  beforeAll(async () => {
    sewLines = await linesOf(A.sew)
    qcLines = await linesOf(A.qc)
    // A1 names workers: the team leader who brings the basket to a step acknowledged the information notice too (the seeds: the operator
    // only), as baskets.pg does — else the move is refused (L. 300/1970 art. 4 c.3; GDPR art. 13), which is right.
    await admin(
      'INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2 AND NOT EXISTS (SELECT 1 FROM "WorkerNoticeAck" b WHERE b."workerId" = $1)',
      [A.lead, A.operator],
    )
  })
  afterAll(async () => {
    await typed(A.sew, sewLines)
    await typed(A.qc, qcLines)
  })

  it('at 20 sew a check of OPTIONAL steps answers no quality part (no "Quality check 0 / n", no Passed)', async () => {
    await typed(A.sew, 'Sew the sleeves.\n[o] NEEDLE Check the needle and thread\n[o] THREAD Thread colour as the sheet')
    const moved = await bring(A.sew)
    expect(moved.statusCode, moved.body).toBeLessThan(300)
    const read = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.place.operationId).toBe(A.sew)
    expect(read.quality).toBeNull()
  })

  it('at 20 sew its own REQUIRED step keeps the check (it holds the Done: CHECKLIST_OPEN, unchanged) — `atQuality` false', async () => {
    await typed(A.sew, '[ ] NEEDLE Check the needle and thread')
    const read = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.quality).toMatchObject({ operationId: A.sew, atQuality: false, ticks: { required: 1, done: 0 }, photos: { required: 0, done: 0 } })
    // Why it stays: the report at the step still waits for the step (the scans' checklist hook, unchanged).
    const clientScanId = eventId()
    const held = await call('worker', 'POST', '/production/scans', { code: await codeOf(A.bundle1), workOrderOperationId: A.sew, good: await quantityOf(A.bundle1), clientScanId }, clientScanId)
    expect(held.statusCode, held.body).toBe(409)
    expect(refusalOf(held.json())).toBe('refusal/CHECKLIST_OPEN')
  })

  it('at 30 QC (an INSPECTION step) the quality check: `atQuality` true', async () => {
    await typed(A.qc, 'Check the jacket.\n[ ] SEAMS Check the seams\n[p] PHOTO_FRONT Photo of the front')
    const moved = await bring(A.qc)
    expect(moved.statusCode, moved.body).toBeLessThan(300)
    const read = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    expect(read.place.operationId).toBe(A.qc)
    expect(read.quality).toMatchObject({ operationId: A.qc, atQuality: true, ticks: { required: 1, done: 0 }, photos: { required: 1, done: 0 } })
  })

  it('owr-a-ns5 (no-stops S5): can.noPhoto — only a reader with production.scan.override at the site (the team leader who signs), never a worker', async () => {
    // The basket stands at 30 QC with its photo step (the case above).
    expect((await ok('leadSigns', 'GET', `/production/baskets/${A.bundle1}`)).can.noPhoto).toBe(true)
    expect((await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)).can.noPhoto).toBe(false)
    expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).can.noPhoto).toBe(false)
  })
})

// ---- step 1 × the wall (the lead's ask, 2026-12-02) -------------------------------------------------------------------------------

describe('owr-s5-43 step 1 × the wall — a hold never opens what the restriction or the team rule hides', () => {
  const hold = () => replica(`UPDATE "WorkOrder" SET "heldFromStatus" = status, status = 'ON_HOLD', "holdReason" = 'Made-up: an open technical question', "heldAt" = now() WHERE id = $1`, [A.wo1])
  const lift = () => replica(`UPDATE "WorkOrder" SET status = "heldFromStatus", "heldFromStatus" = NULL, "holdReason" = NULL, "heldAt" = NULL WHERE id = $1`, [A.wo1])
  const restrict = () => replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [order.id])
  const unrestrict = () => replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [order.id])
  /** The order's teams: Line 1 team in charge (a row of the whole order); the made-up Line 2 team names `lineTwo` (a split). */
  const teamsWith = async (lineTwo: string) => {
    await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [order.id])
    await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, order.id, A.teamA])
    await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge", "basketShare", "bundleIds") VALUES ($1, $2, $3, $4, $5, $6, $7, false, 1, $8::uuid[])`, [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, order.id, A.teamB, [lineTwo]])
  }
  // owr-a-ns5 (no-stops S5): + noPhoto — a held or restricted basket takes no "No photo possible" either.
  const ALL_HELD = { start: false, done: false, moveForward: false, moveBack: false, route: false, give: false, flag: false, late: false, takeOver: false, noPhoto: false }

  beforeAll(async () => {
    // Bundle 1 was given to nobody (bundle 2 was taken with "Help: take it" in step 2). The phone stands in bundle 1's department now, so
    // a list that kept it would show it here.
    expect((await admin('SELECT id FROM "DispatchAssignment" WHERE $1 = ANY("bundleIds") AND "workerId" = $2', [A.bundle1, A.operator])).length, 'bundle 1 is given to nobody').toBe(0)
    const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
    const step = (lead.route.steps as Json[]).find((one) => one.state === 'HERE')
    expect(step?.department?.id, 'bundle 1 stands at a step of a department').toBeTruthy()
    await admin('UPDATE "FloorSession" SET "departmentId" = $2 WHERE id = $1', [A.phoneSession, step!.department.id])
    // Bundle 1 is Line 1's (the worker's own team): only the restriction or a Line 2 name can hide it.
    await teamsWith(A.bundle2)
  })

  it('(a) HELD on a RESTRICTED order, read by a worker it was not given to: RESTRICTED — no picture, no notes, no design page, no photos, no worker, no own columns, every act held; not on his home', async () => {
    // The control first: held, not restricted, his own team's basket — on his home with "On hold".
    await hold()
    try {
      const listed = ((await ok('worker', 'GET', '/production/baskets/home')).here as Json[]).find((row) => row.bundleId === A.bundle1)
      expect(listed, 'his own team\'s held basket is listed').toMatchObject({ onHold: true })
      await restrict()
      try {
        const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
        expect(read.refusal).toBeNull()
        expect(read.restricted).toBe('RESTRICTED')
        expect(read.picture).toBeNull()
        expect(read.notes).toEqual([])
        expect(read.designPageHref).toBeNull()
        expect(read.basket).toMatchObject({ photos: 0, worker: null, ownColumns: [] })
        expect(read.can).toEqual(ALL_HELD)
        expect(read.access).not.toBeNull()
        expect(homeIds(await ok('worker', 'GET', '/production/baskets/home'))).not.toContain(A.bundle1)
        // The team leader (need to know: the leader sees it) reads it whole, every act still held by the hold.
        const lead = await ok('lead', 'GET', `/production/baskets/${A.bundle1}`)
        expect(lead).toMatchObject({ refusal: null, restricted: null, basket: { onHold: true, restricted: true }, can: { start: false, takeOver: false, done: false, moveForward: false, moveBack: false } })
      } finally {
        await unrestrict()
      }
    } finally {
      await lift()
    }
  })

  it('(b) HELD and ANOTHER TEAM\'s basket: the read still answers OTHER_TEAM (the one card), every act held; not on the worker\'s home', async () => {
    await teamsWith(A.bundle1)
    await hold()
    try {
      const read = await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)
      expect(read.restricted).toBe('OTHER_TEAM')
      expect(read.basket.team).toMatchObject({ id: A.teamB })
      expect(read.can).toEqual(ALL_HELD)
      expect(homeIds(await ok('worker', 'GET', '/production/baskets/home'))).not.toContain(A.bundle1)
      // The control: Line 2 names bundle 2 again — bundle 1 is his team's, held, and on his home.
      await teamsWith(A.bundle2)
      expect(homeIds(await ok('worker', 'GET', '/production/baskets/home'))).toContain(A.bundle1)
      expect((await ok('worker', 'GET', `/production/baskets/${A.bundle1}`)).restricted).toBeNull()
    } finally {
      await lift()
      await teamsWith(A.bundle2)
    }
  })
})
