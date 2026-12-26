/** GET /advertising/products/costs — which sizes have no cost, of one product or of all, with what their sisters cost. They are saved in Commerce (PATCH /products/costs). */
import type { AdsProductCost, AdsProductCosts } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { families, sellable } from '../manager/products.js'
import { colourOf } from './board.js'
import { bySize } from './pure.js'

const MOST = 500
const centsOf = (p: { costPrice: unknown; weightedAvgCostCents: number | null }): number | null => { const own = Math.round(Number(p.costPrice ?? 0) * 100); return own > 0 ? own : (p.weightedAvgCostCents ?? 0) > 0 ? p.weightedAvgCostCents : null }
export async function missingCosts(product: string | null): Promise<AdsProductCosts> {
  const all = (await families()).filter((f) => (product ? f.id === product || f.members.includes(product) : f.active)), ids = [...new Set(all.flatMap(sellable))]
  const rows = new Map((await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, costPrice: true, weightedAvgCostCents: true, variantAttributes: true, categoryAttributes: true } })).map((p) => [p.id, p])), lines: AdsProductCost[] = []
  for (const f of all) {
    const own = sellable(f).flatMap((id) => rows.get(id) ?? []), known = own.map(centsOf).filter((x): x is number => x !== null).sort((a, b) => a - b), near = known[Math.floor(known.length / 2)] ?? null
    lines.push(...own.filter((p) => centsOf(p) === null).map((p) => ({ id: p.id, sku: p.sku, size: sizeOfVariant(p), colour: colourOf(p), product: { id: f.id, name: f.name }, nearCents: near })).sort((a, b) => (a.colour ?? '').localeCompare(b.colour ?? '') || bySize(a.size ?? '', b.size ?? '')))
  }
  // Those with a sister first: most of them are one press.
  lines.sort((a, b) => Number(b.nearCents !== null) - Number(a.nearCents !== null) || a.product.name.localeCompare(b.product.name))
  return { lines: lines.slice(0, MOST), total: lines.length }
}
