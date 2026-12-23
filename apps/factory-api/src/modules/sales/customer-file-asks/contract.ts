import { overrideField } from '@nexus/factory-domain/core/contracts'
import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { notMoney } from '@nexus/factory-domain/money/marked'

/**
 * owr-s2-2 P10 (owr- "orders, both doors"; R5 P10; plan.md § 1 group 3 "Ask the factory for a file…"; prototype files.js:25-33, 50-56):
 * the customer asks the factory for a file on one of its orders (BASE's CustomerFileAsk, owr-b-1 a.3) — the contract both doors code
 * against (web C: the portal window and row; web B: the office's "Waiting for files" row and "Upload for this ask…").
 *
 *   the ask    which file (the customer's words, 1–200), by when (a day, or none), on one order of the customer: a confirmed order
 *              (SalesOrder) or a Draft / Sent order (PortalOrderRequest)
 *   states     OPEN ("Not here yet" / "n days late") → ARRIVED (the factory answered with a file of the order shared with the
 *              customer: once) — or WITHDRAWN by the customer ("Cancel this ask", once, never after it arrived).
 *              owr-s2-9b (prototype files.js:28, 101-104): an ARRIVED ask is then ACCEPTED by the customer ("Accept": done, it leaves
 *              "Waiting for files"), or ASKED_AGAIN ("Ask again…" with a why): it keeps its file, and its next ROUND is a new OPEN ask of
 *              the same order and words (`round` n + 1, `again` { times, why } — "asked again once: “…”"), which the factory answers
 *              again. The lists show OPEN and ARRIVED only (an accepted ask is done; an asked-again one is followed by its next round).
 *   walls      the portal reads and asks only on its OWN orders (row-level security by party; another customer's order is "Order not
 *              found."), never sees who in the office answered ("the factory"), never an office series; the office reads them with
 *              the order's own wall (orders.view, or orders.view.own while on it: on-the-order.ts) and answers with files.upload over
 *              the order — the file uploaded first, shared with the customer (sharing is files.manage, the platform's rule).
 */

export const FILE_ASK_STATES = ['OPEN', 'ARRIVED', 'WITHDRAWN', /* owr-s2-9b */ 'ACCEPTED', 'ASKED_AGAIN'] as const
export type FileAskState = (typeof FILE_ASK_STATES)[number]
export const FILE_ASK_RECORDS = ['SalesOrder', 'PortalOrderRequest'] as const
export type FileAskRecord = (typeof FILE_ASK_RECORDS)[number]
export const FILE_ASK_WHAT_MAX = 200
/** owr-s2-9b: why the customer asks again ("Why? What must be different?", prototype files.js:58 maxlength 200). */
export const FILE_ASK_AGAIN_WHY_MAX = 200

const day = businessDate()
const words = output({ it: z.string(), en: z.string() })
/** owr-s2-9b: the round of an ask (1 the first) and, on a later round, how often it was asked again and the last why. */
const roundFields = {
  round: z.number().int().min(1),
  again: output({ times: z.number().int().min(1), why: z.string().nullable() }).nullable(),
}

// ---- the portal ---------------------------------------------------------------------------------------------------------------

/** One of the customer's own asks, as the portal shows it (never who in the office answered). */
export const portalFileAskView = output({
  id: id(),
  version: z.number().int(),
  recordType: z.enum(FILE_ASK_RECORDS),
  recordId: id(),
  /** Which file, in the customer's own words. */
  what: z.string(),
  dueOn: day.nullable(),
  /** Days past the due day while OPEN (0: not late, no day, or not open). */
  lateDays: notMoney(z.number().int()),
  /** Who asked, said from the reader's side: YOU, or a COLLEAGUE of the customer by name. */
  askedBy: output({ who: z.enum(['YOU', 'COLLEAGUE']), name: z.string().nullable() }),
  askedAt: instant(),
  state: z.enum(FILE_ASK_STATES),
  /** ARRIVED: when, and the file (one of the order's files shared with the customer; null when the content wall keeps it out). */
  answered: output({ at: instant(), file: output({ id: id(), name: z.string() }).nullable() }).nullable(),
  /** owr-s2-9b: the round (1 the first) and `again` on a later round ("asked again once: “<why>”"). */
  ...roundFields,
  /** owr-s2-9b: ACCEPTED: when (the customer's own act). */
  accepted: output({ at: instant() }).nullable(),
  /**
   * Withdraw ("Cancel this ask"): an OPEN ask, for a person who may add files to the order (portal.upload), never in a preview.
   * owr-s2-9b: accept ("Accept") and askAgain ("Ask again…"): an ARRIVED ask, for the same person.
   */
  may: output({ withdraw: z.boolean(), accept: z.boolean(), askAgain: z.boolean() }),
})
export type PortalFileAskView = z.infer<typeof portalFileAskView>

const askBody = input({
  what: z.string().trim().min(1).max(FILE_ASK_WHAT_MAX),
  /** The due day (if you want): today or later; absent or null: no day. */
  dueOn: day.nullish(),
})

/** POST /portal/sales-orders/:orderId/file-asks — 201 { ask }. */
export const portalAskOnOrderContract = defineContract({ params: input({ orderId: id() }), body: askBody, response: { 201: output({ ask: portalFileAskView }) } })
/** POST /portal/order-requests/:requestId/file-asks — a Draft or Sent order; 201 { ask }. */
export const portalAskOnRequestContract = defineContract({ params: input({ requestId: id() }), body: askBody, response: { 201: output({ ask: portalFileAskView }) } })
/** GET /portal/sales-orders/:orderId/file-asks — the order's asks of the customer: OPEN and ARRIVED, oldest first (withdrawn left out). */
export const portalAsksOfOrderContract = defineContract({ params: input({ orderId: id() }), response: { 200: output({ asks: z.array(portalFileAskView), may: output({ ask: z.boolean() }) }) } })
/** GET /portal/order-requests/:requestId/file-asks — the same for a Draft or Sent order. */
export const portalAsksOfRequestContract = defineContract({ params: input({ requestId: id() }), response: { 200: output({ asks: z.array(portalFileAskView), may: output({ ask: z.boolean() }) }) } })
/** POST /portal/file-asks/:askId/withdraw { version } — "Cancel this ask" (an OPEN ask of the customer's own); 200 { ask }. */
export const portalWithdrawAskContract = defineContract({ params: input({ askId: id() }), body: input({ version: z.number().int().min(1) }), response: { 200: output({ ask: portalFileAskView }) } })
/** owr-s2-9b: POST /portal/file-asks/:askId/accept { version } — "Accept" (an ARRIVED ask of the customer's own): ACCEPTED; 200 { ask }. */
export const portalAcceptAskContract = defineContract({ params: input({ askId: id() }), body: input({ version: z.number().int().min(1) }), response: { 200: output({ ask: portalFileAskView }) } })
/**
 * owr-s2-9b: POST /portal/file-asks/:askId/ask-again { version, why } — "Ask again…" (an ARRIVED ask of the customer's own): the ask is
 * ASKED_AGAIN (it keeps its file) and its next round is a new OPEN ask (`ask`; round n + 1, `again.why` the words typed). 201 { ask, earlier }.
 */
export const portalAskAgainContract = defineContract({
  params: input({ askId: id() }),
  body: input({ version: z.number().int().min(1), why: z.string().trim().min(1).max(FILE_ASK_AGAIN_WHY_MAX) }),
  response: { 201: output({ ask: portalFileAskView, earlier: portalFileAskView }) },
})

// ---- the office ---------------------------------------------------------------------------------------------------------------

/** One customer ask, as the office's "Waiting for files" row shows it ("Uploads it: we · asked by <name>"). */
export const officeFileAskView = output({
  id: id(),
  version: z.number().int(),
  recordType: z.enum(FILE_ASK_RECORDS),
  recordId: id(),
  what: z.string(),
  dueOn: day.nullable(),
  lateDays: notMoney(z.number().int()),
  /** The customer's person who asked (a portal account of the order's customer). */
  askedBy: output({ name: z.string() }),
  askedAt: instant(),
  state: z.enum(FILE_ASK_STATES),
  /** ARRIVED: when, who in the office answered, and the file. */
  answered: output({ at: instant(), by: output({ name: z.string() }), file: output({ id: id(), name: z.string() }) }).nullable(),
  /** owr-s2-9b: the round (1 the first) and `again` on a later round — the factory reads the customer's why on the open ask. */
  ...roundFields,
  /** owr-s2-9b: ACCEPTED by the customer: when, and who (its portal person). */
  accepted: output({ at: instant(), by: output({ name: z.string() }) }).nullable(),
  /**
   * "Upload for this ask…": an OPEN ask, files.upload over the order. owr-s2-9b: the file uploaded for the ask is shared with the ask's
   * customer by the answer itself (files.upload is enough for THAT file and THAT customer; every other share stays files.manage).
   */
  may: output({ answer: z.boolean() }),
})
export type OfficeFileAskView = z.infer<typeof officeFileAskView>

/** GET /sales/customer-file-asks?recordType&recordId — one order's (or Draft/Sent order's) customer asks: OPEN and ARRIVED, oldest first. */
export const officeAsksOfRecordContract = defineContract({
  querystring: input({ recordType: z.enum(FILE_ASK_RECORDS), recordId: id() }),
  response: { 200: output({ asks: z.array(officeFileAskView) }) },
})
/**
 * POST /sales/customer-file-asks/:askId/answer { fileId, version } — "Upload for this ask": the file (uploaded first on the ask's order,
 * available) answers the ask; the ask is ARRIVED. 200 { ask }. owr-s2-9b (lead 14, 2026-11-30 07:13): a file not shared yet is shared
 * with the ask's customer in the same command under files.upload (only that file, only that customer; never an
 * earlier version); a file shared with another customer is refused.
 */
export const officeAnswerAskContract = defineContract({
  params: input({ askId: id() }),
  body: input({ fileId: id(), version: z.number().int().min(1), /** A person's yes to a file the factory has already (409 override/SAME_FILE_KNOWN without it). */ override: overrideField().optional() }),
  response: { 200: output({ ask: officeFileAskView }) },
})

/** The words of a portal ask in the files read's `asks` row (the customer's own words, both languages alike). */
export const askWordsOf = (what: string): z.infer<typeof words> => ({ it: what, en: what })
