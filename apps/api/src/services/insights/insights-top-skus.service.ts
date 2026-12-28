/** The SKUs that sell most, without VAT, from the one book (services/numbers). */
import type { InsightsFilters } from './index.js'
import { change, euro, groups, insightsBook } from './book.js'

export interface TopSKURow {
  sku: string
  /** For the link to the product; null when the SKU is not in the catalogue. */
  productId: string | null
  productName: string | null
  brand: string | null
  revenue: number
  units: number
  orders: number
  deltaPct: number | null
  series: number[]
}

export async function computeTopSKUs(filters: InsightsFilters, limit = 10): Promise<TopSKURow[]> {
  const book = await insightsBook(filters)
  const { now, before } = groups(book, (f) => (f.kind === 'SALE' ? f.sku : null))
  const perDay = groups(book, (f) => (f.kind === 'SALE' ? `${f.sku}|${f.day}` : null)).now
  const productOf = new Map(book.current.lines.map((l) => [l.sku, l.productId ? book.current.products.get(l.productId) : undefined]))
  return [...now].sort((a, b) => b[1].sales - a[1].sales).slice(0, limit).map(([sku, t]) => ({
    sku, productId: productOf.get(sku)?.id ?? null, productName: productOf.get(sku)?.name ?? null, brand: productOf.get(sku)?.brand ?? null,
    revenue: euro(t.sales), units: t.pieces, orders: t.orders, deltaPct: change(t.sales, before.get(sku)?.sales ?? 0),
    series: book.days.map((day) => euro(perDay.get(`${sku}|${day}`)?.sales ?? 0)),
  }))
}
