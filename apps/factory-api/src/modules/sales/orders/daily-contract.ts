import { z } from 'zod'
import { askAcceptanceState } from './walk-gaps-contract' // owr-s2-9 G2
import { bothWords, amountMinor, businessDate, defineContract, id, input, instant, output, overrideField, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { PARTY_TAX_MODES } from '@nexus/factory-domain/parties/tax'
import { LINE_CHANGES } from '@nexus/factory-domain/sales/amendments/amendments'
// B-SA-042: what happens to extra pieces already cut.
import { EXTRA_OUTCOMES, WORK_ORDER_CHANGE_KINDS } from '@nexus/factory-domain/order-apply/rules'
// B-OP-013: the previews' plan of the work orders.
import { APPLY_ROUTES } from '@nexus/factory-domain/order-apply/plan'
import { OUTCOME_NEEDS } from '@nexus/factory-domain/sales/change-requests/apply-plan' // owr-s1-s7-2
import { IMPACT_CODES } from '@nexus/factory-domain/sales/orders/daily'
import { MAX_REASON, SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { MILESTONE_KINDS, MILESTONE_STATUSES } from '@nexus/factory-domain/sales/orders/schedule'
// B-OM-004 (order money tab): the plan read's hand acts and undo verdicts.
import { ACCEPT_SHORT_WHYS, MONEY_PLAN_ACTS, MONEY_PLAN_REFUSALS, UNDO_HELD } from '@nexus/factory-domain/sales/orders/money-plan'
import { DEPOSIT_KINDS, MAX_QUOTE_LINES, MAX_SIZE_QUANTITY, MAX_TEXT } from '@nexus/factory-domain/sales/quotes/quotes'
import { orderView } from './contract'
import { LINE_ASK_LIMITS } from '@nexus/factory-domain/sales/change-requests/line-fields' // s2-lines-tabs
import { lineShipToInput } from '../portal-ordering/grid-schemas' // s2-lines-tabs
// B-OP-012: what the office change's work orders did in its command, and what waits.
import { followedView } from '../../production/work-order-changes/contract'
// B-W2b-374: the options of a typed line.
import { picksBody } from '@nexus/factory-domain/sales/configurator/contracts'
// B-W2b-303: the season and the priority of a typed order.
import { ORDERS_DEPTH_LIMITS, SALES_ORDER_PRIORITY_LEVELS } from '@nexus/factory-domain/sales/orders-depth/rules'

/**
 * The contracts of an order every day (B-W2a-30; SAL-202, SAL-209, SAL-210, SAL-211, SAL-216, SAL-217): manual entry and
 * its preview, amendments (preview, apply, the Changes tab), close and reopen lines, the cancel's impact check, the
 * payment schedule. Prices are money.price, costs money.cost (dropped for a caller without the grain; a body that sends
 * one without it is refused). Every write sends the order's `version` (COL-078).
 */

const version = z.number().int().min(1)
const reason = z.string().trim().min(1).max(MAX_REASON)
const text = (max: number) => z.string().trim().max(max)
const pct = z.string().trim().max(12)
const orderParams = input({ orderId: id() })
const issue = output({ path: z.string(), message: z.string(), words: bothWords().optional() })

const sizeInput = input({
  size: z.string().trim().min(1).max(10),
  quantity: z.number().int().min(0).max(MAX_SIZE_QUANTITY),
  /** The size's own unit price when it differs from the line's; null: the line's. */
  unitPrice: money.price(unitPrice().nullish()),
})

const newLineInput = input({
  styleId: id(),
  colourwayId: id(),
  /** owr-s2-ov2b (BLOCKS A13): none or some of its sizes when `pieces` says the line's count (the rest follow); else at least one piece. */
  sizes: z.array(sizeInput).max(50),
  /** owr-s2-ov2b (BLOCKS A11, A13 "Sizes to follow"): the line's pieces when not every size is known yet (SIZES_TO_FOLLOW, with a reason). */
  pieces: z.number().int().min(1).max(MAX_SIZE_QUANTITY).nullish(),
  /** On the order's basis; none: the customer's list price. */
  unitPrice: money.price(unitPrice().nullish()),
  /** A discount off the list price, percent (never with a unit price). B-CP-012 (the money wall, review A8): a percent of
   * the price is a price: money.price, so the grain filter refuses it from a caller without the price grain. */
  discountPct: money.price(pct.nullish()),
  description: text(MAX_TEXT.description).nullish(),
  note: text(MAX_TEXT.note).nullish(),
  /** B-W2b-374 (XF3:02): the options chosen when the line is typed (their surcharges join the line's price). */
  options: picksBody().optional(),
})

// ---- manual entry --------------------------------------------------------------------------------------------------------

const manualBody = input({
  companyId: id(),
  partyId: id(),
  contactId: id().nullish(),
  customerRef: text(MAX_TEXT.customerRef).nullish(),
  requestedDate: businessDate().nullish(),
  promiseDate: businessDate().nullish(),
  /** Library terms; null: none; left out: the customer's. */
  paymentTermsId: id().nullish(),
  /** Percent of the gross total asked as a deposit; null: none; left out: the customer's default. */
  depositPct: pct.nullish(),
  depositKind: z.enum(DEPOSIT_KINDS).nullish(),
  billToAddressId: id().nullish(),
  shipToAddressId: id().nullish(),
  language: z.enum(['it', 'en']).optional(),
  internalNote: text(MAX_TEXT.internalNote).nullish(),
  // B-W2b-303 (SAL-277, SAL-207): an open season of the company; the priority and its urgent reason.
  seasonId: id().nullish(),
  priorityLevel: z.enum(SALES_ORDER_PRIORITY_LEVELS).optional(),
  urgentReason: z.string().max(ORDERS_DEPTH_LIMITS.urgentReason + 10).nullish(),
  lines: z.array(newLineInput).min(1).max(MAX_QUOTE_LINES),
  // owr-s4-ov4a (BLOCKS A21; the override kit): "Accept small run" — a BLOCK minimum passed with a reason.
  override: overrideField().optional(),
})

export const nextOrderNumberContract = defineContract({
  querystring: input({ companyId: id() }),
  response: { 200: output({ number: z.string().nullable() }) },
})

const previewLine = output({
  seq: z.number().int(),
  styleId: id(),
  colourwayId: id(),
  styleRevisionId: id().nullable(),
  description: z.string().nullable(),
  quantity: z.number().int(),
  sizes: z.array(output({ size: z.string(), quantity: z.number().int(), unitPrice: money.price(z.string().nullable()) })),
  unitPrice: money.price(z.string()),
  netAmount: money.price(z.number().int()),
  vatAmount: money.price(z.number().int()),
  vatRatePct: z.string().nullable(),
  vatNature: z.string().nullable(),
  costAmount: money.cost(z.number().int().nullable()),
  /** B-W2b-374: what the line's options add a piece (net; already in its unit price); null: none. */
  optionsAdd: money.price(z.string().nullable()),
})

export const previewManualContract = defineContract({
  body: manualBody,
  response: {
    200: output({
      ok: z.boolean(),
      /** The number it will get (the company's SALES_ORDER series); null without one. */
      number: z.string().nullable(),
      problems: z.array(issue),
      order: output({
        currency: z.string(),
        /** Null: the customer has no tax details yet; VAT is added later. */
        taxMode: z.enum(PARTY_TAX_MODES).nullable(),
        priceBasis: notMoney(z.enum(['NET', 'GROSS'])),
        language: z.string(),
        contactId: id().nullable(),
        paymentTermsId: id().nullable(),
        paymentTerms: z.string().nullable(),
        depositPct: z.string().nullable(),
        depositAmount: money.price(z.number().int().nullable()),
        netAmount: money.price(z.number().int()),
        vatAmount: money.price(z.number().int()),
        grossAmount: money.price(z.number().int()),
        costAmount: money.cost(z.number().int().nullable()),
        lines: z.array(previewLine),
        /** The payment schedule it would get (a deposit's due day comes with its request). */
        schedule: z.array(output({ seq: z.number().int(), kind: z.enum(MILESTONE_KINDS), sharePct: z.string().nullable(), amount: money.price(z.number().int()), dueDate: z.string().nullable() })),
      }).nullable(),
    }),
  },
})

export const createManualContract = defineContract({ body: manualBody, response: { 201: output({ order: orderView }) } })

// ---- amendments --------------------------------------------------------------------------------------------------------------

const amendLine = input({
  /** An existing line; none: a new line (styleId and colourwayId then). */
  id: id().optional(),
  styleId: id().optional(),
  colourwayId: id().optional(),
  /** The whole size grid as it should be (a size at 0 leaves it out); none: unchanged. */
  sizes: z.array(sizeInput).max(50).optional(),
  unitPrice: money.price(unitPrice().nullish()),
  description: text(MAX_TEXT.description).nullish(),
  note: text(MAX_TEXT.note).nullish(),
  /** B-W2b-374 (XF3:02): a NEW line's options (an existing line's change in its Options dialog). */
  options: picksBody().optional(),
})

/** s2-lines-tabs: what an amendment or a priced change writes on lines as a whole (see amendFields.lineDetails). */
export const lineDetailsField = z
  .array(input({ lineId: id().optional(), newLine: z.number().int().min(0).max(MAX_QUOTE_LINES).optional(), customerNote: z.string().max(LINE_ASK_LIMITS.note).nullable().optional(), materialText: z.string().max(LINE_ASK_LIMITS.material).nullable().optional(), shipToAddressId: id().nullable().optional(), shipTo: lineShipToInput.nullable().optional() }))
  .max(MAX_QUOTE_LINES)
  .optional()

const amendFields = {
  reason: z.string().trim().max(MAX_REASON).optional(),
  customerRef: text(MAX_TEXT.customerRef).nullish(),
  requestedDate: businessDate().nullish(),
  /**
   * Every line the order keeps (R6: a line left out is taken out — closed, never deleted; Reopen lines puts it back). B-OL-020 (order lines plan D7): left out — every goods line as it is,
   * so the Overview's windows send the order's field alone: `{ version, customerRef }`, `{ version, shipToAddressId }`.
   */
  lines: z.array(amendLine).min(1).max(MAX_QUOTE_LINES).optional(),
  /** B-OL-005 (order lines plan D3): ask the customer to accept the new order again; left out: only when the total goes up. */
  askCustomer: z.boolean().optional(),
  /** B-SA-042 (R1): what happens to pieces already cut beyond the new figures; required when the change leaves some. */
  extraOutcome: z.enum(EXTRA_OUTCOMES).nullish(),
  /** B-OP-015: a new delivery address, an ACTIVE one of the order's customer (GET /parties/:partyId); none: unchanged. */
  shipToAddressId: id().nullish(),
  /** owr-ov-b2 (BLOCKS B45; the override kit): "Change anyway" — the freeze rules' locks for good (FROZEN) passed with a reason. */
  override: overrideField().optional(),
  /**
   * s2-lines-tabs (session 2 PR 3, plan item 8): the customer's note, the material in words and the own delivery address of lines — a line by
   * its id, or a new line of `lines` by its place there (`newLine`). An absent key is unchanged; null clears it (the address: as the order).
   * Alone, or with only a new order address, no amendment is written. A line the customer's ask waits on: 409 override/LINE_HAS_OPEN_ASK.
   */
  lineDetails: lineDetailsField,
}

// B-SA-042 (R1, Round 4): the extra pieces an amendment would leave (cut beyond the new figures), shown before Apply.
const words = output({ it: z.string(), en: z.string() })
export const extraPiecesView = output({
  extra: z.array(output({ workOrderSizeId: id(), salesOrderLineId: id(), size: z.string(), count: z.number().int(), words })),
  /** Apply stays held until their outcome is chosen. */
  needsOutcome: z.boolean(),
  words: words.nullable(),
})

// ── B-OP-013 (order page plan N2, D1 + D3; 13-backend §1.3): what each work order will do, said before the change is applied ──
/**
 * One work order (or a new DRAFT) of a preview's plan: its cells from → to with what is cut (never below it), whether the change
 * follows in the same click (`appliesNow`) or waits and why (`held`), and whether its traveller is reprinted once applied. A work
 * order the reader does not reach with workorders.view: no id, no number, no status (words that name none).
 */
export const workOrderPlanView = output({
  kind: z.enum(WORK_ORDER_CHANGE_KINDS),
  workOrderId: id().nullable(),
  number: z.string().nullable(),
  status: z.string().nullable(),
  route: z.enum(APPLY_ROUTES).nullable(),
  cells: z.array(output({ lineId: id(), size: z.string(), from: z.number().int(), to: z.number().int(), cut: z.number().int() })),
  /** Pieces already cut beyond the new figures (a count). */
  extra: z.number().int(),
  appliesNow: z.boolean(),
  held: words.nullable(),
  reprint: z.boolean(),
})

/** A preview's work orders: the extra pieces (as before) and the plan of each work order. */
export const workOrderPreviewView = extraPiecesView.extend({
  /**
   * owr-s1-s7-2 (no-stops S7): the three outcomes for this reader, in the window's order, each offered as acting only where it acts
   * (factory-domain outcomeOptionsOf: held with `needsWords`, never hidden); none when nothing is cut beyond the new figures.
   */
  outcomes: z.array(output({ outcome: z.enum(EXTRA_OUTCOMES), words, needs: z.enum(OUTCOME_NEEDS).nullable(), needsWords: words.nullable(), mayChoose: z.boolean() })),
  plan: z.array(workOrderPlanView),
})
// ── end B-OP-013 ──

export const diffView = output({
  lines: z.array(
    output({
      change: z.enum(LINE_CHANGES),
      lineId: id(),
      seq: z.number().int(),
      styleId: id(),
      colourwayId: id(),
      piecesBefore: z.number().int(),
      piecesAfter: z.number().int(),
      sizes: z.array(output({ size: z.string(), before: z.number().int(), after: z.number().int() })),
      /** Its unit price changed (the prices themselves are in `prices`, with the price grain). */
      priceChanged: notMoney(z.boolean()),
      textChanged: z.boolean(),
      /** B-OP-014: a line left out while work orders make it — closed short (it stays on the order, nothing more made of it). */
      closedShort: z.boolean(),
      /** B-OP-014: a line closed short before and open again (a put-back of the change that closed it). */
      reopened: z.boolean(),
    }),
  ),
  header: z.array(output({ field: z.enum(['customerRef', 'requestedDate']), before: z.string().nullable(), after: z.string().nullable() })),
  /** Per line: its unit price old → new (when it changed) and its net old → new. */
  prices: money.price(z.array(output({ lineId: id(), unitPrice: money.price(output({ before: z.string().nullable(), after: z.string().nullable() }).nullable()), netBefore: z.number().int(), netAfter: z.number().int() }))),
  netAmountBefore: money.price(z.number().int()),
  netAmountAfter: money.price(z.number().int()),
  grossAmountBefore: money.price(z.number().int()),
  grossAmountAfter: money.price(z.number().int()),
  /**
   * The net total changed (never which way). B-OL-005 (order lines plan D3): whether the customer is asked is the office's choice
   * — the preview's `amountChanges` / `totalUp` give the tick its default; the amendment's `reacceptance` says what was chosen.
   */
  reacceptanceNeeded: z.boolean(),
})

const amendmentView = output({
  id: id(),
  revision: z.number().int(),
  /** Null: a person typed it, the change is about money, and this person reads no such words (`reasonHeld`). */
  reason: z.string().nullable(),
  reasonHeld: z.boolean(),
  createdAt: instant(),
  createdById: id().nullable(),
  createdBy: z.string().nullable(),
  /** NEEDED: the customer must accept the order again (B-OL-005: the office asked it; the re-acceptance link, SAL-190). */
  reacceptance: z.enum(['NEEDED', 'NOT_NEEDED']),
  diff: diffView,
  /** The order before and after, frozen: header and lines with sizes and prices (never a cost). */
  before: money.price(z.record(z.string(), z.unknown())),
  after: money.price(z.record(z.string(), z.unknown())),
})

export const previewAmendmentContract = defineContract({
  params: orderParams,
  body: input({ version: version.optional(), ...amendFields }),
  response: {
    200: output({
      ok: z.boolean(),
      /** owr-ov-b2 (BLOCKS B45): every refused change is locked for good and this reader may change it anyway (Save asks why). */
      frozenPassable: z.boolean().optional(),
      revision: z.number().int(),
      version: z.number().int(),
      problems: z.array(issue),
      diff: diffView.nullable(),
      /* B-SA-042, B-OP-013 */ workOrders: workOrderPreviewView.nullable(),
      /** B-OP-015: the new delivery address asked; `amendment` false: only the address changes (no amendment is written). */
      shipTo: output({ addressId: id(), amendment: z.boolean() }).nullable(),
      // ── B-OL-005 (order lines plan D3; 18 F10): what the Review window's one tick "Ask the customer to accept" starts from ──
      /** The amount changes (the net, or a fee charged): for every writer, never which way. */
      amountChanges: notMoney(z.boolean()),
      /** What the customer pays goes up (a higher net, or a fee): only with the price grain (Sales never learns the direction). */
      totalUp: money.price(z.boolean()),
    }),
  },
})

export const applyAmendmentContract = defineContract({
  params: orderParams,
  // B-OL-004 (order lines plan D2): the reason is optional, as on the preview (none: the server stores the automatic words).
  body: input({ version, ...amendFields }),
  // B-OP-015: `amendment` null when only the delivery address changed (it moved alone).
  response: { 201: output({ order: orderView, amendment: amendmentView.nullable(), /* B-OP-012 */ workOrders: followedView }) },
})

export const listAmendmentsContract = defineContract({
  params: orderParams,
  // gh-s1-reads (glitch hunt 12-07, F15, B13): one amendment (Before → after reads the one it shows), or only the ask's state (no
  // amendment read at all) — before, both read every amendment with both full snapshots.
  querystring: input({ amendmentId: id().optional(), only: z.enum(['askAcceptance']).optional() }),
  // owr-s2-9 G2: + askAcceptance — whether "Ask <customer> to accept" applies now (its `held` words when not): ./walk-gaps-contract.ts.
  response: { 200: output({ orderId: id(), number: z.string(), reapprovalNeededAt: instant().nullable(), amendments: z.array(amendmentView), askAcceptance: askAcceptanceState.optional() }) },
})

// ---- close and reopen lines ----------------------------------------------------------------------------------------------------

const linesBody = input({
  version,
  /** B-OL-004 (order lines plan D2): optional (none: the server stores the automatic words; a code that asks for detail still wants words). */
  reason: z.string().trim().max(MAX_REASON).optional(),
  /** None: every open line with something left (close), every closed line (reopen). */
  lineIds: z.array(id()).max(MAX_QUOTE_LINES).optional(),
})

export const closeLinesContract = defineContract({
  params: orderParams,
  // B-W2b-16: the close's reason code, an active code of the CANCEL reason list (B-W2a-18) beside the words.
  body: linesBody.extend({ reasonCode: z.string().trim().min(1).max(40).regex(/^[A-Z][A-Z0-9_]*$/).optional(), /* B-SA-042 (R1): what happens to pieces already cut beyond what they still want */ extraOutcome: z.enum(EXTRA_OUTCOMES).nullish() }),
  response: {
    200: output({
      order: orderView,
      closed: z.array(output({ lineId: id(), seq: z.number().int(), closedShortQuantity: z.number().int() })),
      /** The APPROVED REDUCE replacements of these lines' cells, now DONE. */
      reducesDone: z.array(id()),
      /** Pieces work orders still make of a closed line (Production decides about them). */
      stillInWorkOrders: z.array(output({ lineId: id(), pieces: z.number().int() })),
      /** B-OP-012: the work-order changes the close carried out in its command, and those that wait. */
      workOrders: followedView,
    }),
  },
})

export const reopenLinesContract = defineContract({ params: orderParams, body: linesBody, response: { 200: output({ order: orderView, reopened: z.array(id()) }) } })

// B-OP-013 (order page plan N2; 13-backend §1.3): the close's preview — what it closes, and what each work order will do.
export const closeLinesPreviewContract = defineContract({
  params: orderParams,
  body: input({
    /** None: every open line with something left. */
    lineIds: z.array(id()).max(MAX_QUOTE_LINES).optional(),
    /** The extra pieces' outcome the office would name (none: they stay production's to decide). */
    extraOutcome: z.enum(EXTRA_OUTCOMES).nullish(),
  }),
  response: {
    200: output({
      ok: z.boolean(),
      version: z.number().int(),
      problems: z.array(issue),
      closed: z.array(output({ lineId: id(), seq: z.number().int(), closedShortQuantity: z.number().int() })),
      stillInWorkOrders: z.array(output({ lineId: id(), pieces: z.number().int() })),
      workOrders: workOrderPreviewView.nullable(),
    }),
  },
})

// ---- cancel ------------------------------------------------------------------------------------------------------------------

const impactItem = output({
  code: z.enum(IMPACT_CODES),
  message: z.string(),
  refs: z.array(output({ type: z.string(), id: id(), number: z.string().nullable() })),
  amount: money.price(z.number().int().nullable()),
})
export const impactView = output({ cancellable: z.boolean(), blocks: z.array(impactItem), touches: z.array(impactItem), leavesBehind: z.array(impactItem) })

export const cancelContract = defineContract({
  params: orderParams,
  body: input({
    version,
    reason,
    /** The order's number, typed to confirm (the design's Cancel order dialog); when sent it must match. */
    confirmNumber: z.string().trim().max(50).optional(),
    /** B-SA-042 (R1): what happens to pieces already cut of it (none: left to production, named on the order). */
    extraOutcome: z.enum(EXTRA_OUTCOMES).nullish(),
    /** owr-ov-a5 (BLOCKS A44; the override kit): "Cancel anyway" — its draft work orders cancelled with it (CANCEL_DRAFT_WORK_ORDERS). */
    override: overrideField().optional(),
  }),
  response: {
    200: output({
      order: orderView,
      /** PAID deposit requests the cancellation leaves behind (a refund is the money module's). */
      paidDepositRequestIds: z.array(id()),
      /** B-W2a-30 (SAL-211): what it changed and what it left behind. */
      impact: impactView,
      /** B-OP-012: the work-order changes the cancel carried out in its command, and those that wait. */
      workOrders: followedView,
    }),
  },
})

export const cancelCheckContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      orderId: id(),
      number: z.string(),
      status: z.enum(SALES_ORDER_STATUSES),
      version: z.number().int(),
      impact: impactView,
      /** The leather cut for its work orders: hides and area in the hide's base unit (no worker, no money). */
      leatherCut: z.array(output({ workOrderId: id(), number: z.string(), hides: z.number().int(), area: z.string().nullable() })),
      /** B-OP-013: the pieces already cut (their outcome is the cancel's `extraOutcome`) and what each work order will do. */
      workOrders: workOrderPreviewView,
      /** This person's cancel takes pieces off a work order that is out, in the same press: then nothing takes the cancel back (../confirm/end-back). */
      forGood: z.boolean(),
    }),
  },
})

// ---- the payment schedule ------------------------------------------------------------------------------------------------------

// ── B-OM-004 (order money tab M4-B1, B12, M3 §2c; 13-backend §1): the plan read ──
/** The newest hand change of a step or a request ("Set by hand"): the act, when, the office person, the reason (price grain). */
const byHandView = output({ act: z.enum(MONEY_PLAN_ACTS), at: instant(), by: z.string().nullable(), reason: money.price(z.string().nullable()) })
/** Whether a payment may be undone here (POST /payments/:paymentId/undo, PR S2); held in words (EN/IT) by the state; no door without the rights (why null). */
const undoView = output({ may: z.boolean(), why: output({ en: z.string(), it: z.string() }).nullable(), code: z.enum(UNDO_HELD).nullable() })
const planPaymentView = output({
  paymentId: id(),
  allocationId: id(),
  receivedOn: businessDate(),
  externalRef: z.string(),
  method: z.string(),
  amount: money.price(z.number().int()),
  /**
   * B-OM-027 (order money tab W-14): the deposit invoice (TD02) issued for this payment (the issuing rule: its money laid against
   * the request's TD02s), or null; its number only for invoices.view (null otherwise).
   */
  td02: output({ id: id(), number: z.string().nullable() }).nullable(),
  undo: undoView,
})
/** Every deposit request of the order, live and earlier: a step's, a priced change's extra deposit (`fromChange`), one replaced by hand. */
const planRequestView = output({
  id: id(),
  /** The step naming it (a live one first); null: a request no step names (a priced change's extra deposit, an old order's deposit). */
  milestoneId: id().nullable(),
  kind: z.string(),
  stepKind: z.enum(MILESTONE_KINDS).nullable(),
  status: z.string(),
  amount: money.price(z.number().int()),
  /** What its payments placed on it (allocations less their reversals). */
  paid: money.price(z.number().int()),
  dueDate: businessDate().nullable(),
  paidAt: instant().nullable(),
  fiscalDocument: z.string(),
  version: z.number().int(),
  /** The priced change (amendment) that asked it, with its revision. */
  fromChange: output({ amendmentId: id(), revision: z.number().int() }).nullable(),
  /** The request made in its place by hand. */
  replacedBy: id().nullable(),
  /** PAID with less than asked (accepted short by hand): the short part (it stays owed on the goods' invoice), why and who. */
  acceptedShort: output({ short: money.price(z.number().int()), reason: money.price(z.string().nullable()), why: z.string().nullable(), at: instant().nullable(), by: z.string().nullable() }).nullable(),
  byHand: byHandView.nullable(),
  /**
   * B-OM-024 (order money tab W-01, W-02): an OPEN request with money on it and less than its amount — what is missing (price grain)
   * and whether that is within the company's write-off tolerance (ACCEPT_SHORT's own rule; no tolerance set: false, the word is
   * sent without prices too); null otherwise (nothing paid, paid in full, or not open).
   */
  short: output({ amount: money.price(z.number().int()), withinTolerance: z.boolean() }).nullable(),
  /** Its payments (live allocations), with payments.view only (else empty). */
  payments: z.array(planPaymentView),
})
// ── end B-OM-004 ──

const milestoneView = output({
  id: id(),
  seq: z.number().int(),
  kind: z.enum(MILESTONE_KINDS),
  label: z.string(),
  sharePct: z.string().nullable(),
  amount: money.price(z.number().int()),
  dueDate: z.string().nullable(),
  depositRequestId: id().nullable(),
  status: z.enum(MILESTONE_STATUSES),
  paidAt: instant().nullable(),
  statusNote: z.string().nullable(),
  /** WAIVED because the invoice of the goods asks for it: nobody gave it away. */
  onInvoice: z.boolean(),
  version: z.number().int(),
  // ── B-OM-004 ──
  /** What payments placed on its request so far (null: it has no request). */
  paidSoFar: money.price(z.number().int().nullable()),
  /** PAYMENT: its request paid; INVOICES: an ON_DELIVERY / ON_INVOICE step the goods' invoices cover in full (derived); null: not yet. */
  settledBy: z.enum(['PAYMENT', 'INVOICES']).nullable(),
  /** ON_DELIVERY / ON_INVOICE: what the goods' invoices cover of it (their money given out in seq order); 0 for the others. */
  coveredByInvoices: money.price(z.number().int()),
  byHand: byHandView.nullable(),
  // ── end B-OM-004 ──
})

const scheduleFields = {
  orderId: id(),
  number: z.string(),
  currency: z.string(),
  grossAmount: money.price(z.number().int()),
  /** Empty: paid on invoice terms; no milestones. */
  steps: z.array(milestoneView),
  cancelled: z.array(milestoneView),
  openAmount: money.price(z.number().int()),
  paidAmount: money.price(z.number().int()),
  // ── B-OM-004 ──
  requests: z.array(planRequestView),
  /** The order's still to pay, by the ONE rule (the order read's `money.stillToPay`). */
  stillOpen: money.price(z.number().int()),
  /** What of the OPEN steps is past due (the business day), less what is paid on them and what the invoices cover. */
  overdue: money.price(z.number().int()),
  // ── end B-OM-004 ──
  /** B-OM-024: the company's write-off tolerance in force (its own, else the tenant-wide one); null: none set. */
  tolerance: money.price(z.number().int().nullable()),
}

export const scheduleContract = defineContract({
  params: orderParams,
  response: { 200: output(scheduleFields) },
})

/**
 * B-W2a-F2: the office opens a before-shipping step — its deposit request made now (an advance paid before the goods
 * leave is invoiced with a TD02, DPR 633/1972 art. 6 c.4). Answers the schedule and the request made.
 */
export const stepRequestContract = defineContract({
  params: input({ orderId: id(), milestoneId: id() }),
  body: input({
    /** The step's version (the schedule's step `version`). */
    version,
    /** The day it falls due; none: the step's own day (needed when the step has none). */
    dueDate: businessDate().nullish(),
  }),
  response: { 201: output({ ...scheduleFields, depositRequestId: id() }) },
})

// ---- B-W2b-16: the owner waives a deposit or a step before shipping -------------------------------------------------------

const waiveBody = input({
  /** The step's version (a step), or the deposit request's (a request no step names). */
  version,
  /** Why the customer need not pay it in advance. */
  reason: z.string().trim().min(3).max(500),
  /** Who asks the money now: the steps that are left (as before the choice), or the invoice of the goods. */
  rest: z.enum(['STEPS', 'INVOICE']).optional(),
})
const waiveAnswer = output({ ...scheduleFields, waived: output({ milestoneIds: z.array(id()), depositRequestId: id().nullable() }) })

export const waiveStepContract = defineContract({ params: input({ orderId: id(), milestoneId: id() }), body: waiveBody, response: { 200: waiveAnswer } })
export const waiveDepositRequestContract = defineContract({ params: input({ orderId: id(), requestId: id() }), body: waiveBody, response: { 200: waiveAnswer } })

// ── B-OM-011 … 016 (order money tab; 13-backend §3): the money plan changed by hand — one body, the act its discriminator ──
const planReason = z.string().trim().min(3).max(500)
const planLabel = z.string().trim().min(1).max(120)
/** An amount act's amount: minor units, or the share of the order's gross ("30" %), one of them. Price grain (a no-price writer is refused). */
const planAmount = { amount: money.price(amountMinor()), pct: money.price(z.string().trim().max(12)) }
const moneyPlanBody = z.discriminatedUnion('act', [
  // The version is the target's: the request's (REPLACE_DEPOSIT, ACCEPT_SHORT, a request's day or ask), the step's, the order's (CHANGE_TERMS).
  input({ act: z.literal('REPLACE_DEPOSIT'), version, reason: planReason, requestId: id(), ...planAmount }),
  input({ act: z.literal('MOVE_DUE'), version, reason: planReason, milestoneId: id().optional(), requestId: id().optional(), dueDate: businessDate() }),
  input({ act: z.literal('ASK_AGAIN'), version, reason: planReason, milestoneId: id().optional(), requestId: id().optional(), dueDate: businessDate() }),
  input({ act: z.literal('ADD_STEP'), version, reason: planReason, kind: z.enum(MILESTONE_KINDS), ...planAmount, dueDate: businessDate().nullish(), label: planLabel.nullish(), from: id() }),
  input({ act: z.literal('CHANGE_STEP'), version, reason: planReason, milestoneId: id(), ...planAmount, restTo: id().optional() }),
  input({ act: z.literal('REMOVE_STEP'), version, reason: planReason, milestoneId: id(), restTo: id().optional() }),
  input({ act: z.literal('RENAME_STEP'), version, reason: planReason, milestoneId: id(), label: planLabel.nullable() }),
  input({ act: z.literal('UNDO_OPEN'), version, reason: planReason, milestoneId: id() }),
  input({ act: z.literal('CHANGE_TERMS'), version, reason: planReason, paymentTermsId: id() }),
  input({ act: z.literal('ACCEPT_SHORT'), version, reason: planReason, requestId: id(), why: z.enum(ACCEPT_SHORT_WHYS) }),
])

/** Answers the plan read (GET …/schedule) and what the act changed. */
export const moneyPlanContract = defineContract({
  params: orderParams,
  body: moneyPlanBody,
  response: { 200: output({ ...scheduleFields, changed: output({ act: z.enum(MONEY_PLAN_ACTS), milestoneIds: z.array(id()), depositRequestIds: z.array(id()) }) }) },
})

const planFigures = output({ amount: money.price(z.number().int()), dueDate: businessDate().nullable(), status: z.string(), label: z.string().nullable() })
/** The act planned on the plan as it is now, nothing written: before → after, or the refusal in words (EN / IT). */
export const moneyPlanPreviewContract = defineContract({
  params: orderParams,
  body: moneyPlanBody,
  response: {
    200: output({
      act: z.enum(MONEY_PLAN_ACTS),
      refusal: output({ code: z.enum(MONEY_PLAN_REFUSALS), words: output({ en: z.string(), it: z.string() }) }).nullable(),
      preview: output({
        steps: z.array(output({ id: id().nullable(), kind: z.enum(MILESTONE_KINDS), words: z.string(), before: planFigures.nullable(), after: planFigures })),
        requests: z.array(output({ id: id().nullable(), before: planFigures.nullable(), after: planFigures })),
        /** REPLACE_DEPOSIT, CHANGE_TERMS: the other open steps cancelled and the steps the remake adds (hand steps kept). */
        remade: output({ cancelled: z.array(id()), added: z.array(output({ kind: z.enum(MILESTONE_KINDS), amount: money.price(z.number().int()), dueDate: businessDate().nullable() })) }),
        /** ACCEPT_SHORT: the short part (it stays owed on the goods' invoice). */
        short: money.price(z.number().int().nullable()),
        /** The act asks a fresh code (new terms; a short deposit beyond the tolerance, the Owner's). */
        needsFreshCode: z.boolean(),
      }).nullable(),
    }),
  },
})
// ── end B-OM-011 … 016 ──
