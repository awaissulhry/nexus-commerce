/**
 * Ship queue › "Price": what a label for an order would cost, before it has a shipment. One order, only when a person presses: a live
 * read of the carriers (the rate shop of the Shipments page, `quoteParcel`). Nothing is bought, made or saved.
 *
 * It answers what "Create shipment" would choose: the warehouse by the routing, the service by the shipping rules, else the cheapest.
 * The weight is the sum of the products. When one of them has no weight there is no price: Nexus never asks for a guessed one. The
 * carriers' prices here go by weight and country, not by the size of the box, and the answer says so.
 */
import prisma from '../../db.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { firstMatch, activeShippingRules, serviceOfRule } from '../shipping-rules/applier.js'
import { loadRuleContext } from '../shipping-rules/order-facts.js'
import { amazonFulfilledRefusal } from './amazon-fulfilled-order.js'
import { CUSTOMS_PRODUCT, customsGaps, customsPieces, customsWords, leavesTheEu } from './customs-goods.js'
import { extrasOfRule } from './label-extras.js'
import { pieceGrams } from './parcel-weight.js'
import { chosenServiceRate, quoteParcel } from './shipment-read.service.js'
import { CLOSED_ORDER } from './shipment-state.js'

export interface OrderRate {
  priceEur: number
  currencyCode: string
  carrier: string
  serviceName: string
  source: 'SENDCLOUD' | 'AMAZON_BUY_SHIPPING'
  weightGrams: number
  warehouseCode: string | null
  /** The shipping rule that names this service; null = no rule does, so it is the cheapest one. */
  rule: string | null
}
type No = { status: 404 | 409; body: { error: string; code: string } }
export type OrderRateAnswer = No | { status: 200; body: OrderRate }

const no = (code: string, error: string, status: 404 | 409 = 409): No => ({ status, body: { error, code } })
export const weightUnknown = (sku: string) => `${sku} has no weight in Nexus. Give the product its weight, or create the shipment and weigh the parcel.`

export async function orderRate(orderId: string, warn: (detail: Record<string, unknown>, message: string) => void): Promise<OrderRateAnswer> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, deletedAt: null },
    include: {
      items: { include: { product: { select: CUSTOMS_PRODUCT } } },
      shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true }, take: 1 },
    },
  })
  if (!order) return no('ORDER_NOT_FOUND', 'Order not found', 404)
  if (order.shipments.length) return no('SHIPMENT_EXISTS', 'This order has a shipment now. Its price stands under Shipments.')
  if (CLOSED_ORDER.includes(order.status)) return no('ORDER_CLOSED', 'This order is closed: it gets no label.')
  const amazonShips = await amazonFulfilledRefusal(prisma, order)
  if (amazonShips) return no('AMAZON_FULFILLED', amazonShips.error)
  const blank = order.items.find((it) => !pieceGrams(it.product))
  if (blank || order.items.length === 0) return no('WEIGHT_UNKNOWN', weightUnknown(blank?.sku ?? 'This order'))
  const country = shipToCountryOf(order)
  if (!country) return no('COUNTRY_UNKNOWN', 'The order has no country to ship to.')

  const { resolveShipmentWarehouse } = await import('./shipment.service.js')
  const [place, rules, context] = await Promise.all([resolveShipmentWarehouse(prisma, order, null), activeShippingRules(), loadRuleContext(prisma, order)])
  const warehouse = place.warehouseId ? await prisma.warehouse.findUnique({ where: { id: place.warehouseId } }) : null
  const applied = firstMatch(rules, context)
  const chosen = serviceOfRule(applied)
  if (chosen.carrierCode === 'MANUAL') return no('OWN_COURIER', `The rule “${applied!.ruleName}” sends it with your own courier: no label is bought.`)
  const weightGrams = order.items.reduce((sum, it) => sum + pieceGrams(it.product)! * it.quantity, 0)
  const rates = await quoteParcel({ id: order.id, channel: order.channel, channelOrderId: order.channelOrderId, country, lines: order.items, weightGrams, warehouse, extras: extrasOfRule(applied) }, warn)
  const named = chosenServiceRate(rates, { ...chosen, trackingCarrier: null, serviceName: null })
  const rate = named ?? rates[0]
  if (!rate) return no('NO_RATE', 'No carrier gave a price for this parcel now.')
  // Outside the EU: Sendcloud sells no label while the customs papers miss something, so its price would promise too much.
  const gaps = rate.source === 'SENDCLOUD' && leavesTheEu(country) ? customsGaps(await customsPieces(order.items as never)) : []
  if (gaps.length) return no('CUSTOMS', customsWords(country, gaps))
  return {
    status: 200,
    body: {
      priceEur: rate.priceEur, currencyCode: rate.currencyCode, carrier: rate.carrier, serviceName: rate.serviceName, source: rate.source, weightGrams,
      warehouseCode: warehouse?.code ?? null, rule: named ? applied!.ruleName : null,
    },
  }
}
