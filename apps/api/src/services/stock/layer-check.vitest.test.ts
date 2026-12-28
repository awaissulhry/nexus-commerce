/**
 * "Nexus says / the layers say" (layer-check.service.ts): the old cost layers that do not fit the shelves, put right by a person.
 * What the page shows as new is what the press saves; it moves no piece; a product that moved since is refused; Undo puts
 * exactly the same layers back, once, and not when somebody used them.
 *
 * Real SQL (PGlite with the production schema). The rows are made as the old code left them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { planTakeBack } from './stock-follow.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
vi.mock('../supply/supply-change.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), recheckSupply: vi.fn() }))

type Json = any
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const words = (error: unknown) => String(error)
let service: typeof import('./layer-check.service.js')
let main = ''
const sku = { undone: '', counted: '', nothing: '', right: '' }
const id: Record<keyof typeof sku, string> = { undone: '', counted: '', nothing: '', right: '' }

/** Pieces on the shelf, and layers [pieces left, euro, movement] with the oldest first. */
async function product(key: keyof typeof sku, shelf: number, layers: Array<[number, number, string?]>, data: Record<string, unknown> = {}) {
  sku[key] = `TEST-LAYER-${key}-${randomUUID().slice(0, 6)}`
  const p = await db().product.create({ data: { sku: sku[key], name: key, basePrice: '1.00', costingMethod: 'FIFO', totalStock: shelf, ...data } as never })
  id[key] = p.id
  await db().stockLevel.create({ data: { productId: p.id, locationId: main, quantity: shelf, reserved: 0, available: shelf } })
  for (const [i, [units, euro, stockMovementId]] of layers.entries()) {
    await db().stockCostLayer.create({ data: { productId: p.id, locationId: main, unitCost: euro, unitsReceived: units, unitsRemaining: units, stockMovementId: stockMovementId ?? null, receivedAt: new Date(Date.UTC(2026, 0, 1 + i)) } as never })
  }
}
const layers = (key: keyof typeof sku) => inside(async () => (await db().stockCostLayer.findMany({ where: { productId: id[key] }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] })) as Json[])
const pieces = async (key: keyof typeof sku) => (await layers(key)).map((l) => [l.unitsReceived, l.unitsRemaining])
const read = () => inside(() => service.readLayerCheck())
const rowOf = async (key: keyof typeof sku) => (await read()).rows.find((r) => r.sku === sku[key])!
const ask = (r: Json) => ({ productId: r.productId, shelf: r.shelf, way: r.way, layers: r.layers })
const match = (rows: Json[]) => inside(() => service.matchLayers(rows.map(ask), 'u-anna', words))
const undo = (ids: string[]) => inside(() => service.undoMatches(ids, 'u-anna', words))

beforeAll(async () => {
  database = await formulaDatabase()
  main = await inside(async () => (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LAYER', name: 'Main' } })).id)
  service = await import('./layer-check.service.js')
}, 240_000)
afterAll(async () => { await database?.close() })

beforeEach(async () => {
  await inside(async () => {
    // 100 received by mistake at 50 and taken back, as the old code did it: the layer stayed.
    const movement = randomUUID()
    await product('undone', 10, [[10, 10], [100, 50, movement]])
    const s: Json = await db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'ARRIVED', items: { create: [{ productId: id.undone, sku: sku.undone, quantityExpected: 100 }] } } as never, include: { items: true } })
    const item = s.items[0].id
    const receipt = await db().inboundReceipt.create({ data: { inboundShipmentItemId: item, quantity: 100, stockMovementId: movement, receivedBy: 'test' } as never })
    await db().inboundReceipt.create({ data: { inboundShipmentItemId: item, quantity: -100, idempotencyKey: `undo:${receipt.id}`, receivedBy: 'test' } as never })
    await product('counted', 7, [[4, 20]])
    await product('nothing', 3, [])
    await product('right', 5, [[5, 9]])
  })
})

describe('which layers get smaller', () => {
  const l = (key: string, received: number, remaining: number) => ({ id: key, stockMovementId: `m-${key}`, unitsReceived: received, unitsRemaining: remaining })
  it('the receipt that was never there first, its sold pieces out of the oldest', () => {
    expect(planTakeBack([l('a', 10, 10), l('b', 20, 15)], 20, ['m-b'])).toEqual({ changed: [l('a', 10, 5), l('b', 0, 0)], uncovered: 0 })
    expect(planTakeBack([l('a', 10, 3), l('b', 20, 2)], 9, [])).toEqual({ changed: [l('a', 10, 0), l('b', 20, 0)], uncovered: 4 })
  })
})

describe('Nexus says / the layers say', () => {
  it('names the products that differ with old and new value; a product that agrees is not in the list', async () => {
    const { rows, agreeing } = await read()
    expect(agreeing).toBeGreaterThan(0)
    expect(rows.some((r) => r.sku === sku.right)).toBe(false)
    expect(await rowOf('undone')).toMatchObject({ shelf: 10, layers: 110, difference: 100, layersValueCents: 510_000, afterValueCents: 10_000, withoutCost: false })
    expect(await rowOf('counted')).toMatchObject({ shelf: 7, layers: 4, difference: -3, layersValueCents: 8000, afterValueCents: 14_000, withoutCost: false })
    expect(await rowOf('nothing')).toMatchObject({ shelf: 3, layers: 0, difference: -3, layersValueCents: 0, afterValueCents: 0, withoutCost: true })
  })

  it('saves exactly what it showed, moves no piece, leaves a line without euro in the ledger, and Undo puts the same layers back once', async () => {
    const shown = [await rowOf('undone'), await rowOf('counted'), await rowOf('nothing')]
    const old = [await pieces('undone'), await pieces('counted')]
    const results = await match(shown) as Json[]
    expect(results.map((r) => [r.ok, r.piecesAfter, r.afterValueCents])).toEqual(shown.map((r) => [true, r.shelf, r.afterValueCents]))
    expect(await pieces('undone')).toEqual([[10, 10], [0, 0]])
    expect((await layers('nothing')).map((l) => [l.unitsRemaining, l.costUnsure])).toEqual([[3, 'NO_COST']])
    const level = await inside(() => db().stockLevel.findFirstOrThrow({ where: { productId: id.undone } })) as Json
    expect(level.quantity).toBe(10)
    const line = await inside(() => db().stockMovement.findFirstOrThrow({ where: { productId: id.undone, referenceType: 'CostLayers' } })) as Json
    expect(line).toMatchObject({ change: 0, balanceAfter: 10, actor: 'u-anna', notes: 'Cost layers put right: 110 → 10 pieces' })
    expect(await inside(() => db().outboundSyncQueue.count())).toBe(0)
    // The audit log is read by people who may not see costs: pieces only.
    const audit = await inside(() => db().auditLog.findMany({ where: { entityType: 'CostLayers' } })) as Json[]
    expect(audit).toHaveLength(3)
    expect(JSON.stringify(audit)).not.toMatch(/cents|euro|cost"/i)
    // Pressed again with the old numbers: refused.
    expect((await match(shown.slice(0, 1)) as Json[])[0]).toMatchObject({ ok: false, code: 'MOVED' })

    const ids = results.map((r) => r.repairId)
    expect((await undo(ids)).map((r) => r.ok)).toEqual([true, true, true])
    expect([await pieces('undone'), (await pieces('counted')).slice(0, 1)]).toEqual(old)
    expect((await rowOf('counted'))).toMatchObject({ layers: 4, layersValueCents: 8000 })
    expect((await undo(ids.slice(0, 1)) as Json[])[0]).toMatchObject({ ok: false, code: 'DONE' })
  })

  it('refuses a product that moved since the person looked, and an Undo of a layer that a sale used', async () => {
    const seen = await rowOf('counted')
    const { applyStockMovement } = await import('../stock-movement.service.js')
    const sell = (productId: string) => inside(() => applyStockMovement({ productId, locationId: main, change: -1, reason: 'WRITE_OFF', actor: 'test' }))
    await sell(id.counted)
    const before = await pieces('counted')
    expect((await match([seen]) as Json[])[0]).toMatchObject({ ok: false, code: 'MOVED' })
    expect(await pieces('counted')).toEqual(before)

    // The new layer was used by a sale: it cannot be taken away any more.
    const [made] = await match([await rowOf('nothing')]) as Json[]
    await sell(id.nothing)
    expect((await undo([made.repairId]) as Json[])[0]).toMatchObject({ ok: false, code: 'USED' })
    expect(await pieces('nothing')).toEqual([[3, 2]])
    // A sale out of another layer does not stand in the way: only the layers of the step go back.
    const [shrunk] = await match([await rowOf('undone')]) as Json[]
    await sell(id.undone)
    expect((await undo([shrunk.repairId]) as Json[])[0]).toMatchObject({ ok: true })
    expect(await pieces('undone')).toEqual([[10, 9], [100, 100]])
  })
})
