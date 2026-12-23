import { z } from 'zod'
import { CALL_CLOSERS } from '@nexus/factory-domain/production/calls/closed'
import { CALL_KINDS, CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { TOLD_PLACES } from '@nexus/factory-domain/production/calls/place'
import type { ApiClient } from '../../lib/api/client'
import { floorRead, type TaskOutcome } from '../tasks/shared/task-api'
import { heardSchema } from './heard'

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
  /** `maybe`: where they may be too, a line of its own under the station. */
  place: z.object({ told: z.enum(TOLD_PLACES), name: z.string().nullable(), maybe: z.string().nullable().default(null) }),
  basket: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  note: z.string().nullable(),
  by: z.string().nullable(),
  /** A person hurt whose call names nobody: the device it came from. */
  device: z.string().nullable().default(null),
  sentAt: z.string(),
  escalated: z.boolean(),
  mine: z.boolean(),
  /** A person hurt: I am there; who else comes; how often it was rung again; who closed it while I was on the way. */
  here: z.boolean().default(false),
  comers: z.array(z.object({ name: z.string().nullable(), office: z.boolean(), minutes: z.number(), here: z.boolean() })).default([]),
  rung: z.number().default(0),
  /** A person hurt: when they pressed last, as this screen knows it. */
  pressedAt: z.string().nullable().default(null),
  /** I said that I am there, and they called again since: I say it anew. */
  again: z.boolean().default(false),
  /** They went to another place: where they were when I was coming. */
  before: z.string().nullable().default(null),
  closed: z.enum(CALL_CLOSERS).nullable().default(null),
  /** A person hurt: the number to call at the site of the call. */
  emergency: z.string().nullable().default(null),
})
export type CallForMe = z.infer<typeof callForMe>
/** My own open call for a person hurt: who has it, who comes, who is there. */
const ownHurt = z.object({
  id: z.string(),
  status: z.enum(CALL_STATUSES),
  sentAt: z.string(),
  /** Where the call is; null: not said yet. They may have called for two people. */
  place: z.string().nullable().default(null),
  heard: heardSchema.nullable(),
  seenBy: z.string().nullable(),
  comers: z.array(z.object({ by: z.object({ kind: z.enum(['USER', 'WORKER']), name: z.string().nullable() }).nullable(), at: z.string(), here: z.string().nullable() })),
})
export type OwnHurt = z.infer<typeof ownHurt>
export const callsForMeSchema = z.object({ calls: z.array(callForMe), own: z.array(ownHurt).default([]), ownClosed: z.object({ id: z.string(), by: z.enum(CALL_CLOSERS) }).nullable().default(null) })
export type OwnClosed = z.infer<typeof callsForMeSchema>['ownClosed']

export const readCallsForMe = (api: ApiClient): Promise<TaskOutcome<z.infer<typeof callsForMeSchema>>> => floorRead(api, '/production/calls/for-me', { schema: callsForMeSchema })
