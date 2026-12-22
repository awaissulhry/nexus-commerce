import { z } from 'zod'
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
  called: z.boolean(),
  alarm: z.object({ state: z.enum(['ON', 'LOST', ...PHONE_TELLS]), turnedOnAt: z.string().nullable(), lastSentAt: z.string().nullable(), lastShownAt: z.string().nullable() }).nullable(),
})
export type PhoneAlarm = z.infer<typeof phone>
const test = z.object({ outcome: z.enum(['SENT', 'GONE', 'FAILED']), sentAt: z.string() })
const turnedOn = phone.extend({ test: test.nullable() })
export type TurnedOn = z.infer<typeof turnedOn>

const opened = z.object({ call: z.object({ id: z.string(), status: z.enum(CALL_STATUSES), hurt: z.boolean(), replaced: z.boolean().optional(), place: z.string().nullable(), comes: z.string().nullable(), mine: z.boolean() }).nullable() })
export type OpenedCall = NonNullable<z.infer<typeof opened>['call']>

export const readAlarm = (api: ApiClient): Promise<TaskOutcome<PhoneAlarm>> => floorRead(api, '/production/calls/phone', { schema: phone })
export const turnAlarmOn = (api: ApiClient, subscription: BrowserSubscription, ring: boolean): Promise<TaskOutcome<TurnedOn>> => floorWrite(api, 'POST', '/production/calls/phone/on', { body: { ...subscription, test: ring }, schema: turnedOn })
export const tellAlarm = (api: ApiClient, state: PhoneTells): Promise<TaskOutcome<PhoneAlarm>> => floorWrite(api, 'POST', '/production/calls/phone/state', { body: { state }, schema: phone })
export const testAlarm = (api: ApiClient): Promise<TaskOutcome<TurnedOn>> => floorWrite(api, 'POST', '/production/calls/phone/test', { schema: turnedOn })
export const readOpened = (api: ApiClient, callId: string): Promise<TaskOutcome<z.infer<typeof opened>>> => floorRead(api, `/production/calls/phone/opened/${encodeURIComponent(callId)}`, { schema: opened })
