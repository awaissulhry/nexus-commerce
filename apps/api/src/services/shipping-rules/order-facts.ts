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
import { shipToCountryOf } from '../orders/ship-to.js'
import type { RuleOrderContext } from './applier.js'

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

const readProducts = async (db: any, lines: RuleFactLine[]): Promise<RuleFactProduct[]> => {
  const ids = [...new Set(lines.map((l) => l.productId).filter((id): id is string => !!id))]
  return ids.length
    ? db.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, weightValue: true, weightUnit: true, hazmatClass: true, hazmatUnNumber: true },
      })
    : []
}

/** Reads the products of the order's lines (one query) and returns the rule facts. */
export async function loadRuleWeightAndHazmat(db: any, lines: RuleFactLine[]): Promise<RuleWeightAndHazmat> {
  return ruleWeightAndHazmat(lines, await readProducts(db, lines))
}

/** An order as the rules read it: its row and its lines. */
export interface RuleOrder {
  id: string
  channel: string
  marketplace: string | null
  totalPrice: unknown
  isPrime: boolean | null
  shippingAddress?: unknown
  shippingAddressOverride?: unknown
  items: Array<RuleFactLine & { sku: string }>
}

/**
 * What the shipping rules see of each order, in the one place that says it: at create, at a new address, in the test of the
 * rules and in the re-run on open shipments. One read of the products and one of the tags for all orders given.
 */
export async function loadRuleContexts(db: any, orders: readonly RuleOrder[]): Promise<Map<string, RuleOrderContext>> {
  const [products, tags] = await Promise.all([
    readProducts(db, orders.flatMap((o) => o.items)),
    orders.length ? db.orderTag.findMany({ where: { orderId: { in: orders.map((o) => o.id) } }, select: { orderId: true, tagId: true } }) : [],
  ]) as [RuleFactProduct[], Array<{ orderId: string; tagId: string }>]
  return new Map(orders.map((order) => {
    const facts = ruleWeightAndHazmat(order.items, products)
    const dest = shipToCountryOf(order as never)
    return [order.id, {
      channel: order.channel,
      marketplace: order.marketplace,
      destinationCountry: typeof dest === 'string' ? dest : null,
      weightGrams: facts.weightGrams,
      orderTotalCents: Math.round(Number(order.totalPrice) * 100),
      itemCount: order.items.length,
      isPrime: order.isPrime ?? null,
      hasHazmat: facts.hasHazmat,
      skus: order.items.map((it) => it.sku),
      tagIds: tags.filter((t) => t.orderId === order.id).map((t) => t.tagId),
    }]
  }))
}
/** The same for one order. */
export const loadRuleContext = async (db: any, order: RuleOrder): Promise<RuleOrderContext> => (await loadRuleContexts(db, [order])).get(order.id)!
