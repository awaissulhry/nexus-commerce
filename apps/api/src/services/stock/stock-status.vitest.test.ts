/**
 * Breach #8 — the stock status is judged per PRODUCT (stock-status.ts): own WAREHOUSE on hand, or the pool's free
 * units for a product that sells from a pool; LOW against the product's own threshold. Pure rule and the pooled
 * split, with a fake client. The SQL side runs on PGlite in stock-page-totals.vitest.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
const borrows = vi.hoisted(() => ({ value: false, pools: new Map<string, { available: number }>() }))
vi.mock('../stock-pool/pool-sources.js', () => ({
  borrowsStock: vi.fn(async () => borrows.value),
  loadPoolSources: vi.fn(async () => borrows.pools),
  unitsForState: (id: string, own: number, pools: Map<string, { available: number }>) => pools.get(id)?.available ?? own,
}))

const { stockStateOf, stockStatusWhere, withParentsOf } = await import('./stock-status.js')

type Row = { id: string; totalStock: number; lowStockThreshold: number }
/** First findMany: own rows above the critical band (LOW / IN_STOCK only); then the pooled rows. */
function fakeDb(own: Row[], pooled: Row[]) {
  const findMany = vi.fn(async (args: { where: { isParent?: boolean; stockPoolLinks?: unknown } }) =>
    args.where.stockPoolLinks ? pooled : own)
  return { db: { product: { findMany } } as never, findMany }
}

describe('stockStateOf — one product, one state', () => {
  it('0 or less is out, up to 5 critical, up to the threshold low, above it in stock', () => {
    expect([-1, 0, 1, 5, 6, 20, 21].map((u) => stockStateOf(u, 20))).toEqual([
      'OUT_OF_STOCK', 'OUT_OF_STOCK', 'CRITICAL', 'CRITICAL', 'LOW', 'LOW', 'IN_STOCK',
    ])
  })
  it('a threshold under 5 leaves no LOW band: 6 is in stock', () => {
    expect(stockStateOf(6, 3)).toBe('IN_STOCK')
  })
})

describe('stockStatusWhere — the pooled split', () => {
  it('a business that borrows nothing: OUT and CRITICAL are one SQL band, no read', async () => {
    borrows.value = false
    const { db, findMany } = fakeDb([], [])
    expect(await stockStatusWhere(db, 'OUT_OF_STOCK')).toEqual({ AND: [{ stockPoolLinks: { none: { status: 'active' } } }, { totalStock: { lte: 0 } }] })
    expect(await stockStatusWhere(db, 'CRITICAL')).toEqual({ AND: [{ stockPoolLinks: { none: { status: 'active' } } }, { totalStock: { gt: 0, lte: 5 } }] })
    expect(findMany).not.toHaveBeenCalled()
  })

  it('LOW and IN_STOCK: each own product against its own threshold', async () => {
    borrows.value = false
    const { db } = fakeDb([
      { id: 'own-18-of-20', totalStock: 18, lowStockThreshold: 20 },
      { id: 'own-18-of-10', totalStock: 18, lowStockThreshold: 10 },
      { id: 'own-20-of-20', totalStock: 20, lowStockThreshold: 20 },
    ], [])
    expect(await stockStatusWhere(db, 'LOW')).toEqual({ id: { in: ['own-18-of-20', 'own-20-of-20'] } })
    expect(await stockStatusWhere(db, 'IN_STOCK')).toEqual({ id: { in: ['own-18-of-10'] } })
  })

  it('a pooled product is judged by the pool; with no pool behind it right now, by its own on hand', async () => {
    borrows.value = true
    borrows.pools = new Map([['pooled-9', { available: 9 }], ['pooled-0', { available: 0 }]])
    const { db } = fakeDb([], [
      { id: 'pooled-9', totalStock: 0, lowStockThreshold: 10 },   // pool 9 → LOW, never OUT
      { id: 'pooled-0', totalStock: 30, lowStockThreshold: 10 },  // pool 0 → OUT, own 30 ignored
      { id: 'paused-4', totalStock: 4, lowStockThreshold: 10 },   // link, no pool now → own 4 → CRITICAL
    ])
    const idsOf = async (status: Parameters<typeof stockStatusWhere>[1]) =>
      ((await stockStatusWhere(db, status)) as { OR: Array<{ id?: { in: string[] } }> }).OR[1].id!.in
    expect(await idsOf('OUT_OF_STOCK')).toEqual(['pooled-0'])
    expect(await idsOf('CRITICAL')).toEqual(['paused-4'])
    expect(await idsOf('LOW')).toEqual(['pooled-9'])
    expect(await idsOf('IN_STOCK')).toEqual([])
  })
})

describe('withParentsOf', () => {
  it('a parent matches only through a live child or grandchild in the status', () => {
    const leaf = { totalStock: { lte: 0 } }
    const where = withParentsOf(leaf) as { OR: unknown[] }
    expect(where.OR).toHaveLength(3)
    expect(where.OR[1]).toEqual({ isParent: true, children: { some: { AND: [{ deletedAt: null }, { AND: [{ isParent: false }, leaf] }] } } })
  })
})
