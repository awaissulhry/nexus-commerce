import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedPortalSales } from '../../../../../packages/factory-db/seed/portal-sales'
import { seed as seedProduct } from '../../../../../packages/factory-db/seed/product'
import { seed as seedShipping } from '../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { shellNavCounts, type NavCounts } from './nav-counts'
import { officePricesNotEqualCount } from './prices-not-equal'
import { waitingCount } from '../../modules/sales/incoming/incoming' // owr-s2-9b: the Incoming page's count (its route is gone)

/**
 * owr-b-4 (order workflow, the rest; R2 § 3 C1–C2, coverage O1): GET /shell/nav-counts — the office menu's numbers — through the app's
 * real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real), on the
 * factory-db seeds up to the customer portal (tenant A: SEED-SO-0001/-0002/-0003 of customer P1, SEED-SO-0002 made from SEED-RQ-0002,
 * SEED-RQ-0001 a SENT request of no order) and a second tenant B of the core seed only (no order, no request). The Factory designer
 * FOLLOWS SEED-SO-0001 and SEED-RQ-0002 (planted, the database's rules off) and is on nothing else. Every name is made up. Written,
 * not run in the build (Owner rule: checks at the end). Run with `node scripts/factory/run-pg-tests.mjs platform/shell`.
 *
 *   NC-1  one rule: each key says what its page's own read shows by default — Orders = the sheet's "all", Incoming = its
 *         waiting-count, Teams = the board's "No team yet", Order structures = the rules' "Never used", Ready to ship = its
 *         orders, Our warehouses = its "At our warehouse" rows; Prices = S4's count (absent while the stub stands)
 *   NC-2  the order wall (#2209): the designer counts only the orders she is on — and gets no other key
 *   NC-3  a role without a page's right gets no key (each right alone gives its own keys only; no right, no key)
 *   NC-4  a person limited to another customer counts none of P1's; a site the reader does not reach gives no Teams key
 *   NC-5  tenant B never counts tenant A
 *   NC-6  Finance › Prices: only with pricelists.view AND money.price; an unknown count (undefined) is no key
 *   NC-7  floor, partner and link sessions 403; no session 401
 */

vi.setConfig({ testTimeout: 120_000 })

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-b4-nav-counts'
const NS_B = 'owr-b4-nav-counts-b'
const idOf = (key: string): string => seedUuid(NS, key)
const T = { tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), siteB1: idOf('site:B1'), party: idOf('party:P1') }
const TB = { tenant: seedUuid(NS_B, 'tenant') }
const OTHER_CUSTOMER = newId()

const PEOPLE = { owner: newId(), designer: newId(), designerOnNothing: newId(), sales: newId() }
const permissionsOf = (role: string): Permission[] => [...templateOf(role)!.permissions] as Permission[]
const grant = (permissions: readonly Permission[] | readonly string[], scope: Partial<Omit<Grant, 'permissions'>> = {}): Grant => ({ permissions: [...permissions] as Permission[], companies: 'all', sites: 'all', parties: 'all', ...scope })
const office = (actorId: string, grants: Grant[], companyId: string | null = T.companyA): SessionContext => ({ audience: 'office', tenantId: T.tenant, actorId, ...(companyId ? { companyId } : {}), grants })

const SESSIONS: Record<string, SessionContext> = {
  owner: office(PEOPLE.owner, [grant(permissionsOf('owner'))]),
  // No screen company and two companies reached: Order structures asks for one company (no key).
  ownerNoCompany: office(PEOPLE.owner, [grant(permissionsOf('owner'))], null),
  designer: office(PEOPLE.designer, [grant(permissionsOf('designer'))]),
  designerOnNothing: office(PEOPLE.designerOnNothing, [grant(permissionsOf('designer'))]),
  // Every page's right, but only over another customer (the brand wall inside the office).
  otherCustomer: office(PEOPLE.sales, [grant(['orders.view', 'sales.inquiries.view', 'workorders.view', 'shipping.view', 'production.structures.rules'], { parties: [OTHER_CUSTOMER] })]),
  // Production's right at plant B1 only.
  plantB1: office(newId(), [grant(['workorders.view'], { sites: [T.siteB1] })]),
  ordersOnly: office(newId(), [grant(['orders.view'])]),
  inquiriesOnly: office(newId(), [grant(['sales.inquiries.view'])]),
  workOnly: office(newId(), [grant(['workorders.view'])]),
  rulesOnly: office(newId(), [grant(['production.structures.rules'])]),
  shippingOnly: office(newId(), [grant(['shipping.view'])]),
  priceListsOnly: office(newId(), [grant(['pricelists.view'])]),
  priceGrainOnly: office(newId(), [grant(['money.price'])]),
  prices: office(newId(), [grant(['pricelists.view', 'money.price'])]),
  // The owner as signed in: its template's permissions AND its grains (`money.<grain>`, grains.ts grainPermission; the owner
  // template holds every grain). `owner` above carries the permissions only, so no money.price.
  ownerWithGrains: office(PEOPLE.owner, [grant([...permissionsOf('owner'), ...templateOf('owner')!.grains.map(grainPermission)])]),
  nothing: office(newId(), [grant(['home.view'])]),
  ownerB: { audience: 'office', tenantId: TB.tenant, actorId: newId(), grants: [grant(permissionsOf('owner'))] },
  floor: { audience: 'floor', tenantId: T.tenant, actorId: newId(), siteId: T.siteA1, deviceId: newId(), grants: [grant(permissionsOf('floor_supervisor'), { companies: [T.companyA], sites: [T.siteA1] })] },
  partner: { audience: 'partner', tenantId: T.tenant, actorId: newId(), partyId: T.party, grants: [grant(['portal.view'])] },
  link: { audience: 'link', tenantId: T.tenant, linkId: newId(), partyId: T.party, record: { type: 'Shipment', id: newId() }, grants: [] },
}

type Json = Record<string, any>
const run = randomBytes(4).toString('hex')
let serial = 0
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const call = (session: string | null, url: string) => app.inject({ method: 'GET', url, headers: session ? { 'x-test-session': session } : {} })
async function ok(session: string, url: string): Promise<Json> {
  const response = await call(session, url)
  expect(response.statusCode, `${session} ${url}: ${response.body.slice(0, 300)}`).toBe(200)
  return response.json()
}
async function post(session: string, url: string, payload: unknown): Promise<Json> {
  const response = await app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-test-session': session, 'idempotency-key': `owr-b4-${run}-${++serial}` } })
  expect(response.statusCode, `${session} POST ${url}: ${response.body.slice(0, 300)}`).toBe(201)
  return response.json()
}
const counts = async (session: string, siteId?: string): Promise<NavCounts> => ok(session, `/shell/nav-counts${siteId ? `?siteId=${siteId}` : ''}`) as Promise<NavCounts>
const callerOf = (session: string) => callerFor(database, { ...(SESSIONS[session] as Extract<SessionContext, { audience: 'office' }>), requestId: newId() })

/** What each page's OWN read shows by default, for this reader (the numbers the menu must say). A new number in the menu has its page here. */
const pages: Record<Exclude<keyof NavCounts, 'pricesNotEqual'>, (session: string, siteId?: string) => Promise<number | null>> = {
  orders: async (session: string) => {
    const sheet = await ok(session, '/sales/orders/sheet?limit=100')
    expect(sheet.nextCursor, 'the whole sheet in one page').toBeNull()
    return (sheet.rows as Json[]).length
  },
  // A reader of the orders meets a card for each sent order, then one row for the requests and one for the changes that wait, each with its
  // number (web: sales/inquiries/sent-orders); who reads no orders meets the list of all that waits.
  incoming: async (session: string) => {
    const waits = async (kind: string) => (await ok(session, `/sales/incoming?tile=TO_ANSWER&kind=${kind}&limit=1`)).counts.TO_ANSWER as number | null
    const others = [await waits('REQUEST'), await waits('CHANGE_REQUEST')]
    const sheet = await call(session, '/sales/orders/sheet?life=incoming&limit=100')
    const sent = sheet.statusCode === 200 ? (sheet.json().rows as Json[]).filter((row) => row.life === 'SENT').length : null
    return sent === null && others.every((number) => number === null) ? null : [sent, ...others].reduce<number>((sum, number) => sum + (number ?? 0), 0)
  },
  teams: async (session: string, siteId?: string) => {
    const board = await ok(session, `/production/teams/board?siteId=${siteId}`)
    expect(board.columns[0].team, 'the first column is "No team yet"').toBeNull()
    return (board.columns[0].orders as Json[]).length
  },
  orderStructures: async (session: string) => (await ok(session, '/production/structure-rules')).neverUsed as number,
  readyToShip: async (session: string) => {
    const ready = await ok(session, '/shipping/ready?limit=200')
    expect(ready.nextCursor ?? null, 'every ready order in one page').toBeNull()
    return (ready.orders as Json[]).length
  },
  ourWarehouses: async (session: string) => ((await ok(session, '/shipping/our-warehouses')).warehouses as Json[]).reduce((sum, warehouse) => sum + (warehouse.atWarehouse as Json[]).length, 0),
}

/** Rows written with the database's rules off (replica): what the reads read. */
async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await db.admin.query(row.sql, row.values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

const seeded = { so1: '', rq2: '', gloves: '' }

beforeAll(async () => {
  db = await migratedDatabase('owr_b4_nav_counts')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await seedCore({ db: database, namespace: NS })
  await seedProduct({ db: database, namespace: NS })
  await seedPortalSales({ db: database, namespace: NS })
  // Work, releases and shipments: garments that wait for their parcel.
  await seedShipping({ db: database, namespace: NS })
  // Tenant B: the core seed only — two companies, two plants, no order, no request, no shipment.
  await seedCore({ db: database, namespace: NS_B })
  seeded.so1 = (await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [T.tenant])).id
  seeded.rq2 = (await one<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND number = 'SEED-RQ-0002'`, [T.tenant])).id
  await planted([
    ...Object.entries(PEOPLE).map(([key, userId]) => ({
      sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`,
      values: [userId, T.tenant, `nc.${key}.${run}@example.com`, `Made-up ${key}`],
    })),
    // An order that waits for the office's yes: a card of Incoming.
    { sql: `UPDATE "SalesOrder" SET status = 'PENDING_APPROVAL' WHERE id = (SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND status = 'CONFIRMED' AND number <> 'SEED-SO-0001' ORDER BY number LIMIT 1)`, values: [T.tenant] },
    // The designer is on SEED-SO-0001 (its follow) and on SEED-SO-0002 (a muted follow of the request it came from).
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, values: [newId(), T.tenant, seeded.so1, PEOPLE.designer] },
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, muted) VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'MENTIONED', true)`, values: [newId(), T.tenant, seeded.rq2, PEOPLE.designer] },
  ])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  // One "Never used" rule of company A, made as the app makes it: P1 · gloves, then P1 · anything placed ABOVE it (it takes all of
  // the gloves rule's orders).
  const structure = await post('owner', '/production/order-structures', { name: `Made-up order way ${run}`, teamIds: [], peopleUserIds: [] })
  seeded.gloves = (await post('owner', '/production/structure-rules', { partyId: T.party, category: 'GLOVES', structureId: structure.id })).id
  await post('owner', '/production/structure-rules', { partyId: T.party, category: null, structureId: structure.id, place: 1 })
}, 900_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('NC-1: each number is what its page shows by default (one rule)', () => {
  it('the owner on company A: Orders, Incoming, Teams, Order structures, Ready to ship, Our warehouses — each equal to its page', async () => {
    const answer = await counts('owner', T.siteA1)
    for (const [key, page] of Object.entries(pages)) expect(answer[key as keyof typeof pages], key).toBe(await page('owner', T.siteA1))
    // A sent request, an order that waits for the office's yes, a request by mail or phone: all are there.
    expect(answer.incoming).toBeGreaterThan((await waitingCount(callerOf('owner'))).count!)
    // The seeds' orders are counted (the sheet's "all": SEED-RQ-0001 Sent + the orders not withdrawn); the planted rule is "Never used".
    expect(answer.orders).toBeGreaterThan(0)
    expect(answer.orderStructures).toBe(1)
    expect((await ok('owner', '/production/structure-rules')).rules.find((rule: Json) => rule.id === seeded.gloves)).toMatchObject({ dead: true })
  })

  it('garments released on a line that was closed short ship no more: neither the menu nor its page has them', async () => {
    const [cell] = await admin<{ orderId: string; lineIds: string[] }>(
      `SELECT l."orderId", array_agg(DISTINCT l.id::text) AS "lineIds" FROM "QualityRelease" q JOIN "WorkOrderSize" c ON c.id = q."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" WHERE q."tenantId" = $1 GROUP BY l."orderId" ORDER BY 1`,
      [T.tenant],
    )
    expect(cell, 'the seeds release garments').toBeDefined()
    // Three more garments released than any shipment took: the order waits for a parcel.
    const release = newId()
    await planted([{ sql: `INSERT INTO "QualityRelease" SELECT (jsonb_populate_record(NULL::"QualityRelease", to_jsonb(q) || jsonb_build_object('id', $2::uuid, 'number', NULL, 'bundleId', NULL, 'quantity', 300))).* FROM "QualityRelease" q JOIN "WorkOrderSize" c ON c.id = q."workOrderSizeId" WHERE c."salesOrderLineId" = $1::uuid LIMIT 1`, values: [cell!.lineIds[0], release] }, { sql: `UPDATE "SalesOrder" SET status = 'IN_PRODUCTION' WHERE id = $1`, values: [cell!.orderId] }])
    const before = (await counts('owner', T.siteA1)).readyToShip!
    expect(before).toBeGreaterThan(0)
    expect(before).toBe(await pages.readyToShip('owner'))
    await planted([{ sql: `UPDATE "SalesOrderLine" SET "closedShortQuantity" = 1 WHERE "orderId" = $1`, values: [cell!.orderId] }])
    try {
      const after = (await counts('owner', T.siteA1)).readyToShip
      expect(after).toBe(await pages.readyToShip('owner'))
      expect(after).toBe(before - 1)
    } finally {
      await planted([{ sql: `UPDATE "SalesOrderLine" SET "closedShortQuantity" = NULL WHERE "orderId" = $1`, values: [cell!.orderId] }])
    }
  })

  it('no site named: Teams counts every site the reader reaches of the screen\'s company (company A has one: plant A1)', async () => {
    expect((await counts('owner')).teams).toBe(await pages.teams('owner', T.siteA1))
  })

  it('Finance › Prices is S4\'s count: the route sends what officePricesNotEqualCount answers (nothing while the stub stands)', async () => {
    const answer = await counts('owner', T.siteA1)
    const s4 = await officePricesNotEqualCount(callerOf('owner'))
    if (s4 === undefined) expect(answer).not.toHaveProperty('pricesNotEqual')
    else expect(answer.pricesNotEqual).toBe(s4)
  })

  // owr-s4-f3 (PRODUCTS row 12): the stub is filled — S4's ONE count (pricing/prices officeNotEqualCountFor). A price holder with
  // pricelists.view reads a number; without the price grain or without pricelists.view: undefined (no badge, never a 0).
  it('owr-s4-f3 — officePricesNotEqualCount is S4\'s count: a number for a price holder, nothing without the grain or the page right', async () => {
    expect(typeof (await officePricesNotEqualCount(callerOf('ownerWithGrains')))).toBe('number')
    expect(await officePricesNotEqualCount(callerOf('priceListsOnly'))).toBeUndefined()
    expect(await officePricesNotEqualCount(callerOf('priceGrainOnly'))).toBeUndefined()
  })

  it('no screen company and two companies reached: no Order structures key (the page asks for one company too); the rest stays', async () => {
    const answer = await counts('ownerNoCompany', T.siteA1)
    expect(answer).not.toHaveProperty('orderStructures')
    expect(answer.orders).toBe(await pages.orders('owner'))
  })
})

describe('NC-2: the order wall — the designer counts only the orders she is on', () => {
  it('the Factory designer (orders.view.own): Orders = her two orders, equal to her sheet; no other key', async () => {
    // The premise: the template reads no other counted page.
    const template = permissionsOf('designer')
    expect(template).toContain('orders.view.own')
    for (const right of ['orders.view', 'sales.inquiries.view', 'workorders.view', 'shipping.view', 'production.structures.manage', 'production.structures.rules', 'pricelists.view']) expect(template, right).not.toContain(right)
    expect(await counts('designer', T.siteA1)).toEqual({ orders: 2 })
    expect(await pages.orders('designer')).toBe(2)
    // On nothing: none, never the tenant's.
    expect(await counts('designerOnNothing', T.siteA1)).toEqual({ orders: 0 })
  })
})

describe('NC-3: a role without a page\'s right gets no key', () => {
  it('each right alone gives its own keys only', async () => {
    expect(Object.keys(await counts('ordersOnly', T.siteA1))).toEqual(['orders'])
    expect(Object.keys(await counts('workOnly', T.siteA1))).toEqual(['teams'])
    expect(Object.keys(await counts('rulesOnly', T.siteA1))).toEqual(['orderStructures'])
    expect(Object.keys(await counts('shippingOnly', T.siteA1)).sort()).toEqual(['ourWarehouses', 'readyToShip'])
    // Incoming alone: its key when its waiting count is known (a reader who lists no kind has none), equal to its page.
    const incoming = await pages.incoming('inquiriesOnly')
    expect(await counts('inquiriesOnly', T.siteA1)).toEqual(incoming === null ? {} : { incoming })
  })

  it('no counted right: no key at all', async () => {
    expect(await counts('nothing', T.siteA1)).toEqual({})
    expect(await counts('priceListsOnly', T.siteA1)).toEqual({})
    expect(await counts('priceGrainOnly', T.siteA1)).toEqual({})
  })
})

describe('NC-4: a person limited to another customer counts none of P1\'s; another site gives no Teams key', () => {
  it('every page\'s right over another customer only: every number 0, each equal to its page', async () => {
    const answer = await counts('otherCustomer', T.siteA1)
    expect(answer).toMatchObject({ orders: 0, teams: 0, orderStructures: 0, readyToShip: 0, ourWarehouses: 0 })
    expect(answer.orders).toBe(await pages.orders('otherCustomer'))
    expect(answer.teams).toBe(await pages.teams('otherCustomer', T.siteA1))
    expect(answer.orderStructures).toBe(await pages.orderStructures('otherCustomer'))
    expect(answer.readyToShip).toBe(await pages.readyToShip('otherCustomer'))
    expect(answer.ourWarehouses).toBe(await pages.ourWarehouses('otherCustomer'))
    const incoming = await pages.incoming('otherCustomer')
    expect(answer.incoming).toBe(incoming === null ? undefined : 0)
  })

  it('a person of ONE of two customers: numbers above 0, below everybody\'s, each equal to its page', async () => {
    // One order of the first customer becomes another one's (the seeds' brand B) with its lines and pieces, as if they had sent it.
    const [second] = await admin<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND id <> $2 AND roles && '{CUSTOMER,BRAND}'::"PartyRole"[] ORDER BY code LIMIT 1`, [T.tenant, T.party])
    const [order] = await admin<{ id: string }>(`SELECT o.id FROM "SalesOrder" o WHERE o."tenantId" = $1 AND o."partyId" = $2 AND o.status IN ('CONFIRMED', 'IN_PRODUCTION') AND o.id <> $3 ORDER BY o.number LIMIT 1`, [T.tenant, T.party, seeded.so1])
    expect([second, order].every(Boolean)).toBe(true)
    await planted([{ sql: `UPDATE "SalesOrder" SET "partyId" = $2 WHERE id = $1`, values: [order!.id, second!.id] }, { sql: `UPDATE "SalesOrderLine" SET "partyId" = $2 WHERE "orderId" = $1`, values: [order!.id, second!.id] }, { sql: `UPDATE "WorkOrderSize" SET "partyId" = $2 WHERE "salesOrderLineId" IN (SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1)`, values: [order!.id, second!.id] }])
    SESSIONS.oneOfTwo = office(newId(), [grant(['orders.view', 'sales.inquiries.view', 'workorders.view', 'shipping.view', 'production.structures.rules'], { parties: [T.party] })])
    const [all, own] = [await counts('owner', T.siteA1), await counts('oneOfTwo', T.siteA1)]
    for (const [key, page] of Object.entries(pages)) expect(own[key as keyof typeof pages], key).toBe(await page('oneOfTwo', T.siteA1))
    expect(own.orders).toBeGreaterThan(0)
    expect(own.orders).toBeLessThan(all.orders!)
    expect(own.incoming).toBeGreaterThan(0)
  })

  it('Production\'s right at plant B1 only: no Teams key for plant A1, a number for its own plant', async () => {
    expect(await counts('plantB1', T.siteA1)).toEqual({})
    expect(await counts('plantB1', T.siteB1)).toEqual({ teams: await pages.teams('plantB1', T.siteB1) })
    // A site that is no site: no key, never an error for the whole menu.
    expect(await counts('owner', newId())).not.toHaveProperty('teams')
  })
})

describe('NC-5: tenant B never counts tenant A', () => {
  it('tenant B\'s owner: 0 orders while tenant A holds some; tenant A\'s plant names nothing for B', async () => {
    const a = await counts('owner', T.siteA1)
    expect(a.orders).toBeGreaterThan(0)
    const b = await counts('ownerB')
    expect(b).toMatchObject({ orders: 0, teams: 0, readyToShip: 0, ourWarehouses: 0 })
    expect(b.incoming ?? 0).toBe(0)
    // No screen company, two companies: no Order structures key.
    expect(b).not.toHaveProperty('orderStructures')
    // Asking for tenant A's plant: row-level security finds no such site, so no Teams key.
    expect(await counts('ownerB', T.siteA1)).not.toHaveProperty('teams')
  })
})

describe('NC-6: Finance › Prices only with pricelists.view AND money.price', () => {
  const seven = async () => 7
  it('the price rights give S4\'s number; either one alone none; an unknown count (undefined) is no key', async () => {
    expect(await shellNavCounts(callerOf('prices'), {}, { pricesNotEqual: seven })).toEqual({ pricesNotEqual: 7 })
    expect(await shellNavCounts(callerOf('priceListsOnly'), {}, { pricesNotEqual: seven })).toEqual({})
    expect(await shellNavCounts(callerOf('priceGrainOnly'), {}, { pricesNotEqual: seven })).toEqual({})
    expect(await shellNavCounts(callerOf('prices'), {}, { pricesNotEqual: async () => undefined })).toEqual({})
    // A count that is not a whole number ≥ 0 is never sent.
    expect(await shellNavCounts(callerOf('prices'), {}, { pricesNotEqual: async () => -1 })).toEqual({})
    // The owner holds both: S4's number beside the rest.
    expect((await shellNavCounts(callerOf('ownerWithGrains'), { siteId: T.siteA1 }, { pricesNotEqual: seven })).pricesNotEqual).toBe(7)
  })
})

describe('NC-7: office only', () => {
  it('floor, partner and link sessions 403; no session 401; a site that is not an id 400', async () => {
    for (const session of ['floor', 'partner', 'link']) expect((await call(session, '/shell/nav-counts')).statusCode, session).toBe(403)
    expect((await call(null, '/shell/nav-counts')).statusCode).toBe(401)
    expect((await call('owner', '/shell/nav-counts?siteId=A1')).statusCode).toBe(400)
  })
})
