import type { Prisma } from '@nexus/factory-db'
import { costingCurrency } from '@nexus/factory-domain/costing/inputs'
import { costLine, type CostedLine, type SheetCache } from '../../sales/quotes/pricing'
import type { Reader } from '../actual/store'

/**
 * What an order's line costs when the order kept no cost of it: the product had none on the day it was sold. Its product's cost of today,
 * by the same rule a new line is costed with (its cost sheet, else the standard kept for it, else the rough one of its kind). It stands in
 * for the plan only, and only for pieces no work order counts by itself; "as sold" stays without a cost, because there was none.
 */
export interface ProductCost {
  readonly amount: number
  readonly snapshot: Prisma.InputJsonValue | null
}

interface Line {
  readonly id: string
  readonly orderId: string
  readonly kind: string
  readonly styleId: string
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  readonly baseSize: string | null
  readonly quantity: number
  readonly closedShortQuantity: number | null
  readonly costAmount: number | null
}

export async function productCostsOf(
  db: Reader,
  orders: readonly { readonly id: string; readonly companyId: string; readonly currency: string }[],
  lines: readonly Line[],
  /** The work orders with a plan of their own count their pieces themselves. */
  figures: readonly { readonly planParts: unknown; readonly weights: ReadonlyMap<string, number> }[],
  now: Date,
): Promise<Map<string, ProductCost>> {
  const planned = (lineId: string) => figures.reduce((sum, row) => sum + (row.planParts === null ? 0 : (row.weights.get(lineId) ?? 0)), 0)
  const asked = lines.filter((line) => line.costAmount === null && line.kind !== 'FEE' && planned(line.id) < line.quantity - (line.closedShortQuantity ?? 0))
  const out = new Map<string, ProductCost>()
  if (asked.length === 0) return out
  const orderOf = new Map(orders.map((order) => [order.id, order]))
  const companies = new Map((await db.company.findMany({ where: { id: { in: [...new Set(orders.map((order) => order.companyId))] } }, select: { id: true, currency: true } })).map((row) => [row.id, { id: row.id, currency: costingCurrency(row.currency) }]))
  const styleIds = [...new Set(asked.map((line) => line.styleId))]
  const styles = new Map((await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, baseSize: true, sizes: true } })).map((row) => [row.id, row]))
  // As a new line: the released version, else the newest draft.
  const versions = await db.styleRevision.findMany({ where: { styleId: { in: styleIds }, status: { in: ['RELEASED', 'DRAFT'] } }, orderBy: { revision: 'desc' }, select: { id: true, styleId: true, status: true } })
  const versionOf = (styleId: string) => (versions.find((row) => row.styleId === styleId && row.status === 'RELEASED') ?? versions.find((row) => row.styleId === styleId))?.id ?? null
  const sizes = await db.salesOrderLineSize.findMany({ where: { lineId: { in: asked.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true }, orderBy: [{ lineId: 'asc' }, { size: 'asc' }] })
  // One sheet per version and company; lines alike are costed once.
  const sheets = new Map<string, SheetCache>()
  const alike = new Map<string, Promise<CostedLine>>()
  for (const line of asked) {
    const order = orderOf.get(line.orderId)
    const company = order ? companies.get(order.companyId) : undefined
    const style = styles.get(line.styleId)
    if (!order || !company || !style || company.currency !== order.currency) continue // costs are never converted
    const mine = sizes.filter((row) => row.lineId === line.id).map(({ size, quantity }) => ({ size, quantity, unitPrice: null }))
    // Pieces without a size yet count at the base size, as on a new line.
    const rest = line.quantity - mine.reduce((sum, row) => sum + row.quantity, 0)
    const base = line.baseSize ?? style.baseSize ?? style.sizes[0] ?? null
    if (rest > 0 && base === null) continue
    const target = { styleId: line.styleId, styleRevisionId: line.styleRevisionId ?? versionOf(line.styleId), colourwayId: line.colourwayId, sizes: rest > 0 ? [...mine, { size: base!, quantity: rest, unitPrice: null }] : mine }
    const key = JSON.stringify([company.id, target])
    const cache = sheets.get(company.id) ?? new Map()
    sheets.set(company.id, cache)
    const costed = alike.get(key) ?? costLine(db, cache, target, company, now, { standardFallback: true })
    alike.set(key, costed)
    const { cost, snapshot } = await costed
    if (cost.complete && cost.amount !== null) out.set(line.id, { amount: cost.amount, snapshot })
  }
  return out
}
