import { z } from 'zod'
import { defineEvent, livePartyId } from '../events/define'
import { PRESS_KINDS, PRESS_STATUSES } from '../invoicing/presses/rules'

/**
 * The presses about money that wait on the server (modules/invoicing/presses): ids, the kind and the state only, never an amount.
 *   money_press.asked   a person pressed: the worker acts at `goesAt` (it reads the row again: one taken back does nothing)
 *   money_press.moved   it was taken back, refused, acted on or done
 */
const live = { permission: 'invoices.view', fields: ['pressId', 'recordId', 'kind', 'status'] } as const
const facts = { pressId: z.uuid(), kind: z.enum(PRESS_KINDS), recordId: z.uuid(), partyId: livePartyId() }

export const events = [
  defineEvent({ type: 'money_press.asked', context: 'invoicing-presses', description: 'A person pressed a money act that waits some seconds on the server and can be taken back.', payload: z.strictObject({ ...facts, status: z.literal('WAITING'), goesAt: z.iso.datetime() }), live }),
  defineEvent({ type: 'money_press.moved', context: 'invoicing-presses', description: 'A waiting money act was taken back, refused, acted on or done.', payload: z.strictObject({ ...facts, status: z.enum(PRESS_STATUSES) }), live }),
]
