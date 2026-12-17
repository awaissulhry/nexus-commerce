import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedAndon } from '../seed/andon'
import { seed as seedPeople, type PeopleSeed } from '../seed/people'
import type { ProductionSeed } from '../seed/production'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * S5 N26 (owner round 2026-12-17; session-5 plan.md § 4; the lead's conditions) — BasketTrack, who had which basket, on a database
 * built from the migrations and seeded, through the real login and the scoped client. Plant A1 of company A: SEED-WO-0001 with its
 * steps and bundles 1-2, the operator and the team leader, the cutting tablet (seed/production.ts), the employees (seed/people.ts).
 *   - append-only     UPDATE, DELETE and TRUNCATE refused for every login, the owner included (…_baskets_track_guards); no runtime
 *                     role holds an UPDATE or DELETE grant (permission denied before the trigger)
 *   - who reads       the office inserts and reads; the floor inserts at its own site and never reads one back (SELECT: permission
 *                     denied; another site: row-level security); the partner session neither inserts nor reads (no grant)
 *   - the guard       a team act names its order and team and no basket or person; a basket act its work order; an employee only
 *                     beside their worker; done by one; an end only on an ending act and never itself; a known source; words of
 *                     1 to 500; the work order's company and customer; steps of that work order; a team act's order's customer
 * The refusals are check_violation (SQLSTATE 23514; a grant "permission denied", a wall "row-level security"); their messages are read
 * through raw SQL. Every name is made up. Not run in the build (Owner rule: checks at the end).
 * Run with `node scripts/factory/run-pg-tests.mjs packages/factory-db baskets-track`.
 */

const NS = 's5-n26-baskets-track'
const DENIED = /permission denied/
const WALL = /row-level security/
const APPEND_ONLY = (op: string): RegExp => new RegExp(`append-only: ${op} on "BasketTrack" is refused`)

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let production: ProductionSeed
let people: PeopleSeed
let partyA = ''

const key = (name: string): string => seedUuid(NS, name)
const companyA = key('company:A')
const siteA = key('site:A1')
const siteB = key('site:B1')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const floorAt = (siteId: string): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: production.leadId, siteId })
const partner = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: randomUUID(), partyId: partyA })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)
const insert = (scope: FactoryScope, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "BasketTrack" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"BasketTrack", $1::jsonb)`, JSON.stringify(row))
}

/** A GIVEN row of bundle 1 at cut, to the operator, by the office person; `changes` override any column. */
const given = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  companyId: companyA,
  siteId: siteA,
  partyId: partyA,
  salesOrderId: production.salesOrderId,
  workOrderId: production.workOrderId,
  bundleId: production.bundleIds[0],
  act: 'GIVEN',
  operationId: production.operationIds.cut,
  workerId: production.operatorId,
  byUserId: a.actorId,
  sourceType: 'DispatchAssignment',
  sourceId: randomUUID(),
  groupId: randomUUID(),
  ...changes,
})

beforeAll(async () => {
  db = await migratedDatabase('basketstrack')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  production = (await seedAndon({ db: factory, namespace: NS })).production
  people = await seedPeople({ db: factory, namespace: NS })
  partyA = String((await admin('SELECT "partyId"::text AS party FROM "WorkOrder" WHERE id = $1', [production.workOrderId]))[0]!.party)
  expect(partyA, 'WO-0001 is made for one customer (seed/production.ts)').toMatch(/^[0-9a-f-]{36}$/)
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('who writes and reads it', () => {
  it('the office inserts a row and reads it back', async () => {
    const row = given()
    expect(await insert(office(), row)).toBe(1)
    expect(await as(office(), (client) => client.basketTrack.count({ where: { id: row.id as string } }))).toBe(1)
  })

  it('the floor inserts at its own site (createMany: no RETURNING) and never reads one back', async () => {
    const id = randomUUID()
    await as(floorAt(siteA), (client) =>
      client.basketTrack.createMany({
        data: [{ id, companyId: companyA, siteId: siteA, partyId: partyA, workOrderId: production.workOrderId, bundleId: production.bundleIds[0], act: 'HELP_TAKEN', workerId: production.leadId, byWorkerId: production.leadId, deviceId: production.deviceId, sourceType: 'DispatchAssignment', sourceId: randomUUID(), groupId: randomUUID() }],
      }),
    )
    expect(await admin('SELECT act::text AS act FROM "BasketTrack" WHERE id = $1', [id])).toEqual([{ act: 'HELP_TAKEN' }])
    expect(await refusalOf(as(floorAt(siteA), (client) => client.basketTrack.findMany({ where: { id } })))).toMatch(DENIED)
  })

  it("the floor's insert at another site: refused by the wall", async () => {
    expect(await refusalOf(insert(floorAt(siteB), given({ byUserId: null, byWorkerId: production.leadId })))).toMatch(WALL)
  })

  it('the partner session neither inserts nor reads (no grant)', async () => {
    expect(await refusalOf(insert(partner(), given()))).toMatch(DENIED)
    expect(await refusalOf(as(partner(), (client) => client.basketTrack.findMany({ take: 1 })))).toMatch(DENIED)
  })
})

describe('append-only: never changed, never removed', () => {
  it('no runtime role may UPDATE or DELETE (no grant), the floor neither', async () => {
    const row = given()
    await insert(office(), row)
    for (const scope of [office(), floorAt(siteA)]) {
      expect(await refusalOf(run(scope, `UPDATE "BasketTrack" SET reason = 'changed' WHERE id = $1::uuid`, row.id))).toMatch(DENIED)
      expect(await refusalOf(run(scope, 'DELETE FROM "BasketTrack" WHERE id = $1::uuid', row.id))).toMatch(DENIED)
    }
  })

  it('the owner too: UPDATE, DELETE and TRUNCATE refused by the triggers', async () => {
    const row = given()
    await insert(office(), row)
    expect(await refusalOf(admin(`UPDATE "BasketTrack" SET reason = 'changed' WHERE id = $1`, [row.id]))).toMatch(APPEND_ONLY('UPDATE'))
    expect(await refusalOf(admin('DELETE FROM "BasketTrack" WHERE id = $1', [row.id]))).toMatch(APPEND_ONLY('DELETE'))
    expect(await refusalOf(admin('TRUNCATE "BasketTrack"'))).toMatch(APPEND_ONLY('TRUNCATE'))
    expect(await admin('SELECT reason FROM "BasketTrack" WHERE id = $1', [row.id])).toEqual([{ reason: null }])
  })

  it('a take back is a NEW row naming the give it ends', async () => {
    const give = given()
    await insert(office(), give)
    const back = given({ act: 'TAKEN_BACK', workerId: null, fromWorkerId: production.operatorId, endsId: give.id })
    expect(await insert(office(), back)).toBe(1)
    expect(await admin('SELECT "endsId"::text AS ends FROM "BasketTrack" WHERE id = $1', [back.id])).toEqual([{ ends: give.id }])
  })
})

describe('the guard (factory_basket_track_check)', () => {
  const refused = async (row: Record<string, unknown>, words: RegExp) => expect(await refusalOf(insert(office(), row))).toMatch(words)

  it('a team act names its order and team, never a work order, a basket or a person', async () => {
    const team = { act: 'TEAM_GIVEN', workOrderId: null, bundleId: null, operationId: null, workerId: null, teamId: randomUUID(), sourceType: 'OrderTeam' }
    expect(await insert(office(), given(team))).toBe(1)
    await refused(given({ ...team, salesOrderId: null }), /names its order and its team/)
    await refused(given({ ...team, teamId: null }), /names its order and its team/)
    await refused(given({ ...team, workerId: production.operatorId }), /names its order and its team/)
    await refused(given({ ...team, workOrderId: production.workOrderId }), /names its order and its team/)
    await refused(given({ ...team, partyId: randomUUID() }), /filed under its order's customer|_fkey|foreign key/)
  })

  it('a basket act names its work order', async () => {
    await refused(given({ workOrderId: null, bundleId: null }), /names its work order/)
  })

  it('an employee only beside their worker; done by one', async () => {
    await refused(given({ workerId: null, employeeId: people.employeeIds.e1 }), /employee only beside their worker/)
    await refused(given({ byWorkerId: production.leadId }), /done by one/)
  })

  it('an end only on an ending act, never the row itself', async () => {
    const give = given()
    await insert(office(), give)
    await refused(given({ endsId: give.id }), /ends an earlier row only when its act ends something/)
    const id = randomUUID()
    await refused(given({ id, act: 'TAKEN_BACK', endsId: id }), /ends an earlier row only when|_fkey|foreign key/)
  })

  it('a known source; words of 1 to 500 or none', async () => {
    await refused(given({ sourceType: 'Somewhere' }), /names its source/)
    await refused(given({ reason: '   ' }), /words of 1 to 500/)
    await refused(given({ reason: 'x'.repeat(501) }), /words of 1 to 500/)
    expect(await insert(office(), given({ reason: 'x'.repeat(500) }))).toBe(1)
  })

  it("filed under its work order's company and customer; steps of its work order", async () => {
    await refused(given({ partyId: null }), /filed under its work order's company and customer/)
    await refused(given({ partyId: randomUUID() }), /filed under its work order's company and customer/)
    await refused(given({ operationId: randomUUID() }), /names steps of its work order/)
    await refused(given({ toOperationId: randomUUID(), act: 'MOVED' }), /names steps of its work order/)
  })

  it('the basket of its work order (the reference holds the pair)', async () => {
    await refused(given({ bundleId: randomUUID() }), /_fkey|foreign key/)
  })
})
