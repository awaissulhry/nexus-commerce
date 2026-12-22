/**
 * Replenishment plan R2 (PR A2): the auto-PO sweep never orders units twice that
 * are already on a PO in DRAFT or REVIEW. A draft too small for the need no
 * longer hides it: the rest is ordered, the draft itself is left alone.
 */
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  lines: [] as Array<{ productId: string | null; sku: string; quantityOrdered: number; purchaseOrder: { id: string; poNumber: string; status: string; supplierId: string | null } }>,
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

import { draftOrdersOf, robotOrderQuantity, runAutoPoSweep } from './auto-po.service.js'

const recs = [
  { productId: 'p1', sku: 'SKU-1' },
  { productId: 'p2', sku: 'SKU-2' },
  { productId: 'p3', sku: 'SKU-3' },
]

const onDraft = (productId: string | null, sku: string, quantityOrdered: number, po = 'po-1', supplierId: string | null = 'sup-a') =>
  ({ productId, sku, quantityOrdered, purchaseOrder: { id: po, poNumber: po.toUpperCase(), status: 'DRAFT', supplierId } })

describe('auto-PO — what the drafts hold', () => {
  it('finds draft units by product id, or by SKU when the line has none; a CANCELLED or deleted PO is not asked for', async () => {
    state.lines = [onDraft('p1', 'SKU-1', 4), onDraft('p1', 'SKU-1', 2), onDraft(null, 'SKU-3', 5, 'po-2')]
    const drafts = await draftOrdersOf(recs)
    expect([...drafts.keys()].sort()).toEqual(['p1', 'p3'])
    expect(drafts.get('p1')).toEqual([expect.objectContaining({ purchaseOrderId: 'po-1', remainingUnits: 6, countsAsSupply: false })])
    expect(state.where.at(-1)).toMatchObject({ purchaseOrder: { status: { in: ['DRAFT', 'REVIEW'] }, deletedAt: null } })
    state.lines = []
    expect((await draftOrdersOf(recs)).size).toBe(0)
  })

  it('a covering draft leaves nothing to order; 1 of 22 leaves 21; a draft without a supplier leaves all 22', async () => {
    const left = async (units: number, supplierId: string | null, offer: { moq: number | null; casePack: number | null } | null = null) => {
      state.lines = [onDraft('p1', 'SKU-1', units, 'po-1', supplierId)]
      return robotOrderQuantity(22, (await draftOrdersOf(recs)).get('p1')!, offer)
    }
    expect(await left(20, 'sup-a')).toBe(0)
    expect(await left(1, 'sup-a')).toBe(21)
    expect(await left(1, 'sup-a', { moq: 1, casePack: 12 })).toBe(24)
    expect(await left(1, null)).toBe(22)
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
