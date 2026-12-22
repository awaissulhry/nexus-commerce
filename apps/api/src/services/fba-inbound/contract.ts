/**
 * Step 4 Send to FBA (Owner 2026-10-07) — the FROZEN service signatures (Part A, stage 1).
 *
 * This file is the ONE import point for every caller outside the file that implements a function: routes, Claude's
 * tools, the worker, the resume cron, the status poll, and Part C's send service calling Part B's dispatch. The wire
 * shapes, the states and the box rule live in `@nexus/shared/fba-send`; this file adds the server-side signatures,
 * the error type, and the runtime names (queue, env switches, timings).
 *
 * Stage 1: every function is a STUB that throws `FbaSendError('NOT_BUILT')`. Each part, as its last edit, replaces the
 * stubs of ITS section below — and nothing else in this file — with a re-export of its own file, signatures unchanged:
 *   Part C → `export { readSendDraft, createSendPlan, confirmChoice, cancelPlan, retryPlan } from './send.service.js'`,
 *            `export { markShipped, markPlanShipped, labelsFor } from './ship.service.js'`, `export { readPlans, readPlan } from './read.service.js'`
 *   Part B → `export { dispatchFbaPlan } from './dispatch.js'`, `export { runFbaPlan } from './runner.js'`
 * Tests mock this module (`vi.mock('./contract.js')` / `'../services/fba-inbound/contract.js'`) to stand in for a part
 * that is not built yet (Part C mocks `dispatchFbaPlan`).
 *
 * Routes (Part C, `routes/fba-send.routes.ts`, zero Prisma; all under `/api/fba/inbound` → `F.inboundManage`):
 *   GET  /fba/inbound/send-draft?productIds=a,b&from=IT-MAIN&market=IT   → readSendDraft        → 200 FbaSendDraft
 *   GET  /fba/inbound/send-draft?planId=<draft>                          → readSendDraft        → 200 FbaSendDraft
 *        &readListing=1 also asks Amazon's listing for a unit weight nobody knows; `unitFactsBlocked` = this person may not save one
 *   POST /fba/inbound/drafts                    (Idempotency-Key)        → addToDraft           → 200 FbaCreateAnswer
 *   POST /fba/inbound/drafts/from-need          (Idempotency-Key)        → draftFromNeed        → 200 FbaDraftFromNeedAnswer
 *        (draft-from-need.service.ts, imported there and not re-exported here: it reads the need sum, which reads this folder)
 *   PATCH /fba/inbound/plans/:id                                         → updateDraft          → 200 FbaPlanView
 *   DELETE /fba/inbound/plans/:id                                        → deleteDraft          → 200 { planId, deleted }
 *   POST /fba/inbound/plans/:id/send            (Idempotency-Key)        → sendDraft            → 202 FbaCreateAnswer
 *   GET  /fba/inbound/plans?view=drafts|active|done&productId=&cursor=&limit= (or open=1) → readPlanList → 200 FbaPlanListAnswer
 *   GET  /fba/inbound/plans/:id                                          → readPlan             → 200 FbaPlanView | 404
 *   POST /fba/inbound/plans/:id/choice          (Idempotency-Key)        → confirmChoice        → 200 FbaPlanView
 *        FbaBookRequest: { shownPrice: { carrierCents, feeCents, currency } } = the price the button showed; none = refused
 *   POST /fba/inbound/plans/:id/cancel          (Idempotency-Key)        → cancelPlan           → 200 FbaPlanView
 *   POST /fba/inbound/plans/:id/retry           (Idempotency-Key)        → retryPlan            → 200 FbaPlanView
 *        { packingFee: { packingOptionId, feeCents, currency } } = the Owner accepts exactly this packing fee (nobody else, no other door)
 *   POST /fba/inbound/plans/:id/stop-run        (Idempotency-Key)        → stopAutoPlan         → 200 FbaPlanView
 *   POST /fba/inbound/plans/:id/shipped         (Idempotency-Key)        → markPlanShipped      → 200 FbaPlanShippedAnswer
 *        every shipment of the send; also 200 when one failed (`done: false`, its reason in its row). The next press: a new key.
 *   GET  /fba/inbound/shipments/:id/labels                               → labelsFor            → 200 FbaLabelsAnswer
 *   POST /fba/inbound/shipments/:id/shipped     (Idempotency-Key)        → markShipped          → 200 FbaPlanView
 * A thrown `FbaSendError` answers `httpStatus` with `{ ok: false, code, error: message, problems }`.
 * COMMAND_SCOPES (lib/command-idempotency.ts): '/api/fba/inbound/drafts' 'fba-draft-add', '/api/fba/inbound/drafts/from-need'
 * 'fba-draft-from-need', '/api/fba/inbound/plans/:id/send'
 * 'fba-plan-send', '/api/fba/inbound/plans/:id/choice' 'fba-plan-choice', '/api/fba/inbound/plans/:id/cancel' 'fba-plan-cancel', '/api/fba/inbound/plans/:id/retry'
 * 'fba-plan-retry', '/api/fba/inbound/plans/:id/shipped' 'fba-plan-shipped', '/api/fba/inbound/shipments/:id/shipped' 'fba-shipment-shipped'.
 *
 * Hard rules every body keeps: every Amazon call goes through the client → gateway (never `fetch`); Amazon writes only
 * when `NEXUS_ENABLE_FBA_INBOUND_SEND=1` (else the plan is HELD); CONFIRMING starts only from `confirmChoice` (a person's
 * click, or their approval in Nexus of Claude's request; `confirmedBy` set); Nexus never writes an FBA quantity (the Shipped movement is
 * FBA_TRANSFER_OUT at the From WAREHOUSE only); `fba.plan_changed` is published in the transaction that moves the plan.
 */
import type {
  FbaChoiceRequest, FbaCreateAnswer, FbaCreateRequest, FbaLabelsAnswer, FbaPlanListView, FbaPlanStatus, FbaPlanStep, FbaPlanView,
  FbaSendDraft, FbaSendProblem, FbaShippedRequest,
} from '@nexus/shared/fba-send'

/* ── who acts ─────────────────────────────────────────────────────────────────────────────────── */

/** Who acts. `actor` is what the audit trail and the step log name (the person's e-mail or id, as the Matrix doors do). */
export interface FbaActor {
  actor: string
  /** The person's user id; null for work no person started (a cron, a system run). */
  userId: string | null
  /** The signed-in person is the Owner of this business (from the session, never from a request body). Absent = no. Only the
   *  Owner accepts an Amazon fee above €0. */
  isOwner?: boolean
}
/** A person — required where only a person may act (confirming at Amazon is final). */
export type FbaPerson = FbaActor & { userId: string }
/** Where a plan (or its draft) was made: 'matrix' | 'claude' | 'automation' (`FBA_PLAN_SOURCES`, @nexus/shared/fba-send). */
export type { FbaPlanSource } from '@nexus/shared/fba-send'

export interface FbaSendDraftQuery {
  /** Ticked rows; a parent expands to its variations (a parent is never sent). 1..FBA_SEND_MAX_SKUS after expanding.
   *  Ignored with `planId` (the draft's own SKUs). */
  productIds: string[]
  /** A DRAFT: its own From, market, ready day, box, SKUs and lines (the FBA shipments page). */
  planId?: string | null
  /** StockLocation.code; absent = the business's default warehouse. */
  from?: string | null
  /** Market code; absent = the From country's market, else IT. */
  market?: string | null
  /** true = ask Amazon's listing for the SKUs whose unit weight is still not known (a live read; the window asks for it). */
  readListing?: boolean
}
export interface FbaPlansQuery {
  /** A product (or a family root: its variations count too); absent = every plan. */
  productId?: string | null
  /** true = only open plans (`isFbaPlanOpen`: drafts and under way) — the Matrix drawer. */
  open?: boolean
  /** One tab of the FBA shipments page; absent = every plan (or `open`). */
  view?: FbaPlanListView | null
  /** The `next` of the previous page. */
  cursor?: string | null
  /** 1..100, default 25. */
  limit?: number | null
}

/* ── errors ───────────────────────────────────────────────────────────────────────────────────── */

export type FbaSendErrorCode =
  | 'NOT_FOUND'          // no such plan / shipment (or not a Send-to-FBA plan)
  | 'REFUSED'            // the send does not pass sendProblems — `problems` lists the blocking ones
  | 'WRONG_STATE'        // not allowed in the plan's status (choice twice, cancel after Shipped, retry when not FAILED, …)
  | 'OPTION_UNKNOWN'     // the choice names an option / shipment / transport / window not in plan.options
  | 'OPTIONS_EXPIRED'    // Amazon's options expired — "Get new options" (retryPlan)
  | 'NEEDS_PERSON'       // confirming at Amazon needs a person's click
  | 'TRACKING_INVALID'   // Shipped: not one non-empty tracking number for every box of the shipment
  | 'LABELS_UNAVAILABLE' // no confirmed shipment / boxes yet, or Amazon gave no label link
  | 'DRAFT_EXISTS'       // the From + To of a draft edit already has another open draft
  | 'NOT_BUILT'          // stage-1 stub
  | 'VOID_WINDOW_CLOSED' // FB-17: now >= Amazon's voidableUntil — the booking is final
export const FBA_SEND_ERROR_HTTP: Readonly<Record<FbaSendErrorCode, number>> = {
  NOT_FOUND: 404, REFUSED: 400, WRONG_STATE: 409, OPTION_UNKNOWN: 400, OPTIONS_EXPIRED: 409, NEEDS_PERSON: 403,
  TRACKING_INVALID: 400, LABELS_UNAVAILABLE: 409, DRAFT_EXISTS: 409, NOT_BUILT: 501, VOID_WINDOW_CLOSED: 409,
}
export class FbaSendError extends Error {
  constructor(readonly code: FbaSendErrorCode, message: string, readonly problems: FbaSendProblem[] = []) {
    super(message)
    this.name = 'FbaSendError'
  }
  get httpStatus(): number {
    return FBA_SEND_ERROR_HTTP[this.code]
  }
}

/* ── runtime names (Part B) ───────────────────────────────────────────────────────────────────── */

/** BullMQ queue name (`lib/queue.ts` `fbaInboundQueue`), one job per plan. */
export const FBA_INBOUND_QUEUE = 'fba-inbound'
/** The job id of a plan's run (no ":" — the lib/bullmq-job-ids rule). */
export const fbaPlanJobId = (planRowId: string): string => `fba-plan-${planRowId}`
/** Amazon writes (every POST/PUT of the inbound client) only when this is '1'; off → the plan is HELD. Reads unaffected. */
export const FBA_WRITES_ENV = 'NEXUS_ENABLE_FBA_INBOUND_SEND'
/** FB-18: pallet (LTL) quotes and a person's pallet booking only when this is '1' (default off) AND the market's pallet
 *  path is confirmed (FbaMarketSetting.palletPcpConfirmed). Off → every pallet door answers its held words. */
export const FBA_PALLET_QUOTES_ENV = 'NEXUS_ENABLE_FBA_PALLET_QUOTES'
export const fbaPalletQuotesEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env[FBA_PALLET_QUOTES_ENV] === '1'
/** The fake Amazon behind the client's transport seam; honoured only off production on a loopback `*test*` database. */
export const FBA_FAKE_ENV = 'NEXUS_FBA_INBOUND_FAKE'
/** '0' switches the resume cron off. */
export const FBA_RESUME_ENV = 'NEXUS_FBA_INBOUND_RESUME'
/** The claim's lease: `nextCheckAt = now + FBA_LEASE_MS`, bumped after every Amazon call. */
export const FBA_LEASE_MS = 120_000
/** An operation still IN_PROGRESS after the in-job polls → `nextCheckAt = now + FBA_RECHECK_MS`, the job exits. */
export const FBA_RECHECK_MS = 60_000
/** In-job polls of getInboundOperationStatus, in seconds (~80 s in all). */
export const FBA_POLL_SECONDS = [2, 3, 5, 8, 13, 20, 30] as const
/** The job's own spacing between Amazon POST/PUTs (Amazon: 2 rps, burst 2). */
export const FBA_POST_SPACING_MS = 600

/** What one run of the job did. */
export interface FbaRunOutcome {
  /** false = another run holds the lease, or the plan is in no claimable state: nothing ran. */
  claimed: boolean
  /** The plan's status / step when the run ended (null when not claimed or not found). */
  status: FbaPlanStatus | null
  step: FbaPlanStep | null
  /** When the job should run again (resume cron / next dispatch); null = it waits for a person, or is done. */
  nextCheckAt: Date | null
}

function notBuilt(name: string): never {
  throw new FbaSendError('NOT_BUILT', `fba-inbound/contract: ${name} is not built yet (Step 4 Part A stage 1 stub)`)
}

/* ══ Part C — send / read / ship (built 2026-10-07; signatures unchanged, rules in each function's JSDoc there). ══════ */

export { readSendDraft, createSendPlan, confirmChoice, cancelPlan, retryPlan, stopAutoPlan } from './send.service.js'
export { addToDraft, updateDraft, deleteDraft, sendDraft } from './draft.service.js'
export { markShipped, markPlanShipped, labelsFor } from './ship.service.js'
export { readPlans, readPlan, readPlanList } from './read.service.js'
export { readPlanDetail } from './plan-detail.service.js'

/* ══ Part B — the job (built 2026-10-07; signatures unchanged, rules in each function's JSDoc there). ════════════════ */

export { dispatchFbaPlan } from './dispatch.js'
export { runFbaPlan } from './runner.js'
