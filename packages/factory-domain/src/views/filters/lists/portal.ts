import { BOOK_PAYMENT_CHIPS, BRAND_CUSTOMER_KINDS } from '../../../brand-book/rules'
import { PRICED_LIVES } from '../../../pricing/lives'
import { BRAND_HEALTHS } from '../../../production-brand/health'
import { BRAND_STAGES } from '../../../production-brand/stages'
import { BRAND_SIDES } from '../../../production-brand/waiting'
import { CASE_TYPES, COMPLAINT_CASE_STATES, RETURN_CASE_STATES, ROW_WISHES } from '../../../sales/portal-returns/rules'
import { ORDER_WAITS_FOR } from '../../../sales/orders/waits'
import { SHEET_ROW_KINDS } from '../../../sales/portal-orders/sheet-rows'
import { CUSTOMER_ORDER_STATUSES } from '../../../sales/portal-orders/status'
import { PORTAL_REQUEST_STATES } from '../../../sales/portal-requests/state'
import { SHOWN_INVOICE_STATUSES } from '../../../sales/portal-documents/library'
import { BRAND_ROUND_STATUSES, STYLE_STAGES } from '../../../sales/portal-samples/rules'
import { SAMPLE_KINDS } from '../../../sales/samples/rules'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST } from '../spec'

/**
 * N33 — the filter bars of the customer's portal. Every field is one the customer reads on the row already: never an office person,
 * an office number, a site or a department, and never a count over another customer. The choices are this party's own rows (the
 * session's party, never a parameter: factory-api platform/list-filters/portal).
 */

/**
 * Returns & claims, one sheet of the customer's returns and its complaints. `status` says the customer's own words of a case (a
 * return's and a complaint's are apart); a field a complaint does not have (a wish, a reason, an order) gives no complaint.
 */
export const PORTAL_RETURNS_FILTERS = listFilters({
  list: 'portal.returns',
  fields: [
    { key: 'status', kind: 'choice', values: [...RETURN_CASE_STATES, ...COMPLAINT_CASE_STATES] },
    { key: 'kind', kind: 'choice', values: CASE_TYPES },
    // NONE: "Let us decide" (no wish of the row).
    { key: 'wish', kind: 'choice', values: [...ROW_WISHES, 'NONE'] },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'opened', kind: 'day', words: PAST },
  ],
})

/**
 * My production, its List and its Board: ONE term for both (the chips stay beside it). `problem`: a problem the customer reported,
 * still waiting on us or answered; NONE: no problem.
 */
export const PORTAL_PRODUCTION_FILTERS = listFilters({
  list: 'portal.production',
  fields: [
    { key: 'stage', kind: 'choice', values: BRAND_STAGES },
    { key: 'health', kind: 'choice', values: BRAND_HEALTHS },
    { key: 'waitingOn', kind: 'choice', values: BRAND_SIDES },
    { key: 'problem', kind: 'choice', values: ['WAITING_ON_US', 'ANSWERED', 'NONE'] },
    { key: 'product', kind: 'choice' },
    { key: 'promised', kind: 'day', words: DEADLINE },
    { key: 'ordered', kind: 'day', words: PAST },
  ],
})

/** The kinds of the rows of Orders & requests: an order, a Sent order not decided yet, a draft, and a request written to us. */
export const PORTAL_ORDER_ROW_KINDS = [...SHEET_ROW_KINDS, 'INQUIRY'] as const

/**
 * Orders & requests, its Sheet and its List: ONE term for both, its file and the requests beside the orders. `status` says an order's
 * customer status and a request's own state (apart: their codes differ); a draft has neither. `waits` is the order's window "For you"
 * and the factory's side (sales/orders/waits, the ONE rule), `unread` what is bold for this person: a request written to us has no
 * window, so neither keeps one. No price, and never an office number.
 */
export const PORTAL_ORDERS_FILTERS = listFilters({
  list: 'portal.orders',
  fields: [
    { key: 'kind', kind: 'choice', values: PORTAL_ORDER_ROW_KINDS },
    { key: 'status', kind: 'choice', values: [...CUSTOMER_ORDER_STATUSES, ...PORTAL_REQUEST_STATES] },
    { key: 'waits', kind: 'choice', values: ORDER_WAITS_FOR },
    { key: 'unread', kind: 'choice', values: ['yes'] },
    { key: 'needsYou', kind: 'choice', values: ['yes'] },
    { key: 'promised', kind: 'day', words: DEADLINE },
    { key: 'wanted', kind: 'day', words: ['today', 'this-week', 'next-week', 'next-30-days', 'none'] },
    { key: 'ordered', kind: 'day', words: PAST },
    { key: 'product', kind: 'choice' },
  ],
})

/**
 * Documents › the library. `kind`: the kinds of the documents this person sees (read from the rows: a person without prices is
 * never offered an invoice or a price list). `order`: the customer's own orders (its number and PO, never the office's), `new`: not
 * opened since the last visit, `expires`: a declaration's "valid until" (late: no longer valid). The chips stay beside the bar.
 */
export const PORTAL_DOCUMENTS_FILTERS = listFilters({
  list: 'portal.documents',
  fields: [
    { key: 'kind', kind: 'choice', codes: true },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'issued', kind: 'day', words: PAST },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'new', kind: 'choice', values: ['yes'] },
    { key: 'expires', kind: 'day', words: ['late', 'next-30-days', 'none'] },
  ],
})

/** What a row of To pay is: an invoice by its fiscal type (OTHER: a type without words of its own), or a deposit asked. */
export const TO_PAY_KINDS = ['TD01', 'TD02', 'TD04', 'TD24', 'OTHER', 'DEPOSIT'] as const

/**
 * Documents › To pay (the page's second grid): what is still open. Every row is open, so its due day always has a date and "late"
 * is a row past it. `sdi`: the e-invoice's state (a deposit has none). No amount: the amounts are the price grain's.
 */
export const PORTAL_TO_PAY_FILTERS = listFilters({
  list: 'portal.documents.2',
  fields: [
    { key: 'kind', kind: 'choice', values: TO_PAY_KINDS },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'issued', kind: 'day', words: PAST },
    { key: 'sdi', kind: 'choice', values: SHOWN_INVOICE_STATUSES },
  ],
})

/**
 * Samples › the styles of the brand. `stage`: how far the style is (the brand's words), `season` its season's code, `next` the next
 * date a round of it waits for, `needsYou` a round waiting for the brand's decision.
 */
export const PORTAL_SAMPLE_STYLES_FILTERS = listFilters({
  list: 'portal.samples',
  fields: [
    { key: 'stage', kind: 'choice', values: STYLE_STAGES },
    { key: 'season', kind: 'choice', codes: true },
    { key: 'next', kind: 'day', words: DEADLINE },
    { key: 'needsYou', kind: 'choice', values: ['yes'] },
  ],
})

/**
 * Samples › the rounds (the page's second grid). `status`: the brand's words of a round (its decision said in it), `product` its
 * style, `due` when a decision is due (late: still open past it), `sent` and `received` its days. Never the office's round number.
 */
export const PORTAL_SAMPLE_ROUNDS_FILTERS = listFilters({
  list: 'portal.samples.2',
  fields: [
    { key: 'status', kind: 'choice', values: BRAND_ROUND_STATUSES },
    { key: 'kind', kind: 'choice', values: SAMPLE_KINDS },
    { key: 'product', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'sent', kind: 'day', words: PAST },
    { key: 'received', kind: 'day', words: PAST },
  ],
})

/**
 * Orders › Prices, the customer's own price beside the factory's (N33 F1). `order` and `ordered` are a confirmed order's own (a draft or
 * a sent order has neither); `state` the row's life as its chip says it; `price` the tabs' own question (one picked IS its tab);
 * `material` a line's leather (NONE: a line without one). The rows are the session's party's only. Every field asks the price grain
 * (N33 F5): the page is the price grain's, and without it neither the bar, its choices nor its term tells a name of these rows.
 */
export const PORTAL_PRICES_FILTERS = listFilters({
  list: 'portal.prices',
  fields: [
    { key: 'order', kind: 'choice', needs: ['money.price'] },
    { key: 'state', kind: 'choice', values: PRICED_LIVES, needs: ['money.price'] },
    { key: 'price', kind: 'choice', values: ['neq', 'open', 'eq'], needs: ['money.price'] },
    { key: 'ordered', kind: 'day', words: PAST, needs: ['money.price'] },
    { key: 'product', kind: 'choice', needs: ['money.price'] },
    { key: 'material', kind: 'choice', none: true, needs: ['money.price'] },
  ],
})

/**
 * Orders › Agreed prices, the customer's own sheet of the year the page shows (the year stays the page's own). `material`: a row's leather
 * (NONE: none), `asked`: a cell of the row waits for the factory's answer to an ask. Every field asks the price grain (N33 F5).
 */
export const PORTAL_AGREED_FILTERS = listFilters({
  list: 'portal.agreed',
  fields: [
    { key: 'product', kind: 'choice', needs: ['money.price'] },
    { key: 'material', kind: 'choice', none: true, needs: ['money.price'] },
    { key: 'asked', kind: 'choice', values: ['yes', 'no'], needs: ['money.price'] },
  ],
})

/**
 * Customers › Your customers, the brand's OWN book (N33 F2): its customers, never the factory's (so `endCustomer`, never `customer`, on
 * Payments). `kind` IS the chips (one kind picked is its chip); `owes` a customer with money still to come (the price grain only, N33 F5);
 * `openOrder` a customer with an order not delivered yet; `city` a city of its addresses, picked by one of its addresses' ids (no address
 * text in a link), so a person who does not see the contact details (N22) reads no city and the term finds nothing. The archive stays the
 * page's own switch. Kept on the server over the views, after every wall (factory-api modules/brand-book/bar).
 */
export const PORTAL_CUSTOMERS_FILTERS = listFilters({
  list: 'portal.customers',
  fields: [
    { key: 'kind', kind: 'choice', values: BRAND_CUSTOMER_KINDS },
    { key: 'owes', kind: 'choice', values: ['yes'], needs: ['money.price'] },
    { key: 'openOrder', kind: 'choice', values: ['yes'] },
    { key: 'city', kind: 'choice' },
  ],
})

/**
 * Customers › Payments, the brand's own money (N33 F2): `pay` IS the chips (Not paid · Part paid · Paid in full: the book's ONE state,
 * brand-book/rules moneyOf), `endCustomer` one of the brand's customers, `order` one of its orders linked to them, `paidOn` the day a
 * payment came in. Every field asks the price grain (N33 F5): the page is the price grain's.
 */
export const PORTAL_PAYMENTS_FILTERS = listFilters({
  list: 'portal.customers.2',
  fields: [
    { key: 'pay', kind: 'choice', values: BOOK_PAYMENT_CHIPS, needs: ['money.price'] },
    { key: 'endCustomer', kind: 'choice', needs: ['money.price'] },
    { key: 'order', kind: 'choice', needs: ['money.price'] },
    { key: 'paidOn', kind: 'day', words: PAST, needs: ['money.price'] },
  ],
})
