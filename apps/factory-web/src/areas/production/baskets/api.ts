import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { TEAM_ASK_KINDS } from '@nexus/factory-domain/production/baskets/team-day'
import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { lateSchema } from '../../../lib/production/late'

/**
 * owb-fl9 — the office's Baskets board, its basket window and "From the floor" (contracts of common § 3 "fl4", "fl2", "fl1";
 * server B and server A build them beside this web). This web's own zod: only what the page draws is required, so a new field
 * never breaks the page.
 *
 *   board        GET /production/baskets/board?scope=floor&teamId&departmentId&salesOrderId (production.bundles.view): one column per
 *                department IN USE + Ready to ship; the card names the customer only for people allowed that customer
 *   basket       GET /production/baskets/:code (office: production.bundles.view): its route (for "Move it to"), its open problem
 *   move         POST /production/baskets/move (fl2): FORWARD (production.baskets.move) · BACK with a reason (production.baskets.route)
 *   undo         POST /production/baskets/moves/:groupId/undo: every move of that act that still counts goes back (0: somebody changed it since)
 *   solve        today's POST /production/calls/:callId/solve (production.calls.answer): "Problem solved"
 *   give         today's POST /production/dispatch/assignments, the bundle only (fl4's seam: the server finds its step)
 *   from floor   GET /production/baskets/from-the-floor?salesOrderId= (workorders.view) · POST /production/baskets/late/:id/answer
 *                (orders.manage) · owr-s5-32: Share with the customer = POST /production/baskets/from-the-floor/photos/:fileId/share (the
 *                server's named exception; no longer the generic use-on) · owr-s5-29: Keep inside = POST
 *                /production/baskets/from-the-floor/photos/:fileId/keep (stored) — both for who may decide on THIS order: the read's
 *                `mayDecide` (owr-s5-32: files.upload + files.manage, or orders.manage on the order)
 *   team asks    owb-fl-lm4: GET /production/baskets/team-asks?siteId= (production.calls.view) · Done = today's POST
 *                /production/calls/:callId/solve (production.calls.answer)
 */

const words = z.record(z.string(), z.string())

export const departmentSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  name: z.string(),
  shortName: z.string().nullable().optional(),
  nameI18n: words.nullable().optional(),
  tone: z.string(),
  icon: z.string(),
  status: z.enum(['ACTIVE', 'CLOSED']).nullable().optional(),
})
export type DepartmentRow = z.infer<typeof departmentSchema>

const teamSchema = z.object({
  id: z.string(),
  name: z.string(),
  pictureKind: z.string().nullable().optional(),
  pictureIcon: z.string().nullable().optional(),
  pictureColour: z.string().nullable().optional(),
})

/** The order's picture as the reader may see it; a file with no address yet (`src` null) is drawn as no picture (owb-fl-lm3b). */
const pictureSchema = z.preprocess(
  (value) => (value && typeof value === 'object' && (value as { src?: unknown }).src == null ? null : value),
  z.object({ fileId: z.string().nullable().optional(), src: z.string() }).nullable(),
)

export const cardSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  picture: pictureSchema.optional(),
  customerCode: z.string().nullable().optional(),
  /** The office: the customer's name only for people allowed that customer; the floor: its code only. */
  customer: z.object({ code: z.string().nullable().optional(), name: z.string().nullable().optional() }).nullable().optional(),
  step: z.object({ operationId: z.string().nullable().optional(), department: departmentSchema.nullable().optional() }).nullable().optional(),
  state: z.string().nullable().optional(),
  flags: z
    .object({
      first: z.boolean().optional(),
      late: z.boolean().optional(),
      problem: z.object({ callId: z.string(), typeCode: z.string(), minutes: z.number().optional(), escalated: z.boolean().optional() }).nullable().optional(),
    })
    .nullable()
    .optional(),
  /** Sent back to be worked again, and not checked again yet. */
  sentBack: z.boolean().optional(),
  team: teamSchema.nullable().optional(),
  /** owr-s5-f4 (look18 N11): every team the basket is with (two teams together: both). Absent: an older answer (its one `team`). */
  teams: z.array(teamSchema).optional(),
  worker: z.object({ name: z.string().nullable() }).nullable().optional(),
  progress: z.object({ done: z.number(), total: z.number() }).nullable().optional(),
  late: z.object({ days: z.number(), reason: z.string(), state: z.string() }).nullable().optional(),
  /** Late by the one rule: its promised day is over, or the floor says it will be. */
  lateBy: lateSchema.nullable().optional(),
  /** The size of its garments, its promised day, and whether it waits with nobody to work on it (an older answer says none of them). */
  size: z.string().optional(),
  due: z.string().nullable().optional(),
  nobody: z.boolean().optional(),
  /** When it came to the step it is at; null: nothing moved it since it was printed. Absent: an older answer. */
  since: z.string().nullable().optional(),
  /** The order of the basket (asked of server B: "Open the order"). */
  salesOrderId: z.string().nullable().optional(),
  /** owb-fl-lm8 (look G6): what the basket is (the product's name) and its pieces when not one garment. */
  label: z.string().nullable().optional(),
  pieces: z.number().int().nullable().optional(),
  /**
   * owb-fl-lm11 (look row 28): what the basket is made of (its cell's colourway's name, the order page's Material); null: it names
   * nothing (the card says "Leather not decided"); absent: an older answer (the card names the customer only).
   */
  material: z.string().nullable().optional(),
})
export type BoardCard = z.infer<typeof cardSchema>

export const boardSchema = z.object({
  columns: z.array(z.object({ department: departmentSchema, baskets: z.array(cardSchema) })),
  readyToShip: z.array(cardSchema),
  /** Only where the site names workers (worker-gate): who a basket may be given to (asked of server B; absent: no "Give it to"). */
  people: z.array(z.object({ workerId: z.string(), name: z.string() })).nullable().optional(),
})
export type Board = z.infer<typeof boardSchema>

export interface BoardFilters {
  readonly teamId?: string | null
  readonly departmentId?: string | null
  readonly salesOrderId?: string | null
  /** N33: the filter bar's term. */
  readonly f?: string
}

export const readBoard = (api: ApiClient, filters: BoardFilters, signal?: AbortSignal): Promise<Board> =>
  api.get('/production/baskets/board', { query: { scope: 'floor', teamId: filters.teamId ?? undefined, departmentId: filters.departmentId ?? undefined, salesOrderId: filters.salesOrderId ?? undefined, f: filters.f || undefined }, schema: boardSchema, signal })

// ---- the basket (fl1's read, what the window draws) -------------------------------------------------------------------------------

export const ROUTE_STATES = ['DONE', 'HERE', 'NEXT', 'TODO', 'SKIPPED'] as const

const stepSchema = z.object({
  operationId: z.string(),
  seq: z.number(),
  name: z.string(),
  department: departmentSchema.nullable().optional(),
  state: z.string(),
  added: z.boolean().optional(),
})
export type RouteStep = z.infer<typeof stepSchema>

const callFlag = z.object({ callId: z.string(), typeCode: z.string(), state: z.string() }).passthrough()

export const basketSchema = z.object({
  basket: z.object({
    id: z.string(),
    code: z.string(),
    workOrderId: z.string(),
    workOrderNumber: z.string().optional(),
    salesOrderId: z.string().nullable().optional(),
    /** owb-fl-lm8 (look row 29): its order's office number (the window shows it, not the work order's). */
    salesOrderNumber: z.string().nullable().optional(),
    customerCode: z.string().nullable().optional(),
    /** owb-fl-lm3b: the card's words (fl1's read): label, size, leather; and the due day. */
    words: z.object({ size: z.string().nullable().optional(), toMeasure: z.boolean().optional(), colour: z.string().nullable().optional(), label: z.string().nullable().optional(), leather: z.string().nullable().optional() }).nullable().optional(),
    due: z.string().nullable().optional(),
  }),
  picture: pictureSchema.optional(),
  route: z.object({ own: z.boolean().optional(), steps: z.array(stepSchema) }),
  place: z.object({ operationId: z.string().nullable() }).passthrough().nullable().optional(),
  flags: z.object({ problem: callFlag.nullable().optional() }).passthrough().nullable().optional(),
  can: z.object({ moveForward: z.boolean().optional(), moveBack: z.boolean().optional(), give: z.boolean().optional() }).passthrough().nullable().optional(),
})
export type BasketRead = z.infer<typeof basketSchema>

export const readBasket = (api: ApiClient, code: string, signal?: AbortSignal): Promise<BasketRead> => api.get(`/production/baskets/${encodeURIComponent(code)}`, { schema: basketSchema, signal })

// ---- move, solve, give ------------------------------------------------------------------------------------------------------

export const MOVE_REASONS = ['REDO', 'MISTAKE', 'OTHER'] as const
export type MoveReason = (typeof MOVE_REASONS)[number]

export interface MoveBody {
  readonly bundleIds: readonly string[]
  readonly toOperationId: string | null
  readonly kind: 'FORWARD' | 'BACK'
  readonly reason?: MoveReason
}

const moved = z.object({ groupId: z.string().nullable().optional(), moved: z.number(), stay: z.number().optional(), stayWords: z.array(z.string()).optional() })
export type Moved = z.infer<typeof moved>

/**
 * owr-s5-ov-c4-web (BLOCKS.md C42): `again` — "Ready to ship anyway" sends the SAME move under the SAME client id with `override` (a refused
 * act leaves no receipt: the id is free); absent: a new id, as before.
 */
export const moveBasket = (api: ApiClient, body: MoveBody, again?: { readonly clientEventId: string; readonly override?: OverrideInput }): Promise<Moved> => {
  const clientEventId = again?.clientEventId ?? newIdempotencyKey()
  return api.request('POST', '/production/baskets/move', { body: { ...body, clientEventId, ...(again?.override ? { override: again.override } : {}) }, schema: moved, idempotencyKey: clientEventId })
}

const moveUndone = z.object({ undone: z.number() })
/** Takes a move back (the move's `groupId`); `key` names this take-back, so pressed again it is done once. */
export const undoMove = (api: ApiClient, groupId: string, key: string): Promise<{ readonly undone: number }> =>
  api.request('POST', `/production/baskets/moves/${encodeURIComponent(groupId)}/undo`, { body: { clientEventId: key }, schema: moveUndone, idempotencyKey: key })

export const solveCall = (api: ApiClient, callId: string): Promise<unknown> =>
  api.request('POST', `/production/calls/${encodeURIComponent(callId)}/solve`, { body: {}, schema: z.unknown(), idempotencyKey: newIdempotencyKey() })

// ---- From the floor (the order's Production tab) ------------------------------------------------------------------------------

export const LATE_STATES = ['OPEN', 'KEPT', 'CHANGED'] as const

/**
 * owr-s5-29 step 2 (P fplus.js floorSec): `started` (the card only once the order is past the factory's yes), each photo's `what` (as
 * the server stored it: QUALITY + its step's words, STEP + the step's department (owr-s5-37); null or a kind this web does not know: "Photo"), each
 * warning's `by` (null: "The floor") and the photos the customer has. "Changed on the floor" left the card (S4's line routes show it
 * under each line's route: one path per change).
 */
export const fromTheFloorSchema = z.object({
  started: z.boolean(),
  /**
   * owr-s5-32 step 4: the SERVER says whether this person may decide on the floor photos of THIS order (Share with the customer, Keep
   * inside) — its commands' own rule; the card never guesses from the session's permissions. Absent (an older server): not shown.
   */
  mayDecide: z.boolean().optional(),
  photos: z.array(
    z.object({
      fileId: z.string(),
      src: z.string().nullable().optional(),
      at: z.string(),
      basketCode: z.string().nullable().optional(),
      shared: z.boolean(),
      /** owr-s5-29 step 4: kept inside — the office decided the customer does not see it (stored by the server; absent: not decided). */
      kept: z.boolean().optional(),
      /**
       * owr-s5-37 step 3: + `department` — a STEP is the department of the operation the floor named (the server's ONE step → department
       * rule), its look as the board's columns read it: the card draws its NAME in the reader's language (departmentOf(…).name:
       * nameI18n[locale] || name, the lead d3's pick A). Absent (an older server): the STEP's `words`.
       */
      what: z.object({ kind: z.string(), words: z.string().nullable().optional(), department: departmentSchema.nullable().optional() }).nullable().optional(),
    }),
  ),
  late: z.array(z.object({ id: z.string(), days: z.number(), reason: z.string(), state: z.string(), at: z.string(), basketCodes: z.array(z.string()), by: z.string().nullable().optional() })),
  customerPhotos: z.object({ fromFloor: z.number(), fromChat: z.number().nullable() }),
})
export type FromTheFloor = z.infer<typeof fromTheFloorSchema>
export type LateWarning = FromTheFloor['late'][number]
export type FloorPhoto = FromTheFloor['photos'][number]

export const readFromTheFloor = (api: ApiClient, salesOrderId: string, signal?: AbortSignal): Promise<FromTheFloor> =>
  api.get('/production/baskets/from-the-floor', { query: { salesOrderId }, schema: fromTheFloorSchema, signal })

export const answerLate = (api: ApiClient, lateId: string, state: 'KEPT' | 'CHANGED'): Promise<unknown> =>
  api.request('POST', `/production/baskets/late/${encodeURIComponent(lateId)}/answer`, { body: { state }, schema: z.unknown(), idempotencyKey: newIdempotencyKey() })

/**
 * owr-s5-29 step 4 — Keep inside, STORED (the lead's pick A): POST /production/baskets/from-the-floor/photos/:fileId/keep {salesOrderId}
 * (office only; the same right as Share — owr-s5-32: the read's `mayDecide`; once — a second keep or a shared photo answers in words, 409).
 */
export const keepPhoto = (api: ApiClient, fileId: string, salesOrderId: string): Promise<unknown> =>
  api.request('POST', `/production/baskets/from-the-floor/photos/${encodeURIComponent(fileId)}/keep`, { body: { salesOrderId }, schema: z.unknown(), idempotencyKey: newIdempotencyKey() })

/**
 * Share with the customer — owr-s5-32 step 2/4: the S5 command POST /production/baskets/from-the-floor/photos/:fileId/share {salesOrderId}
 * (the server's ONE named exception: a floor photo of THIS order to THIS order's customer, for who may decide on it). The body names the
 * order only — the server puts the copy on the order, for the office and the order's own customer. Share all n sends this once per photo.
 */
export const sharePhoto = (api: ApiClient, fileId: string, salesOrderId: string): Promise<unknown> =>
  api.request('POST', `/production/baskets/from-the-floor/photos/${encodeURIComponent(fileId)}/share`, { body: { salesOrderId }, schema: z.unknown(), idempotencyKey: newIdempotencyKey() })

// ---- owb-fl-lm4: "Asked by a team leader" (the office's Teams page; TeamAsksPart) ----------------------------------------------

/** One open ask of a team leader: its team, its kind, when, who asked (a name only where the site names workers), Done or not. */
export const teamAskSchema = z.object({
  callId: z.string(),
  siteId: z.string(),
  team: teamSchema,
  kind: z.enum(TEAM_ASK_KINDS),
  at: z.string(),
  by: z.string().nullable().optional(),
  version: z.number().int().optional(),
  canDone: z.boolean().optional().default(false),
})
export type TeamAsk = z.infer<typeof teamAskSchema>
export const teamAsksSchema = z.object({ asks: z.array(teamAskSchema), more: z.boolean().optional().default(false) })
export type TeamAsks = z.infer<typeof teamAsksSchema>

/** GET /production/baskets/team-asks (production.calls.view): the open asks of the site (or of every site the reader reaches). */
export const readTeamAsks = (api: ApiClient, siteId?: string | null, signal?: AbortSignal): Promise<TeamAsks> =>
  api.get('/production/baskets/team-asks', { query: siteId ? { siteId } : {}, schema: teamAsksSchema, signal })

/** Done: today's POST /production/calls/:callId/solve (production.calls.answer) at the version read. The leader may ask again. */
export const doneTeamAsk = (api: ApiClient, ask: Pick<TeamAsk, 'callId' | 'version'>): Promise<unknown> =>
  api.request('POST', `/production/calls/${encodeURIComponent(ask.callId)}/solve`, { body: ask.version ? { version: ask.version } : {}, schema: z.unknown(), idempotencyKey: newIdempotencyKey() })
