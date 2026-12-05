import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAuth } from '../../../../../../packages/factory-db/seed/auth'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedSales } from '../../../../../../packages/factory-db/seed/sales'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owb-pd1 1.1 on the local stack with the app's real routes: GET /product/styles/:styleId/orders — where a product is used, its
 * open order lines. The sales seed's SEED-SO-0001 (P1, CONFIRMED: the jacket BLK 2/4/2 and RED 1/2/1 in 50/52/54) and the
 * two-brands seed's SEED-SO-B001 (Seed Brand Two, its own jacket SEED-JKT-B2, BLK 2/3/1). Walls: a person limited to Seed Brand
 * Two never finds P1's jacket (404); a person with only orders.view.own (the designer, base settle 9) sees only the orders they
 * are on; nobody reads a price here. Every name and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs product/styles/orders`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let brands: TwoBrandsSeed

const NS = 'owb-pd1-orders'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const jacket = seedId('product:style:JKT-01')
const orderA = seedId('sales:SO1')
const member = seedId('user:member')

type Json = Record<string, any>
const grant = (permissions: readonly Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  sales: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view', 'orders.view'])] }),
  brandB: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view', 'orders.view'], [brands.second.partyId])] }),
  // The designer's rights (base settle 9): orders.view.own, never orders.view. A real office user, so "on the order" can name them.
  designer: () => ({ audience: 'office', tenantId: tenant, actorId: member, grants: [grant(['product.styles.view', 'orders.view.own', 'product.drafts.edit'])] }),
  plain: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view'])] }),
}

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
async function ok(session: string, url: string): Promise<Json> {
  const response = await call(session, url)
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const ordersOf = (session: string, styleId: string): Promise<Json> => ok(session, `/product/styles/${styleId}/orders`)

beforeAll(async () => {
  db = await migratedDatabase('owb_pd1_orders')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedAuth({ db: database, namespace: NS })
  await seedSales({ db: database, namespace: NS })
  brands = await seedTwoBrands({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null),
    },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('where a product is used: its open order lines (owb-pd1 1.1)', () => {
  it('lists the open lines of the product with order, customer, pieces, sizes in words and the life word', async () => {
    const answer = await ordersOf('sales', jacket)
    const mine = answer.lines.filter((line: Json) => line.orderId === orderA)
    expect(mine).toHaveLength(2)
    for (const line of mine) {
      expect(line).toMatchObject({ orderNumber: 'SEED-SO-0001', customer: { id: seedId('party:P1') }, measurement: null, life: 'CONFIRMED' })
      expect(typeof line.customer.name).toBe('string')
    }
    expect(mine.map((line: Json) => line.sizes).sort()).toEqual(['50 × 1 · 52 × 2 · 54 × 1', '50 × 2 · 52 × 4 · 54 × 2'])
    expect(mine.map((line: Json) => line.quantity).sort()).toEqual([4, 8])
    // owr-s4-f11 (walk W6; prototype prod.js:80 "number · subject"): the order's subject — S2's ONE rule (the subject of the Draft/Sent
    // order it was confirmed from), else the customer's reference; the same on both lines of the order.
    const [expected] = await admin<{ subject: string | null }>(
      `SELECT COALESCE(NULLIF(btrim((SELECT r.subject FROM "PortalOrderRequest" r WHERE r."salesOrderId" = o.id ORDER BY r."decidedAt" DESC NULLS LAST, r.id LIMIT 1)), ''), NULLIF(btrim(o."customerRef"), '')) AS subject FROM "SalesOrder" o WHERE o.id = $1`,
      [orderA],
    )
    expect(mine.map((line: Json) => line.subject)).toEqual([expected!.subject, expected!.subject])
    expect(answer.totals.openOrders).toBeGreaterThanOrEqual(1)
    expect(answer.totals.openPieces).toBeGreaterThanOrEqual(12)
  })

  it('names no price, cost or amount anywhere in the answer', async () => {
    const text = JSON.stringify(await ordersOf('sales', jacket))
    for (const word of ['unitPrice', 'netAmount', 'vatAmount', 'unitCost', 'costAmount', 'price', 'margin']) expect(text, word).not.toContain(word)
  })

  it('keeps the brand wall: a person limited to Seed Brand Two never finds P1’s product (404) and reads only its own', async () => {
    const refused = await call('brandB', `/product/styles/${jacket}/orders`)
    expect(refused.statusCode).toBe(404)
    const own = await ordersOf('brandB', brands.styleId)
    expect(own.lines.length).toBeGreaterThan(0)
    expect(new Set(own.lines.map((line: Json) => line.customer?.id))).toEqual(new Set([brands.second.partyId]))
    expect(JSON.stringify(own)).not.toContain(seedId('party:P1'))
  })

  it('shows a person with only orders.view.own the orders they are on, and no other', async () => {
    const before = await ordersOf('designer', jacket)
    // owr-s5-f5a (pin moved; row 7): + `used`, Where it is used — none she is on yet.
    expect(before).toEqual({ lines: [], totals: { openOrders: 0, openPieces: 0 }, used: { count: 0, orders: [] } })
    // The person follows the order by their own choice (CHOSE: an ADDED row names who added them, the followers' guard).
    await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdAt", "updatedAt") VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE', now(), now())`, [newId(), tenant, orderA, member])
    const after = await ordersOf('designer', jacket)
    expect(new Set(after.lines.map((line: Json) => line.orderId))).toEqual(new Set([orderA]))
    expect(after.totals).toEqual({ openOrders: 1, openPieces: 12 })
    expect(after.used.count).toBe(1)
    expect(after.used.orders.map((order: Json) => order.id)).toEqual([orderA])
    // Seed Brand Two's order: not one they are on.
    expect((await ordersOf('designer', brands.styleId)).lines).toEqual([])
  })

  it('refuses in words a person who may see no order (403)', async () => {
    const refused = await call('plain', `/product/styles/${jacket}/orders`)
    expect(refused.statusCode).toBe(403)
    expect(refused.json().error.message).toContain('orders')
  })
})

// owr-s5-f5a (PRODUCTS row 7; prototype prod.js:34 `prodOrders`, :80, :85): Where it is used counts and lists EVERY order with the product
// but a cancelled or withdrawn one — Draft and Sent orders too (P counts drafts), an accepted one through its order — behind the same walls.
describe('owr-s5-f5a row 7 — where a product is used: every order but a cancelled or withdrawn one', () => {
  const made: string[] = []
  const lines: string[] = []
  let n = 0
  async function replica(text: string, values: unknown[]): Promise<void> {
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query(text, values)
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
  }
  const head = async () => (await admin<{ companyId: string; partyId: string }>('SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1', [orderA]))[0]!
  const requestOf = async (status: string, options: { partyId?: string; salesOrderId?: string | null; subject?: string | null; number?: boolean } = {}): Promise<string> => {
    const { companyId, partyId } = await head()
    const id = newId()
    n += 1
    await replica(
      `INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", number, subject, currency, status, "sentAt", "decidedAt", "salesOrderId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 'EUR', $7::"PortalOrderRequestStatus", now(), $8, $9, now() + ($10 || ' seconds')::interval, now())`,
      [id, tenant, companyId, options.partyId ?? partyId, options.number === false ? null : `RQ-F5A-${n}`, options.subject ?? null, status, status === 'ACCEPTED' || status === 'WITHDRAWN' || status === 'REFUSED' ? new Date() : null, options.salesOrderId ?? null, String(n)],
    )
    made.push(id)
    return id
  }
  const lineOf = async (requestId: string, styleId: string, options: { partyId?: string; removed?: boolean } = {}): Promise<void> => {
    const { partyId } = await head()
    const id = newId()
    n += 1
    await replica(
      `INSERT INTO "PortalOrderRequestLine" (id, "tenantId", "partyId", "requestId", seq, "styleId", "removedAt", kind, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'DESCRIBED', 3, now(), now())`,
      [id, tenant, options.partyId ?? partyId, requestId, n, styleId, options.removed ? new Date() : null],
    )
    lines.push(id)
  }
  const statusOf = (status: string) => replica(`UPDATE "SalesOrder" SET status = $2::"SalesOrderStatus" WHERE id = $1`, [orderA, status])

  afterAll(async () => {
    await statusOf('CONFIRMED')
    if (lines.length > 0) await replica(`DELETE FROM "PortalOrderRequestLine" WHERE id = ANY($1::uuid[])`, [lines])
    if (made.length > 0) await replica(`DELETE FROM "PortalOrderRequest" WHERE id = ANY($1::uuid[])`, [made])
  })

  it('a Draft and a Sent order count; a withdrawn, a refused, an accepted one and a removed line do not; the newest first, a draft without a number', async () => {
    const start = await ordersOf('sales', jacket)
    const before = start.used
    expect(before.orders.map((order: Json) => order.id)).toContain(orderA)
    const draft = await requestOf('DRAFT', { number: false, subject: 'Race suits 2027 (made up)' })
    await lineOf(draft, jacket)
    const sent = await requestOf('SENT')
    await lineOf(sent, jacket)
    for (const status of ['WITHDRAWN', 'REFUSED']) await lineOf(await requestOf(status), jacket)
    await lineOf(await requestOf('ACCEPTED', { salesOrderId: orderA }), jacket)
    const removed = await requestOf('DRAFT')
    await lineOf(removed, jacket, { removed: true })
    const after = (await ordersOf('sales', jacket)).used
    expect(after.count).toBe(before.count + 2)
    expect(after.orders.slice(0, 2).map((order: Json) => [order.kind, order.id])).toEqual([
      ['REQUEST', sent],
      ['REQUEST', draft],
    ])
    expect(after.orders[1]).toMatchObject({ number: null, subject: 'Race suits 2027 (made up)', life: 'DRAFT', pieces: 3 })
    expect(after.orders[0]).toMatchObject({ life: 'SENT', pieces: 3 })
    expect(after.orders.length).toBeLessThanOrEqual(6)
    // the open lines and totals stay the OPEN orders (Materials, the riders' sheets): a Draft or Sent order is none of them
    expect((await ordersOf('sales', jacket)).totals).toEqual(start.totals)
  })

  it('a delivered order counts (not open); a cancelled one does not', async () => {
    const open = await ordersOf('sales', jacket)
    await statusOf('DELIVERED')
    const delivered = await ordersOf('sales', jacket)
    expect(delivered.used.count).toBe(open.used.count)
    expect(delivered.used.orders.find((order: Json) => order.id === orderA)).toMatchObject({ kind: 'ORDER', number: 'SEED-SO-0001', life: 'DELIVERED' })
    expect(delivered.lines.some((line: Json) => line.orderId === orderA)).toBe(false)
    await statusOf('CANCELLED')
    const cancelled = await ordersOf('sales', jacket)
    expect(cancelled.used.count).toBe(open.used.count - 1)
    expect(cancelled.used.orders.some((order: Json) => order.id === orderA)).toBe(false)
    await statusOf('CONFIRMED')
  })

  it('the walls: a person limited to Seed Brand Two never counts P1\'s Draft order on its product; the designer counts only the requests she is on', async () => {
    const own = (await ordersOf('brandB', brands.styleId)).used
    const foreign = await requestOf('DRAFT')
    await lineOf(foreign, brands.styleId)
    expect((await ordersOf('brandB', brands.styleId)).used.count).toBe(own.count)
    const mine = (await ordersOf('designer', jacket)).used
    const followed = await requestOf('SENT')
    await lineOf(followed, jacket)
    expect((await ordersOf('designer', jacket)).used.count).toBe(mine.count)
    await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdAt", "updatedAt") VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE', now(), now())`, [newId(), tenant, followed, member])
    const after = (await ordersOf('designer', jacket)).used
    expect(after.count).toBe(mine.count + 1)
    expect(after.orders.some((order: Json) => order.id === followed)).toBe(true)
  })
})
