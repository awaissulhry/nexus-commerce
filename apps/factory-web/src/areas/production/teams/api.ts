import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { pictureSchema } from '../../../lib/people-picture/schema'
import { lateSchema } from '../../../lib/production/late'

/**
 * owb-ss7 (S3 web B; the server Shape of owb-ss5, FIXED) — the reads and writes of Production › Teams, "Give to a team…" and the
 * order's Team part, with the answers checked (zod; unknown fields are dropped, so a new field never breaks a screen).
 *
 *   GET  /production/orders/:orderId/teams        the teams of one order (rows, mode, the planned baskets, printed, may)
 *   PUT  /production/orders/:orderId/teams        the rows as the window saves them (version-checked) → the same answer
 *   POST /production/orders/:orderId/team-asks    sales asks for another team (why) → a task to the production managers
 *   GET  /production/teams/board?siteId=          one column a team + "No team yet"; the teams for "Give to a team…"
 *
 * Privacy (the real app's rule, design § 5za): every figure is a TEAM's, and the API sends null for a team below the people
 * settings' minimum group; the screen shows "—", never a figure of its own. No name of a customer: the floor's customer CODE only.
 * The API's English is never drawn: words come from codes and kinds (model.ts).
 */

const count = z.number().int().min(0)
const person = z.object({ employeeId: z.string(), name: z.string() })

export const teamFaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  picture: pictureSchema,
  leader: person.nullable(),
  people: count.nullable(),
})
export type TeamFace = z.infer<typeof teamFaceSchema>

export const ORDER_TEAM_MODES = ['NONE', 'ONE', 'TOGETHER', 'SPLIT'] as const
export type OrderTeamMode = (typeof ORDER_TEAM_MODES)[number]

const factsSchema = z.object({
  inWork: count.nullable(),
  maxBaskets: count.nullable(),
  workedForCustomer: z.boolean(),
  takesNewOrders: z.boolean(),
  overLimit: z.boolean(),
  missingToday: count.nullable(),
  late: count.nullable(),
})
export type TeamFacts = z.infer<typeof factsSchema>

const orderTeamRowSchema = z.object({
  team: teamFaceSchema,
  inCharge: z.boolean(),
  basketShare: count.nullable(),
  givenBy: z.enum(['USER', 'RULE']).catch('USER'),
  facts: factsSchema,
})
export type OrderTeamRow = z.infer<typeof orderTeamRowSchema>

const orderTeamsSchema = z.object({
  orderId: z.string(),
  version: z.number().int(),
  printed: z.boolean(),
  /** Restricted on the floor. */
  restricted: z.boolean().default(false),
  mode: z.enum(ORDER_TEAM_MODES).catch('NONE'),
  plannedBaskets: count,
  rows: z.array(orderTeamRowSchema),
  may: z.object({ give: z.boolean(), ask: z.boolean() }),
})
export type OrderTeams = z.infer<typeof orderTeamsSchema>

/** One row as the window sends it: a team once, ONE in charge, a share only when the baskets are split. */
export interface OrderTeamPut {
  readonly teamId: string
  readonly inCharge: boolean
  readonly basketShare: number | null
}

const seg = (value: string): string => encodeURIComponent(value)

export const getOrderTeams = (api: ApiClient, orderId: string, signal?: AbortSignal) => api.get(`/production/orders/${seg(orderId)}/teams`, { schema: orderTeamsSchema, signal })

export const putOrderTeams = (api: ApiClient, orderId: string, body: { version: number; rows: readonly OrderTeamPut[]; why?: string }, key: string = newIdempotencyKey()) =>
  api.request('PUT', `/production/orders/${seg(orderId)}/teams`, { body, schema: orderTeamsSchema, idempotencyKey: key })

/** owr-s3-fin2 (finish audit row 17; teams.js:152): ONE press — no why. */
export const askAnotherTeam = (api: ApiClient, orderId: string) =>
  api.post(`/production/orders/${seg(orderId)}/team-asks`, { body: {}, schema: z.object({ taskId: z.string() }), idempotencyKey: newIdempotencyKey() })

/** owb-ss-lm3f: one department of an order's route on the board: its number, look and where the order stands in it. */
export const boardDeptSchema = z.object({ no: z.number().int(), tone: z.string(), name: z.string(), state: z.enum(['DONE', 'NOW', 'NEXT']) })
export type BoardDept = z.infer<typeof boardDeptSchema>
const boardOrderSchema = z.object({
  orderId: z.string(),
  number: z.string(),
  customerCode: z.string(),
  baskets: count.nullable(),
  inCharge: z.boolean(),
  due: z.string().nullable(),
  late: z.boolean(),
  /** Late by the one rule: the promised day is over, or the floor says it will be. */
  lateBy: lateSchema.nullable().optional(),
  /** owb-ss-lm3c: past Confirmed (an older answer reads as started); the column team's baskets when the teams split them. */
  started: z.boolean().catch(true),
  /** owr-s3-fin2 (prototype teams.js:61 "on a chain"): a live work order of the order runs on a line; absent from an older server: no. */
  onChain: z.boolean().optional(),
  share: count.nullable().catch(null),
  /**
   * owb-ss-lm3f (S3 lead: the Teams page is an office page): the customer's name and the order's subject come only to a reader with
   * orders.view (else null: the card says the CODE); the order's departments DONE / NOW / NEXT, the least-far basket deciding ([]:
   * not known). An older answer reads as none.
   */
  customer: z.object({ code: z.string(), name: z.string().nullable() }).optional(),
  subject: z.string().nullable().optional(),
  departments: z.array(boardDeptSchema).optional(),
})
export type BoardOrder = z.infer<typeof boardOrderSchema>

const boardColumnSchema = z.object({
  /** null = the column "No team yet". */
  team: teamFaceSchema.nullable(),
  load: z.object({ inWork: count.nullable(), maxBaskets: count.nullable() }),
  /** Mark codes (words on the web): OVER_LIMIT · NO_NEW_ORDERS · MISSING_TODAY[:n] · LATE[:n] (model.ts marksOf). */
  marks: z.array(z.string()),
  orders: z.array(boardOrderSchema),
})
export type BoardColumn = z.infer<typeof boardColumnSchema>

/** A customer a team was ever given an order of (its code) and the last time (ISO): "worked for this customer". */
const workedForSchema = z.object({ customerCode: z.string(), last: z.string() })

const boardSchema = z.object({
  /** N33: the orders with a team and with none, of the whole board (the filter bar narrows the columns only). */
  counts: z.object({ withTeam: count, noTeam: count }).optional(),
  columns: z.array(boardColumnSchema),
  /** workedFor: the most recent first; an older answer without it reads as none. */
  teams: z.array(teamFaceSchema.extend({ takesNewOrders: z.boolean(), workedFor: z.array(workedForSchema).catch([]) })),
})
export type TeamsBoard = z.infer<typeof boardSchema>
export type BoardTeam = TeamsBoard['teams'][number]

/**
 * owr-s3-26 (found in the data pass: the order page with "All sites" in the top bar said "The teams could not be read." — the board needs
 * a site): the site of an order — its work orders' site, else its lines' — read from the order (`GET /sales/orders/:id`, orders.view: the
 * order page's own reader). Null: the order names no site yet.
 */
const orderSiteSchema = z.object({
  order: z.object({
    chain: z.object({ workOrders: z.array(z.object({ siteId: z.string().nullable().optional() })).catch([]) }).optional(),
    lines: z.array(z.object({ siteId: z.string().nullable().optional() })).catch([]).optional(),
  }),
})
export const getOrderSite = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<string | null> =>
  api.get(`/sales/orders/${seg(orderId)}`, { schema: orderSiteSchema, signal }).then(({ order }) => [...(order.chain?.workOrders ?? []), ...(order.lines ?? [])].map((row) => row.siteId ?? null).find((site) => site !== null) ?? null)

/** The board of ONE site (a team works on one site); the API requires the site (teamsBoardContract): never ask it without one. */
export const getTeamsBoard = (api: ApiClient, siteId: string | null, signal?: AbortSignal, /** N33: the filter bar's term */ f = '') =>
  api.get('/production/teams/board', { query: { ...(siteId ? { siteId } : {}), ...(f ? { f } : {}) }, schema: boardSchema, signal })
