import { z } from 'zod'
import type { AddressRead as AddressSeen } from '@nexus/factory-domain/parties/address-approval'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s2-ov1b
import {
  assigneesView,
  bulkAnswer,
  inquiryCustomersView,
  inquiryRow,
  inquiryView,
  mailDraftView,
  quoteAnswer,
  // B-TH-228: Make order, Make style draft.
  orderAnswer,
  styleDraftAnswer,
  // B-TH-234: answer a new customer (B-TH-042).
  customerCheckView,
  makeCustomerAnswer,
  type MakeCustomerBody,
  type CreateInquiryBody,
  type FromMailBody,
  type UpdateInquiryBody,
} from '@nexus/factory-domain/sales/inquiries/contracts'
import type { DeclineReason, InquirySource, InquiryStatus, RequestOutcome } from '@nexus/factory-domain/sales/inquiries/rules'
// B-TH-233: Incoming's one read (B-TH-039).
import { incomingList } from '@nexus/factory-domain/sales/incoming/contracts'
// B-TH-290: production's answer (B-TH-094).
import { productionSuggestionView, type ProductionAnswerBody } from '@nexus/factory-domain/sales/inquiries/production-answer'
import type { IncomingKind, IncomingTile } from '@nexus/factory-domain/sales/incoming/rules'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { completeUpload, downloadLink, requestUpload } from '../../../record-panels/api'
import { contentTypeOf, uploadProblem, type FileKind } from '../../../record-panels/model'
import { putToStore, sha256Hex } from '../../../record-panels/store'

/**
 * Every call of Sales › Inquiries (SCR-105 and the inquiry's full page; apps/factory-api modules/sales/inquiries, B-W2b-295),
 * each answer checked against the API's own contracts (factory-domain sales/inquiries/contracts; zod drops unknown fields).
 * Every write carries the version the screen read and one Idempotency-Key per attempt. The API's English (a refusal's
 * message, the quote's `warnings`, `leftOut[].reason`) is never shown: the screens say their own words from codes and facts
 * (model.ts). The money fields are the target price and the quote's value, both prices: the API leaves them out without
 * money.price and the screens never send a price without it. Beside them: the customer, contact and style pickers, the
 * thread's mail for the decline's message, and the files (the generic routes, record type Inquiry).
 */

export type InquiryRow = z.infer<typeof inquiryRow>
export type InquiryView = z.infer<typeof inquiryView>
export type InquiryLine = InquiryView['lines'][number]
export type InquiryFile = InquiryView['files'][number]
export type QuoteAnswer = z.infer<typeof quoteAnswer>
// B-TH-228
export type OrderAnswer = z.infer<typeof orderAnswer>
export type StyleDraftAnswer = z.infer<typeof styleDraftAnswer>
export type BulkAnswer = z.infer<typeof bulkAnswer>
export type MailDraft = z.infer<typeof mailDraftView>
export type Assignee = z.infer<typeof assigneesView>['people'][number]
export type Assignees = z.infer<typeof assigneesView>

const enc = encodeURIComponent
const base = '/sales/inquiries'
const one = (inquiryId: string) => `${base}/${enc(inquiryId)}`
const key = (idempotencyKey?: string) => ({ idempotencyKey: idempotencyKey ?? newIdempotencyKey() })
const answer = z.object({ inquiry: inquiryView })

// B-TH-233: the list reads Incoming's one read (GET /sales/incoming, below); the old GET /sales/inquiries list is no longer read here.

// ---- one inquiry ------------------------------------------------------------------------------------------------------------

export function readInquiry(api: ApiClient, inquiryId: string, signal?: AbortSignal): Promise<InquiryView> {
  return api.get(one(inquiryId), { schema: answer, signal }).then((result) => result.inquiry)
}

export function createInquiry(api: ApiClient, body: CreateInquiryBody, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(base, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

export function updateInquiry(api: ApiClient, inquiryId: string, body: UpdateInquiryBody, idempotencyKey?: string): Promise<InquiryView> {
  return api.request('PATCH', one(inquiryId), { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

export function assignInquiry(api: ApiClient, inquiryId: string, body: { version: number; assigneeId: string | null }, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(`${one(inquiryId)}/assign`, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

/**
 * POST …/ask-info (B-TH-013): the request waits for the customer (Need info). B-TH-218: with `message` the question travels with
 * it — on a request sent from the portal a reply the customer reads there, else a mail to `to` (the recipient rule, B-TH-004:
 * `sendOutside` ticked for an address of another party); the customer's answer resumes the request by itself.
 */
// F-CQ-203 (B-CQ-040): `batchId` — one id on every request of one "Ask <customer> about N requests" (one bell per batch, S2).
export function askInfo(api: ApiClient, inquiryId: string, version: number, idempotencyKey?: string, message?: { body: string; subject?: string; to?: string[]; sendOutside?: boolean }, batchId?: string): Promise<InquiryView> {
  return api.post(`${one(inquiryId)}/ask-info`, { body: { version, ...(message ? { message } : {}), ...(batchId ? { batchId } : {}) }, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

export function resumeInquiry(api: ApiClient, inquiryId: string, version: number, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(`${one(inquiryId)}/resume`, { body: { version }, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

/**
 * POST …/decline. B-TH-234 (on B-TH-043): with `message` ("Send to the customer" ticked) ONE message goes in the same command — a reply
 * the customer reads in its portal on a portal request, else a mail to the request's contact (the recipient rule: `sendOutside`
 * ticked for an address of another party). Never with "Not an order", never to a prospect (refused in words).
 */
export function declineInquiry(api: ApiClient, inquiryId: string, body: { version: number; reason: DeclineReason; note?: string; message?: { body: string; subject?: string; sendOutside?: boolean } }, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(`${one(inquiryId)}/decline`, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

// F-CQ-203 (B-CQ-040): `batchId` — one id on every request of one "Mark N lost" (one bell per batch, S2).
export function loseInquiry(api: ApiClient, inquiryId: string, body: { version: number; note: string; batchId?: string }, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(`${one(inquiryId)}/lost`, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

/** owr-s2-ov1b (BLOCKS A1): "Reopen…" a declined or lost request — without `override` the server answers 409 override/REOPEN_<status>. */
export function reopenInquiry(api: ApiClient, inquiryId: string, body: { version: number; override?: OverrideInput }, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(`${one(inquiryId)}/reopen`, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

export function quoteInquiry(api: ApiClient, inquiryId: string, body: { version: number; customerRef?: string }, idempotencyKey?: string): Promise<QuoteAnswer> {
  return api.post(`${one(inquiryId)}/quote`, { body, schema: quoteAnswer, ...key(idempotencyKey) })
}

// ---- B-TH-228: Make order (B-TH-025) and Make style draft (B-TH-026) ---------------------------------------------------------

/**
 * POST …/order. owr-s2-ov1c (BLOCKS A3): the office's DRAFT order made from the request with what it has (or the one it has already),
 * the request still open (ORDERED at the draft's Confirm), the files carried. Prices, the promise and their PO are the draft's Confirm.
 */
export function orderInquiry(api: ApiClient, inquiryId: string, body: { version: number }, idempotencyKey?: string): Promise<OrderAnswer> {
  return api.post(`${one(inquiryId)}/order`, { body, schema: orderAnswer, ...key(idempotencyKey) })
}

/** POST …/style-draft: a DRAFT style for the request's own customer's label (never another brand), named on the request. */
export function styleDraftInquiry(api: ApiClient, inquiryId: string, body: { version: number; code: string; name?: string; productType: string; sizeScaleId?: string; season?: string; fileIds: string[] }, idempotencyKey?: string): Promise<StyleDraftAnswer> {
  return api.post(`${one(inquiryId)}/style-draft`, { body, schema: styleDraftAnswer, ...key(idempotencyKey) })
}

const scalePage = z.object({ scales: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() }).passthrough()) })
export type ScaleOption = { id: string; code: string; name: string }

/** The active size scales of the request's company (the style draft's range; optional: the product type may give one). */
export function listScales(api: ApiClient, companyId: string, signal?: AbortSignal): Promise<ScaleOption[]> {
  return api.get('/product/size-scales', { query: { status: 'ACTIVE', limit: 200, companyId }, schema: scalePage, signal }).then((answer) => answer.scales.map((scale) => ({ id: scale.id, code: scale.code, name: scale.name })))
}
// ---- end B-TH-228

// ---- B-TH-290: production's answer on a request (B-TH-094; office only) ----------------------------------------------------------

export type ProductionSuggestion = z.infer<typeof productionSuggestionView>

/**
 * PUT …/production-answer: OK, or NOT_BEFORE with its ISO week (`2026-W14`, this week or later), or null to take the answer back —
 * typed by whoever records promise dates (planning.promise.manage over the request); the request as answered.
 */
export function setProductionAnswer(api: ApiClient, inquiryId: string, body: ProductionAnswerBody, idempotencyKey?: string): Promise<InquiryView> {
  return api.request('PUT', `${one(inquiryId)}/production-answer`, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

/** GET …/production-answer/suggestion: what planning's promise read suggests for the request's dated lines (nothing written). */
export function readProductionSuggestion(api: ApiClient, inquiryId: string, siteId: string | null, signal?: AbortSignal): Promise<ProductionSuggestion> {
  return api.get(`${one(inquiryId)}/production-answer/suggestion`, { query: { siteId: siteId ?? undefined }, schema: productionSuggestionView, signal })
}
// ---- end B-TH-290

// ---- a selection: all or none -------------------------------------------------------------------------------------------------

export interface BulkItem {
  inquiryId: string
  version: number
}

export function assignMany(api: ApiClient, items: readonly BulkItem[], assigneeId: string | null, idempotencyKey?: string): Promise<BulkAnswer> {
  return api.post(`${base}/assign`, { body: { items: [...items], assigneeId }, schema: bulkAnswer, ...key(idempotencyKey) })
}

export function declineMany(api: ApiClient, items: readonly BulkItem[], body: { reason: DeclineReason; note?: string }, idempotencyKey?: string): Promise<BulkAnswer> {
  return api.post(`${base}/decline`, { body: { items: [...items], ...body }, schema: bulkAnswer, ...key(idempotencyKey) })
}

/** Who an inquiry of a company (and customer) may be given to: by name, nobody counted. */
export function listAssignees(api: ApiClient, companyId: string, partyId: string | null, signal?: AbortSignal): Promise<Assignees> {
  return api.get(`${base}/assignees`, { query: { companyId, partyId: partyId ?? undefined }, schema: assigneesView, signal })
}

// ---- "Make an inquiry" from a mail ------------------------------------------------------------------------------------------

export function readMailDraft(api: ApiClient, inboundEmailId: string, signal?: AbortSignal): Promise<MailDraft> {
  return api.get(`${base}/from-mail/${enc(inboundEmailId)}`, { schema: mailDraftView, signal })
}

export function createFromMail(api: ApiClient, inboundEmailId: string, body: FromMailBody, idempotencyKey?: string): Promise<InquiryView> {
  return api.post(`${base}/from-mail/${enc(inboundEmailId)}`, { body, schema: answer, ...key(idempotencyKey) }).then((result) => result.inquiry)
}

/** The mail's version, read with the mail's own route (the inquiry's command checks it). */
export function readMailVersion(api: ApiClient, inboundEmailId: string, signal?: AbortSignal): Promise<number> {
  return api.get(`/email/inbound/${enc(inboundEmailId)}`, { schema: z.object({ mail: z.object({ version: z.number().int() }) }), signal }).then((result) => result.mail.version)
}

// ---- the pickers: customers, contacts, styles -----------------------------------------------------------------------------------

const partyOption = z.object({ id: z.string(), code: z.string(), legalName: z.string(), tradeName: z.string().nullable() })
export type PartyOption = z.infer<typeof partyOption>

const contactOption = z.object({ id: z.string(), name: z.string(), email: z.string().nullable(), status: z.string() })
export type ContactOption = z.infer<typeof contactOption>

/** A customer's active contacts (the inquiry's contact). */
export function listContacts(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<ContactOption[]> {
  return api
    .get(`/parties/${enc(partyId)}`, { schema: z.object({ party: z.object({ contacts: z.array(contactOption) }) }), signal })
    .then((result) => result.party.contacts.filter((contact) => contact.status === 'ACTIVE'))
}

// B-TH-221: the brand a style is made for (null: the open range) — a request names only its own customer's private labels.
// Session 2 PR 2 (the lines grid's Product list): its kind (the factory's own name of it, else its product type) and its main picture.
const styleOption = z.object({ id: z.string(), code: z.string(), name: z.string(), sizes: z.array(z.string()), status: z.string(), brand: z.object({ id: z.string() }).nullable().optional(), productType: z.string().optional(), typeName: z.string().nullable().optional(), thumbnail: z.object({ fileId: z.string() }).nullable().optional() })
export type StyleOption = z.infer<typeof styleOption>

/** Every open style the asked list has, page by page to its end: a long range is never cut at its first 200. */
async function everyStyle(api: ApiClient, query: { readonly forCustomer?: string }, signal?: AbortSignal): Promise<StyleOption[]> {
  const found: StyleOption[] = []
  let cursor: string | null = null
  do {
    const page: { styles: StyleOption[]; nextCursor?: string | null } = await api.get('/product/styles', { query: { ...query, status: 'OPEN', limit: 200, cursor: cursor ?? undefined }, schema: z.object({ styles: z.array(styleOption), nextCursor: z.string().nullable().optional() }), signal })
    found.push(...page.styles)
    cursor = page.nextCursor ?? null
  } while (cursor)
  return found
}

/**
 * Session 2 PR 2: the styles ONE customer's order may take — the factory's range and that customer's own, as the server keeps them apart
 * (`forCustomer`: never another brand's; a customer this person may not see: 404).
 */
export const findCustomerStyles = (api: ApiClient, partyId: string, signal?: AbortSignal): Promise<StyleOption[]> => everyStyle(api, { forCustomer: partyId }, signal)

/** Session 2 PR 4: the same where no customer is named yet, or many are (the orders sheet): each customer's are taken from it (`mapStylesOf`). */
export const findEveryStyle = (api: ApiClient, signal?: AbortSignal): Promise<StyleOption[]> => everyStyle(api, {}, signal)

const styleDetail = z.object({
  style: styleOption.extend({
    // Made to measure too, or only so: a line of an order may say "to measure" for its size.
    mtmAllowed: z.boolean().optional(),
    colourways: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), status: z.string(), offeredSizes: z.array(z.string()) })),
  }),
})
export type StyleDetail = z.infer<typeof styleDetail>['style']

/** One style. `forCustomer` (s2-lines-tabs, D7): as that customer's order may take it, so the server leaves out the colours made for another customer. */
export function readStyle(api: ApiClient, styleId: string, signal?: AbortSignal, forCustomer?: string | null): Promise<StyleDetail> {
  return api.get(`/product/styles/${enc(styleId)}`, { query: { forCustomer: forCustomer ?? undefined }, schema: styleDetail, signal }).then((result) => result.style)
}

// ---- B-TH-221: New request — the picker's customers, and the picked customer's contacts and delivery addresses ------------------

export type RequestCustomers = z.infer<typeof inquiryCustomersView>
export type RequestCustomer = RequestCustomers['customers'][number]

/** GET /sales/inquiries/customers: ONLY the customers this person may make a request for at the company (wall W23). */
export function listRequestCustomers(api: ApiClient, companyId: string, signal?: AbortSignal): Promise<RequestCustomers> {
  return api.get(`${base}/customers`, { query: { companyId, limit: 200 }, schema: inquiryCustomersView, signal })
}

const addressRead = z.object({
  id: z.string(),
  kinds: z.array(z.string()),
  name: z.string().nullable(),
  line1: z.string(),
  postalCode: z.string(),
  city: z.string(),
  status: z.string(),
  isDefaultShipTo: z.boolean(),
  approval: z.object({ status: z.string() }).nullable().optional(),
})
export type AddressRead = z.infer<typeof addressRead>

/** The picked customer's active contacts and its addresses (one read of GET /parties/:id, parties.view). */
export async function readCustomerFacts(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<{ contacts: ContactOption[]; addresses: AddressRead[] }> {
  const { party } = await api.get(`/parties/${enc(partyId)}`, { schema: z.object({ party: z.object({ contacts: z.array(contactOption), addresses: z.array(addressRead) }) }), signal })
  return { contacts: party.contacts.filter((contact) => contact.status === 'ACTIVE'), addresses: party.addresses }
}
// ---- end B-TH-221

// ---- the thread's mail (the decline's message) and the files -------------------------------------------------------------------

/** A file's download address (a presigned GET; a same-origin path goes through this app's /api). Always an attachment. */
export async function fileAddress(api: ApiClient, fileId: string): Promise<string> {
  const { download } = await downloadLink(api, fileId)
  return download.url.startsWith('/') && !download.url.startsWith('//') ? `/api${download.url}` : download.url
}

/** The kind a file added at New inquiry is filed as: a picture a PHOTO, anything else an ATTACHMENT (the panel's rules). */
export const kindOfUpload = (file: { type: string; name: string }): FileKind => ((file.type || contentTypeOf(file.name)).startsWith('image/') ? 'PHOTO' : 'ATTACHMENT')

/** Why a picked file cannot be added (its type or size), in the record panels' words, or null. */
export const uploadRefusal = (file: File): { key: string; params?: Record<string, string | number> } | null => uploadProblem({ name: file.name, type: file.type || contentTypeOf(file.name), size: file.size }, kindOfUpload(file))

/** One file onto the inquiry (files.upload): announce, send the bytes, confirm. Office only; shared later from Files & specs. */
export async function uploadFile(api: ApiClient, inquiry: { id: string; companyId: string }, file: File): Promise<void> {
  const bytes = await file.arrayBuffer()
  const { file: stored, upload } = await requestUpload(api, {
    companyId: inquiry.companyId,
    record: { type: 'Inquiry', id: inquiry.id },
    kind: kindOfUpload(file),
    name: file.name || 'file',
    contentType: file.type || contentTypeOf(file.name),
    sizeBytes: bytes.byteLength,
    sha256: await sha256Hex(bytes),
    visibility: ['OFFICE'],
    floorSiteId: null,
    partyId: null,
  })
  await putToStore(upload, bytes)
  await completeUpload(api, stored.id)
}

// ---- B-TH-216 (Sales › Incoming): the facts of the list's one notice (F-SA-212: the Picture cell is the one picture part's batch read)

/**
 * GET /numbering/series (numbering.view): the companies of these whose request (INQUIRY) series was closed — their portal and mail doors are off. One that has
 * none at all is ready: its first request makes the series.
 */
export async function companiesWithoutNumbering(api: ApiClient, companyIds: readonly string[], signal?: AbortSignal): Promise<string[]> {
  const answer = await api.get('/numbering/series', { schema: z.object({ series: z.array(z.object({ companyId: z.string(), kind: z.string(), status: z.string() })) }), signal })
  const own = answer.series.filter((series) => series.kind === 'INQUIRY')
  const numbered = new Set(own.filter((series) => series.status === 'ACTIVE').map((series) => series.companyId))
  const any = new Set(own.map((series) => series.companyId))
  return companyIds.filter((id) => any.has(id) && !numbered.has(id))
}

// ---- B-TH-234 (threads plan TH-3; pane-actions-F05/F08, on B-TH-042 and B-TH-051): answer a new customer, hand the customer a task ----

export type CustomerCheck = z.infer<typeof customerCheckView>
export type CustomerMade = z.infer<typeof makeCustomerAnswer>

/** GET …/customer: the customers the prospect may already be (only those the reader may make a request for), what a new one would be. */
export function checkCustomer(api: ApiClient, inquiryId: string, signal?: AbortSignal): Promise<CustomerCheck> {
  return api.get(`${one(inquiryId)}/customer`, { schema: customerCheckView, signal })
}

/** POST …/customer: ONE command — match an existing customer (its contact, or the prospect added as one) or make one from the prospect. */
export function makeCustomer(api: ApiClient, inquiryId: string, body: MakeCustomerBody, idempotencyKey?: string): Promise<CustomerMade> {
  return api.post(`${one(inquiryId)}/customer`, { body, schema: makeCustomerAnswer, ...key(idempotencyKey) })
}

/** The kinds a task on a request may be (factory-domain portal/tasks REQUEST_TASK_KINDS): a document, an answer, measurements. */
export const REQUEST_TASK_KINDS = ['UPLOAD_DOCUMENT', 'ANSWER_MESSAGE', 'SEND_MEASUREMENTS'] as const
export type RequestTaskKind = (typeof REQUEST_TASK_KINDS)[number]
const taskAnswer = z.object({ task: z.object({ id: z.string(), kind: z.string(), dueAt: z.string().nullable(), status: z.string() }).passthrough(), made: z.boolean() })

/**
 * POST /partners/:partyId/tasks (B-TH-051): "Ask <customer> for…" a document, an answer or measurements on its own open request, by a
 * date — a task in the customer's portal. A prospect's or a closed request is refused in words (`refusal/REQUEST_PROSPECT`,
 * `REQUEST_CLOSED`); another customer's request is "not a record of this partner" (naming nobody).
 */
export function askRequestTask(api: ApiClient, partyId: string, body: { kind: RequestTaskKind; recordId: string; dueAt: string | null; companyId: string }, idempotencyKey?: string): Promise<z.infer<typeof taskAnswer>> {
  return api.post(`/partners/${enc(partyId)}/tasks`, { body: { kind: body.kind, recordType: 'Inquiry', recordId: body.recordId, dueAt: body.dueAt, companyId: body.companyId }, schema: taskAnswer, ...key(idempotencyKey) })
}
// ---- end B-TH-234

// ---- B-TH-233 (threads plan TH-3; O-SAL-INQ-LIST.list / .tiles / .band / .pane-actions): Incoming over every door ----------------

export type IncomingList = z.infer<typeof incomingList>
export type IncomingRow = IncomingList['rows'][number]

/** The most rows one page of Incoming brings (the API's INCOMING_LIMITS.list): "Show more" reads the next page by its cursor. */
export const INCOMING_PAGE = 200

export interface IncomingQuery {
  tile: IncomingTile
  kind?: IncomingKind | null
  status?: InquiryStatus | null
  source?: InquirySource | null
  companyId?: string | null
  partyId?: string | null
  prospect?: boolean
  q?: string
  receivedFrom?: string | null
  receivedTo?: string | null
  outcome?: RequestOutcome | null
  /** F-CQ-103 (B-CQ-021): some kinds only (the customer's tab: requests and portal orders; change requests are after an order). */
  kinds?: readonly IncomingKind[] | null
  /** N33: the filter bar's term. */
  f?: string
}

/**
 * GET /sales/incoming (B-TH-039): requests, catalogue orders and change requests in ONE paged list — each row only for a reader
 * who may open it (its kind's own view permission over its company and customer), the tiles counted under the same filters
 * (B-TH-047: `counts.CUSTOMER_REPLIES` too), the cursor of the next page. `limit` 1 reads only the counts (the Customer replies
 * view lists conversations, not rows of this read).
 */
export function listIncoming(api: ApiClient, query: IncomingQuery, options: { cursor?: string | null; limit?: number; signal?: AbortSignal } = {}): Promise<IncomingList> {
  return api.get('/sales/incoming', {
    query: {
      tile: query.tile,
      kind: query.kind ?? undefined,
      status: query.status ?? undefined,
      source: query.source ?? undefined,
      companyId: query.companyId ?? undefined,
      partyId: query.prospect ? undefined : (query.partyId ?? undefined),
      prospect: query.prospect ? 'true' : undefined,
      q: query.q?.trim() || undefined,
      receivedFrom: query.receivedFrom ?? undefined,
      receivedTo: query.receivedTo ?? undefined,
      outcome: query.outcome ?? undefined,
      kinds: query.kinds && query.kinds.length > 0 ? query.kinds.join(',') : undefined, // F-CQ-103
      f: query.f || undefined, // N33
      limit: options.limit ?? INCOMING_PAGE,
      cursor: options.cursor ?? undefined,
    },
    schema: incomingList,
    signal: options.signal,
  })
}

// The "Customer replies" saved view (B-TH-047: GET /threads/waiting?side=CUSTOMER) — the conversations on the customer's other
// records whose newest shared message came from the customer, each listed only to a reader who may open its record (threads.read
// AND the record's own view permission). The contract lives in the API (platform/threads/contract.ts B-TH-047): read here as it is.
const waitingRow = z.object({
  recordType: z.string(),
  recordId: z.string(),
  label: z.string(),
  companyId: z.string().nullable(),
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  lastMessage: z.object({ id: z.string(), at: z.string(), channel: z.string(), authorName: z.string().nullable(), excerpt: z.string() }),
  waiting: z.object({ since: z.string(), workingMinutes: z.number().int(), calendar: z.boolean(), amber: z.boolean(), thresholdDays: z.number().int() }),
})
const waitingPage = z.object({ rows: z.array(waitingRow), count: z.number().int(), complete: z.boolean(), next: z.string().nullable() })
export type WaitingRow = z.infer<typeof waitingRow>
export type WaitingPage = z.infer<typeof waitingPage>
/** The most conversations one page brings (the API's WAITING_PAGE_MAX). */
export const WAITING_PAGE = 100

export function listCustomerReplies(api: ApiClient, query: { companyId?: string | null; partyId?: string | null; /** N33: several customers of the filter bar. */ partyIds?: readonly string[] }, options: { cursor?: string | null; /** Fewer than a page (Today names the first ones). */ limit?: number; signal?: AbortSignal } = {}): Promise<WaitingPage> {
  return api.get('/threads/waiting', {
    query: { side: 'CUSTOMER', companyId: query.companyId ?? undefined, partyId: query.partyId ?? undefined, partyIds: query.partyIds && query.partyIds.length > 0 ? query.partyIds.join(',') : undefined, limit: options.limit ?? WAITING_PAGE, cursor: options.cursor ?? undefined },
    schema: waitingPage,
    signal: options.signal,
  })
}

// A catalogue order in the reading pane (B-TH-040: it has a thread and opens; pane-actions-F13): GET /sales/order-requests/:id
// and its decision — Accept as order (prices again or typed, the promise date), Accept as quote, Refuse with the words the
// customer reads (orders.manage over its company and customer; a quote also quotes.manage). The contract lives in the API
// (modules/sales/portal-ordering/contract.ts, the office part); prices are absent without the price grain.
const named = z.object({ id: z.string(), code: z.string(), name: z.string() })
const numberedRef = z.object({ id: z.string(), number: z.string() })
const catalogueLine = z.object({
  id: z.string(),
  seq: z.number().int(),
  style: named,
  colourway: named,
  sizes: z.array(z.object({ size: z.string(), quantity: z.number().int() })),
  pieces: z.number().int(),
  unitPriceShown: z.string().nullable().optional(),
  listPriceNow: z.string().nullable().optional(),
  amountShown: z.string().nullable().optional(),
  note: z.string().nullable(),
  problems: z.array(z.object({ code: z.string(), size: z.string().nullable(), words: z.object({ it: z.string(), en: z.string() }) })),
})
// ── F-CP-157 (customer page plan C5; the API's B-CP-075 / B-CP-077): the lines in the customer's own words and made to measure ──
/**
 * A described or made-to-measure line as the office reads it: its words, colours, the style it names (a hint), the garment type, its
 * sizes or total, and its people — only how many and their sizes here (the roster's names stay on the request: never copied, never
 * mapped to a profile). The accept maps it to the style line(s) it is made into.
 */
const customLine = z.object({
  id: z.string(),
  seq: z.number().int(),
  kind: z.enum(['DESCRIBED', 'MADE_TO_MEASURE']),
  description: z.string().nullable(),
  colourText: z.string().nullable(),
  style: named.nullable(),
  colourway: named.nullable(),
  garmentType: z.object({ code: z.string(), words: z.object({ it: z.string(), en: z.string() }) }).nullable(),
  quantity: z.number().int().nullable(),
  sizes: z.array(z.object({ size: z.string(), quantity: z.number().int() })),
  byPerson: z.boolean(),
  pieces: z.number().int(),
  people: z.array(z.object({ size: z.string().nullable() })),
  peopleInSheet: z.boolean(),
  note: z.string().nullable(),
})
export type CatalogueCustomLine = z.infer<typeof customLine>
// ── end F-CP-157 ──
const catalogueRecord = z.object({
  request: z.object({
    id: z.string(),
    number: z.string().nullable(),
    status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN']),
    words: z.object({ it: z.string(), en: z.string() }),
    source: z.string(),
    party: named,
    customerRef: z.string().nullable(),
    requestedDate: z.string().nullable(),
    note: z.string().nullable(),
    currency: z.string(),
    shipTo: z.object({ id: z.string(), name: z.string().nullable(), line1: z.string(), line2: z.string().nullable(), postalCode: z.string(), city: z.string(), province: z.string().nullable(), country: z.string(), status: z.string(), approvalStatus: z.string().nullable() }).nullable(),
    /** N22 (session 6): the brand does not share its addresses with the designers: `shipTo` is null and this says why. */
    shipToHidden: z.boolean().optional(),
    /** The delivery addresses the customer added that a yes to it is the yes to. */
    newAddresses: z.array(z.object({ id: z.string(), version: z.number().int(), words: z.string() })).optional(),
    sentAt: z.string().nullable(),
    sentBy: z.string().nullable(),
    decidedAt: z.string().nullable(),
    decidedBy: z.string().nullable(),
    refuseReason: z.string().nullable(),
    withdrawnAt: z.string().nullable(),
    salesOrder: numberedRef.nullable(),
    quote: numberedRef.nullable(),
    version: z.number().int(),
    lines: z.array(catalogueLine),
    summary: z.object({ lines: z.number().int(), pieces: z.number().int(), netShown: z.string().nullable().optional() }),
    // F-CP-157: the lines of the customer's own kinds (absent on an older answer: none) and what the accept needs — the lines to map
    // (ids, the request's order) and why it is not accepted as an order (a made-to-measure line: a quote first; null: it may be).
    customLines: z.array(customLine).optional(),
    acceptMap: z.object({ lineIds: z.array(z.string()), orderHeld: z.string().nullable() }).optional(),
  }),
  may: z.object({ order: z.boolean(), quote: z.boolean(), refuse: z.boolean() }),
})
export type CatalogueRecord = z.infer<typeof catalogueRecord>
export type CatalogueOrder = CatalogueRecord['request']
export type CatalogueLine = CatalogueOrder['lines'][number]
const acceptAnswer = catalogueRecord.extend({
  made: z.object({
    as: z.enum(['ORDER', 'QUOTE']),
    salesOrderId: z.string().nullable(),
    quoteId: z.string().nullable(),
    number: z.string(),
    dropped: z.array(z.object({ seq: z.number().int(), size: z.string().nullable(), reason: z.string() })),
    warnings: z.array(z.object({ it: z.string(), en: z.string() })),
    // ── F-CP-157 (the API's B-CP-077 / B-CP-076): the accept's ONE line map, the customer's logos carried (and not), and how many of
    // the customer's prices the order took (the price grain: absent without it) ──
    lines: z.array(z.object({ requestLineId: z.string(), requestSeq: z.number().int(), into: z.array(z.object({ lineId: z.string(), seq: z.number().int() })) })).optional(),
    artwork: z.object({ carried: z.array(z.object({ sourceFileId: z.string(), name: z.string() })), notCarried: z.array(z.object({ sourceFileId: z.string(), name: z.string(), reason: z.string() })) }).optional(),
    brandPrices: z.number().int().optional(),
    // ── end F-CP-157 ──
  }),
})
export type CatalogueAccepted = z.infer<typeof acceptAnswer>

const catalogueOne = (requestId: string) => `/sales/order-requests/${enc(requestId)}`

export function readCatalogueOrder(api: ApiClient, requestId: string, signal?: AbortSignal): Promise<CatalogueRecord> {
  return api.get(catalogueOne(requestId), { schema: catalogueRecord, signal })
}

/** F-CP-157: one style line a described or made-to-measure line is made into (the accept's map). */
export interface AcceptMapBody {
  readonly lineId: string
  readonly into: ReadonlyArray<{ readonly styleId: string; readonly colourwayId: string; readonly sizes?: ReadonlyArray<{ readonly size: string; readonly quantity: number }>; readonly unitPrice?: string }>
}

export function acceptCatalogueOrder(api: ApiClient, requestId: string, body: { version: number; as: 'ORDER' | 'QUOTE'; promiseDate?: string | null; lines?: Array<{ lineId: string; unitPrice: string }>; addressesRead?: readonly AddressSeen[]; map?: readonly AcceptMapBody[] /* F-CP-157 */ }, idempotencyKey?: string): Promise<CatalogueAccepted> {
  return api.post(`${catalogueOne(requestId)}/accept`, { body, schema: acceptAnswer, ...key(idempotencyKey) })
}

export function refuseCatalogueOrder(api: ApiClient, requestId: string, body: { version: number; reason: string }, idempotencyKey?: string): Promise<CatalogueRecord> {
  return api.post(`${catalogueOne(requestId)}/refuse`, { body, schema: catalogueRecord, ...key(idempotencyKey) })
}
// ---- end B-TH-233

/** GET /email/inbound (email.triage): how many mails wait in Mail to sort, counted on the first page of 50 (`more`: there are more). */
export async function mailToSortCount(api: ApiClient, signal?: AbortSignal): Promise<{ count: number; more: boolean }> {
  const answer = await api.get('/email/inbound', { query: { limit: 50 }, schema: z.object({ mails: z.array(z.object({ status: z.string(), closed: z.boolean().default(false) })), nextCursor: z.string().nullable() }), signal })
  // The API's default list is what waits (email-in rules TO_SORT: TRIAGE, HELD, FAILED), the same rows Mail to sort opens on; one of a
  // customer the person does not look after is not theirs to sort.
  return { count: answer.mails.filter((mail) => !mail.closed && (mail.status === 'TRIAGE' || mail.status === 'HELD' || mail.status === 'FAILED')).length, more: answer.nextCursor !== null }
}
