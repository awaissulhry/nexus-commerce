import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import { newIdempotencyKey } from '../../lib/api/client'
import { departmentLookSchema } from '../basket/api'
import { sendNamedSuggestion } from '../me/api'
import type { KeepsActions } from '../queue/online-first'
import { taskSchema } from '../tasks/mywork/warehouse/api'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * The warehouse's calls on a phone: what waits (`GET /inventory/warehouse-phone`, kept for the visit per person, so with no network the
 * last list stands), "I am at the warehouse", the way back of an act (Stock's own), and one line to the office. Every other act is the call
 * of the page that stood already. No answer holds a price or the name of a customer.
 */

const thing = z.object({ itemId: z.string(), name: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.string() })
const giveRow = z.object({
  workOrderId: z.string(), number: z.string(), product: z.string(), pieces: z.number(), basket: z.string().nullable(), to: departmentLookSchema.nullable(), due: z.string().nullable(),
  things: z.number(), missing: z.array(thing.extend({ waitsForQuality: z.boolean().optional() })), nothingHere: z.boolean(),
})
export type GiveRow = z.infer<typeof giveRow>
/** Pallets between our plants. */
const palletRows = z.object({ rows: z.array(z.object({ id: z.string(), number: z.string(), plant: z.string(), things: z.number(), first: z.string(), packages: z.number().nullable(), due: z.string().nullable(), late: z.boolean(), startedBefore: z.boolean() })), more: z.number() })
export type PalletRow = z.infer<typeof palletRows>['rows'][number]
const callRow = z.object({
  id: z.string(), place: z.string(), department: departmentLookSchema.nullable(), reason: z.string().nullable(), words: z.string().nullable(), quantity: z.string().nullable(), sentAt: z.string(), minutes: z.number(),
  coming: z.boolean(), basket: z.string().nullable(), workOrderId: z.string().nullable(), givenAt: z.string().nullable(),
})
export type MaterialCall = z.infer<typeof callRow>
const delivery = z.object({ id: z.string(), number: z.string(), supplier: z.string(), due: z.string().nullable(), late: z.boolean(), things: z.number(), startedBefore: z.boolean() })
const countPlace = z.object({ countId: z.string(), number: z.string(), locationId: z.string(), code: z.string(), name: z.string(), things: z.number() })

export const homeSchema = z.object({
  asOf: z.string(),
  today: z.string(),
  calls: z.array(callRow).nullable(),
  give: z.object({ rows: z.array(giveRow), more: z.number() }).nullable(),
  comesIn: z.object({ rows: z.array(delivery), later: z.number(), customers: z.array(z.object({ id: z.string(), number: z.string(), things: z.number(), first: z.string() })).optional(), customersMore: z.number().optional() }).nullable(),
  comesBack: z.number().nullable(),
  putAway: z.object({ tasks: z.array(taskSchema), more: z.boolean() }).nullable(),
  send: z.object({ boxes: z.number(), more: z.boolean() }).nullable(),
  count: z.object({ places: z.array(countPlace), more: z.number() }).nullable(),
  transfers: z.object({ comes: palletRows, goes: palletRows }).nullable().optional(),
  unread: z.array(z.string()),
})
export type WarehouseHome = z.infer<typeof homeSchema>

let kept: { readonly person: string; readonly home: WarehouseHome } | null = null
/** The last list read for this person on this visit; never another person's. */
export const keptHome = (person: string | null): WarehouseHome | null => (person !== null && kept?.person === person ? kept.home : null)

export async function readHome(api: ApiClient, person: string): Promise<TaskOutcome<WarehouseHome>> {
  const answer = await floorRead(api, '/inventory/warehouse-phone', { schema: homeSchema })
  if (answer.ok) kept = { person, home: answer.value }
  return answer
}

const placeSchema = z.object({ atWarehouse: z.boolean(), lastTime: z.boolean().optional() })
export const readAtWarehouse = (api: ApiClient): Promise<TaskOutcome<z.infer<typeof placeSchema>>> => floorRead(api, '/floor/session/warehouse', { schema: placeSchema })
export const goToWarehouse = (api: ApiClient): Promise<TaskOutcome<z.infer<typeof placeSchema>>> => floorWrite(api, 'POST', '/floor/session/warehouse', { body: {}, schema: placeSchema })

/** The server counts the seconds of an Undo; this phone's clock, right or wrong, only measures them from now. */
export const undoFromNow = <T extends { readonly undoSeconds: number }>({ undoSeconds, ...answer }: T): Omit<T, 'undoSeconds'> & { readonly undoUntil: string } => ({ ...answer, undoUntil: new Date(Date.now() + undoSeconds * 1_000).toISOString() })

/** The way back of what this person did a moment ago (give, move, count): the whole act, by any of its moves. */
export const takeBack = (api: ApiClient, moveId: string, key: string = newIdempotencyKey()) => floorWrite(api, 'POST', `/inventory/now/acts/${seg(moveId)}/back`, { body: {}, schema: z.object({ actId: z.string() }), idempotencyKey: key })

/** "Tell the office": one line with the person's name, kept on the phone with no network. */
export const tellOffice = (api: ApiClient, queue: KeepsActions, online: boolean, words: string) => sendNamedSuggestion(api, queue, online, { kind: 'WRONG', words: words.slice(0, 500), withName: true })
