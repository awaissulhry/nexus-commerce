import { z } from 'zod'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { bothWords, businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { RECORDED_OUTCOMES_WANTED, ROW_WISHES } from '@nexus/factory-domain/sales/portal-returns/rules'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'
import { OURS_REFUSALS } from '@nexus/factory-domain/sales/returns/ours'
import {
  FREIGHT_PAYERS,
  GOODS_OUTCOMES,
  PARCEL_CONDITIONS,
  CLOSE_WARNING_CODES,
  RETURN_RUNS,
  RETURN_ACTIONS,
  RETURN_CAUSES,
  RETURN_DISPOSITIONS,
  RETURN_FOLLOW_UPS,
  RETURN_GRADES,
  RETURN_LIMITS,
  RETURN_LINE_KINDS,
  RETURN_LIST_VIEWS,
  RETURN_STATUSES,
  STEP_STATES,
  TRACKING_STEPS,
} from '@nexus/factory-domain/sales/returns/rules'
import { fileView, presignedView } from '../../../platform/files/contract'

/**
 * Customer returns (B-W2a-43; SAL-333, SAL-335, SAL-340, SAL-341, SAL-352, SAL-362, LOG-114, QHS-117; design
 * sales.returns, floor.returnsin). Prices, discounts and credit values are money.price (dropped for a caller without
 * the grain; a body that sends a credit without it is refused). Every write takes an Idempotency-Key and the RMA's
 * `version` (COL-078). Refusals in words: `body/<field>` (400), a quantity above what was sold `body/lines/<i>/quantity`
 * (409), a state that takes no such change (409 invalid_state). No worker's name anywhere.
 */

const version = z.number().int().min(1)
const status = z.enum(RETURN_STATUSES)
const grade = z.enum(RETURN_GRADES)
const cause = z.enum(RETURN_CAUSES)
const disposition = z.enum(RETURN_DISPOSITIONS)
const outcome = z.enum(GOODS_OUTCOMES)
const parcel = z.enum(PARCEL_CONDITIONS)
const freight = z.enum(FREIGHT_PAYERS)
const text = (max: number) => z.string().max(max * 2)
const issue = output({ path: z.string(), message: z.string(), words: bothWords().optional() })
const returnParams = input({ returnId: id() })
const ref = output({ id: id(), code: z.string(), name: z.string() })
const party = output({ id: id(), code: z.string(), legalName: z.string() })
const orderRef = output({ id: id(), number: z.string() })
const reason = output({ code: z.string(), labelIt: z.string(), labelEn: z.string(), active: z.boolean() })

const policyView = output({
  windowDays: z.number().int().nullable(),
  goodsDueDays: z.number().int().nullable(),
  freightPaidBy: freight.nullable(),
  restockingFeePct: z.string().nullable(),
  conditions: z.string().nullable(),
})

// ---- the record ---------------------------------------------------------------------------------------------------

export const lineView = output({
  id: id(),
  seq: z.number().int(),
  salesOrderLineId: id().nullable(),
  size: z.string().nullable(),
  invoiceLineId: id().nullable(),
  order: output({ id: id(), number: z.string(), lineSeq: z.number().int() }).nullable(),
  invoice: output({ id: id(), number: z.string().nullable(), issueDate: z.string().nullable(), lineSeq: z.number().int() }).nullable(),
  style: ref.nullable(),
  colourway: ref.nullable(),
  /** A protective garment (its style is PPE). */
  ppe: z.boolean(),
  /** A protective garment with a fault (heldForSafety): back on the market only after a safety check. */
  safety: z.boolean(),
  description: z.string(),
  serial: z.string().nullable(),
  batchNumber: z.string().nullable(),
  quantity: z.number().int(),
  reasonCode: z.string(),
  reason: reason.nullable(),
  reasonNote: z.string().nullable(),
  /** What the customer would like; null: let us decide. */
  wanted: z.enum(ROW_WISHES).nullable(),
  currency: z.string().nullable(),
  /** As invoiced (what a credit starts from). */
  unitPrice: money.price(z.string().nullable()),
  discountPct: money.price(z.string().nullable()),
  receivedQuantity: z.number().int(),
  receivedAt: instant().nullable(),
  receiptId: id().nullable(),
  /** What the received pieces are worth, net, minor units. */
  receivedValue: money.price(z.number().int().nullable()),
  grade: grade.nullable(),
  cause: cause.nullable(),
  conditionNote: z.string().nullable(),
  inspectedAt: instant().nullable(),
  inspectedById: id().nullable(),
  photos: z.number().int(),
  suggestedOutcome: outcome.nullable(),
  /** Why the goods may not go back into stock as new (null: they may). */
  restockHeld: z.string().nullable(),
  disposition: disposition.nullable(),
  goodsOutcome: outcome.nullable(),
  decidedAt: instant().nullable(),
  decidedById: id().nullable(),
  creditAmount: money.price(z.number().int().nullable()),
  followUp: z.enum(RETURN_FOLLOW_UPS).nullable(),
  /** "A credit; goods are held in quarantine at A1-QUA; a credit note to make (Finance)" — no amount. */
  effect: z.string().nullable(),
  effectWithAmount: money.price(z.string().nullable()),
  stock: z.array(output({ moveId: id(), locationId: id().nullable(), locationCode: z.string().nullable(), quantity: z.string() })),
  replacementLineId: id().nullable(),
  version: z.number().int(),
  /** SOLD names what was sold; FREE is a row in the customer's own words. */
  kind: z.enum(RETURN_LINE_KINDS),
  /** No product is known: whether the office said it is a protective garment (null: nobody said; it is treated as one). */
  protective: z.boolean().nullable(),
  /** No product is known and nobody said: which garment is it, or at least is it a protective one? */
  asksWhich: z.boolean(),
  /** A fault was named: back into stock only with a reason. */
  restockAsksWhy: z.boolean(),
  /** Why it went back into stock all the same. */
  outcomeReason: z.string().nullable(),
})

export const returnView = output({
  id: id(),
  number: z.string(),
  /** The customer's own number ("#4"): what stands on the parcel. */
  customerNumber: z.string().nullable(),
  companyId: id(),
  company: ref.nullable(),
  siteId: id(),
  site: ref.nullable(),
  partyId: id(),
  party: party.nullable(),
  contactId: id().nullable(),
  customerRef: z.string().nullable(),
  salesOrder: orderRef.nullable(),
  status,
  statusWords: z.string(),
  requestedAt: instant(),
  authorisedAt: instant().nullable(),
  authorisedById: id().nullable(),
  goodsDueBy: z.string().nullable(),
  late: z.boolean(),
  receivedAt: instant().nullable(),
  inspectedAt: instant().nullable(),
  closedAt: instant().nullable(),
  statusReason: z.string().nullable(),
  /** B-W2b-F13b (wave 23): how the request reached us, what the customer would like and their words (set when made). */
  channel: z.enum(['OFFICE', 'PORTAL', 'LINK']),
  // B-W2b-363: REMAKE too (a remake asked through the portal or a claim link, or marked by the office).
  outcomeWanted: z.enum(RECORDED_OUTCOMES_WANTED).nullable(),
  customerNote: z.string().nullable(),
  ownerId: id().nullable(),
  internalNote: z.string().nullable(),
  replacementOrder: output({ id: id(), number: z.string(), status: z.string() }).nullable(),
  currency: z.string().nullable(),
  creditTotal: money.price(z.number().int()),
  lines: z.array(lineView),
  receipts: z.array(
    output({
      id: id(),
      receivedAt: instant(),
      parcels: z.number().int(),
      parcelCondition: parcel,
      carrierName: z.string().nullable(),
      trackingNumber: z.string().nullable(),
      customerDdtNumber: z.string().nullable(),
      customerDdtDate: z.string().nullable(),
      note: z.string().nullable(),
      photos: z.number().int(),
      lineIds: z.array(id()),
      createdById: id().nullable(),
    }),
  ),
  /** The return DDTs of goods sent back unchanged (shipping's DDTs for other reasons). */
  ddts: output({ live: z.array(output({ id: id(), number: z.string(), lineIds: z.array(id()) })), cancelled: z.array(output({ id: id(), number: z.string(), lineIds: z.array(id()) })) }),
  /** SAL-362: each step with its date. */
  tracking: z.array(output({ step: z.enum(TRACKING_STEPS), state: z.enum(STEP_STATES), at: z.string().nullable(), words: z.string() })),
  actions: z.array(output({ action: z.enum(RETURN_ACTIONS), allowed: z.boolean(), held: z.string().nullable() })),
  /** B-W2b-16: what a close would leave behind (never a refusal): the close dialog says it before the click. */
  closeWarnings: z.array(output({ code: z.enum(CLOSE_WARNING_CODES), path: z.string(), lineIds: z.array(id()), seqs: z.array(z.number().int()), message: z.string() })),
  stillRuns: z.array(z.enum(RETURN_RUNS)),
  policy: policyView.extend({ freightPaidByNow: z.enum(['CUSTOMER', 'COMPANY', 'DIFFERS']).nullable() }),
  stockOutcomes: z.array(outcome),
  version: z.number().int(),
  createdAt: instant(),
  updatedAt: instant(),
})

const recordAnswer = output({ return: returnView })
const registerEntry = output({ lineId: id(), seq: z.number().int(), entryId: id().nullable(), reference: z.string().nullable(), opened: z.boolean(), words: z.string() })

// ---- the list -----------------------------------------------------------------------------------------------------

export const listContract = defineContract({
  querystring: input({
    view: z.enum(RETURN_LIST_VIEWS).optional(),
    status: z.string().max(120).optional(),
    partyId: id().optional(),
    salesOrderId: id().optional(),
    siteId: id().optional(),
    owner: z.string().max(40).optional(),
    q: z.string().max(80).optional(),
    f: filterTerm(), // N33: the filter bar
  }),
  response: {
    200: output({
      returns: z.array(
        output({
          id: id(),
          number: z.string(),
          companyId: id(),
          siteId: id(),
          site: output({ id: id(), code: z.string() }).nullable(),
          partyId: id(),
          party: party.nullable(),
          customerRef: z.string().nullable(),
          salesOrder: orderRef.nullable(),
          invoiceNumbers: z.array(z.string()),
          units: z.number().int(),
          receivedUnits: z.number().int(),
          reasonCodes: z.array(z.string()),
          reason: output({ code: z.string(), labelIt: z.string(), labelEn: z.string() }).nullable(),
          status,
          statusWords: z.string(),
          dispositions: z.array(disposition),
          receivedAt: instant().nullable(),
          goodsDueBy: z.string().nullable(),
          late: z.boolean(),
          currency: z.string().nullable(),
          creditTotal: money.price(z.number().int()),
          replacementOrder: orderRef.nullable(),
          ownerId: id().nullable(),
          requestedAt: instant(),
          updatedAt: instant(),
        }),
      ),
      truncated: z.boolean(),
    }),
  },
})

export const countsContract = defineContract({
  // B-TH-201: one customer's tiles (the list's `?party=` on Sales › Returns).
  querystring: input({ partyId: id().optional(), f: filterTerm() }),
  // s4 (N28): + asked, the customer's own requests (portal or claim link) waiting for the office's yes.
  response: { 200: output({ counts: output({ waiting: z.number().int(), late: z.number().int(), toInspect: z.number().int(), toDecide: z.number().int(), replacement: z.number().int(), open: z.number().int(), asked: z.number().int() }), asOf: instant() }) },
})

export const getContract = defineContract({ params: returnParams, response: { 200: recordAnswer } })

// ---- the policy ---------------------------------------------------------------------------------------------------

const policyRow = policyView.extend({ id: id(), companyId: id().nullable(), version: z.number().int(), updatedAt: instant() })

export const getPolicyContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: { 200: output({ policy: output({ tenant: policyRow.nullable(), company: policyRow.nullable(), inForce: policyView, followsTenant: z.boolean(), canManage: z.boolean() }) }) },
})

export const savePolicyContract = defineContract({
  body: input({
    companyId: id().optional(),
    version: version.optional(),
    windowDays: z.number().int().min(1).max(RETURN_LIMITS.days).nullable(),
    goodsDueDays: z.number().int().min(1).max(RETURN_LIMITS.days).nullable(),
    freightPaidBy: freight.nullable(),
    restockingFeePct: z.string().max(12).nullable(),
    conditions: text(RETURN_LIMITS.conditions).nullable(),
  }),
  response: { 200: output({ policy: policyRow }) },
})

// ---- what may come back -------------------------------------------------------------------------------------------

export const returnableContract = defineContract({
  querystring: input({ companyId: id(), partyId: id(), salesOrderId: id().optional(), invoiceId: id().optional(), /* B-OS-005: one shipment's lines */ shipmentId: id().optional() }),
  response: {
    200: output({
      lines: z.array(
        output({
          kind: z.enum(['INVOICED', 'SHIPPED']),
          invoiceLineId: id().nullable(),
          salesOrderLineId: id().nullable(),
          size: z.string().nullable(),
          description: z.string(),
          order: output({ id: id(), number: z.string(), lineSeq: z.number().int() }).nullable(),
          invoice: output({ id: id(), number: z.string().nullable(), issueDate: z.string().nullable(), lineSeq: z.number().int() }).nullable(),
          style: ref.nullable(),
          colourway: ref.nullable(),
          ppe: z.boolean(),
          sold: z.number().int(),
          taken: z.number().int(),
          shippedLeft: z.number().int().nullable(),
          left: z.number().int(),
          currency: z.string(),
          unitPrice: money.price(z.string().nullable()),
          discountPct: money.price(z.string().nullable()),
          pieceValue: money.price(z.number().int().nullable()),
          deliveredOn: z.string().nullable(),
          batchNumbers: z.array(z.string()),
          siteId: id().nullable(),
          warning: z.string().nullable(),
        }),
      ),
      policy: policyView,
    }),
  },
})

// ---- make and change ----------------------------------------------------------------------------------------------

const newLine = input({
  invoiceLineId: id().nullish(),
  salesOrderLineId: id().nullish(),
  size: z.string().trim().max(10).nullish(),
  quantity: z.number().int().min(1).max(100_000),
  reasonCode: z.string().min(1).max(40),
  reasonNote: text(RETURN_LIMITS.reasonNote).nullish(),
  serial: text(RETURN_LIMITS.serial).nullish(),
  batchNumber: text(RETURN_LIMITS.batchNumber).nullish(),
  description: text(RETURN_LIMITS.description).nullish(),
  /** s4 (N29): SOLD (default) names what was sold; FREE is a row in the customer's words (`description`), nothing sold named. */
  kind: z.enum(RETURN_LINE_KINDS).optional(),
  /** s4 (N29): what the customer would like for this row (NOTICE_ONLY: no goods back); null: let us decide. */
  wish: z.enum(ROW_WISHES).nullish(),
})

const createBody = input({
  companyId: id(),
  partyId: id(),
  siteId: id().nullish(),
  contactId: id().nullish(),
  customerRef: text(RETURN_LIMITS.customerRef).nullish(),
  salesOrderId: id().nullish(),
  ownerId: id().nullish(),
  internalNote: text(RETURN_LIMITS.internalNote).nullish(),
  goodsDueBy: businessDate().nullish(),
  /** The parcel lies here already: the customer is not asked to send anything. */
  goodsHere: z.boolean().optional(),
  lines: z.array(newLine).max(RETURN_LIMITS.lines),
})

export const previewContract = defineContract({
  body: createBody,
  response: {
    200: output({
      ok: z.boolean(),
      problems: z.array(issue),
      warnings: z.array(issue),
      goodsDueBy: z.string().nullable(),
      siteId: id().nullable(),
      salesOrderId: id().nullable(),
      // s4 (N29): the rows in the body's order, a FREE row with its words (nothing sold named; `left` = its pieces: nothing caps it).
      lines: z.array(output({ kind: z.enum(RETURN_LINE_KINDS), invoiceLineId: id().nullable(), salesOrderLineId: id().nullable(), size: z.string().nullable(), quantity: z.number().int(), left: z.number().int(), description: z.string(), batchNumber: z.string().nullable(), ppe: z.boolean(), wish: z.enum(ROW_WISHES).nullable() })),
    }),
  },
})

export const createContract = defineContract({
  body: createBody,
  response: { 201: output({ return: returnView, warnings: z.array(issue), registerEntries: z.array(registerEntry) }) },
})

export const headerContract = defineContract({
  params: returnParams,
  body: input({
    version,
    customerRef: text(RETURN_LIMITS.customerRef).nullish(),
    contactId: id().nullish(),
    ownerId: id().nullish(),
    internalNote: text(RETURN_LIMITS.internalNote).nullish(),
    goodsDueBy: businessDate().nullish(),
  }),
  response: { 200: recordAnswer },
})

export const addLinesContract = defineContract({
  params: returnParams,
  body: input({ version, lines: z.array(newLine).min(1).max(RETURN_LIMITS.lines) }),
  response: { 201: output({ return: returnView, lineIds: z.array(id()) }) },
})

const lineParams = input({ returnId: id(), lineId: id() })

export const changeLineContract = defineContract({
  params: lineParams,
  body: input({
    version,
    quantity: z.number().int().min(1).max(100_000).optional(),
    reasonCode: z.string().min(1).max(40).optional(),
    reasonNote: text(RETURN_LIMITS.reasonNote).nullish(),
    serial: text(RETURN_LIMITS.serial).nullish(),
    batchNumber: text(RETURN_LIMITS.batchNumber).nullish(),
    description: text(RETURN_LIMITS.description).optional(),
    /** s4 (N29): the customer's wish for the row (null: let us decide). */
    wish: z.enum(ROW_WISHES).nullish(),
  }),
  response: { 200: recordAnswer },
})

/** s4 (N28): DELETE takes the line OUT (never deleted: it can be put back), with why (optional, at most 500). */
export const removeLineContract = defineContract({
  params: lineParams,
  querystring: input({ version: z.coerce.number().int().min(1), reason: z.string().max(1000).optional() }),
  response: { 200: recordAnswer },
})

const reasonBody = input({ version, reason: text(RETURN_LIMITS.statusReason) })
export const cancelContract = defineContract({ params: returnParams, body: reasonBody, response: { 200: recordAnswer } })
export const closeContract = defineContract({ params: returnParams, body: reasonBody, response: { 200: output({ return: returnView, warnings: z.array(issue) }) } })

// ---- the dock -----------------------------------------------------------------------------------------------------

const place = output({ id: id(), code: z.string(), name: z.string() })

export const dockView = output({
  id: id(),
  number: z.string(),
  customerNumber: z.string().nullable(),
  siteId: id(),
  site: ref.nullable(),
  customerRef: z.string().nullable(),
  status,
  goodsDueBy: z.string().nullable(),
  receivedAt: instant().nullable(),
  lines: z.array(
    output({
      id: id(),
      seq: z.number().int(),
      description: z.string(),
      style: output({ code: z.string(), name: z.string() }).nullable(),
      colourway: output({ code: z.string(), name: z.string() }).nullable(),
      size: z.string().nullable(),
      serial: z.string().nullable(),
      batchNumber: z.string().nullable(),
      ppe: z.boolean(),
      safety: z.boolean(),
      reasonCode: z.string(),
      /** owr-a-gh-floor-data-labels-2: its other languages too (the floor says it in Urdu). */
      reason: output({ labelIt: z.string(), labelEn: z.string(), labelI18n: z.record(z.string(), z.string()) }).nullable(),
      reasonNote: z.string().nullable(),
      quantity: z.number().int(),
      receivedQuantity: z.number().int(),
      expected: z.number().int(),
      /** s4 (review #10): a row whose wish is "Only tell us" expects no goods: the dock's warning if they come (received all the same). */
      noGoodsExpected: output({ en: z.string(), it: z.string() }).nullable(),
      grade: grade.nullable(),
      cause: cause.nullable(),
      conditionNote: z.string().nullable(),
      photos: z.number().int(),
      suggestedOutcome: outcome.nullable(),
      restockHeld: z.string().nullable(),
      disposition: disposition.nullable(),
      goodsOutcome: outcome.nullable(),
      place: z.string().nullable(),
      version: z.number().int(),
      /** False: a free row nobody named yet; it is treated as a protective garment until somebody does. */
      ppeKnown: z.boolean(),
      kind: z.enum(RETURN_LINE_KINDS),
    }),
  ),
  receipts: z.array(output({ id: id(), receivedAt: instant(), parcels: z.number().int(), parcelCondition: parcel, customerDdtNumber: z.string().nullable(), photos: z.number().int() })),
  places: output({ inspection: place.nullable(), quarantine: place.nullable(), finishedGoods: place.nullable() }),
  version: z.number().int(),
})

export const findDockContract = defineContract({ querystring: input({ code: z.string().min(1).max(60) }), response: { 200: output({ return: dockView }) } })
export const getDockContract = defineContract({ params: returnParams, response: { 200: output({ return: dockView }) } })

export const receiveContract = defineContract({
  params: returnParams,
  body: input({
    version,
    parcels: z.number().int().min(1).max(RETURN_LIMITS.parcels),
    parcelCondition: parcel,
    carrierName: text(RETURN_LIMITS.carrierName).nullish(),
    trackingNumber: text(RETURN_LIMITS.trackingNumber).nullish(),
    customerDdtNumber: text(RETURN_LIMITS.ddtNumber).nullish(),
    customerDdtDate: businessDate().nullish(),
    note: text(RETURN_LIMITS.receiptNote).nullish(),
    lines: z.array(input({ lineId: id(), quantity: z.number().int().min(1).max(100_000) })).max(RETURN_LIMITS.lines),
  }),
  response: { 201: output({ return: dockView, receiptId: id() }) },
})

export const gradeContract = defineContract({
  params: returnParams,
  body: input({ version, lines: z.array(input({ lineId: id(), grade, cause: cause.nullish(), conditionNote: text(RETURN_LIMITS.conditionNote).nullish(), /** "No fault found" stands, whatever the note says (asked once). */ noFaultStands: z.boolean().optional() })).min(1).max(RETURN_LIMITS.lines) }),
  response: { 200: output({ return: dockView }) },
})

// ---- the decision -------------------------------------------------------------------------------------------------

const decisionLine = input({
  lineId: id(),
  disposition,
  goodsOutcome: outcome.nullish(),
  /** Minor units: the credit value (price grain). */
  creditAmount: money.price(z.number().int().min(0).nullish()),
  toLocationId: id().nullish(),
  /** B-W2b-346 (SAL-351): SIZE_EXCHANGE: the size the customer gets instead (one of the style's other sizes). */
  exchangeSize: z.string().max(40).nullish(),
  /** "It is ours": which garment, by what stands on its label: its number, item code or barcode. */
  garment: text(120).nullish(),
  /** "It is ours", when only a code was named: does the stock count it already? */
  counted: z.boolean().nullish(),
  /** Why goods with a named fault go back into stock all the same (asked for only then). */
  outcomeReason: text(RETURN_LIMITS.outcomeReason).nullish(),
})

export const previewDecisionsContract = defineContract({
  params: returnParams,
  body: input({ version: version.optional(), lines: z.array(decisionLine).min(1).max(RETURN_LIMITS.lines) }),
  response: {
    200: output({
      ok: z.boolean(),
      problems: z.array(issue),
      lines: z.array(
        output({
          lineId: id(),
          seq: z.number().int(),
          disposition,
          goodsOutcome: outcome,
          creditAmount: money.price(z.number().int()),
          receivedValue: money.price(z.number().int().nullable()),
          currency: z.string().nullable(),
          place: output({ id: id(), code: z.string() }).nullable(),
          garment: output({ code: z.string(), name: z.string(), colour: z.string(), size: z.string(), number: z.string().nullable() }).nullable(),
          /** "It is ours": the way into quarantine (off its shelf, or a piece the stock does not count), or why not; an order, a shipment, a return only for who may see it. */
          ours: output({ way: z.enum(['SHELF', 'NEW']).nullable(), refusal: z.enum(OURS_REFUSALS).nullable(), asksCounted: z.boolean(), from: z.string().nullable(), order: z.string().nullable(), shipment: z.string().nullable(), returnNumber: z.string().nullable(), onShelves: z.number().int() }).nullable(),
          followUp: z.enum(RETURN_FOLLOW_UPS).nullable(),
          effect: z.string(),
          effectWithAmount: money.price(z.string()),
          // s4 (N28; review #15): the agreed amount for what came back (cut in proportion), above the value, and why in words.
          agreedAmount: money.price(z.number().int().nullable()),
          agreedAboveValue: money.price(z.boolean()),
          agreedWords: money.price(z.array(output({ en: z.string(), it: z.string() }))),
          options: z.array(output({ disposition, outcomes: z.array(output({ outcome, held: z.string().nullable() })), defaultCredit: money.price(z.number().int()) })),
          problems: z.array(issue),
          /** The places of the site these goods may go to; none: the site has no such place yet. */
          places: z.array(output({ id: id(), code: z.string(), name: z.string() })),
        }),
      ),
    }),
  },
})

export const decideContract = defineContract({
  params: returnParams,
  body: input({
    version,
    lines: z.array(decisionLine).min(1).max(RETURN_LIMITS.lines),
    periodLockOverride: periodLockOverride.optional(),
  }),
  response: { 200: output({ return: returnView, moves: z.array(output({ lineId: id(), moveId: id(), locationId: id().nullable() })), registerEntries: z.array(registerEntry) }) },
})

export const replacementContract = defineContract({
  params: returnParams,
  body: input({ version, promiseDate: businessDate().nullish(), customerRef: text(RETURN_LIMITS.customerRef).nullish(), internalNote: text(RETURN_LIMITS.internalNote).nullish() }),
  response: { 201: output({ return: returnView, order: orderRef }) },
})

// ---- photos -------------------------------------------------------------------------------------------------------

const photoBody = input({
  originalName: z.string().min(1).max(500),
  /** A picture: the PHOTO kind's types (JPEG, PNG, WebP, HEIC). */
  contentType: z.string().min(1).max(200),
  sizeBytes: z.number().int().min(1),
  sha256: z.string(),
})
const uploadAnswer = { 201: output({ file: fileView, upload: presignedView }) }

export const announceReceiptPhotoContract = defineContract({ params: input({ returnId: id(), receiptId: id() }), body: photoBody, response: uploadAnswer })
export const completeReceiptPhotoContract = defineContract({ params: input({ returnId: id(), receiptId: id(), fileId: id() }), response: { 200: output({ file: fileView }) } })
export const announceLinePhotoContract = defineContract({ params: lineParams, body: photoBody, response: uploadAnswer })
export const completeLinePhotoContract = defineContract({ params: input({ returnId: id(), lineId: id(), fileId: id() }), response: { 200: output({ file: fileView }) } })

// ── s4 (session 4 of the Owner round 2026-12-17, N28-N30; helper C2): the two amounts of a row, the returns grid, the photo order ──
// The imports of this block stay with it (the file is shared by two builders).
import { notMoney } from '@nexus/factory-domain/money/marked'
import { AMOUNT_LIMITS, AMOUNT_MATCHES } from '@nexus/factory-domain/sales/returns/amounts'
import { PICTURES_MAX } from '../../product/images/small-pictures-answer'
import { ORDER_MAX } from '../../../platform/files/order'

const s4Words = output({ en: z.string(), it: z.string() })
const small = output({ url: z.string(), expiresAt: instant() })

/**
 * A row's money cell, both doors (amounts-store AmountCell): its currency, what its asked pieces are worth, the customer's
 * (brand) and the factory's amounts in force, their check (Same?: EQUAL, NOT_EQUAL, AGREED, NONE; the difference = factory −
 * brand), the agreed amount, above the value, when each was given. EVERY field the price grain (check-money-grains rule 1).
 */
export const amountCell = output({
  currency: money.price(z.string().nullable()),
  lineValue: money.price(z.number().int().nullable()),
  brandAmount: money.price(z.number().int().nullable()),
  factoryAmount: money.price(z.number().int().nullable()),
  amountMatch: money.price(z.enum(AMOUNT_MATCHES)),
  amountDiff: money.price(z.number().int().nullable()),
  agreedAmount: money.price(z.number().int().nullable()),
  aboveValue: money.price(z.boolean()),
  brandAt: money.price(instant().nullable()),
  factoryAt: money.price(instant().nullable()),
  /** The customer's door: what the credit notes that are out give back for the row (net), and their numbers. */
  credited: money.price(z.number().int().nullable()).optional(),
  creditNote: money.price(z.string().nullable()).optional(),
})

/** The sums of a case's rows (in the case's currency): the price grain. */
export const amountSums = output({
  currency: money.price(z.string().nullable()),
  lineValue: money.price(z.number().int().nullable()),
  brandTotal: money.price(z.number().int().nullable()),
  factoryTotal: money.price(z.number().int().nullable()),
  agreedTotal: money.price(z.number().int().nullable()),
  rowsNotEqual: money.price(z.number().int()),
})

/** The answer of an amount write, both doors: the row's cell after it and the warnings (never a refusal). */
export const amountAnswer = output({
  lineId: id(),
  money: money.price(amountCell.nullable()),
  changed: z.boolean(),
  warnings: money.price(z.array(output({ code: z.enum(['ABOVE_VALUE', 'REOPENED', 'TAKEN_BACK']), words: s4Words }))),
})

const amountNote = money.price(z.string().trim().max(AMOUNT_LIMITS.note).nullable())
const amountReason = money.price(z.string().trim().max(AMOUNT_LIMITS.reason))

/** PUT /sales/returns/:returnId/lines/:lineId/amount: the factory's amount (null: none). */
export const factoryAmountContract = defineContract({ params: lineParams, body: input({ amount: money.price(z.number().int().min(0).max(AMOUNT_LIMITS.amount).nullable()), note: amountNote }), response: { 200: amountAnswer } })
/** POST …/amount/accept: take the customer's amount as read, with why (3 to 500). */
export const acceptBrandAmountContract = defineContract({ params: lineParams, body: input({ brandAmount: money.price(z.number().int().min(0).max(AMOUNT_LIMITS.amount)), reason: amountReason }), response: { 200: amountAnswer } })
/** POST …/amount/take-back: the factory's accept taken back, with why (3 to 500): the factory then has no amount on the row. */
export const takeBackFactoryContract = defineContract({ params: lineParams, body: input({ reason: amountReason }), response: { 200: amountAnswer } })

/** The office's tabs: ASKED = the customer's own requests (portal or claim link) to authorise, the `asked` tile (design "To authorise"). */
export const RETURNS_GRID_TABS = ['ALL', 'OPEN', 'ASKED', 'NOT_EQUAL', 'CLOSED'] as const
const gridPhoto = output({ id: id(), shared: z.boolean() })
const named = output({ code: z.string(), name: z.string() })

const gridRow = output({
  id: id(),
  seq: z.number().int(),
  kind: z.enum(RETURN_LINE_KINDS),
  item: output({ description: z.string(), order: orderRef.nullable(), invoice: output({ id: id(), number: z.string().nullable() }).nullable(), style: named.nullable(), colourway: named.nullable(), size: z.string().nullable() }),
  pieces: z.number().int(),
  received: z.number().int(),
  reason: output({ code: z.string(), words: s4Words }),
  reasonNote: z.string().nullable(),
  serial: z.string().nullable(),
  /** The customer's wish for the row (null code: "Let us decide"). */
  wish: output({ code: z.enum(ROW_WISHES).nullable(), words: s4Words }),
  state: s4Words,
  decision: output({ disposition, goodsOutcome: outcome.nullable() }).nullable(),
  creditAmount: money.price(z.number().int().nullable()),
  /** The row's live photos in their order (the first is the main one): `shared` = the customer sees it. */
  photos: z.array(gridPhoto),
  /** Only with `removed=1`, on a taken-out row: when, who (`byOffice`: an office person, else one of the customer's) and why. */
  removed: output({ at: instant(), byId: id().nullable(), byOffice: z.boolean(), reason: z.string().nullable() }).nullable(),
  /** Why the row stays on the return now although no goods came and nothing is decided (credited without the goods, or waiting for that yes); null: nothing holds it. */
  stays: s4Words.nullable(),
  money: money.price(amountCell.nullable()),
  version: z.number().int(),
})

const gridCase = output({
  id: id(),
  number: z.string(),
  customerRef: z.string().nullable(),
  party,
  site: output({ id: id(), code: z.string() }).nullable(),
  status,
  /** From the status and the lines' progress only, never from the amounts (review #14). */
  statusWords: z.string(),
  channel: z.string(),
  /** The customer's wish for the whole request and their words (the office's new place to read them). */
  wish: output({ code: z.enum(RECORDED_OUTCOMES_WANTED), words: s4Words }).nullable(),
  customerNote: z.string().nullable(),
  ownerId: id().nullable(),
  salesOrder: orderRef.nullable(),
  goodsDueBy: z.string().nullable(),
  late: z.boolean(),
  requestedAt: instant(),
  updatedAt: instant(),
  version: z.number().int(),
  /** Quality complaints of the return, only with quality.complaints.view over them (review #18); null without the right. */
  complaints: z.array(output({ id: id(), number: z.string(), status: z.string() })).nullable(),
  photos: z.array(gridPhoto),
  /** The case's picture: its own first photo, else its first row's. */
  mainPhotoId: id().nullable(),
  rows: z.array(gridRow),
  rowsTakenOut: z.number().int(),
  sums: money.price(amountSums.nullable()),
})

/** GET /sales/returns/grid: one row per return line under its case (returns/grid.ts). */
export const gridContract = defineContract({
  querystring: input({ tab: z.enum(RETURNS_GRID_TABS).optional(), q: z.string().trim().max(80).optional(), partyId: id().optional(), removed: z.enum(['0', '1']).optional(), f: filterTerm() }),
  response: {
    200: output({
      tab: z.enum(RETURNS_GRID_TABS),
      tabs: z.array(output({ tab: z.enum(['ALL', 'OPEN', 'ASKED', 'CLOSED']), count: z.number().int() })),
      /** The cases whose amounts differ (a row NOT_EQUAL): the price grain. */
      notEqualCount: money.price(z.number().int()),
      cases: z.array(gridCase),
      truncated: z.boolean(),
      seesPrices: notMoney(z.boolean()),
      asOf: instant(),
    }),
  },
})

/** POST /sales/returns/pictures: the small pictures of the photos and of the rows' products of some returns. */
export const picturesContract = defineContract({
  body: input({ returnIds: z.array(id()).min(1).max(PICTURES_MAX) }),
  response: { 200: output({ photos: z.array(output({ id: id(), contentType: z.string(), small: small.nullable() })), products: z.array(output({ lineId: id(), small: small.nullable() })), asOf: instant() }) },
})

/**
 * The photos of one row (or of the whole return) as the photos window lists them, both doors: the live ones in their order, then the ones
 * taken out. `held`: why it may not be taken out (a live one) or put back (a taken-out one) now; null: it may.
 */
export const photoList = output({
  photos: z.array(
    output({
      id: id(),
      name: z.string(),
      contentType: z.string(),
      sizeBytes: z.number().int(),
      shared: z.boolean(),
      small: small.nullable(),
      /** By whom: the customer's person or an office person by name; on the portal the factory is never a name. */
      removed: output({ at: instant(), by: output({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string() }) }).nullable(),
      held: s4Words.nullable(),
      /** The office: whose photo, who, and when it came (a worker's name never). The portal says none. */
      from: output({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string(), at: instant(), /** Ours, added before the goods came: no word of our dock. */ beforeGoods: z.boolean() }).optional(),
    }),
  ),
})
/** GET /sales/returns/:returnId/photos?lineId= */
export const photoListContract = defineContract({ params: input({ returnId: id() }), querystring: input({ lineId: id().optional() }), response: { 200: photoList } })

/** PUT /sales/returns/:returnId/lines/:lineId/photos/order: the row's photos in a new order (the first is the main one). */
export const linePhotoOrderContract = defineContract({ params: lineParams, body: input({ ids: z.array(id()).min(1).max(ORDER_MAX) }), response: { 200: output({ photos: z.array(output({ id: id() })), unchanged: z.boolean() }) } })
// ── end s4 (helper C2) ──

// ---- s4 (N28, N29; C1): a taken-out line put back, a free row linked to what was sold ------------------------------------

export const putBackLineContract = defineContract({ params: input({ returnId: id(), lineId: id() }), body: input({ version }), response: { 200: recordAnswer } })

/** A FREE row linked to a delivered line: an invoice line, or an order line and size that shipped; why (optional). */
export const linkLineContract = defineContract({
  params: input({ returnId: id(), lineId: id() }),
  body: input({
    version,
    invoiceLineId: id().nullish(),
    salesOrderLineId: id().nullish(),
    size: z.string().trim().max(10).nullish(),
    reason: z.string().max(1000).nullish(),
  }),
  response: { 200: recordAnswer },
})

/** Is a free row a protective garment? Yes, no, or null: the answer taken back. */
export const protectiveContract = defineContract({
  params: input({ returnId: id(), lineId: id() }),
  body: input({ version, protective: z.boolean().nullable(), reason: text(500).nullish() }),
  response: { 200: output({ return: returnView, registerEntries: z.array(registerEntry) }) },
})
