import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { materialMemo, type SiteKey } from './material-memo'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedCalendar } from '../../../../../../packages/factory-db/seed/calendar'
import { seed as seedPeople } from '../../../../../../packages/factory-db/seed/people'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
// ---- this file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar)
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * gh-s4-speed-material-memo (speed sweep S1c) — the floor's material flags read the site's live plan from a per-site memo
 * (./material-memo.ts, ./world.ts floorMaterialFlags) through the app's real routes on a throwaway PostgreSQL 17 database from the
 * migrations (row-level security real): the seeds' plant A1 twice, in two namespaces (two tenants and companies whose sites have
 * the same id shape, `site:A1`), v1 in force (SEED-WO-0001 sewn on line L1 on the 17th). The clock is fixed at Tuesday
 * 17 Nov 2026 09:00 UTC. Every name and number is made up. Run with `node scripts/factory/run-pg-tests.mjs dispatch/material-memo`.
 */

const NOW = new Date('2026-11-17T09:00:00.000Z')
const DAY = '2026-11-17'
const world = (namespace: string) => {
  const idOf = (key: string) => seedUuid(namespace, key)
  return {
    namespace,
    tenant: idOf('tenant'),
    company: idOf('company:A'),
    site: idOf('site:A1'),
    line: idOf('site:A1:line:L1'),
    station: idOf('site:A1:station:SEW-01'),
    operator: idOf('worker:A1:operator'),
    lead: idOf('worker:A1:lead'),
    tablet: newId(),
  }
}
const A = world('s1c-memo-a')
const B = world('s1c-memo-b')
const keyOf = (plant: typeof A): SiteKey => ({ tenantId: plant.tenant, companyId: plant.company, siteId: plant.site })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const OFFICE: Permission[] = ['production.dispatch.view', 'production.dispatch.manage', 'workorders.view']
const FLOOR_LEAD: Permission[] = ['floor.work', 'floor.lead', 'production.dispatch.view', 'production.dispatch.manage', 'production.dispatch.handover']
const all = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const floor = (plant: typeof A, actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'floor', tenantId: plant.tenant, actorId, siteId: plant.site, deviceId: plant.tablet, grants: [{ permissions, companies: [plant.company], sites: [plant.site], parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  supervisor: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [all(OFFICE)] },
  planner: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [all(['planning.view', 'planning.run', 'planning.firm'])] },
  operator: floor(A, A.operator, ['floor.work']),
  teamLeader: floor(A, A.lead, FLOOR_LEAD),
  operatorB: floor(B, B.operator, ['floor.work']),
}

type Json = Record<string, any>
const run = randomBytes(4).toString('hex')
let keys = 0
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await db.admin.query(sql, values)).rows as Row[]
async function call(session: string, method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'POST' ? { 'idempotency-key': `memo-${run}-${++keys}` } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: response.statusCode, body: response.json() }
}
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const answer = await call(session, method, url, payload)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}
/** An answer without what is each read's own: its instant (`asOf`) and, on a refusal, its request id. */
const timeless = (answer: unknown): unknown => JSON.parse(JSON.stringify(answer, (key, value: unknown) => (key === 'asOf' || key === 'requestId' ? undefined : value)))
const station = (session = 'operator') => ok(session, 'GET', '/production/dispatch/station')

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  db = await migratedDatabase('dispatch_memo')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  for (const plant of [A, B]) {
    await seedCore({ db: database, namespace: plant.namespace })
    await seedCalendar({ db: database, namespace: plant.namespace })
    await seedSchedule({ db: database, namespace: plant.namespace })
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'Sewing tablet 1', 'TABLET', 'ACTIVE', now())`, [plant.tablet, plant.tenant, plant.company, plant.site, plant.station])
  }
  await seedPeople({ db: database, namespace: A.namespace })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
  vi.useRealTimers()
}, 60_000)

describe('the floor material memo (gh-s4-speed-material-memo, speed sweep S1c)', () => {
  it('keeps one plan per tenant, company and site: two companies whose sites have the same id shape never share one', async () => {
    materialMemo.drop(keyOf(A))
    materialMemo.drop(keyOf(B))
    const first = await station('operator')
    expect(first.entries[0]).toMatchObject({ workOrder: { number: 'SEED-WO-0001' }, material: expect.objectContaining({ state: expect.any(String) }) })
    expect(materialMemo.holds(keyOf(A))).toBe(true)
    expect(materialMemo.holds(keyOf(B))).toBe(false)
    // B's tablet reads its own plan: its flags are its own work order's (A's plan would know none of B's work orders).
    const held = await station('operatorB')
    expect(materialMemo.holds(keyOf(B))).toBe(true)
    materialMemo.drop(keyOf(B))
    expect(timeless(await station('operatorB'))).toEqual(timeless(held))
    expect(held.entries[0].workOrder.id).not.toBe(first.entries[0].workOrder.id)
    expect(held.entries[0].material).toEqual(first.entries[0].material)
  })

  it('answers exactly as a fresh read, for the operator and the team leader (station, My work, the one poll, the line)', async () => {
    await admin(`DELETE FROM "DispatchAssignment" WHERE "tenantId" = $1`, [A.tenant])
    await ok('supervisor', 'POST', '/production/dispatch/assignments', { date: DAY, workerId: A.operator, stationId: A.station }, 201)
    const urls = ['/production/dispatch/station', '/production/dispatch/mine', '/production/dispatch/mywork', `/production/dispatch/floor/line?lineId=${A.line}`]
    let flagged = 0
    for (const session of ['operator', 'teamLeader']) {
      for (const url of urls) {
        materialMemo.drop(keyOf(A))
        const fresh = await call(session, 'GET', url)
        const memo = await call(session, 'GET', url)
        expect([memo.status, timeless(memo.body)], `${session} ${url}`).toEqual([fresh.status, timeless(fresh.body)])
        flagged += JSON.stringify(fresh.body).includes('"material":{') ? 1 : 0
      }
    }
    // The answers carry flags (a list with none would prove nothing).
    expect(flagged).toBeGreaterThanOrEqual(5)
  })

  it('a plan event of the site drops its plan at once — a run, a line made firm, made planned again — and only that site', async () => {
    await station('operator')
    await station('operatorB')
    await ok('planner', 'POST', '/planning/runs', { siteId: A.site }, 201)
    expect(materialMemo.holds(keyOf(A))).toBe(false)
    expect(materialMemo.holds(keyOf(B))).toBe(true)
    const latest = await ok('planner', 'GET', `/planning/runs/latest?siteId=${A.site}`)
    const line = (latest.lines as Json[]).find((entry) => entry.firm === null && Number(entry.suggestedQuantity) > 0)
    expect(line, 'a line of the run to make firm').toBeDefined()
    await station('operator')
    expect(materialMemo.holds(keyOf(A))).toBe(true)
    const firmed = await ok('planner', 'POST', `/planning/requirements/${line!.id}/firm`, { version: line!.version, quantity: '1', date: '2026-12-21' })
    expect(materialMemo.holds(keyOf(A))).toBe(false)
    await station('operator')
    expect(materialMemo.holds(keyOf(A))).toBe(true)
    await ok('planner', 'POST', `/planning/requirements/${line!.id}/unfirm`, { version: firmed.line.version })
    expect(materialMemo.holds(keyOf(A))).toBe(false)
    expect(materialMemo.holds(keyOf(B))).toBe(true)
  })
})
