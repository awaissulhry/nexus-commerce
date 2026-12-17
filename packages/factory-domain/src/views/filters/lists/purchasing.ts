import { PARTY_KINDS, PARTY_STATUSES } from '../../../parties/rules'
import { PARTY_TAX_MODES } from '../../../parties/tax'
import { ITEM_KINDS } from '../../../product/materials/rules'
import { CLAIM_KINDS, CLAIM_STATUSES } from '../../../purchasing/claims/rules'
import { PURCHASE_ORDER_STATUSES } from '../../../purchasing/orders'
import { REQUEST_KINDS, REQUEST_STATUSES } from '../../../purchasing/requests/requests'
import { SUBCONTRACT_ORDER_STATUSES } from '../../../purchasing/subcontracting/rules'
import { SUPPLIER_KINDS } from '../../../purchasing/suppliers-depth/rules'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST } from '../spec'

/** N33 — the filter bars of buying. A person here is the one who MADE the order or asked for the goods, as the row names them. */

/** How the supplier confirmed: through its link, in the portal, told to the office; NONE: not confirmed (yet). */
export const ORDER_CONFIRMATIONS = ['LINK', 'PORTAL', 'OFFICE', 'NONE'] as const

/**
 * Purchase orders, and their lines "Confirmed later than needed". `expectedOn`: the day an open line of a sent order is expected, its
 * confirmed day else its need day (the tiles' rule, factory-domain purchasing/orders/delivery): an order with one such line is in, and
 * late means such a line is still open before today. `material`: a line not cancelled buys it. `net`: the order's value, in its own
 * currency (purchase prices are costs).
 */
export const PURCHASE_ORDER_FILTERS = listFilters({
  list: 'purchasing.orders',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: PURCHASE_ORDER_STATUSES },
    { key: 'confirmation', kind: 'choice', values: ORDER_CONFIRMATIONS },
    { key: 'expectedOn', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'ordered', kind: 'day', words: PAST },
    { key: 'material', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'madeBy', kind: 'choice' },
    { key: 'net', kind: 'amount', needs: ['money.cost'] },
  ],
})

/**
 * Requests to buy: plan lines, reorder rows and what the office asked for, in one queue. `neededBy` late: still open (or waiting for a
 * yes) after its need date. `askedBy`: the person of an asked request; a line of the plan or of a reorder rule names nobody.
 */
export const REQUEST_FILTERS = listFilters({
  list: 'purchasing.requests',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'source', kind: 'choice', values: REQUEST_KINDS },
    { key: 'materialKind', kind: 'choice', values: ITEM_KINDS },
    { key: 'status', kind: 'choice', values: REQUEST_STATUSES },
    { key: 'material', kind: 'choice' },
    { key: 'neededBy', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'site', kind: 'choice' },
    { key: 'askedBy', kind: 'choice' },
  ],
})

/**
 * Outside work. `service`: an operation the workshop does, by its code. `back` late: due back before today and still at (or on its way
 * to) the workshop — sent, in work, partly back.
 */
export const SUBCONTRACT_FILTERS = listFilters({
  list: 'purchasing.subcontracting',
  fields: [
    { key: 'workshop', kind: 'choice' },
    { key: 'service', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: SUBCONTRACT_ORDER_STATUSES },
    { key: 'workOrder', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'back', kind: 'day', words: DEADLINE },
    { key: 'site', kind: 'choice' },
  ],
})

/** Our stock at the workshops (the same page's second grid, `f2`). */
export const WORKSHOP_STOCK_FILTERS = listFilters({
  list: 'purchasing.subcontracting.2',
  fields: [
    { key: 'workshop', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'lot', kind: 'choice' },
  ],
})

/** The jobs back with material still open (its third grid, `f3`). */
export const OPEN_BALANCE_FILTERS = listFilters({
  list: 'purchasing.subcontracting.3',
  fields: [
    { key: 'workshop', kind: 'choice' },
    { key: 'workOrder', kind: 'choice' },
  ],
})

/** Returns and claims to suppliers. `reason`: a code of the CLAIM list. `material` and `lot`: one of its lines names it. `opened`: the day it was made. */
export const SUPPLIER_CLAIM_FILTERS = listFilters({
  list: 'purchasing.claims',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: CLAIM_KINDS },
    { key: 'status', kind: 'choice', values: CLAIM_STATUSES },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'material', kind: 'choice' },
    { key: 'lot', kind: 'choice' },
    { key: 'opened', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/** Sample and development orders. `product`: the style in development; `round`: the sample round the order buys for (an order for the style alone names none). */
export const SAMPLE_ORDER_FILTERS = listFilters({
  list: 'purchasing.sourcing',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: PURCHASE_ORDER_STATUSES },
    { key: 'product', kind: 'choice' },
    { key: 'round', kind: 'choice' },
    { key: 'ordered', kind: 'day', words: PAST },
  ],
})

/** What of a supplier's documents needs a look: one runs out within 30 days, one ran out, one we ask for is not there (the Documents column's counts). */
export const SUPPLIER_DOCUMENT_STATES = ['EXPIRING', 'EXPIRED', 'MISSING'] as const
export type SupplierDocumentState = (typeof SUPPLIER_DOCUMENT_STATES)[number]

/**
 * Suppliers: the parties list seen from buying. `supplierKind`: what it is to us (tannery, workshop, carrier …); `kind`: a company or a
 * person. `taxMode`: the tax identity in force today, as on Customers.
 */
export const SUPPLIER_FILTERS = listFilters({
  list: 'purchasing.suppliers',
  fields: [
    { key: 'status', kind: 'choice', values: PARTY_STATUSES },
    { key: 'supplierKind', kind: 'choice', values: SUPPLIER_KINDS },
    { key: 'documents', kind: 'choice', values: SUPPLIER_DOCUMENT_STATES },
    { key: 'country', kind: 'choice', codes: true },
    { key: 'taxMode', kind: 'choice', values: PARTY_TAX_MODES },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'kind', kind: 'choice', values: PARTY_KINDS },
  ],
})
