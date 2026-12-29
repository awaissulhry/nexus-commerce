import { waitCountsField } from '../../../lib/order-waits/schema' // N14 (owner round 2026-12-17, Session 3)
import { z } from 'zod'
import { APPROVAL_DECISIONS, APPROVAL_KINDS, APPROVAL_STATUSES, type ApprovalDecision } from '@nexus/factory-domain/approvals-out/kinds'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { previewLink } from '../../../record-panels/files/api'
import { readFromStore } from '../../../record-panels/store'

/**
 * What the customer's Home reads besides the frame's one task list (owb-po-lm1, the look of the prototype's `portalHome()`): the
 * customer's own orders sheet (GET /portal/sales-orders/sheet, chip ALL, the party's drafts with `drafts=true`) — the four tiles,
 * the cards of the orders in work and what of them waits for the customer come from its rows — and the approval a row of Waiting
 * for you asks (B-W2b-184). The sheet is parsed with Home's OWN schema: only what Home draws (no price, no amount, no currency key
 * is read: the money wall); every field the sheet added for the order workflow is optional (an older answer says less).
 */

const words = z.object({ it: z.string(), en: z.string() })

// ── the customer's own orders (owb-po-lm1) ─────────────────────────────────────────────────────────────────────────────
/** A line as Home reads it: what it is and whether its leather and its sizes are told (never its price). */
const homeLineSchema = z.object({
  id: z.string(),
  seq: z.number(),
  model: z.object({ kind: z.string(), words: z.string().nullable() }),
  material: z.string().nullable(),
  sizes: z.string().nullable(),
  /** What the customer can still say about it (the server's rule); absent: an older answer. */
  toTell: z.array(z.enum(['leather', 'sizes'])).optional().catch(undefined),
  /** The product it names; a question about it says the name, not the code. */
  product: z.object({ code: z.string(), name: z.string().optional() }).nullable().optional().catch(undefined),
})
export type HomeLine = z.infer<typeof homeLineSchema>

export const homeOrderSchema = z.object({
  /** ORDER (confirmed), REQUEST (sent, not confirmed yet), DRAFT (the party's draft, not sent). */
  kind: z.enum(['ORDER', 'REQUEST', 'DRAFT']),
  id: z.string(),
  customerRef: z.string().nullable(),
  subject: z.string().nullable().optional(),
  /** The customer's own number ("Your order 12") once confirmed; never an office series. */
  yourNumber: z.object({ seq: z.number(), words }).nullable().optional(),
  /** The customer's status (a DRAFT row has none). */
  status: z.enum(CUSTOMER_ORDER_STATUSES).nullable().catch(null),
  page: z.object({ kind: z.enum(['order', 'request']), id: z.string() }).optional().catch(undefined),
  life: z.enum(ORDER_LIFE).optional().catch(undefined),
  lines: z.array(homeLineSchema).optional().catch(undefined),
  /** "Waits · news": a kind Home does not draw is kept and left alone. */
  waits: z.array(z.object({ kind: z.string(), count: z.number().nullable() })).optional().catch(undefined),
  /** N14 (owner round 2026-12-17, Session 3; contract § 9.2): what waits for the customer on it, by the ONE server rule; absent: an older answer. */
  ...waitCountsField,
  /**
   * owb-po-lm1b (the server's owb-po-lms1): an ORDER row's department bar — each department of its route by its NUMBER (the name, tone
   * and icon are the web's: lib/department) and where the work stands there; null or absent: no bar (waiting for our yes, cancelled,
   * no route yet, an older answer, a draft or a sent order).
   */
  departments: z
    .array(z.object({ no: z.number(), state: z.enum(['DONE', 'NOW', 'TO_COME']) }))
    .nullable()
    .optional()
    .catch(undefined),
  /** Its stage in the board's own words, while the factory shares no department. */
  stage: z.object({ it: z.string(), en: z.string() }).nullable().optional().catch(undefined),
})
export type HomeOrder = z.infer<typeof homeOrderSchema>

export const homeOrdersSchema = z.object({
  asOf: z.string(),
  /** Each chip's count, counted by the server over the party's own rows (drafts never in them). */
  chips: z.array(z.object({ chip: z.string(), count: z.number() })),
  /** Rows in the chip ALL (no draft). */
  count: z.number(),
  items: z.array(homeOrderSchema),
  live: z.object({ events: z.array(z.string()) }),
})
export type HomeOrdersRead = z.infer<typeof homeOrdersSchema>

/** The most rows Home reads in one go (the API's page limit): past it the tiles take the server's chip counts. */
export const HOME_ORDERS_LIMIT = 200

/** Every order of the customer (chip ALL), the party's drafts too for who keeps drafts. */
export const fetchHomeOrders = (api: ApiClient, query: { drafts: boolean }, signal?: AbortSignal): Promise<HomeOrdersRead> =>
  api.get('/portal/sales-orders/sheet', { query: { chip: 'ALL', limit: HOME_ORDERS_LIMIT, offset: 0, drafts: query.drafts ? 'true' : undefined }, schema: homeOrdersSchema, signal })

/**
 * N14 (contract § 9.5) — `orders.waits_for_you`: the things that wait for the customer on ALL its orders, counted by the server. Home asks
 * it only when the customer has more orders than one read holds (each row of the read carries its own count otherwise); null: not counted.
 */
const homeCountsSchema = z.object({ counts: z.array(z.object({ key: z.string(), value: z.number().nullable() })) })
export const fetchOrdersWait = async (api: ApiClient, signal?: AbortSignal): Promise<number | null> =>
  (await api.get('/portal/home', { schema: homeCountsSchema, signal })).counts.find((count) => count.key === 'orders.waits_for_you')?.value ?? null

/** New agreed prices that wait for the customer's yes (only for who sees prices: the server refuses the others); null: none. */
const newPricesSchema = z.object({ offers: z.object({ count: z.number(), year: z.number() }).nullable().optional() })
export interface NewPrices {
  readonly count: number
  readonly year: number
}
export const fetchNewPrices = async (api: ApiClient, signal?: AbortSignal): Promise<NewPrices | null> => (await api.get('/portal/pricing/prices/not-equal', { schema: newPricesSchema, signal })).offers ?? null

// ── an approval we ask (B-W2b-184's portal page: the link page's shape without `link`) ─────────────────────────────────
const fileSchema = z.object({ id: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number() })
export type ApprovalFile = z.infer<typeof fileSchema>

const revisedLineSchema = z.object({
  change: z.enum(['ADDED', 'REMOVED', 'CHANGED']).catch('CHANGED'),
  lineId: z.string(),
  seq: z.number(),
  style: z.object({ code: z.string(), name: z.string() }),
  colour: z.object({ code: z.string(), name: z.string() }),
  piecesBefore: z.number(),
  piecesAfter: z.number(),
  sizes: z.array(z.object({ size: z.string(), before: z.number(), after: z.number() })),
})
export type RevisedLine = z.infer<typeof revisedLineSchema>

const revisedOrderSchema = z.object({
  orderNumber: z.string(),
  revision: z.number(),
  currency: z.string(),
  lines: z.array(revisedLineSchema),
  header: z.array(z.object({ field: z.enum(['customerRef', 'requestedDate']), before: z.string().nullable(), after: z.string().nullable() })),
  prices: z.array(z.object({ lineId: z.string(), unitPrice: z.object({ before: z.string().nullable(), after: z.string().nullable() }).nullable(), netBefore: z.number(), netAfter: z.number() })).optional(),
  netAmountBefore: z.number().optional(),
  netAmountAfter: z.number().optional(),
  grossAmountBefore: z.number().optional(),
  grossAmountAfter: z.number().optional(),
  /** The order was made without tax details: its totals are without VAT, VAT is added later. */
  vatLater: z.boolean().optional(),
})
export type RevisedOrder = z.infer<typeof revisedOrderSchema>

export const approvalSchema = z.object({
  request: z.object({
    id: z.string(),
    kind: z.enum(APPROVAL_KINDS),
    label: z.string(),
    question: z.string(),
    from: z.object({ companyName: z.string() }),
    dueAt: z.string(),
    status: z.enum(APPROVAL_STATUSES),
    answer: z.object({ at: z.string(), typedName: z.string(), words: z.string().nullable() }).nullable(),
    version: z.number(),
  }),
  // owr-s3-asks: `priceFacts` = the facts that say an amount; absent without the price right.
  content: z.object({ facts: z.array(z.object({ label: z.string(), value: z.string() })), priceFacts: z.array(z.object({ label: z.string(), value: z.string() })).optional(), revisedOrder: revisedOrderSchema.nullable() }),
  files: z.array(fileSchema),
  /** So many more files of it show prices, and this reader sees none (an older answer: not said). */
  moreFiles: z.number().optional(),
  /** Somebody of the reader's own customer sees them. */
  moreFilesSeen: z.boolean().optional(),
  // F-PR-14: why the reader may not answer it, in the API's words ("Waiting for Anna: …", "A price may apply: your buyer answers …").
  may: z.object({ answer: z.boolean(), withChanges: z.boolean(), held: z.string().nullable().optional() }),
  locale: z.enum(['it', 'en']),
  receipt: z.enum(['SENT', 'FAILED', 'QUEUED']).nullable().optional(),
})
export type ApprovalRead = z.infer<typeof approvalSchema>

export const fetchApproval = (api: ApiClient, requestId: string, signal?: AbortSignal): Promise<ApprovalRead> =>
  api.get(`/portal/approvals/${encodeURIComponent(requestId)}`, { schema: approvalSchema, signal })

export interface ApprovalAnswer {
  decision: ApprovalDecision
  answer: string | null
  typedName: string
  version: number
  /** The question's files that are on the screen: the answer is for those, and for no other picture. */
  files: readonly string[]
}
export const APPROVAL_ANSWERS = APPROVAL_DECISIONS

/** The signed answer in the portal (ONE command; the request's task closes with it). */
export const answerApproval = (api: ApiClient, requestId: string, body: ApprovalAnswer): Promise<ApprovalRead> =>
  api.post(`/portal/approvals/${encodeURIComponent(requestId)}/answer`, { body: { ...body, files: [...body.files], markup: null }, schema: approvalSchema, idempotencyKey: newIdempotencyKey() })

/** One of the request's files, read once through the files route (presigned for 60 seconds). */
export async function approvalFileBytes(api: ApiClient, fileId: string): Promise<Uint8Array> {
  const { preview } = await previewLink(api, fileId)
  return readFromStore({ method: 'GET', url: preview.url, headers: preview.headers, expiresAt: preview.expiresAt })
}
