import { createHash } from 'node:crypto'
import { pushOutcomeOf, type PushMessage, type PushOutcome } from '@nexus/factory-domain/notifications/preferences/push'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { processSecrets } from '../../secrets/service'
import { readSecret } from '../../secrets/store'
import type { PushRoad, PushRuntime } from './service'
import { pushRequest, type DeviceKeys, type PushUrgency } from './web-push'

/** The purpose of the sealed keys of a phone or a browser (its PushSubscription, or a floor phone's PhoneAlarm). */
export const PUSH_PURPOSE = 'notifications.push'

/** One phone or browser a push goes to. */
export interface PushTarget {
  readonly tenantId: string
  readonly endpoint: string
  readonly keysSecretId: string
}

export interface PushSending {
  readonly message: PushMessage
  readonly urgency: PushUrgency
  /** How long the push service keeps it for a phone it does not reach now. */
  readonly ttlSeconds: number
  /** ALARM: a call for help; every other push is a notice. */
  readonly road?: PushRoad
}

/** A topic the push service keeps one of per device (≤ 32 base64url characters): pushes of one record replace each other. */
export const topicOf = (tag: string): string => createHash('sha256').update(tag).digest('base64url').slice(0, 32)

/**
 * One message to one phone, never inside a command (it calls an outside service). It never throws: a phone that cannot be reached is an
 * outcome, and never stops the others. The caller records what happened.
 */
export async function sendPush(caller: CommandCaller, runtime: PushRuntime, target: PushTarget, sending: PushSending): Promise<{ readonly outcome: PushOutcome; readonly status: number }> {
  if (runtime.unavailable !== null || !runtime.vapid || !runtime.transport) return { outcome: 'FAILED', status: 0 }
  let status = 0
  try {
    const keys = JSON.parse(await caller.withClient((client) => readSecret(client, processSecrets(), { id: target.keysSecretId, tenantId: target.tenantId, purpose: PUSH_PURPOSE }))) as DeviceKeys
    const request = pushRequest({ vapid: runtime.vapid, endpoint: target.endpoint, device: keys, payload: sending.message, ttlSeconds: sending.ttlSeconds, urgency: sending.urgency, topic: topicOf(sending.message.tag), now: serverClock.now() })
    status = await runtime.transport.send(request, caller, sending.road ?? 'NOTICE')
  } catch {
    status = 0
  }
  return { outcome: status === 0 ? 'FAILED' : pushOutcomeOf(status), status }
}
