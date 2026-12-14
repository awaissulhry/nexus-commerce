/**
 * resolveServiceMap — which Sendcloud service a parcel gets from the carrier's mappings. Outbound v2 (Add mapping lets a
 * warehouse map "any market"): a warehouse's any-market mapping is used for an order WITH a market, after the exact
 * market + warehouse row and before the warehouse-less rows. Prisma is a stand-in.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { marketplace: string; warehouseId: string | null; externalId: string }
let rows: Row[] = []
const findFirst = vi.fn(async ({ where }: { where: { marketplace: string; warehouseId: string | null } }) => {
  const hit = rows.find((r) => r.marketplace === where.marketplace && r.warehouseId === where.warehouseId)
  return hit ? { service: { externalId: hit.externalId } } : null
})
vi.mock('../../db.js', () => ({
  default: {
    carrier: { findUnique: vi.fn(async () => ({ id: 'c1', defaultServiceMap: null, preferences: { autoTierEnabled: false } })) },
    carrierServiceMapping: { findFirst: (args: never) => findFirst(args) },
  },
}))

const { resolveServiceMap } = await import('./index.js')

describe('resolveServiceMap', () => {
  beforeEach(() => { rows = []; findFirst.mockClear() })

  it('uses a warehouse mapping for any market when the order has a market', async () => {
    rows = [{ marketplace: 'GLOBAL', warehouseId: 'wh-north', externalId: '101' }]
    expect(await resolveServiceMap('AMAZON', 'IT', 'wh-north')).toBe(101)
  })

  it('the exact market + warehouse row wins over the warehouse any-market row', async () => {
    rows = [
      { marketplace: 'GLOBAL', warehouseId: 'wh-north', externalId: '101' },
      { marketplace: 'IT', warehouseId: 'wh-north', externalId: '102' },
    ]
    expect(await resolveServiceMap('AMAZON', 'IT', 'wh-north')).toBe(102)
  })

  it('the warehouse any-market row wins over the warehouse-less rows', async () => {
    rows = [
      { marketplace: 'IT', warehouseId: null, externalId: '201' },
      { marketplace: 'GLOBAL', warehouseId: 'wh-north', externalId: '101' },
    ]
    expect(await resolveServiceMap('AMAZON', 'IT', 'wh-north')).toBe(101)
  })

  it('another warehouse\'s any-market row is never used', async () => {
    rows = [{ marketplace: 'GLOBAL', warehouseId: 'wh-north', externalId: '101' }, { marketplace: 'IT', warehouseId: null, externalId: '201' }]
    expect(await resolveServiceMap('AMAZON', 'IT', 'wh-main')).toBe(201)
  })

  it('asks in order: exact, warehouse any-market, market, any market', async () => {
    expect(await resolveServiceMap('AMAZON', 'IT', 'wh-north')).toBeNull()
    expect(findFirst.mock.calls.map(([a]) => [a.where.marketplace, a.where.warehouseId])).toEqual([
      ['IT', 'wh-north'], ['GLOBAL', 'wh-north'], ['IT', null], ['GLOBAL', null],
    ])
  })
})
