import type { SupplierInvoice } from '../api'

/** An open invoice with a line of goods that found no order, or an order whose price nobody wrote (it says 0): its goods may wait for their price. */
export const asksForGoods = (invoice: Pick<SupplierInvoice, 'kind' | 'status' | 'lines' | 'matches'>): boolean =>
  invoice.kind === 'INVOICE' &&
  (invoice.status === 'RECEIVED' || invoice.status === 'DISPUTED') &&
  (invoice.lines.some((line) => line.kind === 'GOODS' && line.purchaseOrderLine === null && line.subcontractOrder === null) || invoice.matches.some((match) => match.orderedUnitPrice !== undefined && Number(match.orderedUnitPrice) === 0))
