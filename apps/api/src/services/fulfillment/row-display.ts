/**
 * Outbound v2 — what every Outbound order line and order row shows next to its SKU, read the same way on every screen
 * (Ship queue, Shipments, Pack, Pick, Tracking, MCF, Orders): the product's title, variant and one photo, and the
 * order's tags: fulfilment (FBA · MCF · FBM · Shopify · Own warehouse, `fulfilmentTag()`), Business and Prime.
 *
 * COST (bounded): `rowDisplay()` is 3 queries per page, whatever the number of rows: the products, their photos
 * (`familyLineProducts()`, services/supply/inbound-line-product.ts) and the order ids with a live MCF request. READ ONLY.
 * The raw `amazonMetadata` a read selects for the Business flag never leaves the API: callers drop it from the row.
 */
import prisma from '../../db.js'
import { familyLineProducts, productOf, type LineProduct } from '../supply/inbound-line-product.js'
import { fulfilmentTag, MCF_NOT_SHIPPING_STATUSES, type FulfilmentTag } from './amazon-fulfilled-order.js'

/** The order fields the tags are read from. `amazonMetadata` is read for IsBusinessOrder only; never answer it. */
export const ORDER_FLAG_SELECT = { channel: true, fulfillmentMethod: true, isPrime: true, amazonMetadata: true } as const

export interface OrderFlagSource {
  channel: string
  fulfillmentMethod?: string | null
  isPrime?: boolean | null
  amazonMetadata?: unknown
}
export interface OrderFlags { fulfilment: FulfilmentTag; isBusinessOrder: boolean; isPrime: boolean }

/** Amazon marks a business buyer's order with IsBusinessOrder (amazon-orders-2026.ts). Other channels never do. */
export function isBusinessOrder(amazonMetadata: unknown): boolean {
  return !!(amazonMetadata && typeof amazonMetadata === 'object' && [true, 'true'].includes((amazonMetadata as { IsBusinessOrder?: unknown }).IsBusinessOrder as never))
}

/** The order's tags. `hasActiveMcf`: Amazon ships it from FBA stock (a live MCF request). */
export function orderFlags(order: OrderFlagSource, hasActiveMcf = false): OrderFlags {
  return {
    fulfilment: fulfilmentTag({ channel: order.channel, fulfillmentMethod: order.fulfillmentMethod ?? null }, hasActiveMcf),
    isBusinessOrder: isBusinessOrder(order.amazonMetadata),
    isPrime: order.isPrime === true,
  }
}

/** The row without its raw channel metadata (it carries buyer data a screen never needs). */
export function withoutOrderMetadata<T extends { amazonMetadata?: unknown }>(row: T): Omit<T, 'amazonMetadata'> {
  const { amazonMetadata: _drop, ...rest } = row
  return rest
}

/** The ids, among these orders, with an MCF request Amazon still ships (not CANCELLED / INVALID / UNFULFILLABLE). */
export async function activeMcfOrderIds(orderIds: Array<string | null | undefined>): Promise<Set<string>> {
  const ids = Array.from(new Set(orderIds.filter((x): x is string => !!x)))
  if (ids.length === 0) return new Set()
  const rows = await prisma.mCFShipment.findMany({
    where: { orderId: { in: ids }, status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } },
    select: { orderId: true },
  })
  return new Set(rows.map((r) => r.orderId))
}

export interface RowDisplay {
  /** title · variant · photo of a line's product (nulls for an unlinked line). */
  line(productId: string | null | undefined): LineProduct
  /** The order's tags; `order.id` decides the MCF tag. */
  flags(order: OrderFlagSource & { id?: string | null }): OrderFlags
}

/** One page's display reads: 3 queries (products, photos, live MCF), any number of rows. */
export async function rowDisplay(input: { productIds: Array<string | null | undefined>; orderIds: Array<string | null | undefined> }): Promise<RowDisplay> {
  const [products, mcf] = await Promise.all([familyLineProducts(input.productIds), activeMcfOrderIds(input.orderIds)])
  return {
    line: (productId) => productOf(products, productId),
    flags: (order) => orderFlags(order, !!order.id && mcf.has(order.id)),
  }
}

/** Product id → weight of one unit in grams (null when the product has none or an unknown unit). */
export async function productWeightGrams(productIds: Array<string | null | undefined>): Promise<Map<string, number | null>> {
  const ids = Array.from(new Set(productIds.filter((x): x is string => !!x)))
  const out = new Map<string, number | null>()
  if (ids.length === 0) return out
  const rows = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, weightValue: true, weightUnit: true } })
  for (const r of rows) out.set(r.id, gramsOf(r.weightValue == null ? null : Number(r.weightValue), r.weightUnit))
  return out
}

const GRAMS_PER: Record<string, number> = { g: 1, gr: 1, gram: 1, grams: 1, kg: 1000, kilogram: 1000, kilograms: 1000, lb: 453.59237, lbs: 453.59237, pound: 453.59237, pounds: 453.59237, oz: 28.349523125, ounce: 28.349523125, ounces: 28.349523125 }

/** 1.2 kg → 1200; 300 g → 300; no value or an unknown unit → null. No unit is read as kg (the product sheet's default). */
export function gramsOf(value: number | null, unit: string | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null
  const per = GRAMS_PER[(unit ?? 'kg').trim().toLowerCase()]
  return per == null ? null : Math.round(value * per)
}
