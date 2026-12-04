import { z } from 'zod'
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

export const undoDeliveredContract = defineContract({
  params,
  body: input({ version: z.number().int().min(1).optional(), override: overrideField().optional() }),
  response: { 200: answer },
})
