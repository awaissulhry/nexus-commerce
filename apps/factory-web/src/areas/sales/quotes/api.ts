import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
// TH-6 part B (B-TH-257 follow-up): the request's own state on "Made from" (the factory-domain list the API checks against).
import { INQUIRY_STATUSES } from '@nexus/factory-domain/sales/inquiries/rules'
import { quoteLineBody, type Grains } from './model' // F-CP-146: no price key without the price grain
// F-CQ-102: the quotes list's group term (the band's doors, "Not closed" = LIVE) — the domain's one list (B-CQ-010).
import type { QuoteGroupTerm } from '@nexus/factory-domain/sales/before-order/groups'
import { ANSWER_WAYS, type AnswerWay, type TheirAnswer } from '@nexus/factory-domain/sales/quotes/their-answer'

/**
 * The quotes screens' calls to the factory API (apps/factory-api modules/sales/quotes; B-W1-21, B-W1-24), through the
 * ONE client. Every answer is checked against its shape; a field the caller's money grains do not reach is simply absent
 * (the API drops it), so every money field here is optional: absent = not shown, never 0. Every write sends the quote's
 * `version` as read (a quote moved meanwhile is a 409, never overwritten) and an Idempotency-Key.
 *
 * Also the parties (customer picker, contacts, addresses) and product styles (the style picker) reads a quote needs.
 */

export const QUOTE_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'] as const
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]
export const VERSION_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED', 'CANCELLED'] as const
export type VersionStatus = (typeof VERSION_STATUSES)[number]
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]
export const APPROVAL_REASONS = ['MARGIN_FLOOR', 'DISCOUNT_LIMIT', 'AMOUNT_LIMIT', 'SPECIAL_ITEM'] as const
export type ApprovalReason = (typeof APPROVAL_REASONS)[number]
export const DEPOSIT_KINDS = ['ACCONTO', 'CAPARRA'] as const
export type DepositKind = (typeof DEPOSIT_KINDS)[number]
/** What the database can keep: a quote never chooses the third kind here, but one that has it is read. */
export const STORED_DEPOSIT_KINDS = [...DEPOSIT_KINDS, 'CAPARRA_PENITENZIALE'] as const
export const ISSUE_SEVERITIES = ['BLOCKS', 'BLOCKS_SEND', 'WARNING', 'INFO'] as const
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number]
export const DECIDE_HELD = ['OWN_REQUEST', 'OWN_COST', 'NO_RIGHT', 'NEEDS_MARGIN', 'NOT_WAITING'] as const
export type DecideHeld = (typeof DECIDE_HELD)[number]

const instant = z.string()
const certificateSchema = z.object({ outcome: z.enum(['covered', 'not_required', 'refused']), certificateNumber: z.string().nullable(), reasons: z.array(z.string()) })

export const lineSchema = z.object({
  id: z.string(),
  seq: z.number(),
  kind: z.string(),
  styleId: z.string(),
  style: z.object({ code: z.string(), name: z.string(), status: z.string() }),
  styleRevisionId: z.string().nullable(),
  styleRevision: z.object({ revision: z.number(), status: z.string() }).nullable(),
  colourwayId: z.string(),
  colourway: z.object({ code: z.string(), name: z.string() }),
  description: z.string().nullable(),
  note: z.string().nullable(),
  quantity: z.number(),
  listUnitPrice: z.string().nullable().optional(),
  unitPrice: z.string().optional(),
  // B-CP-012 (the money wall): a percent of the price is a price — absent without the price grain (the API drops it), as the
  // unit price; required here, a Sales worker's every line write answered a quote this shape refused ("Not saved").
  discountPct: z.string().nullable().optional(),
  netAmount: z.number().optional(),
  /** Null while the customer has no tax details: VAT is added later (never 0 %). */
  vatRatePct: z.string().nullable(),
  vatNature: z.string().nullable(),
  vatAmount: z.number().optional(),
  unitCost: z.string().nullable().optional(),
  /** A line made to measure: the size it is graded from. */
  baseSize: z.string().nullable().optional(),
  costAmount: z.number().nullable().optional(),
  costComplete: z.boolean(),
  costMissing: z.array(z.object({ code: z.string(), message: z.string() })),
  /** Its cost was written by hand for this quote: an estimate until its own is known. */
  costByHand: z.boolean().optional(),
  costRough: z.boolean().optional(),
  marginAmount: z.number().nullable().optional(),
  marginPct: z.string().nullable().optional(),
  belowFloor: z.boolean().optional(),
  sizes: z.array(z.object({ size: z.string(), quantity: z.number(), unitPrice: z.string().nullable().optional(), certificate: certificateSchema })),
  version: z.number(),
})
export type QuoteLine = z.infer<typeof lineSchema>

const vatEntrySchema = z.object({ rate: z.string().nullable(), nature: z.string().nullable(), taxable: z.number(), vat: z.number() })

export const currentSchema = z.object({
  id: z.string(),
  revision: z.number(),
  status: z.enum(VERSION_STATUSES),
  currency: z.string(),
  language: z.string(),
  /** Null: no tax details yet, the prices are net and VAT is added later. */
  taxMode: z.string().nullable(),
  priceBasis: z.enum(['NET', 'GROSS']),
  /** A private customer pays this VAT (percent) on top; null: a business; absent: an older read. */
  vatOnTop: z.string().nullable().optional(),
  billToAddressId: z.string().nullable(),
  shipToAddressId: z.string().nullable(),
  validUntil: z.string().nullable(),
  firmOffer: z.boolean(),
  promiseDate: z.string().nullable(),
  paymentTerms: z.string().nullable(),
  /** B-W2a-19/49: the library's terms (FIN-075), the price list version the quote keeps (SAL-165), the customer's minimum order (price grain). */
  paymentTermsId: z.string().nullable().optional(),
  priceList: z.object({ listId: z.string(), code: z.string(), name: z.string(), versionId: z.string(), revision: z.number() }).nullable().optional(),
  belowMinimum: z.object({ minimum: z.number(), short: z.number() }).nullable().optional(),
  termsText: z.string().nullable(),
  termsVersion: z.string().nullable(),
  depositPct: z.string().nullable(),
  depositKind: z.enum(STORED_DEPOSIT_KINDS).nullable(),
  depositAmount: z.number().nullable().optional(),
  noWithdrawal: z.boolean(),
  netAmount: z.number().optional(),
  vatAmount: z.number().optional(),
  grossAmount: z.number().optional(),
  vat: z.array(vatEntrySchema).optional(),
  costAmount: z.number().nullable().optional(),
  costComplete: z.boolean(),
  marginAmount: z.number().nullable().optional(),
  marginPct: z.string().nullable().optional(),
  marginFloorPct: z.string().nullable().optional(),
  marginFloorBreached: z.boolean().optional(),
  changeNote: z.string().nullable(),
  version: z.number(),
  createdAt: instant,
  updatedAt: instant,
})
export type QuoteCurrent = z.infer<typeof currentSchema>

export const issueSchema = z.object({ code: z.string(), severity: z.enum(ISSUE_SEVERITIES), path: z.string(), message: z.string(), lineId: z.string().nullable(), size: z.string().nullable() })
export type QuoteIssue = z.infer<typeof issueSchema>

const approvalRequestSchema = z.object({
  id: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  reasons: z.array(z.enum(APPROVAL_REASONS)),
  requestNote: z.string().nullable(),
  createdById: z.string().nullable(),
  createdAt: instant,
  decidedById: z.string().nullable(),
  decidedAt: instant.nullable(),
  decisionNote: z.string().nullable(),
  yourCost: z.boolean().optional(),
})

// ---- B-TH-257 (B-TH-078's API on main): "Made from INQ-…" and the accepted quote's order — made (its number and status), or why it
// waits (the reason code; the screens say their own words by it, it + en). Optional: an older API answer has neither.
export const QUOTE_ORDER_WAITS = ['NO_SALES_ORDER_SERIES', 'ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED', 'NOT_MADE'] as const
export type QuoteOrderWait = (typeof QUOTE_ORDER_WAITS)[number]
const madeFromSchema = z
  .object({
    inquiryId: z.string(),
    number: z.string(),
    // TH-6 part B (B-TH-257 follow-up; B-TH-090's WITHDRAWN, #1564): the request's own state and when it ended — "Customer sees" reads
    // it as the portal does. Optional: an older API answer has neither (read as QUOTED, as before).
    status: z.enum(INQUIRY_STATUSES).optional(),
    declineReason: z.string().nullable().optional(),
    closedAt: instant.nullable().optional(),
  })
  .nullable()
const quoteOrderSchema = z
  .object({ state: z.enum(['MADE', 'WAITS']), id: z.string().nullable(), number: z.string().nullable(), status: z.string().nullable(), reason: z.enum(QUOTE_ORDER_WAITS).nullable(), words: z.string().nullable() })
  .nullable()
export type QuoteOrder = NonNullable<z.infer<typeof quoteOrderSchema>>
// ---- end B-TH-257

export const quoteSchema = z.object({
  id: z.string(),
  number: z.string(),
  companyId: z.string(),
  partyId: z.string(),
  party: z.object({ code: z.string(), legalName: z.string(), status: z.string() }),
  contactId: z.string().nullable(),
  contact: z.object({ name: z.string(), email: z.string().nullable() }).nullable(),
  customerRef: z.string().nullable(),
  status: z.enum(QUOTE_STATUSES),
  currentRevision: z.number(),
  internalNote: z.string().nullable(),
  version: z.number(),
  createdById: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
  current: currentSchema,
  lines: z.array(lineSchema),
  approval: z.object({
    needed: z.boolean(),
    marginFloorPct: z.string().optional(),
    another: z.boolean().optional(),
    discountLimitPct: z.string(),
    rules: z.array(z.object({ reason: z.enum(APPROVAL_REASONS), known: z.boolean(), broken: z.boolean(), message: z.string(), lines: z.array(z.number()), ownCost: z.boolean().optional(), alsoUnder: z.boolean().optional() })),
    requests: z.array(approvalRequestSchema),
    /** The reader's own ask, and nobody else could decide it: MAY, the yes is theirs; SWITCH, the Owner may switch that on. */
    alone: z.enum(['MAY', 'SWITCH']).nullable(),
  }),
  issues: z.array(issueSchema),
  canAskApproval: z.boolean(),
  sendBlockers: z.array(issueSchema),
  // B-TH-257
  madeFrom: madeFromSchema.optional(),
  order: quoteOrderSchema.optional(),
})
export type QuoteDetail = z.infer<typeof quoteSchema>
const oneQuote = z.object({ quote: quoteSchema })

export const listRowSchema = z.object({
  id: z.string(),
  number: z.string(),
  companyId: z.string(),
  partyId: z.string(),
  partyName: z.string(),
  customerRef: z.string().nullable(),
  status: z.enum(QUOTE_STATUSES),
  revision: z.number(),
  lineCount: z.number(),
  units: z.number(),
  currency: z.string(),
  netAmount: z.number().optional(),
  grossAmount: z.number().optional(),
  marginPct: z.string().nullable().optional(),
  marginFloorBreached: z.boolean().optional(),
  approval: z.enum(APPROVAL_STATUSES).nullable(),
  validUntil: z.string().nullable(),
  promiseDate: z.string().nullable(),
  createdById: z.string().nullable(),
  updatedAt: instant,
  version: z.number(),
  // B-TH-257: the sub-line "from INQ-…" and an accepted row's order ("SO-…", or "Order waits").
  madeFrom: madeFromSchema.optional(),
  order: quoteOrderSchema.optional(),
  // TH-6 part B (B-TH-257 follow-up; grid-F01): the current version's first style and its main picture (fileId null: the
  // placeholder; `small`: its ~320 px preview exists — the one picture part's batch read reads it), and how many styles ("+2").
  picture: z.object({ styleId: z.string(), styleCode: z.string(), styleName: z.string(), fileId: z.string().nullable(), contentType: z.string().nullable(), small: z.boolean() }).nullable().optional(),
  styleCount: z.number().optional(),
  // ---- F-CQ-102 (B-CQ-012, B-CQ-031; customer page › Quotes & incoming): the row's facts the chips cell and the row's acts read.
  // Optional: an API answer before S1 has none (that chip or that act is then not drawn). Instants, numbers, a language: no amount.
  /** The current version (Make the orders for N: POST /sales/orders {quoteVersionId}). */
  versionId: z.string().nullable().optional(),
  /** When the current version was sent ("Sent 5 days ago · waiting for <customer>", calendar days). */
  sentAt: instant.nullable().optional(),
  /** When the customer was last reminded of it ("Reminded on 20 Nov"). */
  reminderSentAt: instant.nullable().optional(),
  /** The customer's own count of its quotes ("Your quote 3" in the Reply window). */
  customerSeq: z.number().int().nullable().optional(),
  /** The quote's own language (row ⋯ Preview PDF opens in it, never always Italian — Q1-B7). */
  language: z.enum(['it', 'en']).optional(),
  /** A draft revised from a sent version the customer still holds (Q3-B14): that version's revision. */
  customerHolds: z.object({ revision: z.number().int() }).nullable().optional(),
  /** The portal order it was made from ("from SEED-POR-0028"; only with orders.view there). */
  fromPortalOrder: z.object({ id: z.string(), number: z.string() }).nullable().optional(),
  // ---- end F-CQ-102
})
export type QuoteListRow = z.infer<typeof listRowSchema>

const personRef = z.object({ id: z.string(), name: z.string().nullable(), you: z.boolean() })
export const approvalRowSchema = z.object({
  id: z.string(),
  quoteId: z.string(),
  number: z.string(),
  companyId: z.string(),
  partyId: z.string(),
  partyName: z.string(),
  quoteVersion: z.number(),
  revision: z.number(),
  current: z.boolean(),
  status: z.enum(APPROVAL_STATUSES),
  reasons: z.array(z.enum(APPROVAL_REASONS)),
  ownCost: z.boolean().optional(),
  requestNote: z.string().nullable(),
  askedBy: personRef.nullable(),
  askedAt: instant,
  decidedBy: personRef.nullable(),
  decidedAt: instant.nullable(),
  decisionNote: z.string().nullable(),
  currency: z.string(),
  netAmount: z.number().optional(),
  grossAmount: z.number().optional(),
  marginPct: z.string().nullable().optional(),
  marginFloorPct: z.string().nullable().optional(),
  validUntil: z.string().nullable(),
  mayDecide: z.boolean(),
  held: z.enum(DECIDE_HELD).nullable(),
})
export type ApprovalRow = z.infer<typeof approvalRowSchema>
const approvalsSchema = z.object({
  approvals: z.array(approvalRowSchema),
  counts: z.object({ waiting: z.number(), mine: z.number(), decided: z.number(), capped: z.boolean() }),
  at: instant,
})
export type ApprovalsAnswer = z.infer<typeof approvalsSchema>

const linkStateSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  state: z.enum(['LIVE', 'REVOKED', 'USED_UP', 'EXPIRED']),
  expiresAt: instant,
  uses: z.number(),
  maxUses: z.number(),
  lastUsedAt: instant.nullable(),
  revokedAt: instant.nullable(),
  createdAt: instant,
})
const depositSchema = z.object({
  id: z.string(),
  kind: z.enum(STORED_DEPOSIT_KINDS),
  depositPct: z.string().nullable(),
  currency: z.string(),
  amount: z.number().optional(),
  dueDate: z.string(),
  fiscalDocument: z.enum(['TD02', 'NONE']),
  fiscalRule: z.string(),
  status: z.enum(['OPEN', 'PAID', 'WAIVED', 'CANCELLED']),
  paidAt: instant.nullable(),
  createdAt: instant,
})
export const versionSchema = z.object({
  id: z.string(),
  revision: z.number(),
  documentNumber: z.string(),
  status: z.enum(VERSION_STATUSES),
  currency: z.string(),
  netAmount: z.number().optional(),
  grossAmount: z.number().optional(),
  depositAmount: z.number().nullable().optional(),
  validUntil: z.string().nullable(),
  firmOffer: z.boolean(),
  changeNote: z.string().nullable(),
  createdAt: instant,
  createdById: z.string().nullable(),
  sentAt: instant.nullable(),
  sentById: z.string().nullable(),
  closedAt: instant.nullable(),
  decisionNote: z.string().nullable(),
  documentSha256: z.string().nullable(),
  termsVersion: z.string().nullable(),
  document: z.object({ fileId: z.string(), name: z.string(), sha256: z.string(), sizeBytes: z.number(), status: z.string() }).nullable(),
  links: z.array(linkStateSchema),
  acceptance: z
    .object({
      id: z.string(),
      channel: z.enum(['LINK', 'OFFICE']),
      signerName: z.string(),
      emailCheck: z.enum(['MATCHED', 'NOT_KNOWN', 'NOT_ASKED']).nullable(),
      documentSha256: z.string(),
      documentMatches: z.boolean(),
      termsVersion: z.string().nullable(),
      noWithdrawalAccepted: z.boolean(),
      acceptedAt: instant,
      // F-OC-203 (B-OC-015): the signed PDF's check in words — kept, missing (no stored file: it read "differs" before) or different;
      // absent in an older answer (the order's agreement then says it cannot check it, never red).
      documentCheck: z.enum(['MATCHES', 'PDF_MISSING', 'DIFFERS']).optional(),
    })
    .nullable(),
  deposit: depositSchema.nullable(),
  /** The answer was written down by somebody of the office; null: it came through their link, or there is none. */
  writtenDown: z.object({ way: z.enum(ANSWER_WAYS), name: z.string(), on: z.string(), by: z.string().nullable(), at: instant }).nullable().optional(),
})
export type QuoteVersionRow = z.infer<typeof versionSchema>
const versionsSchema = z.object({ people: z.array(z.object({ id: z.string(), name: z.string() })).default([]), versions: z.array(versionSchema) })
export type VersionsAnswer = z.infer<typeof versionsSchema>

export const sendCheckSchema = z.object({
  ready: z.boolean(),
  // owr-s4-ov4a (BLOCKS A21, A41): `overridable` — a line rule's stop this person passes with a reason (the send asks why).
  checks: z.array(z.object({ code: z.string(), severity: z.enum(['BLOCKS', 'WARNING']), path: z.string(), message: z.string(), lineId: z.string().nullable(), size: z.string().nullable(), overridable: z.boolean().optional() })),
  recipient: z.object({ contactId: z.string().nullable(), name: z.string(), email: z.string().nullable() }).nullable(),
  documentNumber: z.string(),
  language: z.enum(['it', 'en']),
  validUntil: z.string().nullable(),
  linkExpiresAt: instant.nullable(),
  subject: z.string().nullable(),
  message: z.string().nullable(),
  // gh-s1-mail-links (glitch hunt T1): false = no sending address yet (mail off) — Send marks it sent and gives the link once to pass on.
  mailReady: z.boolean().default(true),
})
export type SendCheck = z.infer<typeof sendCheckSchema>
/** gh-s1-mail-links: the link an act made while no mail could go, answered ONCE (null: a mail carries it, or a replay). */
const linkOnceSchema = z.object({ url: z.string() }).nullable().default(null)
const sendSchema = z.object({
  quote: quoteSchema,
  sent: z.object({ versionId: z.string(), revision: z.number(), sentAt: instant, documentFileId: z.string(), documentSha256: z.string(), termsVersion: z.string(), to: z.string(), link: z.object({ id: z.string(), expiresAt: instant }), emailId: z.string().nullable() }),
  delivery: z.enum(['sent', 'failed', 'retry', 'settled']).nullable(),
  linkOnce: linkOnceSchema,
})
export type SendAnswer = z.infer<typeof sendSchema>
const sendLinkSchema = z.object({
  quote: quoteSchema,
  link: z.object({ id: z.string(), expiresAt: instant, to: z.string() }),
  delivery: z.enum(['sent', 'failed', 'retry', 'settled']).nullable(),
  linkOnce: linkOnceSchema,
})

// ---- parties and styles (pickers) -----------------------------------------------------------------------------------

export const partyRowSchema = z.object({
  id: z.string(),
  code: z.string(),
  legalName: z.string(),
  tradeName: z.string().nullable(),
  status: z.string(),
  country: z.string(),
  taxMode: z.string().nullable(),
  vatNumber: z.string().nullable(),
  city: z.string().nullable(),
  vies: z.object({ state: z.string() }),
})
export type PartyRow = z.infer<typeof partyRowSchema>
export const addressSchema = z.object({
  id: z.string(),
  kinds: z.array(z.string()),
  name: z.string().nullable(),
  line1: z.string(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string().nullable(),
  country: z.string(),
  isDefaultBillTo: z.boolean(),
  isDefaultShipTo: z.boolean(),
  status: z.string(),
})
export type PartyAddress = z.infer<typeof addressSchema>
export const contactSchema = z.object({ id: z.string(), name: z.string(), email: z.string().nullable(), roles: z.array(z.string()), status: z.string() })
export type PartyContact = z.infer<typeof contactSchema>
const partyDetailSchema = partyRowSchema.extend({
  paymentTerms: z.string().nullable(),
  addresses: z.array(addressSchema),
  contacts: z.array(contactSchema),
  taxIdentities: z.array(z.object({ id: z.string(), taxMode: z.string(), vatNumber: z.string().nullable(), fiscalCode: z.string().nullable(), sdiRecipientCode: z.string().nullable(), pec: z.string().nullable(), current: z.boolean() })),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
})
export type PartyDetail = z.infer<typeof partyDetailSchema>

export const styleRowSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  season: z.string().nullable(),
  sizes: z.array(z.string()),
  ppeClass: z.string().nullable(),
  ppeCategory: z.string(),
  mtmAllowed: z.boolean(),
  status: z.string(),
  revisionState: z.enum(['RELEASED', 'DRAFT', 'NONE']),
})
export type StyleRow = z.infer<typeof styleRowSchema>
const styleDetailSchema = styleRowSchema.extend({
  colourways: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), colour: z.object({ hex: z.string().nullable() }).nullable(), status: z.string(), offeredSizes: z.array(z.string()) })),
  /** `generated` false: nobody made a SKU of it yet, so it is offered in every size it was made with. */
  matrix: z.object({ sizes: z.array(z.object({ code: z.string(), label: z.string() })), generated: z.boolean().optional() }),
})
export type StyleDetail = z.infer<typeof styleDetailSchema>

// ---- reads ------------------------------------------------------------------------------------------------------------

const enc = encodeURIComponent
const quotePath = (id: string) => `/sales/quotes/${enc(id)}`

export interface ListFilter {
  status?: QuoteStatus
  mine?: boolean
  q?: string
  /** One customer's quotes (New quote › Start from a past quote). */
  partyId?: string
  // ---- F-CQ-102 (B-CQ-010, B-CQ-011): sent only when set (the read keeps its shape otherwise).
  /** A before-order group of quotes (the band's door), OPEN_QUOTES or LIVE ("Not closed"). */
  group?: QuoteGroupTerm
  /** 'urgent': Most urgent first; 'valid': the last day, soonest first (N33) — the server's orders, at most 2,000 quotes; absent: newest first. */
  sort?: 'urgent' | 'valid'
  // ---- end F-CQ-102
  // ---- N33
  /** Only sent quotes whose offer ends within 7 days. */
  expiring?: boolean
  /** The filter bar's term. */
  f?: string
  // ---- end N33
}

export async function listQuotes(api: ApiClient, filter: ListFilter, cursor?: string | null, signal?: AbortSignal): Promise<{ quotes: QuoteListRow[]; nextCursor: string | null }> {
  return api.get('/sales/quotes', {
    query: { status: filter.status, mine: filter.mine ? 'true' : undefined, q: filter.q?.trim() || undefined, partyId: filter.partyId, group: filter.group /* F-CQ-102 */, sort: filter.sort /* F-CQ-102 */, expiring: filter.expiring ? 'true' : undefined, f: filter.f || undefined /* N33 */, cursor: cursor ?? undefined, limit: 50 },
    schema: z.object({ quotes: z.array(listRowSchema), nextCursor: z.string().nullable() }),
    signal,
  })
}

export async function getQuote(api: ApiClient, id: string, signal?: AbortSignal): Promise<QuoteDetail> {
  return (await api.get(quotePath(id), { schema: oneQuote, signal })).quote
}

// F-SA-212: the list's Picture cell reads the one picture part's batch read (lib/record-picture/api.ts).

export function listVersions(api: ApiClient, id: string, signal?: AbortSignal): Promise<VersionsAnswer> {
  return api.get(`${quotePath(id)}/versions`, { schema: versionsSchema, signal })
}

export function sendCheck(api: ApiClient, id: string, signal?: AbortSignal): Promise<SendCheck> {
  return api.get(`${quotePath(id)}/send-check`, { schema: sendCheckSchema, signal })
}

export function listApprovals(api: ApiClient, view: 'waiting' | 'mine' | 'decided' | 'all', quoteId?: string, signal?: AbortSignal): Promise<ApprovalsAnswer> {
  return api.get('/sales/quote-approvals', { query: { view, quoteId }, schema: approvalsSchema, signal })
}

export async function nextNumber(api: ApiClient, companyId: string, signal?: AbortSignal): Promise<string | null> {
  return (await api.get('/sales/quote-numbers/next', { query: { companyId }, schema: z.object({ number: z.string().nullable() }), signal })).number
}

/** The PDF of the current version as the customer would get it (inline; this app's `/api` reaches it, cookies only). */
export const previewHref = (id: string, language: 'it' | 'en'): string => `/api${quotePath(id)}/preview?language=${language}`

/** The same PDF's bytes, for the viewer (a 409 says what the document still needs). */
export function previewBytes(api: ApiClient, id: string, language: 'it' | 'en', signal?: AbortSignal): Promise<Uint8Array> {
  return api.bytes(`${quotePath(id)}/preview`, { query: { language }, signal })
}

export async function findCustomers(api: ApiClient, query: string, companyId: string | null, signal?: AbortSignal): Promise<PartyRow[]> {
  const answer = await api.get('/parties', {
    query: { q: query.trim() || undefined, role: 'CUSTOMER', companyId: companyId ?? undefined, limit: 20 },
    schema: z.object({ parties: z.array(partyRowSchema) }),
    signal,
  })
  return answer.parties
}

export async function getParty(api: ApiClient, id: string, signal?: AbortSignal): Promise<PartyDetail> {
  return (await api.get(`/parties/${enc(id)}`, { schema: z.object({ party: partyDetailSchema }), signal })).party
}

export async function findStyles(api: ApiClient, query: string, companyId: string | null, signal?: AbortSignal): Promise<StyleRow[]> {
  const answer = await api.get('/product/styles', {
    query: { q: query.trim() || undefined, companyId: companyId ?? undefined, limit: 20 },
    schema: z.object({ styles: z.array(styleRowSchema) }),
    signal,
  })
  return answer.styles
}

/** One style. `forCustomer` (the brand wall, D7): as that customer's order may take it — without the colours made for another customer. */
export async function getStyle(api: ApiClient, id: string, signal?: AbortSignal, forCustomer?: string | null): Promise<StyleDetail> {
  return (await api.get(`/product/styles/${enc(id)}`, { query: { forCustomer: forCustomer ?? undefined }, schema: z.object({ style: styleDetailSchema }), signal })).style
}

// ---- writes (each with the quote's version as read) ------------------------------------------------------------------

const write = (api: ApiClient, path: string, body: Record<string, unknown>) => api.post(path, { body, schema: oneQuote, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.quote)

export function createQuote(api: ApiClient, body: { companyId: string; partyId: string; contactId?: string | null; customerRef?: string | null }): Promise<QuoteDetail> {
  return write(api, '/sales/quotes', body)
}

export interface HeaderPatch {
  contactId?: string | null
  customerRef?: string | null
  validUntil?: string | null
  firmOffer?: boolean
  promiseDate?: string | null
  paymentTerms?: string | null
  /** B-W2a-49: terms from the library (their printed name follows); null: none. */
  paymentTermsId?: string | null
  depositPct?: string | null
  /** One of the two a quote chooses here; the third kind is only read. */
  depositKind?: DepositKind | null
  billToAddressId?: string | null
  shipToAddressId?: string | null
  language?: 'it' | 'en'
  changeNote?: string | null
  internalNote?: string | null
}

export async function updateQuote(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, patch: HeaderPatch): Promise<QuoteDetail> {
  return (await api.request('PATCH', quotePath(quote.id), { body: { version: quote.version, ...patch }, schema: oneQuote, idempotencyKey: newIdempotencyKey() })).quote
}

export interface SizeEntry {
  size: string
  quantity: number
}

// F-CP-146 (money wall D1-c, review A8): a line write of a person without the price grain carries no price key (quoteLineBody).
// owr-s4-ov4b (BLOCKS A20): `override` — "Add this size / colour to the style and go on" with a reason, after the API's 409.
export function addLine(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, line: { styleId: string; colourwayId: string; sizes: SizeEntry[]; unitPrice?: string | null; override?: OverrideInput }, grains: Pick<Grains, 'price'>): Promise<QuoteDetail> {
  return write(api, `${quotePath(quote.id)}/lines`, { version: quote.version, kind: 'SIZE_GRID', ...quoteLineBody(line, grains) })
}

export async function editLine(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, lineId: string, patch: { sizes?: SizeEntry[]; unitPrice?: string | null; description?: string | null; note?: string | null; override?: OverrideInput }, grains: Pick<Grains, 'price'>): Promise<QuoteDetail> {
  return (await api.request('PATCH', `${quotePath(quote.id)}/lines/${enc(lineId)}`, { body: { version: quote.version, ...quoteLineBody(patch, grains) }, schema: oneQuote, idempotencyKey: newIdempotencyKey() })).quote
}

export async function removeLine(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, lineId: string): Promise<QuoteDetail> {
  return (await api.request('DELETE', `${quotePath(quote.id)}/lines/${enc(lineId)}`, { query: { version: quote.version }, schema: oneQuote, idempotencyKey: newIdempotencyKey() })).quote
}

export const recompute = (api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>) => write(api, `${quotePath(quote.id)}/recompute`, { version: quote.version })
/** What one piece of a product costs, written by hand for this quote; null takes it away. */
export async function setCost(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, styleId: string, unitCost: string | null): Promise<QuoteDetail> {
  return (await api.request('PUT', `${quotePath(quote.id)}/costs/${enc(styleId)}`, { body: { version: quote.version, unitCost }, schema: oneQuote, idempotencyKey: newIdempotencyKey() })).quote
}
export const askApproval = (api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, note: string | null) => write(api, `${quotePath(quote.id)}/approval`, { version: quote.version, note: note?.trim() || null })
export const reopen = (api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, reason: string | null) => write(api, `${quotePath(quote.id)}/reopen`, { version: quote.version, reason: reason?.trim() || null })
// F-CQ-202 (B-CQ-040): `batchId` — one id on every quote of one "Cancel N" (one bell per follower, S2); absent: one quote's own cancel.
export const cancelQuote = (api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, reason: string | null, batchId?: string) => write(api, `${quotePath(quote.id)}/cancel`, { version: quote.version, reason: reason?.trim() || null, ...(batchId ? { batchId } : {}) })
export const reviseQuote = (api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, changeNote: string | null) => write(api, `${quotePath(quote.id)}/revise`, { version: quote.version, changeNote: changeNote?.trim() || null })

const decisionSchema = z.object({ quote: quoteSchema })
export async function approveQuote(api: ApiClient, quote: { id: string; version: number }, note: string | null): Promise<QuoteDetail> {
  return (await api.post(`${quotePath(quote.id)}/approval/approve`, { body: { version: quote.version, note: note?.trim() || null }, schema: decisionSchema, idempotencyKey: newIdempotencyKey() })).quote
}
export async function rejectQuote(api: ApiClient, quote: { id: string; version: number }, reason: string): Promise<QuoteDetail> {
  return (await api.post(`${quotePath(quote.id)}/approval/reject`, { body: { version: quote.version, reason: reason.trim() }, schema: decisionSchema, idempotencyKey: newIdempotencyKey() })).quote
}

export function sendQuote(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, body: { cc: string[]; subject: string | null; message: string | null; sendOutside?: boolean; override?: OverrideInput }): Promise<SendAnswer> {
  return api.post(`${quotePath(quote.id)}/send`, {
    // B-TH-202: the recorded "Send outside this customer" tick, only when ticked. owr-s4-ov4a (A21, A41): the reason, after the 409.
    body: { version: quote.version, ...(body.cc.length > 0 ? { cc: body.cc } : {}), subject: body.subject?.trim() || null, message: body.message?.trim() || null, ...(body.sendOutside ? { sendOutside: true } : {}), ...(body.override ? { override: body.override } : {}) },
    schema: sendSchema,
    idempotencyKey: newIdempotencyKey(),
  })
}

const theirAnswerSchema = z.object({
  versionId: z.string(),
  revision: z.number(),
  sentOn: z.string(),
  today: z.string(),
  validUntil: z.string().nullable(),
  person: z.boolean(),
  yesWays: z.array(z.enum(ANSWER_WAYS)),
  noWithdrawal: z.boolean(),
  mayYes: z.boolean(),
  name: z.string().nullable(),
  confirms: z.boolean(),
})
export type TheirAnswerAsk = z.infer<typeof theirAnswerSchema>
/** What the window "The customer answered…" asks: the version they hold, the ways and the days that count, whom to name. */
export const readTheirAnswer = (api: ApiClient, quoteId: string): Promise<TheirAnswerAsk> => api.get(`${quotePath(quoteId)}/their-answer`, { schema: theirAnswerSchema })

export interface TheirAnswerBody {
  readonly versionId: string
  readonly answer: TheirAnswer
  readonly way: AnswerWay
  readonly name: string
  readonly on: string
  readonly noWithdrawalAccepted?: boolean
  readonly reason?: string | null
}
export const writeTheirAnswer = (api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>, body: TheirAnswerBody, idempotencyKey: string): Promise<QuoteDetail> =>
  api.post(`${quotePath(quote.id)}/their-answer`, { body: { version: quote.version, ...body }, schema: oneQuote, idempotencyKey }).then((answer) => answer.quote)

export function sendNewLink(api: ApiClient, quote: Pick<QuoteDetail, 'id' | 'version'>): Promise<z.infer<typeof sendLinkSchema>> {
  return api.post(`${quotePath(quote.id)}/send-link`, { body: { version: quote.version }, schema: sendLinkSchema, idempotencyKey: newIdempotencyKey() })
}

// ---- B-TH-257 (O-SAL-QUO-REC.band-F03): "Order waits: … Make the order now" — POST /sales/orders from the accepted version
// (orders.manage over the quote's customer; the API answers the order it made, or the one already made: `created` false).
const madeOrderSchema = z.object({ created: z.boolean(), order: z.object({ id: z.string(), number: z.string() }) })
// F-CQ-202 (C36): with the customer's PO number (`customerRef`) when its terms need one on every order (the command takes it).
// owr-s2-ov3 (BLOCKS A16, A17): a customer on hold, a PO number still to follow — passed with the person's reason (`override`, the
// codes its 409 named); each call is a new request (its own idempotency key).
export function makeOrderFromQuote(api: ApiClient, quoteVersionId: string, customerRef: string | null = null, override?: OverrideInput): Promise<z.infer<typeof madeOrderSchema>> {
  return api.post('/sales/orders', { body: { quoteVersionId, ...(customerRef ? { customerRef } : {}), ...(override ? { override } : {}) }, schema: madeOrderSchema, idempotencyKey: newIdempotencyKey() })
}
// ---- end B-TH-257

// ---- B-W2a-49: duplicate a quote (B-W2a-30's POST /sales/quotes/:id/duplicate; SAL-155) -----------------------------------

/** What the copy left out, as the API says it (its reason in English: the screens say their own words, quotes/model.ts). */
const droppedSchema = z.object({ seq: z.number(), size: z.string().nullable(), reason: z.string() })
export type DroppedLine = z.infer<typeof droppedSchema>
const copySchema = z.object({ quote: quoteSchema, dropped: z.array(droppedSchema), warnings: z.array(z.string()) })
export type CopyAnswer = z.infer<typeof copySchema>

/** A new draft quote copied from a quote's version (none: its current one), for the same customer or another one. */
export function duplicateQuote(api: ApiClient, quoteId: string, body: { versionId?: string; partyId?: string; contactId?: string | null; customerRef?: string | null }): Promise<CopyAnswer> {
  return api.post(`${quotePath(quoteId)}/duplicate`, { body, schema: copySchema, idempotencyKey: newIdempotencyKey() })
}
