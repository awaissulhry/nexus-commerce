import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryClient, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { priceChainOf } from '../sales/pricelists/store'
import { agreedOrListPriceOf, agreedOrListPrices, agreedStylesOf, leathersOfPicks, type PriceLine } from './agreed-or-list'

/**
 * owr-s4-1 step 1.1 on the local stack (the runtime login: row-level security and the …_owr_book_prices_guards triggers are
 * real): THE ONE PRICE FUNCTION's reads. Every seed in name order; the agreed prices seed gives P1 (SEED-C1, company A) for NEXT
 * year the steps 1 · 51 · 101 and SEED-JKT-01 in Cowhide 420.00 / 400.00 (AGREED) / 380.00 (an OFFER), SEED-JKT-02 in Cowhide
 * 360.00 / 345.00 (AGREED, no 101+ price); the pricing seed P1's list SEED-PL-P1 (SEED-JKT-01 420.00, its RED colourway 430.00) over
 * the base list (SEED-JKT-02 410.00). Customer B = P3 (SEED-C2).
 *
 *   agreed beats the list (JKT-01 RED in Cowhide: 420 agreed, never the list's 430) · an OFFER prices and says OFFER · no agreed
 *   price → the list · neither → null · another year: a later year's grid is never used, an earlier one still counts · 48 + 12
 *   pieces of one key take the 51-100 price on both lines · customer B's agreed price never prices customer A.
 *
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/agreed-or-list`. Written, not
 * run (Owner rule: checks at the end).
 */

const SEED_DIR = fileURLToPath(new URL('../../../../../packages/factory-db/seed', import.meta.url))
const NS = 'owr-s4-1-price'
const sid = (key: string): string => seedUuid(NS, key)
const tenant = sid('tenant')
const owner = sid('actor')
const companyA = sid('company:A')
const P1 = sid('party:P1')
const P3 = sid('party:P3')
const JKT01_BLK = sid('product:colourway:JKT-01:BLK')
const JKT01_RED = sid('product:colourway:JKT-01:RED')
const JKT02_BLK = sid('production:colourway:JKT-02:BLK')
const P1_LIST = sid('pricing:list:P1')

let db: MigratedDatabase
let database: FactoryDatabase
let seeded: AgreedPricesSeed
const admin = async <R = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]
const asOffice = <T>(work: (client: FactoryClient) => Promise<T>): Promise<T> => database.withScope({ audience: 'office', tenantId: tenant, actorId: owner }, work)
/** A row the guards would refuse, put in place with the triggers off (to prove the reader, not the guard, keeps the wall). */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(sql, values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

const dayOf = (year: number): string => `${year}-03-02`
/** The last days of the year before the grid: the seeded lists are in force (they start in the autumn of the seed year). */
const yearBefore = (year: number): string => `${year - 1}-12-30`
/** The ONE price of each line of one order of `partyId` on `day`, with P1's list chain (the orders' chain as the reader builds it). */
async function pricesOf(partyId: string, day: string, lines: readonly PriceLine[]) {
  return asOffice(async (client) => {
    const chain = await priceChainOf(client, { companyId: companyA, currency: 'EUR', partyListId: partyId === P1 ? P1_LIST : null, pinnedVersionId: null, day, styleIds: [...new Set(lines.map((line) => line.styleId))] })
    return agreedOrListPrices(client, { companyId: companyA, partyId, day, chain: chain.levels, lines })
  })
}
const line = (id: string, styleId: string, colourwayId: string, materialValueId: string | null, pieces: number): PriceLine => ({ id, styleId, colourwayId, materialValueId, pieces })

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_1_price')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: { db: FactoryDatabase; namespace: string }) => Promise<unknown> }
    await module.seed({ db: database, namespace: NS })
  }
  seeded = await seedAgreedPrices({ db: database, namespace: NS })
}, 900_000)

afterAll(async () => {
  await database?.close()
  await db?.close()
}, 60_000)

describe('the one price function on the database (owr-s4-1 step 1.1)', () => {
  it('the agreed price beats the list — also the colourway\'s own list price', async () => {
    const { styles, leather, year } = seeded
    const prices = await pricesOf(P1, dayOf(year), [line('a', styles.jkt01, JKT01_RED, leather.cow, 12)])
    expect(prices.get('a')).toEqual({ unitPrice: '420', source: 'AGREED', list: null })
  })

  it('a step is picked by ALL pieces of one product + leather: 48 + 12 take the 51-100 price on BOTH lines; another leather is apart', async () => {
    const { styles, leather, year } = seeded
    const prices = await pricesOf(P1, dayOf(year), [line('a', styles.jkt01, JKT01_BLK, leather.cow, 48), line('b', styles.jkt01, JKT01_RED, leather.cow, 12), line('c', styles.jkt01, JKT01_BLK, leather.kangaroo, 60)])
    expect(prices.get('a')).toMatchObject({ unitPrice: '400', source: 'AGREED' })
    expect(prices.get('b')).toMatchObject({ unitPrice: '400', source: 'AGREED' })
    // Kangaroo has no agreed price: the list.
    expect(prices.get('c')).toMatchObject({ unitPrice: '420', source: 'LIST' })
  })

  it('an OFFER prices and says so (source OFFER)', async () => {
    const { styles, leather, year } = seeded
    const prices = await pricesOf(P1, dayOf(year), [line('a', styles.jkt01, JKT01_BLK, leather.cow, 120)])
    expect(prices.get('a')).toEqual({ unitPrice: '380', source: 'OFFER', list: null })
  })

  it('no agreed price at the step → the list (never a lower step); no leather → the list; neither → null', async () => {
    const { styles, leather, year } = seeded
    const prices = await pricesOf(P1, dayOf(year), [line('a', styles.jkt02, JKT02_BLK, leather.cow, 101), line('b', styles.jkt01, JKT01_BLK, null, 120)])
    // SEED-JKT-02 has no 101+ price: the base list's 410, not the 51-100 agreed 345.
    expect(prices.get('a')).toMatchObject({ unitPrice: '410', source: 'LIST' })
    expect(prices.get('b')).toMatchObject({ unitPrice: '420', source: 'LIST' })
    // A product no list prices and with no agreed row: null.
    const none = await asOffice((client) => agreedOrListPriceOf(client, { companyId: companyA, partyId: P1, day: dayOf(year), chain: [], line: line('n', styles.jkt01, JKT01_BLK, leather.kangaroo, 1) }))
    expect(none).toBeNull()
  })

  it('another year: the year before the grid prices from the list; a later year still reads the latest earlier grid', async () => {
    const { styles, leather, year } = seeded
    expect((await pricesOf(P1, yearBefore(year), [line('a', styles.jkt01, JKT01_RED, leather.cow, 12)])).get('a')).toMatchObject({ unitPrice: '430', source: 'LIST' })
    expect((await pricesOf(P1, dayOf(year + 1), [line('a', styles.jkt01, JKT01_RED, leather.cow, 12)])).get('a')).toMatchObject({ unitPrice: '420', source: 'AGREED' })
  })

  it('customer B\'s agreed price never prices customer A (the brand wall is the reader\'s, not only the guard\'s)', async () => {
    const { styles, leather, year } = seeded
    // P3's own step, and a price of 1.00 for P1's private-label jacket put in place with the guards off (the guard refuses it).
    const step = newId()
    await admin(`INSERT INTO "AgreedPriceStep" (id, "tenantId", "partyId", year, "fromQty", seq, version, "createdById") VALUES ($1, $2, $3, $4, 1, 0, 1, $5)`, [step, tenant, P3, year, owner])
    await force(
      `INSERT INTO "AgreedPrice" (id, "tenantId", "companyId", "partyId", year, "styleId", "materialValueId", "stepId", "unitPrice", currency, state, "offeredAt", "offeredById", version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1.00, 'EUR', 'OFFER', now(), $9, 1)`,
      [newId(), tenant, companyA, P3, year, styles.jkt01, leather.cow, step, owner],
    )
    const forA = await pricesOf(P1, dayOf(year), [line('a', styles.jkt01, JKT01_BLK, leather.cow, 1)])
    expect(forA.get('a')).toMatchObject({ unitPrice: '420', source: 'AGREED' })
    // P3 reads only its own row (its chain has no P1 list).
    const forB = await pricesOf(P3, dayOf(year), [line('a', styles.jkt01, JKT01_BLK, leather.cow, 1)])
    expect(forB.get('a')).toMatchObject({ unitPrice: '1', source: 'OFFER' })
  })

  it('never writes: the agreed rows and the lines are the same before and after reading', async () => {
    const { styles, leather, year } = seeded
    const before = await admin(`SELECT id, version, "unitPrice"::text, state::text FROM "AgreedPrice" WHERE "tenantId" = $1 ORDER BY id`, [tenant])
    await pricesOf(P1, dayOf(year), [line('a', styles.jkt01, JKT01_BLK, leather.cow, 60)])
    expect(await admin(`SELECT id, version, "unitPrice"::text, state::text FROM "AgreedPrice" WHERE "tenantId" = $1 ORDER BY id`, [tenant])).toEqual(before)
  })

  it('the leather of picks (a MATERIAL group\'s value) and the products a customer has an agreed price for', async () => {
    const { styles, leather, year } = seeded
    const other = (await admin<{ id: string }>(`SELECT v.id FROM "OptionValue" v JOIN "OptionGroup" g ON g.id = v."groupId" WHERE v."tenantId" = $1 AND (g.takes IS NULL OR g.takes::text <> 'MATERIAL') LIMIT 1`, [tenant]))[0]?.id
    const picks = [[{ valueId: leather.kangaroo }], ...(other ? [[{ valueId: other }]] : []), undefined]
    expect(await asOffice((client) => leathersOfPicks(client, picks.map((line) => ({ styleId: styles.jkt01, picks: line }))))).toEqual([leather.kangaroo, ...(other ? [null] : []), null])
    expect([...(await asOffice((client) => agreedStylesOf(client, { companyId: companyA, partyId: P1, day: dayOf(year), styleIds: [styles.jkt01, styles.jkt02] })))].sort()).toEqual([styles.jkt01, styles.jkt02].sort())
    expect((await asOffice((client) => agreedStylesOf(client, { companyId: companyA, partyId: P1, day: yearBefore(year), styleIds: [styles.jkt01] }))).size).toBe(0)
  })
})
