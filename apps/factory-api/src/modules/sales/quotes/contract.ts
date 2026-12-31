import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, overrideField, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { PARTY_TAX_MODES } from '@nexus/factory-domain/parties/tax'
import {
  APPROVAL_REASONS,
  APPROVAL_STATUSES,
  DEPOSIT_KINDS,
  GOODS_LINE_KINDS,
  STORED_DEPOSIT_KINDS,
  ISSUE_SEVERITIES,
  MAX_SIZE_QUANTITY,
  MAX_TEXT,
  QUOTE_ISSUE_CODES,
  QUOTE_STATUSES,
  QUOTE_VERSION_STATUSES,
  SALES_LINE_KINDS,
} from '@nexus/factory-domain/sales/quotes/quotes'
import { ANSWER_WAYS, THEIR_ANSWERS, THEIR_ANSWER_LIMITS } from '@nexus/factory-domain/sales/quotes/their-answer'
// B-W2b-165 (SAL-199): the proofs on the accept link.
import { linkProofView, shownProofsField } from '../quote-proofs/contract'
// TH-6 part B: the request's own state on "Made from".
import { INQUIRY_STATUSES } from '@nexus/factory-domain/sales/inquiries/rules'
import { pictureIds, smallPicturesView } from '../../product/images/small-pictures-answer' // B-SA-011
import { QUOTE_GROUP_TERMS, QUOTE_SORTS } from '@nexus/factory-domain/sales/before-order/groups' // B-CQ-010, B-CQ-011
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33

// B-OC-015 (order changes tab R11): the signed PDF's check, in words (quotes/versions.ts documentCheckOf).
export const DOCUMENT_CHECKS = ['MATCHES', 'PDF_MISSING', 'DIFFERS'] as const
export type DocumentCheck = (typeof DOCUMENT_CHECKS)[number]

/**
 * The quotes routes' contracts (B-W1-21; A2 SCR-030 "Quotes", SCR-034 "Quote record", SCR-035 the line and the approval
 * pop-ups). Money is marked: prices and totals money.price, costs money.cost, margins money.margin (the margin AMOUNT is
 * also dropped by the handler for a caller without the cost grain: net − margin is the cost); the API drops a marked
 * field the caller's grains do not reach and refuses a body that sends one. Approval reasons and the issues are in words
 * without a cost or margin figure, so a person without the margin grain still reads why a quote waits. The quote's
 * `version` is the edit-conflict guard of every write (COL-078).
 */

const version = z.number().int().min(1)
const text = (max: number) => z.string().trim().max(max)
const json = z.record(z.string(), z.unknown())
const pct = z.string().trim().max(12)

const sizeInput = input({
  size: z.string().trim().min(1).max(10),
  quantity: z.number().int().min(0).max(MAX_SIZE_QUANTITY),
  /** The size's own net unit price when it differs from the line's (a size surcharge); null: the line's. */
  unitPrice: money.price(unitPrice().nullish()),
})

const lineFields = {
  colourwayId: id(),
  /** The revision the cost is taken from: default the RELEASED one, else the newest DRAFT (an estimate). */
  styleRevisionId: id().nullish(),
  sizes: z.array(sizeInput).min(1).max(50),
  /** On the version's price basis: net for a business, VAT included for a consumer. */
  unitPrice: money.price(unitPrice().nullish()),
  listUnitPrice: money.price(unitPrice().nullish()),
  /** A discount off the list price, percent: the unit price follows (never with a unit price). B-CP-011/012 (the money wall,
   * review A8): a percent of the price is a price: money.price, so a caller without the grain cannot change a price blind. */
  discountPct: money.price(pct.nullish()),
  description: text(MAX_TEXT.description).nullish(),
  note: text(MAX_TEXT.note).nullish(),
  /** owr-s4-ov4b (BLOCKS A20; the override kit): "Add this size / colour to the style and go on" with a reason. */
  override: overrideField().optional(),
}

const certificateView = output({
  outcome: z.enum(['covered', 'not_required', 'refused']),
  certificateNumber: z.string().nullable(),
  /** Why no valid certificate covers the size, in words (empty when covered or not required). */
  reasons: z.array(z.string()),
})

const lineView = output({
  id: id(),
  seq: z.number().int(),
  kind: z.enum(SALES_LINE_KINDS),
  styleId: id(),
  style: output({ code: z.string(), name: z.string(), status: z.string() }),
  styleRevisionId: id().nullable(),
  styleRevision: output({ revision: z.number().int(), status: z.string() }).nullable(),
  colourwayId: id(),
  colourway: output({ code: z.string(), name: z.string() }),
  description: z.string().nullable(),
  note: z.string().nullable(),
  quantity: z.number().int(),
  listUnitPrice: money.price(z.string().nullable()),
  unitPrice: money.price(z.string()),
  // B-CP-012: a percent of the price is a price.
  discountPct: money.price(z.string().nullable()),
  netAmount: money.price(z.number().int()),
  /** Null: undecided (the customer has no tax details yet; never 0 %). */
  vatRatePct: z.string().nullable(),
  vatNature: z.string().nullable(),
  vatAmount: money.price(z.number().int()),
  unitCost: money.cost(z.string().nullable()),
  /** A line made to measure: the size it is graded from (its cost is that size's); null: a sized line, a fee, or none known. */
  baseSize: z.string().nullable(),
  costAmount: money.cost(z.number().int().nullable()),
  /** Every input of the line's cost is known (else costMissing says what is missing, in words). */
  costComplete: notMoney(z.boolean()),
  costMissing: notMoney(z.array(output({ code: z.string(), message: z.string() }))),
  /** Its cost was written by hand for this offer: an estimate until its own is known. */
  costByHand: notMoney(z.boolean()),
  /** It counts with the rough standard of its kind: what a person knows of this product may be written over it. */
  costRough: notMoney(z.boolean()),
  /** The cost sheet as priced: the cells of the line's sizes (B-W1-16 cellView, with each size's pieces). */
  costSnapshot: money.cost(json.nullable()),
  marginAmount: money.margin(z.number().int().nullable()),
  marginPct: money.margin(z.string().nullable()),
  /** Its margin is under the floor. */
  belowFloor: money.margin(z.boolean()),
  sizes: z.array(output({ size: z.string(), quantity: z.number().int(), unitPrice: money.price(z.string().nullable()), certificate: certificateView })),
  version: z.number().int(),
})

const vatEntry = output({ rate: z.string().nullable(), nature: z.string().nullable(), taxable: z.number().int(), vat: z.number().int(), rounding: z.number().int() })

const currentView = output({
  id: id(),
  revision: z.number().int(),
  status: z.enum(QUOTE_VERSION_STATUSES),
  currency: z.string(),
  language: z.string(),
  /** Null: the customer has no tax details yet; the prices are without VAT and VAT is added later. */
  taxMode: z.enum(PARTY_TAX_MODES).nullable(),
  /** NET for a business, GROSS (VAT included) for a consumer (Codice del Consumo art. 49). */
  priceBasis: notMoney(z.enum(['NET', 'GROSS'])),
  /** A private customer pays this VAT (percent) on top of a price without it; null: a business. */
  vatOnTop: notMoney(z.string().nullable()),
  taxIdentityId: id().nullable(),
  billToAddressId: id().nullable(),
  shipToAddressId: id().nullable(),
  validUntil: z.string().nullable(),
  firmOffer: z.boolean(),
  promiseDate: z.string().nullable(),
  paymentTerms: z.string().nullable(),
  /** B-W2a-19: the library's terms (FIN-075) and the price list version the quote keeps (SAL-165). */
  paymentTermsId: id().nullable(),
  priceList: notMoney(output({ listId: id(), code: z.string(), name: z.string(), versionId: id(), revision: z.number().int() }).nullable()),
  /** The customer's minimum order (SAL-012) against the net total: what is missing, in the version's currency. */
  belowMinimum: money.price(output({ minimum: z.number().int(), short: z.number().int() }).nullable()),
  termsText: z.string().nullable(),
  termsVersion: z.string().nullable(),
  depositPct: z.string().nullable(),
  depositKind: z.enum(STORED_DEPOSIT_KINDS).nullable(),
  depositAmount: money.price(z.number().int().nullable()),
  noWithdrawal: z.boolean(),
  netAmount: money.price(z.number().int()),
  vatAmount: money.price(z.number().int()),
  grossAmount: money.price(z.number().int()),
  /** The VAT per rate or nature, as the invoice will say it. */
  vat: money.price(z.array(vatEntry)),
  costAmount: money.cost(z.number().int().nullable()),
  costComplete: notMoney(z.boolean()),
  marginAmount: money.margin(z.number().int().nullable()),
  marginPct: money.margin(z.string().nullable()),
  marginFloorPct: money.margin(z.string().nullable()),
  marginFloorBreached: money.margin(z.boolean()),
  changeNote: z.string().nullable(),
  version: z.number().int(),
  createdAt: instant(),
  updatedAt: instant(),
})

const ruleView = output({
  reason: z.enum(APPROVAL_REASONS),
  known: z.boolean(),
  broken: z.boolean(),
  message: z.string(),
  lines: z.array(z.number().int()),
  /** The margin is good, and rests on a cost written by hand: another person who may approve a margin looks first. */
  ownCost: notMoney(z.boolean().optional()),
  /** And the margin is under the floor as well. */
  alsoUnder: z.boolean().optional(),
})

export const approvalView = output({
  id: id(),
  status: z.enum(APPROVAL_STATUSES),
  reasons: z.array(z.enum(APPROVAL_REASONS)),
  requestNote: z.string().nullable(),
  /** The numbers behind each broken rule and exactly what was asked (margin %, prices, discounts; never a cost). */
  details: money.margin(json.nullable()),
  createdById: id().nullable(),
  createdAt: instant(),
  decidedById: id().nullable(),
  decidedAt: instant().nullable(),
  decisionNote: z.string().nullable(),
  /** The reader wrote the cost it asks about: another approver decides. */
  yourCost: notMoney(z.boolean()),
})

const issueView = output({
  code: z.enum(QUOTE_ISSUE_CODES),
  severity: z.enum(ISSUE_SEVERITIES),
  path: z.string(),
  message: z.string(),
  lineId: id().nullable(),
  size: z.string().nullable(),
})

// ---- B-TH-078 (threads plan TH-6, ORD-G03): the request a quote was made from, and the order made from it or why it waits.
export const QUOTE_ORDER_WAITS = ['NO_SALES_ORDER_SERIES', 'ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED', 'NOT_MADE'] as const
/** "Made from INQ-…": the request whose quote this is (null: made by hand). */
// TH-6 part B (B-TH-257 follow-up; B-TH-090's WITHDRAWN, #1564): the request's own state, so "Customer sees" reads it as the portal
// does (a request the customer withdrew is no longer "Quote being prepared"), and when it ended (WITHDRAWN: by the customer).
export const madeFromView = output({ inquiryId: id(), number: z.string(), status: z.enum(INQUIRY_STATUSES), declineReason: z.string().nullable(), closedAt: instant().nullable() }).nullable()
/** An ACCEPTED quote's order (its status: CANCELLED says so), or WAITS with why in words; null while it is not accepted. */
export const quoteOrderView = output({
  state: z.enum(['MADE', 'WAITS']),
  id: id().nullable(),
  number: z.string().nullable(),
  status: z.string().nullable(),
  reason: z.enum(QUOTE_ORDER_WAITS).nullable(),
  words: z.string().nullable(),
}).nullable()
// ---- end B-TH-078

// B-CQ-031 (customer page › Quotes & incoming, Q3-B9): the portal order the quote was accepted as (a record number; orders.view).
export const fromPortalOrderView = output({ id: id(), number: z.string() }).nullable()

export const quoteView = output({
  id: id(),
  number: z.string(),
  companyId: id(),
  partyId: id(),
  party: output({ code: z.string(), legalName: z.string(), status: z.string() }),
  contactId: id().nullable(),
  contact: output({ name: z.string(), email: z.string().nullable() }).nullable(),
  customerRef: z.string().nullable(),
  status: z.enum(QUOTE_STATUSES),
  currentRevision: z.number().int(),
  internalNote: z.string().nullable(),
  version: z.number().int(),
  createdById: id().nullable(),
  createdAt: instant(),
  updatedAt: instant(),
  current: currentView,
  lines: z.array(lineView),
  approval: output({
    /** A rule breaks: an approval is needed before the quote is sent. */
    needed: z.boolean(),
    /** A draft: another person than the reader may approve it, so a cost the reader writes by hand is looked at before it goes. */
    another: z.boolean(),
    marginFloorPct: money.margin(z.string()),
    discountLimitPct: z.string(),
    rules: z.array(ruleView),
    /** The requests of the current version, newest first. */
    requests: z.array(approvalView),
    /** The reader asked it (or would): MAY, they are alone and decide it; SWITCH, the Owner may switch that on (platform/approvals/alone). */
    alone: z.enum(['MAY', 'SWITCH']).nullable(),
  }),
  /** What stops or concerns the quote, in words: BLOCKS stops the approval request and the send. */
  issues: z.array(issueView),
  /** An approval can be asked now: a DRAFT that breaks a rule and nothing BLOCKS it. */
  canAskApproval: z.boolean(),
  /** What stops the send (B-W1-24's checks): empty when it could be sent. */
  sendBlockers: z.array(issueView),
  // B-TH-078
  madeFrom: madeFromView,
  order: quoteOrderView,
  // B-CQ-031
  fromPortalOrder: fromPortalOrderView,
})

const one = output({ quote: quoteView })
const quoteParams = input({ quoteId: id() })
const lineParams = input({ quoteId: id(), lineId: id() })

export const listQuotesContract = defineContract({
  querystring: input({
    status: z.enum(QUOTE_STATUSES).optional(),
    companyId: id().optional(),
    partyId: id().optional(),
    /** Only the quotes the caller made. */
    mine: z.enum(['true', 'false']).optional(),
    /** Number or customer reference, case-insensitive. */
    q: z.string().trim().min(1).max(100).optional(),
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    /**
     * B-CQ-010 (customer page › Quotes & incoming, L12): one before-order group of quotes, the set OPEN_QUOTES, or LIVE (groups 3–6;
     * the tab's default) — factory-domain sales/before-order/groups. A door group no quote is in (WRITING, TO_ANSWER, MOVED) is 400.
     */
    group: z.enum(QUOTE_GROUP_TERMS).optional(),
    /** B-CQ-011: newest first (the default) or most urgent first (at most 2,000 quotes in the list: else 400 in words). */
    sort: z.enum(QUOTE_SORTS).optional(),
    /** N33: only SENT quotes whose offer ends within 7 days, not past (the tile "Expiring"; before, the screen dropped the other rows of each page). */
    expiring: z.enum(['true', 'false']).optional(),
    /** N33: the filter bar's term (factory-domain views/filters/lists/sales QUOTE_FILTERS). */
    f: filterTerm(),
  }),
  response: {
    200: output({
      quotes: z.array(
        output({
          id: id(),
          number: z.string(),
          companyId: id(),
          partyId: id(),
          partyName: z.string(),
          contactId: id().nullable(),
          customerRef: z.string().nullable(),
          status: z.enum(QUOTE_STATUSES),
          revision: z.number().int(),
          lineCount: z.number().int(),
          units: z.number().int(),
          currency: z.string(),
          netAmount: money.price(z.number().int()),
          grossAmount: money.price(z.number().int()),
          marginPct: money.margin(z.string().nullable()),
          marginFloorBreached: money.margin(z.boolean()),
          /** The newest approval request of the current version: its status, or null when none was asked. */
          approval: z.enum(APPROVAL_STATUSES).nullable(),
          validUntil: z.string().nullable(),
          promiseDate: z.string().nullable(),
          createdById: id().nullable(),
          updatedAt: instant(),
          version: z.number().int(),
          // B-TH-078: the sub-line "from INQ-…" and an accepted row's order ("SO-…", or "Order waits").
          madeFrom: madeFromView,
          order: quoteOrderView,
          // ---- TH-6 part B (B-TH-257 follow-up; O-SAL-QUO-LIST.grid-F01, as the Orders sheet's B-TH-017): the current version's first
          // line's style and its main picture — the file only with files.read (null: the placeholder); `small`: its ~320 px preview
          // exists (POST /sales/quotes/pictures serves it, B-SA-011; the list never loads the original). `styleCount`: "+2".
          picture: output({ styleId: id(), styleCode: z.string(), styleName: z.string(), fileId: id().nullable(), contentType: z.string().nullable(), small: z.boolean() }).nullable(),
          styleCount: z.number().int(),
          // ---- end TH-6 part B
          // ---- B-CQ-012, B-CQ-031 (customer page › Quotes & incoming, L12, Q1-B7, Q3-B9, Q3-B14): no amount in any of them.
          /** The current version (Make the orders for N: POST /sales/orders {quoteVersionId}). */
          versionId: id().nullable(),
          /** The current version's send ("Sent 5 days ago") and the reminder before its last day. */
          sentAt: instant().nullable(),
          reminderSentAt: instant().nullable(),
          /** The customer's own running number of its quotes ("Your quote 3"). */
          customerSeq: z.number().int().nullable(),
          /** The current version's document language (Preview PDF in the quote's language). */
          language: z.enum(['it', 'en']),
          /** An older version still SENT that the customer holds while this one is being made (its revision: "r1"). */
          customerHolds: output({ revision: z.number().int() }).nullable(),
          fromPortalOrder: fromPortalOrderView,
          // ---- end B-CQ-012
        }),
      ),
      nextCursor: id().nullable(),
    }),
  },
})

// ---- B-SA-011 (sales page plan N8): the small pictures of a page of quotes in ONE read (modules/product/images/small-pictures.ts)
export const quotePicturesReadContract = defineContract({ body: input({ quoteIds: pictureIds() }), response: { 200: smallPicturesView } })
// ---- end B-SA-011

export const getQuoteContract = defineContract({ params: quoteParams, response: { 200: one } })


const headerFields = {
  contactId: id().nullish(),
  customerRef: text(MAX_TEXT.customerRef).nullish(),
  internalNote: text(MAX_TEXT.internalNote).nullish(),
  validUntil: businessDate().nullish(),
  firmOffer: z.boolean().optional(),
  promiseDate: businessDate().nullish(),
  paymentTerms: text(MAX_TEXT.paymentTerms).nullish(),
  /** B-W2a-19: terms from the library (their printed name follows unless paymentTerms is sent); null: none. */
  paymentTermsId: id().nullish(),
  termsText: text(MAX_TEXT.termsText).nullish(),
  termsVersion: text(MAX_TEXT.termsVersion).nullish(),
  /** Percent of the gross total asked at acceptance; null: none. */
  depositPct: pct.nullish(),
  depositKind: z.enum(DEPOSIT_KINDS).nullish(),
  billToAddressId: id().nullish(),
  shipToAddressId: id().nullish(),
  language: z.enum(['it', 'en']).optional(),
  changeNote: text(MAX_TEXT.changeNote).nullish(),
}

export const createQuoteContract = defineContract({
  body: input({ companyId: id(), partyId: id(), ...headerFields }),
  response: { 201: one },
})

export const updateQuoteContract = defineContract({ params: quoteParams, body: input({ version, ...headerFields }), response: { 200: one } })

// B-W2a-30 (SAL-155): a new quote copied from a quote's version, or from an order's lines.
const copyFields = {
  /** Another customer of the company; none: the same one. */
  partyId: id().optional(),
  contactId: id().nullish(),
  customerRef: text(MAX_TEXT.customerRef).nullish(),
}
const copyAnswer = output({
  quote: quoteView,
  /** What the copy left out, in words: archived styles or colourways, sizes no longer offered, made-to-measure units. */
  dropped: z.array(output({ seq: z.number().int(), size: z.string().nullable(), reason: z.string() })),
  warnings: z.array(z.string()),
})

export const duplicateQuoteContract = defineContract({
  params: quoteParams,
  body: input({ /** The version to copy; none: the current one. */ versionId: id().optional(), ...copyFields }),
  response: { 201: copyAnswer },
})

export const copyOrderAsQuoteContract = defineContract({ params: input({ orderId: id() }), body: input(copyFields), response: { 201: copyAnswer } })

export const addLineContract = defineContract({
  params: quoteParams,
  body: input({
    version,
    /** SIZE_GRID; MADE_TO_MEASURE is refused for now (Owner Q9: made-to-measure comes later). A FEE line is B-W2b-330's. */
    kind: z.enum(GOODS_LINE_KINDS).optional(),
    measurementProfileId: id().nullish(),
    styleId: id(),
    ...lineFields,
  }),
  response: { 201: one },
})

export const editLineContract = defineContract({
  params: lineParams,
  body: input({ version, ...lineFields, colourwayId: id().optional(), sizes: lineFields.sizes.optional() }),
  response: { 200: one },
})

export const removeLineContract = defineContract({ params: lineParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: one } })

export const recomputeContract = defineContract({ params: quoteParams, body: input({ version }), response: { 200: one } })

/** What one piece of a product costs, written by hand for this offer (the cost grain and costing.rates.manage besides quotes.manage); null takes it away. */
export const setCostContract = defineContract({ params: input({ quoteId: id(), styleId: id() }), body: input({ version, unitCost: money.cost(unitPrice().nullable()) }), response: { 200: one } })

export const askApprovalContract = defineContract({ params: quoteParams, body: input({ version, note: text(MAX_TEXT.reason).nullish() }), response: { 200: one } })

const decision = output({
  approvalId: id(),
  /** The approval request: PENDING → its decision. */
  approval: output({ from: z.enum(APPROVAL_STATUSES), to: z.enum(APPROVAL_STATUSES) }),
  /** The version: PENDING_APPROVAL → APPROVED (approve) or DRAFT (reject). */
  status: output({ from: z.enum(QUOTE_VERSION_STATUSES), to: z.enum(QUOTE_VERSION_STATUSES) }),
})

export const approveContract = defineContract({ params: quoteParams, body: input({ version, note: text(MAX_TEXT.reason).nullish() }), response: { 200: output({ quote: quoteView, decision }) } })

export const rejectContract = defineContract({ params: quoteParams, body: input({ version, reason: text(MAX_TEXT.reason).min(1) }), response: { 200: output({ quote: quoteView, decision }) } })

export const reopenContract = defineContract({ params: quoteParams, body: input({ version, reason: text(MAX_TEXT.reason).nullish() }), response: { 200: one } })

// B-CQ-040 (customer page › Quotes & incoming, C10): `batchId` — one id sent with every quote of one "Cancel N" (one bell per follower).
export const cancelContract = defineContract({ params: quoteParams, body: input({ version, reason: text(MAX_TEXT.reason).nullish(), batchId: id().optional() }), response: { 200: one } })

// ---- the customer's answer, written down by the office (their-answer.ts) -----------------------------------------------

export const readTheirAnswerContract = defineContract({
  params: quoteParams,
  response: {
    200: output({
      versionId: id(),
      revision: z.number().int(),
      sentOn: z.string(),
      today: z.string(),
      validUntil: z.string().nullable(),
      /** A private person buys: only a yes in writing or signed counts. */
      person: z.boolean(),
      yesWays: z.array(z.enum(ANSWER_WAYS)),
      noWithdrawal: z.boolean(),
      /** A yes makes an order: the reader may make orders for this customer. */
      mayYes: z.boolean(),
      /** The person the offer went to. */
      name: z.string().nullable(),
      /** A mail to them confirms the yes; false: none can leave. */
      confirms: z.boolean(),
    }),
  },
})

export const writeTheirAnswerContract = defineContract({
  params: quoteParams,
  body: input({
    version,
    versionId: id(),
    answer: z.enum(THEIR_ANSWERS),
    way: z.enum(ANSWER_WAYS),
    name: text(THEIR_ANSWER_LIMITS.name),
    /** The day they said it (YYYY-MM-DD). */
    on: z.string().max(10),
    noWithdrawalAccepted: z.boolean().optional(),
    reason: text(THEIR_ANSWER_LIMITS.reason).nullish(),
  }),
  response: { 200: one },
})

// ---- the sales settings -----------------------------------------------------------------------------------------------

const settingsView = output({
  /** The company's id, or the tenant's for the tenant-wide row. */
  id: id(),
  companyId: id().nullable(),
  marginFloorPct: money.margin(z.string()),
  discountLimitPct: z.string(),
  defaultValidityDays: z.number().int(),
  defaultDepositPct: z.string().nullable(),
  // B-W2b-F38: the row's reminder switches (off by default).
  quoteRemindersEnabled: z.boolean(),
  fittingRemindersEnabled: z.boolean(),
  version: z.number().int(),
  updatedAt: instant(),
})

// B-W2b-F38: the reminder switches in force for the scope: the company's own row, else the tenant's (TENANT), else off (DEFAULT).
const remindersView = output({
  /** The quote reminder: one mail 3 days before a sent quote's last day. */
  quoteRemindersEnabled: z.boolean(),
  /** The fitting reminder: one mail 24 hours before a BOOKED appointment. */
  fittingRemindersEnabled: z.boolean(),
  source: z.enum(['DEFAULT', 'TENANT', 'COMPANY']),
  /** The caller may change them here (sales.settings.manage over the scope). */
  canManage: z.boolean(),
})

const rulesView = output({
  marginFloorPct: money.margin(z.string()),
  discountLimitPct: z.string(),
  defaultValidityDays: z.number().int(),
  defaultDepositPct: z.string().nullable(),
  /** DEFAULT (no row), TENANT (the tenant-wide row) or COMPANY (the company's own row). */
  source: z.enum(['DEFAULT', 'TENANT', 'COMPANY']),
})

export const getSettingsContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: { 200: output({ settings: output({ tenant: settingsView.nullable(), company: settingsView.nullable(), inForce: rulesView, defaults: rulesView, /* B-W2b-F38 */ reminders: remindersView }) }) },
})

// B-W2b-F38: PUT /sales/settings/reminders — the two reminder switches of a company or the tenant, at the row's version.
export const saveReminderSwitchesContract = defineContract({
  body: input({
    /** A company's own switches (it needs a row of its own); none: the tenant-wide ones (a role over every company). */
    companyId: id().optional(),
    quoteRemindersEnabled: z.boolean(),
    fittingRemindersEnabled: z.boolean(),
    /** Required once the row exists; absent only when the tenant's row does not exist yet. */
    version: version.optional(),
  }),
  response: { 200: output({ settings: output({ tenant: settingsView.nullable(), company: settingsView.nullable(), inForce: rulesView, defaults: rulesView, reminders: remindersView }) }) },
})

export const saveSettingsContract = defineContract({
  body: input({
    /** A company's own settings; none: the tenant-wide ones (a role over every company). */
    companyId: id().optional(),
    marginFloorPct: money.margin(pct),
    discountLimitPct: pct,
    defaultValidityDays: z.number().int(),
    defaultDepositPct: pct.nullable(),
    /** Required once the row exists (the edit-conflict guard); absent on the first save. */
    version: version.optional(),
  }),
  response: { 200: output({ settings: settingsView }) },
})

// ---- B-W1-24: send, a new link, revise, versions; the customer's link ---------------------------------------------------

const email = z.string().trim().min(3).max(254)

const checkView = output({
  code: z.string(),
  /** BLOCKS stops the send; WARNING is said and never stops it. */
  severity: z.enum(['BLOCKS', 'WARNING']),
  path: z.string(),
  message: z.string(),
  lineId: id().nullable(),
  size: z.string().nullable(),
  /** owr-s4-ov4a (BLOCKS A21, A41): a line rule's stop this person may pass with a reason (the send asks why). */
  overridable: z.boolean().optional(),
})

export const sendCheckContract = defineContract({
  params: quoteParams,
  response: {
    200: output({
      ready: z.boolean(),
      checks: z.array(checkView),
      /** The quote's contact: the mail and its accept link go to them. */
      recipient: output({ contactId: id().nullable(), name: z.string(), email: z.string().nullable() }).nullable(),
      /** gh-s1-mail-links: false = no ready sending address (mail off): Send marks it sent and gives the accept link once to pass on. */
      mailReady: z.boolean(),
      /** The number the PDF prints (`Q-2026-0001 v2`). */
      documentNumber: z.string(),
      language: z.enum(['it', 'en']),
      validUntil: z.string().nullable(),
      /** When the link would stop opening (the offer's last day plus the grace). */
      linkExpiresAt: instant().nullable(),
      subject: z.string().nullable(),
      /** The mail's standard text as the thread keeps it (the link itself is only in the mail sent). */
      message: z.string().nullable(),
    }),
  },
})

/** Where the mail is: sent, failed (FAILED, with why: send a new link), or null on a repeated request — and when no mail went (linkOnce). */
const delivery = z.enum(['sent', 'failed', 'retry', 'settled']).nullable()
/**
 * gh-s1-mail-links (glitch hunt T1): the company has no ready sending address (a live server with mail off): the act still happens,
 * no mail goes, and the accept link's address comes back ONCE here for the office to pass on (null when a mail carries it, and on a
 * replay: a link is never handed twice — Send a new link makes another).
 */
const linkOnce = output({ url: z.string() }).nullable()

export const sendContract = defineContract({
  params: quoteParams,
  body: input({
    version,
    cc: z.array(email).max(10).optional(),
    subject: text(200).nullish(),
    /** Your own words above the link paragraph; none: the standard text. */
    message: text(4000).nullish(),
    /** B-TH-004: "Send outside this customer" ticked: To and Cc may hold another party's address (recorded). */
    sendOutside: z.boolean().optional(),
    /** owr-s4-ov4a (BLOCKS A21, A41; the override kit): "Accept small run" / "Use anyway" — the line rules' stops passed with a reason. */
    override: overrideField().optional(),
  }),
  response: {
    200: output({
      quote: quoteView,
      sent: output({
        versionId: id(),
        revision: z.number().int(),
        sentAt: instant(),
        documentFileId: id(),
        documentSha256: z.string(),
        termsVersion: z.string(),
        to: z.string(),
        /** The accept link (never its address here: only the mail holds it, or linkOnce when no mail went). */
        link: output({ id: id(), expiresAt: instant() }),
        /** gh-s1-mail-links: null when no mail went (no sending address). */
        emailId: id().nullable(),
        supersededVersionIds: z.array(id()),
      }),
      delivery,
      linkOnce,
    }),
  },
})

export const sendLinkContract = defineContract({
  params: quoteParams,
  body: input({ version, cc: z.array(email).max(10).optional(), message: text(4000).nullish(), /* B-TH-004 */ sendOutside: z.boolean().optional() }),
  response: {
    200: output({
      quote: quoteView,
      link: output({ id: id(), expiresAt: instant(), to: z.string(), revokedLinkIds: z.array(id()), /* gh-s1-mail-links: null, no mail went */ emailId: id().nullable() }),
      delivery,
      linkOnce,
    }),
  },
})

export const reviseContract = defineContract({ params: quoteParams, body: input({ version, changeNote: text(MAX_TEXT.changeNote).nullish() }), response: { 200: one } })

const linkStateView = output({
  id: id(),
  email: z.string().nullable(),
  state: z.enum(['LIVE', 'REVOKED', 'USED_UP', 'EXPIRED']),
  expiresAt: instant(),
  uses: z.number().int(),
  maxUses: z.number().int(),
  lastUsedAt: instant().nullable(),
  revokedAt: instant().nullable(),
  createdAt: instant(),
})

const depositView = output({
  id: id(),
  quoteVersionId: id().nullable(),
  orderId: id().nullable(),
  kind: z.enum(STORED_DEPOSIT_KINDS),
  depositPct: z.string().nullable(),
  currency: z.string(),
  amount: money.price(z.number().int()),
  dueDate: z.string(),
  /** TD02: a deposit invoice is issued when it is paid; NONE: none (the rule says why). */
  fiscalDocument: z.enum(['TD02', 'NONE']),
  fiscalRule: z.string(),
  status: z.enum(['OPEN', 'PAID', 'WAIVED', 'CANCELLED']),
  paidAt: instant().nullable(),
  createdAt: instant(),
})

export const versionsContract = defineContract({
  params: quoteParams,
  response: {
    200: output({
      /** Who made and who sent the versions, by name. */
      people: z.array(output({ id: id(), name: z.string() })),
      versions: z.array(
        output({
          id: id(),
          revision: z.number().int(),
          documentNumber: z.string(),
          status: z.enum(QUOTE_VERSION_STATUSES),
          currency: z.string(),
          netAmount: money.price(z.number().int()),
          grossAmount: money.price(z.number().int()),
          depositAmount: money.price(z.number().int().nullable()),
          validUntil: z.string().nullable(),
          firmOffer: z.boolean(),
          changeNote: z.string().nullable(),
          createdAt: instant(),
          createdById: id().nullable(),
          sentAt: instant().nullable(),
          sentById: id().nullable(),
          closedAt: instant().nullable(),
          decisionNote: z.string().nullable(),
          documentSha256: z.string().nullable(),
          termsVersion: z.string().nullable(),
          /** The PDF the customer received (download it through /files/:fileId/download). */
          document: output({ fileId: id(), name: z.string(), sha256: z.string(), sizeBytes: z.number().int(), status: z.string() }).nullable(),
          /** The accept links made for this version (their state; never an address with a token). */
          links: z.array(linkStateView),
          /** The evidence pack of the acceptance (CAD art. 20): the name typed, the email check, the PDF's SHA-256, the
           * terms version, the no-withdrawal statement, the time, and the link's evidence (hashed address, browser). */
          acceptance: output({
            id: id(),
            channel: z.enum(['LINK', 'OFFICE']),
            linkId: id().nullable(),
            signerName: z.string(),
            emailCheck: z.enum(['MATCHED', 'NOT_KNOWN', 'NOT_ASKED']).nullable(),
            documentSha256: z.string(),
            documentMatches: z.boolean(),
            /** B-OC-015: the check in words — MATCHES, PDF_MISSING (no stored PDF: not "differs"), DIFFERS. */
            documentCheck: z.enum(DOCUMENT_CHECKS),
            termsVersion: z.string().nullable(),
            noWithdrawalAccepted: z.boolean(),
            acceptedAt: instant(),
            requestId: z.string(),
            evidence: output({ action: z.string(), useNumber: z.number().int().nullable(), ipHash: z.string().nullable(), userAgent: z.string().nullable(), at: instant() }).nullable(),
          }).nullable(),
          deposit: depositView.nullable(),
          /** The answer to it was written down by somebody of the office (they called, wrote, signed); null: it came through their link, or there is none. */
          writtenDown: output({ way: z.enum(ANSWER_WAYS), name: z.string(), on: z.string(), by: z.string().nullable(), at: instant() }).nullable(),
        }),
      ),
    }),
  },
})

// ---- the customer's link (audience link, QUOTE_ACCEPT) -----------------------------------------------------------------

const customerLineView = output({
  seq: z.number().int(),
  code: z.string(),
  description: z.string(),
  note: z.string().nullable(),
  quantity: z.number().int(),
  /** On the version's basis: VAT included for a consumer. */
  unitPrice: money.price(z.string()),
  // B-CP-012: a percent of the price is a price (the link holds the price grain: unchanged for the customer).
  discountPct: money.price(z.string().nullable()),
  netAmount: money.price(z.number().int()),
  vatAmount: money.price(z.number().int()),
  /** Null: undecided (the customer has no tax details yet; never 0 %). */
  vatRatePct: z.string().nullable(),
  vatNature: z.string().nullable(),
  sizes: z.array(output({ size: z.string(), quantity: z.number().int(), unitPrice: money.price(z.string().nullable()) })),
  /** The size grid as the PDF prints it ("50×2 · 52×4"). */
  sizesText: z.string(),
  /** B-W2b-374 (XF3:03): the options as the PDF prints them ("Opzioni: …"); null: none. */
  optionsText: z.string().nullable(),
})

const postal = output({ line1: z.string(), line2: z.string().optional(), postalCode: z.string(), city: z.string(), province: z.string().optional(), country: z.string() })

const instructionsView = output({
  method: z.literal('BANK_TRANSFER'),
  amount: money.price(z.number().int()),
  currency: z.string(),
  dueDate: z.string(),
  /** What the customer writes on the transfer (causale). */
  reference: z.string(),
  /** Null while the company has no bank details on record. */
  bank: output({ accountHolder: z.string(), iban: z.string().nullable(), accountNumber: z.string().nullable().optional(), bic: z.string().nullable(), bankName: z.string().nullable() }).nullable(),
  text: z.string(),
})

export const linkQuoteView = output({
  quote: output({
    number: z.string(),
    quoteNumber: z.string(),
    versionId: id(),
    revision: z.number().int(),
    seller: output({ legalName: z.string(), tradeName: z.string().nullable() }),
    customerRef: z.string().nullable(),
    date: z.string(),
    language: z.enum(['it', 'en']),
    currency: z.string(),
    priceBasis: notMoney(z.enum(['NET', 'GROSS'])),
    validUntil: z.string(),
    firmOffer: z.boolean(),
    promiseDate: z.string().nullable(),
    paymentTerms: z.string().nullable(),
    billTo: output({ legalName: z.string(), address: postal }),
    shipTo: output({ name: z.string().optional(), line1: z.string(), line2: z.string().optional(), postalCode: z.string(), city: z.string(), province: z.string().optional(), country: z.string() }),
    lines: z.array(customerLineView),
    totals: money.price(output({ net: z.number().int(), vat: z.array(output({ rate: z.string().nullable(), nature: z.string().nullable(), taxable: z.number().int(), vat: z.number().int() })), gross: z.number().int() })),
    deposit: output({ pct: z.string(), kind: z.enum(STORED_DEPOSIT_KINDS), amount: money.price(z.number().int()) }).nullable(),
    /** A made-to-measure unit for a consumer: no right of withdrawal (Codice del Consumo art. 59(c)). */
    noWithdrawal: z.boolean(),
    terms: output({ termsVersion: z.string(), clauses: z.array(output({ code: z.string(), text: z.string() })) }),
    /** The PDF (its SHA-256 is what an acceptance records); the link downloads it through /files/:fileId/download. */
    document: output({ fileId: id(), name: z.string(), sha256: z.string(), sizeBytes: z.number().int() }).nullable(),
    /** B-W2b-165 (SAL-199): the proofs accepted with it (GET /link/quote/proofs/:fileId shows each). */
    proofs: z.array(linkProofView),
  }),
  state: z.enum(['OPEN', 'EXPIRED', 'REVISING', 'SUPERSEDED', 'ACCEPTED', 'DECLINED', 'CANCELLED']),
  message: z.string(),
  /** What the page may offer now, and what it must ask first. */
  answers: z.array(output({ action: z.enum(['accept', 'decline']), typedName: z.enum(['required', 'optional', 'none']), email: z.boolean(), noWithdrawal: z.boolean() })),
  acceptance: output({ signerName: z.string(), acceptedAt: instant(), documentSha256: z.string(), termsVersion: z.string().nullable() }).nullable(),
  /** The order made of the accepted quote is confirmed; false: not made yet, or it waits for a check of ours. */
  orderConfirmed: z.boolean(),
  deposit: output({
    id: id(),
    kind: z.enum(STORED_DEPOSIT_KINDS),
    depositPct: z.string().nullable(),
    currency: z.string(),
    amount: money.price(z.number().int()),
    dueDate: z.string(),
    fiscalDocument: z.enum(['TD02', 'NONE']),
    status: z.enum(['OPEN', 'PAID', 'WAIVED', 'CANCELLED']),
    instructions: instructionsView,
  }).nullable(),
  /** The link stops opening then. */
  expiresAt: instant(),
  /** The company's privacy notice and what the acceptance keeps (GDPR art. 13; GAP-005). */
  privacy: output({ url: z.string(), retention: z.string() }),
})

export const openLinkQuoteContract = defineContract({ response: { 200: linkQuoteView } })

/** The version's PDF as sent (application/pdf, inline): the link page's viewer. */
export const linkDocumentContract = defineContract({ response: {} })

const answerFields = {
  /** The version the page showed: the answer is for it only. */
  versionId: id(),
  /** "Nome e cognome" as typed: required to accept, optional to decline. */
  typedName: z.string().max(400).nullish(),
  /** The address the link was sent to, when the page asks it. */
  email: z.string().max(254).nullish(),
  note: text(MAX_TEXT.reason).nullish(),
}

export const acceptLinkQuoteContract = defineContract({
  // B-W2b-165: the proofs the page showed; a set that changed meanwhile is refused.
  body: input({ ...answerFields, noWithdrawalAccepted: z.boolean().optional(), proofFileIds: shownProofsField }),
  response: { 200: linkQuoteView },
})

export const declineLinkQuoteContract = defineContract({ body: input(answerFields), response: { 200: linkQuoteView } })

export const newLinkQuoteContract = defineContract({
  body: input({ note: text(MAX_TEXT.reason).nullish() }),
  response: { 200: output({ asked: z.boolean(), message: z.string() }) },
})

// ---- B-W1-21 part 2 (the screens): the approvals queue, the next number, the PDF before it is sent --------------------

const personRef = output({ id: id(), name: z.string().nullable(), you: z.boolean() })

export const approvalsContract = defineContract({
  querystring: input({
    /** waiting: what the caller may decide; mine: the caller's own requests; decided: the last 7 days; all. */
    view: z.enum(['waiting', 'mine', 'decided', 'all']).default('waiting'),
    /** One quote's rounds. */
    quoteId: id().optional(),
  }),
  response: {
    200: output({
      approvals: z.array(
        output({
          id: id(),
          quoteId: id(),
          number: z.string(),
          companyId: id(),
          partyId: id(),
          partyName: z.string(),
          quoteVersion: z.number().int(),
          revision: z.number().int(),
          /** The request is about the quote's current version. */
          current: z.boolean(),
          status: z.enum(APPROVAL_STATUSES),
          reasons: z.array(z.enum(APPROVAL_REASONS)),
          ownCost: notMoney(z.boolean()),
          requestNote: z.string().nullable(),
          askedBy: personRef.nullable(),
          askedAt: instant(),
          decidedBy: personRef.nullable(),
          decidedAt: instant().nullable(),
          decisionNote: z.string().nullable(),
          currency: z.string(),
          netAmount: money.price(z.number().int()),
          grossAmount: money.price(z.number().int()),
          marginPct: money.margin(z.string().nullable()),
          marginFloorPct: money.margin(z.string().nullable()),
          validUntil: z.string().nullable(),
          /** The caller may decide it now; else `held` says why (before the click). */
          mayDecide: z.boolean(),
          held: z.enum(['OWN_REQUEST', 'OWN_COST', 'NO_RIGHT', 'NEEDS_MARGIN', 'NOT_WAITING']).nullable(),
        }),
      ),
      /** The tiles: each the total of its view. */
      counts: output({ waiting: z.number().int(), mine: z.number().int(), decided: z.number().int(), capped: z.boolean() }),
      at: instant(),
    }),
  },
})

export const nextNumberContract = defineContract({
  querystring: input({ companyId: id() }),
  response: { 200: output({ number: z.string().nullable() }) },
})

export const previewContract = defineContract({
  params: quoteParams,
  querystring: input({ language: z.enum(['it', 'en']).optional() }),
  response: {},
})
