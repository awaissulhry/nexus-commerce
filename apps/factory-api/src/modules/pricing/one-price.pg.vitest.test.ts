import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryClient, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { isIssueList } from '@nexus/factory-domain/sales/quotes/quotes'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { agreedPricesOf } from '../costing/price-against-cost/read'
import { planManualOrder } from '../sales/orders/manual'
import { orderPriceChain } from '../sales/orders/pricing'
import { agreedRangeOf } from './agreed-cells'
import { agreedOrListPrices } from './agreed-or-list'
import { ownAgreedOf, portalChainOf, requestLinePricesOf } from './portal'
import { buildPriceOrders } from './prices'
import { catalogueLines, readLines } from '../sales/portal-ordering/store'
import { oneDay } from '../../core/today'

/**
 * owr-s4-1 step 1.5 — the money wall "ONE price function" on the local stack (every seed; the runtime login: row-level security and
 * every guard real). P1 (SEED-C1) gets this year's agreed prices for SEED-JKT-01 in Cowhide: 1-10 405.00 (AGREED), 11+ 395.00 (an
 * OFFER).
 *
 *   ONE price: one customer + product + leather + number of pieces gives the same price in the function, the portal's order hint (a
 *   request line's price, portal chain), the portal catalogue's agreed range, the office's Confirm (the manual order's plan; the
 *   accept of a SENT request: confirm.pg), the Products list range and Price against cost.
 *   R16 a: a new agreed price is read live by a draft (the function over the draft's lines), while every confirmed SalesOrderLine
 *   price and every InvoiceLine stay as they were (rows compared before and after the reprice and every read).
 *
 * owr-s4-2: the Prices reads joined this wall (the last case). owr-s4-12: the Products list range holds the agreed and offered prices
 * and nothing else (never a list entry). Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs
 * modules/pricing/one-price`. Written, not run (Owner rule: checks at the end).
 */

const SEED_DIR = fileURLToPath(new URL('../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'owr-s4-1-one-price'
const sid = (key: string): string => seedUuid(NS, key)
const T = sid('tenant')
const owner = sid('actor')
const companyA = sid('company:A')
const P1 = sid('party:P1')
const JKT01 = sid('product:style:JKT-01')
const JKT01_RED = sid('product:colourway:JKT-01:RED')
const today = businessDate(new Date())
const thisYear = Number.parseInt(today.slice(0, 4), 10)

const ownerActor = (): Actor => {
  const template = templateOf('owner')!
  return { audience: 'office', tenantId: T, grants: [{ permissions: [...template.permissions, ...template.grains.map((grain) => grainPermission(grain) as Permission)], companies: 'all', sites: 'all', parties: 'all' }] }
}

let db: MigratedDatabase
let database: FactoryDatabase
let seeded: AgreedPricesSeed
let step1Price: string
let size: string
type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const asOffice = <R>(work: (client: FactoryClient) => Promise<R>): Promise<R> => database.withScope({ audience: 'office', tenantId: T, actorId: owner }, work)

/** The price of P1's jacket in Cowhide for `pieces` in every reader that exists, as numbers. */
async function everyReader(pieces: number) {
  return asOffice(async (client) => {
    const order = { companyId: companyA, partyId: P1, currency: 'EUR', quoteVersionId: null }
    const { chain } = await orderPriceChain(client, order, new Date(), [JKT01])
    const fn = (await agreedOrListPrices(client, { companyId: companyA, partyId: P1, day: today, chain: chain.levels, lines: [{ id: 'a', styleId: JKT01, colourwayId: JKT01_RED, materialValueId: seeded.leather.cow, pieces }] })).get('a')
    const plan = await planManualOrder(client, { companyId: companyA, partyId: P1, customerRef: 'OWR-S4-1-ONE', lines: [{ styleId: JKT01, colourwayId: JKT01_RED, sizes: [{ size, quantity: pieces }], options: [{ valueId: seeded.leather.cow }] }] }, new Date(), null)
    const range = (await agreedRangeOf(client, ownerActor(), { styleIds: [JKT01], partyIds: [P1], day: today })).get(JKT01) ?? []
    const cost = (await agreedPricesOf(client, ownerActor(), JKT01, today)).filter((row) => row.customer.id === P1 && row.material === 'Cowhide')
    const stepRow = cost.filter((row) => row.minQty <= pieces).sort((a, b) => b.minQty - a.minQty)[0]
    const portalChain = await portalChainOf(client, { companyId: companyA, partyId: P1, currency: 'EUR', day: today, styleIds: [JKT01] })
    const hint = (await requestLinePricesOf(client, { companyId: companyA, partyId: P1 }, today, portalChain.levels, [{ id: 'h', styleId: JKT01, colourwayId: JKT01_RED, materialValueId: seeded.leather.cow, sizes: [{ quantity: pieces }] }])).get('h')
    const catalogueRange = (await ownAgreedOf(client, { companyId: companyA, partyId: P1, day: today, styleIds: [JKT01] })).get(JKT01)
    return {
      fn: fn ? Number(fn.unitPrice) : null,
      source: fn?.source ?? null,
      hint: hint === null || hint === undefined ? null : Number(hint),
      catalogueRange: catalogueRange ? [Number(catalogueRange.low), Number(catalogueRange.high)] : null,
      confirm: isIssueList(plan) ? null : Number(plan.priced.lines[0]!.unitPrice),
      inRange: range.map((price) => Number(price.toString())),
      priceAgainstCost: stepRow ? Number(stepRow.price) : null,
      // owr-s4-f2 (PRODUCTS row 10): Price against cost says an offered price is an offer (its "offer" tag)
      priceAgainstCostOffer: stepRow ? stepRow.offer : null,
    }
  })
}

const frozenRows = async () => ({
  orderLines: await admin(`SELECT id, "unitPrice"::text AS "unitPrice", "netAmount", version FROM "SalesOrderLine" WHERE "tenantId" = $1 ORDER BY id`, [T]),
  invoiceLines: await admin(`SELECT * FROM "InvoiceLine" WHERE "tenantId" = $1 ORDER BY id`, [T]),
})

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_1_one_price')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  seeded = await seedAgreedPrices({ db: database, namespace: NS })
  const step1 = newId()
  const step11 = newId()
  step1Price = newId()
  await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5), ($6, $2, $3, $4, 11, 1, 1, $5)`, [step1, T, P1, thisYear, owner, step11])
  await admin(
    `INSERT INTO "AgreedPrice" (id, "tenantId", "companyId", "partyId", year, "styleId", "materialValueId", "stepId", "unitPrice", currency, state, "offeredAt", "offeredById", "agreedAt", "agreedById", version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 405.00, 'EUR', 'AGREED', now() - interval '1 hour', $9, now(), $9, 1),
            ($10, $2, $3, $4, $5, $6, $7, $11, 395.00, 'EUR', 'OFFER', now(), $9, NULL, NULL, 1)`,
    [step1Price, T, companyA, P1, thisYear, JKT01, seeded.leather.cow, step1, owner, newId(), step11],
  )
  size = (await admin<{ size: string }>(`SELECT size FROM "Variant" WHERE "styleId" = $1 AND "colourwayId" = $2 AND status = 'ACTIVE' ORDER BY size LIMIT 1`, [JKT01, JKT01_RED]))[0]!.size
}, 900_000)

afterAll(async () => {
  await database?.close()
  await db?.close()
}, 60_000)

describe('ONE price function (owr-s4-1 step 1.5)', () => {
  it('one customer + product + leather + pieces gives ONE price in the function, Confirm, the Products list range and Price against cost', async () => {
    const four = await everyReader(4)
    expect(four).toMatchObject({ fn: 405, source: 'AGREED', hint: 405, confirm: 405, priceAgainstCost: 405, priceAgainstCostOffer: false })
    expect(four.inRange).toContain(405)
    // owr-s4-12: the range is P1's two agreed cells and nothing else (no list entry of P1's price list).
    expect([...four.inRange].sort((a, b) => a - b)).toEqual([395, 405])
    expect(four.catalogueRange).toEqual([395, 405])
    const twelve = await everyReader(12)
    expect(twelve).toMatchObject({ fn: 395, source: 'OFFER', hint: 395, confirm: 395, priceAgainstCost: 395, priceAgainstCostOffer: true })
    expect(twelve.inRange).toContain(395)
  })

  it('a new agreed price: a draft reads it live; every confirmed order line and every invoice line stays as it was', async () => {
    const before = await frozenRows()
    expect(before.orderLines.length, 'the seeds hold confirmed orders').toBeGreaterThan(0)
    // The office types a new price for 1-10: a new offer (later offer time, the agreed columns cleared).
    await admin(`UPDATE "AgreedPrice" SET "unitPrice" = 410.00, "offeredAt" = now() + interval '1 second', state = 'OFFER', "agreedAt" = NULL, "agreedById" = NULL, version = version + 1 WHERE id = $1`, [step1Price])
    // A draft's line (the function over the draft's lines, as the hint reads it) takes the new price at once.
    const draft = await everyReader(4)
    expect(draft).toMatchObject({ fn: 410, source: 'OFFER', hint: 410, confirm: 410, priceAgainstCost: 410 })
    // Nothing that was confirmed or invoiced moved: the reprice writes nothing on them, and no reader writes.
    expect(await frozenRows()).toEqual(before)
  })

  it('the Prices reads show the same factory price for a DRAFT or SENT line as the order hint (owr-s4-2 step 2.3)', async () => {
    // A request of P1 from the seeds, with a catalogue line; its leather put in place (guards off) when the product offers one.
    const [request] = await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "partyId" = $1 AND status IN ('DRAFT', 'SENT') ORDER BY "createdAt", id LIMIT 1`, [P1])
    expect(request, 'the seeds hold a draft or sent request of P1').toBeDefined()
    const [first] = await admin<{ id: string; styleId: string }>(`SELECT id, "styleId" FROM "PortalOrderRequestLine" WHERE "requestId" = $1 AND kind = 'CATALOGUE' AND "removedAt" IS NULL ORDER BY seq LIMIT 1`, [request!.id])
    expect(first, 'the request has a catalogue line').toBeDefined()
    if ([seeded.styles.jkt01, seeded.styles.jkt02].includes(first!.styleId)) {
      await db.admin.query('BEGIN')
      try {
        await db.admin.query("SET LOCAL session_replication_role = 'replica'")
        await db.admin.query(`UPDATE "PortalOrderRequestLine" SET "materialValueId" = $1 WHERE id = $2`, [seeded.leather.cow, first!.id])
        await db.admin.query('COMMIT')
      } catch (error) {
        await db.admin.query('ROLLBACK')
        throw error
      }
    }
    const { built, hint } = await asOffice(async (client) => {
      const built = await buildPriceOrders(client, { door: 'portal', actor: ownerActor(), companyId: companyA, partyId: P1, locale: 'en' }, oneDay(today))
      const lines = catalogueLines(await readLines(client, [request!.id]))
      const portalChain = await portalChainOf(client, { companyId: companyA, partyId: P1, currency: 'EUR', day: today, styleIds: [...new Set(lines.map((line) => line.styleId))] })
      return { built, hint: (await requestLinePricesOf(client, { companyId: companyA, partyId: P1 }, today, portalChain.levels, lines)).get(first!.id) ?? null }
    })
    const line = built.find((order) => order.id === request!.id)!.lines.find((entry) => entry.view.lineId === first!.id)!
    // The same one price function, over the same request: the Prices read and the order hint say the same price (or both none).
    expect(line.view.factory.price === null ? null : Number(line.view.factory.price)).toBe(hint === null ? null : Number(hint))
  })
})
