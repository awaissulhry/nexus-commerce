import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { borrowsStock, loadPoolSources, unitsForState } from '../stock-pool/pool-sources.js'

type Db = Prisma.TransactionClient | typeof prisma

export const STOCK_STATUSES = ['OUT_OF_STOCK', 'CRITICAL', 'LOW', 'IN_STOCK'] as const
export type StockStatus = (typeof STOCK_STATUSES)[number]

/** Units at or below this are CRITICAL (above zero). */
export const CRITICAL_UNITS = 5

export const isStockStatus = (value: unknown): value is StockStatus =>
  typeof value === 'string' && (STOCK_STATUSES as readonly string[]).includes(value)

/**
 * The state of ONE product (plan §2, breach #8): judged per product, never per location, on the units its
 * listings sell — own WAREHOUSE on hand (`Product.totalStock`), or the pool's free units for a product that sells
 * from a pool (`unitsForState`). Low is measured against the product's own `lowStockThreshold`.
 * Owner D1 (2026-12-09): FBA is never counted, so a product stocked only at Amazon FBA is out of stock on own shelves.
 */
export function stockStateOf(units: number, lowStockThreshold: number): StockStatus {
  if (units <= 0) return 'OUT_OF_STOCK'
  if (units <= CRITICAL_UNITS) return 'CRITICAL'
  if (units <= lowStockThreshold) return 'LOW'
  return 'IN_STOCK'
}

const NOT_POOLED: Prisma.ProductWhereInput = { stockPoolLinks: { none: { status: 'active' } } }

/**
 * Own products (not pooled) in one status. OUT and CRITICAL are fixed bands, filtered in SQL. LOW and IN_STOCK
 * depend on each row's own `lowStockThreshold`: a column-to-column compare. A Prisma field reference
 * (`product.fields.lowStockThreshold`) was tried and did NOT filter through the app's client (PGlite test, 2026-12-09:
 * the bound was silently dropped), so the rows above the critical band are read (id and two numbers) and judged with
 * `stockStateOf` — the same rule the KPIs count with.
 */
async function ownWhere(db: Db, status: StockStatus): Promise<Prisma.ProductWhereInput> {
  if (status === 'OUT_OF_STOCK') return { AND: [NOT_POOLED, { totalStock: { lte: 0 } }] }
  if (status === 'CRITICAL') return { AND: [NOT_POOLED, { totalStock: { gt: 0, lte: CRITICAL_UNITS } }] }
  const above = await db.product.findMany({
    where: { AND: [NOT_POOLED, { isParent: false, totalStock: { gt: CRITICAL_UNITS } }] },
    select: { id: true, totalStock: true, lowStockThreshold: true },
  })
  return { id: { in: above.filter((p) => stockStateOf(p.totalStock, p.lowStockThreshold) === status).map((p) => p.id) } }
}

/**
 * The leaf products in one status, as a Prisma filter. Products that sell from a pool are judged by the pool
 * (the same split the stock insights use): their ids are listed beside the own products' filter.
 * A business that borrows nothing pays one indexed count.
 */
export async function stockStatusWhere(db: Db, status: StockStatus): Promise<Prisma.ProductWhereInput> {
  const own = await ownWhere(db, status)
  if (!(await borrowsStock(db))) return own
  const pooled = await db.product.findMany({
    where: { isParent: false, stockPoolLinks: { some: { status: 'active' } } },
    select: { id: true, totalStock: true, lowStockThreshold: true },
  })
  const pools = await loadPoolSources(db, pooled.map((p) => p.id), { borrows: true })
  const ids = pooled
    .filter((p) => stockStateOf(unitsForState(p.id, p.totalStock, pools), p.lowStockThreshold) === status)
    .map((p) => p.id)
  return { OR: [own, { id: { in: ids } }] }
}

/**
 * For a product list that holds parents: a leaf matches by its own status; a parent shows only when a child or
 * grandchild matches (before, every parent always showed, even with nothing in that status beneath it).
 */
export function withParentsOf(leaf: Prisma.ProductWhereInput): Prisma.ProductWhereInput {
  const leafRow: Prisma.ProductWhereInput = { AND: [{ isParent: false }, leaf] }
  const liveLeaf: Prisma.ProductWhereInput = { AND: [{ deletedAt: null }, leafRow] }
  return {
    OR: [
      leafRow,
      { isParent: true, children: { some: liveLeaf } },
      { isParent: true, children: { some: { deletedAt: null, children: { some: liveLeaf } } } },
    ],
  }
}

/** The cap on `ids=` (GET /stock/products, GET /stock/by-product): one read of at most this many products. */
export const STOCK_IDS_MAX = 200

/**
 * `ids=a,b,c` (ISR v2 SK-4b, Lane F's NEED K): the products to keep. Absent → null (no filter: old callers unchanged).
 * Present → the ids, trimmed, once each; an empty list keeps nothing. Over STOCK_IDS_MAX → 'TOO_MANY' (400).
 * Ids that name no product simply match nothing.
 */
export function stockIdsParam(raw: unknown): string[] | 'TOO_MANY' | null {
  if (raw == null) return null
  const text = Array.isArray(raw) ? raw.join(',') : String(raw)
  const ids = [...new Set(text.split(',').map((v) => v.trim()).filter(Boolean))]
  return ids.length > STOCK_IDS_MAX ? 'TOO_MANY' : ids
}

export const STOCK_IDS_TOO_MANY = `ids: at most ${STOCK_IDS_MAX} products a read.`
