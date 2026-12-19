import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { BOOK_AMOUNT_MAX, BOOK_LIMITS, BRAND_CUSTOMER_KINDS, BRAND_PAYMENT_METHODS } from '@nexus/factory-domain/brand-book/rules'
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'

/**
 * Your customers — the routes of the brand's own book (owr-s3-1), in the shapes of `LF2/plan/S3-book-contract.md` (W1's contract: the
 * web's API layer `portal/customer/book/api.ts` uses these names; a difference is a dated line in its § 9). Every amount is minor units
 * marked `money.price`: the API leaves it OUT for a person without the price grain (the customer's Designer keeps the book, sees no
 * money) and refuses a body that sends one. No cost, no margin, no office person, no factory number in any answer. Refusals carry an
 * issue `refusal/<CODE>` (BOOK_REFUSALS) and the portal person's words.
 */

const version = z.number().int().min(1)
const kind = z.enum(BRAND_CUSTOMER_KINDS)
const method = z.enum(BRAND_PAYMENT_METHODS)
const recordType = z.enum(['SalesOrder', 'PortalOrderRequest'])
const day = businessDate()
const text = (max: number) => z.string().trim().max(max)
/** A typed cell: a text, or null / '' to empty it. */
const cell = (max: number) => text(max).nullable().optional()
const minor = z.number().int().min(0).max(BOOK_AMOUNT_MAX)
const changeValue = z.union([z.string(), z.number(), z.null()])
const customerParams = input({ id: id() })

// ---- shared answers --------------------------------------------------------------------------------------------------------

/** One of the brand's orders (a SalesOrder, or a Sent / Draft order before it is confirmed) in the portal's words. */
export const orderRef = output({
  recordType,
  recordId: id(),
  /** "Your order 13" (null: a Draft or Sent order has no number yet, D7). */
  yourNumber: z.number().int().nullable(),
  /** The brand's own reference of the order (its PO), if any — never the factory's series. */
  number: z.string().nullable(),
  subject: z.string().nullable(),
  /** The portal's nine life words (sales/order-life) and the note beside the word. */
  life: z.enum(ORDER_LIFE),
  lifeNote: output({ kind: z.enum(LIFE_NOTE_KINDS), shipped: z.number().int().optional(), total: notMoney(z.number().int().optional()) }).nullable(),
  promisedOn: z.string().nullable(),
  /** It left (or is gone): "Deliver directly" no longer changes. */
  shipped: z.boolean(),
})

const deliverTo = output({ name: z.string(), lines: z.string(), postcode: z.string().nullable(), city: z.string(), country: z.string().nullable(), phone: z.string().nullable() })

/** An order linked to a customer ("Its orders"; a child row of Payments). */
const customerOrder = output({
  /** BrandCustomerOrder.id (the link). */
  id: id(),
  version: z.number().int(),
  order: orderRef,
  /** "You sell it for": what the brand sells this order for to its customer (null: not typed yet). Not the factory price. */
  saleAmount: money.price(z.number().int().nullable()),
  /** "Deliver directly": the copy on the order the factory reads (the open OrderDeliverTo row), or null. */
  deliverTo: deliverTo.nullable(),
})

const contact = output({ id: id(), name: z.string().nullable(), role: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), seq: z.number().int(), version: z.number().int() })
const address = output({
  id: id(),
  label: z.string().nullable(),
  lines: z.string().nullable(),
  postcode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  isDelivery: z.boolean(),
  seq: z.number().int(),
  version: z.number().int(),
  /** "street, postcode city, country". */
  line: z.string(),
})
const link = output({ id: id(), label: z.string().nullable(), url: z.string().nullable(), seq: z.number().int(), version: z.number().int() })
const payment = output({
  id: id(),
  version: z.number().int(),
  amount: money.price(z.number().int()),
  currency: z.string(),
  paidOn: day,
  method,
  note: z.string().nullable(),
  byName: z.string().nullable(),
  customerOrderId: id().nullable(),
})
/** sold · received · open (sold − received, below 0 when paid too much) · over (paid too much) — and the chip. */
const bookMoney = output({
  sold: money.price(z.number().int()),
  received: money.price(z.number().int()),
  open: money.price(z.number().int()),
  over: money.price(z.number().int()),
  state: z.enum(['NO_SALE', 'NOT_PAID', 'PART_PAID', 'PAID']),
})

/** One customer of the brand (both grids and its page). */
export const customer = output({
  id: id(),
  name: z.string(),
  kind,
  note: z.string().nullable(),
  archivedAt: instant().nullable(),
  erased: z.boolean(),
  version: z.number().int(),
  /** It has an order or a payment: Delete moves it to the archive (R30 a). No amount: every reader gets it. */
  archivesOnDelete: z.boolean(),
  contacts: z.array(contact),
  addresses: z.array(address),
  /** N22 (session 6): true — a designer who does not see the contact details: no phone, e-mail, address or delivery in this answer. */
  detailsHidden: z.boolean().optional(),
  links: z.array(link),
  orders: z.array(customerOrder),
  /** The payments received (not the ones taken out), oldest first — money only. */
  payments: money.price(z.array(payment)),
  money: money.price(bookMoney),
})
const customerAnswer = output({ customer })
const may = output({ manage: z.boolean(), money: z.boolean() })

// ---- the agreement (art. 28): NOT gated ------------------------------------------------------------------------------------

const agreement = output({
  accepted: z.boolean(),
  /** The text in force (a placeholder until the Owner's adviser gives the text) and the key the web shows. */
  textVersion: z.string(),
  textKey: z.string(),
  final: z.boolean(),
  acceptedAt: instant().nullable(),
  acceptedByName: z.string().nullable(),
  /** owr-s3-1b: the text may be accepted on this server (false: the placeholder outside a local server — "not ready yet"). */
  ready: z.boolean(),
  /** The person may accept it for the brand: portal.brandCustomers.manage AND `ready`. */
  mayAccept: z.boolean(),
})
export const agreementContract = defineContract({ response: { 200: agreement } })
export const acceptAgreementContract = defineContract({ body: input({ textVersion: z.string().trim().min(1).max(40) }), response: { 200: agreement, 201: agreement } })

// ---- the book (both grids) and one customer -----------------------------------------------------------------------------------

const count = z.number().int().min(0)
/**
 * N33 F2 (next round PR-9): what the chips (and Payments' four tiles and its Totals row) stand under — the bar's term WITHOUT the chip's
 * own field, as the office's tiles count: a chip never changes them, every other field of the bar does.
 */
const bookCounts = output({
  /** Your customers' kind chips: the customers of each kind under `f` without `kind` (All = their sum). */
  kinds: output({ RIDER: count, TEAM: count, SHOP: count, COMPANY: count }),
  /** Payments under `f2` without `pay`, only with the price grain: how many customers, in each paid state, and their money (minor units). */
  pay: money.price(
    output({
      customers: count,
      NO_SALE: count,
      NOT_PAID: count,
      PART_PAID: count,
      PAID: count,
      sold: z.number().int(),
      received: z.number().int(),
      /** What the customers who owe still owe: one customer's overpayment never hides another's debt. */
      owed: z.number().int(),
      over: z.number().int(),
      owing: count,
    }),
  ),
})

export const bookContract = defineContract({
  querystring: input({
    archive: z.enum(['0', '1']).default('0'),
    /** N33 F2: Your customers' filter bar (PORTAL_CUSTOMERS_FILTERS); kept over the views, after every wall. */
    f: filterTerm(),
    /** N33 F2: Payments' filter bar (PORTAL_PAYMENTS_FILTERS, every field the price grain's). */
    f2: filterTerm(),
  }),
  response: {
    200: output({
      currency: z.string(),
      /** How many customers are in the archive (the chip's count). */
      archived: z.number().int(),
      /** archive=0: the customers in use; archive=1: the archive. By name. N33 F2: only those the bars keep (`f`, `f2`). */
      customers: z.array(customer),
      counts: bookCounts,
      /** The brand's orders no customer has yet ("Link an order…"): confirmed orders and Sent orders, never a draft or a gone one. */
      free: z.array(orderRef),
      may,
    }),
  },
})

const change = output({ id: id(), what: z.string(), before: changeValue, after: changeValue, isMoney: z.boolean(), byName: z.string().nullable(), at: instant() })
export const customerContract = defineContract({
  params: customerParams,
  response: { 200: output({ currency: z.string(), customer, free: z.array(orderRef), history: z.array(change), may }) },
})

// ---- customers, contacts, addresses, links -------------------------------------------------------------------------------------

export const createContract = defineContract({ body: input({ name: text(BOOK_LIMITS.name), kind: kind.optional() }), response: { 201: customerAnswer } })
export const patchContract = defineContract({
  params: customerParams,
  body: input({ version, name: text(BOOK_LIMITS.name).optional(), kind: kind.optional(), note: cell(BOOK_LIMITS.note) }),
  response: { 200: customerAnswer },
})
export const bulkKindContract = defineContract({ body: input({ ids: z.array(id()).min(1).max(500), kind }), response: { 200: output({ changed: z.number().int() }) } })
export const bulkDeleteContract = defineContract({ body: input({ ids: z.array(id()).min(1).max(500) }), response: { 200: output({ deleted: z.number().int(), archived: z.number().int() }) } })
export const backContract = defineContract({ params: customerParams, body: input({ version }), response: { 200: customerAnswer } })
export const eraseContract = defineContract({
  params: customerParams,
  body: input({ version: version.optional() }),
  response: { 200: output({ erased: z.literal(true), keptOnDeliveryNotes: z.number().int(), words: output({ it: z.string(), en: z.string() }) }) },
})

const contactFields = { name: cell(BOOK_LIMITS.contactName), role: cell(BOOK_LIMITS.role), phone: cell(BOOK_LIMITS.phone), email: cell(BOOK_LIMITS.email) }
const addressFields = { label: cell(BOOK_LIMITS.addressLabel), lines: cell(BOOK_LIMITS.lines), postcode: cell(BOOK_LIMITS.postcode), city: cell(BOOK_LIMITS.city), country: cell(BOOK_LIMITS.country) }
const linkFields = { label: cell(BOOK_LIMITS.linkLabel), url: cell(BOOK_LIMITS.url) }
const removeQuery = input({ version: z.coerce.number().int().min(1) })

export const addContactContract = defineContract({ params: customerParams, body: input(contactFields), response: { 201: customerAnswer } })
export const patchContactContract = defineContract({ params: input({ contactId: id() }), body: input({ version, ...contactFields }), response: { 200: customerAnswer } })
export const removeContactContract = defineContract({ params: input({ contactId: id() }), querystring: removeQuery, response: { 200: customerAnswer } })
/** The first address is "Main" and the delivery address by itself; another is "Delivery"; `isDelivery: true` moves the ONE mark. */
export const addAddressContract = defineContract({ params: customerParams, body: input({ ...addressFields, isDelivery: z.literal(true).optional() }), response: { 201: customerAnswer } })
export const patchAddressContract = defineContract({ params: input({ addressId: id() }), body: input({ version, ...addressFields, isDelivery: z.literal(true).optional() }), response: { 200: customerAnswer } })
export const removeAddressContract = defineContract({ params: input({ addressId: id() }), querystring: removeQuery, response: { 200: customerAnswer } })
export const addLinkContract = defineContract({ params: customerParams, body: input(linkFields), response: { 201: customerAnswer } })
export const patchLinkContract = defineContract({ params: input({ linkId: id() }), body: input({ version, ...linkFields }), response: { 200: customerAnswer } })
export const removeLinkContract = defineContract({ params: input({ linkId: id() }), querystring: removeQuery, response: { 200: customerAnswer } })

// ---- orders and money ---------------------------------------------------------------------------------------------------------

/** Link one of the brand's OWN orders; an order of another customer MOVES here (its sale amount goes with it; crm.js ccLink). */
export const linkOrderContract = defineContract({
  params: customerParams,
  body: input({ recordType, recordId: id() }),
  response: { 200: output({ customer, movedFrom: output({ id: id(), name: z.string() }).nullable() }) },
})
export const saleAmountContract = defineContract({ params: input({ linkId: id() }), body: input({ version, saleAmount: money.price(minor.nullable()) }), response: { 200: customerAnswer } })
export const deliverToContract = defineContract({ params: input({ linkId: id() }), body: input({ on: z.boolean() }), response: { 200: customerAnswer } })
/**
 * "For your customer" of one order (S2's doors): the customer it is linked to and its link, or nulls. owr-b-84: `open` — the brand accepted
 * the agreement in force (the book is open); false: customer and link null, nothing of the book read (the order page reads this on every
 * load: a state, never a 409).
 */
export const forOrderContract = defineContract({
  querystring: input({ salesOrderId: id().optional(), requestId: id().optional() }),
  response: { 200: output({ open: z.boolean(), customer: customer.nullable(), linkId: id().nullable(), may }) },
})

const paymentAnswer = output({
  customer,
  /** What the customer paid too much after this save (0: none); the window said it before the save. */
  paidTooMuch: money.price(z.number().int()),
})
export const addPaymentContract = defineContract({
  params: customerParams,
  body: input({
    /** Full payment: the whole amount still open (no amount sent). */
    full: z.boolean().optional(),
    amount: money.price(z.number().int().min(1).max(BOOK_AMOUNT_MAX)),
    paidOn: day,
    method,
    note: cell(BOOK_LIMITS.paymentNote),
    /** One of the customer's linked orders it pays; none: the customer's account as a whole. */
    customerOrderId: id().nullable().optional(),
  }),
  response: { 201: paymentAnswer },
})
export const patchPaymentContract = defineContract({
  params: input({ paymentId: id() }),
  body: input({
    version,
    amount: money.price(z.number().int().min(1).max(BOOK_AMOUNT_MAX)),
    paidOn: day.optional(),
    method: method.optional(),
    note: cell(BOOK_LIMITS.paymentNote),
    customerOrderId: id().nullable().optional(),
  }),
  response: { 200: paymentAnswer },
})
export const takeOutPaymentContract = defineContract({ params: input({ paymentId: id() }), body: input({ version }), response: { 200: paymentAnswer } })

// ---- export ---------------------------------------------------------------------------------------------------------------------

export const exportContract = defineContract({
  querystring: input({
    /** The selected customers, comma-separated (none: every customer in use). */
    ids: z.string().max(20_000).optional(),
    /** 1: the money columns too (only with the price grain). */
    payments: z.enum(['0', '1']).default('0'),
    format: z.enum(['CSV', 'XLSX']).default('CSV'),
    locale: z.enum(['it', 'en']).optional(),
    /** N33 F2: the file holds the rows of the screen: the bars' terms as the book's read takes them (the selected ones under them too). */
    f: filterTerm(),
    f2: filterTerm(),
  }),
  response: {},
})

// ---- the office: "Deliver directly to" of one order (the one thing of the book the factory reads) ---------------------------

export const officeDeliverToContract = defineContract({
  params: input({ orderId: id() }),
  response: {
    200: output({
      deliverTo: output({
        name: z.string(),
        lines: z.string(),
        postcode: z.string().nullable(),
        city: z.string(),
        country: z.string().nullable(),
        phone: z.string().nullable(),
        /** "street, postcode city, country". */
        line: z.string(),
        /** Where it was put: on the order, or on the Draft or Sent order it came from. */
        recordType,
        since: instant(),
      }).nullable(),
    }),
  },
})
