/**
 * IB-7 — GET /api/fulfillment/inbound/sku-lookup?q=&limit= : the New inbound dialog's product search, straight from the
 * database (the product read cache can miss a product made a minute ago). The business's own products only (the
 * workspace-scoped client), sellable SKUs only (no parent, not deleted): an exact SKU first, then SKUs that start with
 * what was typed, A→Z, at most 20. Each hit carries its productId, title, variant words and first photo.
 *
 * The answer's shape is the product search's ({ items: [{ id, sku, name, imageUrl, isParent }] }) plus productId,
 * variant and exact, so the dialog reads either.
 */
import prisma from '../../db.js'
import { lineProducts } from './inbound-line-product.js'

export const SKU_LOOKUP_MAX = 20

export interface SkuLookupHit {
  id: string
  productId: string
  sku: string
  name: string
  variant: string | null
  imageUrl: string | null
  isParent: false
  /** The SKU is the one typed (letter case aside). */
  exact: boolean
}

export async function lookupInboundSkus(qIn: unknown, limitIn?: unknown): Promise<{ items: SkuLookupHit[] }> {
  const q = typeof qIn === 'string' ? qIn.trim().slice(0, 100) : ''
  if (!q) return { items: [] }
  const limit = Math.max(1, Math.min(SKU_LOOKUP_MAX, Math.floor(Number(limitIn)) || SKU_LOOKUP_MAX))
  const base = { deletedAt: null, isParent: false } as const
  const select = { id: true, sku: true, name: true } as const
  const exact = await prisma.product.findMany({ where: { ...base, sku: { equals: q, mode: 'insensitive' } }, select, orderBy: { sku: 'asc' }, take: limit })
  const prefix = exact.length >= limit ? [] : await prisma.product.findMany({
    where: { ...base, sku: { startsWith: q, mode: 'insensitive' }, id: { notIn: exact.map((p) => p.id) } },
    select,
    orderBy: { sku: 'asc' },
    take: limit - exact.length,
  })
  const found = [...exact.map((p) => ({ p, exact: true })), ...prefix.map((p) => ({ p, exact: false }))]
  const info = await lineProducts(found.map(({ p }) => p.id))
  return {
    items: found.map(({ p, exact: isExact }) => {
      const more = info.get(p.id)
      return {
        id: p.id,
        productId: p.id,
        sku: p.sku,
        name: p.name || p.sku,
        variant: more?.variant ?? null,
        imageUrl: more?.thumbnailUrl ?? null,
        isParent: false as const,
        exact: isExact,
      }
    }),
  }
}
