import { z } from 'zod'
import { CALL_KINDS, CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { TOLD_PLACES } from '@nexus/factory-domain/production/calls/place'
import type { ApiClient } from '../../lib/api/client'
import { floorRead, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * The open calls the person signed in here hears (`GET /production/calls/for-me`, floor.work: a first aider hears a person hurt whatever their role): a person hurt first, then the
 * longest waiting. The office decides who hears a call (factory-domain calls/hearers); this screen only shows it.
 */
const callForMe = z.object({
  id: z.string(),
  status: z.enum(CALL_STATUSES),
  type: z.object({ code: z.string(), kind: z.enum(CALL_KINDS), labelIt: z.string(), labelEn: z.string(), labelI18n: z.record(z.string(), z.string()) }),
  group: z.enum(['PROBLEM', 'ASK']).nullable(),
  hurt: z.boolean(),
  place: z.object({ told: z.enum(TOLD_PLACES), name: z.string().nullable() }),
  basket: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  note: z.string().nullable(),
  by: z.string().nullable(),
  sentAt: z.string(),
  escalated: z.boolean(),
  mine: z.boolean(),
})
export type CallForMe = z.infer<typeof callForMe>
export const callsForMeSchema = z.object({ calls: z.array(callForMe) })

export const readCallsForMe = (api: ApiClient): Promise<TaskOutcome<z.infer<typeof callsForMeSchema>>> => floorRead(api, '/production/calls/for-me', { schema: callsForMeSchema })
