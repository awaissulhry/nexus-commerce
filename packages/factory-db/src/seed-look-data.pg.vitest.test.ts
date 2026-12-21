import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, type FactoryDatabase } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedPracticeWorld } from './testing/practice-world'

/**
 * FR-14 (fix round 2026-12-21): the practice data TELLS THE TRUTH — what a practice copy shows is what the app would have written. A
 * throwaway PostgreSQL 17 from the migrations (the runtime login: row-level security and the guards are real), the whole base seed and
 * the Owner's practice people, then the data pack's lanes up to its orders (testing/practice-world.ts). Every name and number is made
 * up. Run with `node scripts/factory/run-pg-tests.mjs packages/factory-db/src/seed-look-data`.
 *
 *   brand prices   the base seed's draft PO-SEED-7004 (seed/portal-sales.ts): the customer's own price on each line — one the same
 *                  as ours, one not (R4 row E)
 *   a fee          the pack's SEED-SO-0107 (seed-proto/30-orders.ts): ONE fee line above 0, in the order's totals (R4 row I c)
 *   specs          the pack's released styles: at least one with an APPROVED measurement spec (R4 row G; every product: seed-proto.pg)
 */

let db: MigratedDatabase
let factory: FactoryDatabase
type Json = Record<string, any>
const rows = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await db.admin.query(sql, values)).rows as R[]

beforeAll(async () => {
  db = await migratedDatabase('seed_look_data')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedPracticeWorld(db, factory, { lanes: ['10-people.ts', '20-products.ts', '25-volta-portal.ts', '30-orders.ts'] })
}, 600_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('FR-14: the practice data shows what the app would have written', () => {
  it('the customer\'s own prices on the draft PO-SEED-7004: line 1 the same as ours, line 2 its own beside ours', async () => {
    const lines = await rows<{ seq: number; ours: string; theirs: string | null }>(
      `SELECT l.seq, l."unitPriceShown"::text AS ours, l."brandUnitPrice"::text AS theirs
         FROM "PortalOrderRequestLine" l JOIN "PortalOrderRequest" r ON r.id = l."requestId"
        WHERE r."tenantId" = $1 AND r."customerRef" = 'PO-SEED-7004' AND r.status = 'DRAFT'
        ORDER BY l.seq`,
      [seedUuid('seed', 'tenant')],
    )
    expect(lines).toEqual([
      { seq: 1, ours: '410.000000', theirs: '410.000000' },
      { seq: 2, ours: '395.000000', theirs: '380.000000' },
    ])
  })

  it('SEED-SO-0107 has ONE fee line above 0 (the development, no sizes), counted in the order\'s totals', async () => {
    const order = (await rows<{ id: string; net: number; vat: number; gross: number }>(`SELECT id, "netAmount" AS net, "vatAmount" AS vat, "grossAmount" AS gross FROM "SalesOrder" WHERE id = $1`, [seedUuid('proto', 'order:0107')]))[0]!
    const lines = await rows<{ seq: number; kind: string; feeKind: string | null; quantity: number; net: number; vat: number; sizes: number }>(
      `SELECT l.seq, l.kind::text AS kind, l."feeKind"::text AS "feeKind", l.quantity, l."netAmount" AS net, l."vatAmount" AS vat,
              (SELECT count(*)::int FROM "SalesOrderLineSize" s WHERE s."lineId" = l.id) AS sizes
         FROM "SalesOrderLine" l WHERE l."orderId" = $1 ORDER BY l.seq`,
      [order.id],
    )
    const fees = lines.filter((line) => line.kind === 'FEE')
    expect(fees).toEqual([{ seq: 4, kind: 'FEE', feeKind: 'DEVELOPMENT', quantity: 1, net: 50_000, vat: 11_000, sizes: 0 }])
    expect(lines.map((line) => line.seq)).toEqual([1, 2, 3, 4])
    expect(order.net).toBe(lines.reduce((sum, line) => sum + line.net, 0))
    expect(order.vat).toBe(lines.reduce((sum, line) => sum + line.vat, 0))
    expect(order.gross).toBe(order.net + order.vat)
  })

  it('the fee is the office\'s: the customer\'s Send of 0107 counts its goods only', async () => {
    const [send] = await rows<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE id = $1`, [seedUuid('proto', 'audit:0107:send')])
    expect(send?.after).toMatchObject({ status: 'SENT', lines: 3 })
  })

  it('the pack\'s released styles: at least one with an APPROVED measurement spec on its released revision', async () => {
    const [{ n }] = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM "MeasurementSpec" m JOIN "StyleRevision" r ON r.id = m."revisionId"
        WHERE m.status = 'APPROVED' AND r.status = 'RELEASED' AND r.id = ANY($1::uuid[])`,
      [['jacket-jacketBlue', 'gloves', 'hoodie', 'tee', 'slider'].map((key) => seedUuid('proto', `rev:${key}:1`))],
    ) as [{ n: number }]
    expect(n).toBeGreaterThanOrEqual(1)
  })
})
