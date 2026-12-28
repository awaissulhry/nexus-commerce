/**
 * IB-7 — GET /api/fulfillment/inbound/sku-lookup?q=&limit=&supplierId= : the New inbound dialog's product search, straight from the
 * database (the product read cache can miss a product made a minute ago). The business's own products only (the
 * workspace-scoped client), sellable SKUs only (no parent, not deleted): an exact SKU first, then SKUs that start with
 * what was typed, A→Z, at most 20. Each hit carries its productId, title, variant words and first photo.
 *
 * With `supplierId` the products of that supplier come first (`ofSupplier`), found by our SKU, our name and the supplier's own code;
 * with nothing typed the answer is that supplier's products alone.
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
  /** One of the products of the supplier that was asked for. */
  ofSupplier: boolean
}

const SELECT = { id: true, sku: true, name: true } as const
const SELLABLE = { deletedAt: null, isParent: false } as const

/** The supplier's products that match what was typed (all of them when nothing was), an exact SKU or an exact code of theirs first. */
async function supplierHits(supplierId: string, q: string, limit: number) {
  const links = await prisma.supplierProduct.findMany({ where: { supplierId }, select: { productId: true, supplierSku: true } })
  if (links.length === 0) return []
  const like = { contains: q, mode: 'insensitive' as const }
  const theirs = q ? links.filter((l) => l.supplierSku?.toLowerCase().includes(q.toLowerCase())).map((l) => l.productId) : []
  const found = await prisma.product.findMany({
    where: { ...SELLABLE, id: { in: links.map((l) => l.productId) }, ...(q ? { OR: [{ sku: like }, { name: like }, { id: { in: theirs } }] } : {}) },
    select: SELECT, orderBy: { sku: 'asc' }, take: limit,
  })
  const code = new Map(links.map((l) => [l.productId, l.supplierSku?.toLowerCase()]))
  const isExact = (p: { id: string; sku: string }) => !!q && (p.sku.toLowerCase() === q.toLowerCase() || code.get(p.id) === q.toLowerCase())
  return found.map((p) => ({ p, exact: isExact(p) })).sort((a, b) => Number(b.exact) - Number(a.exact))
}

export async function lookupInboundSkus(qIn: unknown, limitIn?: unknown, supplierIn?: unknown): Promise<{ items: SkuLookupHit[] }> {
  const q = typeof qIn === 'string' ? qIn.trim().slice(0, 100) : ''
  const supplierId = typeof supplierIn === 'string' ? supplierIn.trim().slice(0, 100) : ''
  if (!q && !supplierId) return { items: [] }
  const limit = Math.max(1, Math.min(SKU_LOOKUP_MAX, Math.floor(Number(limitIn)) || SKU_LOOKUP_MAX))
  const all = supplierId ? await supplierHits(supplierId, q, limit) : []
  // The very SKU that was typed is always in the answer, also when the supplier's products alone would fill it.
  const exact = q
    ? await prisma.product.findMany({ where: { ...SELLABLE, sku: { equals: q, mode: 'insensitive' }, id: { notIn: all.map((h) => h.p.id) } }, select: SELECT, orderBy: { sku: 'asc' }, take: limit })
    : []
  const theirs = all.slice(0, limit - exact.length).map((h) => ({ ...h, ofSupplier: true }))
  const room = limit - theirs.length - exact.length
  const prefix = !q || room <= 0 ? [] : await prisma.product.findMany({
    where: { ...SELLABLE, sku: { startsWith: q, mode: 'insensitive' }, id: { notIn: [...theirs.map((h) => h.p.id), ...exact.map((p) => p.id)] } },
    select: SELECT,
    orderBy: { sku: 'asc' },
    take: room,
  })
  const found = [...theirs, ...exact.map((p) => ({ p, exact: true, ofSupplier: false })), ...prefix.map((p) => ({ p, exact: false, ofSupplier: false }))]
  const info = await lineProducts(found.map(({ p }) => p.id))
  return {
    items: found.map(({ p, exact: isExact, ofSupplier }) => {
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
        ofSupplier,
      }
    }),
  }
}
