import { z } from 'zod'
import type { AddressRead } from '@nexus/factory-domain/parties/address-approval'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { COUNTER_STATES } from '@nexus/factory-domain/sales/change-requests/counter'
import { ORDER_REQUEST_KINDS, REQUEST_STATUSES } from '@nexus/factory-domain/sales/change-requests/rules'
// B-SA-046b: which pieces a design change is for.
import { DESIGN_APPLIES_TO } from '@nexus/factory-domain/sales/change-requests/rules'
// F-SA-241: the apply plan's steps, teams and outcomes; the accept's extra pieces.
import { APPLY_STEP_KINDS, APPLY_STEP_STATES, APPLY_TEAMS, OUTCOME_NEEDS } from '@nexus/factory-domain/sales/change-requests/apply-plan'
import { EXTRA_OUTCOMES, WORK_ORDER_CHANGE_KINDS, type ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/**
 * F-PR-08 — a customer's requests in Home › Approvals, every call (production plan §3 "Brand asks, we decide", §5 "Home › Approvals:
 * the one place brand requests are answered"; lead picks L4, L26; review fixes R-08, R-23, R-64). Each answer's shape is checked
 * (unknown fields dropped; a field the API adds never breaks the page). Money comes in minor units and only with the price grain:
 * the API leaves the key out for a reader without it, so every amount here is optional — and the web never sends a fee without it.
 *
 *   read      GET /production/brand-requests?status=WAITING (B-PR-26; orders.view or workorders.view over the request's company AND
 *             customer: the brand wall is the API's — a person limited to some customers gets only theirs, PW-H01); never a
 *             customer filter from here. GET …/:requestId (the request, our counter's approval, its batch's others), GET
 *             …/:requestId/impact (what the customer saw at Send and the same read now), GET ?batchId= (a batch's requests).
 *             Another customer's request answers 404 "not found" in words that name nobody (PW-H01b).
 *   answer    CHANGE, CANCEL, SPLIT_SHIPMENT: Sales' POST /sales/change-requests/:id/accept|refuse (orders.manage); RUSH, HOLD,
 *             RESUME, SAMPLE_ROUND: POST /production/brand-requests/:id/accept|refuse (B-PR-27a/b; RUSH {rushFloor}: "Accept as
 *             urgent" or "Accept and rush the floor"); every kind but a resume: POST …/:id/counter ("Suggest something else");
 *             a batch: POST /production/brand-requests/batches/:batchId/accept|refuse {items [{requestId, version}]} (B-PR-46a),
 *             each request at the version read, through its own kind's path.
 */

const words = z.object({ it: z.string(), en: z.string() })
export type Words = z.infer<typeof words>
const named = z.object({ code: z.string(), name: z.string() })
const price = z.number().optional()

export { ORDER_REQUEST_KINDS, REQUEST_STATUSES }
export type OrderRequestKind = (typeof ORDER_REQUEST_KINDS)[number]
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

const cellSchema = z.object({
  lineId: z.string(),
  seq: z.number(),
  style: named.nullable(),
  colourway: named.nullable(),
  /** null: the line as a whole (a line cancelled). */
  size: z.string().nullable(),
  /** The pieces when it was asked, and the pieces asked (0: none). */
  before: z.number(),
  asked: z.number(),
  askedColourway: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable().optional(),
})
export type RequestCell = z.infer<typeof cellSchema>

/** The impact of an ask (what is frozen, priced or not — never an amount —, the earliest date), kept at Send or read now. */
export const impactSchema = z.object({
  kind: z.enum(ORDER_REQUEST_KINDS),
  frozen: z.array(z.object({ field: z.string(), lineId: z.string().nullable(), line: z.string().nullable(), size: z.string().nullable(), state: z.string(), words })),
  blocked: z.boolean(),
  priced: z.boolean(),
  pricedWords: words.nullable(),
  earliest: z.object({ date: z.string().nullable(), partial: z.boolean(), meetsWanted: z.boolean().nullable(), words }).nullable(),
  notes: z.array(words),
  words,
  // B-SA-046b: a design change: the pieces not started yet, or also the pieces already made (null or left out: another kind).
  appliesTo: z.enum(DESIGN_APPLIES_TO).nullable().optional(),
})
export type RequestImpact = z.infer<typeof impactSchema>

/** owr-s3-asks: the percent and its words are prices, as the amount: absent for a reader without the price right. */
const cancelFeeSchema = z.object({ pct: z.string().nullable().optional(), words: words.optional(), currency: z.string(), totalFee: price })

/** Our counter-offer on the request (the fee: a price, dropped without the grain; `priced` says one applies). */
const counterSchema = z.object({
  approvalRequestId: z.string(),
  at: z.string(),
  date: z.string().nullable(),
  fee: z.number().nullable().optional(),
  note: z.string().nullable(),
  priced: z.boolean(),
  offer: words,
  state: z.enum(COUNTER_STATES),
  words,
  // F-OC-103 (B-OC-003): the day our counter-offer lapses (its approval's due) — absent until the server sends it: no lapse day said.
  dueAt: z.string().nullable().optional(),
})

/** One customer request as the office reads it (the customer's view of it + who answers its kind, where, what this reader may do). */
export const brandRequestSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  orderNumber: z.string(),
  customerRef: z.string().nullable(),
  /** The delivery addresses the customer added that an Accept is the yes to. */
  newAddresses: z.array(z.object({ id: z.string(), version: z.number().int(), words: z.string() })).optional(),
  kind: z.enum(ORDER_REQUEST_KINDS),
  status: z.enum(REQUEST_STATUSES),
  askedAt: z.string(),
  cells: z.array(cellSchema),
  wholeOrder: z.boolean(),
  requestedDate: z.string().nullable(),
  shipTo: z.object({ id: z.string().nullable(), label: z.string() }).nullable(),
  /** Another address for the order: the pieces that have left already, to the old one. */
  leftAlready: z.number().int().optional(),
  reasonCode: z.string().nullable(),
  reasonWords: words.nullable(),
  /** The customer's own words. */
  note: z.string().nullable(),
  /** Our words to the customer (never who answered, on their side). */
  answer: z.string().nullable(),
  answeredAt: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  cancelFee: cancelFeeSchema.nullable(),
  impact: impactSchema.nullable(),
  sampleKind: z.string().nullable(),
  batchId: z.string().nullable(),
  counter: counterSchema.nullable(),
  version: z.number(),
  companyId: z.string(),
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  askedBy: z.string().nullable(),
  answeredBy: z.string().nullable(),
  /** The permission that answers this kind (orders.manage, production.brand.manage, sales.samples.manage). */
  answeredWith: z.string(),
  /** Where its accept goes: SALES (/sales/change-requests) or PRODUCTION (/production/brand-requests). */
  answeredIn: z.enum(['SALES', 'PRODUCTION']),
  acceptWords: words,
  waitingOn: z.enum(['US', 'CUSTOMER']).nullable(),
  standing: words,
  may: z.object({ accept: z.boolean(), refuse: z.boolean(), counter: z.boolean(), counterWithPrice: z.boolean() }),
  batch: z.object({ id: z.string(), count: z.number(), waiting: z.number() }).nullable(),
  // F-SA-244 (B-SA-048): the ask's own message in the order's conversation (null: asked before it) — its card draws the live chip.
  askMessageId: z.string().nullable().optional(),
})
export type BrandRequest = z.infer<typeof brandRequestSchema>

const listSchema = z.object({
  asOf: z.string(),
  items: z.array(brandRequestSchema),
  count: z.number(),
  waitingByKind: z.array(z.object({ kind: z.enum(ORDER_REQUEST_KINDS), count: z.number() })),
})
export type BrandRequestList = z.infer<typeof listSchema>

/** At most what the API reads in one page (its READ_CAP). */
export const REQUEST_READ_LIMIT = 200

/**
 * What waits (OPEN and COUNTERED), oldest first, as far as this reader reaches: the inbox's 'Customer request' source. No customer,
 * company or kind filter is sent: the API's wall decides whose requests come back (PW-H01).
 */
export async function listWaitingRequests(api: ApiClient, signal?: AbortSignal): Promise<BrandRequestList> {
  const page = (offset: number) => api.get('/production/brand-requests', { query: { status: 'WAITING', limit: REQUEST_READ_LIMIT, offset: offset || undefined }, schema: listSchema, signal })
  let answer = await page(0)
  // N33: every page (at most five), so the inbox's filter bar looks in every waiting request.
  for (let read = 1; read < 5 && answer.items.length >= read * REQUEST_READ_LIMIT; read += 1) answer = { ...answer, items: [...answer.items, ...(await page(read * REQUEST_READ_LIMIT)).items] }
  return answer
}

// ---- F-SA-236 (sales page plan N2, N3, P5): one order's requests, every state — the sales order page's Changes tab (waiting ones on
// top, the rest in its history). The same walled read (the API decides whose requests come back); `orderId` only narrows it.
export async function listOrderRequests(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<BrandRequest[]> {
  return (await api.get('/production/brand-requests', { query: { orderId, status: 'ALL', limit: REQUEST_READ_LIMIT }, schema: listSchema, signal })).items
}
// ---- end F-SA-236

/** One batch's requests, every state (the batch window lists them all, the answered ones with their state). */
export async function listBatch(api: ApiClient, batchId: string, signal?: AbortSignal): Promise<BrandRequest[]> {
  return (await api.get('/production/brand-requests', { query: { batchId, status: 'ALL', limit: REQUEST_READ_LIMIT }, schema: listSchema, signal })).items
}

const recordSchema = z.object({
  asOf: z.string(),
  request: brandRequestSchema,
  /** Our counter-offer's approval request and the customer's answer (their words, the name they signed). */
  counterApproval: z.object({ id: z.string(), status: z.string(), dueAt: z.string(), answeredAt: z.string().nullable(), typedName: z.string().nullable(), answer: z.string().nullable(), wordsHeld: z.boolean().optional() }).nullable(),
  /** The other requests of its batch the reader reaches. */
  batch: z.array(z.object({ id: z.string(), orderId: z.string(), orderNumber: z.string(), status: z.enum(REQUEST_STATUSES), version: z.number() })),
})
export type RequestRecord = z.infer<typeof recordSchema>

const requestPath = (requestId: string) => `/production/brand-requests/${encodeURIComponent(requestId)}`

export function getRequest(api: ApiClient, requestId: string, signal?: AbortSignal): Promise<RequestRecord> {
  return api.get(requestPath(requestId), { schema: recordSchema, signal })
}

const workOrderSeen = z.object({ id: z.string(), number: z.string(), status: z.string(), held: z.boolean(), mixed: z.boolean() })

const impactReadSchema = z.object({
  asOf: z.string(),
  request: z.object({ id: z.string(), kind: z.enum(ORDER_REQUEST_KINDS), status: z.enum(REQUEST_STATUSES), version: z.number() }),
  /** What the customer saw before Send (null: asked before the impact was kept). */
  kept: impactSchema.nullable(),
  /** The same impact read now. */
  now: impactSchema,
  /** The order's work orders this reader reaches; the others only counted (never named). */
  workOrders: z.array(workOrderSeen),
  workOrdersNotShown: z.number(),
  cancelFee: cancelFeeSchema.nullable(),
})
export type RequestImpactRead = z.infer<typeof impactReadSchema>

export function getImpact(api: ApiClient, requestId: string, signal?: AbortSignal): Promise<RequestImpactRead> {
  return api.get(`${requestPath(requestId)}/impact`, { schema: impactReadSchema, signal })
}

// ---- answers --------------------------------------------------------------------------------------------------------------------

const acceptedWorkOrder = z.object({ id: z.string(), number: z.string(), status: z.string(), changed: z.boolean() })
export type AcceptedWorkOrder = z.infer<typeof acceptedWorkOrder>

/** What a production accept did (B-PR-27a/b): the work orders paused or resumed, the urgency, the rush, the re-promise, the round. */
const doneSchema = z.object({
  kind: z.enum(ORDER_REQUEST_KINDS),
  paused: z.array(acceptedWorkOrder),
  resumed: z.array(acceptedWorkOrder),
  urgency: z.object({ urgency: z.enum(['URGENT', 'REGULAR']), already: z.boolean(), use: z.object({ words }) }).nullable(),
  rushed: z.array(acceptedWorkOrder),
  rushSkipped: words.nullable(),
  repromise: z.object({ proposals: z.array(z.object({ id: z.string() })), skipped: z.array(z.object({ orderLineId: z.string(), seq: z.number(), words })) }).nullable(),
  sampleRound: z.object({ id: z.string(), number: z.string(), kind: z.string() }).nullable(),
  words,
})
export type AcceptDone = z.infer<typeof doneSchema>

/** Sales' accept (a change, a cancel, ship what is ready): the order cancelled or not, the split's re-promise in words. */
const salesAcceptSchema = z.object({
  orderCancelled: z.boolean(),
  split: z.object({ shipComplete: z.boolean(), proposals: z.array(z.object({ id: z.string() })), skipped: z.array(z.object({ orderLineId: z.string(), seq: z.number(), words })), words }).nullable(),
  // F-SA-241 (B-SA-042, B-SA-047): the work-order changes the accept proposed, its extra pieces and their outcome, the style changes
  // a design change raised (optional: an older answer leaves them out).
  workOrders: z
    .object({
      proposed: z.array(z.object({ id: z.string(), kind: z.enum(WORK_ORDER_CHANGE_KINDS), workOrderId: z.string().nullable(), number: z.string().nullable() })),
      extra: z.array(z.object({ workOrderSizeId: z.string(), salesOrderLineId: z.string(), size: z.string(), count: z.number(), words })),
      extraOutcome: z.enum(EXTRA_OUTCOMES).nullable(),
      // F-OP-116 (B-OP-012, R-17): the changes Accept carried out in its own command (the window never applies them again).
      applied: z.array(z.object({ changeId: z.string() })).optional(),
    })
    .optional(),
  styleChanges: z.array(z.object({ id: z.string(), number: z.string(), style: z.object({ id: z.string(), code: z.string(), name: z.string() }) })).optional(),
})
export type SalesAccept = z.infer<typeof salesAcceptSchema>

export interface AcceptBody {
  readonly version: number
  /** Our words to the customer (optional on an accept). */
  readonly answer: string | null
  /** Sales' accept: why, as the order and its history keep it (left out: the ask's own words). */
  readonly reason?: string
  /** RUSH only: "Accept and rush the floor" (true) or "Accept as urgent" (false). */
  readonly rushFloor?: boolean
  /** F-SA-241 (B-SA-042, R1): what happens to the pieces already cut beyond the new figures (Sales' accept; required when it leaves some). */
  readonly extraOutcome?: ExtraOutcome | null
  /** owr-ov-b4 (BLOCKS B49; the override kit): a colour already cut, accepted anyway — the reason (Sales' accept). */
  readonly override?: OverrideInput
  /** The new delivery addresses the window showed, each at the version it showed. */
  readonly addressesRead?: readonly AddressRead[]
}

const answerOrNull = (answer: string | null): string | null => (answer && answer.trim() ? answer.trim() : null)

/** A production kind's accept (RUSH, HOLD, RESUME, SAMPLE_ROUND) — it carries the ask out in one command. */
export async function acceptProduction(api: ApiClient, requestId: string, body: AcceptBody, idempotencyKey: string = newIdempotencyKey()): Promise<AcceptDone> {
  const sent = { version: body.version, answer: answerOrNull(body.answer), ...(body.rushFloor !== undefined ? { rushFloor: body.rushFloor } : {}) }
  return (await api.post(`${requestPath(requestId)}/accept`, { body: sent, schema: z.object({ done: doneSchema }), idempotencyKey })).done
}

/** Sales' accept (CHANGE, CANCEL, SPLIT_SHIPMENT): the amendment, the cancel or close-short, ship what is ready. */
export function acceptSales(api: ApiClient, requestId: string, body: AcceptBody, idempotencyKey: string = newIdempotencyKey()): Promise<SalesAccept> {
  // F-SA-241: the extra pieces' outcome goes only when one is chosen (an accept that leaves none sends nothing).
  const sent = { version: body.version, answer: answerOrNull(body.answer), ...(body.reason ? { reason: body.reason } : {}), ...(body.extraOutcome ? { extraOutcome: body.extraOutcome } : {}), ...(body.override ? { override: body.override } : {}), ...(body.addressesRead && body.addressesRead.length > 0 ? { addressesRead: body.addressesRead } : {}) }
  return api.post(`/sales/change-requests/${encodeURIComponent(requestId)}/accept`, { body: sent, schema: salesAcceptSchema, idempotencyKey })
}

// ---- F-SA-241 (sales page plan P5, P6', R1, R8; 14-change-flow §3.2 items 4 and 6, §3.4; B-SA-045): the review window's apply plan ----
/**
 * GET /sales/change-requests/:requestId/apply-plan (orders.view over the request's order; else 404 in the words of an unknown id):
 * "On the floor now" (the order's OWN cells, withheld without workorders.view — `withheld: ['floor']`), the extra pieces cut beyond
 * the new figures with the three outcomes and what each needs, and "What happens next" — numbered steps, the same before Accept (what
 * accepting would do) and after it (what was done, what is still open). Ids, counts and words only; never another customer.
 */
const stepRef = z.object({ type: z.string(), id: z.string(), number: z.string().nullable() })

export const applyPlanSchema = z.object({
  asOf: z.string(),
  /** `cancelsOrder`: Accept cancels the whole order (false once some of it shipped: Accept closes the rest). An older server sends none. */
  request: z.object({ id: z.string(), kind: z.enum(ORDER_REQUEST_KINDS), status: z.enum(REQUEST_STATUSES), version: z.number(), orderId: z.string(), orderNumber: z.string(), cancelsOrder: z.boolean().optional() }),
  /** Why there are no steps (refused, withdrawn, a production ask); null: the steps say it. */
  words: words.nullable(),
  floor: z
    .object({
      cells: z.array(
        z.object({
          lineId: z.string(),
          seq: z.number(),
          size: z.string().nullable(),
          ordered: z.number(),
          asked: z.number().nullable(),
          inWorkOrders: z.number(),
          cut: z.number().nullable(),
          sewn: z.number().nullable(),
          packed: z.number(),
        }),
      ),
      inWork: z.object({ bundles: z.number(), stage: z.string().nullable(), words: words.nullable() }),
      workOrdersLeftOut: z.number(),
    })
    .nullable(),
  withheld: z.array(z.string()),
  extra: z.object({
    pieces: z.array(z.object({ lineId: z.string(), seq: z.number(), size: z.string(), count: z.number(), words })),
    total: z.number(),
    outcomes: z.array(z.object({ outcome: z.enum(EXTRA_OUTCOMES), words, needs: z.enum(OUTCOME_NEEDS).nullable(), needsWords: words.nullable(), mayChoose: z.boolean() })),
    chosen: z.enum(EXTRA_OUTCOMES).nullable(),
    needsOutcome: z.boolean(),
    words: words.nullable(),
  }),
  next: z.array(
    z.object({
      seq: z.number(),
      kind: z.enum(APPLY_STEP_KINDS),
      state: z.enum(APPLY_STEP_STATES),
      team: z.enum(APPLY_TEAMS),
      person: z.object({ id: z.string(), name: z.string() }).nullable(),
      words,
      why: words.nullable(),
      mayDoNow: z.boolean(),
      ref: stepRef.nullable(),
      workOrder: z.object({ id: z.string(), number: z.string() }).nullable(),
      cells: z.array(z.object({ seq: z.number(), size: z.string(), from: z.number(), to: z.number() })),
      extra: z.number(),
      /** The work order's bundles in work on the step's cells (null: a new work order, or one the reader does not reach). */
      bundles: z.number().nullable().optional(),
    }),
  ),
  live: z.object({ events: z.array(z.string()) }),
})
export type ApplyPlan = z.infer<typeof applyPlanSchema>
export type ApplyPlanStep = ApplyPlan['next'][number]
export type ExtraOutcomeOption = ApplyPlan['extra']['outcomes'][number]

export function getApplyPlan(api: ApiClient, requestId: string, signal?: AbortSignal): Promise<ApplyPlan> {
  return api.get(`/sales/change-requests/${encodeURIComponent(requestId)}/apply-plan`, { schema: applyPlanSchema, signal })
}
// ---- end F-SA-241

/** A refusal with the words the customer reads (required): Sales' route for its kinds, production's for the others. */
export async function refuseRequest(api: ApiClient, request: Pick<BrandRequest, 'id' | 'answeredIn'>, body: { readonly version: number; readonly answer: string }, idempotencyKey: string = newIdempotencyKey()): Promise<void> {
  const path = request.answeredIn === 'SALES' ? `/sales/change-requests/${encodeURIComponent(request.id)}/refuse` : `${requestPath(request.id)}/refuse`
  await api.post(path, { body: { version: body.version, answer: body.answer.trim() }, schema: z.object({ request: z.object({ id: z.string() }) }), idempotencyKey })
}

export interface CounterBody {
  readonly version: number
  /** The date we offer (from today on), or null. */
  readonly date: string | null
  /** A price in minor units of the order's currency (0: explicitly free) — only from a reader with the price grain; else left out. */
  readonly fee?: number
  /** Our words to the customer. */
  readonly note: string | null
}

/** "Suggest something else": a counter-offer the customer answers in Waiting for you (B-PR-26). */
export function counterRequest(api: ApiClient, requestId: string, body: CounterBody, idempotencyKey: string = newIdempotencyKey()): Promise<{ approvalRequestId: string }> {
  const sent = { version: body.version, date: body.date, note: body.note, ...(body.fee !== undefined ? { fee: body.fee } : {}) }
  return api.post(`${requestPath(requestId)}/counter`, { body: sent, schema: z.object({ approvalRequestId: z.string() }), idempotencyKey })
}

// ---- a customer's batch (B-PR-46a) -----------------------------------------------------------------------------------------------

const batchAnswerSchema = z.object({
  batchId: z.string(),
  results: z.array(z.object({ requestId: z.string(), orderId: z.string(), orderNumber: z.string(), done: z.boolean(), words: words.nullable(), problem: z.object({ code: z.string(), message: z.string() }).nullable() })),
  notFound: z.number(),
})
export type BatchAnswer = z.infer<typeof batchAnswerSchema>

export interface BatchItem {
  readonly requestId: string
  readonly version: number
}

/** Accept all the named requests of one batch, each at the version read and through its own kind's accept (RUSH: rushFloor). */
export function acceptBatch(api: ApiClient, batchId: string, body: { readonly items: readonly BatchItem[]; readonly answer: string | null; readonly rushFloor?: boolean }, idempotencyKey: string = newIdempotencyKey()): Promise<BatchAnswer> {
  const sent = { items: body.items.map((item) => ({ requestId: item.requestId, version: item.version })), answer: answerOrNull(body.answer), ...(body.rushFloor !== undefined ? { rushFloor: body.rushFloor } : {}) }
  return api.post(`/production/brand-requests/batches/${encodeURIComponent(batchId)}/accept`, { body: sent, schema: batchAnswerSchema, idempotencyKey })
}

/** Refuse all the named requests of one batch with the same words the customer reads. */
export function refuseBatch(api: ApiClient, batchId: string, body: { readonly items: readonly BatchItem[]; readonly answer: string }, idempotencyKey: string = newIdempotencyKey()): Promise<BatchAnswer> {
  return api.post(`/production/brand-requests/batches/${encodeURIComponent(batchId)}/refuse`, { body: { items: body.items.map((item) => ({ requestId: item.requestId, version: item.version })), answer: body.answer.trim() }, schema: batchAnswerSchema, idempotencyKey })
}
