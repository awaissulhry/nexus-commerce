import { throwAway } from '../../draft/thrown-away'
import { z } from 'zod'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders' // N16
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s2-ov1a
import { browserAddress } from '../../../../../lib/api/browser-address' // owr-s2-40: a pair's small address through this app's /api
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules' // owr-a-f15b (W10): a line's kind
import { waitCountsField } from '../../../../../lib/order-waits/schema' // N14 (Session 3 PR 2)
import { lateSchema } from '../../../../../lib/production/late'

/**
 * owb-of3 — the office Orders sheet's reads and its few own writes, with the web's own zod schemas (unknown keys dropped; a field
 * the API adds never breaks the page). The read is `GET /sales/orders/sheet` (owb-of1 step 1, FIXED Shape): DRAFT and SENT requests
 * beside the SalesOrders, ONE list, newest change first, pages of at most 100. No price field, for anybody. Restrict is
 * `POST /sales/orders/:id/restrict` (owb-of1 step 4). The draft's own writes are today's office draft routes (`draft/api.ts`,
 * `officeDraftPort`); Delete this draft is today's `DELETE /sales/order-requests/:id?version=` (officeDiscard).
 */

/** owb-of-wf2 (walk fix W1): the design's 8 tabs — no Withdrawn tab (the withdrawn orders stay under All: the toolbar's chip shows them). */
export const SHEET_FILTERS = ['all', 'drafts', 'incoming', 'confirmed', 'production', 'ready', 'shipped', 'delivered'] as const
export type SheetFilter = (typeof SHEET_FILTERS)[number]
export const isSheetFilter = (value: string | null | undefined): value is SheetFilter => !!value && (SHEET_FILTERS as readonly string[]).includes(value)

const picture = z.object({ fileId: z.string(), contentType: z.string(), small: z.boolean() }).nullable()
const own = z.object({ columnId: z.string(), name: z.string(), kind: z.enum(['TEXT', 'YES_NO', 'CHOICE', 'NUMBER', 'DATE']), value: z.union([z.string(), z.number(), z.boolean()]).nullable() })
const ask = z.object({ requestId: z.string(), column: z.enum(['product', 'material', 'sizes', 'pieces', 'cancel']), from: z.string(), to: z.string() })
/**
 * owr-s2-40 (plan.md § 3 D3 a; the server's `sheetPair`, additive): a line's — and a row's — FRONT and BACK pictures in its colour, each
 * side only its small preview's address (60 seconds; null until the preview exists), opened through this app's `/api` when it is a
 * path; a side null: none marked. Absent (an older answer) or a shape this page does not know: none (the one picture as before).
 */
const pairSide = z.object({ small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() }).nullable()
const pair = z.object({ front: pairSide, back: pairSide }).nullable().optional().catch(undefined)

export const sheetLineSchema = z.object({
  id: z.string(),
  seq: z.number(),
  kind: z.enum(['CATALOGUE', 'DESCRIBED', 'CUSTOM']),
  /** owr-a-f15b (F15 W10, additive): + the style's kind, the piece's name ("Race suit 1"); absent or unknown: none (the code · name as before). */
  product: z.object({ styleId: z.string(), code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES).nullable().optional().catch(null) }).nullable(),
  text: z.string().nullable(),
  material: z.string().nullable(),
  sizes: z.string().nullable(),
  sizeFileId: z.string().nullable(),
  pieces: z.number(),
  own: z.array(own).default([]),
  asks: z.array(ask).default([]),
  pictures: pair, // owr-s2-40 (D3 a)
  // ---- owr-s5-f1011 (plan-S2 F10 rows 38, 39; the server's PR S fields, additive): absent (an older answer) or a shape this page does not
  // know: none — the cell as before.
  /** Row 38: the leather select of a line the office types as a draft's (its leathers, the one picked); null: the material reads only. */
  leather: z.object({ options: z.array(z.string()), picked: z.string().nullable() }).nullable().optional().catch(undefined),
  /** Row 39: the line's size file — the same file as `sizeFileId`, its name and version (the measurements wall is the server's). */
  sizeFile: z.object({ id: z.string(), name: z.string(), version: z.number() }).nullable().optional().catch(undefined),
  /** Every size sheet of the line, with the person it is of. */
  sizeFiles: z.array(z.object({ id: z.string(), name: z.string(), version: z.number(), of: z.string().nullable() })).optional().catch(undefined),
  /**
   * owr-s5-f1011 (plan-S2 F11 row 40; the server's PR S field, additive): where an ORDER line's pieces are — its basket furthest behind's
   * department number (null: Ready to ship) and an open floor problem (sent only behind the work orders' wall); null: no basket (and every
   * REQUEST line). Absent (an older answer) or another shape: none — the order's chip as before.
   */
  place: z.object({ departmentNo: z.number().nullable(), problem: z.boolean() }).nullable().optional().catch(undefined),
})
export type SheetLineRead = z.infer<typeof sheetLineSchema>

export const sheetNewsSchema = z.object({
  unread: z.number(),
  openAsks: z.number(),
  openDetails: z.number(),
  sentAsText: z.boolean(),
  remakeOf: z.object({ id: z.string(), number: z.string() }).nullable(),
  withDesigner: z.boolean(),
  design: z.enum(['WAITS', 'APPROVED', 'BEFORE', 'BACK', 'CHANGE']).nullable(),
  problems: z.number(),
  late: z.boolean(),
  label: z.enum(['RECEIVED', 'WAITS']).nullable(),
  next: z.enum(['CONFIRM', 'PRINT', 'PRINT_AGAIN', 'SHIP']).nullable(),
  /** Every piece is on a shipment already: how it ships was chosen. Absent: an older answer. */
  shipChosen: z.boolean().optional().catch(undefined),
  paymentNotices: z.number(),
  // s3-after-print (N11): the customer changed a file after the print, not seen yet. Absent: an older answer (no chip).
  fileChangedAfterPrint: z.boolean().optional().catch(undefined),
  // N15 (owner round 2026-12-17, Session 3 PR 2; contract § 9.2): why the row is bold for this person — the customer sent it, its files, its
  // messages since they last opened it. Absent: an older answer (then `unread`, the chat's own count, as before).
  newOrder: z.boolean().optional().catch(undefined),
  newFiles: z.number().optional().catch(undefined),
  newMessages: z.number().optional().catch(undefined),
})
export type SheetNews = z.infer<typeof sheetNewsSchema>

export const sheetRowSchema = z.object({
  kind: z.enum(['ORDER', 'REQUEST']),
  id: z.string(),
  version: z.number(),
  number: z.string().nullable(),
  subject: z.string().nullable(),
  /** owr-s2-37b (look round 6, C-name): + tradeName — the customer's short name (additive; null or absent: none, the legal `name` then). */
  party: z.object({ id: z.string(), code: z.string(), name: z.string(), tradeName: z.string().nullable().optional() }),
  life: z.enum(ORDER_LIFE),
  /** N16 (owner round 2026-12-17, Session 3): ORDER only — the life shown was set by hand; the facts' own life beside it. Absent: none. */
  byHand: z.object({ factsLife: z.enum(ORDER_LIFE) }).nullable().default(null),
  beingPacked: z.boolean().optional(),
  partly: z.object({ shipped: z.number(), of: z.number() }).nullable().optional(),
  refused: z.boolean().optional(),
  ours: z.boolean().optional(),
  /** N16: ORDER only — the order's real status (the facts): what Move to a step… offers and says. Null or absent: not offered. */
  factStatus: z.enum(SALES_ORDER_STATUSES).nullable().default(null),
  wantedFor: z.string().nullable(),
  promised: z.string().nullable(),
  daysLate: z.number().nullable(),
  /** Late by the one rule: which of the two it is, and its days. */
  late: lateSchema.nullable().optional(),
  where: z.object({ stage: z.string().nullable(), health: z.string().nullable(), held: z.boolean() }).nullable(),
  picture,
  /** owr-s2-40 (D3 a): the pair the row's picture place draws (its first product line's, while no picture of its own is chosen). */
  pictures: pair,
  news: sheetNewsSchema,
  restricted: z.boolean(),
  customerOnHold: z.boolean(),
  pieces: z.number(),
  // Whose yes a waiting order waits for, by role and name; `asked` false: nobody asked for it yet, null: not looked up (a long list). `changed`:
  // the order changed since, so it must be asked again, or taken back by who may. Absent: an older answer.
  waitsFor: z.object({ what: z.enum(['CREDIT', 'YES', 'MEASUREMENTS', 'MORE_MEASURES']), asked: z.boolean().nullable(), changed: z.object({ by: z.string().nullable(), mine: z.boolean(), takeBack: z.boolean() }).nullable().default(null), role: z.object({ key: z.string(), name: z.string() }).nullable(), people: z.array(z.string()) }).nullable().optional().catch(undefined),
  // It waits for the factory to look at a rider's measures, and the reader is one who does.
  measuresToReview: z.boolean().default(false),
  may: z.object({ confirm: z.boolean(), deleteDraft: z.boolean(), editLines: z.enum(['DRAFT', 'AMEND']).nullable() }),
  lines: z.array(sheetLineSchema),
  /** owb-of-wf2 (W5): an ORDER row's departments (numbers and states only); null: none to show (a request, no route, or walled). */
  departments: z.array(z.object({ no: z.number(), state: z.enum(['DONE', 'NOW', 'TO_COME']) })).nullable().default(null),
  /** owb-of-wf2 (W3): the List's "Last change" — when, and who as the order page names them. */
  lastChange: z.object({ at: z.string(), by: z.object({ kind: z.enum(['OFFICE', 'CUSTOMER', 'FLOOR', 'SYSTEM']), name: z.string().nullable() }) }).nullable().default(null),
  /** N15 (contract § 9.2): something new since this person last opened it — the row is bold. */
  unread: z.boolean().default(false).catch(false),
  /** N32: the first words of the customer's message (at most 120 characters); null: none. */
  snippet: z.string().nullable().default(null).catch(null),
  /** N14: how many things wait for this reader's side, and on the other (the window's rows, counted by the server). */
  ...waitCountsField,
})
export type SheetRowRead = z.infer<typeof sheetRowSchema>

export const sheetTilesSchema = z.object({ incoming: z.number(), waitingForPrint: z.number(), inProduction: z.number(), problems: z.number(), late: z.number(), readyToShip: z.number() })
export type SheetTiles = z.infer<typeof sheetTilesSchema>

/** owb-of-wf2 (W2): how many rows each filter keeps, under the rows' own walls (also 0); `withdrawn` = the rows the chip adds under All. */
export const sheetCountsSchema = z.object({ all: z.number(), drafts: z.number(), incoming: z.number(), confirmed: z.number(), production: z.number(), ready: z.number(), shipped: z.number(), delivered: z.number(), withdrawn: z.number() })
export type SheetCounts = z.infer<typeof sheetCountsSchema>

export const sheetAnswerSchema = z.object({ rows: z.array(sheetRowSchema), tiles: sheetTilesSchema, counts: sheetCountsSchema.nullable().default(null), nextCursor: z.string().nullable() })
export type SheetAnswer = z.infer<typeof sheetAnswerSchema>

export interface SheetQuery {
  readonly life: SheetFilter
  readonly q: string
  readonly partyId: string | null
  readonly cursor: string | null
  readonly limit?: number
  /** owb-of-wf2 (W1): under All, the withdrawn orders too (the Sheet's Withdrawn chip; the List always). */
  readonly withdrawn?: boolean
  /** N33: the filter bar's term. */
  readonly f?: string
}

/** One page of the sheet (at most 100); the withdrawn orders only on ask, under All (hidden by default). */
export function readSheet(api: ApiClient, query: SheetQuery, signal?: AbortSignal): Promise<SheetAnswer> {
  return api.get('/sales/orders/sheet', {
    query: { life: query.life === 'all' ? undefined : query.life, q: query.q.trim() || undefined, partyId: query.partyId ?? undefined, cursor: query.cursor ?? undefined, limit: query.limit ?? 50, withdrawn: query.withdrawn && query.life === 'all' ? 'true' : undefined, f: query.f || undefined },
    schema: sheetAnswerSchema,
    signal,
  })
}

/** Restrict on the floor (L6: `orders.manage`): only named workers see the order; `restricted: false` lifts it. */
export function restrictOrder(api: ApiClient, orderId: string, body: { readonly version: number; readonly restricted: boolean }, idempotencyKey: string = newIdempotencyKey()): Promise<{ readonly order: { readonly version: number }; readonly changed?: boolean | undefined }> {
  return api.post(`/sales/orders/${encodeURIComponent(orderId)}/restrict`, { body, schema: z.object({ order: z.object({ version: z.number().int() }), changed: z.boolean().optional() }), idempotencyKey })
}

/**
 * Delete this draft (it was never sent): the office discard, at the draft's version. owr-s2-ov1a (BLOCKS A4): through its POST door,
 * so a draft the customer started can be deleted with a reason (`override`; without one the server answers 409 override/CUSTOMER_DRAFT).
 */
export function discardDraft(api: ApiClient, requestId: string, version: number, override?: OverrideInput, idempotencyKey: string = newIdempotencyKey()): Promise<{ discarded: true }> {
  return throwAway(requestId, () =>
    api.post(`/sales/order-requests/${encodeURIComponent(requestId)}/discard`, { body: { version, ...(override ? { override } : {}) }, schema: z.object({ discarded: z.literal(true) }), idempotencyKey }),
  )
}

/** The most orders one "Give to the designer" takes (the route's own limit). */
export const DESIGNER_ORDERS_MAX = 100

/**
 * owb-of4 extra step — Give to the designer (lead S2's Shape for the server: `POST /sales/orders/designer`, orders.manage): puts the
 * chosen office person on each order through the server's ONE people writer (`putPeopleOnOrder`); a person already on an order is
 * kept, not doubled; the answer counts the orders the person joined.
 */
/** owr-s2-fl2 (full list row 7): the picked rows go as orders (ORDER rows) and Draft / Sent orders (REQUEST rows: `requestIds`). */
export function giveToDesigner(api: ApiClient, body: { readonly rows: readonly Pick<SheetRowRead, 'id' | 'kind'>[]; readonly userId: string }, idempotencyKey: string = newIdempotencyKey()): Promise<{ added: number }> {
  const orderIds = body.rows.filter((row) => row.kind === 'ORDER').map((row) => row.id)
  const requestIds = body.rows.filter((row) => row.kind === 'REQUEST').map((row) => row.id)
  return api.post('/sales/orders/designer', { body: { orderIds, requestIds, userId: body.userId }, schema: z.object({ added: z.number() }), idempotencyKey })
}

const designerPeopleSchema = z.object({ people: z.array(z.object({ id: z.string(), name: z.string(), me: z.boolean() })) })
export type DesignerPerson = z.infer<typeof designerPeopleSchema>['people'][number]

/**
 * owr-s2-24 (look W-14c) — who "Give to the designer" lists: the designers only (`GET /sales/orders/designer/people`, orders.manage: the
 * active office people with the role "designer", by name), not every office person a task may be given to.
 */
export async function listDesigners(api: ApiClient, signal?: AbortSignal): Promise<DesignerPerson[]> {
  const answer = await api.get('/sales/orders/designer/people', { schema: designerPeopleSchema, signal })
  return answer.people
}
