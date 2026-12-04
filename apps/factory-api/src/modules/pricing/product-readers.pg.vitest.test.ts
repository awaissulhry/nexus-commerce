import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedCostSheets } from '../../../../../packages/factory-db/seed/cost-sheets'
import { seed as seedPricing } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'

/**
 * owr-s4-1 step 1.2 on the local stack with the app's real routes: S4's two product readers on the one price function's rows.
 *
 *   Products list `agreedRange` (product/styles row-extras → A/modules/pricing agreedRangeOf): before this year has an agreed row,
 *   the jacket has NO range and no margin, although P1's list prices it (SEED-PL-P1: SEED-JKT-01 420.00, RED 430.00) — owr-s4-12:
 *   a list is not an agreed price ("No agreed price"; the agreed prices seed's grid is for NEXT year, unused today); once P1 has this
 *   year's agreed prices for the jacket (405.00 AGREED, 395.00 an OFFER) they ARE the range; a person limited to another customer
 *   (P3) never reads P1's agreed prices (the brand wall).
 *   Price against cost (costing/price-against-cost agreedPricesOf): no row before an agreed price (owr-s4-12: never a list row),
 *   then P1's rows are its agreed cells (the leather's name, the step's first quantity); the contract is unchanged.
 *
 * owr-s4-12 moved the older pins (row-extras-owb.pg, keep.pg) the same way: no agreed price → no range, no margin, no row.
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/product-readers`. Written, not
 * run (Owner rule: checks at the end).
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let seeded: AgreedPricesSeed

const NS = 'owr-s4-1-readers'
const sid = (key: string): string => seedUuid(NS, key)
const tenant = sid('tenant')
const owner = sid('actor')
const companyA = sid('company:A')
const P1 = sid('party:P1')
const P3 = sid('party:P3')
const jacket = sid('product:style:JKT-01')
const revision1 = sid('product:revision:JKT-01:1')
const thisYear = Number.parseInt(businessDate(new Date()).slice(0, 4), 10)

const VIEW: Permission[] = ['product.styles.view', 'orders.view', 'pricelists.view', 'costing.view']
const GRAINS = ['money.price', 'money.cost', 'money.margin'] as Permission[]
const grant = (parties: Grant['parties']): Grant => ({ permissions: [...VIEW, ...GRAINS], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  everything: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grant('all')] }),
  // Every grain, but only customer P3 (SEED-C2): P1's agreed prices are out of reach.
  limited: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grant([P3])] }),
}

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
async function ok(session: string, url: string): Promise<Json> {
  const response = await app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const rowOf = async (session: string, styleId = jacket): Promise<Json> => (await ok(session, `/product/styles?status=ALL&companyId=${companyA}&limit=200`)).styles.find((row: Json) => row.id === styleId)
const rangeOf = (row: Json): [number, number, number] | null => (row.agreedRange ? [Number(row.agreedRange.low), Number(row.agreedRange.high), row.agreedRange.count] : null)

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_1_readers')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedCostSheets({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  seeded = await seedAgreedPrices({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the Products list range and Price against cost read the one price function (owr-s4-1 step 1.2)', () => {
  it('before this year has an agreed row: no range, no margin, no Price against cost row — the customer\'s list is not an agreed price (owr-s4-12)', async () => {
    expect(seeded.year).toBeGreaterThan(thisYear)
    const row = await rowOf('everything')
    // The price grain keeps the field: null = "No agreed price" (never P1's list 420.00 / 430.00).
    expect('agreedRange' in row).toBe(true)
    expect(row.agreedRange).toBeNull()
    expect(row.marginPct).toBeNull()
    const pac = await ok('everything', `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`)
    // No customer has an agreed price for the jacket yet: no row at all (the list's 420.00 / 430.00 are not rows).
    expect(pac.rows).toEqual([])
  })

  it('with this year\'s agreed prices: they ARE the range (an offer counts: it prices drafts) and the customer\'s list prices it no more', async () => {
    // P1's grid of this year: steps 1 and 51; the jacket in Cowhide 405.00 (agreed by the office) and 395.00 (an offer).
    const step1 = newId()
    const step51 = newId()
    await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5), ($6, $2, $3, $4, 51, 1, 1, $5)`, [step1, tenant, P1, thisYear, owner, step51])
    await admin(
      `INSERT INTO "AgreedPrice" (id, "tenantId", "companyId", "partyId", year, "styleId", "materialValueId", "stepId", "unitPrice", currency, state, "offeredAt", "offeredById", "agreedAt", "agreedById", version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 405.00, 'EUR', 'AGREED', now() - interval '1 hour', $9, now(), $9, 1),
              ($10, $2, $3, $4, $5, $6, $7, $11, 395.00, 'EUR', 'OFFER', now(), $9, NULL, NULL, 1)`,
      [newId(), tenant, companyA, P1, thisYear, jacket, seeded.leather.cow, step1, owner, newId(), step51],
    )
    expect(rangeOf(await rowOf('everything'))).toEqual([395, 405, 2])
    // The margin reads the LOWEST agreed price (395), with the margin grain.
    expect('marginPct' in (await rowOf('everything'))).toBe(true)
  })

  it('Price against cost: the rows are the agreed cells — the leather\'s name, the step\'s first quantity — and no list row', async () => {
    const pac = await ok('everything', `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`)
    // owr-s4-12: every row, not only P1's — another customer's list entry never makes a row.
    const rows = pac.rows.map((row: Json) => [row.customer.code, row.material, row.minQty, Number(row.price)])
    expect(rows).toEqual([
      ['SEED-C1', 'Cowhide', 1, 405],
      ['SEED-C1', 'Cowhide', 51, 395],
    ])
    // owr-s4-f2 (#2675, PRODUCTS row 10; pin moved): + `offer` — an offered price says so (its "offer" tag): 405.00 is agreed, 395.00 offered.
    for (const row of pac.rows) expect(Object.keys(row).sort()).toEqual(['cost', 'customer', 'earned', 'flag', 'marginPct', 'material', 'minQty', 'offer', 'price'])
    expect(pac.rows.map((row: Json) => row.offer)).toEqual([false, true])
  })

  it('a person limited to another customer never reads P1\'s agreed prices (the brand wall)', async () => {
    // P1's private-label jacket is not even listed for them (the styles' own wall); if it were, no P1 agreed price is in its range.
    const row = await rowOf('limited')
    const range = row ? rangeOf(row) : null
    expect(range === null || (range[0] !== 395 && range[1] !== 405)).toBe(true)
    const response = await app.inject({ method: 'GET', url: `/costing/styles/${jacket}/price-against-cost?revisionId=${revision1}`, headers: { 'x-test-session': 'limited' } })
    expect([200, 404], response.body).toContain(response.statusCode)
    if (response.statusCode === 200) expect((response.json().rows as Json[]).some((entry) => entry.customer.id === P1)).toBe(false)
    expect(response.body).not.toContain('"395')
  })
})
