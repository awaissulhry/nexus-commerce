import { z } from 'zod'
import { TOLD_PLACES } from '@nexus/factory-domain/production/calls/place'
import { CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { PHONE_TELLS, type PhoneTells } from '@nexus/factory-domain/production/calls/phone-ring'
import type { ApiClient } from '../../lib/api/client'
import type { BrowserSubscription } from '../../lib/push/browser'
import { floorRead, floorWrite, type TaskOutcome } from '../tasks/shared/task-api'

/** The alarm of this phone (apps/factory-api production/calls/phone-ring/phone.ts): it rings when somebody calls for help, also when it sleeps. */

const phone = z.object({
  ready: z.boolean(),
  publicKey: z.string().nullable(),
  own: z.boolean(),
  called: z.boolean(), declined: z.boolean().optional(), renew: z.boolean().optional(),
  alarm: z.object({ state: z.enum(['ON', 'LOST', ...PHONE_TELLS]), turnedOnAt: z.string().nullable(), lastSentAt: z.string().nullable(), lastShownAt: z.string().nullable() }).nullable(),
})
export type PhoneAlarm = z.infer<typeof phone>
const test = z.object({ outcome: z.enum(['SENT', 'GONE', 'FAILED']), sentAt: z.string() })
const turnedOn = phone.extend({ test: test.nullable() })
export type TurnedOn = z.infer<typeof turnedOn>

/** Where it is, as on the cards of the calls (calls/api.ts). */
const place = z.object({ told: z.enum(TOLD_PLACES), name: z.string().nullable(), maybe: z.string().nullable() })

const opened = z.object({ call: z.object({ id: z.string(), status: z.enum(CALL_STATUSES), hurt: z.boolean(), replaced: z.boolean().optional(), place, comes: z.string().nullable(), mine: z.boolean() }).nullable() })
export type OpenedCall = NonNullable<z.infer<typeof opened>['call']>

export const readAlarm = (api: ApiClient): Promise<TaskOutcome<PhoneAlarm>> => floorRead(api, '/production/calls/phone', { schema: phone })
export const turnAlarmOn = (api: ApiClient, subscription: BrowserSubscription, ring: boolean): Promise<TaskOutcome<TurnedOn>> => floorWrite(api, 'POST', '/production/calls/phone/on', { body: { ...subscription, test: ring }, schema: turnedOn })
/** `no`: its person said so (turned off, "do not ask again"): the step never comes by itself again. */
export const tellAlarm = (api: ApiClient, state: PhoneTells, no = false): Promise<TaskOutcome<PhoneAlarm>> => floorWrite(api, 'POST', '/production/calls/phone/state', { body: { state, ...(no ? { no } : {}) }, schema: phone })
export const testAlarm = (api: ApiClient): Promise<TaskOutcome<TurnedOn>> => floorWrite(api, 'POST', '/production/calls/phone/test', { schema: turnedOn })
export const readOpened = (api: ApiClient, callId: string): Promise<TaskOutcome<z.infer<typeof opened>>> => floorRead(api, `/production/calls/phone/opened/${encodeURIComponent(callId)}`, { schema: opened })

/** A touched notice while its person is signed out by the site's idle minutes: the call as this phone alone may read it, with no name of anybody. */
const alone = z.object({ call: z.object({ id: z.string(), status: z.enum(CALL_STATUSES), hurt: z.boolean(), replaced: z.boolean(), place, minutes: z.number(), mine: z.boolean(), past: z.boolean().optional(), away: z.boolean().optional(), here: z.boolean(), comers: z.array(z.object({ minutes: z.number(), here: z.boolean() })) }).nullable() })
export type ComerMove = 'ON_THE_WAY' | 'HERE' | 'NOT_COMING'
export type AloneCall = NonNullable<z.infer<typeof alone>['call']>
/** AWAY: after their shift, "I am not in the factory": this call rings no more on this phone. */
export type AloneMove = ComerMove | 'AWAY'
export const readAlone = (api: ApiClient, callId: string): Promise<TaskOutcome<z.infer<typeof alone>>> => floorRead(api, `/production/calls/phone/alone/${encodeURIComponent(callId)}`, { schema: alone })
export const comeAlone = (api: ApiClient, callId: string, move: AloneMove): Promise<TaskOutcome<z.infer<typeof alone>>> => floorWrite(api, 'POST', `/production/calls/phone/alone/${encodeURIComponent(callId)}`, { body: { move }, schema: alone })
