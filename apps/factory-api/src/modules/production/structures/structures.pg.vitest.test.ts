import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Grant, Permission } from '@nexus/factory-domain/core/permissions'
// gh-b-27: what each office person's live screen receives of the hints (the SSE endpoint's own functions).
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { liveMessageFor, liveViewFor } from '@nexus/factory-domain/events/live'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAuth, type AuthSeed } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPeople, type PeopleSeed } from '../../../../../../packages/factory-db/seed/people'
import { seed as seedPortalAuth } from '../../../../../../packages/factory-db/seed/portal-auth'
import { seed as seedProduction, type ProductionSeed } from '../../../../../../packages/factory-db/seed/production'
import { seed as seedRoles } from '../../../../../../packages/factory-db/seed/roles'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor, command, type CommandTx } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { systemContext } from '../../../platform/outbox/system'
import { structureHandlers } from './handlers'
import { keepStructuresInCommand } from './keep'

/**
 * owb-ss6 — order structures and their rules, on the local stack with the app's real routes: a throwaway PostgreSQL 17 database
 * from the migrations (the runtime login: row-level security and the structure guards are real), the factory-db seeds of one
 * tenant up to the people and production (P1's SEED-SO-0002 at plant A1, a made-up JACKET in two colours; team L1-A of company A,
 * L1-B of company B; the office users Seed Owner and Seed Member with their seeded roles), office sessions from the test authenticator, each on company A's
 * screen. Every name and code is made up. Written, not run in the build (Owner rule: checks at the end). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/structures`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let auth: AuthSeed
let people: PeopleSeed
let production: ProductionSeed

const NS = 'owb-ss6-structures'
const idOf = (key: string): string => seedUuid(NS, key)
const T = { tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), party: idOf('party:P1') }

const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: T.tenant, actorId: newId(), companyId: T.companyA, grants: [grant(permissions)] })
/** The order's first print, as the print command writes it: a kept structure names it. */
async function printOf(tx: CommandTx, orderId: string): Promise<string> {
  const id = newId()
  await tx.orderPrint.create({ data: { id, companyId: T.companyA, partyId: T.party, salesOrderId: orderId, kind: 'FIRST', pages: [], cards: [] }, select: { id: true } })
  return id
}
const SESSIONS: Record<string, SessionContext> = {
  // The production manager keeps the structures; sales keeps the rules and one order by hand (plan.md § 5 D).
  manager: office(['orders.view', 'workorders.view', 'production.structures.manage']),
  sales: office(['orders.view', 'production.structures.rules']),
  teams: office(['orders.view', 'workorders.view', 'production.teams.assign']),
  designer: office(['orders.view.own', 'files.read']),
  // owb-ss-lm4e: reads the order's structure (orders.view) and files (a line's garment picture).
  filesReader: office(['orders.view', 'files.read']),
  // Sales of another brand: the rules right over one other customer only, no screen company (the brand wall, B-PR-10).
  otherBrand: { audience: 'office', tenantId: T.tenant, actorId: newId(), grants: [{ permissions: ['orders.view', 'production.structures.rules'], companies: 'all', sites: 'all', parties: [idOf('party:P2')] }] },
  // owb-ss-lm4c: sales on company A's screen limited to another customer (P2): reads the rules' history without P1's rules.
  salesP2: { audience: 'office', tenantId: T.tenant, actorId: newId(), companyId: T.companyA, grants: [{ permissions: ['orders.view', 'production.structures.rules'], companies: 'all', sites: 'all', parties: [idOf('party:P2')] }] },
  floor: { audience: 'floor', tenantId: T.tenant, actorId: newId(), siteId: T.siteA1, deviceId: newId(), grants: [] } as SessionContext,
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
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

/** A structure of company A made by the production manager; its row. */
const newStructure = (name: string, teamIds: string[] = [], peopleUserIds: string[] = []) => ok('manager', 'POST', '/production/order-structures', { name: `${name} ${run}`, teamIds, peopleUserIds }, 201)
/** A rule made by sales; its row. */
const newRule = (body: { partyId: string | null; category: string | null; structureId: string; place?: number }) => ok('sales', 'POST', '/production/structure-rules', body, 201)
/** Every open rule of the tenant closed (by the owner): each test starts from an empty list. */
const closeAllRules = () => admin(`UPDATE "OrderStructureRule" SET "closedAt" = now(), "closedById" = $1, version = version + 1 WHERE "closedAt" IS NULL`, [auth.ownerId])

/** A new open team of plant A1 (company A) that takes orders; its id. */
async function newTeam(code: string): Promise<string> {
  const id = newId()
  await admin(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, $5, $6)`, [id, T.tenant, T.companyA, T.siteA1, code, `Made-up team ${code}`])
  return id
}

/** Planted by the owner with the triggers off (as a fixture, never as the app writes). */
async function planted(work: () => Promise<void>): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await work()
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

/** Another CONFIRMED order of P1, a copy of SEED-SO-0002 and its lines (the made-up JACKET) under a new number. */
/** `number`: the order's own number (default `T-SO-<the id's random tail>`, which sorts anywhere among the others). */
async function anotherOrder(number?: string): Promise<string> {
  const id = newId()
  await planted(async () => {
    await db.admin.query(`INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(o) || $1::jsonb FROM "SalesOrder" o WHERE o.id = $2::uuid))`, [JSON.stringify({ id, number: number ?? `T-SO-${id.slice(-12)}`, customerSeq: null, status: 'CONFIRMED' }), production.salesOrderId])
    await db.admin.query(
      `INSERT INTO "SalesOrderLine" SELECT (jsonb_populate_record(NULL::"SalesOrderLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'orderId', $1::uuid))).* FROM "SalesOrderLine" l WHERE l."orderId" = $2::uuid`,
      [id, production.salesOrderId],
    )
  })
  return id
}
const setStatus = (orderId: string, status: string) => planted(async () => { await db.admin.query(`UPDATE "SalesOrder" SET status = $2 WHERE id = $1`, [orderId, status]) })
const printFirst = (orderId: string) => admin(`INSERT INTO "OrderPrint" (id, "tenantId", "companyId", "partyId", "salesOrderId", kind, pages, cards) VALUES ($1, $2, $3, $4, $5, 'FIRST', '[]', '[]')`, [newId(), T.tenant, T.companyA, T.party, orderId])

const handler = () => structureHandlers().find((entry) => entry.name === 'production.structuresAtConfirm')!
const systemCaller = () => callerFor(database, systemContext(T.tenant, newId()))
const envelope = (type: string, payload: Json) => ({ eventId: newId(), type, version: 1, tenantId: T.tenant, payload }) as never
const teamRows = (orderId: string) => admin(`SELECT "teamId"::text AS team, "inCharge" AS "inCharge", "basketShare" AS share, "givenBy"::text AS "givenBy", "createdById" AS by FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL ORDER BY "inCharge" DESC`, [orderId])

beforeAll(async () => {
  db = await migratedDatabase('owb_ss6_structures')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: NS })
  auth = await seedAuth({ db: database, namespace: NS })
  await seedRoles({ db: database, namespace: NS }) // owb-ss-lm4c: the office people's role words (Seed Owner: Owner; Seed Member: Sales · Night shift lead)
  await seedPortalAuth({ db: database, namespace: NS })
  production = await seedProduction({ db: database, namespace: NS })
  people = await seedPeople({ db: database, namespace: NS })
  // owb-ss-lm4c: sales as a real office person (Seed Member), so the history names who changed a rule.
  SESSIONS.member = { audience: 'office', tenantId: T.tenant, actorId: auth.memberId, companyId: T.companyA, grants: [grant(['orders.view', 'production.structures.rules'])] }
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

describe('order structures (6.2): the production manager keeps them', () => {
  it('a structure with its team (face and picture) and its office people; one audit row', async () => {
    const row = await newStructure('Made-up race team', [people.teamIds.a], [auth.memberId])
    expect(row).toMatchObject({ teams: [{ id: people.teamIds.a, picture: { kind: expect.any(String) } }], people: [{ userId: auth.memberId, name: 'Seed Member' }], note: null, closed: false, usedByRules: 0, version: 1 })
    const audit = await admin(`SELECT action FROM "AuditLog" WHERE "recordType" = 'OrderStructure' AND "recordId" = $1`, [row.id])
    expect(audit).toEqual([{ action: 'production.createOrderStructure' }])
    const changed = await ok('manager', 'PATCH', `/production/order-structures/${row.id}`, { version: 1, note: 'Made-up note.' })
    expect(changed).toMatchObject({ note: 'Made-up note.', version: 2 })
    // A stale version is a 409.
    expect((await call('manager', 'PATCH', `/production/order-structures/${row.id}`, { version: 1, note: 'Again' })).statusCode).toBe(409)
  })

  it('owr-a-f8c: each team row says whether Confirm gives it — a closed team and one taking no orders stay named, takesOrders false', async () => {
    const taking = await newTeam(`T-${run}-F8T`)
    const closed = await newTeam(`T-${run}-F8C`)
    const quiet = await newTeam(`T-${run}-F8Q`)
    const row = await newStructure('Made-up f8c way', [taking, closed, quiet])
    expect(row.teams.map((team: Json) => [team.id, team.takesOrders])).toEqual([[taking, true], [closed, true], [quiet, true]])
    await admin(`UPDATE "Team" SET status = 'ARCHIVED' WHERE id = $1`, [closed])
    await admin(`UPDATE "Team" SET "takesOrders" = false WHERE id = $1`, [quiet])
    // The list (sales reads it on the order's part) and a write's answer: the same rows.
    const listed = ((await ok('sales', 'GET', '/production/order-structures')).structures as Json[]).find((each) => each.id === row.id)!
    expect(listed.teams.map((team: Json) => [team.id, team.name, team.takesOrders])).toEqual([
      [taking, `Made-up team T-${run}-F8T`, true],
      [closed, `Made-up team T-${run}-F8C`, false],
      [quiet, `Made-up team T-${run}-F8Q`, false],
    ])
    const changed = await ok('manager', 'PATCH', `/production/order-structures/${row.id}`, { version: row.version, note: 'Made-up f8c note.' })
    expect(changed.teams.map((team: Json) => team.takesOrders)).toEqual([true, false, false])
  })

  it('refused in words: a name an open structure has, a team of another company, a person who is not an office user', async () => {
    const first = await newStructure('Made-up gloves way')
    expect(pathsOf(await no('manager', 'POST', '/production/order-structures', { name: first.name.toUpperCase(), teamIds: [], peopleUserIds: [] }, 409))).toContain('refusal/NAME_TAKEN')
    expect(pathsOf(await no('manager', 'POST', '/production/order-structures', { name: `Other ${run}`, teamIds: [people.teamIds.b], peopleUserIds: [] }, 409))).toContain('refusal/TEAM_NOT_OPEN')
    expect(pathsOf(await no('manager', 'POST', '/production/order-structures', { name: `Third ${run}`, teamIds: [], peopleUserIds: [auth.invitedId] }, 409))).toContain('refusal/PERSON_NOT_OFFICE')
  })

  it('sales reads the structures and may write rules, not structures (403); the designer and the floor have no route', async () => {
    const read = await ok('sales', 'GET', '/production/order-structures')
    expect(read.may).toEqual({ manage: false })
    expect(read.structures.length).toBeGreaterThan(0)
    expect((await call('sales', 'POST', '/production/order-structures', { name: `Sales ${run}`, teamIds: [], peopleUserIds: [] })).statusCode).toBe(403)
    expect((await call('designer', 'GET', '/production/order-structures')).statusCode).toBe(403)
    expect((await call('designer', 'GET', '/production/structure-rules')).statusCode).toBe(403)
    expect((await call('floor', 'GET', '/production/order-structures')).statusCode).toBe(403)
    expect((await call('floor', 'GET', '/production/structure-rules')).statusCode).toBe(403)
    // The production manager keeps the structures, not the rules.
    const structure = await newStructure('Made-up manager way')
    expect((await call('manager', 'POST', '/production/structure-rules', { partyId: T.party, category: 'VEST', structureId: structure.id })).statusCode).toBe(403)
  })
})

describe('the structure window’s office people (fix list item 9)', () => {
  it('the production manager reads the active office people under production.structures.manage (no tasks right); sales, the designer and the floor do not', async () => {
    const read = await ok('manager', 'GET', '/production/order-structures/people')
    // owb-ss-lm4c: each with its role word (the office roles' names), never a personal field.
    expect(read.people).toEqual(expect.arrayContaining([{ id: auth.memberId, name: 'Seed Member', role: expect.stringContaining('Sales') }, { id: auth.ownerId, name: 'Seed Owner', role: expect.stringMatching(/\S/) }]))
    for (const person of read.people as Json[]) expect(Object.keys(person).sort()).toEqual(['id', 'name', 'role'])
    expect(read.people.map((person: Json) => person.id)).not.toContain(auth.invitedId)
    expect(read.complete).toBe(true)
    // Every person it names is one a structure takes.
    const structure = await newStructure('Made-up people way', [], read.people.slice(0, 3).map((person: Json) => person.id))
    expect(structure.people).toHaveLength(Math.min(3, read.people.length))
    // The structures list names each person with the same role word.
    const listed = ((await ok('sales', 'GET', '/production/order-structures')).structures as Json[]).find((row) => row.id === structure.id)!
    for (const person of listed.people as Json[]) expect(person.role).toBe((read.people as Json[]).find((each) => each.id === person.userId)!.role)
    for (const session of ['sales', 'designer', 'floor']) expect((await call(session, 'GET', '/production/order-structures/people')).statusCode, session).toBe(403)
  })
})

describe('structure rules (6.2): sales keeps the list', () => {
  it('two identical open rules: the second is refused in words (before the database’s partial unique)', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up twin way')
    await newRule({ partyId: T.party, category: 'GLOVES', structureId: structure.id })
    const refused = await no('sales', 'POST', '/production/structure-rules', { partyId: T.party, category: 'GLOVES', structureId: structure.id }, 409)
    expect(pathsOf(refused)).toContain('refusal/SAME_ORDERS')
    expect(refused.message).toContain('Rule 1 is for exactly these orders')
    // Any customer with any category, twice: refused too.
    await newRule({ partyId: null, category: null, structureId: structure.id })
    expect(pathsOf(await no('sales', 'POST', '/production/structure-rules', { partyId: null, category: null, structureId: structure.id }, 409))).toContain('refusal/SAME_ORDERS')
  })

  it('the order of the rules is kept: a place given, rulePlace otherwise, a move of the whole list; a partial list is refused', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up order way')
    const gloves = await newRule({ partyId: T.party, category: 'GLOVES', structureId: structure.id })
    const vest = await newRule({ partyId: null, category: 'VEST', structureId: structure.id, place: 1 })
    let list = await ok('sales', 'GET', '/production/structure-rules')
    expect(list.rules.filter((rule: Json) => !rule.closed).map((rule: Json) => [rule.id, rule.sortOrder])).toEqual([[vest.id, 1], [gloves.id, 2]])
    expect(list.may).toEqual({ write: true })
    await ok('sales', 'PUT', '/production/structure-rules/order', { ids: [gloves.id, vest.id] })
    list = await ok('sales', 'GET', '/production/structure-rules')
    expect(list.rules.filter((rule: Json) => !rule.closed).map((rule: Json) => [rule.id, rule.sortOrder])).toEqual([[gloves.id, 1], [vest.id, 2]])
    expect(pathsOf(await no('sales', 'PUT', '/production/structure-rules/order', { ids: [gloves.id] }, 409))).toContain('refusal/ORDER_NOT_WHOLE')
    // A broad rule for P1 is placed above the first rule that would take all its orders? None takes P1 · any: it goes last.
    const broad = await newRule({ partyId: T.party, category: null, structureId: structure.id })
    expect(broad.sortOrder).toBe(3)
    // Moved to the top, it takes P1's gloves whole: that rule is "Never used", and the list counts it.
    await ok('sales', 'PUT', '/production/structure-rules/order', { ids: [broad.id, gloves.id, vest.id] })
    list = await ok('sales', 'GET', '/production/structure-rules')
    expect(list.rules.find((rule: Json) => rule.id === gloves.id)).toMatchObject({ dead: true, deadBecause: { ruleId: broad.id } })
    expect(list.neverUsed).toBe(1)
    // A new P1 · SUIT rule is placed above the broad rule (it would take all its orders), so it is used.
    const suit = await newRule({ partyId: T.party, category: 'SUIT', structureId: structure.id })
    expect(suit).toMatchObject({ sortOrder: 1, dead: false })
    const audit = await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'OrderStructureRule' AND action = 'production.moveStructureRule'`)
    expect(audit[0]!.n).toBeGreaterThan(0)
  })

  it('a closed structure flags its rules (the rule stays); a rule of a closed structure is not opened again', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up closing way')
    const rule = await newRule({ partyId: T.party, category: 'TROUSERS', structureId: structure.id })
    const closed = await ok('manager', 'POST', `/production/order-structures/${structure.id}/close`, { version: structure.version })
    expect(closed.closed).toBe(true)
    const list = await ok('sales', 'GET', '/production/structure-rules')
    expect(list.rules.find((row: Json) => row.id === rule.id)).toMatchObject({ closed: false, structure: { id: structure.id, closed: true } })
    // A new rule may not give a closed structure.
    expect(pathsOf(await no('sales', 'POST', '/production/structure-rules', { partyId: T.party, category: 'VEST', structureId: structure.id }, 409))).toContain('refusal/STRUCTURE_NOT_OPEN')
    const shut = await ok('sales', 'POST', `/production/structure-rules/${rule.id}/close`, {})
    expect(shut.closed).toBe(true)
    expect(pathsOf(await no('sales', 'POST', `/production/structure-rules/${rule.id}/reopen`, {}, 409))).toContain('refusal/STRUCTURE_NOT_OPEN')
    await ok('manager', 'POST', `/production/order-structures/${structure.id}/reopen`, {})
    const reopened = await ok('sales', 'POST', `/production/structure-rules/${rule.id}/reopen`, {})
    expect(reopened).toMatchObject({ closed: false, structure: { closed: false } })
  })

  it('the customer page reads the rules naming the customer; "Try an order" has no server route (owb-ss-lm4c: the web reads it from the rules shown)', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up customer way')
    const gloves = await newRule({ partyId: T.party, category: 'GLOVES', structureId: structure.id })
    expect((await call('sales', 'POST', '/production/structure-rules/try', { partyId: T.party, category: 'GLOVES' })).statusCode).toBe(404)
    const customer = await ok('sales', 'GET', `/production/customers/${T.party}/structure-rules`)
    expect(customer.rules.map((rule: Json) => rule.id)).toContain(gloves.id)
    expect(customer.may).toEqual({ write: true })
  })
})

describe('the brand wall (B-PR-10): another brand’s customer is never named', () => {
  it('the customer page’s rules answer another brand’s customer word for word as an unknown id: 404 “Customer not found.”', async () => {
    for (const partyId of [T.party, newId()]) {
      const page = await call('otherBrand', 'GET', `/production/customers/${partyId}/structure-rules`)
      expect([page.statusCode, page.json().error?.message], partyId).toEqual([404, 'Customer not found.'])
    }
  })
})

describe('one order (6.3): by hand, back to the rules, kept at the first print', () => {
  it('by hand wins over a rule; DELETE goes back to the rules; refused after the print; a kept line never changes', async () => {
    await closeAllRules()
    const jackets = await newStructure('Made-up jackets way', [people.teamIds.a])
    const show = await newStructure('Made-up show way')
    const rule = await newRule({ partyId: T.party, category: 'JACKET', structureId: jackets.id })
    const orderId = await anotherOrder()
    const live = await ok('sales', 'GET', `/production/orders/${orderId}/structure`)
    expect(live).toMatchObject({ orderId, printed: false, started: false, byHand: null, may: { change: true } })
    expect(live.lines.length).toBeGreaterThan(0)
    for (const line of live.lines) expect(line).toMatchObject({ structure: { id: jackets.id }, rule: { id: rule.id }, from: 'RULE', kept: false })
    expect(JSON.stringify(live.lines)).not.toMatch(/400\.000000|unitPrice/)
    // By hand: a structure, then the normal way; one open row at a time, the ended one kept.
    const byHand = await ok('sales', 'PUT', `/production/orders/${orderId}/structure`, { structureId: show.id, why: 'A made-up show piece.' })
    expect(byHand.byHand).toMatchObject({ structureId: show.id, why: 'A made-up show piece.' })
    for (const line of byHand.lines) expect(line).toMatchObject({ structure: { id: show.id }, rule: null, from: 'ORDER' })
    const normal = await ok('sales', 'PUT', `/production/orders/${orderId}/structure`, { structureId: null, why: 'Made as before (made up).' })
    for (const line of normal.lines) expect(line).toMatchObject({ structure: null, rule: null, from: 'ORDER' })
    expect(await admin(`SELECT count(*)::int AS n, count(*) FILTER (WHERE "endedAt" IS NULL)::int AS open FROM "OrderStructureOverride" WHERE "salesOrderId" = $1`, [orderId])).toEqual([{ n: 2, open: 1 }])
    // Back to the rules.
    const back = await ok('sales', 'DELETE', `/production/orders/${orderId}/structure`)
    expect(back.byHand).toBeNull()
    for (const line of back.lines) expect(line).toMatchObject({ structure: { id: jackets.id }, from: 'RULE' })
    // The production manager sees the order (orders.view) but does not choose its structure; the designer and the floor do not reach it.
    expect((await ok('manager', 'GET', `/production/orders/${orderId}/structure`)).may).toEqual({ change: false })
    expect((await call('manager', 'PUT', `/production/orders/${orderId}/structure`, { structureId: null, why: 'Made-up why' })).statusCode).toBe(403)
    expect((await call('designer', 'GET', `/production/orders/${orderId}/structure`)).statusCode).toBe(404)
    expect((await call('floor', 'GET', `/production/orders/${orderId}/structure`)).statusCode).toBe(403)
    // After the first print: nothing changes by hand any more.
    await ok('sales', 'PUT', `/production/orders/${orderId}/structure`, { structureId: show.id, why: 'Before the print (made up).' })
    await printFirst(orderId)
    const printed = await ok('sales', 'GET', `/production/orders/${orderId}/structure`)
    expect(printed).toMatchObject({ printed: true, started: true, may: { change: false } })
    expect(pathsOf(await no('sales', 'PUT', `/production/orders/${orderId}/structure`, { structureId: null, why: 'After the print' }, 409))).toContain('refusal/PRINTED')
    expect(pathsOf(await no('sales', 'DELETE', `/production/orders/${orderId}/structure`, undefined, 409))).toContain('refusal/PRINTED')
    // A line kept at the print (the print command writes it: planted here) keeps its structure whatever the rules do after.
    const line = live.lines[0]
    await admin(
      `INSERT INTO "OrderLineStructureKept" (id, "tenantId", "companyId", "partyId", "salesOrderId", "salesOrderLineId", "structureId", "ruleId", "keptFrom", snapshot) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'RULE', $9::jsonb)`,
      [newId(), T.tenant, T.companyA, T.party, orderId, line.salesOrderLineId, jackets.id, rule.id, JSON.stringify({ steps: null, teams: [], people: [] })],
    )
    await ok('sales', 'POST', `/production/structure-rules/${rule.id}/close`, {})
    const kept = await ok('sales', 'GET', `/production/orders/${orderId}/structure`)
    expect(kept.lines.find((entry: Json) => entry.salesOrderLineId === line.salesOrderLineId)).toMatchObject({ structure: { id: jackets.id }, rule: { id: rule.id }, from: 'RULE', kept: true })
    // owb-ss-lm4c: a row kept before the name and the when were kept reads them empty, and today's structure name stands in; owr-s3-fin1:
    // a row kept before the route was kept (owr-s3-4) kept no steps — the part says "Route: as the product says".
    expect(kept.lines.find((entry: Json) => entry.salesOrderLineId === line.salesOrderLineId).keptAs).toEqual({ name: null, when: null, teams: [], people: [], steps: [] })
    expect(kept.lines.find((entry: Json) => entry.salesOrderLineId === line.salesOrderLineId).structure.name).toBe(jackets.name)
    expect(live.lines.every((entry: Json) => entry.keptAs === null)).toBe(true)
  })
})

describe('the page’s counts and an order’s head (owb-ss-lm4b, LOOK MATCH; prototype rulesPage, planUse, oplanModal)', () => {
  it('the rules list counts the open orders chosen by hand and those that go the normal way; a structure names the open orders that follow it; an order answers its head and each line’s category', async () => {
    await closeAllRules()
    const counted = await newStructure('Made-up counted way')
    const show = await newStructure('Made-up counted show')
    const ruled = await anotherOrder()
    const hand = await anotherOrder()
    const none = await ok('sales', 'GET', '/production/structure-rules')
    expect(none).toMatchObject({ byHand: expect.any(Number), normalNow: expect.any(Number) })
    expect(none.normalNow).toBeGreaterThanOrEqual(2) // no rule: both new orders go the normal way
    await newRule({ partyId: T.party, category: 'JACKET', structureId: counted.id })
    const mid = await ok('sales', 'GET', '/production/structure-rules')
    expect(mid.normalNow).toBeLessThanOrEqual(none.normalNow - 2) // both follow the rule now
    expect(mid.byHand).toBe(none.byHand)
    await ok('sales', 'PUT', `/production/orders/${hand}/structure`, { structureId: show.id, why: 'A made-up count case.' })
    const after = await ok('sales', 'GET', '/production/structure-rules')
    expect(after).toMatchObject({ byHand: mid.byHand + 1, normalNow: mid.normalNow })
    // Each structure: the open orders a line of which follows it now (by a rule or by hand), on the list only.
    const rows = (await ok('manager', 'GET', '/production/order-structures')).structures as Json[]
    expect(rows.find((row) => row.id === show.id)!.openOrders).toEqual({ count: 1, orders: [{ id: hand, number: expect.stringMatching(/^T-SO-/) }] })
    expect(rows.find((row) => row.id === counted.id)!.openOrders.count).toBeGreaterThanOrEqual(1)
    expect((await ok('manager', 'GET', '/production/order-structures')).structures.every((row: Json) => row.closed || typeof row.openOrders?.count === 'number')).toBe(true)
    // The order's head and each line's category (the window reads the rules per category).
    const read = await ok('sales', 'GET', `/production/orders/${ruled}/structure`)
    expect(read.order).toMatchObject({ number: expect.stringMatching(/^T-SO-/), status: 'CONFIRMED', party: { id: T.party, name: expect.any(String) } })
    // owb-ss-lm4d: an order past Confirmed without a first print has started too (the part says "started before the rules").
    await setStatus(hand, 'IN_PRODUCTION')
    const inWork = await ok('sales', 'GET', `/production/orders/${hand}/structure`)
    expect(inWork).toMatchObject({ printed: false, started: true, may: { change: false } })
    for (const line of inWork.lines) expect(line).toMatchObject({ from: 'NORMAL', structure: null, kept: false, keptAs: null })
    expect(read.order.party.name.length).toBeGreaterThan(0)
    for (const line of read.lines) expect(line).toMatchObject({ category: 'JACKET', from: 'RULE', structure: { id: counted.id } })
    // owb-ss-lm4e (prototype oplanModal): the head names the order's subject (its request's, else the customer's reference: null or words),
    // and each line its garment picture — none without files.read (the app's one reading of a line's product picture, as Route of each line).
    expect(read.order).toHaveProperty('subject')
    expect(read.order.subject === null || typeof read.order.subject === 'string').toBe(true)
    for (const line of read.lines) expect(line.picture).toBeNull()
    const withFiles = await ok('filesReader', 'GET', `/production/orders/${ruled}/structure`)
    for (const line of withFiles.lines) expect(line.picture === null || (typeof line.picture.url === 'string' && typeof line.picture.expiresAt === 'string')).toBe(true)
    // The command answers carry the pictures too (added after the command: its stored answer never holds an address).
    expect((await ok('sales', 'PUT', `/production/orders/${ruled}/structure`, { structureId: null, why: 'A made-up picture case.' })).lines.every((line: Json) => line.picture === null)).toBe(true)
    expect((await ok('sales', 'DELETE', `/production/orders/${ruled}/structure`)).lines.every((line: Json) => 'picture' in line)).toBe(true)
    expect(JSON.stringify(read)).not.toMatch(/unitPrice|400\.000000/)
  })
})

describe('Changes (owb-ss-lm4c; prototype rulesPage: "Who changed a rule or a structure, and when.")', () => {
  it('one change per request, newest first, its facts named and who by name; a reader limited to another customer never sees a change naming P1; the designer and the floor have no route', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up history way')
    const p1 = await ok('member', 'POST', '/production/structure-rules', { partyId: T.party, category: 'GLOVES', structureId: structure.id }, 201)
    // Placed first: the rule for P1's gloves moves down — ONE change, "Rule added at place 1".
    const vest = await ok('member', 'POST', '/production/structure-rules', { partyId: null, category: 'VEST', structureId: structure.id, place: 1 }, 201)
    await ok('member', 'PUT', '/production/structure-rules/order', { ids: [p1.id, vest.id] })
    const listed = await ok('member', 'GET', '/production/structure-rules')
    await ok('member', 'PATCH', `/production/structure-rules/${vest.id}`, { version: listed.rules.find((row: Json) => row.id === vest.id).version, active: false })
    const orderId = await anotherOrder()
    await ok('member', 'PUT', `/production/orders/${orderId}/structure`, { structureId: structure.id, why: 'A made-up history case.' })

    const read = await ok('manager', 'GET', '/production/order-structures/changes')
    expect(read.changes).toHaveLength(6)
    expect(read.count).toBeGreaterThanOrEqual(6)
    expect(read.changes.map((change: Json) => change.kind)).toEqual(['ORDER_BY_HAND', 'RULE_OFF', 'RULE_MOVED', 'RULE_ADDED', 'RULE_ADDED', 'STRUCTURE_ADDED'])
    const [byHand, off, moved, addedVest, addedP1, added] = read.changes as [Json, Json, Json, Json, Json, Json]
    const person = { face: 'PERSON', name: 'Seed Member' }
    expect(byHand).toMatchObject({ who: person, order: { id: orderId, number: expect.stringMatching(/^T-SO-/) }, structure: { id: structure.id, name: structure.name }, when: null })
    expect(off).toMatchObject({ who: person, place: 2, when: { party: null, category: 'VEST' }, wasWhen: null, structure: { id: structure.id } })
    expect(moved).toMatchObject({ who: person, place: 1, when: { party: { id: T.party, name: expect.any(String) }, category: 'GLOVES' } })
    expect(moved.when.party.name.length).toBeGreaterThan(0)
    expect(addedVest).toMatchObject({ who: person, place: 1, when: { party: null, category: 'VEST' }, structure: { id: structure.id, name: structure.name } })
    expect(addedP1).toMatchObject({ place: 1, when: { party: { id: T.party }, category: 'GLOVES' } })
    expect(added).toMatchObject({ who: { face: 'PERSON' }, structure: { id: structure.id, name: structure.name }, place: null, when: null, order: null })
    expect(Date.parse(byHand.at)).toBeGreaterThanOrEqual(Date.parse(off.at))
    expect(JSON.stringify(read)).not.toMatch(/unitPrice|email/)

    // A change of a rule names it before and after.
    await ok('member', 'PATCH', `/production/structure-rules/${p1.id}`, { version: (await ok('member', 'GET', '/production/structure-rules')).rules.find((row: Json) => row.id === p1.id).version, category: 'SUIT' })
    const [changed] = (await ok('sales', 'GET', '/production/order-structures/changes')).changes as Json[]
    expect(changed).toMatchObject({ kind: 'RULE_CHANGED', place: 1, when: { party: { id: T.party }, category: 'SUIT' }, wasWhen: { party: { id: T.party }, category: 'GLOVES' } })

    // Sales limited to another customer: the rules of P1 and P1's order by hand are never counted nor named.
    const walled = await ok('salesP2', 'GET', '/production/order-structures/changes')
    expect(walled.changes.map((change: Json) => change.kind)).toEqual(expect.arrayContaining(['RULE_OFF', 'STRUCTURE_ADDED']))
    expect(walled.changes.map((change: Json) => change.kind)).not.toContain('ORDER_BY_HAND')
    expect(JSON.stringify(walled)).not.toContain(T.party)
    expect(JSON.stringify(walled)).not.toContain(orderId)
    expect(walled.count).toBeLessThan((await ok('manager', 'GET', '/production/order-structures/changes')).count)
    for (const session of ['designer', 'floor', 'teams']) expect((await call(session, 'GET', '/production/order-structures/changes')).statusCode, session).toBe(403)
  })
})

describe('at Confirm (6.4 a): the structures give the teams and the people', () => {
  it('a confirmed order takes the teams of its rule (givenBy RULE, one in charge) and the structure’s office people; a repeat changes nothing', async () => {
    await closeAllRules()
    const team = await newTeam(`T-${run}-C`)
    const structure = await newStructure('Made-up confirm way', [team], [auth.memberId])
    await newRule({ partyId: T.party, category: 'JACKET', structureId: structure.id })
    const orderId = await anotherOrder()
    await handler().handle(envelope('sales_order.created', { orderId, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] }), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(orderId)).toEqual([{ team, inCharge: true, share: null, givenBy: 'RULE', by: null }])
    // S5 N26: the history says the order went to the team by the rule (nobody did it by hand), for the order's customer.
    const track = () => admin(`SELECT act::text AS act, "teamId"::text AS team, "partyId"::text AS party, "byUserId"::text AS "byUser", "byWorkerId"::text AS "byWorker", "bundleId"::text AS basket, "sourceType" FROM "BasketTrack" WHERE "salesOrderId" = $1 ORDER BY at, id`, [orderId])
    expect(await track()).toEqual([{ act: 'TEAM_GIVEN', team, party: T.party, byUser: null, byWorker: null, basket: null, sourceType: 'OrderTeam' }])
    expect(await admin(`SELECT "userId"::text AS "user" FROM "RecordFollower" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND "userId" = $2`, [orderId, auth.memberId])).toEqual([{ user: auth.memberId }])
    // A repeat (or a late event) changes nothing.
    await handler().handle(envelope('sales_order.created', { orderId, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] }), { caller: systemCaller(), attempt: 2 })
    expect(await teamRows(orderId)).toHaveLength(1)
    expect(await track()).toHaveLength(1)
    const audit = await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.structuresAtConfirm'`, [orderId])
    expect(audit).toHaveLength(1)
    expect(audit[0]!.after).toMatchObject({ structures: [structure.id], mode: 'ONE' })
  })

  it('an order with teams given by hand is not touched; nor one printed', async () => {
    await closeAllRules()
    const team = await newTeam(`T-${run}-H`)
    const structure = await newStructure('Made-up untouched way', [team])
    await newRule({ partyId: T.party, category: 'JACKET', structureId: structure.id })
    const byHand = await anotherOrder()
    await ok('teams', 'PUT', `/production/orders/${byHand}/teams`, { version: 1, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }], why: 'Made-up reason' })
    await handler().handle(envelope('sales_order.created', { orderId: byHand, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] }), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(byHand)).toEqual([expect.objectContaining({ team: people.teamIds.a, givenBy: 'USER' })])
    // S5 N26: the history says a person gave it (the office user), with the why they gave; the rule wrote nothing.
    expect(await admin(`SELECT act::text AS act, "teamId"::text AS team, "byUserId" IS NOT NULL AS "byPerson", reason FROM "BasketTrack" WHERE "salesOrderId" = $1`, [byHand])).toEqual([{ act: 'TEAM_GIVEN', team: people.teamIds.a, byPerson: true, reason: 'Made-up reason' }])
    const printed = await anotherOrder()
    await printFirst(printed)
    await handler().handle(envelope('sales_order.created', { orderId: printed, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] }), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(printed)).toEqual([])
  })

  it('an order made waiting for a yes takes its teams when it moves PENDING_APPROVAL → CONFIRMED (no other move)', async () => {
    await closeAllRules()
    const team = await newTeam(`T-${run}-Y`)
    const structure = await newStructure('Made-up yes way', [team])
    await newRule({ partyId: T.party, category: null, structureId: structure.id })
    const orderId = await anotherOrder()
    await setStatus(orderId, 'PENDING_APPROVAL')
    await handler().handle(envelope('sales_order.created', { orderId, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] }), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(orderId)).toEqual([])
    await setStatus(orderId, 'CONFIRMED')
    await handler().handle(envelope('sales_order.status_changed', { orderId, number: 'T-SO', from: 'CONFIRMED', to: 'IN_PRODUCTION', by: 'system', partyId: T.party }), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(orderId)).toEqual([])
    await handler().handle(envelope('sales_order.status_changed', { orderId, number: 'T-SO', from: 'PENDING_APPROVAL', to: 'CONFIRMED', by: 'person', partyId: T.party }), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team, givenBy: 'RULE', inCharge: true })])
  })
})

describe('not started, the order follows the rules live (fix list item 12)', () => {
  it('a rule, a structure and the choice by hand re-plan the teams a rule gave; teams given by hand and a printed order are never touched', async () => {
    await closeAllRules()
    const first = await newTeam(`T-${run}-L1`)
    const second = await newTeam(`T-${run}-L2`)
    const one = await newStructure('Made-up live way', [first])
    const two = await newStructure('Made-up other live way', [second])
    const rule = await newRule({ partyId: T.party, category: 'JACKET', structureId: one.id })
    const orderId = await anotherOrder()
    const byHand = await anotherOrder()
    const printed = await anotherOrder()
    for (const id of [orderId, byHand, printed]) await handler().handle(envelope('sales_order.created', { orderId: id, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] }), { caller: systemCaller(), attempt: 1 })
    for (const id of [orderId, byHand, printed]) expect(await teamRows(id)).toEqual([{ team: first, inCharge: true, share: null, givenBy: 'RULE', by: null }])
    const read = await ok('teams', 'GET', `/production/orders/${byHand}/teams`)
    await ok('teams', 'PUT', `/production/orders/${byHand}/teams`, { version: read.version, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }] })
    await printFirst(printed)
    // The rule gives another structure: the order follows; the one given by hand and the printed one keep theirs.
    await ok('sales', 'PATCH', `/production/structure-rules/${rule.id}`, { version: rule.version, structureId: two.id })
    expect(await teamRows(orderId)).toEqual([{ team: second, inCharge: true, share: null, givenBy: 'RULE', by: null }])
    expect(await admin(`SELECT "endedById"::text AS by FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "teamId" = $2`, [orderId, first])).toEqual([{ by: (SESSIONS.sales as { readonly actorId: string }).actorId }])
    expect(await teamRows(byHand)).toEqual([expect.objectContaining({ team: people.teamIds.a, givenBy: 'USER' })])
    expect(await teamRows(printed)).toEqual([expect.objectContaining({ team: first, givenBy: 'RULE' })])
    // By hand for this order, then back to the rules.
    await ok('sales', 'PUT', `/production/orders/${orderId}/structure`, { structureId: one.id, why: 'A made-up show piece.' })
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team: first, inCharge: true, givenBy: 'RULE' })])
    await ok('sales', 'DELETE', `/production/orders/${orderId}/structure`)
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team: second, inCharge: true, givenBy: 'RULE' })])
    // The structure takes a second team (the first in charge): they work together; the row that stays is kept, its charge moves.
    await ok('manager', 'PATCH', `/production/order-structures/${two.id}`, { version: two.version, teamIds: [first, second] })
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team: first, inCharge: true, share: null }), expect.objectContaining({ team: second, inCharge: false, share: null })])
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "teamId" = $2`, [orderId, second])).toEqual([{ n: 2 }])
    // A change that gives nothing new writes nothing.
    const audits = async () => (await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "recordType" = 'SalesOrder' AND "recordId" = $1 AND action = 'production.replanOrderTeams'`, [orderId]))[0]!.n
    const before = await audits()
    expect(before).toBe(4)
    const now = await ok('sales', 'GET', '/production/structure-rules')
    await ok('sales', 'PATCH', `/production/structure-rules/${rule.id}`, { version: now.rules.find((row: Json) => row.id === rule.id).version, note: 'Made-up note.' })
    expect(await audits()).toBe(before)
    // The rule closes: no structure gives a team, the order has none; opened again, its teams come back (its last team came from a rule).
    await ok('sales', 'POST', `/production/structure-rules/${rule.id}/close`, {})
    expect(await teamRows(orderId)).toEqual([])
    await ok('sales', 'POST', `/production/structure-rules/${rule.id}/reopen`, {})
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team: first, inCharge: true, givenBy: 'RULE' }), expect.objectContaining({ team: second, inCharge: false, givenBy: 'RULE' })])
    expect(await teamRows(printed)).toEqual([expect.objectContaining({ team: first, givenBy: 'RULE' })])
  })
})

describe('at the first print (6.4 b): the order keeps each line’s structure', () => {
  it('one kept row per made line, from its rule, with its teams and people named; a rule change after it changes nothing; a replay adds nothing', async () => {
    await closeAllRules()
    const team = await newTeam(`T-${run}-K`)
    const structure = await newStructure('Made-up kept way', [team], [auth.memberId])
    const rule = await newRule({ partyId: T.party, category: 'JACKET', structureId: structure.id })
    const orderId = await anotherOrder()
    // The print command calls it inside its own command (print-start/start.ts), which writes the audit row; here a system command
    // of its own, which writes one too (a command without an audit row is refused: every write is audited).
    const keep = () =>
      command(systemCaller(), { name: 'test.keepStructures', input: { orderId } }, async (tools) => {
        const kept = await keepStructuresInCommand(tools.tx, { id: orderId, companyId: T.companyA, partyId: T.party, printId: await printOf(tools.tx, orderId) }, null, tools.now)
        tools.audit({ action: 'test.keepStructures', recordType: 'SalesOrder', recordId: orderId, companyId: T.companyA, after: { kept } })
        return kept
      })
    const first = (await keep()).result
    expect(first).toBeGreaterThan(0)
    const kept = await admin(`SELECT "keptFrom"::text AS "from", "structureId"::text AS structure, "ruleId"::text AS rule, snapshot FROM "OrderLineStructureKept" WHERE "salesOrderId" = $1`, [orderId])
    expect(kept).toHaveLength(first)
    expect(kept[0]).toMatchObject({ from: 'RULE', structure: structure.id, rule: rule.id })
    expect(kept[0]!.snapshot).toMatchObject({ teams: [{ id: team }], people: [{ id: auth.memberId }] })
    // owb-ss-lm4c (prototype planKeptHTML): the order's part reads what each line kept — the structure's name, the rule's when, the
    // teams (with today's picture) and the people — not today's structure.
    await ok('manager', 'PATCH', `/production/order-structures/${structure.id}`, { version: structure.version, name: `Renamed ${run}`, peopleUserIds: [] })
    const read = await ok('sales', 'GET', `/production/orders/${orderId}/structure`)
    const keptLine = (read.lines as Json[]).find((entry) => entry.kept)!
    expect(keptLine).toMatchObject({ structure: { id: structure.id, name: structure.name }, from: 'RULE', rule: { id: rule.id } })
    expect(keptLine.keptAs).toMatchObject({ name: structure.name, when: { party: { id: T.party, name: expect.any(String) }, category: 'JACKET' }, teams: [{ id: team, name: `Made-up team T-${run}-K`, picture: { kind: expect.any(String) } }], people: [{ id: auth.memberId, name: 'Seed Member' }] })
    expect(keptLine.keptAs.steps).toEqual([]) // owr-s3-fin1: a structure with the product's route keeps no steps (the part: "Route: as the product says")
    expect(JSON.stringify(read)).not.toMatch(/unitPrice|400\.000000/)
    // The rule closes after the print: the order keeps what it took, and keeping again adds nothing.
    await closeAllRules()
    expect((await keep()).result).toBe(0)
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderLineStructureKept" WHERE "salesOrderId" = $1 AND "ruleId" = $2`, [orderId, rule.id])).toEqual([{ n: first }])
  })
})

// ---- owr-s3-4 step 4 (R6 B6; design rules.js "1 · The route") and step 5 (G5, walk 122) ------------------------------------------
describe('owr-s3-4: a structure’s own route — the STRUCTURE / RULE levels of a line, kept at the first print; what a new rule does now', () => {
  /** Two open departments of company A (or the whole factory) that have a default operation (a step is worked with it). */
  const departmentsWithWork = async (): Promise<string[]> =>
    (
      await admin<{ id: string }>(
        `SELECT d.id FROM "Department" d WHERE d."tenantId" = $1 AND d.status = 'ACTIVE' AND (d."companyId" IS NULL OR d."companyId" = $2)
           AND EXISTS (SELECT 1 FROM "Operation" o WHERE o."tenantId" = d."tenantId" AND o."departmentId" = d.id AND o."departmentDefault") ORDER BY d.number LIMIT 2`,
        [T.tenant, T.companyA],
      )
    ).map((row) => row.id)
  const routeOf = async (orderId: string) => {
    const { lineRouteFacts } = await import('../../product/line-routes/facts')
    return database.withScope({ audience: 'office', tenantId: T.tenant, actorId: newId() }, (client) => lineRouteFacts(client, orderId))
  }

  it('the route is kept with the structure: As the product says by default, its own steps, refused in words', async () => {
    const plain = await newStructure('Made-up plain way')
    expect(plain.route).toEqual({ kind: 'PRODUCT', template: null, steps: [] })
    const departments = await departmentsWithWork()
    if (departments.length === 0) return
    const own = await ok('manager', 'POST', '/production/order-structures', { name: `Own route ${run}`, teamIds: [], peopleUserIds: [], route: { kind: 'OWN', steps: departments.map((departmentId, index) => ({ departmentId, minutes: index === 0 ? '12.5' : null })) } }, 201)
    expect(own.route).toMatchObject({ kind: 'OWN', template: null, steps: departments.map((departmentId, index) => ({ seq: index + 1, departmentId })) })
    expect(own.route.steps[0].minutes).toMatch(/^12\.5/)
    const audit = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'OrderStructure' AND "recordId" = $1`, [own.id])
    expect(audit[0]!.after.route).toMatchObject({ kind: 'OWN', steps: departments.map((departmentId) => ({ departmentId })) })
    // Back to the product's route: its steps go with it.
    const back = await ok('manager', 'PATCH', `/production/order-structures/${own.id}`, { version: own.version, route: { kind: 'PRODUCT' } })
    expect(back.route).toMatchObject({ kind: 'PRODUCT', steps: [] })
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderStructureStep" WHERE "structureId" = $1`, [own.id])).toEqual([{ n: 0 }])
    // A ready-made route that is not there, an unknown department: refused in words.
    expect(pathsOf(await no('manager', 'PATCH', `/production/order-structures/${own.id}`, { version: back.version, route: { kind: 'TEMPLATE', templateId: newId() } }, 409))).toContain('refusal/ROUTE_TEMPLATE')
    expect(pathsOf(await no('manager', 'PATCH', `/production/order-structures/${own.id}`, { version: back.version, route: { kind: 'OWN', steps: [{ departmentId: newId() }] } }, 409))).toContain('refusal/ROUTE_DEPARTMENT')
    // Sales reads the structures, never writes their route.
    expect((await call('sales', 'PATCH', `/production/order-structures/${own.id}`, { version: back.version, route: { kind: 'PRODUCT' } })).statusCode).toBe(403)
  })

  it('a line takes its structure’s route: RULE by a rule, STRUCTURE by hand; after the first print the kept steps, whatever the structure does', async () => {
    const departments = await departmentsWithWork()
    if (departments.length === 0) return
    await closeAllRules()
    const own = await ok('manager', 'POST', '/production/order-structures', { name: `Route lines ${run}`, teamIds: [], peopleUserIds: [], route: { kind: 'OWN', steps: departments.map((departmentId) => ({ departmentId })) } }, 201)
    await newRule({ partyId: T.party, category: 'JACKET', structureId: own.id })
    const orderId = await anotherOrder()
    const ruled = await routeOf(orderId)
    expect(ruled.length).toBeGreaterThan(0)
    for (const line of ruled) {
      if (line.facts.picked || line.facts.exception || (line.facts.customer && line.facts.customer.steps.length > 0)) continue
      expect(line.route).toMatchObject({ source: 'RULE', routeId: own.id })
      expect(line.route.steps.map((step) => step.departmentId)).toEqual(departments)
    }
    // Chosen by hand: the STRUCTURE level (above a customer's route).
    await ok('sales', 'PUT', `/production/orders/${orderId}/structure`, { structureId: own.id, why: 'A made-up route case.' })
    for (const line of await routeOf(orderId)) if (!line.facts.picked && !line.facts.exception) expect(line.route.source).toBe('STRUCTURE')
    // The first print keeps the route; a later change of the structure's route moves nothing printed.
    await command(systemCaller(), { name: 'test.keepStructures', input: { orderId } }, async (tools) => {
      const kept = await keepStructuresInCommand(tools.tx, { id: orderId, companyId: T.companyA, partyId: T.party, printId: await printOf(tools.tx, orderId) }, null, tools.now)
      tools.audit({ action: 'test.keepStructures', recordType: 'SalesOrder', recordId: orderId, companyId: T.companyA, after: { kept } })
      return kept
    })
    const [snapshot] = await admin<{ snapshot: Json }>(`SELECT snapshot FROM "OrderLineStructureKept" WHERE "salesOrderId" = $1 LIMIT 1`, [orderId])
    expect(snapshot!.snapshot.route).toMatchObject({ kind: 'OWN', steps: departments.map((departmentId, index) => ({ seq: index + 1, departmentId })) })
    const now = (await ok('manager', 'GET', '/production/order-structures')).structures.find((row: Json) => row.id === own.id)
    await ok('manager', 'PATCH', `/production/order-structures/${own.id}`, { version: now.version, route: { kind: 'OWN', steps: [{ departmentId: departments[0]! }] } })
    for (const line of await routeOf(orderId)) if (!line.facts.picked && !line.facts.exception) expect(line.route.steps.map((step) => step.departmentId)).toEqual(departments)
    // owr-s3-fin1 (finish audit row 7; prototype rules.js:85 planKeptHTML `snap.steps`): the order's part reads the steps each line KEPT, in
    // their order — not the structure's route of today.
    const part = await ok('sales', 'GET', `/production/orders/${orderId}/structure`)
    const keptLines = (part.lines as Json[]).filter((entry) => entry.kept)
    expect(keptLines.length).toBeGreaterThan(0)
    for (const line of keptLines) expect(line.keptAs.steps).toEqual(departments.map((departmentId) => ({ departmentId })))
  })

  it('G5: the new-rule window says what the rule does now — the open orders it takes, the ones whose structure changes; reads only', async () => {
    await closeAllRules()
    const before = await newStructure('Made-up before way')
    const next = await newStructure('Made-up next way')
    await newRule({ partyId: T.party, category: 'JACKET', structureId: before.id })
    // owr-s3-fin3: the window names the first 8 orders by number (preview.ts PREVIEW_SHOWN) and the file has made 14 before this one: its
    // number sorts first, so the check below never rests on where a random number falls.
    const orderId = await anotherOrder('T-SO-000000000000')
    const rulesBefore = await admin(`SELECT count(*)::int AS n FROM "OrderStructureRule" WHERE "closedAt" IS NULL`)
    // The same orders, another structure: a NEW rule would be refused (same orders), so try CHANGING the rule.
    const listed = await ok('sales', 'GET', '/production/structure-rules')
    const rule = (listed.rules as Json[]).find((row) => row.structure?.id === before.id || row.structureId === before.id)
    const changed = await ok('sales', 'GET', `/production/structure-rules/preview?ruleId=${rule?.id}&partyId=${T.party}&category=JACKET&structureId=${next.id}`)
    expect(changed.fits.orders.map((order: Json) => order.id)).toContain(orderId)
    expect(changed.fits.lines).toBeGreaterThanOrEqual(1)
    expect(changed.changes.find((line: Json) => line.orderId === orderId)).toMatchObject({ orderNumber: expect.stringMatching(/^T-SO-/), lineId: expect.any(String), label: expect.any(String), from: { structureId: before.id, name: before.name }, to: { structureId: next.id, name: next.name } })
    // A new rule for any customer's gloves takes no jacket order.
    const gloves = await ok('sales', 'GET', `/production/structure-rules/preview?category=GLOVES&structureId=${next.id}`)
    expect(gloves.fits.orders.map((order: Json) => order.id)).not.toContain(orderId)
    expect(gloves.place).toBeGreaterThanOrEqual(1)
    // Reads only: no rule written; the production manager (no rules right) and the floor have no answer.
    expect(await admin(`SELECT count(*)::int AS n FROM "OrderStructureRule" WHERE "closedAt" IS NULL`)).toEqual(rulesBefore)
    expect((await call('manager', 'GET', `/production/structure-rules/preview?structureId=${next.id}`)).statusCode).toBe(403)
    expect((await call('floor', 'GET', `/production/structure-rules/preview?structureId=${next.id}`)).statusCode).toBeGreaterThanOrEqual(401)
  })
})

// ---- owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the routes made on ONE product for ONE customer, read before the rules ----
describe('owr-s3-fin3: the customer routes read before the rules (finish audit row 21; prototype rules.js:130)', () => {
  it('a CUSTOMER route of a style’s current revision is named with its style, revision and customer; a reader limited to another customer never sees it; the designer and the floor have no route', async () => {
    // The style's current revision: its RELEASED one, else its newest DRAFT (as product/routes/sources.ts picks it).
    const [current] = await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status IN ('RELEASED', 'DRAFT') ORDER BY (status = 'RELEASED') DESC, revision DESC LIMIT 1`, [production.styleId])
    const [style] = await admin<{ code: string; name: string }>(`SELECT code, name FROM "Style" WHERE id = $1`, [production.styleId])
    const [customer] = await admin<{ name: string }>(`SELECT COALESCE("tradeName", "legalName") AS name FROM "Party" WHERE id = $1`, [T.party])
    const routeId = newId()
    const name = `Made-up for P1 ${run}`
    // P1's own route of the made-up jacket: test data written past the revision's freeze guard (as product/line-routes' test plants one).
    await planted(async () => {
      await db.admin.query(
        `INSERT INTO "StyleRoute" (id, "tenantId", "styleId", "revisionId", "companyId", name, kind, "partyId", seq, version, "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, (SELECT "companyId" FROM "Style" WHERE id = $3), $5, 'CUSTOMER', $6, 1, 1, now(), now())`,
        [routeId, T.tenant, production.styleId, current!.id, name, T.party],
      )
    })
    // Sales and the production manager read it (either right), with its style, its revision and the customer's short name.
    for (const session of ['sales', 'manager']) {
      const read = await ok(session, 'GET', '/production/order-structures/customer-routes')
      expect((read.routes as Json[]).find((route) => route.id === routeId), session).toEqual({ id: routeId, name, style: { id: production.styleId, code: style!.code, name: style!.name }, revisionId: current!.id, party: { id: T.party, name: customer!.name } })
    }
    // A reader limited to another customer (P2) never sees P1's route; the designer and the floor have no route (as the other reads).
    expect(((await ok('salesP2', 'GET', '/production/order-structures/customer-routes')).routes as Json[]).map((route) => route.id)).not.toContain(routeId)
    for (const session of ['designer', 'floor']) expect((await call(session, 'GET', '/production/order-structures/customer-routes')).statusCode, session).toBe(403)
  })
})

// ── gh-b-27 (glitch hunt 12-07): the office menu's Order structures and Teams numbers had no live change to read again on ──
/**
 * Every write of a structure or a rule writes production.order_structure_changed in its command (the outbox), and every order whose
 * teams the structures gave or changed (at Confirm, a re-plan) production.order_teams_changed by RULE. What each office person's live
 * screen receives of a structure hint (factory-domain events/live.ts liveViewFor, the SSE endpoint's own function): the pages' readers
 * (production.structures.manage or .rules); a rule naming a customer also its readers limited to that customer, never another's; a
 * structure, a move of the list and a rule of any customer name no customer, so only readers of every customer (the wall fails closed).
 */
describe('live: the order structures and the teams they give send their hints (gh-b-27)', () => {
  type Row = { id: string; type: string; version: number; context: string; tenantId: string; companyId: string | null; siteId: string | null; subject: string; correlationId: string; causationId: string | null; source: string; occurredAt: Date; payload: Json }
  const envelopeOf = (row: Row): EventEnvelope => ({ eventId: row.id, type: row.type, version: row.version, context: row.context, tenantId: row.tenantId, companyId: row.companyId, siteId: row.siteId, subject: row.subject, correlationId: row.correlationId, causationId: row.causationId, source: row.source, occurredAt: new Date(row.occurredAt).toISOString(), payload: row.payload })
  const person = (permissions: Permission[], parties: Grant['parties'] = 'all', companies: Grant['companies'] = 'all'): Actor => ({ audience: 'office', tenantId: T.tenant, grants: [{ permissions, companies, sites: 'all', parties }] })
  const sent = (row: Row, viewer: Actor) => liveViewFor(liveMessageFor(envelopeOf(row), EVENT_CATALOGUE.get(row.type, row.version))!, viewer, EVENT_CATALOGUE)
  const hintsOf = (type: string, subject: string) => admin<Row>(`SELECT * FROM "OutboxEvent" WHERE subject = $1 AND type = $2 ORDER BY "occurredAt", id`, [subject, type])
  const structureHints = (subject: string) => hintsOf('production.order_structure_changed', subject)
  const versionOf = async (ruleId: string): Promise<number> => (await ok('sales', 'GET', '/production/structure-rules')).rules.find((row: Json) => row.id === ruleId).version

  it('each write of a structure or a rule writes one hint; the pages’ readers get it, a customer’s rule its customer’s readers too, nobody else', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up hint way')
    await ok('manager', 'PATCH', `/production/order-structures/${structure.id}`, { version: structure.version, note: 'Made-up hint note.' })
    const rule = await newRule({ partyId: T.party, category: 'GLOVES', structureId: structure.id })
    const any = await newRule({ partyId: null, category: 'VEST', structureId: structure.id })
    await ok('sales', 'PATCH', `/production/structure-rules/${rule.id}`, { version: await versionOf(rule.id), note: 'Made-up rule note.' })
    // The rule for any customer at the top: the list moved (one hint for the whole list, on the company).
    const moves = (await structureHints(T.companyA)).length
    await ok('sales', 'PUT', '/production/structure-rules/order', { ids: [any.id, rule.id] })
    // The same order again moves nothing: no hint.
    await ok('sales', 'PUT', '/production/structure-rules/order', { ids: [any.id, rule.id] })
    await ok('sales', 'POST', `/production/structure-rules/${rule.id}/close`, {})
    await ok('sales', 'POST', `/production/structure-rules/${rule.id}/reopen`, {})
    await ok('manager', 'POST', `/production/order-structures/${structure.id}/close`, {})
    await ok('manager', 'POST', `/production/order-structures/${structure.id}/reopen`, {})

    const onStructure = await structureHints(structure.id)
    expect(onStructure.map((row) => [row.source, row.payload])).toEqual([
      ['production.createOrderStructure', { structureId: structure.id, ruleId: null, partyIds: [], change: 'CREATED' }],
      ['production.updateOrderStructure', { structureId: structure.id, ruleId: null, partyIds: [], change: 'CHANGED' }],
      ['production.closeOrderStructure', { structureId: structure.id, ruleId: null, partyIds: [], change: 'CLOSED' }],
      ['production.reopenOrderStructure', { structureId: structure.id, ruleId: null, partyIds: [], change: 'OPENED' }],
    ])
    const onRule = await structureHints(rule.id)
    expect(onRule.map((row) => [row.source, row.payload])).toEqual([
      ['production.createStructureRule', { structureId: structure.id, ruleId: rule.id, partyIds: [T.party], change: 'CREATED' }],
      ['production.updateStructureRule', { structureId: structure.id, ruleId: rule.id, partyIds: [T.party], change: 'CHANGED' }],
      ['production.closeStructureRule', { structureId: structure.id, ruleId: rule.id, partyIds: [T.party], change: 'CLOSED' }],
      ['production.reopenStructureRule', { structureId: structure.id, ruleId: rule.id, partyIds: [T.party], change: 'OPENED' }],
    ])
    expect((await structureHints(any.id)).map((row) => row.payload)).toEqual([{ structureId: structure.id, ruleId: any.id, partyIds: [], change: 'CREATED' }])
    const moved = (await structureHints(T.companyA)).slice(moves)
    expect(moved.map((row) => [row.source, row.payload])).toEqual([['production.orderStructureRules', { structureId: null, ruleId: null, partyIds: [], change: 'MOVED' }]])
    for (const row of [...onStructure, ...onRule, ...moved]) expect(row).toMatchObject({ version: 1, context: 'production', companyId: T.companyA })

    // The live wall: the pages' readers (either right) get every hint, with ids and the kind only.
    const [p1Rule] = onRule
    const [made] = onStructure
    for (const viewer of [person(['production.structures.manage']), person(['production.structures.rules'])]) {
      for (const row of [p1Rule!, made!, moved[0]!]) expect(sent(row, viewer), `${row.source} ${JSON.stringify(viewer.grants)}`).not.toBeNull()
    }
    expect(sent(p1Rule!, person(['production.structures.rules']))).toMatchObject({ type: 'production.order_structure_changed', fields: { structureId: structure.id, ruleId: rule.id, change: 'CREATED' } })
    expect(sent(p1Rule!, person(['production.structures.rules']))).not.toHaveProperty('partyIds')
    // A reader limited to P1 gets P1's rule; one limited to P2 never; a structure, a move and a rule of any customer reach neither.
    expect(sent(p1Rule!, person(['production.structures.rules'], [T.party]))).not.toBeNull()
    expect(sent(p1Rule!, person(['production.structures.rules'], [idOf('party:P2')]))).toBeNull()
    for (const row of [made!, moved[0]!, (await structureHints(any.id))[0]!]) {
      expect(sent(row, person(['production.structures.rules'], [T.party])), row.source).toBeNull()
      expect(sent(row, person(['production.structures.rules'], [idOf('party:P2')])), row.source).toBeNull()
    }
    // Another company's reader, a person with neither right (the Teams page's), and a tablet: nothing.
    expect(sent(p1Rule!, person(['production.structures.manage', 'production.structures.rules'], 'all', [T.companyB]))).toBeNull()
    expect(sent(p1Rule!, person(['orders.view', 'workorders.view', 'production.teams.assign']))).toBeNull()
    expect(sent(p1Rule!, { audience: 'floor', tenantId: T.tenant, siteId: T.siteA1, grants: [{ permissions: ['floor.work', 'production.structures.rules'], companies: 'all', sites: 'all', parties: 'all' }] })).toBeNull()
  })

  it('a rule moved from P1 to any customer names no customer: only readers of every customer are told', async () => {
    await closeAllRules()
    const structure = await newStructure('Made-up widened way')
    const rule = await newRule({ partyId: T.party, category: 'SUIT', structureId: structure.id })
    await ok('sales', 'PATCH', `/production/structure-rules/${rule.id}`, { version: await versionOf(rule.id), partyId: null })
    const [, widened] = await structureHints(rule.id)
    expect(widened!.payload).toEqual({ structureId: structure.id, ruleId: rule.id, partyIds: [], change: 'CHANGED' })
    expect(sent(widened!, person(['production.structures.rules']))).not.toBeNull()
    expect(sent(widened!, person(['production.structures.rules'], [T.party]))).toBeNull()
  })

  it('the teams the structures give: at Confirm, and each re-plan that changes them, one hint by RULE; nothing given, no hint', async () => {
    await closeAllRules()
    const first = await newTeam(`T-${run}-G1`)
    const second = await newTeam(`T-${run}-G2`)
    const one = await newStructure('Made-up hint teams way', [first])
    const two = await newStructure('Made-up other hint teams way', [second])
    const rule = await newRule({ partyId: T.party, category: 'JACKET', structureId: one.id })
    const orderId = await anotherOrder()
    const teamHints = () => hintsOf('production.order_teams_changed', orderId)
    const created = () => envelope('sales_order.created', { orderId, number: 'T-SO', quoteId: null, versionId: null, partyId: T.party, depositRequestIds: [] })
    await handler().handle(created(), { caller: systemCaller(), attempt: 1 })
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team: first, givenBy: 'RULE' })])
    const [atConfirm] = await teamHints()
    expect(atConfirm).toMatchObject({ source: 'production.structuresAtConfirm', companyId: T.companyA, payload: { salesOrderId: orderId, partyId: T.party, givenBy: 'RULE' } })
    expect(sent(atConfirm!, person(['workorders.view'], [T.party]))?.fields).toEqual({ salesOrderId: orderId, givenBy: 'RULE' })
    expect(sent(atConfirm!, person(['workorders.view'], [idOf('party:P2')]))).toBeNull()
    // A repeat gives nothing: no hint.
    await handler().handle(created(), { caller: systemCaller(), attempt: 2 })
    expect(await teamHints()).toHaveLength(1)
    // The rule gives another structure: the order follows, one hint (the rule's own change is the structure hint).
    await ok('sales', 'PATCH', `/production/structure-rules/${rule.id}`, { version: await versionOf(rule.id), structureId: two.id })
    expect(await teamRows(orderId)).toEqual([expect.objectContaining({ team: second, givenBy: 'RULE' })])
    expect((await teamHints()).map((row) => [row.source, row.payload.givenBy])).toEqual([['production.structuresAtConfirm', 'RULE'], ['production.updateStructureRule', 'RULE']])
    // A change that gives nothing new: no hint for the order.
    await ok('sales', 'PATCH', `/production/structure-rules/${rule.id}`, { version: await versionOf(rule.id), note: 'Made-up note.' })
    expect(await teamHints()).toHaveLength(2)
    // By hand: one more, USER; then the structures no longer touch it (no hint).
    const read = await ok('teams', 'GET', `/production/orders/${orderId}/teams`)
    await ok('teams', 'PUT', `/production/orders/${orderId}/teams`, { version: read.version, rows: [{ teamId: people.teamIds.a, inCharge: true, basketShare: null }] })
    await ok('manager', 'PATCH', `/production/order-structures/${two.id}`, { version: two.version, teamIds: [first, second] })
    expect((await teamHints()).map((row) => row.payload.givenBy)).toEqual(['RULE', 'RULE', 'USER'])
  })
})
// ── end gh-b-27 ──
