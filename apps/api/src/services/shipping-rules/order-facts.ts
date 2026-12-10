/**
 * Order weight and hazmat for shipping rules.
 *
 * Before this, both callers of the rule engine passed `weightGrams: null` and `hasHazmat: false`, so a weight
 * condition and "Has hazmat" never matched and "No hazmat" matched every order.
 *
 * Weight = sum of product weight × quantity. If any line has no product or no weight, the weight is unknown (null):
 * a weight rule then does not match. We never guess a weight.
 * Hazmat = true when any line's product has a UN hazard class or a UN number.
 */

import { normalizeWeightToGrams } from '../container-pack.service.js'

export interface RuleFactLine {
  productId: string | null
  quantity: number
}

export interface RuleFactProduct {
  id: string
  weightValue: unknown // Prisma Decimal | number | string | null
  weightUnit: string | null
  hazmatClass: string | null
  hazmatUnNumber: string | null
}

export interface RuleWeightAndHazmat {
  weightGrams: number | null
  hasHazmat: boolean
}

const filled = (s: string | null | undefined): boolean => typeof s === 'string' && s.trim() !== ''

/** Pure: the order's weight in grams (null if any line's weight is unknown) and whether any line is hazmat. */
export function ruleWeightAndHazmat(lines: RuleFactLine[], products: RuleFactProduct[]): RuleWeightAndHazmat {
  const byId = new Map(products.map((p) => [p.id, p]))
  let grams = 0
  let weightKnown = lines.length > 0
  let hasHazmat = false
  for (const line of lines) {
    const p = line.productId ? byId.get(line.productId) : undefined
    if (p && (filled(p.hazmatClass) || filled(p.hazmatUnNumber))) hasHazmat = true
    if (!weightKnown) continue
    const value = p?.weightValue == null ? null : Number(p.weightValue)
    const g = p ? normalizeWeightToGrams({ value: Number.isFinite(value) ? value : null, unit: p.weightUnit }) : null
    if (g == null || !(line.quantity > 0)) { weightKnown = false; continue }
    grams += g * line.quantity
  }
  return { weightGrams: weightKnown ? Math.round(grams) : null, hasHazmat }
}

/** Reads the products of the order's lines (one query) and returns the rule facts. */
export async function loadRuleWeightAndHazmat(db: any, lines: RuleFactLine[]): Promise<RuleWeightAndHazmat> {
  const ids = [...new Set(lines.map((l) => l.productId).filter((id): id is string => !!id))]
  const products: RuleFactProduct[] = ids.length
    ? await db.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, weightValue: true, weightUnit: true, hazmatClass: true, hazmatUnNumber: true },
      })
    : []
  return ruleWeightAndHazmat(lines, products)
}
