import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * owb-pd1 1.2 on the local stack with the app's real routes: what the Products list and record add — type and family, open
 * orders, the agreed price range (price grain), the margin on the kept standard cost or the rough standard of its kind (margin
 * grain, costing.view), and "How it is made" on the record (departments, never minutes). The pricing seed's SEED-PL-P1 (a
 * CUSTOMER list in EUR, version 1 ACTIVE: SEED-JKT-01 420.00, its RED colourway 430.00), the sales seed's SEED-SO-0001 (the
 * jacket, CONFIRMED) and the production seed's SEED-JKT-02 (the same kind: a jacket without a type profile). Every figure is
 * made up. Run with `node scripts/factory/run-pg-tests.mjs product/styles/row-extras-owb`.
 * owr-s4-5 step 2 adds the ROUGH source (KEPT → ROUGH → KIND); written, not run (checks at the end).
 * owr-s4-12 ("agreed" means one thing): SEED-PL-P1 is a price LIST, not an agreed price — while the jacket has no agreed price the
 * row has no range and no margin; the range case then agrees P1's prices of this year for the jacket in Cowhide (the agreed prices
 * seed's leather; 1–50 430.00 AGREED, 51+ 420.00 an OFFER), so the margins below still read the lowest agreed price, 420.00.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owb-pd1-row-extras'
const seedId = (key: string): string => seedUuid(NS, key)
const tenant = seedId('tenant')
const owner = seedId('actor')
const companyA = seedId('company:A')
const jacket = seedId('product:style:JKT-01')
const P1 = seedId('party:P1')
const AT = new Date('2026-11-01T08:00:00.000Z')
const thisYear = Number.parseInt(businessDate(new Date()).slice(0, 4), 10)
let leather: AgreedPricesSeed['leather']

const VIEW: Permission[] = ['product.styles.view', 'orders.view', 'pricelists.view', 'costing.view']
const grant = (permissions: readonly Permission[]): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, () => SessionContext> = {
  everything: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant([...VIEW, 'money.price', 'money.cost', 'money.margin'] as Permission[])] }),
  // The cost grain alone (a buyer): neither the agreed prices nor the margin, which would give the price away.
  costOnly: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant([...VIEW, 'money.cost'] as Permission[])] }),
  priceOnly: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant([...VIEW, 'money.price'] as Permission[])] }),
  plain: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view'])] }),
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
async function ok(session: string, url: string): Promise<Json> {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const rowOf = async (session: string, styleId = jacket): Promise<Json> => (await ok(session, `/product/styles?status=ALL&companyId=${companyA}&limit=200`)).styles.find((row: Json) => row.id === styleId)

/** owr-s4-12: P1's agreed prices of this year for the jacket in Cowhide — 1–50 430.00 (AGREED), 51+ 420.00 (an OFFER: it prices drafts, so it counts). */
async function agreeThisYear(): Promise<void> {
  const step1 = newId()
  const step51 = newId()
  await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5), ($6, $2, $3, $4, 51, 1, 1, $5)`, [step1, tenant, P1, thisYear, owner, step51])
  await admin(
    `INSERT INTO "AgreedPrice" (id, "tenantId", "companyId", "partyId", year, "styleId", "materialValueId", "stepId", "unitPrice", currency, state, "offeredAt", "offeredById", "agreedAt", "agreedById", version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 430.00, 'EUR', 'AGREED', now() - interval '1 hour', $9, now(), $9, 1),
            ($10, $2, $3, $4, $5, $6, $7, $11, 420.00, 'EUR', 'OFFER', now(), $9, NULL, NULL, 1)`,
    [newId(), tenant, companyA, P1, thisYear, jacket, leather.cow, step1, owner, newId(), step51],
  )
}

/** A FINISHED item for the SKU (made once) and a FROZEN standard cost of company A for it from 2026-10-01, as finance keeps one. */
async function keep(variantId: string, code: string, unitCost: string): Promise<void> {
  await database.withScope({ audience: 'office', tenantId: tenant, actorId: owner }, (client) =>
    client.$transaction(async (tx) => {
      const found = await tx.item.findFirst({ where: { variantId }, select: { id: true } })
      const itemId = found?.id ?? newId()
      if (!found) {
        await tx.item.create({
          data: { id: itemId, code, name: `${code} (finished)`, kind: 'FINISHED', sourcing: 'MAKE', tracking: 'NONE', baseUom: 'PCS', purchaseUom: 'PCS', consumptionUom: 'PCS', variantId, createdAt: AT, updatedAt: AT, createdById: owner },
          select: { id: true },
        })
      }
      const id = newId()
      await tx.standardCost.createMany({ data: [{ id, companyId: companyA, itemId, validFrom: new Date('2026-10-01T00:00:00.000Z'), source: 'MANUAL', materialCost: unitCost, unitCost, createdAt: AT, updatedAt: AT, createdById: owner }] })
      await tx.standardCost.updateMany({ where: { id }, data: { status: 'FROZEN', frozenAt: AT, frozenById: owner, version: 2 } })
    }),
  )
}

beforeAll(async () => {
  db = await migratedDatabase('owb_pd1_row_extras')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  // owr-s4-12: the leather an agreed price is for (the seed's own grid is for NEXT year: unused today).
  leather = (await seedAgreedPrices({ db: database, namespace: NS })).leather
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

describe('what the Products list adds (owb-pd1 1.2)', () => {
  it('says the type and family and counts the orders the person may see', async () => {
    const row = await rowOf('everything')
    expect(row).toMatchObject({ typeName: null, family: 'FOR_CUSTOMER' })
    // owr-s5-f5a (pin moved; row 7; prod.js:34 + :52): `orders`, every order but a cancelled or withdrawn one (was `openOrders`).
    expect(row.orders).toBeGreaterThanOrEqual(1)
    expect('openOrders' in row).toBe(false)
    // Without an orders right: no order is counted.
    expect((await rowOf('plain')).orders).toBe(0)
  })

  it('owr-s5-f5a (row 7): the list counts what Where it is used counts — a Draft order of the product too', async () => {
    const used = async () => (await ok('everything', `/product/styles/${jacket}/orders`)).used.count
    const start = (await rowOf('everything')).orders
    expect(start).toBe(await used())
    const [order] = await admin<{ companyId: string; partyId: string }>(`SELECT o."companyId", o."partyId" FROM "SalesOrder" o JOIN "SalesOrderLine" l ON l."orderId" = o.id WHERE l."styleId" = $1 LIMIT 1`, [jacket])
    const request = newId()
    const line = newId()
    await db.admin.query('BEGIN')
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(`INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", currency, status, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'EUR', 'DRAFT', now(), now())`, [request, tenant, order!.companyId, order!.partyId])
    await db.admin.query(`INSERT INTO "PortalOrderRequestLine" (id, "tenantId", "partyId", "requestId", seq, "styleId", kind, quantity, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 1, $5, 'DESCRIBED', 2, now(), now())`, [line, tenant, order!.partyId, request, jacket])
    await db.admin.query('COMMIT')
    try {
      const after = await rowOf('everything')
      expect(after.orders).toBe(await used())
      expect(after.orders).toBe(start + 1)
    } finally {
      await db.admin.query('BEGIN')
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query('DELETE FROM "PortalOrderRequestLine" WHERE id = $1', [line])
      await db.admin.query('DELETE FROM "PortalOrderRequest" WHERE id = $1', [request])
      await db.admin.query('COMMIT')
    }
  })

  it('gives the agreed price range only with the price grain — agreed prices only, never the customer\'s list (owr-s4-12)', async () => {
    // P1's list prices the jacket (SEED-PL-P1: 420.00, RED 430.00), but a list is not an agreed price: "No agreed price", no margin.
    const before = await rowOf('everything')
    expect('agreedRange' in before).toBe(true)
    expect(before.agreedRange).toBeNull()
    expect(before.marginPct).toBeNull()
    expect((await rowOf('priceOnly')).agreedRange).toBeNull()
    // P1 agrees this year's prices: they ARE the range (430.00 and the offer 420.00).
    await agreeThisYear()
    const row = await rowOf('everything')
    expect(row.agreedRange).toMatchObject({ count: 2, currency: 'EUR' })
    expect([Number(row.agreedRange.low), Number(row.agreedRange.high)]).toEqual([420, 430])
    expect((await rowOf('priceOnly')).agreedRange).toMatchObject({ count: 2 })
    expect('agreedRange' in (await rowOf('costOnly'))).toBe(false)
    expect('agreedRange' in (await rowOf('plain'))).toBe(false)
  })

  it('gives no margin without the margin grain (the cost grain alone is not enough), and none before a cost is kept', async () => {
    for (const session of ['costOnly', 'priceOnly', 'plain']) {
      const row = await rowOf(session)
      expect('marginPct' in row, session).toBe(false)
      expect('marginFrom' in row, session).toBe(false)
    }
    expect(await rowOf('everything')).toMatchObject({ marginPct: null, marginFrom: null })
  })

  it('owr-s4-5 step 2: none kept, the rough standard typed on its type (else its parent\'s) comes first (ROUGH)', async () => {
    const parent = newId()
    const child = newId()
    const style = await database.withScope({ audience: 'office', tenantId: tenant, actorId: owner }, (client) => client.style.findUniqueOrThrow({ where: { id: jacket }, select: { productType: true } }))
    await database.withScope({ audience: 'office', tenantId: tenant, actorId: owner }, async (client) => {
      await client.productTypeProfile.create({ data: { id: parent, code: 'OWB-ROUGH-PARENT', name: 'Made-up jackets', productType: style.productType, roughStandardCost: 35000 }, select: { id: true } })
      await client.productTypeProfile.create({ data: { id: child, code: 'OWB-ROUGH-CHILD', name: 'Made-up touring jackets', productType: style.productType, parentId: parent }, select: { id: true } })
      await client.style.updateMany({ where: { id: jacket }, data: { productTypeProfileId: child } })
    })
    // The child types none: its parent's 350.00 is in use; margin = (420 - 350) / 420.
    expect(await rowOf('everything')).toMatchObject({ marginPct: '16.6667', marginFrom: 'ROUGH' })
    expect('marginFrom' in (await rowOf('costOnly'))).toBe(false)
    // Back to no type profile: the next test's "of its kind" reads the jackets without one.
    await database.withScope({ audience: 'office', tenantId: tenant, actorId: owner }, (client) => client.style.updateMany({ where: { id: jacket }, data: { productTypeProfileId: null } }))
  })

  it('takes the rough standard of its kind while none is kept, then its own kept standard cost (lowest agreed price)', async () => {
    // Another jacket (no type profile: the same kind) keeps 280.00: the jacket's margin is "of its kind".
    await keep(seedId('production:variant:JKT-02:BLK:52'), 'SEED-JKT-02-BLK-52-OWB', '280.000000')
    expect(await rowOf('everything')).toMatchObject({ marginPct: '33.3333', marginFrom: 'KIND' })
    // Its own SKU keeps 300.00: KEPT wins; margin = (420 - 300) / 420.
    await keep(seedId('product:variant:JKT-01:BLK:52'), 'SEED-JKT-01-BLK-52-OWB', '300.000000')
    expect(await rowOf('everything')).toMatchObject({ marginPct: '28.5714', marginFrom: 'KEPT' })
    // Still never for the cost grain alone.
    expect('marginPct' in (await rowOf('costOnly'))).toBe(false)
  })
})

describe('"How it is made" on the record (owb-pd1 1.2)', () => {
  it('lists the departments of the current revision, for a person who only reads products, with no minutes', async () => {
    const { style } = await ok('plain', `/product/styles/${jacket}`)
    // The product seed's route: cut, sew, final inspection, pack → 2 Cutting, 4 Stitching, 5 Quality, 6 Packing.
    expect(style.routeSummary.map((step: Json) => step.number)).toEqual([2, 4, 5, 6])
    for (const step of style.routeSummary) expect(Object.keys(step).sort()).toEqual(['departmentId', 'icon', 'name', 'nameI18n', 'number', 'shortName', 'tone'])
    expect(JSON.stringify(style.routeSummary)).not.toMatch(/minute/i)
  })
})
