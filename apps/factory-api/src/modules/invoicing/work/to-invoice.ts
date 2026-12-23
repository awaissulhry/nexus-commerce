import { can, holds } from '@nexus/factory-domain/core/permissions'
import { INVOICES_ISSUE } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { shippedNotInvoiced } from '../from-shipment/queue'
import { orderPrices } from '../from-shipment/store'
import { officeContextOf } from '../store'

/**
 * GET /invoicing/to-invoice (invoices.view): "Shipped, not invoiced: <order> · <sum>", one row for each order whose goods left and that no
 * issued invoice bills yet, for Today. Only for who may issue its invoice and see its price: everybody else gets no row, not a row without
 * a sum. A row is gone with the invoice; while a draft holds the goods it leads to the draft. Read only.
 */
export async function toInvoice(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, 'money.price')) return { rows: [] }
  const { customers } = await shippedNotInvoiced(caller, { companyId: query.companyId })
  const mine = customers.filter((customer) => can(actor, INVOICES_ISSUE, { companyId: customer.companyId, partyId: customer.partyId }))
  const goods = mine.flatMap((customer) =>
    [...customer.ddts.map((ddt) => ({ key: `ddt|${ddt.ddtId}`, day: ddt.date, lines: ddt.lines })), ...customer.shipments.map((shipment) => ({ key: `shipment|${shipment.shipmentId}`, day: shipment.shippedOn, lines: shipment.lines }))].flatMap((left) =>
      left.lines.flatMap((line) => (line.orderId ? [{ ...line, orderId: line.orderId, key: left.key.startsWith('shipment|') ? `${left.key}|${line.orderId}` : left.key, day: left.day, customer }] : [])),
    ),
  )
  const prices = await caller.withClient((db) => orderPrices(db, goods.map((line) => line.salesOrderLineId)))
  const orders = [...new Set(goods.map((line) => line.orderId))].map((orderId) => {
    const lines = goods.filter((line) => line.orderId === orderId)
    const first = [...lines].sort((a, b) => a.day.localeCompare(b.day))[0]!
    return {
      orderId,
      number: first.orderNumber ?? '—',
      companyId: first.customer.companyId,
      party: { id: first.customer.partyId, name: first.customer.legalName },
      amount: asMoney('price', lines.reduce((sum, line) => sum + ((line.netAmount as number | null) ?? 0), 0)),
      currency: prices.get(first.salesOrderLineId)?.currency ?? 'EUR',
      leftOn: first.day,
      /** The row of the page Invoices that makes it; a draft that holds the goods already. */
      pick: first.key,
      draftId: lines.flatMap((line) => line.drafts)[0] ?? null,
    }
  })
  return { rows: orders.sort((a, b) => a.leftOn.localeCompare(b.leftOn) || a.number.localeCompare(b.number)) }
}
