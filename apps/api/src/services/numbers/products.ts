/** What the tables of Insights say about a product: name, colour, size, photo, brand, type and its present cost. Two queries for any number. */
import prisma from '../../db.js'
import { colourOfVariant } from '../messages/size-stock.js'
import { sizeOfVariant } from '../reviews/review-fit.js'

export interface ProductInfo {
  id: string
  sku: string
  name: string
  parentId: string | null
  /** The row it stands in: its family in its colour ("rvstorm~nero"). */
  groupId: string
  colour: string | null
  size: string | null
  brand: string | null
  type: string | null
  photo: string | null
  /** The cost of one piece today, without VAT, in euro cents; null = not known (a stored 0 is no cost). */
  costCents: number | null
}

const SELECT = {
  id: true, sku: true, name: true, parentId: true, brand: true, productType: true, variantAttributes: true, categoryAttributes: true, costPrice: true, weightedAvgCostCents: true,
  images: { select: { url: true }, orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }], take: 1 },
}

/** The typed cost, else the average of the goods received. The same order as the profit of Advertising has. */
export function presentCostCents(p: { costPrice: unknown; weightedAvgCostCents: number | null }): number | null {
  const typed = p.costPrice === null || p.costPrice === undefined ? 0 : Math.round(Number(p.costPrice) * 100)
  if (typed > 0) return typed
  return p.weightedAvgCostCents !== null && p.weightedAvgCostCents > 0 ? p.weightedAvgCostCents : null
}

export async function readProducts(ids: Iterable<string>): Promise<Map<string, ProductInfo>> {
  const wanted = [...new Set(ids)]
  if (!wanted.length) return new Map()
  const rows = await prisma.product.findMany({ where: { id: { in: wanted } }, select: SELECT })
  const have = new Set(rows.map((r) => r.id))
  const parentIds = [...new Set(rows.map((r) => r.parentId).filter((id): id is string => !!id && !have.has(id)))]
  const parents = parentIds.length ? await prisma.product.findMany({ where: { id: { in: parentIds } }, select: SELECT }) : []
  const all = new Map([...rows, ...parents].map((r) => [r.id, r]))
  return new Map([...all.values()].map((r) => {
    const parent = r.parentId ? all.get(r.parentId) : undefined
    const colour = colourOfVariant(r)
    return [r.id, {
      id: r.id, sku: r.sku, name: parent?.name ?? r.name, parentId: r.parentId, groupId: `${r.parentId ?? r.id}~${(colour ?? '').toLowerCase()}`, colour, size: sizeOfVariant(r),
      brand: r.brand ?? parent?.brand ?? null, type: r.productType ?? parent?.productType ?? null, photo: r.images[0]?.url ?? parent?.images[0]?.url ?? null, costCents: presentCostCents(r),
    }]
  }))
}

/** The SKU a colour's sizes share: RV-STORM-BK-M and RV-STORM-BK-L → RV-STORM-BK. */
export function sharedSku(skus: readonly string[]): string {
  if (skus.length < 2) return skus[0] ?? ''
  const parts = skus.map((s) => s.split(/(?<=[-_ .])/))
  const same: string[] = []
  for (let i = 0; i < parts[0].length && parts.every((p) => p[i] === parts[0][i]); i++) same.push(parts[0][i])
  return same.join('').replace(/[-_ .]+$/, '') || skus[0]
}
