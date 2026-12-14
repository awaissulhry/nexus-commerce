/**
 * ISR v2 RP-3b — Claude's upsert-supplier never touches a supplier's auto-PO opt-in (`autoTrigger*`). Pinned here so
 * the new opt-in writer (PATCH /api/fulfillment/suppliers/:id/auto-po, a person with replenishment.run) stays the only
 * path that sets them.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - The tool's input has no autoTrigger* argument; sent anyway, they are dropped before the handler sees them.
 *   - A request that names only autoTrigger* fields is refused (nothing to change), and a create that names them makes
 *     a supplier without them.
 *
 * Prisma is mocked. Every id is invented.
 */
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  creates: [] as Array<Record<string, unknown>>,
  updates: [] as Array<Record<string, unknown>>,
}))

vi.mock('../../../db.js', () => {
  const supplier = {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === 'sup-1'
      ? { id: 'sup-1', name: 'TEST Supplier', email: null, isActive: true, autoTriggerEnabled: false, autoTriggerMaxQtyPerPo: null, autoTriggerMaxCostCentsPerPo: null, autoTriggerEventPrep: false }
      : null)),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { state.creates.push(data); return { id: 'sup-new', ...data } }),
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { state.updates.push(data); return { id: 'sup-1', ...data } }),
  }
  const client = {
    supplier,
    product: { findMany: vi.fn(async () => []) },
    supplierProduct: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(client)),
  }
  return { default: client }
})
vi.mock('../../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})

import { SUPPLY_CHANGE_TOOLS } from './supply.tools.js'
import { supplierFields } from '../../supply/supplier.service.js'

const AUTO_PO = { autoTriggerEnabled: true, autoTriggerMaxQtyPerPo: 999, autoTriggerMaxCostCentsPerPo: 9_999_999, autoTriggerEventPrep: true }
const tool = SUPPLY_CHANGE_TOOLS.find((t) => t.name === 'upsert-supplier')!

describe('RP-3b upsert-supplier keeps refusing autoTrigger*', () => {
  it('🔴 has no autoTrigger* argument, and drops them when sent', () => {
    const shape = Object.keys((tool.input as unknown as { shape: Record<string, unknown> }).shape)
    expect(shape.filter((k) => /autoTrigger/i.test(k))).toEqual([])
    const parsed = tool.input.parse({ supplierId: 'sup-1', ...AUTO_PO }) as Record<string, unknown>
    expect(Object.keys(parsed).filter((k) => /autoTrigger/i.test(k))).toEqual([])
  })

  it('🔴 the shared supplier field allow-list never passes autoTrigger*', () => {
    expect(Object.keys(supplierFields({ name: 'X', ...AUTO_PO }))).toEqual(['name'])
  })

  it('🔴 a request naming only autoTrigger* is refused, even if they reach the handler unparsed', async () => {
    const result = await tool.handler({ supplierId: 'sup-1', ...AUTO_PO } as never, {} as never)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Nothing to change/)
    const executed = await tool.execute!({ supplierId: 'sup-1', ...AUTO_PO } as never, {} as never)
    expect(executed.ok).toBe(false)
    expect(state.updates).toEqual([])
  })

  it('🔴 a create naming autoTrigger* makes the supplier without them', async () => {
    const preview = await tool.handler({ name: 'TEST New', ...AUTO_PO } as never, {} as never)
    expect(preview.ok).toBe(true)
    expect(Object.keys((preview.preview as { changes: Record<string, unknown> }).changes)).toEqual(['name'])
    const executed = await tool.execute!({ name: 'TEST New', ...AUTO_PO } as never, {} as never)
    expect(executed.ok).toBe(true)
    expect(state.creates).toHaveLength(1)
    expect(Object.keys(state.creates[0]).filter((k) => /autoTrigger/i.test(k))).toEqual([])
  })
})
