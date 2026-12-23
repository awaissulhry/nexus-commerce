import { z } from 'zod'
import { defineContract, id, input, instant, output, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { ASK_TO_KINDS, FLOOR_ASK_CODES } from '@nexus/factory-domain/production/baskets/signals'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'

/**
 * owr-s2-9 (owr- "orders, both doors": the walk gaps G1–G3 of LF2/plan/PL-walks.md § B; plan.md § 1 "From the walk map") — the office
 * contracts web B codes against (written first). No price anywhere but G3's own amount (money.price: only the price grain reads it).
 *
 *   G1 · walk 88 (prototype fplus.js:176-180, 235-238)  a worker's question passed to the customer: the order's floor asks, "Ask the
 *        customer" (the question goes into the customer's ORDER chat as the factory — never who asked, never a worker or a basket
 *        number), the ask waits "with the customer", "Give the answer to the floor…" (the worker reads it on the basket; the call is done)
 *   G2 · walks 44 + 50 (prototype rec.js:89, 354, 510)   "Ask <customer> to accept" a change saved without the tick: the SAME
 *        re-acceptance the tick starts (the order waits — reapprovalNeededAt —, a REVISED_ORDER request on the latest amendment, its
 *        e-mail to the customer's buyer)
 *   G3 · walk 42 (prototype rec.js:356, 381-382)         "Add a charge": a name and an amount → a charge line of the order (Lines ›
 *        Charges), through the ONE amendment path (totals, revision, log, the customer's re-acceptance rule)
 */

const version = z.number().int().min(1)
const orderParams = input({ orderId: id() })

// ---- G1 -------------------------------------------------------------------------------------------------------------------------

export const FLOOR_ASK_STATES = ['ASKED', 'TAKEN', 'WITH_CUSTOMER'] as const

/** One floor ask of the order, as the order page's Production › Problems & holds shows it (the office: a basket's code is the office's). */
export const floorAskView = output({
  callId: id(),
  /** The ask's code (ASK_LOGO · ASK_PATCH · ASK_TO_PATCH · ASK_UNCLEAR · ASK_OTHER); the web words it. */
  typeCode: z.enum(FLOOR_ASK_CODES),
  /** Who answers it on the floor's side (the designer, or the team leader). */
  to: z.enum(ASK_TO_KINDS),
  /** When the worker asked. */
  since: instant(),
  /** ASKED (sent, seen) · TAKEN (someone is on it) · WITH_CUSTOMER (asked of the customer, waiting for its answer). */
  state: z.enum(FLOOR_ASK_STATES),
  /** The basket's NAME (B-0001J2, as the floor says it; owr-s5-38: never its card code BN-…) for the office; null: an ask on the work order. Never sent to the customer. */
  basketCode: z.string().nullable(),
  /** What it is about in words: the product's code and name, its colour and size; null: not known. */
  about: z.string().nullable(),
  /** When the customer was asked (WITH_CUSTOMER); null: not asked. */
  customerAskedAt: instant().nullable(),
  /** askCustomer: an open ask not asked yet, for sales or the designer on the order · giveAnswer: an ask WITH_CUSTOMER, for the same people. */
  may: output({ askCustomer: z.boolean(), giveAnswer: z.boolean() }),
  /**
   * owr-s2-9c (web B's ask 2026-11-30 08:58; prototype fplus.js:177 basketPic): the ask's piece picture — the line's colour picture as the
   * order read's `lines[].picture` (the colourway's own, else the style's main; files.read over the file's company): its file, type and
   * the ~320 px small preview's presigned GET (60 seconds; null until the preview exists). null: no picture the reader may open, or an
   * ask on the work order (no basket, no line). Never sent to the customer (an office read).
   */
  picture: output({ fileId: id(), contentType: z.string(), small: output({ url: z.string(), expiresAt: instant() }).nullable() }).nullable().optional(),
  // owr-s3-asks (N14 item 3): what the customer replied in the order's chat to this question; null: no reply yet, or not yours to read.
  customerReply: output({ messageId: id(), text: z.string(), at: instant() }).nullable().optional(),
  /**
   * A question to the designer while no designer is on the order, so nobody of them sees it: `giveTo` — whom this reader may put on it with
   * one press (POST /sales/orders/designer: the customer's own designer, else the company's, at most three; orders.manage — none for
   * anybody else). null: a designer is on it, or it is not the designer's.
   */
  noDesigner: output({ giveTo: z.array(output({ id: id(), name: z.string() })) }).nullable(),
})

/** GET /sales/orders/:orderId/floor-asks — the order's OPEN floor asks, oldest first (the order's wall; the brand wall of the calls). */
export const floorAsksContract = defineContract({ params: orderParams, response: { 200: output({ asks: z.array(floorAskView) }) } })

/**
 * POST /sales/orders/:orderId/floor-asks/:callId/ask-customer — "Ask the customer": ONE factory message in the customer's chat of the
 * order (no author, no worker, no basket number, no office person: the portal draws "The factory"), the ask WITH_CUSTOMER. Refused in
 * words: not an open ask of this order, asked already, the order has no customer chat yet. 200 { ask, messageId }.
 */
export const askCustomerContract = defineContract({
  params: input({ orderId: id(), callId: id() }),
  body: input({}),
  response: { 200: output({ ask: floorAskView, messageId: id() }) },
})

/**
 * POST /sales/orders/:orderId/floor-asks/:callId/customer-answer { answer } — "Give the answer to the floor": the customer's answer as
 * the words the worker reads ("An answer for you"; the floor's own SOLVED step, S5's calls); the ask is done. Only an ask WITH_CUSTOMER.
 */
export const customerAnswerContract = defineContract({
  params: input({ orderId: id(), callId: id() }),
  body: input({ answer: z.string().trim().min(1).max(CALL_LIMITS.resolutionNote) }),
  response: { 200: output({ callId: id(), done: z.literal(true) }) },
})

/**
 * POST /sales/orders/:orderId/floor-asks/:callId/answer { answer, fileIds } — a worker's question answered from the order's chat: the words and
 * the pictures stand on the BASKET that was asked for (./floor-ask-answer.ts), and in the order's chat as an office note.
 */
export const answerFloorAskContract = defineContract({
  params: input({ orderId: id(), callId: id() }),
  body: input({ answer: z.string().trim().min(1).max(CALL_LIMITS.resolutionNote), fileIds: z.array(id()).max(3).default([]) }),
  response: { 200: output({ callId: id(), done: z.literal(true) }) },
})

// ---- G2 -------------------------------------------------------------------------------------------------------------------------

/**
 * POST /sales/orders/:orderId/ask-acceptance { version, question? } — "Ask <customer> to accept": the order's latest change saved
 * without the tick asks the customer after all — the order waits (reapprovalNeededAt), a REVISED_ORDER request on that amendment, its
 * e-mail to the customer's buyer (its ORDERS contact) only. Refused in words: no change saved, the latest one accepted already, a
 * request waiting already, no buyer with an e-mail, a closed or cancelled order. orders.manage over the order. 200 the request.
 */
export const askAcceptanceContract = defineContract({
  params: orderParams,
  body: input({ version, question: z.string().trim().min(1).max(1000).optional() }),
  response: {
    200: output({
      orderId: id(),
      /** The order's version after the ask. */
      version: z.number().int(),
      amendment: output({ id: id(), revision: z.number().int() }),
      /** null: a second person of the factory is asked about the price first; the customer is asked by itself after their yes. */
      approvalRequestId: id().nullable(),
      /** The buyer's address the link went to; owr-s3-asks: null — asked in the portal only (no buyer with an e-mail). */
      sentTo: z.string().nullable(),
    }),
  },
})

/**
 * owr-s2-9c (web B's ask 2026-11-30 08:58): the code of the held words, so the web words every case in en + it without matching the
 * English sentence. closed: the order is closed or cancelled · nothingSaved: no change saved · accepted: the customer accepted this
 * version · waiting: the customer was asked already · noBuyer: nobody to ask (no portal person who may
 * answer, no buyer with an e-mail). ./acceptance-state.ts ACCEPTANCE_HELD keys.
 */
export const ACCEPTANCE_HELD_CODES = ['closed', 'nothingSaved', 'accepted', 'waiting', 'second', 'secondNo', 'noBuyer'] as const
export type AcceptanceHeldCode = (typeof ACCEPTANCE_HELD_CODES)[number]

/**
 * On GET /sales/orders/:orderId/amendments (additive): whether "Ask <customer> to accept" applies now, else why not in words.
 * owr-s2-9c: + `heldCode` beside `held` (null exactly when `held` is null).
 */
export const askAcceptanceState = output({ may: z.boolean(), held: z.string().nullable(), heldCode: z.enum(ACCEPTANCE_HELD_CODES).nullable().optional() })

// ---- G3 -------------------------------------------------------------------------------------------------------------------------

export const CHARGE_LABEL_MAX = 120

/**
 * POST /sales/orders/:orderId/charges { version, label, amount } — "Add a charge" (owr-s2-9b: BUILT, after the S2 small wave's fee kind
 * CHARGE; ./add-charge.ts): a charge line (kind FEE, fee kind CHARGE) of the order, `label` its words (the line's description),
 * `amount` net in the order's currency (major units, "40.00", above 0, at most 999 999), through the ONE amendment path (the totals,
 * the next revision, the payment steps, the customer's re-acceptance rule). orders.manage AND the price grain (who sees no price adds
 * none: 403). 200 the order's new version and the charge. The order read's lines now say each line's `feeKind` (a CHARGE line's words
 * are its `description`).
 */
export const addChargeContract = defineContract({
  params: orderParams,
  body: input({ version, label: z.string().trim().min(1).max(CHARGE_LABEL_MAX), amount: money.price(unitPrice()) }),
  response: {
    200: output({
      orderId: id(),
      version: z.number().int(),
      charge: output({ lineId: id(), seq: z.number().int(), label: z.string(), amount: money.price(z.number().int()) }),
    }),
  },
})
