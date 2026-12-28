/** The chart of the supply story: pieces at the end of each day, own and Amazon. A day nobody can know is null, never 0. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, k) => Reflect.get(state.db.client, k) }) }))
import { daysOf, readSupplyDays, type LevelHistory } from './supply-days.service.js'

const DAYS = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']
const level = (over: Partial<LevelHistory> & { moves?: Record<string, number> } = {}): LevelHistory => {
  const changes = new Map(Object.entries(over.moves ?? {}))
  return { side: 'own', quantity: 0, first: null, changes, booked: [...changes.values()].reduce((a, b) => a + b, 0), ...over }
}
const own = (levels: LevelHistory[]) => daysOf(DAYS, levels).days.map((d) => d.own)

describe('the days from the levels', () => {
  it('🔴 walks back from today; before the first movement the day is a gap, not 0', () => {
    const l = level({ quantity: 7, first: { day: '2026-12-11', before: 0 }, moves: { '2026-12-11': 10, '2026-12-13': -3 } })
    expect(daysOf(DAYS, [l])).toEqual({ sure: true, days: [null, 10, 10, 7, 7].map((n, i) => ({ day: DAYS[i], own: n, amazon: null })) })
  })
  it('sold out is 0, not a gap', () => {
    expect(own([level({ quantity: 0, first: { day: '2026-12-10', before: 0 }, moves: { '2026-12-10': 4, '2026-12-12': -4 } })])).toEqual([4, 4, 0, 0, 0])
  })
  it('🔴 a second warehouse that began at 0 leaves the older days; one that already held pieces makes them gaps', () => {
    const main = level({ quantity: 5, first: { day: '2026-12-10', before: 0 }, moves: { '2026-12-10': 5 } })
    expect(own([main, level({ quantity: 2, first: { day: '2026-12-13', before: 0 }, moves: { '2026-12-13': 2 } })])).toEqual([5, 5, 5, 7, 7])
    expect(own([main, level({ quantity: 6, first: { day: '2026-12-13', before: 4 }, moves: { '2026-12-13': 2 } })])).toEqual([null, null, null, 11, 11])
    expect(own([main, level({ quantity: 6, first: { day: '2026-12-13', before: null }, moves: { '2026-12-13': 2 } })])).toEqual([null, null, null, 11, 11])
  })
  it('pieces nobody booked: only today is known, and the days are not sure', () => {
    expect(daysOf(DAYS, [level({ quantity: 3 })])).toMatchObject({ sure: false, days: [{ own: null }, { own: null }, { own: null }, { own: null }, { own: 3 }] })
    expect(daysOf(DAYS, [level({ quantity: 9, first: { day: '2026-12-10', before: 0 }, moves: { '2026-12-10': 5 } })]).sure).toBe(false)
  })
  it('a day that would be below 0 is not known', () => {
    expect(own([level({ quantity: 1, first: { day: '2026-12-10', before: 0 }, moves: { '2026-12-10': 1, '2026-12-13': 4 } })])).toEqual([null, null, null, 1, 1])
  })
})

describe('the read', () => {
  const OTHER = 'supply-days-other'
  const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
  const inside = <T>(ws: string, work: () => Promise<T>) => withWorkspace({ workspaceId: ws, actorUserId: null, membershipId: null, roleKeys: [] }, work)
  const db = () => state.db.client
  const NOW = new Date('2026-12-28T09:00:00.000Z')
  let mine = '', theirs = ''
  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    state.db = await formulaDatabase()
    await state.db.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second', 'active', 'test', '${OTHER}', CURRENT_TIMESTAMP)`)
    const make = (ws: string, own: number) => inside(ws, async () => {
      const p = await db().product.create({ data: { sku: 'GLV-M', name: 'Test gloves', basePrice: 10 } })
      const main = await db().stockLocation.create({ data: { code: 'MAIN', name: 'Main', type: 'WAREHOUSE' } })
      const fba = await db().stockLocation.create({ data: { code: 'FBA', name: 'Amazon', type: 'AMAZON_FBA' } })
      const shop = await db().stockLocation.create({ data: { code: 'SHOPIFY', name: 'Shop', type: 'SHOPIFY_LOCATION' } })
      const move = (locationId: string, change: number, quantityBefore: number, at: string) => db().stockMovement.create({ data: { productId: p.id, locationId, change, balanceAfter: 0, quantityBefore, reason: 'MANUAL_ADJUSTMENT', createdAt: new Date(at) } })
      await db().stockLevel.createMany({ data: [{ productId: p.id, locationId: main.id, quantity: own, available: own }, { productId: p.id, locationId: fba.id, quantity: 6, available: 6 }, { productId: p.id, locationId: shop.id, quantity: 99, available: 99 }] })
      await move(main.id, own + 2, 0, '2026-12-01T10:00:00Z')
      // 23:30 UTC on the 26th is the 27th in Rome.
      await move(main.id, -2, own + 2, '2026-12-26T23:30:00Z')
      await move(fba.id, 6, 0, '2026-12-20T10:00:00Z')
      return p.id as string
    })
    mine = await make(LEGACY_WORKSPACE_ID, 8)
    theirs = await make(OTHER, 50)
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await state.db?.close()
  }, 30_000)

  it('🔴 own and Amazon apart, the days of the business, no shop number, and only this business', async () => {
    const r = await inside(LEGACY_WORKSPACE_ID, () => readSupplyDays(mine, '30', NOW))
    const at = (day: string) => { const d = r.days.find((x) => x.day === day)!; return [d.own, d.amazon] }
    expect([r.days.length, r.days[0]!.day, r.days[29]!.day, r.sure]).toEqual([30, '2026-11-29', '2026-12-28', true])
    expect([at('2026-11-30'), at('2026-12-01'), at('2026-12-19'), at('2026-12-20'), at('2026-12-26'), at('2026-12-27'), at('2026-12-28')]).toEqual([[null, null], [10, null], [10, null], [10, 6], [10, 6], [8, 6], [8, 6]])
    await expect(inside(LEGACY_WORKSPACE_ID, () => readSupplyDays(theirs, '30', NOW))).rejects.toMatchObject({ status: 404 })
    expect((await inside(OTHER, () => readSupplyDays(theirs, null, NOW))).days).toHaveLength(90)
    await expect(inside(LEGACY_WORKSPACE_ID, () => readSupplyDays(mine, '31', NOW))).rejects.toMatchObject({ status: 400 })
  })
})
