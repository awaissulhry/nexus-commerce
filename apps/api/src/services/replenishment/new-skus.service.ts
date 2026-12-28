/**
 * GET /api/fulfillment/replenishment/new-skus — which SKUs are new, for the "New SKUs" preset of Suggestions.
 *
 * New = the first sale is in the last NEW_SKU_DAYS days, or the SKU was never sold and was added to Nexus in these days.
 * The first sale is the first day with sold units in DailySalesAggregate, as `daysOfHistory` in rule-context-facts.service.ts.
 * Why it matters to a buyer: the speed counts 30 days, so a SKU that sells for one week only looks slower than it is.
 *
 * Read only. The same products as the suggestions: no parent, not in the bin, not switched off.
 */
import prisma from '../../db.js'

/** The window the speed of a suggestion counts (`window=30` on the page). */
export const NEW_SKU_DAYS = 30

export interface NewSku {
  productId: string
  /** YYYY-MM-DD; null: not sold yet. */
  firstSoldOn: string | null
}
export interface NewSkusAnswer { days: number; since: string; products: NewSku[] }

const DAY_MS = 86_400_000

export async function readNewSkus(now = new Date()): Promise<NewSkusAnswer> {
  const today = new Date(now)
  today.setUTCHours(0, 0, 0, 0)
  const since = new Date(today.getTime() - NEW_SKU_DAYS * DAY_MS)
  const rows = await prisma.$queryRaw<Array<{ id: string; first_sale: Date | null }>>`
    SELECT p.id, sold.first_sale
    FROM "Product" p
    LEFT JOIN (
      SELECT sku, MIN(day) AS first_sale FROM "DailySalesAggregate" WHERE "unitsSold" > 0 GROUP BY sku
    ) sold ON sold.sku = p.sku
    WHERE p."isParent" = false AND p."deletedAt" IS NULL AND p.status <> 'INACTIVE'
      AND (sold.first_sale >= ${since}::date OR (sold.first_sale IS NULL AND p."createdAt" >= ${since}))
    ORDER BY p.sku`
  return {
    days: NEW_SKU_DAYS,
    since: since.toISOString().slice(0, 10),
    products: rows.map((r) => ({ productId: r.id, firstSoldOn: r.first_sale ? new Date(r.first_sale).toISOString().slice(0, 10) : null })),
  }
}
