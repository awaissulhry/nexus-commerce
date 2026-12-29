/**
 * Which open orders are not paid yet. Every channel says it in its own words, and Nexus kept all of them as PENDING, beside
 * orders that are paid: a bank transfer at Shopify stood under "Ready to ship" like the rest (25 December 2026).
 *
 *   paymentOf    one order, from what the channel sent. Pure.
 *   openPayments every open order that is not paid, in one light read (the whole message of a shop is never loaded)
 *
 * Paid on delivery is not paid either, and must be sent: it is told apart by the name of the payment at the shop. Nexus knows the
 * usual names; a business adds its own under Settings › Company. An order whose channel said nothing is never called unpaid.
 */
import type { OrderPayment } from '@nexus/shared/orders'
import prisma from '../../db.js'

/** The usual names, as they stand after `plain`. */
const ON_DELIVERY = [
  'cash on delivery', 'collect on delivery', 'pay on delivery', 'payment on delivery', 'paid on delivery', 'contrassegno', 'alla consegna', 'contre remboursement', 'a la livraison',
  'nachnahme', 'contra reembolso', 'contrareembolso', 'contra entrega', 'onder rembours', 'bij levering', 'za pobraniem', 'pobranie', 'postforskott',
]
const plain = (words: string) => words.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
export function isOnDelivery(name: string, ownNames: readonly string[] = []): boolean {
  const words = ` ${plain(name)} `
  return words.includes(' cod ') || ON_DELIVERY.some((known) => words.includes(known)) || ownNames.some((own) => plain(own) !== '' && words.includes(` ${plain(own)} `))
}

const bag = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
const word = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export interface PaymentOrder { channel: string; status: string; shopifyMetadata?: unknown; ebayMetadata?: unknown; amazonMetadata?: unknown }
/** Fields for a `select`: what `paymentOf` reads. */
export const PAYMENT_SELECT = { channel: true, status: true, shopifyMetadata: true, ebayMetadata: true, amazonMetadata: true } as const

/** Only an order in these states can still wait for its money: an order that is paid is PROCESSING. */
const WAITS = ['PENDING', 'AWAITING_PAYMENT']
/** `null` = paid, or the channel did not say. */
export function paymentOf(order: PaymentOrder, ownNames: readonly string[] = []): OrderPayment | null {
  if (!WAITS.includes(order.status)) return null
  if (order.status === 'AWAITING_PAYMENT') return 'NOT_PAID'
  switch (order.channel) {
    case 'SHOPIFY': {
      const shop = bag(order.shopifyMetadata)
      if (!['pending', 'partially_paid'].includes(word(shop.financial_status).toLowerCase())) return null
      const names = Array.isArray(shop.payment_gateway_names) ? shop.payment_gateway_names.map(word) : [word(shop.gateway)]
      return names.some((name) => isOnDelivery(name, ownNames)) ? 'ON_DELIVERY' : 'NOT_PAID'
    }
    case 'EBAY': return ['PENDING', 'FAILED'].includes(word(bag(order.ebayMetadata).orderPaymentStatus).toUpperCase()) ? 'NOT_PAID' : null
    // "Pending" is Amazon's own word for a payment it still checks. Its other waiting words (a product that is not out yet) are no payment.
    case 'AMAZON': return word(bag(order.amazonMetadata).OrderStatus) === 'Pending' ? 'NOT_PAID' : null
    default: return null
  }
}

/** The names of this business. No settings yet: none. */
export async function payOnDeliveryNames(): Promise<string[]> {
  return (await prisma.accountSettings.findFirst({ select: { payOnDeliveryNames: true } }))?.payOnDeliveryNames ?? []
}

export async function openPayments(): Promise<Map<string, OrderPayment>> {
  const [names, rows] = await Promise.all([
    payOnDeliveryNames(),
    prisma.$queryRaw<Array<{ id: string; channel: string; status: string; money: string | null; gateways: unknown; gateway: string | null; ebay: string | null; amazon: string | null }>>`
      SELECT o."id", o."channel"::text AS channel, o."status"::text AS status, o."shopifyMetadata"->>'financial_status' AS money, o."shopifyMetadata"->'payment_gateway_names' AS gateways,
             o."shopifyMetadata"->>'gateway' AS gateway, o."ebayMetadata"->>'orderPaymentStatus' AS ebay, o."amazonMetadata"->>'OrderStatus' AS amazon
        FROM "Order" o WHERE o."deletedAt" IS NULL AND o."status" IN ('PENDING', 'AWAITING_PAYMENT')`,
  ])
  return new Map(rows.flatMap((o) => {
    const payment = paymentOf({
      channel: o.channel, status: o.status, ebayMetadata: { orderPaymentStatus: o.ebay }, amazonMetadata: { OrderStatus: o.amazon },
      shopifyMetadata: { financial_status: o.money, payment_gateway_names: o.gateways, gateway: o.gateway },
    }, names)
    return payment ? [[o.id, payment] as const] : []
  }))
}
/** The open orders that wait for their money: they stand in a group of their own, never under "Ready to ship". */
export async function notPaidIds(): Promise<string[]> {
  return [...(await openPayments())].flatMap(([id, payment]) => (payment === 'NOT_PAID' ? [id] : []))
}
