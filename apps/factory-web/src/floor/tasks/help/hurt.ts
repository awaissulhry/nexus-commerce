import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { KeepsActions } from '../../queue/online-first'
import { HURT_PAYLOAD, sendHurtNow, type HelpStation } from './api'
import { CALL_SEND, isOf, type QueuedCall } from './model'

/**
 * One tap on the red button: the call for a person hurt goes out. It asks nothing of the device: no station, no department, no list of call
 * kinds and no network. Kept in the device's queue first (it goes at once when there is a network, else by itself when there is one); a device
 * that can keep nothing sends it straight to the office. A second tap shows the call that waits already, never a second one; `another`: it is for
 * another person than the calls that are open, so it always goes out; `again`: pressed on the card of the calls that are open, which ring again wherever
 * the person is now (any other press is a call of its own, unless it is surely from the same place: factory-domain calls/press).
 */
export type HurtPress =
  | { readonly kind: 'kept'; readonly clientEventId: string }
  | { readonly kind: 'sent' }
  /** Neither kept nor sent: the person is told to call out loud and to call the number. */
  | { readonly kind: 'failed' }

export async function pressHurt(input: { readonly api: ApiClient; readonly queue: KeepsActions; readonly waiting: QueuedCall | null; readonly another?: boolean; readonly again?: boolean }): Promise<HurtPress> {
  const payload = { ...HURT_PAYLOAD, ...(input.another ? { another: true } : input.again ? { again: true } : {}) }
  if (input.waiting && !input.another) return { kind: 'kept', clientEventId: input.waiting.clientEventId }
  try {
    return { kind: 'kept', clientEventId: (await input.queue.enqueue(CALL_SEND, payload)).clientEventId }
  } catch {
    // This device keeps nothing (its memory is full or shut).
  }
  const answer = await sendHurtNow(input.api, newIdempotencyKey(), payload).catch(() => null)
  return answer?.ok ? { kind: 'sent' } : { kind: 'failed' }
}

/** Those this person has saved on the device and the office has not taken yet, the oldest first: one for each person hurt. */
export function hurtsWaiting(queued: readonly QueuedCall[], workerId: string | null, station: Pick<HelpStation, 'tiles'> | null): QueuedCall[] {
  const type = station?.tiles.find((tile) => tile.type.code === HURT_PAYLOAD.code)?.type ?? { id: '', code: String(HURT_PAYLOAD.code) }
  return queued.filter((call) => call.workerId === workerId && isOf(call.typeId, type))
}
/** The first of them; null: none. */
export const hurtWaiting = (...input: Parameters<typeof hurtsWaiting>): QueuedCall | null => hurtsWaiting(...input)[0] ?? null
