/**
 * Change history — the same step of the stock is taken back by several people at the same moment, on a REAL multi-connection
 * PostgreSQL (on one connection the presses queue up, and the look before the write can never be too old). A step goes back
 * once; two different steps both go back. Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const viewer = { userId: 'person-1', can: () => true, seesMoney: true, bulk: {} } as never

describe.skipIf(!concurrentDatabaseUrl())(`Undo at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  let place = ''
  beforeAll(async () => {
    database = await concurrentDatabase({ maxConnections: 16 })
    place = (await inside(() => database.client.stockLocation.create({ data: { code: 'T-MAIN', name: 'Main store', type: 'WAREHOUSE' } as never }))).id
  }, 180_000)
  afterAll(async () => { await database?.close() }, 60_000)

  const start = async (sku: string, pieces: number) => {
    const id = (await inside(() => database.client.product.create({ data: { sku, name: sku, basePrice: 49, totalStock: pieces } as never }))).id
    await inside(() => database.client.stockLevel.create({ data: { productId: id, locationId: place, quantity: pieces, available: pieces } as never }))
    return id
  }
  const step = async (productId: string, change: number) => {
    const { applyStockMovement } = await import('../stock-movement.service.js')
    return ((await inside(() => applyStockMovement({ productId, locationId: place, change, reason: 'MANUAL_ADJUSTMENT', actor: 'person-1' } as never))) as { id: string }).id
  }
  const pieces = (productId: string) => inside(async () => (await database.client.stockLevel.findFirstOrThrow({ where: { productId } })).quantity)

  it('eight presses on one step: 10 + 3 is 10 again, never 7', async () => {
    const { runUndo } = await import('./undo.service.js')
    for (let round = 0; round < 3; round++) {
      const product = await start(`RACE-ONE-${round}`, 10)
      const id = `stock:${await step(product, 3)}`
      const answers = await Promise.all(Array.from({ length: 8 }, () => inside(() => runUndo(id, viewer, true))))
      expect([await pieces(product), answers.filter((a) => a.ok).length]).toEqual([10, 1])
      expect(await inside(() => database.client.auditLog.count({ where: { entityType: 'Undo', entityId: id } }))).toBe(1)
    }
  }, 60_000)

  it('two steps of one product at once: both go back, and the words say the true number', async () => {
    const { runUndo } = await import('./undo.service.js')
    const product = await start('RACE-TWO', 10)
    const ids = [await step(product, 3), await step(product, -4)]
    const answers = await Promise.all(ids.map((id) => inside(() => runUndo(`stock:${id}`, viewer, true))))
    expect(answers.every((a) => a.ok)).toBe(true)
    expect(await pieces(product)).toBe(10)
    expect(answers.map((a) => a.words)).toContain('The stock is 10 now.')
  }, 60_000)

  it('a step up whose pieces are sold: refused in words, nothing moves', async () => {
    const { runUndo } = await import('./undo.service.js')
    const product = await start('RACE-SOLD', 0)
    const id = await step(product, 5)
    await step(product, -4)
    expect(await inside(() => runUndo(`stock:${id}`, viewer, true))).toMatchObject({ ok: false, status: 409, words: 'The stock would fall under 0. Count it instead.' })
    expect(await pieces(product)).toBe(1)
  }, 60_000)
})
