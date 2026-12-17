import { GOODS_RECEIPT_STATUSES, RECEIVING_ORDER_STATUSES, REVISING_ORDER_STATUSES } from '../../../inventory/receipts/rules'
import { lifecyclesOfStatus, TRANSFER_LIFECYCLES, TRANSFER_STATUSES, type TransferStatus } from '../../../inventory/transfers/rules'
import { READINESS_WORDS } from '../../../planning/readiness/readiness'
import { SHIPMENT_STATUSES } from '../../../shipping/shipments'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST, withAsk } from '../spec'
import { parseTerm } from '../term'

/** N33 — the filter bars of receiving, picking, transfers and shipping. Never a person (who packed, received or picked). */

/** Who carries a shipment, beside the carriers' own codes: our own van, the customer collects, none chosen yet. */
export const CARRIER_KEYS = ['SENDER', 'RECIPIENT', 'none'] as const

/**
 * Shipments: every one of the page's grids (Ship today, At risk, Exceptions, the states, the search). `carrier`: a carrier's code or
 * one of CARRIER_KEYS. `shipBy`: the day a shipment that has not left must leave (the earliest promise of its garments), so it finds
 * no shipment that left; `shipped`: the day it left.
 */
export const SHIPMENT_FILTERS = listFilters({
  list: 'warehouse.shipments',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: SHIPMENT_STATUSES },
    { key: 'carrier', kind: 'choice', codes: true },
    { key: 'order', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'shipBy', kind: 'day', words: DEADLINE },
    { key: 'shipped', kind: 'day', words: PAST },
  ],
})

/**
 * Ready to ship: one bar over its two parts, the orders with garments ready and the shipments. Its fields are Shipments' own (the same
 * term asks both reads). `shipBy`: the day promised of what has not left. An order on no shipment yet has no carrier, so a carrier
 * finds none of them.
 */
export const READY_FILTERS = listFilters({
  list: 'warehouse.ready-to-ship',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'carrier', kind: 'choice', codes: true },
    { key: 'site', kind: 'choice' },
    { key: 'shipBy', kind: 'day', words: DEADLINE },
  ],
})

/** Goods receipts. `material`: receipts with a line of it. Never who received. */
export const RECEIPT_FILTERS = listFilters({
  list: 'warehouse.receipts',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: GOODS_RECEIPT_STATUSES },
    { key: 'purchaseOrder', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'received', kind: 'day', words: PAST },
  ],
})

/** The order lines still to receive, the page's other list (its own term, `f2`). `status` is the order's; `due` the day the line is needed. */
export const EXPECTED_FILTERS = listFilters({
  list: 'warehouse.receipts.2',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: [...RECEIVING_ORDER_STATUSES, ...REVISING_ORDER_STATUSES] },
    { key: 'purchaseOrder', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
  ],
})

/**
 * Transfers between sites. `status`: the state its column says (received with a difference open, closed with none). `material`: transfers with a line of it. `differences`: a difference not settled yet (worked out from the
 * lines). `shipOn` is late while the transfer is still a draft, `expectedOn` while its goods are on their way.
 */
export const TRANSFER_FILTERS = listFilters({
  list: 'warehouse.transfers',
  fields: [
    { key: 'status', kind: 'choice', values: TRANSFER_LIFECYCLES },
    { key: 'from', kind: 'choice' },
    { key: 'to', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'shipOn', kind: 'day', words: DEADLINE },
    { key: 'expectedOn', kind: 'day', words: DEADLINE },
    { key: 'differences', kind: 'choice', values: ['true'] },
  ],
})

/** An older link's `?status=` read into the bar, unless the bar asks a state already: RECEIVED meant the received ones, with a difference open or not. */
export function withTransferStatus(term: string, status: string | null): string {
  const { clauses, problems } = parseTerm(term)
  if (!(TRANSFER_STATUSES as readonly (string | null)[]).includes(status) || problems.length > 0 || clauses.some((clause) => clause.key === 'status')) return term
  return withAsk(term, 'status', { kind: 'choice', values: lifecyclesOfStatus(status as TransferStatus) })
}

/** Picking & kits, one row per work order. `readiness` (the plan's word) and `cutOn` (the plan's first day) are worked out; `cutOn` is late while the kit is not complete. Never who picked. */
export const PICKING_FILTERS = listFilters({
  list: 'warehouse.picking',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'readiness', kind: 'choice', values: READINESS_WORDS },
    { key: 'product', kind: 'choice' },
    { key: 'cutOn', kind: 'day', words: DEADLINE },
    { key: 'site', kind: 'choice' },
  ],
})
