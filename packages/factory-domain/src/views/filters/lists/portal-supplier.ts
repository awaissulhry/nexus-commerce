import { INVOICE_KINDS, PURCHASE_SOURCES, SALES_SDI_STATES } from '../../../accounting/guest/files'
import { JOB_STATES } from '../../../purchasing/portal-jobs/jobs'
import { SUPPLIER_STATES } from '../../../purchasing/portal-orders/views'
import { NOTICE_STATES } from '../../../purchasing/ship-notices/rules'
import { DEADLINE, listFilters, PAST } from '../spec'

/**
 * N33 F3 + F4 — the filter bars of the supplier's, the workshop's and the accountant's portal. Every field is one the person reads on the
 * row already. NOTHING here is money (Owner answer C2), and a supplier or a workshop never filters by a customer or a brand (the brand
 * wall, Owner rule 2026-11-16): no customer, brand, price, value or amount field, and the choices are the session's party's own rows
 * (factory-api platform/list-filters/portal-supplier, the party never a parameter).
 */

/**
 * The supplier's purchase orders. `state`: the order in the supplier's words (the status pill), `delivery`: the next day goods are expected
 * (late: the row's own Late — a line past its day still waiting for goods; none: nothing expected), `material`: an article of a line of
 * the revision the supplier holds, `sent`: the day we sent the order. The chips stay beside the bar.
 */
export const PORTAL_PURCHASE_ORDERS_FILTERS = listFilters({
  list: 'portal.purchase-orders',
  fields: [
    { key: 'state', kind: 'choice', values: SUPPLIER_STATES },
    { key: 'delivery', kind: 'day', words: DEADLINE },
    { key: 'material', kind: 'choice' },
    { key: 'sent', kind: 'day', words: PAST },
  ],
})

/**
 * The workshop's jobs. `state`: the job in the workshop's words, `dueBack`: the day the goods are due back (the date agreed, else the
 * one asked; late: past it and not done), `product`: the work order's style, named as the job card names it (a private-label style by
 * our code and its kind of garment, never by a name that may carry the brand's). The chips stay beside the bar.
 */
export const PORTAL_JOBS_FILTERS = listFilters({
  list: 'portal.jobs',
  fields: [
    { key: 'state', kind: 'choice', values: JOB_STATES },
    { key: 'dueBack', kind: 'day', words: DEADLINE },
    { key: 'product', kind: 'choice' },
  ],
})

/**
 * The supplier's ship notices. `state`: the notice in the supplier's words, `order`: our purchase order it ships (by the number the
 * supplier holds), `expectedOn`: the day the goods are expected with us (late: past it, the notice still a draft or on its way).
 */
export const PORTAL_SHIP_NOTICES_FILTERS = listFilters({
  list: 'portal.ship-notices',
  fields: [
    { key: 'state', kind: 'choice', values: NOTICE_STATES },
    { key: 'order', kind: 'choice' },
    { key: 'expectedOn', kind: 'day', words: DEADLINE },
  ],
})

/**
 * The accountant's e-invoices of the period shown (N33 F4: the invoices only; the period stays the page's own). Fixed values only:
 * `kind` (invoice, deposit, credit note), `state` (a sales invoice's SDI state, a purchase invoice's way in) and `issued` (its day).
 * Never the other party: the files are the accountant's, not a list of our customers and suppliers to pick from.
 */
export const PORTAL_ACCOUNTING_FILTERS = listFilters({
  list: 'portal.accounting',
  fields: [
    { key: 'kind', kind: 'choice', values: INVOICE_KINDS },
    { key: 'state', kind: 'choice', values: [...SALES_SDI_STATES, ...PURCHASE_SOURCES] },
    { key: 'issued', kind: 'day', words: PAST },
  ],
})
