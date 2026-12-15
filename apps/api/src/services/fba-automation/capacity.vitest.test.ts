/**
 * FBA v3 FB-17b — capacity.service: the capacity left this month and whether a plan fits, read from Nexus.
 *
 *   at Amazon  the market's AMAZON_FBA pool StockLevel.quantity × the product's unit m³ (dimUnit honoured).
 *   booked     an open plan: its packed boxes (every one measured), else its carton plan (`packing` boxes), else its units;
 *              AT_AMAZON counts sent − received; DRAFT / CANCELLED / CLOSED and the plan asked about do not count.
 *   unknown    no pool for the market, a product with no size, no month typed → null with the words.
 *   Today      at Amazon / booked / left per typed type, comingLater emptied.
 *
 * Real SQL (PGlite with the production schema and row-level security).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, fbaInboundQueue: queue, redis: { connection: null } }
})

import { capacityForPlan, capacityViewOfPlan, readCapacityState } from './capacity.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const NOW = new Date('2026-12-15T10:00:00.000Z')
const AMAZON_IT = 'APJ6JRA9NG5V4'
const ids = { a: '', b: '', nosize: '', pool: '' }

const typeCapacity = (m3ByType: Record<string, number> | null) => inside(async () => {
  await db().fbaMarketSetting.deleteMany({ where: { marketplace: 'IT' } })
  if (m3ByType) await db().fbaMarketSetting.create({ data: { marketplace: 'IT', capacity: { '2026-12': { m3ByType, enteredAt: '2026-12-10T09:00:00.000Z', enteredBy: 'u-owner' } }, updatedBy: 'u-owner' } as never })
})
const plan = (status: string, lines: Array<[string, number]>, packing: unknown = null) => inside(async () => {
  const row = await db().fbaInboundPlanV2.create({ data: { source: 'automation', status, marketplaceId: AMAZON_IT, packing } as never })
  for (const [productId, quantity] of lines) await db().fbaInboundPlanLine.create({ data: { planRowId: row.id, productId, quantity, looseUnits: quantity } as never })
  return row.id
})
const standard = async () => (await inside(() => readCapacityState('IT', NOW))).left.types.find((t) => t.type === 'STANDARD')!

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    // A: 0.01 m³ a unit (cm). B: 0.006 m³ (typed in mm). NOSIZE: no size.
    ids.a = (await db().product.create({ data: { sku: 'CAP-A', name: 'Cap A', basePrice: '10.00', weightValue: '1', weightUnit: 'kg', dimLength: '40', dimWidth: '25', dimHeight: '10', dimUnit: 'cm' } as never })).id
    ids.b = (await db().product.create({ data: { sku: 'CAP-B', name: 'Cap B', basePrice: '10.00', weightValue: '500', weightUnit: 'g', dimLength: '300', dimWidth: '200', dimHeight: '100', dimUnit: 'mm' } as never })).id
    ids.nosize = (await db().product.create({ data: { sku: 'CAP-NOSIZE', name: 'Cap no size', basePrice: '10.00' } as never })).id
    ids.pool = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon EU FBA', servesMarketplaces: ['IT', 'DE'] } as never })).id
    // At Amazon: 100 × A = 1.00 m³.
    await db().stockLevel.create({ data: { locationId: ids.pool, productId: ids.a, quantity: 100, reserved: 0, available: 100 } as never })
  })
  await typeCapacity({ STANDARD: 10 })
})
afterAll(async () => { await database?.close() })
beforeEach(async () => {
  await inside(() => db().fbaInboundPlanV2.updateMany({ where: {}, data: { status: 'CANCELLED' } }))
})

describe('readCapacityState', () => {
  it('at Amazon from the pool, nothing booked: left = typed − at Amazon', async () => {
    expect(await standard()).toEqual({ type: 'STANDARD', limitM3: 10, atAmazonM3: 1, bookedM3: 0, leftM3: 9, unknown: null })
  })

  it('booked: units (no boxes), the carton plan, packed boxes; AT_AMAZON counts what is not received; DRAFT does not count', async () => {
    await plan('QUEUED', [[ids.b, 100]]) // 100 × 0.006 = 0.60 m³
    await plan('DRAFT', [[ids.a, 500]])
    await plan('READY_TO_SHIP', [[ids.a, 10]], { packingOptionId: 'po', fees: [], sentAt: null, groups: [{ packingGroupId: 'g', items: [], boxes: [{ kind: 'case', packingGroupId: 'g', quantity: 2, lengthCm: 100, widthCm: 50, heightCm: 20, weightKg: 10, items: [{ productId: ids.a, msku: 'A', quantity: 5 }] }] }] }) // 2 × 0.1 = 0.20
    const packed = await plan('BOXES', [[ids.a, 3]], { packingOptionId: 'po', fees: [], sentAt: null, groups: [{ packingGroupId: 'g', items: [], boxes: [{ kind: 'mixed', packingGroupId: 'g', quantity: 1, lengthCm: 200, widthCm: 100, heightCm: 100, weightKg: 10, items: [{ productId: ids.a, msku: 'A', quantity: 3 }] }] }] })
    await inside(() => db().fbaPackedBox.create({ data: { planId: packed, boxNumber: 1, contents: [{ productId: ids.a, sku: 'CAP-A', msku: 'A', fnsku: null, units: 3 }], lengthCm: '50', widthCm: '40', heightCm: '30', packedBy: 'u-anna', state: 'PACKED' } as never })) // 0.06, not the 2.00 of the carton plan
    const receiving = await plan('AT_AMAZON', [[ids.a, 40]])
    const shipment = await inside(() => db().fBAShipment.create({ data: { shipmentId: 'FBA-CAP-1', planRowId: receiving, destinationFC: 'MXP5', status: 'RECEIVING' } as never }))
    await inside(() => db().fBAShipmentItem.create({ data: { shipmentId: shipment.id, productId: ids.a, quantitySent: 40, quantityReceived: 30 } as never })) // 10 × 0.01 = 0.10
    expect(await standard()).toMatchObject({ atAmazonM3: 1, bookedM3: 0.96, leftM3: 8.04, unknown: null })
  })

  it('a booked SKU with no size: booked and left unknown, the SKU named; the plan asked about is never booked', async () => {
    const other = await plan('QUEUED', [[ids.nosize, 2]])
    expect(await standard()).toMatchObject({ bookedM3: null, leftM3: null, unknown: 'booked: CAP-NOSIZE has no unit size' })
    expect((await inside(() => readCapacityState('IT', NOW, { notPlanRowId: other }))).left.types[0]).toMatchObject({ bookedM3: 0, leftM3: 9 })
  })

  it('no pool serving the market → at Amazon unknown', async () => {
    const fr = await inside(() => readCapacityState('FR', NOW, { readiness: { marketplace: 'FR', termsAccepted: true, palletConfirmed: false, boxContentMode: 'API', capacity: { month: '2026-12', m3ByType: { STANDARD: 5 }, enteredAt: NOW.toISOString(), staleDays: 0, stale: false } } }))
    expect(fr.left.types[0]).toMatchObject({ atAmazonM3: null, leftM3: null, unknown: 'at Amazon: no Amazon FBA stock location serves FR' })
  })
})

describe('capacityForPlan', () => {
  it('fits / does not fit / not known', async () => {
    const send = await plan('WAITING_FOR_CHOICE', [[ids.b, 1000]]) // 6.00 m³ of 9.00 left
    expect(await inside(() => capacityForPlan({ market: 'IT', planRowId: send }, NOW))).toMatchObject({ fits: true, needM3ByType: { STANDARD: 6 }, words: 'Fits the capacity left in IT 2026-12: STANDARD: the send needs 6.00 m³, 9.00 m³ left of 10.00 m³' })
    const big = await plan('WAITING_FOR_CHOICE', [[ids.b, 2000]]) // 12.00 m³ (the first send is now booked: 3.00 left)
    expect(await inside(() => capacityForPlan({ market: 'IT', planRowId: big }, NOW))).toMatchObject({ fits: false, words: 'Does not fit the capacity left in IT 2026-12: STANDARD: the send needs 12.00 m³, 3.00 m³ left of 10.00 m³' })
    await typeCapacity(null)
    expect(await inside(() => capacityForPlan({ market: 'IT', planRowId: send }, NOW))).toMatchObject({ fits: null, words: 'No capacity typed for this month in IT: type it in FBA settings' })
    await typeCapacity({ STANDARD: 10 })
  })
})

describe('capacityViewOfPlan (FB-21, a draft in the send window)', () => {
  it('the draft\'s m³ per type next to this month; no size → need null; no month → no limit; a plan that is gone → null', async () => {
    const draft = await plan('DRAFT', [[ids.b, 100]])
    expect(await inside(() => capacityViewOfPlan({ market: 'IT', planRowId: draft }, NOW))).toEqual({
      market: 'IT', month: '2026-12', stale: false, staleDays: 5, fits: true,
      words: 'Fits the capacity left in IT 2026-12: STANDARD: the send needs 0.60 m³, 9.00 m³ left of 10.00 m³',
      types: [{ type: 'STANDARD', needM3: 0.6, limitM3: 10, atAmazonM3: 1, bookedM3: 0, leftM3: 9, unknown: null }],
    })
    const vague = await plan('DRAFT', [[ids.b, 100], [ids.nosize, 1]])
    expect(await inside(() => capacityViewOfPlan({ market: 'IT', planRowId: vague }, NOW))).toMatchObject({
      fits: null, types: [{ type: 'STANDARD', needM3: null, leftM3: 9, unknown: 'the send: CAP-NOSIZE has no unit size' }],
    })
    await typeCapacity(null)
    expect(await inside(() => capacityViewOfPlan({ market: 'IT', planRowId: draft }, NOW))).toMatchObject({
      month: null, fits: null, types: [{ type: 'STANDARD', needM3: 0.6, limitM3: null, leftM3: null }],
    })
    await typeCapacity({ STANDARD: 10 })
    expect(await inside(() => capacityViewOfPlan({ market: 'IT', planRowId: 'gone' }, NOW))).toBeNull()
  })
})

describe('Today', () => {
  it('fills at Amazon, booked and left per typed type and empties comingLater', async () => {
    const today = await import('./today.service.js')
    const { marketReadiness } = await import('./market-settings.service.js')
    await inside(() => db().fbaAutomationRule.create({ data: { name: 'IT', level: 'PROPOSE', market: 'IT', trigger: {}, createdBy: 'owner@example.test' } as never }))
    const t = await inside(() => today.fbaToday({ actor: 'owner@example.test', userId: 'u-owner', isOwner: true }, NOW, {
      ...today.DEFAULT_TODAY_DEPS,
      readSupply: async () => ({ statuses: [], warnings: [] }) as never,
      readiness: (market, now) => marketReadiness(LEGACY_WORKSPACE_ID, market, now),
      businessLevel: async () => 'PROPOSE',
    }))
    expect(t.capacity.comingLater).toEqual({})
    expect(t.capacity.markets.find((m) => m.market === 'IT')!.types).toEqual([{ type: 'STANDARD', limitM3: 10, atAmazonM3: 1, bookedLastNightM3: 0, leftM3: 9, unknown: null }])
  })
})
