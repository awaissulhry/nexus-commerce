import { z } from 'zod'
import type { ApiClient } from '../api/client'
import { browserAddress } from '../api/browser-address' // owr-a-f8b (row 29): the card's picture, as the order lines' pictures open
import { departmentOfAnswer, type Department } from '../department/model'
import { departmentsAnswerSchema } from '../department/use-departments'

/**
 * owb-of5 / owb-of6 (L8) — ONE order's baskets as S5's board reads them (`GET /production/baskets/board?salesOrderId=`, owb-fl4:
 * office `production.bundles.view`): one column per department in use with its basket cards, and the cards ready to ship. The order
 * page's Overview draws the departments strip from it (how many baskets in each); the Production tab's Baskets rows read the cards
 * ("Step k of n", late). Until S5's read is on the server (or for a reader without the right) the read fails and the page keeps
 * today's work-order rows. Parsed with this web's own zod; a card field this web does not know is kept loose.
 */

const departmentSchema = departmentsAnswerSchema.shape.departments.element

export const basketCardSchema = z
  .object({
    /** S5's board card (owb-fl4 board-contract.ts `basketCard`): the bundle is the basket. */
    bundleId: z.string(),
    code: z.string().nullable().optional(),
    label: z.string().nullable().optional(),
    /** How many garments it holds; null: one. */
    pieces: z.number().nullable().optional(),
    state: z.string().nullable().optional(),
    worker: z.object({ name: z.string() }).nullable().optional(),
    /** owr-s5-f3 (row 20): someone works it, the name kept by the site's PERFORMANCE gate (the API's `workerHidden`). */
    workerHidden: z.boolean().optional(),
    team: z.object({ name: z.string() }).passthrough().nullable().optional(),
    progress: z.object({ done: z.number(), total: z.number() }).nullable().optional(),
    late: z.object({ days: z.number(), reason: z.string().nullable().optional(), state: z.string().nullable().optional() }).nullable().optional(),
    workOrderId: z.string().nullable().optional(),
    /** owr-ord-fin1 (P/rec.js:71 whereTable): the order line of its cell — the Overview's "Progress by line" finds a line's basket by it. */
    salesOrderLineId: z.string().nullable().optional(),
    /**
     * owr-s2-f3 (row 16; P rec.js:521; = OFFICE-ORDERS row 29): the floor's open problem on the basket (S5's board card `flags.problem`) —
     * PAPER: "Page lost or damaged" (the order's waiting list: "The floor lost a page of B-0405: print it again"). Absent: not read.
     */
    flags: z
      .object({
        /** owr-a-f8b (row 30): + its help call (`callId`): "Solved" answers it (POST /production/calls/:id/solve), as the basket window does. */
        problem: z.object({ typeCode: z.string(), callId: z.string() }).passthrough().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional()
      .catch(null),
    /**
     * owr-a-f8b (row 29; P ui.js:15 basketPic) — the ORDER's picture as the reader may see it (S5's card `picture`), opened through this
     * app's `/api` when the store answers a path (as the order lines' pictures); the Baskets row draws its line's picture first.
     */
    picture: z.object({ fileId: z.string(), src: z.string().transform(browserAddress).nullable() }).nullable().optional(),
    /** owr-a-f8b (row 29; P rec.js:36 holdFlag): its work order is on hold (S5's card `onHold`): the row's "On hold". */
    onHold: z.boolean().nullable().optional(),
    /**
     * owr-a-f8b (rows 29, 30; S5's card `hand`, owr-a-f8s): its step was set by hand in the office and it still stands there — who (an
     * office person's name; null: not named) and when. Null: not set by hand (the floor's answer: always null).
     */
    hand: z.object({ by: z.string().nullable(), at: z.string() }).nullable().optional(),
    /**
     * owr-a-f8b (W6; S5's card `next`, owr-a-f8s; P core.js:40 nextStage): the next department of ITS OWN route after the step it is at.
     * Null: no department follows — Ready to ship next. Absent: an older answer (not said).
     */
    next: departmentSchema.nullable().optional(),
    /** owr-a-f8b (W6 "since dd/mm"; S5's card `since`): when it came to the step it is at; null: nothing has moved it yet. */
    since: z.string().nullable().optional(),
    /** owr-a-f8b (W16 "Quality check: n of m passed."; S5's card `qualityDone`): its route's quality step passed; null: its route has none. */
    qualityDone: z.boolean().nullable().optional(),
    /** Taken past its quality step by hand, with no check there; `by`: who, where this reader may see it. */
    qualitySkipped: z.object({ by: z.string().nullable() }).nullable().optional(),
    /** Its check is signed and its release waits. */
    waitsRelease: z.boolean().optional(),
    /** Checked with a check of the whole order: that check waits (INSPECTION), or it passed and its release waits (RELEASE). */
    finalWait: z.enum(['INSPECTION', 'RELEASE']).nullable().optional(),
  })
  .passthrough()
export type BasketCard = z.infer<typeof basketCardSchema>

const boardSchema = z.object({
  columns: z.array(z.object({ department: departmentSchema, baskets: z.array(basketCardSchema) })),
  readyToShip: z.array(basketCardSchema).default([]),
  /** Baskets at a step of no department (an outside step): kept, never lost. */
  elsewhere: z.array(basketCardSchema).default([]),
  /** owr-ord-fin1 (P/office.js:178 the basket window's "Give it to"): the site's people by name, where the site names workers; else null. */
  people: z.array(z.object({ workerId: z.string(), name: z.string() })).nullable().optional(),
})
export type OrderBasketsBoard = z.infer<typeof boardSchema>

export const BASKETS_BOARD_PATH = '/production/baskets/board'

/** One order's baskets (S5's board read, filtered to the order). */
export const readOrderBaskets = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OrderBasketsBoard> =>
  api.get(BASKETS_BOARD_PATH, { query: { salesOrderId: orderId }, schema: boardSchema, signal })

/** The departments strip's tiles: each department that holds baskets of the order, with how many (empty columns left out). */
export function departmentTilesOf(board: OrderBasketsBoard, locale: string): { readonly dept: Department; readonly count: number }[] {
  return board.columns.filter((column) => column.baskets.length > 0).map((column) => ({ dept: departmentOfAnswer(column.department, locale), count: column.baskets.length }))
}

/**
 * owr-s2-tiles (BUILD-A's Production walk; P rec.js:438 deptStrip over core.js:50 orderStages "the departments of THIS order's routes") —
 * the order's strip: only the board's columns on the order's routes (`routeDepartmentIds`: each line's route, the order page's own read
 * `GET /sales/orders/:id/line-routes`) and any column a basket of the order stands in now (a basket is never hidden), in the board's
 * order, an empty one too. No route read (null) or no step in it: every column, as before (the board's six and the routes in use).
 */
export function routeTilesOf(board: OrderBasketsBoard, routeDepartmentIds: ReadonlySet<string> | null, locale: string): { readonly dept: Department; readonly count: number }[] {
  const onRoute = routeDepartmentIds && routeDepartmentIds.size > 0 ? routeDepartmentIds : null
  return board.columns
    .filter((column) => !onRoute || column.baskets.length > 0 || onRoute.has(column.department.id))
    .map((column) => ({ dept: departmentOfAnswer(column.department, locale), count: column.baskets.length }))
}

/** Every basket of the order once, with its department (the ready ones last, department null). */
/**
 * Every basket of the board with its department (null: past its last department, or at an outside step). owr-a-f15b (F15; S2's yes): a
 * basket at an outside step (`elsewhere`) is marked `outside` — it is not ready, though it has no department.
 */
export function basketsOf(board: OrderBasketsBoard, locale: string): { readonly card: BasketCard; readonly dept: Department | null; readonly outside?: boolean }[] {
  return [...board.columns.flatMap((column) => column.baskets.map((card) => ({ card, dept: departmentOfAnswer(column.department, locale) }))), ...board.elsewhere.map((card) => ({ card, dept: null, outside: true })), ...board.readyToShip.map((card) => ({ card, dept: null }))]
}
