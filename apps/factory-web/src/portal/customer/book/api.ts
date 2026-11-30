import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'

/**
 * owr-s3-2 — Your customers + Payments: the brand's own private book (design `prototype/js/crm.js`; plan § 1 group 1, D10, D11 line 5).
 * Every call of the book, in the names builder S built (owr-s3-1, `apps/factory-api/src/modules/brand-book/{routes,contract}.ts`; the
 * first web draft `LF2/plan/S3-book-contract.md` lost to it, as that file says). zod keeps only what is named here. Money is integer
 * minor units + its currency; the server leaves every money field out for a person whose role shows no prices, so the schemas mark
 * each one optional and the pages read "absent" as "no money here". Until the brand accepted the agreement every route but the
 * agreement's answers 403 with the issue path `agreement` (`isAgreementGate`).
 */

export const BOOK_KINDS = ['RIDER', 'TEAM', 'SHOP', 'COMPANY'] as const
export type BookKind = (typeof BOOK_KINDS)[number]
export const PAY_METHODS = ['BANK_TRANSFER', 'CASH', 'CARD', 'PAYPAL', 'OTHER'] as const
export type PayMethod = (typeof PAY_METHODS)[number]
/** A customer's paid state (the server's `money.state`): No sale yet · Not paid · Part paid · Paid in full. */
export const PAY_STATES = ['NO_SALE', 'NOT_PAID', 'PART_PAID', 'PAID'] as const
export type PayState = (typeof PAY_STATES)[number]

const text = z.string().nullable().catch(null)
const person = z.object({ id: z.string(), name: z.string().nullable().catch(null) })

export const agreementSchema = z.object({
  textVersion: z.string(),
  textKey: z.string().catch(''),
  final: z.boolean().catch(false),
  accepted: z.boolean(),
  acceptedAt: text,
  acceptedBy: person.nullable().catch(null),
  mayAccept: z.boolean().catch(false),
})
export type Agreement = z.infer<typeof agreementSchema>

/** One of the brand's orders as the book shows it ("Your order 12 · subject · status"). */
export const bookOrderSchema = z.object({
  kind: z.enum(['ORDER', 'REQUEST']),
  salesOrderId: text,
  requestId: text,
  /** The customer's own number (null: a Draft or Sent order has none yet, D7). */
  yourNumber: z.object({ seq: z.number().int() }).nullable().catch(null),
  customerRef: text,
  subject: text,
  /** The order's status (CONFIRMED … DELIVERED) or the Draft or Sent order's (DRAFT, SENT …). */
  status: z.string(),
  promiseDate: text,
  currency: z.string().catch('EUR'),
  beforeShipping: z.boolean().catch(false),
  gone: z.boolean().catch(false),
})
export type BookOrder = z.infer<typeof bookOrderSchema>

/** An order linked to a customer ("Its orders"; a child row of Payments). */
export const orderLinkSchema = z.object({
  linkId: z.string(),
  customerId: z.string(),
  recordType: z.enum(['SalesOrder', 'PortalOrderRequest']),
  recordId: z.string(),
  version: z.number().int(),
  order: bookOrderSchema.nullable().catch(null),
  /** "You sell it for" (money: absent without prices; null: not typed yet). Not the factory price. */
  saleAmount: z.number().int().nullable().optional(),
  currency: z.string().catch('EUR'),
  deliverDirectly: z.object({ on: z.boolean(), line: text, may: z.boolean() }).catch({ on: false, line: null, may: false }),
})
export type OrderLink = z.infer<typeof orderLinkSchema>

export const moneySchema = z.object({ sold: z.number().int(), received: z.number().int(), open: z.number().int(), over: z.number().int(), state: z.enum(PAY_STATES).catch('NO_SALE') })
export type Money = z.infer<typeof moneySchema>

const maySchema = z.object({ manage: z.boolean(), money: z.boolean() }).catch({ manage: false, money: false })
const contactLine = z.object({ id: z.string().optional(), name: text, phone: text, email: text, version: z.number().int().optional() })
const deliverySchema = z.object({ id: z.string(), line: z.string(), city: text, isDelivery: z.boolean() })

/** A row of Your customers (no money on this page). */
export const customerRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(BOOK_KINDS).catch('RIDER'),
  archived: z.boolean().catch(false),
  erased: z.boolean().catch(false),
  version: z.number().int(),
  /** The main contact (the first): its name, phone (also WhatsApp), e-mail. */
  contact: contactLine.nullable().catch(null),
  delivery: deliverySchema.nullable().catch(null),
  orders: z.object({ count: z.number().int(), first: orderLinkSchema.nullable().catch(null) }),
})
export type CustomerRow = z.infer<typeof customerRowSchema>

export const customersSchema = z.object({
  customers: z.array(customerRowSchema),
  /** The chips' counts over the customers in use; `archived`: how many are in the archive. */
  counts: z.object({ ALL: z.number().int(), RIDER: z.number().int(), TEAM: z.number().int(), SHOP: z.number().int(), COMPANY: z.number().int(), archived: z.number().int() }),
  linkedOrders: z.number().int().catch(0),
  may: maySchema,
})
export type Customers = z.infer<typeof customersSchema>

const paymentSchema = z.object({
  id: z.string(),
  customerOrderId: text,
  amount: z.number().int(),
  currency: z.string(),
  paidOn: z.string(),
  method: z.enum(PAY_METHODS).catch('OTHER'),
  note: text,
  by: person.nullable().catch(null),
  version: z.number().int(),
  at: z.string(),
})
export type Payment = z.infer<typeof paymentSchema>

const changeSchema = z.object({ id: z.string(), at: z.string(), what: z.string(), before: z.union([z.string(), z.number(), z.null()]).catch(null), after: z.union([z.string(), z.number(), z.null()]).catch(null), isMoney: z.boolean().catch(false), by: person.nullable().catch(null) })
export type BookChange = z.infer<typeof changeSchema>

/** One customer as its page reads it; every write of a customer answers it whole. */
export const customerRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(BOOK_KINDS).catch('RIDER'),
  note: text,
  archived: z.boolean().catch(false),
  erased: z.boolean().catch(false),
  version: z.number().int(),
  contacts: z.array(z.object({ id: z.string(), name: text, role: text, phone: text, email: text, seq: z.number().int(), version: z.number().int() })).catch([]),
  addresses: z.array(z.object({ id: z.string(), label: text, lines: text, postcode: text, city: text, country: text, isDelivery: z.boolean(), seq: z.number().int(), version: z.number().int(), line: z.string().catch('') })).catch([]),
  links: z.array(z.object({ id: z.string(), label: text, url: text, seq: z.number().int(), version: z.number().int() })).catch([]),
  orders: z.array(orderLinkSchema).catch([]),
  delivery: deliverySchema.nullable().catch(null),
  money: moneySchema.optional(),
  payments: z.array(paymentSchema).optional(),
  changes: z.array(changeSchema).catch([]),
  may: maySchema,
})
export type CustomerRecord = z.infer<typeof customerRecordSchema>

/** A row of Payments (only for a role that shows prices). */
export const payRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(BOOK_KINDS).catch('RIDER'),
  version: z.number().int(),
  contact: contactLine.nullable().catch(null),
  orders: z.array(orderLinkSchema).catch([]),
  money: moneySchema.optional(),
  lastPayment: z.object({ paidOn: z.string(), amount: z.number().int() }).nullable().optional(),
})
export type PayRow = z.infer<typeof payRowSchema>

const sums = z.object({ sold: z.number().int(), received: z.number().int(), open: z.number().int(), over: z.number().int() })
export const paymentsSchema = z.object({
  kpis: z.object({ toReceive: z.number().int(), received: z.number().int(), sold: z.number().int(), owing: z.number().int(), paidTooMuch: z.number().int() }).optional(),
  counts: z.object({ ALL: z.number().int(), NOT_PAID: z.number().int(), PART_PAID: z.number().int(), PAID: z.number().int() }),
  rows: z.array(payRowSchema),
  totals: sums.optional(),
  may: maySchema,
})
export type Payments = z.infer<typeof paymentsSchema>

export const linkableSchema = z.object({ orders: z.array(z.object({ recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: z.string(), order: bookOrderSchema })) })
export type Linkable = z.infer<typeof linkableSchema>['orders'][number]

const paymentAnswer = z.object({ customer: customerRecordSchema, paidTooMuch: z.number().int().optional() })
export type PaymentAnswer = z.infer<typeof paymentAnswer>
const deleteAnswer = z.object({ deleted: z.number().int(), archived: z.number().int() })
const kindAnswer = z.object({ changed: z.number().int() })

const ROOT = '/portal/brand-customers'
const id = (value: string) => encodeURIComponent(value)

// ---- the agreement (art. 28; read before the gate) -----------------------------------------------------------------------------
export const fetchAgreement = (api: ApiClient, signal?: AbortSignal): Promise<Agreement> => api.get('/portal/brand-book/agreement', { schema: agreementSchema, signal })
export const acceptAgreement = (api: ApiClient, textVersion: string): Promise<Agreement> =>
  api.post('/portal/brand-book/agreement', { body: { textVersion }, schema: agreementSchema, idempotencyKey: newIdempotencyKey() })

/** The book is closed until the brand accepts: 403 with the issue path `agreement` (its message: the text version in force). */
export const isAgreementGate = (error: unknown): boolean => isApiError(error) && error.status === 403 && error.issues.some((issue) => issuePath(issue) === 'agreement')

// ---- Your customers ---------------------------------------------------------------------------------------------------------------
/** Every customer in use (or the archive); the page filters by kind and search itself, the counts come with it. */
export const fetchCustomers = (api: ApiClient, archived: boolean, signal?: AbortSignal): Promise<Customers> =>
  api.get(ROOT, { query: { kind: 'ALL', archived: archived ? 'true' : 'false' }, schema: customersSchema, signal })
export const fetchCustomer = (api: ApiClient, customerId: string, signal?: AbortSignal): Promise<CustomerRecord> => api.get(`${ROOT}/${id(customerId)}`, { schema: customerRecordSchema, signal })

export const newCustomer = (api: ApiClient, name: string): Promise<CustomerRecord> => api.post(ROOT, { body: { name }, schema: customerRecordSchema, idempotencyKey: newIdempotencyKey() })

export interface CustomerPatch {
  readonly name?: string
  readonly kind?: BookKind
  readonly note?: string | null
  /** The grid's contact cells: the main contact (the server makes it when there is none). */
  readonly mainContact?: { readonly name?: string | null; readonly phone?: string | null; readonly email?: string | null }
}
export const patchCustomer = (api: ApiClient, customerId: string, version: number, patch: CustomerPatch): Promise<CustomerRecord> =>
  api.request('PATCH', `${ROOT}/${id(customerId)}`, { body: { version, ...patch }, schema: customerRecordSchema })
export const setKind = async (api: ApiClient, ids: readonly string[], kind: BookKind): Promise<number> =>
  (await api.post(`${ROOT}/kind`, { body: { ids: [...ids], kind }, schema: kindAnswer, idempotencyKey: newIdempotencyKey() })).changed
export const deleteCustomers = (api: ApiClient, ids: readonly string[]) => api.post(`${ROOT}/delete`, { body: { ids: [...ids] }, schema: deleteAnswer, idempotencyKey: newIdempotencyKey() })
export const bringBack = (api: ApiClient, customerId: string, version: number): Promise<CustomerRecord> =>
  api.post(`${ROOT}/${id(customerId)}/back`, { body: { version }, schema: customerRecordSchema, idempotencyKey: newIdempotencyKey() })
/** The book as ONE spreadsheet file of the brand (the picked customers; none: every one in use); money columns only with prices. */
export const exportBook = (api: ApiClient, ids: readonly string[], locale: 'it' | 'en'): Promise<Uint8Array> =>
  api.bytes(`${ROOT}/export`, { query: { format: 'XLSX', locale, ids: ids.length > 0 ? ids.join(',') : undefined } })

// ---- orders and money ------------------------------------------------------------------------------------------------------------
export const fetchLinkable = async (api: ApiClient, signal?: AbortSignal): Promise<Linkable[]> => (await api.get(`${ROOT}/orders/linkable`, { schema: linkableSchema, signal })).orders
/** Links one of the brand's own orders to this customer; an order of another customer MOVES here. */
export const linkOrder = (api: ApiClient, customerId: string, order: Pick<Linkable, 'recordType' | 'recordId'>): Promise<CustomerRecord> =>
  api.post(`${ROOT}/${id(customerId)}/orders`, { body: { recordType: order.recordType, recordId: order.recordId }, schema: customerRecordSchema, idempotencyKey: newIdempotencyKey() })
export const setSaleAmount = (api: ApiClient, customerId: string, linkId: string, version: number, saleAmount: number | null): Promise<CustomerRecord> =>
  api.request('PATCH', `${ROOT}/${id(customerId)}/orders/${id(linkId)}`, { body: { version, saleAmount }, schema: customerRecordSchema })

export const fetchPayments = (api: ApiClient, signal?: AbortSignal): Promise<Payments> => api.get(`${ROOT}/payments`, { query: { state: 'ALL' }, schema: paymentsSchema, signal })

export interface PaymentInput {
  /** Full: what is open now (`open` sent beside it); else the amount typed. Minor units. */
  readonly amount: { readonly full: true; readonly open: number } | { readonly minor: number }
  readonly paidOn: string
  readonly method: PayMethod
  readonly note: string
}
export const addPayment = (api: ApiClient, customerId: string, input: PaymentInput): Promise<PaymentAnswer> =>
  api.post(`${ROOT}/${id(customerId)}/payments`, {
    body: { full: 'full' in input.amount, amount: 'full' in input.amount ? input.amount.open : input.amount.minor, paidOn: input.paidOn, method: input.method, note: input.note },
    schema: paymentAnswer,
    idempotencyKey: newIdempotencyKey(),
  })

// ---- owr-s3-3: the customer page (its parts, Deliver directly, a payment changed or taken out, delete one) ------------------------
export type PartKind = 'contacts' | 'addresses' | 'links'
export type PartPatch = {
  readonly name?: string | null
  readonly role?: string | null
  readonly phone?: string | null
  readonly email?: string | null
  readonly label?: string | null
  readonly lines?: string | null
  readonly postcode?: string | null
  readonly city?: string | null
  readonly country?: string | null
  readonly url?: string | null
  /** An address: moves the ONE Delivery mark here. */
  readonly isDelivery?: true
}
/** A new contact, address or link (its first cells may come with it: an address's label). */
export const addPart = (api: ApiClient, customerId: string, part: PartKind, body: PartPatch = {}): Promise<CustomerRecord> =>
  api.post(`${ROOT}/${id(customerId)}/${part}`, { body, schema: customerRecordSchema, idempotencyKey: newIdempotencyKey() })
export const patchPart = (api: ApiClient, customerId: string, part: PartKind, partId: string, version: number, patch: PartPatch): Promise<CustomerRecord> =>
  api.request('PATCH', `${ROOT}/${id(customerId)}/${part}/${id(partId)}`, { body: { version, ...patch }, schema: customerRecordSchema })
/** "Deliver directly": the factory sends this one order to the customer (it then reads that order's delivery name + address). */
export const deliverDirectly = (api: ApiClient, customerId: string, linkId: string, on: boolean): Promise<CustomerRecord> =>
  api.request('PUT', `${ROOT}/${id(customerId)}/orders/${id(linkId)}/deliver-directly`, { body: { on }, schema: customerRecordSchema, idempotencyKey: newIdempotencyKey() })
export const changePayment = (api: ApiClient, customerId: string, paymentId: string, version: number, input: { readonly amount: number; readonly paidOn: string; readonly method: PayMethod; readonly note: string }): Promise<PaymentAnswer> =>
  api.request('PATCH', `${ROOT}/${id(customerId)}/payments/${id(paymentId)}`, { body: { version, amount: input.amount, paidOn: input.paidOn, method: input.method, note: input.note === '' ? null : input.note }, schema: paymentAnswer })
export const takeOutPayment = (api: ApiClient, customerId: string, paymentId: string, version: number): Promise<PaymentAnswer> =>
  api.post(`${ROOT}/${id(customerId)}/payments/${id(paymentId)}/take-out`, { body: { version }, schema: paymentAnswer, idempotencyKey: newIdempotencyKey() })
/** "Delete the customer…": no order and no payment = DELETED; else ARCHIVED (R30 a). */
export const deleteCustomer = async (api: ApiClient, customerId: string, version: number): Promise<'DELETED' | 'ARCHIVED'> =>
  (await api.request('DELETE', `${ROOT}/${id(customerId)}`, { query: { version }, schema: z.object({ outcome: z.enum(['DELETED', 'ARCHIVED']) }) })).outcome

/**
 * The refusal's own words when the server gave them in the person's language: a 400's issue message, or a 400 / 409 domain refusal's
 * message ("This customer is in the archive."). A stale version (409 without words of ours) answers null: the page says it itself.
 */
export function refusalWordsOf(error: unknown): string | null {
  if (!isApiError(error)) return null
  const issue = error.issues.find((each) => typeof each.message === 'string' && each.message.trim() !== '' && issuePath(each) !== 'agreement')
  if (issue?.message && error.kind === 'invalid') return issue.message
  if (error.kind === 'invalid' || (error.kind === 'conflict' && error.code !== 'stale_version' && error.code !== 'conflict')) return error.message.trim() || null
  return null
}
