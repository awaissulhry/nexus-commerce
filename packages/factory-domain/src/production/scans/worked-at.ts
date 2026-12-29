import { CLOCK_WARN_MS, clockCheck } from './rules'

/**
 * WHEN QUEUED WORK WAS DONE, BY THE SERVER'S CLOCK. A tablet without a network keeps its reports and sends them when the network is back. What was
 * opened meanwhile (a first piece asked of the run) holds only work done after it: the garments that were sewn before are sewn. The tablet's time
 * says when, put right by how far its clock is off at the send, and it is believed only from a clock that is right:
 *
 *   off       its clock is off by more than CLOCK_WARN_MS when it sends
 *   jumped    it was off by another amount when the office last heard of it: somebody, or the network, set it since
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
  /** How far its clock was off when the office last heard of it; null: never heard, or no clock was sent. */
  readonly lastSkewSeconds: number | null
}

export function workedAtOf({ occurredAt, sentAt, receivedAt, lastSkewSeconds }: QueuedTime): Date | null {
  if (!occurredAt || !sentAt) return null
  const { off, skewSeconds } = clockCheck(sentAt, receivedAt)
  if (off || (lastSkewSeconds !== null && Math.abs(lastSkewSeconds - skewSeconds) * 1000 > CLOCK_WARN_MS)) return null
  const ago = sentAt.getTime() - occurredAt.getTime()
  return ago > 0 && ago <= LONGEST_AWAY_MS ? new Date(receivedAt.getTime() - ago) : null
}
