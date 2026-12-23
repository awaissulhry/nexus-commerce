import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Grant, Permission } from '@nexus/factory-domain/core/permissions'
// gh-b-27: what each office person's live screen receives of the hint (the SSE endpoint's own functions).
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { liveMessageFor, liveViewFor } from '@nexus/factory-domain/events/live'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPeople, type PeopleSeed } from '../../../../../../packages/factory-db/seed/people'
import { seed as seedPortalAuth } from '../../../../../../packages/factory-db/seed/portal-auth'
import { seed as seedProduction, type ProductionSeed } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { todayOf } from '../../people/employees/access'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owb-ss5 step 5.1 — teams own the work, on the local stack with the app's real routes: a throwaway PostgreSQL 17 database from the
 * migrations (the runtime login: row-level security and the G4 trigger are real), the factory-db seeds of one tenant up to the
 * people and production (P1's SEED-SO-0002 at plant A1 with SEED-WO-0001 and its two baskets; team L1-A on A1's line L1 with three
 * people: E2 its lead, E1, E3; L1-B of company B), office sessions from the test authenticator. Every name and code is made up.
 * Written, not run in the build (Owner rule: checks at the end). Run with `node scripts/factory/run-pg-tests.mjs modules/production/order-teams`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let people: PeopleSeed
let production: ProductionSeed

const NS = 'owb-ss5-order-teams'
const idOf = (key: string): string => seedUuid(NS, key)
const T = { tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), party: idOf('party:P1') }

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  manager: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['orders.view', 'workorders.view', 'production.teams.assign'])] },
  sales: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['orders.view', 'workorders.view', 'threads.read', 'threads.post', 'tasks.manage', 'home.view'])] },
  designer: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['orders.view.own', 'files.read'])] },
  companyB: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['orders.view', 'workorders.view', 'production.teams.assign'], [T.companyB])] },
  floor: { audience: 'floor', tenantId: T.tenant, actorId: newId(), siteId: T.siteA1, deviceId: newId(), grants: [] } as SessionContext,
  // owb-ss-lm3f: reads the board (workorders.view) but no order (no orders.view): the customer stays its CODE.
  planner: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [grant(['workorders.view'])] },
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const run = randomBytes(4).toString('hex')
let keys = 0
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `t-${run}-${++keys}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const pathsOf = (error: Json): string[] => (error.issues ?? []).map((issue: Json) => String(issue.path))
const teamsOf = (orderId: string, session = 'manager') => ok(session, 'GET', `/production/orders/${orderId}/teams`)
const put = (orderId: string, version: number, rows: { teamId: string; inCharge: boolean; basketShare: number | null }[], session = 'manager') =>
  call(session, 'PUT', `/production/orders/${orderId}/teams`, { version, rows, why: 'Made-up reason' })

/** A new open team of plant A1 (company A) that takes orders, with `members` of the people seed; its id. */
async function newTeam(code: string, members: string[] = []): Promise<string> {
  const id = newId()
  await admin(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, $5, $6)`, [id, T.tenant, T.companyA, T.siteA1, code, `Made-up team ${code}`])
  for (const employeeId of members) {
    await admin(`UPDATE "TeamMember" SET until = CURRENT_DATE - 1 WHERE "employeeId" = $1 AND until IS NULL`, [employeeId])
    await admin(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, false, CURRENT_DATE)`, [newId(), T.tenant, T.siteA1, id, employeeId])
  }
  return id
}

/** Another CONFIRMED order of P1, a copy of SEED-SO-0002 and its lines under a new number (planted by the owner with triggers off). */
async function anotherOrder(): Promise<string> {
  const id = newId()
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(`INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(o) || $1::jsonb FROM "SalesOrder" o WHERE o.id = $2::uuid))`, [JSON.stringify({ id, number: `T-SO-${id.slice(-12)}`, customerSeq: null }), production.salesOrderId])
    // Its lines too (made at A1, the same pieces), each under a new id.
    await db.admin.query(
      `INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'orderId', $1::uuid))).* FROM "SalesOrderLine" l WHERE l."orderId" = $2::uuid`,
      [id, production.salesOrderId],
    )
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
  return id
}

beforeAll(async () => {
  db = await migratedDatabase('owb_ss5_order_teams')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: NS })
  await seedAuth({ db: database, namespace: NS })
  await seedPortalAuth({ db: database, namespace: NS })
  production = await seedProduction({ db: database, namespace: NS })
  people = await seedPeople({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('an order’s teams (GET, PUT)', () => {
  it('give the order to one team, then two together; the rows kept are kept, the version moves', async () => {
    const orderId = await anotherOrder()
    const empty = await teamsOf(orderId)
    expect(empty).toMatchObject({ orderId, version: 1, printed: false, mode: 'NONE', rows: [], may: { give: true, ask: true } })
    // A restricted order without a team is not open to every worker: the answer says so, and the page's sentence follows it.
    expect((await teamsOf(orderId)).restricted).toBe(false)
    const restrict = (on: boolean) => admin(`UPDATE "SalesOrder" SET "floorRestricted" = $2, "floorRestrictedAt" = CASE WHEN $2 THEN now() END WHERE id = $1`, [orderId, on])
    await restrict(true)
    expect(await teamsOf(orderId)).toMatchObject({ rows: [], restricted: true })
    await restrict(false)
    const one = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: 1, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }] })
    expect(one).toMatchObject({ mode: 'ONE', version: 2, rows: [{ team: { id: people.teamIds.a, people: 3 }, inCharge: true, basketShare: null, givenBy: 'USER' }] })
    expect(one.rows[0].team.leader).toMatchObject({ employeeId: people.employeeIds.e2 })
    const second = await newTeam(`T-${run}-B`)
    const together = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: 2, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }, { teamId: second, inCharge: false, basketShare: null }] })
    expect(together).toMatchObject({ mode: 'TOGETHER', version: 3 })
    // L1-A was kept (one open row, never ended and written again).
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "teamId" = $2`, [orderId, people.teamIds.a])).toEqual([{ n: 1 }])
    // The charge moves to the second team: the flag moves, no row ends.
    const moved = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: 3, rows: [{ teamId: people.teamIds.a, inCharge: false, basketShare: null }, { teamId: second, inCharge: true, basketShare: null }] })
    expect(moved.rows.find((row: Json) => row.inCharge).team.id).toBe(second)
    // A stale version is a 409 in words.
    expect((await put(orderId, 1, [])).statusCode).toBe(409)
    // One audit row a PUT on the order, with the rows, the mode and why.
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.setOrderTeams' ORDER BY at, id`, [orderId])
    expect(audit).toHaveLength(3)
    expect(audit[2]!.after).toMatchObject({ mode: 'TOGETHER', why: null })
  })

  it('a split: every team its share, the shares add up to the order’s baskets; the refusals are 409s in words', async () => {
    const orderId = await anotherOrder()
    const second = await newTeam(`T-${run}-S`)
    const read = await teamsOf(orderId)
    const planned = read.plannedBaskets as number
    expect(planned).toBeGreaterThan(1)
    const twice = await no('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: read.version, rows: [{ teamId: second, inCharge: true, basketShare: null }, { teamId: second, inCharge: false, basketShare: null }] }, 409)
    expect(pathsOf(twice)).toContain('refusal/TEAM_TWICE')
    const noCharge = await no('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: read.version, rows: [{ teamId: second, inCharge: false, basketShare: null }] }, 409)
    expect(pathsOf(noCharge)).toContain('refusal/ONE_IN_CHARGE')
    const notAdding = await no('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: read.version, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: planned }, { teamId: second, inCharge: false, basketShare: 1 }] }, 409)
    expect(pathsOf(notAdding)).toContain('refusal/SHARES_DO_NOT_ADD_UP')
    const split = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: read.version, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: planned - 1 }, { teamId: second, inCharge: false, basketShare: 1 }] })
    expect(split.mode).toBe('SPLIT')
    // A team of another company, and an archived team, are never put on the order.
    const archived = await newTeam(`T-${run}-X`)
    await admin(`UPDATE "Team" SET status = 'ARCHIVED' WHERE id = $1`, [archived])
    for (const teamId of [people.teamIds.b, archived]) {
      const refused = await no('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: split.version, rows: [{ teamId, inCharge: true, basketShare: null }] }, 409)
      expect(pathsOf(refused)).toContain('refusal/TEAM_NOT_OPEN')
    }
  })

  it('after the first print the shares stay: only together rows are added or taken off', async () => {
    const orderId = await anotherOrder()
    const second = await newTeam(`T-${run}-P`)
    const read = await teamsOf(orderId)
    const planned = read.plannedBaskets as number
    const split = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: read.version, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: planned - 1 }, { teamId: second, inCharge: false, basketShare: 1 }] })
    await admin(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) VALUES ($1, $2, $3, $4, $5, 'FIRST', '[]', '[]')`, [newId(), T.tenant, T.companyA, T.party, orderId])
    const printed = await teamsOf(orderId)
    expect(printed.printed).toBe(true)
    const fixed = await no('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: printed.version, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }] }, 409)
    expect(pathsOf(fixed)).toContain('refusal/SHARES_FIXED')
    expect(split.version).toBe(printed.version)
    // A team that works together with the split (no share) may still be added after the print, and taken off again; the shares stay.
    const third = await newTeam(`T-${run}-Q`)
    const shares = [{ teamId: people.teamIds.a, inCharge: true, basketShare: planned - 1 }, { teamId: second, inCharge: false, basketShare: 1 }]
    const added = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: printed.version, rows: [...shares, { teamId: third, inCharge: false, basketShare: null }] })
    expect(added.mode).toBe('SPLIT')
    expect(added.rows.map((row: Json) => [row.team.id, row.basketShare])).toEqual(expect.arrayContaining([[people.teamIds.a, planned - 1], [second, 1], [third, null]]))
    expect(added.rows).toHaveLength(3)
    // The rows with a share were kept (never ended and written again).
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "basketShare" IS NOT NULL`, [orderId])).toEqual([{ n: 2 }])
    const off = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: added.version, rows: shares })
    expect(off.rows.map((row: Json) => row.team.id)).not.toContain(third)
    // A share added after the print is still refused.
    const shareAdded = await no('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: off.version, rows: [...shares, { teamId: third, inCharge: false, basketShare: 1 }] }, 409)
    expect(pathsOf(shareAdded)).toContain('refusal/SHARES_FIXED')
  })

  it('owb-ss-lm3g: the number the team leader set for today wins on the board (S5 TeamDayMissing); a small team still shows none', async () => {
    const day = todayOf(new Date())
    // A team with nobody in it is below the smallest group too (no membership moved: the next case moves e4 the same day).
    const small = await newTeam(`T-${run}-M`)
    for (const [teamId, missing] of [[people.teamIds.a, 4], [small, 2]] as const)
      await admin(`INSERT INTO "TeamDayMissing" (id, "tenantId", "companyId", "siteId", "teamId", day, missing) VALUES ($1, $2, $3, $4, $5, $6::date, $7)`, [newId(), T.tenant, T.companyA, T.siteA1, teamId, day, missing])
    const board = await ok('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    expect(board.columns.find((entry: Json) => entry.team?.id === people.teamIds.a).marks).toContain('MISSING_TODAY:4')
    expect(board.columns.find((entry: Json) => entry.team?.id === small).marks.some((mark: string) => mark.startsWith('MISSING_TODAY'))).toBe(false)
  })

  it('a team smaller than the smallest group shows no figure; the leader and the picture still show', async () => {
    const orderId = await anotherOrder()
    const small = await newTeam(`T-${run}-1`, [people.employeeIds.e4])
    const answer = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: 1, rows: [{ teamId: small, inCharge: true, basketShare: null }] })
    expect(answer.rows[0]).toMatchObject({ team: { id: small, people: null, picture: { kind: 'LETTERS' } }, facts: { inWork: null, missingToday: null, late: null, overLimit: false } })
    const board = await ok('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    const column = board.columns.find((entry: Json) => entry.team?.id === small)
    expect(column).toMatchObject({ load: { inWork: null }, orders: [expect.objectContaining({ orderId, baskets: null })] })
  })
})

describe('who may read, give and ask', () => {
  it('sales reads and asks (a task on the order), never gives (403); the designer, another company and the floor do not reach it', async () => {
    const orderId = await anotherOrder()
    const read = await teamsOf(orderId, 'sales')
    expect(read.may).toEqual({ give: false, ask: true })
    expect((await put(orderId, read.version, [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }], 'sales')).statusCode).toBe(403)
    const asked = await ok('sales', 'POST', `/production/orders/${orderId}/team-asks`, { why: 'The customer wants line 1 again (made up).' }, 201)
    expect(await admin(`SELECT "recordType", "recordId"::text AS record, description FROM "Task" WHERE id = $1`, [asked.taskId])).toEqual([{ recordType: 'SalesOrder', record: orderId, description: 'The customer wants line 1 again (made up).' }])
    // owr-s3-fin2 (finish audit row 17; teams.js:152): ONE press — no why at all is a task with no description
    const pressed = await ok('sales', 'POST', `/production/orders/${orderId}/team-asks`, {}, 201)
    expect(await admin(`SELECT "recordType", "recordId"::text AS record, description FROM "Task" WHERE id = $1`, [pressed.taskId])).toEqual([{ recordType: 'SalesOrder', record: orderId, description: null }])
    expect((await call('designer', 'GET', `/production/orders/${orderId}/teams`)).statusCode).toBe(404)
    expect((await call('designer', 'POST', `/production/orders/${orderId}/team-asks`, { why: 'Made-up ask' })).statusCode).toBe(403)
    expect((await call('companyB', 'GET', `/production/orders/${orderId}/teams`)).statusCode).toBe(404)
    expect((await call('floor', 'GET', `/production/orders/${orderId}/teams`)).statusCode).toBe(403)
    expect((await call('floor', 'GET', `/production/teams/board?siteId=${T.siteA1}`)).statusCode).toBe(403)
  })
})

describe('the teams board of a site', () => {
  it('“No team yet” first, then one column a team that takes orders; the customer by name for an orders.view reader, by CODE for the rest (owb-ss-lm3f)', async () => {
    const waiting = await anotherOrder()
    const board = await ok('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    expect(board.columns[0].team).toBeNull()
    expect(board.columns[0].orders.map((order: Json) => order.orderId)).toContain(waiting)
    const code = (await admin(`SELECT code FROM "Party" WHERE id = $1`, [T.party]))[0]!.code
    expect(board.columns[0].orders.find((order: Json) => order.orderId === waiting)).toMatchObject({ customerCode: code })
    // owb-ss-lm3c: a waiting order has no share; `started` follows its status.
    expect(board.columns[0].orders.find((order: Json) => order.orderId === waiting)).toMatchObject({ share: null, started: expect.any(Boolean) })
    const name = (await admin(`SELECT "legalName" AS name FROM "Party" WHERE id = $1`, [T.party]))[0]!.name
    // owb-ss-lm3f — MOVED on purpose (S3 lead's decision 2026-11-28: the Teams page is an OFFICE page, its cards show the order's subject
    // and the customer's NAME as the prototype does). Was: "customer codes only" for every reader. Now: the manager (orders.view) reads
    // the name; a reader without orders.view keeps the CODE alone; the floor never reads the board (below and the 403 case above).
    const line = board.columns[0].orders.find((order: Json) => order.orderId === waiting)
    expect(line.customer).toEqual({ code, name })
    expect(line).toHaveProperty('subject')
    // owr-s3-fin2 (finish audit row 15; teams.js:61 "on a chain"): no live work order of a waiting order runs on a line
    expect(line.onChain).toBe(false)
    expect(board.columns.flatMap((column: Json) => column.orders).every((order: Json) => typeof order.onChain === 'boolean')).toBe(true)
    expect(Array.isArray(line.departments)).toBe(true)
    for (const step of line.departments) expect(['DONE', 'NOW', 'NEXT']).toContain(step.state)
    const planner = await ok('planner', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    const plannerLine = planner.columns[0].orders.find((order: Json) => order.orderId === waiting)
    expect(plannerLine.customer).toEqual({ code, name: null })
    expect(plannerLine.subject).toBeNull()
    expect(JSON.stringify(planner)).not.toContain(name)
    // WALL: the floor never reads this board (office only), whatever it asks.
    expect((await call('floor', 'GET', `/production/teams/board?siteId=${T.siteA1}`)).statusCode).toBe(403)
    // A team that takes no orders has no column.
    const quiet = await newTeam(`T-${run}-N`)
    await admin(`UPDATE "Team" SET "takesOrders" = false WHERE id = $1`, [quiet])
    const again = await ok('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    expect(again.columns.some((column: Json) => column.team?.id === quiet)).toBe(false)
    expect(again.teams.some((team: Json) => team.id === people.teamIds.a)).toBe(true)
  })

  it('a team carries the customers it worked for, by code, also from an order it no longer has (fix list item 3)', async () => {
    const orderId = await anotherOrder()
    const team = await newTeam(`T-${run}-W`)
    const before = await ok('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    expect(before.teams.find((entry: Json) => entry.id === team).workedFor).toEqual([])
    const given = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: 1, rows: [{ teamId: team, inCharge: true, basketShare: null }] })
    // Taken off again: the order left the team's column, the customer stays in what it worked for.
    await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: given.version, rows: [] })
    const board = await ok('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}`)
    const code = (await admin(`SELECT code FROM "Party" WHERE id = $1`, [T.party]))[0]!.code
    expect(board.columns.find((column: Json) => column.team?.id === team).orders).toEqual([])
    expect(board.teams.find((entry: Json) => entry.id === team).workedFor).toEqual([{ customerCode: code, last: expect.any(String) }])
    const name = (await admin(`SELECT "legalName" AS name FROM "Party" WHERE id = $1`, [T.party]))[0]!.name
    expect(JSON.stringify(board.teams)).not.toContain(name)
  })
})

describe('N33: the filter bar of the teams board', () => {
  const board = (who: string, f?: string) => ok(who, 'GET', `/production/teams/board?siteId=${T.siteA1}${f === undefined ? '' : `&f=${encodeURIComponent(f)}`}`)
  const ordersOf = (answer: Json): string[] => answer.columns.flatMap((column: Json) => column.orders.map((order: Json) => order.orderId))

  it('narrows the orders, never the teams, their load or the whole numbers; an order of two teams stays under both', async () => {
    const [together, waiting] = [await anotherOrder(), await anotherOrder()]
    const [one, two] = [await newTeam(`T-${run}-F1`), await newTeam(`T-${run}-F2`)]
    await ok('manager', 'PUT', `/production/orders/${together}/teams`, { version: 1, rows: [{ teamId: one, inCharge: true, basketShare: null }, { teamId: two, inCharge: false, basketShare: null }] })
    const all = await board('manager')
    expect(ordersOf(all)).toEqual(expect.arrayContaining([together, waiting]))
    const found = await board('manager', `team:${one}`)
    expect(ordersOf(found)).toEqual([together, together])
    expect(found.counts).toEqual(all.counts)
    expect(found.columns.map((column: Json) => [column.team?.id ?? null, column.load, column.marks])).toEqual(all.columns.map((column: Json) => [column.team?.id ?? null, column.load, column.marks]))
    expect(ordersOf(await board('manager', `order:${waiting}`))).toEqual([waiting])
    expect((await call('manager', 'GET', `/production/teams/board?siteId=${T.siteA1}&f=worker:X`)).statusCode).toBe(400)
  })

  it('a filter opens nothing: what a person of another company does not see, no filter shows', async () => {
    const orderId = await anotherOrder()
    const answer = await call('companyB', 'GET', `/production/teams/board?siteId=${T.siteA1}&f=order:${orderId}`)
    expect(answer.statusCode === 200 ? ordersOf(answer.json()) : []).toEqual([])
  })
})

// ── gh-b-27 (glitch hunt 12-07): the office menu's Teams number had no live change to read again on ──
/**
 * Each PUT of an order's teams writes production.order_teams_changed in its command (the outbox): the order, its customer, by hand.
 * What each office person's live screen receives of it (factory-domain events/live.ts liveViewFor, the SSE endpoint's own function):
 * the order's readers (orders.view) and the work's (workorders.view: the Teams board, the menu's Teams number) of its company and
 * customer; nobody of another company or another customer, nor a person with neither right, nor a tablet.
 */
describe('live: an order’s teams changed (gh-b-27)', () => {
  type Row = { id: string; type: string; version: number; context: string; tenantId: string; companyId: string | null; siteId: string | null; subject: string; correlationId: string; causationId: string | null; source: string; occurredAt: Date; payload: Json }
  const envelopeOf = (row: Row): EventEnvelope => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload })
  const person = (permissions: Permission[], companies: Grant['companies'] = 'all', parties: Grant['parties'] = 'all'): Actor => ({ audience: 'office', tenantId: T.tenant, grants: [{ permissions, companies, sites: 'all', parties }] })
  const sent = (row: Row, viewer: Actor) => liveViewFor(liveMessageFor(envelopeOf(row), EVENT_CATALOGUE.get(row.type, row.version))!, viewer, EVENT_CATALOGUE)
  const hints = (orderId: string) => admin<Row>(`SELECT * FROM "OutboxEvent" WHERE subject = $1 AND type = 'production.order_teams_changed' ORDER BY "occurredAt", id`, [orderId])

  it('each PUT writes one hint naming the order and its customer; the order’s and the work’s readers of its customer get it, nobody else', async () => {
    const orderId = await anotherOrder()
    expect(await hints(orderId)).toEqual([])
    const given = await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: 1, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }] })
    await ok('manager', 'PUT', `/production/orders/${orderId}/teams`, { version: given.version, rows: [] })
    const rows = await hints(orderId)
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toMatchObject({ version: 1, context: 'production', companyId: T.companyA, source: 'production.setOrderTeams', payload: { salesOrderId: orderId, partyId: T.party, givenBy: 'USER' } })
    const [first] = rows
    expect(sent(first!, person(['orders.view']))?.fields).toEqual({ salesOrderId: orderId, givenBy: 'USER' })
    expect(sent(first!, person(['orders.view']))).not.toHaveProperty('partyIds')
    expect(sent(first!, person(['workorders.view'], [T.companyA], [T.party]))).not.toBeNull()
    expect(sent(first!, person(['orders.view', 'workorders.view'], 'all', [idOf('party:P2')]))).toBeNull()
    expect(sent(first!, person(['orders.view', 'workorders.view', 'production.teams.assign'], [T.companyB]))).toBeNull()
    expect(sent(first!, person(['orders.view.own', 'files.read', 'threads.read']))).toBeNull()
    expect(sent(first!, { audience: 'floor', tenantId: T.tenant, siteId: T.siteA1, grants: [{ permissions: ['floor.work', 'workorders.view'], companies: 'all', sites: 'all', parties: 'all' }] })).toBeNull()
    // A refused PUT (a stale version) writes none: the hint commits with its change or not at all.
    expect((await put(orderId, 1, [])).statusCode).toBe(409)
    expect(await hints(orderId)).toHaveLength(2)
  })
})
// ── end gh-b-27 ──
