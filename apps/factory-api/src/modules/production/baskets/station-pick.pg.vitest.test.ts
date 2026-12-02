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
import { seed as seedProduct, seedDepartmentId } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-s5-42 (full list row 6, the Owner's yes of 2026-12-02) — POST /floor/session/department takes the station of the team's line;
 * "Which station?" (`choose`) only where it cannot. On the local stack with the app's real routes: a throwaway PostgreSQL 17 database
 * from the migrations (the runtime logins, row-level security and the people guards are real) and the factory-db seeds up to the line's
 * signals: plant A1 (company A) with its line L1 and two sewing stations on it (SEW-01, SEW-02), a cutting table, an inspection bench
 * and a packing bench standing alone; plant B1 (company B) the same; the team L1-A on A1's L1 with the operator's employee (E1) in it;
 * the nine departments. This file adds, at A1, a line L2 with ONE sewing station (SEW-L2) and a line L3 with none, and moves the team
 * between the lines. Written, not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/baskets/station-pick`.
 *
 * Walls: never a station of another site (B1's SEW-01 picked by hand is refused; every station taken or listed is A1's) or of another
 * line; the answer names no person and no team; a hand pick still wins; a help call then reaches the station taken.
 */

let h: Harness
let app: FastifyInstance

const ns = 'station-pick'
const idOf = (key: string): string => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  teamL1A: idOf('people:team:A1:L1-A'),
  lineL1: idOf('site:A1:line:L1'),
  sewCentre: idOf('site:A1:work-centre:SEW'),
  sew1: idOf('site:A1:station:SEW-01'),
  sew2: idOf('site:A1:station:SEW-02'),
  cut1: idOf('site:A1:station:CUT-01'),
  b1Sew1: idOf('site:B1:station:SEW-01'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  stitching: seedDepartmentId(ns, 4),
  cutting: seedDepartmentId(ns, 2),
  molding: seedDepartmentId(ns, 8),
  // made up here: a second line with ONE sewing station, a third with none
  lineL2: newId(),
  sewL2: newId(),
  lineL3: newId(),
  phone: newId(),
  phoneSession: newId(),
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
}

type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = (): string => `stp-${run}-${++keys}`
const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': 'worker', ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload }) })
async function ok(method: 'GET' | 'POST', url: string, payload?: object, status: number = 200): Promise<Json> {
  const response = await call(method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const pick = (departmentId: string, stationId?: string): Promise<Json> => ok('POST', '/floor/session/department', stationId === undefined ? { departmentId } : { departmentId, stationId })
const sessionRow = async (): Promise<Json | undefined> => (await admin('SELECT "departmentId"::text AS d, "stationId"::text AS s FROM "FloorSession" WHERE id = $1', [A.phoneSession]))[0]
/** The team L1-A on a line of A1 (null: a team of the site, with no line) — the people guard lets a team's line change. */
const teamOn = (lineId: string | null) => admin('UPDATE "Team" SET "lineId" = $2 WHERE id = $1', [A.teamL1A, lineId])
let e1 = ''
const ids = (rows: Json[]): string[] => rows.map((row) => String(row.id))
const typeOf = async (code: string): Promise<string> => String((await admin('SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = $2', [A.siteA1, code]))[0]?.id)

beforeAll(async () => {
  h = await startHarness('station_pick')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  // A1's line L2 with ONE sewing station; line L3 with none (made up).
  await admin(`INSERT INTO "Line" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L2', 'Line 2 (made-up)'), ($5, $2, $3, $4, 'L3', 'Line 3 (made-up)')`, [A.lineL2, A.tenant, A.companyA, A.siteA1, A.lineL3])
  await admin(`INSERT INTO "Station" (id, "tenantId", "companyId", "siteId", "lineId", "workCentreId", code, name) VALUES ($1, $2, $3, $4, $5, $6, 'SEW-L2', 'Sewing station L2')`, [A.sewL2, A.tenant, A.companyA, A.siteA1, A.lineL2, A.sewCentre])
  // The operator's own phone (PHONE mode) with a live session.
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])
  const [worker] = await admin('SELECT "employeeId"::text AS e FROM "Worker" WHERE id = $1', [A.operator])
  e1 = String(worker?.e ?? '')
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the seed as this file reads it', () => {
  it('the operator is E1 of the team L1-A, on A1\'s line L1 with its two sewing stations; L2 has one, L3 none', async () => {
    expect(e1).not.toBe('')
    expect(await admin('SELECT "teamId"::text AS t FROM "TeamMember" WHERE "employeeId" = $1 AND until IS NULL', [e1])).toEqual([{ t: A.teamL1A }])
    expect(await admin('SELECT "lineId"::text AS l FROM "Team" WHERE id = $1', [A.teamL1A])).toEqual([{ l: A.lineL1 }])
    const sewing = await admin(`SELECT s.id::text AS id, s."lineId"::text AS line FROM "Station" s JOIN "WorkCentre" w ON w.id = s."workCentreId" WHERE s."siteId" = $1 AND w.kind = 'SEWING' AND s.status = 'ACTIVE' ORDER BY s.code`, [A.siteA1])
    expect(sewing).toEqual([
      { id: A.sew1, line: A.lineL1 },
      { id: A.sew2, line: A.lineL1 },
      { id: A.sewL2, line: A.lineL2 },
    ])
  })
})

describe('POST /floor/session/department — the team\'s line picks the station (owr-s5-42)', () => {
  it('the team\'s line has ONE station of the department: the session takes it — one tap, no "choose"', async () => {
    await teamOn(A.lineL2)
    try {
      const answer = await pick(A.stitching)
      expect(Object.keys(answer).sort()).toEqual(['choose', 'department', 'station', 'takenBy'])
      expect(answer.department).toMatchObject({ id: A.stitching, number: 4 })
      expect(answer.station).toEqual({ id: A.sewL2, name: 'Sewing station L2' })
      expect(answer.takenBy).toBe('TEAM_LINE')
      expect(answer.choose).toEqual([])
      expect(await sessionRow()).toEqual({ d: A.stitching, s: A.sewL2 })
      // Audited as every pick: the department and the station, never a name.
      const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE action = 'floor.session.pickDepartment' AND "recordId" = $1 ORDER BY at DESC LIMIT 1`, [A.phoneSession])
      expect(audit?.after).toEqual({ departmentId: A.stitching, stationId: A.sewL2 })
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('a help call then reaches that station (and its line)', async () => {
    await teamOn(A.lineL2)
    try {
      await pick(A.stitching)
      const sent = await ok('POST', '/production/calls/station', { typeId: await typeOf('DAMAGED'), clientEventId: `stp-call-${run}-1`, workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
      expect(sent.call).toMatchObject({ station: { id: A.sewL2 }, status: 'SENT' })
      expect(await admin('SELECT "stationId"::text AS s, "lineId"::text AS l FROM "HelpCall" WHERE id = $1', [sent.call.id])).toEqual([{ s: A.sewL2, l: A.lineL2 }])
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('several on the team\'s line (L1: SEW-01, SEW-02): no station, `choose` lists the department\'s stations once — the web asks', async () => {
    await teamOn(A.lineL1)
    const answer = await pick(A.stitching)
    expect(answer.station).toBeNull()
    expect(answer.takenBy).toBeNull()
    expect(ids(answer.choose)).toEqual([A.sew1, A.sew2, A.sewL2])
    expect(await sessionRow()).toEqual({ d: A.stitching, s: null })
  })

  it('none on the team\'s line (L3): no station, `choose` — never a station of another line', async () => {
    await teamOn(A.lineL3)
    try {
      const answer = await pick(A.stitching)
      expect(answer).toMatchObject({ station: null, takenBy: null })
      expect(ids(answer.choose)).toEqual([A.sew1, A.sew2, A.sewL2])
      expect(await sessionRow()).toEqual({ d: A.stitching, s: null })
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('a team with no line (a team of the site): no station, `choose`', async () => {
    await teamOn(null)
    try {
      const answer = await pick(A.stitching)
      expect(answer).toMatchObject({ station: null, takenBy: null })
      expect(ids(answer.choose)).toEqual([A.sew1, A.sew2, A.sewL2])
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('no team (E1\'s membership ended): no station, `choose`', async () => {
    await teamOn(A.lineL2)
    const [row] = await admin('SELECT id::text AS id FROM "TeamMember" WHERE "employeeId" = $1 AND until IS NULL', [e1])
    expect(row).toBeDefined()
    await admin(`UPDATE "TeamMember" SET until = DATE '2026-01-01' WHERE id = $1`, [row?.id])
    try {
      const answer = await pick(A.stitching)
      expect(answer).toMatchObject({ station: null, takenBy: null })
      expect(ids(answer.choose)).toEqual([A.sew1, A.sew2, A.sewL2])
    } finally {
      await admin('UPDATE "TeamMember" SET until = NULL WHERE id = $1', [row?.id])
      await teamOn(A.lineL1)
    }
  })

  it('a running loan\'s line wins over the team\'s: lent to L2 now, the session takes SEW-L2', async () => {
    await teamOn(A.lineL1)
    const loanId = newId()
    await admin(
      `INSERT INTO "LineLoan" (id, "tenantId", "siteId", "employeeId", "fromLineId", "toLineId", "startsAt", "endsAt", reason) VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 hour', now() + interval '1 hour', 'Made-up: help on line 2')`,
      [loanId, A.tenant, A.siteA1, e1, A.lineL1, A.lineL2],
    )
    try {
      const answer = await pick(A.stitching)
      expect(answer).toMatchObject({ station: { id: A.sewL2 }, takenBy: 'TEAM_LINE', choose: [] })
    } finally {
      // the loan ends early (a loan under way is never deleted: only its end moves)
      await admin(`UPDATE "LineLoan" SET "endsAt" = "startsAt" + interval '1 minute' WHERE id = $1`, [loanId])
    }
    expect((await pick(A.stitching)).station).toBeNull()
  })

  it('a station picked by hand still wins — even over the team\'s line', async () => {
    await teamOn(A.lineL2)
    try {
      const answer = await pick(A.stitching, A.sew1)
      expect(answer).toMatchObject({ station: { id: A.sew1 }, takenBy: 'HAND', choose: [] })
      expect(await sessionRow()).toEqual({ d: A.stitching, s: A.sew1 })
      // and its help call goes there
      const sent = await ok('POST', '/production/calls/station', { typeId: await typeOf('DAMAGED'), clientEventId: `stp-call-${run}-2`, workOrderId: A.wo1, bundleId: A.bundle1 }, 201)
      expect(sent.call).toMatchObject({ station: { id: A.sew1 } })
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('the department\'s only station at the site is taken as before, whatever the line (Cutting: CUT-01)', async () => {
    await teamOn(A.lineL2)
    try {
      const answer = await pick(A.cutting)
      expect(answer).toMatchObject({ station: { id: A.cut1 }, takenBy: 'ONLY', choose: [] })
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('a department with no station at the site: none taken, nothing to choose (the phone says so in words)', async () => {
    const answer = await pick(A.molding)
    expect(answer).toMatchObject({ station: null, takenBy: null, choose: [] })
    expect(await sessionRow()).toEqual({ d: A.molding, s: null })
  })
})

describe('POST /floor/session/department — the walls (owr-s5-42)', () => {
  it('another site\'s station is never taken: picked by hand it is refused (400); every station taken or listed is the device\'s site\'s', async () => {
    const refused = await call('POST', '/floor/session/department', { departmentId: A.stitching, stationId: A.b1Sew1 })
    expect(refused.statusCode).toBe(400)
    await teamOn(A.lineL2)
    try {
      const taken = await pick(A.stitching)
      await teamOn(A.lineL1)
      const listed = await pick(A.stitching)
      expect(listed.choose.length).toBeGreaterThan(1)
      const named = [String(taken.station?.id), ...ids(listed.choose)]
      const sites = await admin('SELECT DISTINCT "siteId"::text AS s FROM "Station" WHERE id = ANY($1::uuid[])', [named])
      expect(sites).toEqual([{ s: A.siteA1 }])
    } finally {
      await teamOn(A.lineL1)
    }
  })

  it('the answer names no person and no team (the team and the loan are read, never told)', async () => {
    await teamOn(A.lineL2)
    try {
      const body = (await call('POST', '/floor/session/department', { departmentId: A.stitching })).body
      for (const words of ['Seed Employee', 'Seed Worker', 'Line 1 team', 'L1-A', e1]) expect(body).not.toContain(words)
    } finally {
      await teamOn(A.lineL1)
    }
  })
})
