import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore } from '../seed/_core'
import { seed as seedShipping } from '../seed/shipping'
import { openFactoryDatabase, type FactoryDatabase } from './client'
import { RUNTIME_LOGIN } from './roles'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * How many boxes a printed box label said (…_box_label_count_guards), run on a database that is in use: boxes whose label was printed before,
 * also on shipments that left, arrived, came back or were cancelled, whose rows no user may change any more. A replay from zero meets none.
 */

const GUARDS = fileURLToPath(new URL('../prisma/migrations/202612232104_box_label_count_guards/migration.sql', import.meta.url))
const STATES = ['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED'] as const

let db: MigratedDatabase
let factory: FactoryDatabase
const rows = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
/** Past the guards, as the years left it. */
async function past(work: () => Promise<void>): Promise<void> {
  await rows('SET session_replication_role = replica')
  try {
    await work()
  } finally {
    await rows('SET session_replication_role = DEFAULT')
  }
}

beforeAll(async () => {
  db = await migratedDatabase('boxlabelcount')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 2 } })
  await seedCore({ db: factory, namespace: 'box-label-count' })
  await seedShipping({ db: factory, namespace: 'box-label-count' })
}, 300_000)
afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('the count of the labels printed before', () => {
  it('is kept for the boxes of every shipment, whatever became of it; the guards stand again after it', async () => {
    const [box] = await rows('SELECT id::text AS id, "shipmentId"::text AS "shipmentId" FROM "Parcel" ORDER BY id LIMIT 1')
    // One box of each state, copied from a seeded one, its label printed as "2 of 3"; one more that was never printed.
    await past(async () => {
      await rows('ALTER TABLE "Parcel" DROP CONSTRAINT "Parcel_marksCount_check"')
      for (const [at, status] of STATES.entries()) {
        const shipment = `00000000-0000-7000-8000-00000000000${at}`
        await rows(`INSERT INTO "Shipment" SELECT * FROM jsonb_populate_record(NULL::"Shipment", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::text, 'number', $2::text, 'status', $3::text) FROM "Shipment" s WHERE id = $4::uuid))`, [shipment, `SEED-SH-9000${at}`, status, box!.shipmentId])
        for (const [n, printed] of [[1, true], [2, false]] as const) {
          await rows(
            `INSERT INTO "Parcel" SELECT * FROM jsonb_populate_record(NULL::"Parcel", (SELECT to_jsonb(p) || jsonb_build_object('id', $1::text, 'shipmentId', $2::text, 'seq', $3::int, 'cartonNumber', $3::int, 'cartonCount', 3, 'marksCount', NULL, 'marksPrintedAt', CASE WHEN $4 THEN now() END) FROM "Parcel" p WHERE id = $5::uuid))`,
            [`10000000-0000-7000-8000-0000000000${at}${n}`, shipment, n, printed, box!.id],
          )
        }
      }
    })
    await db.admin.query(readFileSync(GUARDS, 'utf8'))
    const read = await rows(`SELECT s.status::text AS status, p.seq, p."marksCount" FROM "Parcel" p JOIN "Shipment" s ON s.id = p."shipmentId" WHERE s.number LIKE 'SEED-SH-9000_' ORDER BY s.number, p.seq`)
    expect(read).toEqual(STATES.flatMap((status) => [{ status, seq: 1, marksCount: 3 }, { status, seq: 2, marksCount: null }]))
    // Every guard of the table is on, and one that left takes no change.
    expect(await rows(`SELECT tgname FROM pg_trigger WHERE tgrelid = '"Parcel"'::regclass AND NOT tgisinternal AND tgenabled <> 'O'`)).toEqual([])
    await expect(rows(`UPDATE "Parcel" SET "marksCount" = 4 WHERE id = '10000000-0000-7000-8000-000000000021'`)).rejects.toThrow(/until it leaves/)
  })
})
