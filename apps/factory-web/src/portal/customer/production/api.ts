import { z } from 'zod'
import { BRAND_HEALTHS, HEALTH_REASON_CODES } from '@nexus/factory-domain/production-brand/health'
import { PRODUCTION_SHARE_LEVELS } from '@nexus/factory-domain/production-brand/levels'
import { APPROVAL_STATES, BRAND_GATE_KINDS, BRAND_GATE_STATES, BRAND_HOLD_READS } from '@nexus/factory-domain/production-brand/portal-read'
import { BRAND_STAGES } from '@nexus/factory-domain/production-brand/stages'
import { BRAND_URGENCIES, URGENCY_BATCH_MAX, URGENCY_OUTCOMES } from '@nexus/factory-domain/production-brand/urgency'
import { BRAND_SIDES } from '@nexus/factory-domain/production-brand/waiting'
import { PROMISE_REASON_CODES } from '@nexus/factory-domain/sales/portal-orders/promise'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { fileNameOf } from '../orders/api'
// ---- F-PR-12c: + Quality & photos (B-PR-19)
import { BRAND_CHECK_KINDS, DEFECT_CLASSES, FINAL_STATES } from '@nexus/factory-domain/production-brand/quality-read'
import { previewLink } from '../../../record-panels/files/api'
import { readFromStore } from '../../../record-panels/store'
// ---- end F-PR-12c

/**
 * F-PR-11 / F-PR-12a — every call of the customer's own production (production plan §4, §5; the API is B-PR-18 and B-PR-22a,
 * apps/factory-api modules/production/brand-portal), each answer checked against the API's contracts:
 *
 *   GET  /portal/production[?chip&q]            My production: its orders in production in ITS order (Urgent by its own
 *                                               order, then Regular by the day sent), the chips with counts, "2 of 3 urgent
 *                                               used" (its own open orders only), every row (no page, no cut)
 *   GET  /portal/production/board[?chip&q]      N20: the same orders as a board (lanes by department, or by plain stage)
 *   GET  /portal/production?format=csv          "Export": the same rows as a file the server writes in its own scope
 *   GET  /portal/production/:orderId            one order's production (order › Overview), by its level
 *   GET  /portal/production/:orderId/quality    F-PR-12c: the quality of its own goods (level Quality & photos), + its report PDF
 *   POST /portal/production/urgency             Mark urgent / Mark regular (one or many of its own orders)
 *   PUT  /portal/production/urgent-order        its Urgent list in a new order (the Urgent order dialog)
 *   POST /portal/production/urgency/undo        puts one of its own batches back
 *
 * No money, no person of ours, no note, no queue place, no line, no work order and no other customer ever comes in these
 * answers (the API's wall, PW-15); the web reads only what it uses, so a field the API adds never breaks the page. A section
 * the customer's level does not share is null: it is not drawn. Days are calendar days (`YYYY-MM-DD`), times UTC instants.
 * Every write carries an Idempotency-Key.
 */

export { BRAND_STAGES, BRAND_URGENCIES, URGENCY_BATCH_MAX, URGENCY_OUTCOMES }
export type BrandStageCode = (typeof BRAND_STAGES)[number]
export type BrandUrgencyCode = (typeof BRAND_URGENCIES)[number]
export type UrgencyOutcome = (typeof URGENCY_OUTCOMES)[number]

/** The chips of My production (the API's PRODUCTION_CHIPS; URGENT only while the customer's urgency is on). */
export const PRODUCTION_CHIPS = ['ALL', 'URGENT', 'WAITING_ON_YOU', 'AT_RISK', 'LATE', 'ON_HOLD', 'READY'] as const
export type ProductionChip = (typeof PRODUCTION_CHIPS)[number]
export const isProductionChip = (value: unknown): value is ProductionChip => typeof value === 'string' && (PRODUCTION_CHIPS as readonly string[]).includes(value)

const words = z.object({ it: z.string(), en: z.string() })
export type Words = z.infer<typeof words>
const live = z.object({ events: z.array(z.string()) })
/** The customer's own running number of the order ("Your order 12"); the office's series is never drawn (B-TH-303). */
const yourNumber = z.object({ seq: z.number(), words }).nullable()
/**
 * The office's own number of an order: never drawn (B-TH-303). owr-s3-11 (plan § 5 walls): the API sends null in every portal answer;
 * a text here would still never be drawn (the production tests feed one to prove it).
 */
const officeNumber = z.string().nullable()
const named = z.object({ code: z.string(), name: z.string() })

const stage = z.object({
  code: z.enum(BRAND_STAGES),
  words,
  since: z.string().nullable(),
  next: z.object({ code: z.enum(BRAND_STAGES), words }).nullable(),
})

const health = z.object({
  code: z.enum(BRAND_HEALTHS),
  words,
  /** A person's raise to At risk: its curated reason code (never the office's note). */
  reason: z.object({ code: z.enum(HEALTH_REASON_CODES), words }).nullable(),
})
export type ProductionHealth = z.infer<typeof health>

const waiting = z.object({ code: z.enum(BRAND_SIDES), words, since: z.string().nullable() })
export type ProductionWaiting = z.infer<typeof waiting>

const urgency = z.object({
  code: z.enum(BRAND_URGENCIES),
  words,
  /** Its place in the customer's OWN urgent list (1 first); never a place in our plan. */
  urgentRank: z.number().nullable(),
  asked: z.boolean(),
  askedWords: words.nullable(),
  byUs: z.boolean(),
  byUsWords: words.nullable(),
  locked: z.boolean(),
  lockWords: words.nullable(),
})
export type Urgency = z.infer<typeof urgency>

const urgentUse = z.object({ used: z.number(), max: z.number(), agreed: z.number(), left: z.number(), over: z.boolean(), words })
export type UrgentUse = z.infer<typeof urgentUse>

const marks = z.object({ onHold: z.boolean(), paused: z.boolean(), partlyShipped: z.boolean(), changePending: z.boolean(), words: z.array(words) })
export type ProductionStage = z.infer<typeof stage>

const next = z.object({
  kind: z.enum(['STAGE', 'GATE']),
  stage: z.enum(BRAND_STAGES).nullable(),
  gate: z.enum(BRAND_GATE_KINDS).nullable(),
  date: z.string().nullable(),
  words,
})

const count = z.object({ done: z.number(), of: z.number(), words })

// ---- F-PR-24: the state of the problems it reported on the order (B-PR-18's `problem`, R-42/R-43). Its words are drawn by the web
// (the customer's own number for "Answered in your order 13"; the API's words name the office's series): only the facts are kept.
const problemState = z.object({
  state: z.enum(['WAITING_ON_US', 'ANSWERED', 'ANSWERED_IN']),
  since: z.string().nullable(),
  on: z.string().nullable(),
  /** ANSWERED_IN: its own order whose thread holds our answer (its PO and its own number are drawn, the office's never). */
  inOrder: z.object({ id: z.string(), number: officeNumber, customerRef: z.string().nullable(), yourNumber }).nullable(),
})
export type ProblemState = z.infer<typeof problemState>
// ---- end F-PR-24

export const productionRowSchema = z.object({
  id: z.string(),
  customerRef: z.string().nullable(),
  /** The office's own number: never drawn (B-TH-303); null from the API (owr-s3-11). */
  number: officeNumber,
  yourNumber,
  orderedOn: z.string(),
  styles: z.array(named),
  pieces: z.number(),
  promiseDate: z.string().nullable(),
  originalPromiseDate: z.string().nullable(),
  promiseMoved: z.boolean(),
  stage: stage.nullable(),
  health: health.nullable(),
  waiting,
  marks,
  urgency: urgency.nullable(),
  next: next.nullable(),
  count: count.nullable(),
  problem: problemState.nullable().optional(), // F-PR-24
  /** F-MS-105 (the API's B-MS-007, R8): cutting REALLY started (the floor's cut facts, never the stage); absent: an older answer. */
  cutStarted: z.boolean().optional(),
})
export type ProductionRow = z.infer<typeof productionRowSchema>

const levelFields = {
  level: z.enum(PRODUCTION_SHARE_LEVELS),
  levelWords: words,
  urgencyOn: z.boolean(),
  urgentUse: urgentUse.nullable(),
}

export const productionListSchema = z.object({
  asOf: z.string(),
  ...levelFields,
  chip: z.enum(PRODUCTION_CHIPS),
  chips: z.array(z.object({ chip: z.enum(PRODUCTION_CHIPS), count: z.number(), words })),
  count: z.number(),
  items: z.array(productionRowSchema),
  live,
})
export type ProductionList = z.infer<typeof productionListSchema>

/** `f`: the filter bar (N33), one term for the List, the Board and the file. */
export const fetchProduction = (api: ApiClient, query: { chip?: ProductionChip | null; q?: string | null; f?: string | null }, signal?: AbortSignal): Promise<ProductionList> =>
  api.get('/portal/production', { query: { chip: query.chip ?? undefined, q: query.q?.trim() ? query.q.trim() : undefined, f: query.f || undefined }, schema: productionListSchema, signal })

// ---- N20 (owner round 2026-12-17, session 6): GET /portal/production/board — the list's own answer and its lanes
const boardLane = z.object({
  key: z.string(),
  /** A plain stage's lane (level Status: the five; else Ready to ship); null: a department's. */
  stage: z.object({ code: z.enum(BRAND_STAGES), words }).nullable(),
  department: z.object({ name: words, shortName: words, tone: z.string(), icon: z.string() }).nullable(),
  /** Its own orders with pieces here (`orderId`: a row of `items`); `pieces` null: the level shares no count. */
  cards: z.array(z.object({ orderId: z.string(), pieces: z.number().nullable() })),
})
export type ProductionBoardLane = z.infer<typeof boardLane>

export const productionBoardSchema = productionListSchema.extend({
  lanes: z.array(boardLane),
  /** The orders of `items` in no lane. */
  unplaced: z.array(z.string()),
  /** Pieces of each order that can go into a new package now; an older answer says none. */
  sendable: z.array(z.object({ orderId: z.string(), pieces: z.number() })).default([]),
  /** The board does not hold every piece (one order has more work than a board counts). */
  more: z.boolean(),
})
export type ProductionBoard = z.infer<typeof productionBoardSchema>

export const fetchProductionBoard = (api: ApiClient, query: { chip?: ProductionChip | null; q?: string | null; f?: string | null }, signal?: AbortSignal): Promise<ProductionBoard> =>
  api.get('/portal/production/board', { query: { chip: query.chip ?? undefined, q: query.q?.trim() ? query.q.trim() : undefined, f: query.f || undefined }, schema: productionBoardSchema, signal })
// ---- end N20

/**
 * "Export": every own row of the chip and search, as the server writes it (its scope, the person's language). F-PR-23a: the bulk
 * bar's Export names its picked rows (`orderIds`, at most 50): the file holds only those of its own.
 */
export async function downloadProduction(
  api: ApiClient,
  query: { chip: ProductionChip | null; q: string | null; f?: string | null; locale: 'it' | 'en'; orderIds?: readonly string[] },
): Promise<{ bytes: Uint8Array; fileName: string | null; contentType: string }> {
  let disposition: string | null = null
  let contentType = 'text/csv;charset=utf-8'
  const picked = query.orderIds && query.orderIds.length > 0 ? query.orderIds.join(',') : undefined
  const bytes = await api.bytes('/portal/production', {
    query: { chip: query.chip ?? undefined, q: query.q?.trim() ? query.q.trim() : undefined, f: query.f || undefined, format: 'csv', locale: query.locale, orderIds: picked },
    onHeaders: (headers) => {
      disposition = headers.get('content-disposition')
      contentType = headers.get('content-type') ?? contentType
    },
  })
  return { bytes, fileName: fileNameOf(disposition), contentType }
}

// ── one order's production (F-PR-12a: order › Overview, was Status & progress) ────────────────────────────────────────────
const stageFigures = { ordered: z.number(), cut: z.number().nullable(), sewn: z.number().nullable(), inspected: z.number().nullable(), packed: z.number().nullable() }

// ---- F-PR-12b: the sections of + Progress (per line and size) and + Gates & dates (real gates, swatch answers, the published
// plan's days), as B-PR-18's order read writes them (modules/production/brand-portal/contract.ts `progress`, `gates`).
export { APPROVAL_STATES, BRAND_GATE_KINDS, BRAND_GATE_STATES }
export type BrandGateKind = (typeof BRAND_GATE_KINDS)[number]
export type BrandGateState = (typeof BRAND_GATE_STATES)[number]
export type ApprovalState = (typeof APPROVAL_STATES)[number]

const progressLine = z.object({
  lineId: z.string(),
  seq: z.number(),
  style: named.nullable(),
  colourway: named.nullable(),
  ...stageFigures,
  /** Its sizes in the scale's order; a size-less piece (made to measure) has no size. */
  sizes: z.array(z.object({ size: z.string().nullable(), ...stageFigures })),
})
export type ProductionProgressLine = z.infer<typeof progressLine>

const gatesSection = z.object({
  /** Its real gates (PP sample, size set, sample, leather, trims, lab), in reading order; never one of the office's own. */
  gates: z.array(z.object({ kind: z.enum(BRAND_GATE_KINDS), words, state: z.enum(BRAND_GATE_STATES), targetDate: z.string().nullable(), doneOn: z.string().nullable() })),
  /** Its swatch answers (colour, leather, fabric, trims): approvals, not gates. */
  approvals: z.array(z.object({ kind: z.string(), words, state: z.enum(APPROVAL_STATES), sentOn: z.string().nullable(), answeredOn: z.string().nullable() })),
  /** Its own work's days in the PUBLISHED plan only (never the working plan, a line or a load). */
  planned: z.object({ cutStart: z.string().nullable(), sewStart: z.string().nullable(), finish: z.string().nullable() }),
})
export type ProductionGates = z.infer<typeof gatesSection>
// ---- end F-PR-12b

// ---- owr-s2-where-tiles (the Owner's picture; prototype ui.js:70 deptStrip): + Progress only (absent below) — the order's departments in
// route order with the pieces of its baskets there and up to four small line pictures, and the stage's department. A department's look
// only: the web names it with lib/department's ONE rule (a fixed department's catalogue short name first).
const departmentLook = z.object({ no: z.number(), name: words, shortName: words, tone: z.string(), icon: z.string() })
export type ProductionDepartmentLook = z.infer<typeof departmentLook>
const departmentTile = departmentLook.extend({ pieces: z.number(), pictures: z.array(z.object({ small: z.object({ url: z.string(), expiresAt: z.string() }) })) })
export type ProductionDepartmentTile = z.infer<typeof departmentTile>
// ---- end owr-s2-where-tiles

export const productionOrderSchema = z.object({
  asOf: z.string(),
  ...levelFields,
  order: z.object({
    id: z.string(),
    customerRef: z.string().nullable(),
    number: officeNumber,
    yourNumber,
    orderedOn: z.string(),
    promiseDate: z.string().nullable(),
    originalPromiseDate: z.string().nullable(),
    promiseMoved: z.boolean(),
  }),
  inProduction: z.boolean(),
  stage: stage
    .extend({
      ahead: z.number(),
      aheadWords: words.nullable(),
      sewingNotCounted: z.boolean(),
      sewingNotCountedWords: words.nullable(),
      department: departmentLook.nullable().optional(), // owr-s2-where-tiles
    })
    .nullable(),
  health: health.nullable(),
  waiting,
  marks,
  holds: z.array(z.object({ kind: z.enum(BRAND_HOLD_READS), since: z.string(), words })),
  urgency: urgency.nullable(),
  // B-OL-004: `reason` null — the office gave no reason (none is shown).
  promiseHistory: z.array(z.object({ on: z.string(), from: z.string().nullable(), to: z.string(), lines: z.array(z.number()), reason: z.object({ code: z.enum(PROMISE_REASON_CODES), words }).nullable() })),
  /** + Progress: the pieces of its own cells (F-PR-12a writes the stage's count in the "In production" note; F-PR-12b draws them). */
  progress: z
    .object({
      asOf: z.string(),
      refreshSeconds: z.number(),
      lines: z.array(progressLine), // F-PR-12b: per line and size
      whole: z.object(stageFigures),
      percent: z.number().nullable(),
    })
    .nullable(),
  /** + Gates & dates (F-PR-12b); null or absent: its level does not share them (not drawn). The states are drawn in the web's words. */
  gates: gatesSection.nullable().optional(),
  problem: problemState.nullable().optional(), // F-PR-24
  departments: z.array(departmentTile).optional(), // owr-s2-where-tiles
  live,
})
export type ProductionOrder = z.infer<typeof productionOrderSchema>

export const fetchProductionOrder = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<ProductionOrder> =>
  api.get(`/portal/production/${encodeURIComponent(orderId)}`, { schema: productionOrderSchema, signal })

// ---- F-PR-12c: + Quality & photos (B-PR-19, modules/production/brand-portal/contract.ts `qualityContract`, `qualityReportContract`)
//
//   GET /portal/production/:orderId/quality                       the quality of its own goods, at the QUALITY level only (404
//                                                                 below it, or not in production: the section is not drawn)
//   GET /portal/production/:orderId/quality/report/:inspectionId  the inspection report PDF of a decided final inspection of a
//                                                                 work order that is its alone (404 for any other)
//   GET /files/:fileId/preview                                    a photo the factory shared on its order (60 seconds)
//
// Only what the web draws is kept: never the inspection's own number (the office's series), a work order, a lot of another's
// goods, an inspector, a releaser, a worker, a line, a station or a note (the API sends none of them; a key it adds is dropped).
export { BRAND_CHECK_KINDS, DEFECT_CLASSES, FINAL_STATES }
export type FinalState = (typeof FINAL_STATES)[number]
export type BrandCheckKind = (typeof BRAND_CHECK_KINDS)[number]
export type DefectClass = (typeof DEFECT_CLASSES)[number]

const releasedFigures = { ordered: z.number(), released: z.number(), reversed: z.number() }

const qualityLine = z.object({
  lineId: z.string(),
  seq: z.number(),
  style: named.nullable(),
  colourway: named.nullable(),
  ...releasedFigures,
  /** Per size in the scale's order; a line without sizes reads one row (size null). Never above what it ordered. */
  sizes: z.array(z.object({ size: z.string().nullable(), ...releasedFigures })),
  /** Some of its goods are made on a work order that is not its alone: their results are not shared (said in the API's words). */
  sharedWork: z.boolean(),
  sharedWorkWords: words.nullable(),
})
export type QualityLine = z.infer<typeof qualityLine>

const finalInspection = z.object({
  inspectionId: z.string(),
  state: z.enum(FINAL_STATES),
  stateWords: words,
  decidedOn: z.string().nullable(),
  /** The order's lines it judges, by their number on the order. */
  lines: z.array(z.number()),
  /** The sampling plan over its own garments alone (ISO 2859-1). */
  sampling: z.object({ garments: z.number(), sample: z.number(), inspectionLevel: z.string(), aqlMajor: z.string(), aqlMinor: z.string(), acceptMajor: z.number(), acceptMinor: z.number() }),
  /** Once decided: garments with a defect per class in the sample, and each defect found. */
  defects: z
    .object({
      critical: z.number(),
      major: z.number(),
      minor: z.number(),
      found: z.array(z.object({ defectClass: z.enum(DEFECT_CLASSES), classWords: words, code: z.string(), words: words.nullable(), garments: z.number() })),
    })
    .nullable(),
  /** The report the factory issued (opened with fetchQualityReport); null: none yet. */
  report: z.object({ madeOn: z.string() }).nullable(),
})
export type FinalInspection = z.infer<typeof finalInspection>

const qualityCheck = z.object({
  kind: z.enum(BRAND_CHECK_KINDS),
  words,
  state: z.enum(FINAL_STATES),
  stateWords: words,
  countWords: words,
  pieces: z.number(),
  defectivePieces: z.number(),
  lastOn: z.string().nullable(),
})
export type QualityCheck = z.infer<typeof qualityCheck>

const qualityHold = z.object({ kind: z.enum(BRAND_HOLD_READS), words, since: z.string(), until: z.string().nullable(), active: z.boolean(), stateWords: words })
export type QualityHold = z.infer<typeof qualityHold>

const qualityPhoto = z.object({ id: z.string(), name: z.string(), contentType: z.string(), sizeBytes: z.number(), sharedOn: z.string() })
export type QualityPhoto = z.infer<typeof qualityPhoto>

export const productionQualitySchema = z.object({
  asOf: z.string(),
  level: z.enum(PRODUCTION_SHARE_LEVELS),
  lines: z.array(qualityLine),
  /** Final inspections of its single-customer work orders only. */
  finals: z.array(finalInspection),
  /** First-piece, cutting and end-of-line checks of its single-customer work orders, per kind. */
  checks: z.array(qualityCheck),
  /** What held its goods (active or ended), by reason in our words; never the note, never who. */
  holds: z.array(qualityHold),
  /** The photos the factory shared on its order. */
  photos: z.array(qualityPhoto),
  live,
})
export type ProductionQuality = z.infer<typeof productionQualitySchema>

export const fetchProductionQuality = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<ProductionQuality> =>
  api.get(`/portal/production/${encodeURIComponent(orderId)}/quality`, { schema: productionQualitySchema, signal })

/** The inspection report PDF, read once for the viewer (inline; the server's file name is not used: it names our series). */
export const fetchQualityReport = (api: ApiClient, orderId: string, inspectionId: string): Promise<Uint8Array> =>
  api.bytes(`/portal/production/${encodeURIComponent(orderId)}/quality/report/${encodeURIComponent(inspectionId)}`)

/** One photo shared on the order, read once through the files route (presigned for 60 seconds) for the viewer. */
export async function qualityPhotoBytes(api: ApiClient, fileId: string): Promise<Uint8Array> {
  const { preview } = await previewLink(api, fileId)
  return readFromStore({ method: 'GET', url: preview.url, headers: preview.headers, expiresAt: preview.expiresAt })
}
// ---- end F-PR-12c

// ── the customer's urgency (B-PR-22a) ────────────────────────────────────────────────────────────────────────────────
export const urgencyResultSchema = z.object({
  orderId: z.string(),
  number: officeNumber,
  customerRef: z.string().nullable(),
  outcome: z.enum(URGENCY_OUTCOMES),
  done: z.boolean(),
  words: words.nullable(),
  ask: words.nullable(),
  urgency: z.enum(BRAND_URGENCIES).nullable(),
  urgentRank: z.number().nullable(),
  // ---- F-PR-23a (B-PR-46a #1629): a mark over the quota or from Cutting became an "Urgent – asked" (a RUSH request we answer)
  asked: z.object({ requestId: z.string(), words }).nullable().optional(),
})
export type UrgencyResult = z.infer<typeof urgencyResultSchema>

export const urgencyAnswerSchema = z.object({
  /** The batch this command made: Undo sends it back. */
  batchId: z.string().nullable(),
  results: z.array(urgencyResultSchema),
  /** Ids named that are not its own orders: counted, never named. */
  notFound: z.number(),
  use: urgentUse.nullable(),
  replayed: z.boolean(),
  /** F-PR-23a (B-PR-46a): the batch of the "Urgent – asked" this mark made (Undo withdraws them); null / absent: none. */
  askBatchId: z.string().nullable().optional(),
})
export type UrgencyAnswer = z.infer<typeof urgencyAnswerSchema>

export const undoAnswerSchema = urgencyAnswerSchema.extend({
  undone: z.string(),
  skipped: z.array(z.object({ orderId: z.string(), number: officeNumber, customerRef: z.string().nullable(), words })),
})
export type UndoAnswer = z.infer<typeof undoAnswerSchema>

/**
 * Mark urgent / Mark regular (1 to 50 of its own orders, each once). F-PR-23a (B-PR-46a): `requestedDate` is the need-by date of the
 * orders that become "Urgent – asked" (over the quota or from Cutting).
 */
export const markUrgency = (api: ApiClient, body: { orderIds: readonly string[]; urgency: BrandUrgencyCode; requestedDate?: string }, idempotencyKey: string = newIdempotencyKey()): Promise<UrgencyAnswer> =>
  api.post('/portal/production/urgency', { body, schema: urgencyAnswerSchema, idempotencyKey })

/** Its WHOLE Urgent list in the new order, with the list's `asOf` as read (a change after it is named in the refusal). */
export const saveUrgentOrder = (api: ApiClient, body: { orderIds: readonly string[]; asOf: string | null }, idempotencyKey: string = newIdempotencyKey()): Promise<UrgencyAnswer> =>
  api.request('PUT', '/portal/production/urgent-order', { body: body.asOf ? body : { orderIds: body.orderIds }, schema: urgencyAnswerSchema, idempotencyKey })

export const undoUrgency = (api: ApiClient, batchId: string, idempotencyKey: string = newIdempotencyKey()): Promise<UndoAnswer> =>
  api.post('/portal/production/urgency/undo', { body: { batchId }, schema: undoAnswerSchema, idempotencyKey })
