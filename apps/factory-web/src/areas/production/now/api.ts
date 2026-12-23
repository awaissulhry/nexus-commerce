import { z, type ZodType } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { MOVE_REASONS, ROUTE_EDIT_KINDS, ROUTE_REASONS, type MoveReason, type RouteReason } from '@nexus/factory-domain/production/baskets/moves'
import { WORK_LEFT_UNITS } from '@nexus/factory-domain/production/now/pace'
import { NOW_ACTS, NOW_FILTERS, NOW_GROUPS, NOW_REASONS } from '@nexus/factory-domain/production/now/rows'
import type { ApiClient } from '../../../lib/api/client'
import { lateSchema } from '../../../lib/production/late'
import { shareOutRequest, type SharedOut } from '../../../lib/team-hand/give-many'
import { undoGiveOrderRequest } from '../../../lib/team-hand/requests'
import { departmentSchema } from '../baskets/api'
import { sendHand } from '../hand/api'

/**
 * Production › Now: ONE read (GET /production/now) and the commands its panel sends. Every command is the module's own that does it (give,
 * move, route, hold, call, "will be late", task), so the board, the order page and the team leader's phone do the same thing. A command with a
 * way back answers what its Undo needs. No amount comes in any answer.
 */

const words = z.object({ it: z.string(), en: z.string(), i18n: z.record(z.string(), z.string()).catch({}) })
export type Words = z.infer<typeof words>

const routeStep = z.object({ operationId: z.string(), departmentId: z.string().nullable(), state: z.string(), added: z.boolean() })
export type NowStep = z.infer<typeof routeStep>

const basketSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  workOrderId: z.string(),
  size: z.string(),
  label: z.string().nullable(),
  pieces: z.number().nullable(),
  departmentId: z.string().nullable(),
  ready: z.boolean(),
  state: z.enum(['WAITING', 'WORKING', 'PAUSED']),
  since: z.string().nullable(),
  worker: z.string().nullable(),
  someone: z.boolean(),
  given: z.object({ name: z.string().nullable() }).nullable(),
  first: z.boolean(),
  held: z.boolean(),
  route: z.array(routeStep),
})
export type NowBasket = z.infer<typeof basketSchema>

const callSchema = z.object({
  id: z.string(),
  version: z.number(),
  bundleId: z.string().nullable(),
  code: z.string(),
  words,
  icon: z.string().nullable(),
  note: z.string().nullable(),
  place: z.string(),
  status: z.string(),
  sentAt: z.string(),
  by: z.string().nullable(),
  designer: z.boolean(),
})
export type NowCall = z.infer<typeof callSchema>

const lateWarning = z.object({ id: z.string(), version: z.number(), days: z.number(), reason: z.string(), state: z.enum(['OPEN', 'KEPT', 'CHANGED']), at: z.string(), by: z.string().nullable() })
export type NowLate = z.infer<typeof lateWarning>

const holdSchema = z.object({ workOrderId: z.string().nullable(), holdId: z.string(), version: z.number(), kind: z.enum(['PRODUCTION', 'CUSTOMER', 'QUALITY']), words, since: z.string() })
export type NowHold = z.infer<typeof holdSchema>

const rowSchema = z.object({
  key: z.string(),
  kind: z.enum(['ORDER', 'WORK', 'CALL']),
  /** Work of its own: a garment that came back and is mended. */
  repair: z.boolean().optional().catch(undefined),
  orderId: z.string().nullable(),
  number: z.string().nullable(),
  title: z.string().nullable(),
  customer: z.object({ code: z.string().nullable(), name: z.string().nullable() }).nullable(),
  picture: z.object({ fileId: z.string(), src: z.string().nullable() }).nullable(),
  due: z.string().nullable(),
  late: lateSchema.nullable(),
  reason: z.enum(NOW_REASONS),
  act: z.enum(NOW_ACTS),
  group: z.enum(NOW_GROUPS),
  filters: z.array(z.enum(NOW_FILTERS)),
  about: z.array(z.string()),
  places: z.array(z.object({ departmentId: z.string().nullable(), baskets: z.number() })),
  pieces: z.number().nullable(),
  baskets: z.array(basketSchema),
  calls: z.array(callSchema),
  lates: z.array(lateWarning),
  holds: z.array(holdSchema),
  /** The pieces that are made first, while the rest of each waits for the customer's yes; what needs a person comes first. */
  firsts: z.array(z.object({ id: z.string(), version: z.number(), step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGE']), note: z.string().nullable(), other: z.object({ en: z.string(), it: z.string() }).nullable(), ask: z.object({ en: z.string(), it: z.string() }).nullable(), lost: z.boolean(), label: z.string(), size: z.string() })),
  /** The pieces of the order that wait for none of them and are not started. */
  others: z.number(),
  /** The pieces of a printed order whose work did not start (no size at the print). */
  leftOut: z.number(),
  /** The pieces of a printed order that have no work, and can start now. */
  toStart: z.number(),
  /** One piece can be made first: a product in a colour has two or more. */
  oneFirst: z.boolean(),
  teams: z.array(z.object({ id: z.string(), name: z.string() })),
  workOrders: z.array(z.object({ id: z.string(), number: z.string(), version: z.number(), held: z.boolean(), shared: z.boolean() })),
})
export type NowRow = z.infer<typeof rowSchema>
export type NowFirst = NowRow['firsts'][number]

const personSchema = z.object({ workerId: z.string(), siteId: z.string(), name: z.string(), departmentIds: z.array(z.string()), teams: z.array(z.string()), works: z.array(z.string()), given: z.array(z.string()), elsewhere: z.boolean(), signedIn: z.boolean() })
export type NowPerson = z.infer<typeof personSchema>

const teamSchema = z.object({ id: z.string(), siteId: z.string(), name: z.string(), leader: z.string().nullable(), baskets: z.number().nullable(), most: z.number().nullable(), takesNewOrders: z.boolean() })
export type NowTeam = z.infer<typeof teamSchema>

const holdReason = z.object({ code: z.string(), words, needsNote: z.boolean() })
export type NowHoldReason = z.infer<typeof holdReason>

export const nowSchema = z.object({
  today: z.string(),
  asOf: z.string(),
  departments: z.array(z.object({ department: departmentSchema, baskets: z.number(), nobody: z.number(), work: z.object({ unit: z.enum(WORK_LEFT_UNITS), days: z.number() }).nullable() })),
  ready: z.object({ baskets: z.number(), orders: z.number() }),
  rows: z.array(rowSchema),
  people: z.array(personSchema).nullable(),
  teams: z.array(teamSchema),
  holdReasons: z.object({ order: z.array(holdReason), basket: z.array(holdReason) }),
  more: z.boolean(),
})
export type Now = z.infer<typeof nowSchema>

export const readNow = (api: ApiClient, siteId: string | null, signal?: AbortSignal): Promise<Now> => api.get('/production/now', { query: { siteId: siteId ?? undefined }, schema: nowSchema, signal })

// ---- the commands -------------------------------------------------------------------------------------------------------------------

const seg = (value: string): string => encodeURIComponent(value)
/** A command: the key makes a second press after a lost answer the same act. */
const send = <T>(api: ApiClient, path: string, body: Readonly<Record<string, unknown>> | undefined, schema: ZodType<T>, key: string): Promise<T> => api.post(path, { ...(body ? { body } : {}), schema, idempotencyKey: key })
const passed = (override: OverrideInput | null) => (override ? { override } : {})

/** Baskets of any steps and work orders to people, all or nothing: one act, one Undo (lib/team-hand/give-many: the phone sends the same). */
export const giveMany = (api: ApiClient, workerId: string, bundleIds: readonly string[], passOn: readonly string[], override: OverrideInput | null, key: string): Promise<SharedOut> => sendHand(api, { ...shareOutRequest([{ workerId, bundleIds }], { passOn }, override), idempotencyKey: key })
export const undoGive = (api: ApiClient, groupId: string, key: string) => sendHand(api, { ...undoGiveOrderRequest(groupId), idempotencyKey: key })

const movedSchema = z.object({ groupId: z.string(), moved: z.number(), stay: z.number(), stayWords: z.array(z.string()) })
export type Moved = z.infer<typeof movedSchema>
/** To a department (each basket to that department's step on its own route), or to Ready to ship (`departmentId` null). */
export const moveMany = (api: ApiClient, body: { readonly bundleIds: readonly string[]; readonly departmentId: string | null; readonly back: boolean; readonly reason: MoveReason | null; readonly override: OverrideInput | null }, key: string): Promise<Moved> =>
  send(
    api,
    '/production/baskets/move',
    { bundleIds: body.bundleIds, toOperationId: null, ...(body.departmentId ? { toDepartmentId: body.departmentId } : {}), kind: body.back ? 'BACK' : 'FORWARD', ...(body.back && body.reason ? { reason: body.reason } : {}), clientEventId: key, ...passed(body.override) },
    movedSchema,
    key,
  )
export const undoMove = (api: ApiClient, groupId: string, key: string) => send(api, `/production/baskets/moves/${seg(groupId)}/undo`, { clientEventId: key }, z.unknown(), key)

const routedSchema = z.object({ groupId: z.string(), changed: z.number(), stay: z.number(), stayWords: z.array(z.string()) })
export type Routed = z.infer<typeof routedSchema>
export interface RouteEdit {
  readonly kind: (typeof ROUTE_EDIT_KINDS)[number]
  readonly departmentId: string
}
export const changeRoute = (api: ApiClient, bundleIds: readonly string[], edits: readonly RouteEdit[], reason: RouteReason, key: string): Promise<Routed> => send(api, '/production/baskets/route', { bundleIds, edits, reason }, routedSchema, key)
export const normalRoute = (api: ApiClient, bundleIds: readonly string[], key: string) => send(api, '/production/baskets/route/normal', { bundleIds }, z.object({ groupId: z.string(), changed: z.number() }).passthrough(), key)
export const undoRoute = (api: ApiClient, groupId: string, key: string) => send(api, `/production/baskets/route/${seg(groupId)}/undo`, undefined, z.object({ undone: z.number(), stay: z.number() }).passthrough(), key)
export { MOVE_REASONS, ROUTE_REASONS }

const holdsPlaced = z.object({ holds: z.array(z.object({ id: z.string(), workOrderId: z.string(), version: z.number() })) })
export type HoldsPlaced = z.infer<typeof holdsPlaced>
export const holdWork = (api: ApiClient, body: { readonly workOrderIds: readonly string[]; readonly versions: Readonly<Record<string, number>>; readonly reasonCode: string; readonly note: string | null }, key: string): Promise<HoldsPlaced> => send(api, '/production/work-orders/holds', body, holdsPlaced, key)
export const liftHolds = (api: ApiClient, holds: readonly { readonly workOrderId: string; readonly holdId: string; readonly version: number }[], reason: string, key: string) => send(api, '/production/work-orders/holds/lift', { holds, reason }, z.unknown(), key)
/** A basket alone: a hold of Quality's. Quality lets it go on, with the code; nobody else takes it back. */
export const holdBaskets = (api: ApiClient, body: { readonly bundleIds: readonly string[]; readonly reasonCode: string; readonly note: string | null }, key: string) => send(api, '/quality/holds', { subjectType: 'Bundle', subjectIds: body.bundleIds, reasonCode: body.reasonCode, ...(body.note ? { reasonNote: body.note } : {}) }, z.unknown(), key)

export const answerCall = (api: ApiClient, callId: string, answer: 'on-the-way' | 'solve', version: number, key: string) => send(api, `/production/calls/${seg(callId)}/${answer}`, { version }, z.unknown(), key)
export const reopenCall = (api: ApiClient, callId: string, key: string) => send(api, `/production/now/calls/${seg(callId)}/reopen`, {}, z.unknown(), key)

/** The answer to "will be late"; OPEN: the answer is taken back. */
export const answerLate = (api: ApiClient, lateId: string, state: 'KEPT' | 'CHANGED' | 'OPEN', key: string) => send(api, `/production/baskets/late/${seg(lateId)}/answer`, { state }, z.unknown(), key)

const firstSchema = z.object({ changed: z.array(z.string()) })
export const markFirst = (api: ApiClient, bundleIds: readonly string[], on: boolean, key: string) => send(api, '/production/now/first', { bundleIds, on }, firstSchema, key)

const askedSchema = z.object({ task: z.object({ id: z.string(), version: z.number() }), asked: z.string().nullable() })
export type Asked = z.infer<typeof askedSchema>
export const askSales = (api: ApiClient, orderId: string, body: { readonly title: string; readonly note?: string }, key: string): Promise<Asked> => send(api, `/production/now/orders/${seg(orderId)}/ask-sales`, body, askedSchema, key)
export const takeBackTask = (api: ApiClient, task: Asked['task'], key: string) => send(api, `/tasks/${seg(task.id)}/status`, { version: task.version, status: 'CANCELLED' }, z.unknown(), key)
