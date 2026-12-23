import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { GRAIN_PERMISSIONS } from '@nexus/factory-domain/auth/grains/grains'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { FACT_NAMES, type FactName } from './facts'

/**
 * GET /sales/orders/:orderId/first-look says exactly what the nine questions say that it stands for, for every order of every seed and for people with very
 * different rights: the same answer, or the same refusal. So nothing reaches somebody here that they could not ask for (a price, another customer, another
 * company), and nothing is missing. Run with `node scripts/factory/run-pg-tests.mjs first-look`.
 */
type Json = Record<string, unknown>
const SEED_DIR = fileURLToPath(new URL('../../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'first-look-a'
const ROUTE: Readonly<Record<FactName, (id: string) => string>> = {
  deliverTo: (id) => `/sales/orders/${id}/deliver-to`,
  links: (id) => `/sales/orders/${id}/links`,
  depth: (id) => `/sales/orders/${id}/depth`,
  source: (id) => `/sales/inquiries/source?salesOrderId=${id}`,
  floorAsks: (id) => `/sales/orders/${id}/floor-asks`,
  paymentNotices: (id) => `/sales/orders/${id}/payment-notices`,
  told: (id) => `/sales/orders/${id}/told/changes`,
  paperMail: (id) => `/email/paper-mail/SalesOrder/${id}`,
  labelsOwed: (id) => `/production/serials/owed?orderId=${id}`,
}
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let orders: { id: string; number: string | null; partyId: string; companyId: string }[]

const TENANT = seedUuid(NS, 'tenant')
const NOBODY = newId()
const PAID = 7_654_321
const ASKED = 9_871_234
const grant = (permissions: readonly Permission[], scope: Partial<Grant> = {}): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all', ...scope })
const person = (...grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: TENANT, actorId: newId(), grants })
const SESSIONS: Record<string, SessionContext> = {}

const get = async (session: string, url: string) => {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
  return { status: response.statusCode, body: response.json() as Json }
}
/** The clock inside an answer moves between two questions. */
const still = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, inner) => (key === 'asOf' ? 'now' : (inner as unknown))))

beforeAll(async () => {
  db = await migratedDatabase('first_look')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  orders = (await db.admin.query(`SELECT id, number, "partyId", "companyId" FROM "SalesOrder" WHERE "tenantId" = $1 ORDER BY number`, [TENANT])).rows as typeof orders
  const [first] = orders
  // The two amounts among the nine facts, so the comparison meets prices that some may read: a customer's "I paid", and the price an inquiry asked for.
  for (const order of orders.slice(0, 2))
    await db.admin.query(
      `INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", amount, currency, "paidOn", method, note, state, version, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, 'EUR', DATE '2026-11-20', 'Bank transfer', 'Made-up: paid', 'OPEN', 1, now(), now())`,
      [newId(), TENANT, order.companyId, order.partyId, order.id, PAID],
    )
  // A customer's inquiry that became one of its orders straight, without a quote between: a copy of a seed's, with a price of its own.
  const inquiry = newId()
  await db.admin.query(
    `INSERT INTO "Inquiry" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $2::text, 'number', 'MADE-UP-INQ-1', 'customerSeq', 9001, 'status', 'NEW', 'quoteId', NULL, 'closedAt', NULL, 'closedById', NULL, 'assigneeId', NULL, 'targetUnitPrice', $3::text))).*
     FROM "Inquiry" i WHERE i."tenantId" = $1 AND i.status = 'QUOTED' LIMIT 1`,
    [TENANT, inquiry, String(ASKED)],
  )
  const { rowCount } = await db.admin.query(
    `UPDATE "Inquiry" i SET status = 'ORDERED', "salesOrderId" = o.id, "closedAt" = now(), "closedById" = i."createdById" FROM "SalesOrder" o
     WHERE i.id = $1 AND o.id = (SELECT id FROM "SalesOrder" x WHERE x."partyId" = i."partyId" AND x."companyId" = i."companyId" AND x."quoteVersionId" IS NULL LIMIT 1)`,
    [inquiry],
  )
  expect(rowCount).toBe(1)
  const [here] = orders.map((order) => order.companyId)
  const office: Permission[] = ['orders.view', 'orders.manage', 'sales.inquiries.view', 'threads.read', 'workorders.view', 'invoices.view', 'planning.promise.view', 'compliance.certificates.view', 'quality.complaints.view', 'sales.returns.view', 'quality.garments.release', 'print.labels']
  SESSIONS.everything = person(grant([...office, 'money.price']))
  SESSIONS.noPrices = person(grant(office))
  SESSIONS.sales = person(grant(['orders.view', 'threads.read']))
  SESSIONS.oneCustomer = person(grant([...office, 'money.price'], { parties: [first!.partyId] }))
  SESSIONS.anotherCompany = person(grant([...office, 'money.price'], { companies: [newId()] }))
  SESSIONS.inquiriesElsewhere = person(grant(['orders.view']), grant(['sales.inquiries.view'], { companies: [newId()] }), grant(['threads.read'], { companies: [here!] }))
  SESSIONS.designer = person(grant(['orders.view.own', 'threads.read']))
  SESSIONS.production = person(grant(['workorders.view', 'production.serials']))
  SESSIONS.nothing = { audience: 'office', tenantId: TENANT, actorId: NOBODY, grants: [grant(['files.read'])] }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, webOrigin: 'http://localhost:3200', rateLimit: { max: 1_000_000, timeWindowMs: 60_000 } },
    { database, authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'] ?? '')] ?? null), routesRoot: fileURLToPath(new URL('../../..', import.meta.url)) },
  )
}, 300_000)
afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

describe('an order’s first look', () => {
  it('the people of this test have rights that exist (a wrong name would be refused everywhere and prove nothing)', () => {
    const known = new Set<string>([...FACTORY_PERMISSIONS.all.map((one) => one.name), ...GRAIN_PERMISSIONS])
    const used = Object.values(SESSIONS).flatMap((session) => ('grants' in session ? session.grants.flatMap((one) => [...one.permissions]) : []))
    expect(used.filter((name) => !known.has(name))).toEqual([])
  })

  it('every fact is its own route’s answer or its own route’s refusal, for every order and every kind of person', async () => {
    const seen: Record<string, number> = {}
    for (const session of Object.keys(SESSIONS)) {
      for (const order of orders) {
        const look = await get(session, `/sales/orders/${order.id}/first-look`)
        const alone = new Map<FactName, { status: number; body: Json }>()
        for (const name of FACT_NAMES) alone.set(name, await get(session, ROUTE[name](order.id)))
        const itself = await get(session, `/sales/orders/${order.id}`)
        if (itself.status !== 200) {
          // Who does not read the order gets no look at it either: refused as a whole, as the order's links are.
          expect(look.status, `${session} ${order.number}`).toBe(alone.get('links')!.status)
          expect(FACT_NAMES.filter((name) => name in look.body)).toEqual([])
          seen[`${session} whole ${look.status}`] = (seen[`${session} whole ${look.status}`] ?? 0) + 1
          continue
        }
        expect(look.status, `${session} ${order.number}`).toBe(200)
        expect(Object.keys(look.body).sort()).toEqual([...FACT_NAMES].sort())
        for (const [amount, name] of [[PAID, 'paid'], [ASKED, 'asked']] as const) if (JSON.stringify(look.body).includes(String(amount))) seen[`${session} says ${name}`] = (seen[`${session} says ${name}`] ?? 0) + 1
        for (const name of FACT_NAMES) {
          const own = alone.get(name)!
          const here = look.body[name] as { value?: unknown; refused?: { status: number; code: string } }
          const at = `${name} of ${order.number} for ${session}`
          if (own.status === 200) expect(still(here), at).toEqual({ value: still(own.body) })
          else expect(here, at).toEqual({ refused: { status: own.status, code: (own.body.error as Json).code } })
          seen[`${session} ${name} ${own.status}`] = (seen[`${session} ${name} ${own.status}`] ?? 0) + 1
        }
      }
    }
    // The comparison met what it is for: answers and refusals, by the person's rights and by the order.
    for (const name of FACT_NAMES) expect(seen[`everything ${name} 200`], name).toBe(orders.length)
    expect(seen['sales source 403']).toBe(orders.length)
    expect(seen['oneCustomer deliverTo 200']).toBeGreaterThan(0)
    expect(seen['oneCustomer whole 404']).toBeGreaterThan(0)
    expect(seen['anotherCompany whole 404']).toBe(orders.length)
    expect([seen['designer whole 404'], seen['production whole 403'], seen['nothing whole 403']]).toEqual([orders.length, orders.length, orders.length])
    // An amount is said to who may read prices, and to nobody else.
    expect(Object.keys(seen).filter((key) => key.includes(' says ')).sort()).toEqual(['everything says asked', 'everything says paid', 'oneCustomer says asked', 'oneCustomer says paid'])
  }, 240_000)

  it('an order that is not there, and nobody signed in', async () => {
    const none = await get('sales', `/sales/orders/${newId()}/first-look`)
    expect([403, 404]).toContain(none.status)
    expect((await app.inject({ method: 'GET', url: `/sales/orders/${orders[0]!.id}/first-look` })).statusCode).toBe(401)
  })

  it('a look of which nothing is answered stands in the security log', async () => {
    await get('nothing', `/sales/orders/${orders[0]!.id}/first-look`)
    const rows = (await db.admin.query(`SELECT details FROM "SecurityEvent" WHERE "tenantId" = $1 AND kind = 'PERMISSION_DENIED' AND "actorId" = $2`, [TENANT, NOBODY])).rows as { details: Json }[]
    expect(rows.map((row) => row.details.route)).toContain('GET /sales/orders/:orderId/first-look')
  })
})
