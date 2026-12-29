/**
 * What the year-end job keeps beside its sum (year-end-check.ts): the cost layers against the shelves, and the goods at Amazon.
 * The sum itself stays exactly as it is, also when the new part fails.
 *
 * Real SQL (PGlite with the production schema).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** Set: the read behind the check fails. */
const broken = { on: false }
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => {
        const value = Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property)
        if (property !== '$transaction') return value
        return (work: unknown, options?: { isolationLevel?: string }) => {
          if (broken.on && options?.isolationLevel === 'RepeatableRead') return Promise.reject(new Error('statement timeout'))
          return (value as (w: unknown, o: unknown) => unknown)(work, options)
        }
      },
    }),
  }
})

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
type Json = any

const kept = async (year: number): Promise<Json> => (await inside(() => db().$queryRaw`SELECT "totalUnits", "totalValueEurCents", "layerCheck", "amazonFba", "snapshotAt" FROM "YearEndSnapshot" WHERE "year" = ${year}`) as Json[])[0]
const save = async (year: number) => inside(async () => (await import('./year-end-snapshot.service.js')).snapshotYearEndValuation(year, { notes: 'test' }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const place = async (type: string, code: string) => (await db().stockLocation.create({ data: { type, code, name: code } as never })).id
    const main = await place('WAREHOUSE', 'TEST-YE-MAIN')
    const second = await place('WAREHOUSE', 'TEST-YE-SECOND')
    const fba = await place('AMAZON_FBA', 'TEST-YE-FBA')
    const make = async (sku: string, data: Record<string, unknown>, shelf: number, layers: Array<[number, number, number?]>, amazon = 0) => {
      const p = await db().product.create({ data: { sku, name: sku, basePrice: '1.00', ...data } as never })
      if (shelf) await db().stockLevel.create({ data: { productId: p.id, locationId: main, quantity: shelf, reserved: 0, available: shelf } })
      if (amazon) await db().stockLevel.create({ data: { productId: p.id, locationId: fba, quantity: amazon, reserved: 0, available: amazon } })
      for (const [units, euro, onTop] of layers) await db().stockCostLayer.create({ data: { productId: p.id, locationId: main, unitCost: euro, unitsReceived: Math.max(units, 1), unitsRemaining: units, freightCents: onTop ?? null } as never })
      return p
    }
    await make('TEST-YE-A-UNDONE', {}, 10, [[10, 10], [100, 50]])             // 100 taken back, still in the layers
    await make('TEST-YE-B-COUNTED', { costPrice: '12.50' }, 4, [])           // counted in by hand, in no layer
    await make('TEST-YE-C-AMAZON', {}, 0, [[0, 30]], 7)                      // sent to Amazon: its layer is used up
    await make('TEST-YE-D-NO-COST', {}, 3, [], 2)                            // nobody knows a cost
    await make('TEST-YE-E-RIGHT', {}, 5, [[5, 20, 150]])                     // right, with 1.50 of transport on top
    const moving = await make('TEST-YE-F-MOVING', {}, 2, [[6, 8]])           // 4 of 6 travel between two warehouses
    await make('TEST-YE-G-NOTHING', {}, 0, [[0, 5]])                         // nothing anywhere: not kept
    await db().stockTransfer.create({ data: { number: 'TEST-YE-T1', sourceLocationId: main, destinationLocationId: second, status: 'IN_TRANSIT', lines: { create: [{ productId: moving.id, quantity: 4, quantityShipped: 4 }] } } as never })
    await db().fbaInventoryDetail.create({ data: { sku: 'TEST-YE-C-AMAZON', marketplaceId: 'TESTMARKET', fulfillmentCenterId: 'TST1', condition: 'UNFULFILLABLE', quantity: 1 } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the check beside the year-end sum', () => {
  it('keeps what the layers have too many, what they miss, and the goods at Amazon; the sum is the old one', async () => {
    const answer = await save(2026)
    const row = await kept(2026)
    // The sum as before: every open layer at its price, the 100 that are gone too, transport left out.
    const sum = 10 * 1000 + 100 * 5000 + 5 * 2000 + 6 * 800
    expect([row.totalUnits, row.totalValueEurCents, answer.total]).toEqual([121, sum, { units: 121, valueEurCents: sum }])

    const average = (10 * 1000 + 100 * 5000) / 110
    expect(row.layerCheck).toMatchObject({
      layers: { units: 121, valueEurCents: sum }, onTopEurCents: 750,
      tooMany: { products: 1, units: 100, valueEurCents: Math.round(100 * average) },
      missing: { products: 2, units: 7, valueEurCents: 4 * 1250, withoutCost: { products: 1, units: 3 } },
    })
    expect(row.layerCheck.products.map((p: Json) => [p.sku, p.shelf, p.way, p.layers])).toEqual([
      ['TEST-YE-A-UNDONE', 10, 0, 110], ['TEST-YE-B-COUNTED', 4, 0, 0], ['TEST-YE-D-NO-COST', 3, 0, 0], ['TEST-YE-E-RIGHT', 5, 0, 5], ['TEST-YE-F-MOVING', 2, 4, 6],
    ])
    expect(row.amazonFba).toMatchObject({
      units: 9, valueEurCents: 7 * 3000, withoutCost: { products: 1, units: 2 },
      products: [{ sku: 'TEST-YE-C-AMAZON', units: 7, unitCents: 3000 }, { sku: 'TEST-YE-D-NO-COST', units: 2, unitCents: null }],
      amazonSays: [{ sku: 'TEST-YE-C-AMAZON', centre: 'TST1', condition: 'UNFULFILLABLE', units: 1 }],
    })
  })

  it('the check fails: the sum is saved all the same, and no older check stands beside it', async () => {
    broken.on = true
    const answer = await save(2026).finally(() => { broken.on = false })
    const row = await kept(2026)
    expect(answer.total.units).toBe(121)
    expect([row.totalUnits, row.layerCheck, row.amazonFba]).toEqual([121, null, null])
  })

  it('🔴 a second save, for example in January, loses nothing: the year that is replaced stands whole in the audit log', async () => {
    await save(2024)
    const first = await kept(2024)
    // Goods are sold in the new year, then somebody presses "Save a snapshot now" on the old year.
    const layer = await inside(() => db().stockCostLayer.findFirstOrThrow({ where: { unitsRemaining: 100 } }))
    await inside(() => db().stockCostLayer.update({ where: { id: layer.id }, data: { unitsRemaining: 0 } }))
    await save(2024)
    await inside(() => db().stockCostLayer.update({ where: { id: layer.id }, data: { unitsRemaining: 100 } }))
    const second = await kept(2024)
    expect([first.totalUnits, second.totalUnits]).toEqual([121, 21])

    const rows = await inside(() => db().auditLog.findMany({ where: { entityType: 'YearEndSnapshot' } })) as Json[]
    const of2024 = rows.filter((r) => r.before.year === 2024)
    expect(of2024).toHaveLength(1)
    expect(of2024[0]).toMatchObject({ action: 'replaced', after: { year: 2024, totalUnits: 21 } })
    expect(of2024[0].before).toMatchObject({ totalUnits: 121, totalValueEurCents: first.totalValueEurCents, notes: 'test', layerCheck: first.layerCheck, amazonFba: first.amazonFba })
    expect(of2024[0].before.byLocation).toEqual([expect.objectContaining({ units: 121 })])
    // The page says when the sum was really saved: a sum of January is not the one of 31 December.
    const { readYearEndSnapshot, yearEndSaved } = await import('./year-end-snapshot.service.js')
    const shown = { at: second.snapshotAt.toISOString(), valueEurCents: second.totalValueEurCents, by: 'system' }
    expect((await inside(() => readYearEndSnapshot(2024)))?.saved).toEqual(shown)
    expect(await inside(() => yearEndSaved(2024))).toEqual(shown)
    expect(await inside(() => yearEndSaved(1999))).toBeNull()
    // 🔴 Who pressed "Save a snapshot now" is kept, by name; a year from before the column says that nobody kept it.
    const { snapshotYearEndValuation } = await import('./year-end-snapshot.service.js')
    await inside(() => db().userProfile.create({ data: { id: 'person-year-end', email: 'anna.year@example.test', displayName: 'Anna Test' } as never }))
    await inside(() => snapshotYearEndValuation(2023, { by: 'person-year-end' }))
    expect((await inside(() => yearEndSaved(2023)))?.by).toBe('Anna Test')
    await inside(() => db().yearEndSnapshot.updateMany({ where: { year: 2023 }, data: { savedBy: null } }))
    expect((await inside(() => readYearEndSnapshot(2023)))?.saved?.by).toBeNull()
  })
})
