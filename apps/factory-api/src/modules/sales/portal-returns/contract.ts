import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { CASE_LIMITS, CASE_TYPES, MILESTONE_STEPS, OUTCOMES_WANTED, RECORDED_OUTCOMES_WANTED, ROW_WISHES } from '@nexus/factory-domain/sales/portal-returns/rules'
import { RETURN_LIMITS, RETURN_LINE_KINDS } from '@nexus/factory-domain/sales/returns/rules'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'
import { complaintView } from '../../quality/complaints/contract'
import { returnView } from '../returns/contract'

/**
 * Returns and complaints from outside (B-W2b-192; SAL-334, SAL-424; CO5:01, CO5:02): the portal's Returns & claims, the
 * claim link, the office's authorise / reject / claim link, the complaint answer published and the 8D shared. Every status,
 * step and outcome comes with its words in Italian and English (`words`); no internal note, triage, cost or office person.
 * The only money is a returnable item's price, marked price (the person's price grain decides).
 */

const words = output({ it: z.string(), en: z.string() })
const day = businessDate()
const at = instant()
const version = z.number().int().min(1)
const caseType = z.enum(CASE_TYPES)
const nextStep = output({ forYou: z.boolean(), code: z.string(), words })
const held = output({ allowed: z.boolean(), held: words.nullable() })
const codeWords = output({ code: z.string(), words })
const file = output({ id: id(), role: z.enum(['PHOTO', 'ANSWER_LETTER', 'EIGHT_D', 'DOCUMENT']), name: z.string(), contentType: z.string(), sizeBytes: z.number().int(), addedAt: at })
const document = file.extend({ version: z.number().int().nullable(), current: z.boolean() })
const numbered = output({ id: id(), number: z.string() })
const named = output({ code: z.string(), name: z.string() })
const language = input({ language: z.enum(DOCUMENT_LANGUAGES).optional() })
const returnParams = input({ returnId: id() })
const complaintParams = input({ complaintId: id() })
const fileParams = input({ fileId: id() })
const text = (max: number) => z.string().trim().max(max)

// ---- the cases ---------------------------------------------------------------------------------------------------------

const caseItem = output({
  type: caseType,
  id: id(),
  number: z.string(),
  yourRef: z.string().nullable(),
  opened: at,
  status: z.string(),
  state: z.string(),
  words,
  next: nextStep,
  open: z.boolean(),
  items: z.array(output({ description: z.string(), size: z.string().nullable(), serial: z.string().nullable(), pieces: z.number().int().nullable() })),
  lines: z.number().int(),
  pieces: z.number().int().nullable(),
  lastUpdate: at,
  chips: z.array(z.enum(['OPEN', 'WAITING', 'CLOSED'])),
})

const returnableItem = output({
  key: z.string(),
  invoiceLineId: id().nullable(),
  salesOrderLineId: id().nullable(),
  size: z.string().nullable(),
  description: z.string(),
  // ---- follow-up (th9-web-b; plan §0.5 "counts do not leak"): the customer reads its OWN order — "Your order 7" (the order's
  // customerSeq), else its PO reference — never the office series (SO-…), which counts every customer's orders. Portal and claim link alike.
  order: output({
    id: id(),
    /** "Your order 7" with its words (null: the order has no number of its own yet). */
    yourNumber: output({ seq: z.number().int(), words }).nullable(),
    /** Their purchase order number, when they gave one. */
    yourRef: z.string().nullable(),
    lineSeq: z.number().int(),
  }).nullable(),
  // ---- end follow-up
  invoice: output({ id: id(), number: z.string().nullable(), issueDate: day.nullable() }).nullable(),
  style: named.nullable(),
  colourway: named.nullable(),
  ppe: z.boolean(),
  received: z.number().int(),
  canReturn: z.number().int(),
  deliveredOn: day.nullable(),
  windowWarning: z.string().nullable(),
  unitPrice: money.price(z.number()),
  currency: z.string().optional(),
})
const reason = output({ code: z.string(), words, needsNote: z.boolean() })
const outcome = output({ code: z.enum(OUTCOMES_WANTED), words })

export const returnableContract = defineContract({
  querystring: input({ salesOrderId: id().optional() }),
  response: { 200: output({ items: z.array(returnableItem), reasons: z.array(reason), outcomes: z.array(outcome), mayRequest: z.boolean(), mayUpload: z.boolean() }) },
})

// ---- a return -----------------------------------------------------------------------------------------------------------

const milestone = output({ step: z.enum(MILESTONE_STEPS), state: z.enum(['DONE', 'CURRENT', 'TODO', 'SKIPPED']), at: at.nullable(), words })

const returnRecord = output({
  type: z.literal('RETURN'),
  id: id(),
  number: z.string(),
  yourRef: z.string().nullable(),
  status: z.string(),
  state: z.string(),
  words,
  next: nextStep,
  version: z.number().int(),
  request: output({
    opened: at,
    via: z.enum(['PORTAL', 'LINK', 'OFFICE']),
    // B-W2b-363: an RMA may record REMAKE (the remake routes), beside the three a request offers.
    outcomeWanted: output({ code: z.enum(RECORDED_OUTCOMES_WANTED), words }).nullable(),
    note: z.string().nullable(),
    photos: z.array(file),
    lines: z.array(
      output({ id: id(), seq: z.number().int(), description: z.string(), size: z.string().nullable(), serial: z.string().nullable(), pieces: z.number().int(), reason: codeWords, reasonNote: z.string().nullable(), photos: z.array(file) }),
    ),
  }),
  progress: output({
    milestones: z.array(milestone),
    decision: words.nullable(),
    goodsDueBy: day.nullable(),
    sendTo: z.string().nullable(),
    sendToAddress: words.nullable(),
    instructions: z.boolean(),
    parcels: z.array(output({ receivedAt: at, parcels: z.number().int(), carrier: z.string().nullable(), trackingNumber: z.string().nullable() })),
    /** The customer said that the goods left ("Mark as sent"). */
    saidSent: z.boolean().optional(),
    inspection: z.array(output({ seq: z.number().int(), received: z.number().int(), grade: codeWords.nullable(), outcome: codeWords.nullable(), repairs: z.array(output({ id: id().nullable(), sentBack: day.nullable() })), sentBack: words.nullable() })),
    /** Credit notes that credit the return (issued), for roles with the price grain; their PDF opens through the customer documents. */
    creditNotes: z.array(output({ id: id(), number: z.string().nullable(), issueDate: day.nullable(), pdfFileId: id().nullable() })),
    replacementOrder: numbered.nullable(),
  }),
  actions: output({ cancel: held, addPhotos: held }),
})

const sent = output({ number: z.string(), answerBy: day.nullable(), words })

const requestLine = input({
  invoiceLineId: id().nullish(),
  salesOrderLineId: id().nullish(),
  size: z.string().trim().max(20).nullish(),
  quantity: z.number().int().min(1).max(99_999),
  reasonCode: z.string().trim().min(1).max(40),
  reasonNote: text(CASE_LIMITS.reasonNote).nullish(),
  serial: text(CASE_LIMITS.serial).nullish(),
})
const requestBody = {
  lines: z.array(requestLine).min(1).max(CASE_LIMITS.lines),
  outcomeWanted: z.enum(OUTCOMES_WANTED).nullish(),
  customerRef: text(CASE_LIMITS.customerRef).nullish(),
  note: text(CASE_LIMITS.note).nullish(),
}

/**
 * s4 (N29; S6): a line of the portal's window — a sold item (as `requestLine`) or a FREE row in the customer's own words
 * (`description`, nothing sold named), each with what the customer would like for it (`wish`). `/link/claim` keeps `requestLine`.
 */
export const portalRequestLine = requestLine.extend({
  kind: z.enum(RETURN_LINE_KINDS).optional(),
  description: text(RETURN_LIMITS.description).nullish(),
  wish: z.enum(ROW_WISHES).nullish(),
})

/** s4 (S6): the request answers the new rows' ids in the body's order (`lineIds`) besides the record and the words. */
export const requestReturnContract = defineContract({
  body: input({ ...requestBody, lines: z.array(portalRequestLine).min(1).max(CASE_LIMITS.lines) }),
  response: { 201: output({ return: returnRecord, sent, lineIds: z.array(id()) }) },
})
export const returnContract = defineContract({ params: returnParams, response: { 200: output({ return: returnRecord }) } })
export const instructionsContract = defineContract({ params: returnParams, querystring: language, response: {} })
export const cancelReturnContract = defineContract({ params: returnParams, body: input({ version, reason: text(RETURN_LIMITS.statusReason - 40).nullish() }), response: { 200: output({ return: returnRecord }) } })

const photoBody = { originalName: z.string().trim().min(1).max(255), contentType: z.string().trim().min(1).max(100), sizeBytes: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }
const fileAnswer = output({ id: id(), originalName: z.string(), sizeBytes: z.number().int(), status: z.string() })
const uploadAnswer = output({ file: fileAnswer, upload: output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: at }) })

export const returnPhotoContract = defineContract({ params: returnParams, body: input({ ...photoBody, lineId: id().nullish() }), response: { 201: uploadAnswer } })
export const returnPhotoDoneContract = defineContract({ params: input({ returnId: id(), fileId: id() }), response: { 200: output({ file: fileAnswer }) } })

const openAnswer = output({
  file: output({ id: id(), name: z.string(), contentType: z.string() }),
  download: output({ mode: z.enum(['inline', 'download']), method: z.literal('GET'), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: at }),
})
export const openFileContract = defineContract({ params: fileParams, body: input({ mode: z.enum(['download', 'preview']).default('download') }), response: { 200: openAnswer } })

// ---- a complaint --------------------------------------------------------------------------------------------------------

const complaintRecord = output({
  type: z.literal('COMPLAINT'),
  id: id(),
  number: z.string(),
  yourRef: z.string().nullable(),
  status: z.string(),
  state: z.string(),
  words,
  next: nextStep,
  version: z.number().int(),
  request: output({
    opened: at,
    via: z.string(),
    description: z.string(),
    item: output({ style: named.nullable(), size: z.string().nullable(), serial: z.string().nullable(), batchNumber: z.string().nullable() }),
    // fix-portal-numbers-1 (B-TH-303): the order the complaint is about by the customer's own number and PO, never the office's series.
    order: output({ id: id(), yourNumber: output({ seq: z.number().int(), words }).nullable(), yourRef: z.string().nullable() }).nullable(),
    shipment: output({ id: id() }).nullable(), // owb-po2c: no `number` — never the office's shipment series (SH-…)
    photos: z.array(file),
  }),
  progress: output({ answerBy: day.nullable(), answeredAt: at.nullable() }),
  /** The Quality role's (portal.complaints.view) and the claim link's that opened it: null for the others. */
  investigation: output({
    // The brand wall: no `number` — never the office's CAPA series.
    capa: output({ type: z.enum(['CAPA', 'EIGHT_D']), stepReached: words.nullable() }).nullable(),
    steps: z.array(output({ stage: z.string(), state: z.enum(['DONE', 'CURRENT', 'TODO']), on: day.nullable(), words })).nullable(),
    answeredAt: at.nullable(),
    answeredVia: z.enum(['EMAIL', 'PORTAL']).nullable(),
    documents: z.array(document),
  }).nullable(),
  actions: output({ addPhotos: held }),
})

const complaintBody = {
  description: z.string().trim().min(1).max(CASE_LIMITS.description),
  salesOrderLineId: id().nullish(),
  size: z.string().trim().max(20).nullish(),
  serial: text(60).nullish(),
  batchNumber: text(60).nullish(),
  customerRef: text(80).nullish(),
}

// owr-s2-fl2 (full list row 11): + salesOrderId — the order a complaint is about when no piece is named (create.ts ComplaintBody).
export const reportComplaintContract = defineContract({ body: input({ ...complaintBody, salesOrderId: id().nullish(), shipmentId: id().nullish(), returnId: id().nullish() }), response: { 201: output({ complaint: complaintRecord, sent }) } })
export const complaintContract = defineContract({ params: complaintParams, response: { 200: output({ complaint: complaintRecord }) } })
export const complaintsContract = defineContract({
  response: {
    200: output({
      items: z.array(output({ id: id(), number: z.string(), yourRef: z.string().nullable(), subject: z.string(), opened: at, status: z.string(), words, stepReached: words.nullable(), answerDueOn: day.nullable(), answeredAt: at.nullable() })),
      asOf: at,
    }),
  },
})
export const complaintPhotoContract = defineContract({ params: complaintParams, body: input(photoBody), response: { 201: uploadAnswer } })
export const complaintPhotoDoneContract = defineContract({ params: input({ complaintId: id(), fileId: id() }), response: { 200: output({ file: fileAnswer }) } })

// ---- the claim link -----------------------------------------------------------------------------------------------------

const linkLanguage = input({ language: z.enum(['it', 'en']).optional() })
const linkPage = output({
  sender: output({ companyName: z.string() }),
  record: output({ type: z.string(), id: id(), label: z.string() }),
  types: z.array(caseType),
  items: z.array(returnableItem),
  reasons: z.array(reason),
  outcomes: z.array(outcome),
  cases: z.array(caseItem),
  complaints: z.array(complaintRecord),
  link: output({ expiresAt: at, usesLeft: z.number().int(), live: z.boolean() }),
  locale: z.enum(['it', 'en']),
})

export const linkClaimContract = defineContract({ querystring: linkLanguage, response: { 200: linkPage } })
export const submitClaimContract = defineContract({
  querystring: linkLanguage,
  body: input({
    type: caseType,
    typedName: z.string().trim().max(120).nullish(),
    lines: requestBody.lines.optional(),
    outcomeWanted: requestBody.outcomeWanted,
    customerRef: requestBody.customerRef,
    note: requestBody.note,
    description: complaintBody.description.optional(),
    salesOrderLineId: complaintBody.salesOrderLineId,
    size: complaintBody.size,
    serial: complaintBody.serial,
    batchNumber: complaintBody.batchNumber,
  }),
  response: { 201: linkPage.extend({ sent: sent.extend({ type: caseType, id: id() }) }) },
})
export const linkCaseContract = defineContract({ params: input({ caseType, caseId: id() }), response: { 200: output({ return: returnRecord.optional(), complaint: complaintRecord.optional() }) } })
export const linkPhotoContract = defineContract({ body: input({ ...photoBody, caseType, caseId: id(), lineId: id().nullish() }), response: { 201: uploadAnswer } })
export const linkPhotoDoneContract = defineContract({ params: fileParams, response: { 200: output({ file: fileAnswer }) } })
export const linkOpenFileContract = defineContract({ params: fileParams, body: input({ mode: z.enum(['download', 'preview']).default('download') }), response: { 200: openAnswer } })
export const linkInstructionsContract = defineContract({ params: returnParams, querystring: language, response: {} })
export const trackingClaimContract = defineContract({ response: { 201: output({ link: output({ id: id(), expiresAt: at }), url: z.string().nullable() }) } })

// ---- the office -----------------------------------------------------------------------------------------------------------

export const authoriseContract = defineContract({
  params: returnParams,
  body: input({ version, goodsDueBy: day.nullish() }),
  response: { 200: output({ return: returnView, registerEntries: z.array(output({ lineId: id(), seq: z.number().int(), entryId: id().nullable(), reference: z.string().nullable(), opened: z.boolean(), words: z.string() })) }) },
})
export const rejectContract = defineContract({ params: returnParams, body: input({ version, reason: z.string().trim().min(1).max(RETURN_LIMITS.statusReason) }), response: { 200: output({ return: returnView }) } })
export const claimLinkContract = defineContract({
  body: input({
    recordType: z.enum(['Shipment', 'SalesOrder']),
    recordId: id(),
    contactId: id().optional(),
    email: z.string().trim().max(254).optional(),
    send: z.boolean(),
    language: z.enum(['it', 'en']).optional(),
    expiresInDays: z.number().int().min(1).max(90).optional(),
  }),
  response: {
    201: output({
      link: output({ id: id(), purpose: z.literal('CLAIM'), recordType: z.string(), recordId: id(), expiresAt: at, email: z.string().nullable() }),
      /** The link's address, ONCE, when it was not mailed (to pass it on); never stored or logged. */
      url: z.string().nullable(),
      delivery: z.enum(['SENT', 'FAILED', 'QUEUED']).nullable(),
    }),
  },
})
export const publishAnswerContract = defineContract({
  params: complaintParams,
  body: input({ version }),
  response: { 200: output({ complaint: complaintView, document: output({ id: id(), version: z.number().int(), fileId: id() }) }) },
})
export const shareEightDContract = defineContract({
  params: complaintParams,
  body: input({ capaId: id().optional() }),
  response: { 200: output({ complaint: complaintView, shared: output({ fileId: id(), sourceFileId: id(), capaNumber: z.string(), version: z.number().int(), made: z.boolean() }) }) },
})

// ── s4 (session 4 of the Owner round 2026-12-17, N28-N30; helper C2): the grid, the two amounts of a row, the photo order ──
// The imports of this block stay with it (the file is shared by two builders).
import { AMOUNT_LIMITS } from '@nexus/factory-domain/sales/returns/amounts'
import { PICTURES_MAX } from '../../product/images/small-pictures-answer'
import { amountAnswer, amountCell, amountSums, photoList } from '../returns/contract'

const s4Line = input({ returnId: id(), lineId: id() })
const s4Small = output({ url: z.string(), expiresAt: at })
const s4Photo = output({ id: id() })

/** The customer's tabs (design "All · Open · Waiting for you · Amounts differ · Closed"); NOT_EQUAL only with the price grain. */
export const PORTAL_GRID_TABS = ['ALL', 'OPEN', 'WAITING', 'NOT_EQUAL', 'CLOSED'] as const

const portalGridRow = output({
  id: id(),
  seq: z.number().int(),
  kind: z.enum(RETURN_LINE_KINDS),
  /** What the row names: the customer's own order number and PO, the style, colourway and size; a FREE row: its words only. */
  item: output({
    description: z.string(),
    order: output({ id: id(), yourNumber: output({ seq: z.number().int(), words }).nullable(), yourRef: z.string().nullable() }).nullable(),
    style: named.nullable(),
    colourway: named.nullable(),
    size: z.string().nullable(),
  }),
  pieces: z.number().int(),
  reason: codeWords,
  reasonNote: z.string().nullable(),
  serial: z.string().nullable(),
  /** The customer's wish for the row (null code: "Let us decide"). */
  wish: output({ code: z.enum(ROW_WISHES).nullable(), words }),
  state: words,
  /** The photos the customer sees, in their order (the first is the main one). */
  photos: z.array(s4Photo),
  /** Only with `removed=1`, on a taken-out row: when, whether a person of the customer took it out, and why — only then. */
  removed: output({ at, byYou: z.boolean(), reason: z.string().nullable() }).nullable(),
  money: money.price(amountCell.nullable()),
  /** Why the row's words or its amount may not change now (null: they may): `amount` says whether, never a figure. `putBack` only on a taken-out row (what the factory took out, the factory puts back). */
  may: output({ change: held, putBack: held.nullable(), amount: notMoney(output({ allowed: z.boolean(), held: words.nullable() })) }),
  version: z.number().int(),
})

const portalGridCase = output({
  type: z.literal('RETURN'),
  id: id(),
  number: z.string(),
  yourRef: z.string().nullable(),
  opened: at,
  status: z.string(),
  state: z.string(),
  words,
  /** From the status only, never from the amounts (review #14). */
  next: nextStep,
  open: z.boolean(),
  lastUpdate: at,
  version: z.number().int(),
  wish: output({ code: z.enum(RECORDED_OUTCOMES_WANTED), words }).nullable(),
  note: z.string().nullable(),
  /** The case's picture: its own first photo, else its first row's. */
  mainPhotoId: id().nullable(),
  photos: z.array(s4Photo),
  rows: z.array(portalGridRow),
  rowsTakenOut: z.number().int(),
  sums: money.price(amountSums.nullable()),
  may: output({ addRows: held, addPhotos: held, cancel: held }),
})

/** GET /portal/returns/grid?tab=&q=&removed=&f=: the customer's returns, one row per line, and its complaints read-only. */
export const portalGridContract = defineContract({
  querystring: input({ tab: z.enum(PORTAL_GRID_TABS).optional(), q: z.string().trim().max(80).optional(), removed: z.enum(['0', '1']).optional(), /** N33: the filter bar (./bar.ts). */ f: filterTerm() }),
  response: {
    200: output({
      tab: z.enum(PORTAL_GRID_TABS),
      tabs: z.array(output({ tab: z.enum(['ALL', 'OPEN', 'WAITING', 'CLOSED']), count: z.number().int() })),
      /** The cases with a row whose two amounts differ: the price grain. */
      notEqualCount: money.price(z.number().int()),
      cases: z.array(portalGridCase),
      /** The complaints, read-only one-row groups (the cases list's own item). */
      complaints: z.array(caseItem),
      seesPrices: notMoney(z.boolean()),
      mayRequest: z.boolean(),
      mayUpload: z.boolean(),
      asOf: at,
    }),
  },
})

/** POST /portal/returns/pictures {returnIds}: the small pictures of the photos the customer sees and of the rows' products. */
export const portalPicturesContract = defineContract({
  body: input({ returnIds: z.array(id()).min(1).max(PICTURES_MAX) }),
  response: { 200: output({ photos: z.array(output({ fileId: id(), small: s4Small.nullable() })), products: z.array(output({ lineId: id(), small: s4Small.nullable() })), asOf: at }) },
})

const s4AmountNote = money.price(z.string().trim().max(AMOUNT_LIMITS.note).nullish())

/** PUT /portal/returns/:returnId/lines/:lineId/amount {amount|null, note?}: the customer's amount for the row. */
export const portalAmountContract = defineContract({ params: s4Line, body: input({ amount: money.price(z.number().int().min(0).max(AMOUNT_LIMITS.amount).nullable()), note: s4AmountNote }), response: { 200: amountAnswer } })
/** POST …/amount/accept {factoryAmount, note?}: take the factory's amount as read. */
export const portalAcceptAmountContract = defineContract({ params: s4Line, body: input({ factoryAmount: money.price(z.number().int().min(0).max(AMOUNT_LIMITS.amount)), note: s4AmountNote }), response: { 200: amountAnswer } })
/** POST …/amount/take-back {reason?}: the customer's accept taken back. */
export const portalTakeBackAmountContract = defineContract({ params: s4Line, body: input({ reason: money.price(z.string().trim().max(AMOUNT_LIMITS.reason).nullish()) }), response: { 200: amountAnswer } })

/** GET /portal/returns/:returnId/lines/:lineId/amounts: every amount of the row, by YOU or THE_FACTORY (never an office name). */
export const portalAmountHistoryContract = defineContract({
  params: s4Line,
  response: {
    200: output({
      lineId: id(),
      amounts: money.price(
        z.array(
          output({
            id: id(),
            by: z.enum(['YOU', 'THE_FACTORY']),
            amount: money.price(z.number().int()),
            currency: money.price(z.string()),
            at: money.price(at),
            takesTheOther: money.price(z.boolean()),
            inForce: money.price(z.boolean()),
            withdrawnAt: money.price(at.nullable()),
            /** The customer's own words only; the factory's rows carry none (review #7). */
            note: money.price(z.string().nullable()),
            withdrawnWords: money.price(words.nullable()),
          }),
        ),
      ),
    }),
  },
})

/** GET /portal/returns/:returnId/photos?lineId=: a row's photos (or the request's own), live and taken out, as the photos window lists them. */
export const portalReturnPhotoListContract = defineContract({ params: returnParams, querystring: input({ lineId: id().optional() }), response: { 200: photoList } })
/** PUT /portal/returns/:returnId/photos/order {lineId|null, ids}: the request's (lineId null) or a row's photos in a new order. */
export const portalReturnPhotoOrderContract = defineContract({ params: returnParams, body: input({ lineId: id().nullable(), ids: z.array(id()).min(1).max(CASE_LIMITS.photos) }), response: { 200: output({ photos: z.array(s4Photo), unchanged: z.boolean() }) } })
/** PUT /portal/complaints/:complaintId/photos/order {ids}: the complaint's photos in a new order. */
export const portalComplaintPhotoOrderContract = defineContract({ params: complaintParams, body: input({ ids: z.array(id()).min(1).max(CASE_LIMITS.photos) }), response: { 200: output({ photos: z.array(s4Photo), unchanged: z.boolean() }) } })
// ── end s4 (helper C2) ──

// ── s4 (helper C1; N28, N29; plan-server S6): the customer's rows while the request waits (REQUESTED) ──
const rowParams = input({ returnId: id(), lineId: id() })
/** POST /portal/returns/:returnId/lines {version, lines}: rows added (sold items or FREE rows, each with its wish); the new ids in order. */
export const addRowsContract = defineContract({ params: returnParams, body: input({ version, lines: z.array(portalRequestLine).min(1).max(CASE_LIMITS.lines) }), response: { 201: output({ return: returnRecord, lineIds: z.array(id()) }) } })
/** PATCH /portal/returns/:returnId/lines/:lineId: pieces, reason, note, serial, a FREE row's words, the wish. */
export const changeRowContract = defineContract({
  params: rowParams,
  body: input({
    version,
    quantity: z.number().int().min(1).max(99_999).optional(),
    reasonCode: z.string().trim().min(1).max(40).optional(),
    reasonNote: text(CASE_LIMITS.reasonNote).nullish(),
    serial: text(CASE_LIMITS.serial).nullish(),
    description: text(RETURN_LIMITS.description).optional(),
    wish: z.enum(ROW_WISHES).nullish(),
  }),
  response: { 200: output({ return: returnRecord }) },
})
/** POST /portal/returns/:returnId/lines/:lineId/take-out {version, reason?}: taken out, never deleted (it can be put back). */
export const takeOutRowContract = defineContract({ params: rowParams, body: input({ version, reason: text(500).nullish() }), response: { 200: output({ return: returnRecord }) } })
/** POST /portal/returns/:returnId/lines/:lineId/put-back {version}. */
export const putBackRowContract = defineContract({ params: rowParams, body: input({ version }), response: { 200: output({ return: returnRecord }) } })
// ── end s4 (helper C1) ──
