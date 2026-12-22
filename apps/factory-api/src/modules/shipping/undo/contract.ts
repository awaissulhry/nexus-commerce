import { z } from 'zod'
import { SHIP_UNDO_STOPS } from '@nexus/factory-domain/shipping/undo'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { defineContract, id, input, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { statusSchema } from '../views'

/**
 * owr-ov-dundo (BLOCKS D44, D47): the office's undos of a shipment's moves. The reason is the override kit's (`override`: the
 * code SHIP_UNDO or DELIVERY_UNDO with 3 to 500 characters); without it the answer is 409 override/<CODE>.
 */
const params = input({ shipmentId: id() })
const answer = output({ shipment: output({ id: id(), number: z.string(), status: statusSchema, version: z.number().int() }), words: z.string() })

export const undoShippedContract = defineContract({
  params,
  body: input({ version: z.number().int().min(1).optional(), override: overrideField().optional(), periodLockOverride: periodLockOverride.optional() }),
  response: { 200: answer },
})

/** owr-b-69 (BLOCKS D44, D47): the undo doors before the press — offered to who holds the right, held with the act's own first stop. */
const door = output({ offered: z.boolean(), held: z.string().nullable() })
export const undoReadContract = defineContract({ params, response: { 200: output({ shipped: door.extend({ stop: z.enum(SHIP_UNDO_STOPS).nullable().optional(), leftOn: z.iso.date().nullable().optional(), told: z.boolean().optional(), filed: z.string().optional() }), delivered: door.extend({ here: output({ stop: z.enum(SHIP_UNDO_STOPS).nullable() }).nullable().optional() }) }) } })

export const undoDeliveredContract = defineContract({
  params,
  body: input({ version: z.number().int().min(1).optional(), override: overrideField().optional(), /** Goods the customer fetched: their leaving is undone with it, they are here again. */ here: z.boolean().optional(), periodLockOverride: periodLockOverride.optional() }),
  response: { 200: answer },
})
