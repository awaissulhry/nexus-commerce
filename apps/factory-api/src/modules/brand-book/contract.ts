import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { BOOK_AMOUNT_MAX, BOOK_LIMITS, BOOK_PAYMENT_STATES, BRAND_CUSTOMER_KINDS, BRAND_PAYMENT_METHODS } from '@nexus/factory-domain/brand-book/rules'

/**
 * Your customers — the routes of the brand's own book (owr-s3-1; R3 § 1A, § 3A; prototype crm.js, rec.js ccBody). Every amount is
 * minor units marked `money.price`: the API drops it for a person without the price grain (the customer's Designer keeps the book,
 * sees no money), and refuses a body that sends one. No cost, no margin, no office person, no factory number in any answer.
 * The words of a refusal are the portal person's (Italian or English); the web words every key and state itself.
 */

const words = output({ it: z.string(), en: z.string() })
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
const person = output({ id: id(), name: z.string().nullable() })
const customerParams = input({ customerId: id() })

// ---- shared answers --------------------------------------------------------------------------------------------------------

/** One of the brand's orders (a SalesOrder, or a Draft or Sent order before it is confirmed). */
const bookOrder = output({
  kind: z.enum(['ORDER', 'REQUEST']),
  salesOrderId: id().nullable(),
  requestId: id().nullable(),
  /** "Your order 12" (null: a Draft or Sent order has no number yet, D7). */
  yourNumber: output({ seq: z.number().int(), words }).nullable(),
  customerRef: z.string().nullable(),
  subject: z.string().nullable(),
  status: z.string(),
  promiseDate: z.string().nullable(),
  currency: z.string(),
  companyId: id(),
  beforeShipping: z.boolean(),
  gone: z.boolean(),
})

/** An order linked to a customer ("Its orders"; a child row of Payments). */
export const orderLink = output({
  linkId: id(),
  customerId: id(),
  recordType,
  recordId: id(),
  version: z.number().int(),
  order: bookOrder.nullable(),
  /** "You sell it for": what the brand sells this order for to its customer (null: not typed yet). Not the factory price. */
  saleAmount: money.price(z.number().int().nullable()),
  currency: z.string(),
  /** "Deliver directly": the factory sends this order to the customer (the only thing of the book the factory reads). */
  deliverDirectly: output({ on: z.boolean(), line: z.string().nullable(), may: z.boolean() }),
})

const may = output({ manage: z.boolean(), money: z.boolean() })

/** A customer's money (sold · received · remaining · paid too much · the chip). */
const bookMoney = output({
  sold: money.price(z.number().int()),
  received: money.price(z.number().int()),
  open: money.price(z.number().int()),
  over: money.price(z.number().int()),
  state: z.enum(BOOK_PAYMENT_STATES),
})

const contactView = output({ id: id(), name: z.string().nullable(), role: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), seq: z.number().int(), version: z.number().int() })
const addressView = output({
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
const linkView = output({ id: id(), label: z.string().nullable(), url: z.string().nullable(), seq: z.number().int(), version: z.number().int() })
const paymentView = output({
  id: id(),
  customerOrderId: id().nullable(),
  amount: money.price(z.number().int()),
  currency: z.string(),
  paidOn: day,
  method,
  note: z.string().nullable(),
  by: person,
  version: z.number().int(),
  at: instant(),
})
const changeView = output({ id: id(), at: instant(), what: z.string(), before: changeValue, after: changeValue, isMoney: z.boolean(), by: person })

/** One customer as its page reads it (band, Overview, Work, Money, People & addresses). */
export const customerRecord = output({
  id: id(),
  name: z.string(),
  kind,
  note: z.string().nullable(),
  archived: z.boolean(),
  erased: z.boolean(),
  version: z.number().int(),
  createdAt: instant(),
  contacts: z.array(contactView),
  addresses: z.array(addressView),
  links: z.array(linkView),
  orders: z.array(orderLink),
  /** The delivery address (the one marked Delivery, else the first), or null. */
  delivery: output({ id: id(), line: z.string(), city: z.string().nullable(), isDelivery: z.boolean() }).nullable(),
  money: money.price(bookMoney),
  /** The payments received (not the ones taken out), oldest first. */
  payments: money.price(z.array(paymentView)),
  /** The brand's own history of this customer, newest first ("What changed"); a money line only with the price grain. */
  changes: z.array(changeView),
  may,
})

/** A row of Your customers (no money on this page). */
const customerRow = output({
  id: id(),
  name: z.string(),
  kind,
  archived: z.boolean(),
  erased: z.boolean(),
  version: z.number().int(),
  /** The main contact (the first): its name, phone (also WhatsApp), e-mail. */
  contact: output({ id: id(), name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), version: z.number().int() }).nullable(),
  delivery: output({ id: id(), line: z.string(), city: z.string().nullable(), isDelivery: z.boolean() }).nullable(),
  orders: output({ count: z.number().int(), first: orderLink.nullable() }),
})

// ---- the agreement (art. 28) ------------------------------------------------------------------------------------------------

const agreementView = output({
  /** The text in force: its version and the key the web shows (a placeholder until the Owner's adviser gives the text). */
  textVersion: z.string(),
  textKey: z.string(),
  final: z.boolean(),
  accepted: z.boolean(),
  acceptedAt: instant().nullable(),
  acceptedBy: person.nullable(),
  /** The person may accept it for the brand (portal.brandCustomers.manage). */
  mayAccept: z.boolean(),
})
export const agreementContract = defineContract({ response: { 200: agreementView } })
export const acceptAgreementContract = defineContract({ body: input({ textVersion: z.string().trim().min(1).max(40) }), response: { 200: agreementView } })

// ---- the grid and the customers ----------------------------------------------------------------------------------------------

export const listContract = defineContract({
  querystring: input({
    kind: z.enum(['ALL', ...BRAND_CUSTOMER_KINDS]).default('ALL'),
    q: z.string().trim().max(BOOK_LIMITS.search).optional(),
    /** true: the archive (the "Archive" chip). */
    archived: z.enum(['true', 'false']).default('false'),
  }),
  response: {
    200: output({
      customers: z.array(customerRow),
      /** The chips' counts over the customers in use (the archive has its own). */
      counts: output({ ALL: z.number().int(), RIDER: z.number().int(), TEAM: z.number().int(), SHOP: z.number().int(), COMPANY: z.number().int(), archived: z.number().int() }),
      /** Orders linked to the customers in use (the grid's foot). */
      linkedOrders: z.number().int(),
      may,
    }),
  },
})

export const createContract = defineContract({ body: input({ name: text(BOOK_LIMITS.name).min(1), kind: kind.optional() }), response: { 201: customerRecord } })
export const recordContract = defineContract({ params: customerParams, response: { 200: customerRecord } })
export const patchContract = defineContract({
  params: customerParams,
  body: input({
    version,
    name: text(BOOK_LIMITS.name).optional(),
    kind: kind.optional(),
    note: cell(BOOK_LIMITS.note),
    /** The grid's contact cells: the main contact (made when there is none). */
    mainContact: input({ name: cell(BOOK_LIMITS.contactName), phone: cell(BOOK_LIMITS.phone), email: cell(BOOK_LIMITS.email) }).optional(),
  }),
  response: { 200: customerRecord },
})
export const bulkKindContract = defineContract({ body: input({ ids: z.array(id()).min(1).max(500), kind }), response: { 200: output({ changed: z.number().int() }) } })
export const bulkDeleteContract = defineContract({ body: input({ ids: z.array(id()).min(1).max(500) }), response: { 200: output({ deleted: z.number().int(), archived: z.number().int() }) } })
export const deleteContract = defineContract({
  params: customerParams,
  querystring: input({ version: z.coerce.number().int().min(1) }),
  response: { 200: output({ outcome: z.enum(['DELETED', 'ARCHIVED']) }) },
})
export const versionContract = defineContract({ params: customerParams, body: input({ version }), response: { 200: customerRecord } })
export const eraseContract = defineContract({
  params: customerParams,
  body: input({ version }),
  response: { 200: output({ erased: z.literal(true), keptOnDeliveries: z.number().int(), words }) },
})

// ---- contacts, addresses, links ------------------------------------------------------------------------------------------------

const contactFields = { name: cell(BOOK_LIMITS.contactName), role: cell(BOOK_LIMITS.role), phone: cell(BOOK_LIMITS.phone), email: cell(BOOK_LIMITS.email) }
const addressFields = { label: cell(BOOK_LIMITS.addressLabel), lines: cell(BOOK_LIMITS.lines), postcode: cell(BOOK_LIMITS.postcode), city: cell(BOOK_LIMITS.city), country: cell(BOOK_LIMITS.country) }
const linkFields = { label: cell(BOOK_LIMITS.linkLabel), url: cell(BOOK_LIMITS.url) }
const partQuery = input({ version: z.coerce.number().int().min(1) })

export const addContactContract = defineContract({ params: customerParams, body: input(contactFields), response: { 201: customerRecord } })
export const patchContactContract = defineContract({ params: input({ customerId: id(), contactId: id() }), body: input({ version, ...contactFields }), response: { 200: customerRecord } })
export const removeContactContract = defineContract({ params: input({ customerId: id(), contactId: id() }), querystring: partQuery, response: { 200: customerRecord } })
/** `isDelivery: true` moves the ONE Delivery mark to this address (the first address is the delivery address by itself). */
export const addAddressContract = defineContract({ params: customerParams, body: input({ ...addressFields, isDelivery: z.literal(true).optional() }), response: { 201: customerRecord } })
export const patchAddressContract = defineContract({ params: input({ customerId: id(), addressId: id() }), body: input({ version, ...addressFields, isDelivery: z.literal(true).optional() }), response: { 200: customerRecord } })
export const removeAddressContract = defineContract({ params: input({ customerId: id(), addressId: id() }), querystring: partQuery, response: { 200: customerRecord } })
export const addLinkContract = defineContract({ params: customerParams, body: input(linkFields), response: { 201: customerRecord } })
export const patchLinkContract = defineContract({ params: input({ customerId: id(), linkId: id() }), body: input({ version, ...linkFields }), response: { 200: customerRecord } })
export const removeLinkContract = defineContract({ params: input({ customerId: id(), linkId: id() }), querystring: partQuery, response: { 200: customerRecord } })

// ---- orders ---------------------------------------------------------------------------------------------------------------------

/** The brand's orders no customer has yet ("Link an order…"): confirmed orders and Sent orders (never a draft or a gone one). */
export const linkableContract = defineContract({ response: { 200: output({ orders: z.array(output({ recordType, recordId: id(), order: bookOrder })) }) } })
/** Link one of the brand's own orders to this customer; an order linked to another customer MOVES here (crm.js ccLink). */
export const linkOrderContract = defineContract({ params: customerParams, body: input({ recordType, recordId: id() }), response: { 200: customerRecord } })
export const saleAmountContract = defineContract({
  params: input({ customerId: id(), linkId: id() }),
  body: input({ version, saleAmount: money.price(minor.nullable()) }),
  response: { 200: customerRecord },
})
export const deliverDirectlyContract = defineContract({ params: input({ customerId: id(), linkId: id() }), body: input({ on: z.boolean() }), response: { 200: customerRecord } })
/** "For your customer" of one order (S2's doors): the customer it is linked to and the link, or nulls. */
export const forOrderContract = defineContract({
  querystring: input({ salesOrderId: id().optional(), requestId: id().optional() }),
  response: {
    200: output({
      customer: output({ id: id(), name: z.string(), kind, archived: z.boolean(), contact: output({ name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable() }).nullable() }).nullable(),
      link: orderLink.nullable(),
      may,
    }),
  },
})

// ---- payments -------------------------------------------------------------------------------------------------------------------

const paymentRow = output({
  id: id(),
  name: z.string(),
  kind,
  version: z.number().int(),
  contact: output({ name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable() }).nullable(),
  orders: z.array(orderLink),
  money: money.price(bookMoney),
  lastPayment: money.price(output({ paidOn: day, amount: money.price(z.number().int()) }).nullable()),
})
export const paymentsContract = defineContract({
  querystring: input({ state: z.enum(['ALL', 'NOT_PAID', 'PART_PAID', 'PAID']).default('ALL') }),
  response: {
    200: output({
      kpis: money.price(output({ toReceive: money.price(z.number().int()), received: money.price(z.number().int()), sold: money.price(z.number().int()), owing: notMoney(z.number().int()), paidTooMuch: money.price(z.number().int()) })),
      counts: output({ ALL: z.number().int(), NOT_PAID: z.number().int(), PART_PAID: z.number().int(), PAID: z.number().int() }),
      rows: z.array(paymentRow),
      totals: money.price(output({ sold: money.price(z.number().int()), received: money.price(z.number().int()), open: money.price(z.number().int()), over: money.price(z.number().int()) })),
      may,
    }),
  },
})

const paymentAnswer = output({
  customer: customerRecord,
  /** What the customer paid too much after this save (0: none); the window said it before the save. */
  paidTooMuch: money.price(z.number().int()),
})
export const addPaymentContract = defineContract({
  params: customerParams,
  body: input({
    /** Full payment: the whole amount still open (no amount sent). */
    full: z.boolean().default(false),
    amount: money.price(z.number().int().min(1).max(BOOK_AMOUNT_MAX)),
    paidOn: day,
    method,
    note: text(BOOK_LIMITS.paymentNote).optional(),
    /** One of the customer's linked orders it pays; none: the customer's account as a whole. */
    customerOrderId: id().nullable().optional(),
  }),
  response: { 201: paymentAnswer },
})
export const patchPaymentContract = defineContract({
  params: input({ customerId: id(), paymentId: id() }),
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
export const takeOutPaymentContract = defineContract({ params: input({ customerId: id(), paymentId: id() }), body: input({ version }), response: { 200: paymentAnswer } })

// ---- export ---------------------------------------------------------------------------------------------------------------------

export const exportContract = defineContract({
  querystring: input({
    format: z.enum(['XLSX', 'CSV']).default('XLSX'),
    locale: z.enum(['it', 'en']).optional(),
    /** The selected customers, comma-separated (none: every customer in use). */
    ids: z.string().max(20_000).optional(),
    /** The archive too. */
    archived: z.enum(['true', 'false']).default('false'),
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
