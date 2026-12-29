import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedInstructions } from '../../../../../packages/factory-db/seed/instructions'
import { seed as seedPlant } from '../../../../../packages/factory-db/seed/plant'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { fixedClock } from '@nexus/factory-domain/core/time'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { runSmvTakeEffect } from './minutes/take-effect'
// This file fixes its clock on a night of its own, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * A product's day is the day of its company. Company A works in Pakistan, company B in Italy, and it is half past one in the night of 1 December in
 * Karachi while Italy still writes 30 November: a version of A's product begins, a time takes effect, a project is late and a month is over on A's own
 * day; a product of every company keeps Italy's. Made-up data. Run with `node scripts/factory/run-pg-tests.mjs modules/product/company-day`.
 */

vi.setConfig({ testTimeout: 60_000 })

const NS = 'product-day'
const NIGHT = '2026-11-30T20:30:00.000Z'
const idOf = (key: string): string => seedUuid(NS, key)
const T = idOf('tenant')
const [A, B] = [idOf('company:A'), idOf('company:B')]
/** A product of company A, and one of every company. */
const [mine, everybodys] = [idOf('product:style:JKT-01'), idOf('production:style:JKT-02')]
const draft = idOf('product:revision:JKT-01:1')

type Json = Record<string, any>
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let serial = 0
const run = randomBytes(4).toString('hex')
const PERMISSIONS = ['product.routing.view', 'product.styles.view', 'product.styles.manage', 'product.bom.view', 'product.bom.manage', 'product.bom.release', 'product.changes.view', 'product.changes.manage', 'projects.view', 'threads.read'] as Permission[]
const ENGINEER: SessionContext = { audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: PERMISSIONS, companies: 'all', sites: 'all', parties: 'all' }] }
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await db.admin.query(sql, values)).rows as Row[]
/** What the seeds lack, written by the owner with the triggers off (only in this throwaway database). */
async function fixture(sql: string, values: unknown[] = []): Promise<void> {
  await db.admin.query('BEGIN')
  await db.admin.query('SET LOCAL session_replication_role = replica')
  await db.admin.query(sql, values)
  await db.admin.query('COMMIT')
}
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: method === 'GET' ? {} : { 'idempotency-key': `day-${run}-${++serial}` }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const daysOf = (styleId: string) =>
  admin(`SELECT revision, status::text AS status, to_char("effectiveFrom", 'YYYY-MM-DD') AS "from", to_char("effectiveTo", 'YYYY-MM-DD') AS "to" FROM "StyleRevision" WHERE "styleId" = $1 ORDER BY revision`, [styleId])
const versionOf = async (revisionId: string): Promise<number> => (await admin<{ version: number }>('SELECT version FROM "StyleRevision" WHERE id = $1', [revisionId]))[0]!.version
/** A copy of a product's version in use, put into use. */
async function nextVersion(styleId: string): Promise<void> {
  const [released] = await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [styleId])
  await ok('POST', `/product/styles/${styleId}/revisions/${released!.id}/copy`, {}, 201)
  const [copy] = await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'DRAFT'`, [styleId])
  await ok('POST', `/product/styles/${styleId}/revisions/${copy!.id}/release`, { version: await versionOf(copy!.id) })
}

beforeAll(async () => {
  db = await migratedDatabase('product_day')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const seed of [seedCore, seedInstructions, seedPlant]) await seed({ db: database, namespace: NS })
  await fixture(`UPDATE "Company" SET timezone = 'Asia/Karachi' WHERE id = $1`, [A])
  await fixture(`UPDATE "Style" SET "companyId" = CASE WHEN id = $1 THEN $3::uuid END WHERE id IN ($1, $2)`, [mine, everybodys, A])
  app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET }, { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator(() => ENGINEER) })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NIGHT), shouldAdvanceTime: true })
}, 600_000)

afterAll(async () => {
  vi.useRealTimers()
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

it("puts a version into use on the day of the product's company; planned for the day before, it is refused", async () => {
  await admin(`UPDATE "StyleRevision" SET "effectiveFrom" = '2026-11-30' WHERE id = $1`, [draft])
  const late = await call('POST', `/product/styles/${mine}/revisions/${draft}/release`, { version: await versionOf(draft) })
  expect([late.statusCode, late.json().error.message]).toEqual([409, expect.stringContaining('2026-11-30')])
  await admin(`UPDATE "StyleRevision" SET "effectiveFrom" = NULL WHERE id = $1`, [draft])
  await ok('POST', `/product/styles/${mine}/revisions/${draft}/release`, { version: await versionOf(draft) })
  expect(await daysOf(mine)).toEqual([{ revision: 1, status: 'RELEASED', from: '2026-12-01', to: null }])
  expect((await ok('GET', `/product/styles/${mine}/routing/effectivity`)).effectivity).toMatchObject({ today: '2026-12-01', inEffect: { revision: 1 } })
})

it('a product of every company keeps the day of Italy, and ends the version before on it', async () => {
  await nextVersion(everybodys)
  expect(await daysOf(everybodys)).toEqual([
    { revision: 1, status: 'OBSOLETE', from: '2026-11-10', to: '2026-11-30' },
    { revision: 2, status: 'RELEASED', from: '2026-11-30', to: null },
  ])
})

it("takes an approved time into use when its day begins at the operation's company", async () => {
  const [one, two] = await admin<{ id: string }>(`SELECT id FROM "Operation" WHERE "tenantId" = $1 AND status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM "OperationTimeVersion" v WHERE v."operationId" = "Operation".id) ORDER BY id LIMIT 2`, [T])
  await fixture(`UPDATE "Operation" SET "companyId" = CASE WHEN id = $1 THEN $3::uuid END WHERE id IN ($1, $2)`, [one!.id, two!.id, A])
  for (const operation of [one!, two!])
    await fixture(
      `INSERT INTO "OperationTimeVersion" (id, "tenantId", "operationId", number, "basicMinutes", "personalPct", "fatiguePct", "delayPct", "standardMinutes", source, status, "effectiveFrom", reason, "proposedById", "decidedById", "decidedAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 1, 7, 0, 0, 0, 7, 'ESTIMATE', 'APPROVED', '2026-12-01', 'Made up', $4, $5, $6, $6, $6)`,
      [newId(), T, operation.id, newId(), newId(), '2026-11-29T09:00:00.000Z'],
    )
  const minutes = async () => (await admin<{ minutes: string }>('SELECT "standardMinutes"::float8::text AS minutes FROM "Operation" WHERE id = ANY($1::uuid[]) ORDER BY id', [[one!.id, two!.id]])).map((row) => row.minutes === '7')
  const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never
  expect(await runSmvTakeEffect({ database, log, clock: fixedClock(NIGHT) })).toMatchObject({ failed: 0 })
  expect(await minutes()).toEqual([true, false])
  // One at a time: those behind the first are reached too.
  await runSmvTakeEffect({ database, log, clock: fixedClock('2026-12-01T00:30:00.000Z'), page: 1 })
  expect(await minutes()).toEqual([true, true])
})

it("counts what was put into use this month, and what was asked on a day, on each company's own calendar", async () => {
  const [revision] = await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = 1`, [mine])
  // The same moment, 1 December in Karachi and 30 November in Italy; and one in the morning before.
  for (const [companyId, number, at] of [
    [A, 'SEED-CO-1', '2026-11-30T19:30:00.000Z'],
    [B, 'SEED-CO-2', '2026-11-30T19:30:00.000Z'],
    [A, 'SEED-CO-3', '2026-11-30T09:00:00.000Z'],
  ] as const)
    await fixture(
      `INSERT INTO "ChangeOrder" (id, "tenantId", "companyId", number, "styleId", "fromRevisionId", title, reason, "authorId", status, "releasedAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 'Seed', 'Made up', $7, 'RELEASED', $8, $8, $8)`,
      [newId(), T, companyId, number, mine, revision!.id, newId(), at],
    )
  const numbers = async (query: string) => ((await ok('GET', `/product/change-orders?${query}`)).rows as Json[]).map((row) => row.number).sort()
  // In Italy it is November still, so both of B's and none of A's older ones count; A's month began half an hour before.
  expect(await numbers('tile=RELEASED_THIS_MONTH')).toEqual(['SEED-CO-1', 'SEED-CO-2'])
  expect(await numbers(`f=${encodeURIComponent('raised:today')}`)).toEqual(['SEED-CO-1', 'SEED-CO-2'])
})

it("a project is late when its day is over at its company", async () => {
  for (const [companyId, number] of [
    [A, 'SEED-PRJ-A'],
    [B, 'SEED-PRJ-B'],
  ] as const)
    await fixture(`INSERT INTO "Project" (id, "tenantId", "companyId", number, name, "leadId", "targetDate", "createdAt", "updatedAt", "createdById") VALUES ($1, $2, $3, $4, 'Seed', $5, '2026-11-30', '2026-11-01', '2026-11-01', $5)`, [newId(), T, companyId, number, ENGINEER.actorId])
  const listed = async (query: string) => ((await ok('GET', `/projects?view=ACTIVE&${query}`)).rows as Json[]).map((row) => [row.number, row.target.days]).sort()
  expect((await listed('')).map(([number]) => number)).toEqual(['SEED-PRJ-A', 'SEED-PRJ-B'])
  expect((await listed('target=OVERDUE')).map(([number]) => number)).toEqual(['SEED-PRJ-A'])
})
