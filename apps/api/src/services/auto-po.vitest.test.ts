/**
 * Replenishment plan R2 (PR A2): the auto-PO sweep never drafts a second PO for
 * a product that already has a PO in DRAFT or REVIEW.
 */
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  lines: [] as Array<{ productId: string | null; sku: string }>,
  where: [] as unknown[],
  runLogUpdates: [] as Array<{ data: Record<string, unknown> }>,
  recsAsked: 0,
}))

vi.mock('../db.js', () => ({
  default: {
    autoPoRunLog: {
      create: vi.fn(async () => ({ id: 'run-1' })),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => { state.runLogUpdates.push(args); return {} }),
    },
    replenishmentRecommendation: { findMany: vi.fn(async () => { state.recsAsked++; return [] }) },
    purchaseOrderItem: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        state.where.push(args.where)
        return state.lines
      }),
    },
  },
}))

vi.mock('./replenishment/suggestions.service.js', () => ({
  recomputeStoredRecommendations: vi.fn(async () => { throw new Error('database gone') }),
}))

import { dropProductsWithDraftPo, productsWithDraftPo, runAutoPoSweep } from './auto-po.service.js'

const recs = [
  { productId: 'p1', sku: 'SKU-1' },
  { productId: 'p2', sku: 'SKU-2' },
  { productId: 'p3', sku: 'SKU-3' },
]

describe('auto-PO — a draft PO blocks a second draft', () => {
  it('finds products with a draft PO line by product id, or by SKU when the line has none', async () => {
    state.lines = [{ productId: 'p1', sku: 'SKU-1' }, { productId: null, sku: 'SKU-3' }]
    const drafting = await productsWithDraftPo(recs)
    expect([...drafting].sort()).toEqual(['p1', 'p3'])
    expect(state.where.at(-1)).toMatchObject({ purchaseOrder: { status: { in: ['DRAFT', 'REVIEW'] }, deletedAt: null } })
  })

  it('skips the recommendation when a DRAFT PO line exists for the product', () => {
    expect(dropProductsWithDraftPo(recs, new Set(['p1', 'p3']))).toEqual([{ productId: 'p2', sku: 'SKU-2' }])
  })

  it('orders when the product has no draft PO (a CANCELLED PO is not asked for)', async () => {
    state.lines = []
    const drafting = await productsWithDraftPo(recs)
    expect(drafting.size).toBe(0)
    expect(dropProductsWithDraftPo(recs, drafting)).toHaveLength(3)
  })
})

describe('auto-PO — recompute first (Replenishment plan R5, A6)', () => {
  it('a recompute error stops the sweep: no recommendation is read, no PO is made, the run log says why', async () => {
    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: false })
    expect(r.posCreated).toBe(0)
    expect(state.recsAsked).toBe(0)
    const notes = String(state.runLogUpdates.at(-1)?.data.notes ?? '')
    expect(notes).toContain('could not be recomputed')
    expect(notes).toContain('database gone')
  })
})
