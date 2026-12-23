import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compareSnapshots, snapshot } from '../seed-proto/counts'
import { loadProtoFiles, runProto, type ProtoFile } from '../seed-proto/_proto'
import { openFactoryDatabase, type FactoryDatabase } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedPracticeWorld } from './testing/practice-world'

/**
 * The data pack's 85-walk on a practice copy that was made BEFORE it (the lanes it stands on, without it), as on a test server that is there already:
 * it adds its two orders and changes no row that was there; and once more, later, after somebody pressed on them: nothing is added, nothing goes back.
 */

const BEFORE = ['10-people.ts', '20-products.ts', '30-orders.ts', '40-floor.ts', '50-shipping.ts']
const NOW = new Date()

let db: MigratedDatabase
let factory: FactoryDatabase
let files: readonly ProtoFile[]
const url = () => db.url('postgres')
const id = (key: string): string => seedUuid('proto', key)

beforeAll(async () => {
  db = await migratedDatabase('seedwalk')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedPracticeWorld(db, factory, { lanes: BEFORE, now: NOW })
  files = (await loadProtoFiles()).filter((file) => [...BEFORE, '85-walk.ts'].includes(file.name))
}, 900_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('85-walk on a practice copy made before it', () => {
  it('adds an order at the check and an order with its box, and changes no row that was there', async () => {
    const before = await snapshot(url())
    await runProto(factory, { now: NOW, files: files.filter((file) => file.name === '85-walk.ts') })
    const report = compareSnapshots(before, await snapshot(url()), false)
    expect(report.problems).toEqual([])
    expect(report.growth).toEqual(expect.arrayContaining([['SalesOrder', 2], ['WorkOrder', 2], ['Bundle', 2], ['Shipment', 1]]))
    const orders = (await db.admin.query(`SELECT number, status::text AS status, "floorRestricted" AS restricted FROM "SalesOrder" WHERE id = ANY($1::uuid[]) ORDER BY number`, [[id('order:0110'), id('order:0113')]])).rows
    expect(orders).toEqual([
      { number: 'SEED-SO-0110', status: 'IN_PRODUCTION', restricted: false },
      { number: 'SEED-SO-0113', status: 'READY', restricted: false },
    ])
    const box = (await db.admin.query(`SELECT number, status::text AS status FROM "Shipment" WHERE id = $1`, [id('ship:walk')])).rows
    expect(box).toEqual([{ number: 'SH-WALK', status: 'DRAFT' }])
  }, 300_000)

  it('all of them again, a day later, after somebody called the box off: nothing is added and it stays called off', async () => {
    const pressed = await db.admin.query(`UPDATE "Shipment" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelReason" = 'Made-up: called off', version = version + 1, "updatedAt" = now() WHERE id = $1`, [id('ship:walk')])
    expect(pressed.rowCount).toBe(1)
    const start = await snapshot(url())
    await runProto(factory, { now: new Date(NOW.getTime() + 24 * 3600_000), files })
    expect(compareSnapshots(start, await snapshot(url()), true)).toEqual({ growth: [], problems: [], volatile: [] })
  }, 600_000)
})
