import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { systemContext } from '../../platform/outbox/system'
import { countAfterOrder, countsAgain } from './after-confirm'
// This file fixes its clock on a day of the seeds' story, so it runs the seeds as written (seed-calendar).
await vi.hoisted(async () => (await import('@nexus/factory-db/testing')).seedsAsWritten())

/**
 * "What to buy counts after each Confirm" and "you want 20 always" on the local stack: a throwaway PostgreSQL 17 database from the
 * migrations, the seeds up to production, the app's real routes, and the worker's handler called as the worker calls it. Every name and
 * number is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/planning/after-confirm`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'after-confirm'
const idOf = (key: string) => seedUuid(NS, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), protector: idOf('product:item:protector'), leather: idOf('product:item:leather'), leatherBLK: idOf('product:item-colour:leather:BLK') }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, SessionContext> = { buyer: office(['planning.view', 'planning.items.manage', 'purchasing.view']), viewer: office(['planning.view']) }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
async function call(session: string, method: 'GET' | 'PUT', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': `after-${run}-${++keys}` }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}

const system = () => callerFor(database, systemContext(A.tenant, `test-after-${newId()}`))
let orderId = ''
const confirmedNow = () => ({ eventId: newId(), type: 'sales_order.status_changed', occurredAt: new Date().toISOString(), payload: { orderId, from: 'PENDING_APPROVAL', to: 'CONFIRMED' } })
const runs = async () => admin<{ trigger: string; status: string }>(`SELECT trigger::text AS trigger, status::text AS status FROM "PlanningRun" WHERE "siteId" = $1 ORDER BY "startedAt", id`, [A.siteA1])
const planEveryMorning = async (time: string | null) => {
  const { id } = (await admin<{ id: string }>(`INSERT INTO "PlanningSettings" (id, "tenantId", "companyId", "siteId", "scheduledRunTime") VALUES ($1, $2, $3, $1, $4) ON CONFLICT (id) DO UPDATE SET "scheduledRunTime" = EXCLUDED."scheduledRunTime" RETURNING id`, [A.siteA1, A.tenant, A.companyA, time]))[0]!
  expect(id).toBe(A.siteA1)
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-13T09:00:00.000Z'), shouldAdvanceTime: true })
  db = await migratedDatabase('after_confirm')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduction({ db: database, namespace: NS })
  await seedNumbering({ db: database, namespace: NS })
  orderId = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [A.tenant]))[0]!.id
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
  vi.useRealTimers()
}, 60_000)

describe('which news counts again', () => {
  const event = (type: string, payload: unknown) => countsAgain({ type, payload })
  it('an order confirmed, taken back or cancelled; not one that only moves on', () => {
    const order = newId()
    expect(event('sales_order.created', { orderId: order })).toEqual({ orderId: order, confirmed: true })
    expect(event('sales_order.status_changed', { orderId: order, from: 'PENDING_APPROVAL', to: 'CONFIRMED' })).toEqual({ orderId: order, confirmed: true })
    expect(event('sales_order.status_changed', { orderId: order, from: 'CONFIRMED', to: 'CANCELLED' })).toEqual({ orderId: order, confirmed: false })
    expect(event('sales_order.status_changed', { orderId: order, from: 'CONFIRMED', to: 'IN_PRODUCTION' })).toBeNull()
    expect(event('sales_order.status_changed', { orderId: 'x' })).toBeNull()
  })
})

describe('the plan after a Confirm', () => {
  it('counts only where the plan runs every morning by itself', async () => {
    // The seeds' story holds a run already.
    const before = await runs()
    await planEveryMorning(null)
    expect(await countAfterOrder(system(), confirmedNow())).toEqual({ ran: 0, counted: 0 })
    expect(await runs()).toEqual(before)
  })

  it('counts once for a burst, once for a repeated job, and again for an order confirmed later', async () => {
    const before = (await runs()).length
    await planEveryMorning('05:00')
    const [first, second] = [confirmedNow(), confirmedNow()]
    vi.setSystemTime(new Date(Date.now() + 20_000))
    expect(await countAfterOrder(system(), first)).toEqual({ ran: 1, counted: 0 })
    expect(await countAfterOrder(system(), second)).toEqual({ ran: 0, counted: 1 })
    expect(await countAfterOrder(system(), first)).toEqual({ ran: 0, counted: 1 })
    expect((await runs()).slice(before)).toEqual([{ trigger: 'ORDER', status: 'DONE' }])
    vi.setSystemTime(new Date(Date.now() + 60_000))
    const third = confirmedNow()
    vi.setSystemTime(new Date(Date.now() + 20_000))
    expect(await countAfterOrder(system(), third)).toEqual({ ran: 1, counted: 0 })
    expect(await runs()).toHaveLength(before + 2)
  })

  it('an order taken back before the count changes nothing', async () => {
    const before = (await runs()).length
    vi.setSystemTime(new Date(Date.now() + 60_000))
    // The news says "cancelled", the order is still confirmed (it came back): nothing to count.
    expect(await countAfterOrder(system(), { ...confirmedNow(), payload: { orderId, from: 'CONFIRMED', to: 'CANCELLED' } })).toEqual({ ran: 0, counted: 0 })
    expect(await countAfterOrder(system(), { ...confirmedNow(), payload: { orderId: newId(), from: 'PENDING_APPROVAL', to: 'CONFIRMED' } })).toEqual({ ran: 0, counted: 0 })
    expect((await runs()).length).toBe(before)
  })
})

describe('"you want 20 always"', () => {
  const url = '/planning/always'
  const read = (itemId = A.protector, session = 'buyer') => call(session, 'GET', `${url}?siteId=${A.siteA1}&itemId=${itemId}`)
  const set = (over: Json, status = 200, session = 'buyer') => call(session, 'PUT', url, { siteId: A.siteA1, itemId: A.protector, itemColourId: null, always: '20', ...over }, status)
  const stored = async () => admin(`SELECT method::text AS method, "minStock"::text AS min, "maxStock"::text AS max, "itemColourId" AS colour FROM "ItemPlanning" WHERE "siteId" = $1 AND "itemId" = $2 ORDER BY "itemColourId" NULLS FIRST`, [A.siteA1, A.protector])

  it('one press writes the rule the plan reads, a second changes it, "none" ends it', async () => {
    expect(await read()).toMatchObject({ item: { id: A.protector, baseUom: 'PCS' }, may: true, numbers: [] })
    expect((await set({})).numbers).toEqual([{ colour: null, always: '20', upTo: '40' }])
    expect(await stored()).toEqual([{ method: 'MIN_MAX', min: '20.0000', max: '40.0000', colour: null }])
    expect((await set({ always: '30', upTo: '90' })).numbers).toEqual([{ colour: null, always: '30', upTo: '90' }])
    expect((await set({ always: null })).numbers).toEqual([{ colour: null, always: null, upTo: null }])
    expect(await stored()).toEqual([{ method: 'ORDERS', min: null, max: null, colour: null }])
  })

  it('a colour has its own number', async () => {
    const answer = await call('buyer', 'PUT', url, { siteId: A.siteA1, itemId: A.leather, itemColourId: A.leatherBLK, always: '50' })
    expect(answer.numbers).toEqual([{ colour: expect.objectContaining({ id: A.leatherBLK }), always: '50', upTo: '100' }])
  })

  it('REFUSED: a viewer changes nothing, no number, an "up to" that is not more, a material that is not there', async () => {
    expect((await read(A.protector, 'viewer')).may).toBe(false)
    await set({}, 403, 'viewer')
    await set({ always: '0' }, 400)
    await set({ always: '20', upTo: '20' }, 400)
    await set({ itemId: newId() }, 404)
  })
})
