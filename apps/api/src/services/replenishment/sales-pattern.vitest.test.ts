/** Which SKUs sell much slower than before, and how steady a SKU sells (XYZ). Two businesses with the same SKUs, business profiles ON. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, k) => Reflect.get(state.db.client, k) }) }))
import { readSalesFalls, readSteadiness, steadinessOf } from './sales-pattern.service.js'

const OTHER = 'sales-pattern-other'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(ws: string, work: () => Promise<T>) => withWorkspace({ workspaceId: ws, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => state.db.client
// Monday morning. The last sales came in on Saturday the 26th: Sunday's are missing, and that is no fall.
const NOW = new Date('2026-12-28T07:00:00.000Z')
const LAST = new Date('2026-12-26T00:00:00.000Z')
const day = (before: number) => new Date(LAST.getTime() - before * 86_400_000)
const each = (from: number, to: number, units: number) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [from + i, units]))
const ids = new Map<string, string>()

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  state.db = await formulaDatabase()
  await state.db.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second', 'active', 'test', '${OTHER}', CURRENT_TIMESTAMP)`)
  const product = async (ws: string, sku: string, sold: Record<number, number>, stock: number, over: object = {}) => {
    const p = await db().product.create({ data: { sku, name: `Jacket ${sku}`, basePrice: 100, ...over } })
    ids.set(`${ws}:${sku}`, p.id)
    await db().dailySalesAggregate.createMany({ data: Object.entries(sold).map(([ago, unitsSold]) => ({ sku, channel: 'AMAZON', marketplace: 'IT', day: day(Number(ago)), unitsSold })) })
    const main = (await db().stockLocation.findFirst({ where: { code: 'MAIN' } })) ?? (await db().stockLocation.create({ data: { code: 'MAIN', name: 'Main', type: 'WAREHOUSE' } }))
    if (stock) await db().stockLevel.create({ data: { productId: p.id, locationId: main.id, quantity: stock, available: stock } })
  }
  await inside(LEGACY_WORKSPACE_ID, async () => {
    await product(LEGACY_WORKSPACE_ID, 'FALL', { ...each(7, 29, 4), 2: 7 }, 5, { abcClass: 'A' }) // 4 a day → 1 a day
    await product(LEGACY_WORKSPACE_ID, 'FALL-OUT', each(7, 29, 2), 0) // 2 a day → 0, and nothing lies anywhere
    await product(LEGACY_WORKSPACE_ID, 'HALF-PLUS', { ...each(7, 29, 2), ...each(0, 6, 1), 1: 2 }, 5) // more than half: no fall
    await product(LEGACY_WORKSPACE_ID, 'SLOW', { 9: 1, 20: 1 }, 5) // too few pieces to say anything
    await product(LEGACY_WORKSPACE_ID, 'OFF', each(7, 29, 9), 5, { status: 'INACTIVE' })
    await product(LEGACY_WORKSPACE_ID, 'STEADY', each(0, 90, 1), 5, { abcClass: 'B' })
    await product(LEGACY_WORKSPACE_ID, 'YOUNG', each(0, 40, 1), 5) // first sale 41 days ago: 6 weeks
    await product(LEGACY_WORKSPACE_ID, 'ONCE', { 45: 30, 300: 1 }, 5)
    await product(LEGACY_WORKSPACE_ID, 'NEVER', {}, 5)
  })
  await inside(OTHER, () => product(OTHER, 'FALL', each(0, 90, 4), 5))
}, 180_000)
afterAll(async () => {
  if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
  else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
  await state.db?.close()
}, 30_000)

describe('falls in sales', () => {
  it('🔴 at most half as fast as in the weeks before, the biggest loss first; a day whose sales are not in yet is no fall', async () => {
    const r = await inside(LEGACY_WORKSPACE_ID, () => readSalesFalls(NOW))
    expect(r.falls.map((f) => [f.sku, f.perDayBefore, f.perDayNow, f.out])).toEqual([['FALL', 4, 1, false], ['FALL-OUT', 2, 0, true]])
    expect([r.total, r.upTo]).toEqual([2, '2026-12-26'])
    expect((await inside(OTHER, () => readSalesFalls(NOW))).falls).toEqual([])
  })
})

describe('how steady a SKU sells', () => {
  it('the coefficient of variation of the weeks: X up to 0.5, Y up to 1, Z above; fewer than 8 weeks or no sale has no class', () => {
    expect(steadinessOf([7, 7, 7, 7, 7, 7, 7, 7])).toEqual({ xyz: 'X', cv: 0, perWeek: 7 })
    expect(steadinessOf([15, 5, 15, 5, 15, 5, 15, 5])).toMatchObject({ xyz: 'X', cv: 0.5 })
    expect(steadinessOf([20, 0, 20, 0, 20, 0, 20, 0])).toMatchObject({ xyz: 'Y', cv: 1 })
    expect(steadinessOf([30, 0, 0, 0, 0, 0, 0, 0])).toMatchObject({ xyz: 'Z' })
    expect(steadinessOf([7, 7, 7, 7, 7, 7, 7])).toMatchObject({ xyz: null, cv: null })
    expect(steadinessOf(Array(13).fill(0))).toEqual({ xyz: null, cv: null, perWeek: 0 })
  })
  it('🔴 each SKU with its class, its weeks from its first sale on, and only this business', async () => {
    const r = await inside(LEGACY_WORKSPACE_ID, () => readSteadiness(NOW))
    const of = (sku: string) => { const x = r.items.find((i) => i.productId === ids.get(`${LEGACY_WORKSPACE_ID}:${sku}`))!; return [x.abc, x.xyz, x.cv, x.weeks] }
    expect([r.upTo, r.weeks, r.minWeeks]).toEqual(['2026-12-26', 13, 8])
    expect(of('STEADY')).toEqual(['B', 'X', 0, 13])
    expect(of('YOUNG')).toEqual([null, null, null, 6])
    expect(of('ONCE')).toEqual([null, 'Z', 3.46, 13])
    expect(of('NEVER')).toEqual([null, null, null, 0])
    expect(r.items.some((i) => i.productId === ids.get(`${LEGACY_WORKSPACE_ID}:OFF`))).toBe(false)
    expect((await inside(OTHER, () => readSteadiness(NOW))).items).toMatchObject([{ productId: ids.get(`${OTHER}:FALL`), xyz: 'X' }])
  })
})
