import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../../tasks/shared/task-api'
import { undoFromNow } from '../api'

/** What customers send back (apps/factory-api modules/sales/returns/arrival): the list, one press, and that press back. No customer is named in it. */

const card = z.object({ id: z.string(), number: z.string(), customerRef: z.string().nullable(), first: z.string(), things: z.number(), pieces: z.number(), due: z.string().nullable(), late: z.boolean(), cameBefore: z.boolean() })
export type ReturnCard = z.infer<typeof card>
const list = z.object({ returns: z.array(card), more: z.number() })
export type ReturnList = z.infer<typeof list>
export const readReturns = (api: ApiClient, code?: string): Promise<TaskOutcome<ReturnList>> => floorRead(api, '/inventory/warehouse-phone/returns', { query: code ? { code: code.slice(0, 60) } : {}, schema: list })

export interface HereBody {
  readonly version: number
  readonly parcels: number
  readonly parcelCondition: 'INTACT' | 'DAMAGED'
  readonly lines: readonly { readonly lineId: string; readonly quantity: number }[]
}
const here = z
  .object({ number: z.string(), receiptId: z.string(), pieces: z.number(), missing: z.number(), place: z.object({ code: z.string(), name: z.string() }).nullable(), undoSeconds: z.number() })
  .transform(undoFromNow)
export type Here = z.infer<typeof here>
export const goodsAreHere = (api: ApiClient, id: string, body: HereBody, key: string): Promise<TaskOutcome<Here>> => floorWrite(api, 'POST', `/inventory/warehouse-phone/returns/${seg(id)}/here`, { body, schema: here, idempotencyKey: key })
export const goodsAreNotHere = (api: ApiClient, id: string, receiptId: string, key: string): Promise<TaskOutcome<{ returnId: string }>> => floorWrite(api, 'POST', `/inventory/warehouse-phone/returns/${seg(id)}/here/back`, { body: { receiptId }, schema: z.object({ returnId: z.string() }), idempotencyKey: key })
