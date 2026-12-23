import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { undoFromNow } from '../api'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../../tasks/shared/task-api'

/** A pallet between our plants (apps/factory-api modules/inventory/warehouse-phone/transfers): what is on it, the one press, and the way back. */

const line = z.object({ id: z.string(), name: z.string(), colour: z.string().nullable(), uom: z.string(), quantity: z.string(), hide: z.boolean(), code: z.string().nullable(), shelf: z.string().nullable() })
export type PalletLine = z.infer<typeof line>
const page = z.object({
  transfer: z.object({ id: z.string(), number: z.string(), version: z.number(), side: z.enum(['COMES', 'GOES']), plant: z.string(), paper: z.string().nullable(), packages: z.number().nullable(), due: z.string().nullable() }),
  closed: z.boolean(),
  lines: z.array(line),
})
export type Pallet = z.infer<typeof page>
const at = (id: string): string => `/inventory/warehouse-phone/transfers/${seg(id)}`
export const readPallet = (api: ApiClient, id: string): Promise<TaskOutcome<Pallet>> => floorRead(api, at(id), { schema: page })

const part = z.object({ name: z.string(), quantity: z.string(), uom: z.string() })
const came = z.object({ number: z.string(), things: z.number(), toMark: z.array(z.object({ name: z.string(), code: z.string(), place: z.string().nullable(), old: z.string().nullable() })), placed: z.array(part.extend({ place: z.string() })), missing: z.array(part), labels: z.number().nullable(), undoSeconds: z.number() }).transform(undoFromNow)
export type PalletCame = z.infer<typeof came>
const left = z.object({ number: z.string(), plant: z.string(), undoSeconds: z.number() }).transform(undoFromNow)
export type PalletLeft = z.infer<typeof left>

/** `key`: the same until the office answered: sent again over a bad network it is one press. */
export const itCame = (api: ApiClient, id: string, body: { readonly version: number; readonly less: readonly { readonly id: string; readonly came: string }[] }, key: string): Promise<TaskOutcome<PalletCame>> => floorWrite(api, 'POST', `${at(id)}/came`, { body, schema: came, idempotencyKey: key })
export const itLeft = (api: ApiClient, id: string, version: number, key: string): Promise<TaskOutcome<PalletLeft>> => floorWrite(api, 'POST', `${at(id)}/left`, { body: { version }, schema: left, idempotencyKey: key })
export const takeItBack = (api: ApiClient, id: string, side: Pallet['transfer']['side'], key: string): Promise<TaskOutcome<{ number: string }>> => floorWrite(api, 'POST', `${at(id)}/${side === 'COMES' ? 'came' : 'left'}/back`, { body: {}, schema: z.object({ number: z.string() }), idempotencyKey: key })
