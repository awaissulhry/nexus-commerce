import { OPEN_STATUSES, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { asMoney, type Money } from '@nexus/factory-domain/money/marked'
import { freightByRule, type FreightRule } from '@nexus/factory-domain/shipping/shipments/freight'
import { shipmentsOfOrderWhere } from '../../shipping/shipments/orders-of'
import type { Reader } from './store'

/** What the transport will add to an order's next invoice, without VAT: a known sum, or the site's price for each delivery or each box. */
export interface TransportToCome {
  readonly amount: Money<'price', number>
  readonly per: 'ALL' | 'DELIVERY' | 'BOX'
}

/**
 * The transport is on no line of the order: it comes with the invoice. So the order says it before, to the office and to the customer. The
 * goods left: what their deliveries charge and no invoice asks yet. They have still to leave: the rule of the site that ships them. Null:
 * nothing is to come (it is free, the customer collects, or it is invoiced).
 */
export async function transportToCome(db: Reader, order: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly status: string; readonly currency: string; readonly netAmount: number }): Promise<TransportToCome | null> {
  if (order.status === 'CANCELLED') return null
  // On the invoice of a delivery's first order, once (invoicing/from-shipment).
  const left = await db.shipment.findMany({ where: { salesOrderId: order.id, shippedAt: { not: null }, freightCharge: { gt: 0 } }, select: { id: true, freightCharge: true } })
  if (left.length > 0) {
    const ddts = await db.ddt.findMany({ where: { shipmentId: { in: left.map((row) => row.id) } }, select: { id: true, shipmentId: true } })
    const asked = await db.invoiceLine.findMany({ where: { kind: 'CHARGE', chargeKind: 'FREIGHT', invoice: { status: { not: 'DRAFT' }, docType: { in: ['TD01', 'TD24'] } }, OR: [{ ddtId: { in: ddts.map((row) => row.id) } }, { ddtId: null, invoice: { salesOrderId: order.id } }] }, select: { ddtId: true, netAmount: true } })
    const billed = new Set(ddts.filter((ddt) => asked.some((line) => line.ddtId === ddt.id)).map((ddt) => ddt.shipmentId))
    const open = left.filter((row) => !billed.has(row.id)).reduce((sum, row) => sum + (row.freightCharge ?? 0), 0) - asked.filter((line) => line.ddtId === null).reduce((sum, line) => sum + line.netAmount, 0)
    if (open > 0) return { amount: asMoney('price', open), per: 'ALL' }
  }
  if (!OPEN_STATUSES.includes(order.status as SalesOrderStatus)) return null
  // The customer collects it: no delivery of ours to charge.
  if (await db.shipment.findFirst({ where: { ...shipmentsOfOrderWhere(order.id), transportBy: 'RECIPIENT', status: { not: 'CANCELLED' } }, select: { id: true } })) return null
  const sites = [...new Set((await db.salesOrderLine.findMany({ where: { orderId: order.id, siteId: { not: null } }, select: { siteId: true }, distinct: ['siteId'] })).map((line) => line.siteId!))]
  const settings = await db.shippingSettings.findMany({ where: { companyId: order.companyId, ...(sites.length > 0 ? { siteId: { in: sites } } : {}) }, select: { freightRule: true, freightAmount: true, freightFreeFrom: true } })
  // Several sites with several prices: nobody knows yet which one ships.
  const rules = new Map(settings.map((row) => [`${row.freightRule}/${row.freightAmount}/${row.freightFreeFrom}`, row]))
  if (rules.size !== 1) return null
  const [rule] = [...rules.values()]
  const party = await db.party.findUnique({ where: { id: order.partyId }, select: { incoterm: true } })
  const company = await db.company.findUnique({ where: { id: order.companyId }, select: { currency: true } })
  const { charge, basis } = freightByRule({
    settings: { rule: rule!.freightRule as FreightRule, amount: rule!.freightAmount, freeFrom: rule!.freightFreeFrom, currency: company?.currency ?? 'EUR' },
    transportBy: 'SENDER',
    incoterm: party?.incoterm ?? null,
    orderCurrency: order.currency,
    orderNet: order.netAmount,
    parcels: 1,
  })
  return charge && charge > 0 ? { amount: asMoney('price', charge), per: basis === 'PER_PARCEL' ? 'BOX' : 'DELIVERY' } : null
}
