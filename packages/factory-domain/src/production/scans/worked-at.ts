import { CLOCK_WARN_MS, clockCheck } from './rules'

/**
 * WHEN QUEUED WORK WAS DONE, BY THE SERVER'S CLOCK. A tablet without a network keeps its reports and sends them when the network is back. What was
 * opened meanwhile (a first piece asked of the run) holds only work done after it: the garments that were sewn before are sewn. The tablet's time
 * says when, put right by how far its clock is off at the send, and it is believed only from a clock that is right:
 *
 *   off       its clock is off by more than CLOCK_WARN_MS when it sends
 *   jumped    it was off by another amount when the office last heard of it before that work: somebody, or the network, set it since
 *   unknown   the office never heard of its clock before that work
 *   no time   it says none, says a later one than the send, or one older than LONGEST_AWAY_MS
 *
 * Null: nobody can say, and the report waits as if it was made now. Pure.
 */
export const LONGEST_AWAY_MS = 3 * 86_400_000

export interface QueuedTime {
  /** By the tablet's clock: the press, and the send. */
  readonly occurredAt: Date | null
  readonly sentAt: Date | null
  /** By the server's clock: when the send arrived. */
  readonly receivedAt: Date
}

/** The press by the server's clock, as the send alone tells it: what the office heard before that moment is asked next (workedAtOf). */
export function pressedBySend({ occurredAt, sentAt, receivedAt }: QueuedTime): Date | null {
  if (!occurredAt || !sentAt || clockCheck(sentAt, receivedAt).off) return null
  const ago = sentAt.getTime() - occurredAt.getTime()
  return ago > 0 && ago <= LONGEST_AWAY_MS ? new Date(receivedAt.getTime() - ago) : null
}

/** `lastSkewSeconds`: how far its clock was off when the office last heard of it BEFORE that work; null: it never did. */
export function workedAtOf(time: QueuedTime & { readonly lastSkewSeconds: number | null }): Date | null {
  const pressed = pressedBySend(time)
  if (!pressed || time.lastSkewSeconds === null) return null
  const now = clockCheck(time.sentAt!, time.receivedAt).skewSeconds
  return Math.abs(time.lastSkewSeconds - now) * 1000 > CLOCK_WARN_MS ? null : pressed
}
