import { z } from 'zod'
import { browserAddress } from '../../lib/api/browser-address' // owr-s5-23 step 6: a stored file's address as the browser opens it
import type { ApiClient } from '../../lib/api/client'
import { floorRead, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * owb-fl9 step 2 — the phone's Board (the team leader's tab): GET /production/baskets/board?scope=team|floor&departmentId (floor:
 * floor.lead; server B's fl4). The floor's answer names the customer's CODE only, never its name, no money; a worker's name only where
 * the site's scanSubject names workers. This web's own zod (the floor reads no office file): what the list draws is required.
 */

const department = z.object({
  id: z.string(),
  number: z.number().int(),
  name: z.string(),
  shortName: z.string().nullable().optional(),
  nameI18n: z.record(z.string(), z.string()).nullable().optional(),
  tone: z.string(),
  icon: z.string(),
})
export type BoardDepartment = z.infer<typeof department>

/**
 * The order's picture as the floor may see it (a file with no address yet, `src` null, is drawn as no picture). owr-s5-23 step 6: `src`
 * as the browser opens it (`browserAddress`: the local store's API path through this app's `/api`; an absolute address as it is).
 */
const picture = z.preprocess(
  (value) => (value && typeof value === 'object' && (value as { src?: unknown }).src == null ? null : value),
  z.object({ fileId: z.string(), src: z.string().transform(browserAddress), expiresAt: z.string().nullable().optional() }).nullable(),
)

const card = z.object({
  bundleId: z.string(),
  code: z.string(),
  picture: picture.optional().default(null),
  customerCode: z.string().nullable().optional(),
  customer: z.object({ code: z.string().nullable().optional() }).passthrough().nullable().optional(),
  step: z.object({ operationId: z.string().nullable().optional(), department: department.nullable().optional() }).nullable().optional(),
  state: z.string().nullable().optional(),
  flags: z.object({ first: z.boolean().optional(), late: z.boolean().optional(), problem: z.object({ callId: z.string() }).passthrough().nullable().optional(), newDesign: z.boolean().optional() }).nullable().optional(),
  /** Sent back to be worked again. */
  sentBack: z.boolean().optional(),
  team: z.object({ id: z.string(), name: z.string(), pictureKind: z.string().nullable().optional(), pictureIcon: z.string().nullable().optional(), pictureColour: z.string().nullable().optional() }).nullable().optional(),
  /** owr-s5-f4 (look18 N11): every team the basket is with (two teams together: both). Absent: an older answer (its one `team`). */
  teams: z.array(z.object({ id: z.string(), name: z.string(), pictureKind: z.string().nullable().optional(), pictureIcon: z.string().nullable().optional(), pictureColour: z.string().nullable().optional() })).optional(),
  worker: z.object({ name: z.string().nullable(), mine: z.boolean().optional() }).nullable().optional(),
  /** owb-fl-lm8 (look G6): what the basket is (the product's name) and its pieces when not one garment. */
  label: z.string().nullable().optional(),
  pieces: z.number().int().nullable().optional(),
  size: z.string().nullable().optional(),
  /** Made to measure: said in the place of the size. */
  toMeasure: z.object({ paper: z.boolean() }).nullable().optional(),
  /**
   * owb-fl-lm11 (look row 26): what the basket is made of (its cell's colourway's name, the order page's Material); null: it names
   * nothing (the card says "Leather not decided"); absent: an older answer (the card says the customer's code only).
   */
  material: z.string().nullable().optional(),
  /** owr-s5-6 (F5): its order is restricted on the floor; its work is on hold (the row's chips). Absent: an older answer (no chip). */
  restricted: z.boolean().optional(),
  repair: z.boolean().optional(),
  onHold: z.boolean().optional(),
})
export type FloorBoardCard = z.infer<typeof card>

export const floorBoardSchema = z.object({
  columns: z.array(z.object({ department, baskets: z.array(card) })),
  readyToShip: z.array(card),
})
export type FloorBoard = z.infer<typeof floorBoardSchema>

export type BoardScope = 'team' | 'floor'

export const readFloorBoard = (api: ApiClient, scope: BoardScope): Promise<TaskOutcome<FloorBoard>> => floorRead(api, '/production/baskets/board', { query: { scope }, schema: floorBoardSchema })
