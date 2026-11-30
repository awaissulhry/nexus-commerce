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
 *              customer: once) — or WITHDRAWN by the customer ("Cancel this ask", once, never after it arrived). The schema keeps no
 *              "accepted" and no "asked again" for the customer's own ask: an ARRIVED ask is done.
 *   walls      the portal reads and asks only on its OWN orders (row-level security by party; another customer's order is "Order not
 *              found."), never sees who in the office answered ("the factory"), never an office series; the office reads them with
 *              the order's own wall (orders.view, or orders.view.own while on it: on-the-order.ts) and answers with files.upload over
 *              the order — the file uploaded first, shared with the customer (sharing is files.manage, the platform's rule).
 */

export const FILE_ASK_STATES = ['OPEN', 'ARRIVED', 'WITHDRAWN'] as const
export type FileAskState = (typeof FILE_ASK_STATES)[number]
export const FILE_ASK_RECORDS = ['SalesOrder', 'PortalOrderRequest'] as const
export type FileAskRecord = (typeof FILE_ASK_RECORDS)[number]
export const FILE_ASK_WHAT_MAX = 200

const day = businessDate()
const words = output({ it: z.string(), en: z.string() })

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
  /** Withdraw ("Cancel this ask"): an OPEN ask, for a person who may add files to the order (portal.upload), never in a preview. */
  may: output({ withdraw: z.boolean() }),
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
  /** "Upload for this ask…": an OPEN ask, files.upload over the order. */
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
 * shared with its customer, available) answers the ask; the ask is ARRIVED. 200 { ask }.
 */
export const officeAnswerAskContract = defineContract({
  params: input({ askId: id() }),
  body: input({ fileId: id(), version: z.number().int().min(1) }),
  response: { 200: output({ ask: officeFileAskView }) },
})

/** The words of a portal ask in the files read's `asks` row (the customer's own words, both languages alike). */
export const askWordsOf = (what: string): z.infer<typeof words> => ({ it: what, en: what })
