import { z } from 'zod'
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * owr-s3-2 — Your customers + Payments: the brand's own private book (design `prototype/js/crm.js`; plan § 1 group 1, D10, D11 line 5).
 * Every call of the book, in the names of `LF2/plan/S3-book-contract.md` as builder S built them (owr-s3-1 head 6c3281bfe3,
 * `apps/factory-api/src/modules/brand-book/contract.ts`, with the contract's § 9 changes). zod keeps only what
 * is named here. Money is integer minor units + its currency; a field of money is ABSENT for a person whose role shows no prices (the
 * server never sends it), so the schemas mark every one optional and the pages read "absent" as "no money here".
 */

export const BOOK_KINDS = ['RIDER', 'TEAM', 'SHOP', 'COMPANY'] as const
export type BookKind = (typeof BOOK_KINDS)[number]
export const PAY_METHODS = ['BANK_TRANSFER', 'CASH', 'CARD', 'PAYPAL', 'OTHER'] as const
export type PayMethod = (typeof PAY_METHODS)[number]

const text = z.string().nullable().catch(null)

export const agreementSchema = z.object({
  accepted: z.boolean(),
  textVersion: z.string(),
  /** The key of the text in force; `final` false: the placeholder (the adviser's words are not in yet). */
  textKey: z.string().catch(''),
  final: z.boolean().catch(false),
  acceptedAt: z.string().nullable().catch(null),
  acceptedByName: z.string().nullable().catch(null),
  mayAccept: z.boolean().catch(false),
})
export type Agreement = z.infer<typeof agreementSchema>

const lifeNoteSchema = z
  .union([z.object({ kind: z.literal('PARTLY_SHIPPED'), shipped: z.number(), total: z.number() }), z.object({ kind: z.enum(LIFE_NOTE_KINDS).exclude(['PARTLY_SHIPPED']) })])
  .nullable()
  .catch(null)

export const orderRefSchema = z.object({
  recordType: z.enum(['SalesOrder', 'PortalOrderRequest']),
  recordId: z.string(),
  yourNumber: z.number().int().nullable().catch(null),
  number: text,
  subject: text,
  life: z.enum(ORDER_LIFE).catch('CONFIRMED'),
  lifeNote: lifeNoteSchema,
  promisedOn: text,
  shipped: z.boolean().catch(false),
})
export type OrderRef = z.infer<typeof orderRefSchema>

const contactSchema = z.object({ id: z.string(), name: text, role: text, phone: text, email: text, seq: z.number().int(), version: z.number().int() })
const addressSchema = z.object({ id: z.string(), label: text, lines: text, postcode: text, city: text, country: text, isDelivery: z.boolean(), seq: z.number().int(), version: z.number().int() })
const linkSchema = z.object({ id: z.string(), label: text, url: text, seq: z.number().int(), version: z.number().int() })
const deliverToSchema = z.object({ name: z.string(), lines: z.string(), postcode: text, city: z.string(), country: text, phone: text })

export const customerOrderSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  order: orderRefSchema,
  saleAmount: z.number().int().nullable().optional(),
  deliverTo: deliverToSchema.nullable().catch(null),
})
export type CustomerOrder = z.infer<typeof customerOrderSchema>

export const paymentSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  amount: z.number().int(),
  currency: z.string(),
  paidOn: z.string(),
  method: z.enum(PAY_METHODS).catch('OTHER'),
  note: text,
  byName: text,
  customerOrderId: text,
})
export type Payment = z.infer<typeof paymentSchema>

export const moneySchema = z.object({ sold: z.number().int(), received: z.number().int(), open: z.number().int(), over: z.number().int(), state: z.enum(['NO_SALE', 'NOT_PAID', 'PART_PAID', 'PAID']).optional().catch(undefined) })
export type Money = z.infer<typeof moneySchema>

export const customerSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(BOOK_KINDS).catch('RIDER'),
  note: text,
  archivedAt: text,
  version: z.number().int(),
  erased: z.boolean().catch(false),
  /** It has an order or a payment: Delete moves it to the archive (R30 a). No amount: every reader gets it. */
  archivesOnDelete: z.boolean().catch(true),
  contacts: z.array(contactSchema).catch([]),
  /** N22 (session 6): the brand's Admin hides the contact details from this reader: names only, no phone, e-mail, address or delivery. */
  detailsHidden: z.boolean().optional(),
  addresses: z.array(addressSchema).catch([]),
  links: z.array(linkSchema).catch([]),
  orders: z.array(customerOrderSchema).catch([]),
  payments: z.array(paymentSchema).optional(),
  money: moneySchema.optional(),
})
export type BookCustomer = z.infer<typeof customerSchema>
export type Contact = BookCustomer['contacts'][number]
export type Address = BookCustomer['addresses'][number]
export type Link = BookCustomer['links'][number]

const count = z.number().int().catch(0)
/**
 * N33 F2 (next round PR-9): what the chips, Payments' tiles and its Totals row count — the bars' terms WITHOUT the chip's own field (the
 * server's, factory-api brand-book/bar). `pay` is ABSENT without the price grain.
 */
export const bookCountsSchema = z.object({
  kinds: z.object({ RIDER: count, TEAM: count, SHOP: count, COMPANY: count }),
  pay: z
    .object({ customers: count, NO_SALE: count, NOT_PAID: count, PART_PAID: count, PAID: count, sold: count, received: count, owed: count, over: count, owing: count })
    .optional()
    .catch(undefined),
})
export type BookCounts = z.infer<typeof bookCountsSchema>
export const NO_COUNTS: BookCounts = { kinds: { RIDER: 0, TEAM: 0, SHOP: 0, COMPANY: 0 } }

export const bookSchema = z.object({
  currency: z.string(),
  archived: z.number().int().catch(0),
  /** N33 F2: only the customers the bars keep (`f` Your customers, `f2` Payments). */
  customers: z.array(customerSchema),
  counts: bookCountsSchema.catch(NO_COUNTS),
  free: z.array(orderRefSchema).catch([]),
  /** The reader's rights in the book: keep it (`manage`), see its money (`money`, the price grain). */
  may: z.object({ manage: z.boolean(), money: z.boolean() }).catch({ manage: false, money: false }),
})
export type Book = z.infer<typeof bookSchema>

export const changeSchema = z.object({
  id: z.string(),
  what: z.string(),
  before: z.union([z.string(), z.number()]).nullable().catch(null),
  after: z.union([z.string(), z.number()]).nullable().catch(null),
  isMoney: z.boolean().catch(false),
  byName: text,
  at: z.string(),
})
export type BookChange = z.infer<typeof changeSchema>

export const oneCustomerSchema = z.object({ currency: z.string(), customer: customerSchema, free: z.array(orderRefSchema).catch([]), history: z.array(changeSchema).catch([]), may: z.object({ manage: z.boolean(), money: z.boolean() }).catch({ manage: false, money: false }) })
export type OneCustomer = z.infer<typeof oneCustomerSchema>

const customerAnswer = z.object({ customer: customerSchema })
const linkAnswer = z.object({ customer: customerSchema, movedFrom: z.object({ id: z.string(), name: z.string() }).nullable().catch(null) })
const deleteAnswer = z.object({ deleted: z.number().int(), archived: z.number().int() })
const kindAnswer = z.object({ changed: z.number().int() })

const ROOT = '/portal/brand-book'
const id = (value: string) => encodeURIComponent(value)

// ---- § 1 the agreement (read before the gate) -----------------------------------------------------------------------------------
export const fetchAgreement = (api: ApiClient, signal?: AbortSignal): Promise<Agreement> => api.get(`${ROOT}/agreement`, { schema: agreementSchema, signal })
export const acceptAgreement = (api: ApiClient, textVersion: string): Promise<Agreement> =>
  api.post(`${ROOT}/agreement`, { body: { textVersion }, schema: agreementSchema, idempotencyKey: newIdempotencyKey() })

// ---- § 2, § 3 reads ---------------------------------------------------------------------------------------------------------------
/** N33 F2: the bars' terms of the book's pages — `f` Your customers' (PORTAL_CUSTOMERS_FILTERS), `f2` Payments' (PORTAL_PAYMENTS_FILTERS). */
export interface BookTerms {
  readonly f?: string | undefined
  readonly f2?: string | undefined
}
const termsQuery = (terms: BookTerms) => ({ f: terms.f || undefined, f2: terms.f2 || undefined })

export const fetchBook = (api: ApiClient, archive: boolean, signal?: AbortSignal, terms: BookTerms = {}): Promise<Book> =>
  api.get(ROOT, { query: { archive: archive ? 1 : 0, ...termsQuery(terms) }, schema: bookSchema, signal })
export const fetchCustomer = (api: ApiClient, customerId: string, signal?: AbortSignal): Promise<OneCustomer> => api.get(`${ROOT}/customers/${id(customerId)}`, { schema: oneCustomerSchema, signal })

// ---- § 4 typed cells --------------------------------------------------------------------------------------------------------------
export type CustomerPatch = { readonly name?: string; readonly kind?: BookKind; readonly note?: string }
export type ContactPatch = { readonly name?: string; readonly role?: string; readonly phone?: string; readonly email?: string }
export type AddressPatch = { readonly label?: string; readonly lines?: string; readonly postcode?: string; readonly city?: string; readonly country?: string; readonly isDelivery?: true }
export type LinkPatch = { readonly label?: string; readonly url?: string }

const one = async (work: Promise<{ customer: BookCustomer }>): Promise<BookCustomer> => (await work).customer

export const newCustomer = (api: ApiClient, name: string): Promise<BookCustomer> => one(api.post(`${ROOT}/customers`, { body: { name }, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))
export const patchCustomer = (api: ApiClient, customerId: string, version: number, patch: CustomerPatch): Promise<BookCustomer> =>
  one(api.request('PATCH', `${ROOT}/customers/${id(customerId)}`, { body: { version, ...patch }, schema: customerAnswer }))
export const addContact = (api: ApiClient, customerId: string): Promise<BookCustomer> => one(api.post(`${ROOT}/customers/${id(customerId)}/contacts`, { body: {}, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))
export const patchContact = (api: ApiClient, contactId: string, version: number, patch: ContactPatch): Promise<BookCustomer> =>
  one(api.request('PATCH', `${ROOT}/contacts/${id(contactId)}`, { body: { version, ...patch }, schema: customerAnswer }))
export const addAddress = (api: ApiClient, customerId: string): Promise<BookCustomer> => one(api.post(`${ROOT}/customers/${id(customerId)}/addresses`, { body: {}, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))
export const patchAddress = (api: ApiClient, addressId: string, version: number, patch: AddressPatch): Promise<BookCustomer> =>
  one(api.request('PATCH', `${ROOT}/addresses/${id(addressId)}`, { body: { version, ...patch }, schema: customerAnswer }))
export const addLink = (api: ApiClient, customerId: string): Promise<BookCustomer> => one(api.post(`${ROOT}/customers/${id(customerId)}/links`, { body: {}, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))
export const patchLink = (api: ApiClient, linkId: string, version: number, patch: LinkPatch): Promise<BookCustomer> =>
  one(api.request('PATCH', `${ROOT}/links/${id(linkId)}`, { body: { version, ...patch }, schema: customerAnswer }))
export const setKind = async (api: ApiClient, ids: readonly string[], kind: BookKind): Promise<number> =>
  (await api.post(`${ROOT}/customers/kind`, { body: { ids: [...ids], kind }, schema: kindAnswer, idempotencyKey: newIdempotencyKey() })).changed

// ---- § 5 orders and money ---------------------------------------------------------------------------------------------------------
export const linkOrder = (api: ApiClient, customerId: string, order: Pick<OrderRef, 'recordType' | 'recordId'>) =>
  api.post(`${ROOT}/customers/${id(customerId)}/orders`, { body: { recordType: order.recordType, recordId: order.recordId }, schema: linkAnswer, idempotencyKey: newIdempotencyKey() })
export const setSaleAmount = (api: ApiClient, linkId: string, version: number, saleAmount: number | null): Promise<BookCustomer> =>
  one(api.request('PATCH', `${ROOT}/customer-orders/${id(linkId)}`, { body: { version, saleAmount }, schema: customerAnswer }))

export interface PaymentInput {
  /** Full: what is open now (the server counts it; `open` goes with it, the route wants an amount). Else the amount typed, minor units. */
  readonly amount: { readonly full: true; readonly open: number } | { readonly minor: number }
  readonly paidOn: string
  readonly method: PayMethod
  readonly note: string
}
export const addPayment = (api: ApiClient, customerId: string, input: PaymentInput): Promise<BookCustomer> =>
  one(
    api.post(`${ROOT}/customers/${id(customerId)}/payments`, {
      body: { ...('full' in input.amount ? { full: true, amount: input.amount.open } : { amount: input.amount.minor }), paidOn: input.paidOn, method: input.method, note: input.note === '' ? null : input.note },
      schema: customerAnswer,
      idempotencyKey: newIdempotencyKey(),
    }),
  )
export const changePayment = (api: ApiClient, paymentId: string, version: number, input: { readonly amount: number; readonly paidOn: string; readonly method: PayMethod; readonly note: string }): Promise<BookCustomer> =>
  one(api.request('PATCH', `${ROOT}/payments/${id(paymentId)}`, { body: { version, amount: input.amount, paidOn: input.paidOn, method: input.method, note: input.note === '' ? null : input.note }, schema: customerAnswer }))
export const takeOutPayment = (api: ApiClient, paymentId: string, version: number): Promise<BookCustomer> =>
  one(api.post(`${ROOT}/payments/${id(paymentId)}/take-out`, { body: { version }, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))
export const deliverDirectly = (api: ApiClient, linkId: string, on: boolean): Promise<BookCustomer> =>
  one(api.post(`${ROOT}/customer-orders/${id(linkId)}/deliver-to`, { body: { on }, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))

// ---- § 6 archive, delete, export ----------------------------------------------------------------------------------------------------
export const deleteCustomers = (api: ApiClient, ids: readonly string[]) => api.post(`${ROOT}/customers/delete`, { body: { ids: [...ids] }, schema: deleteAnswer, idempotencyKey: newIdempotencyKey() })
export const bringBack = (api: ApiClient, customerId: string, version: number): Promise<BookCustomer> =>
  one(api.post(`${ROOT}/customers/${id(customerId)}/back`, { body: { version }, schema: customerAnswer, idempotencyKey: newIdempotencyKey() }))
/**
 * owr-s3-3 (lead 68, GDPR art. 17): erase the personal data of a customer with orders — the orders and their money stay; the name,
 * contacts, addresses and links go. A shipped order's delivery note keeps the delivery name + address (the answer counts them and says
 * so in the person's language).
 */
export const eraseCustomer = (api: ApiClient, customerId: string, version: number) =>
  api.post(`${ROOT}/customers/${id(customerId)}/erase`, { body: { version }, schema: z.object({ erased: z.literal(true), keptOnDeliveryNotes: z.number().int().catch(0), words: z.object({ it: z.string(), en: z.string() }).nullable().catch(null) }), idempotencyKey: newIdempotencyKey() })
/** The book as ONE spreadsheet file (XLSX) of the brand: the picked customers (none: the whole book in use), with payments on the Payments page. */
/** N33 F2: the file holds the rows of the screen — the page's bar term goes with it (`terms`), the selected ones are kept under it too. */
export const exportBook = (api: ApiClient, ids: readonly string[], payments: boolean, locale: 'it' | 'en', terms: BookTerms = {}): Promise<Uint8Array> =>
  api.bytes(`${ROOT}/export`, { query: { ids: ids.length > 0 ? ids.join(',') : undefined, payments: payments ? 1 : 0, format: 'XLSX', locale, ...termsQuery(terms) } })

/** The refusal code of a book answer (`refusal/<CODE>`), else null. */
export function refusalOf(error: unknown): string | null {
  const issues = (error as { issues?: readonly { path?: unknown }[] } | null)?.issues
  if (!Array.isArray(issues)) return null
  for (const issue of issues) {
    const path = typeof issue.path === 'string' ? issue.path : Array.isArray(issue.path) ? issue.path.join('.') : ''
    if (path.startsWith('refusal/')) return path.slice('refusal/'.length)
  }
  return null
}

/** The refusal's own words: the server says each refusal in the portal person's language (the issue `refusal/<CODE>`'s message). */
export function refusalWordsOf(error: unknown): string | null {
  const issues = (error as { issues?: readonly { path?: unknown; message?: unknown }[] } | null)?.issues
  if (!Array.isArray(issues)) return null
  const issue = issues.find((each) => typeof each.path === 'string' && each.path.startsWith('refusal/'))
  return issue && typeof issue.message === 'string' && issue.message.trim() !== '' ? issue.message : null
}
