import { CLOCK_WARN_MS, clockCheck } from './rules'

/**
 * WHEN QUEUED WORK WAS DONE, BY THE SERVER'S CLOCK. A tablet without a network keeps its reports and sends them when the network is back. What was
 * opened meanwhile (a first piece asked of the run) holds only work done after it: the garments that were sewn before are sewn. The tablet's time
 * says when, put right by how far its clock is off at the send, and it is believed only from a clock that is right:
 *
 *   off       its clock is off by more than CLOCK_WARN_MS when it sends
 *   jumped    what the office heard of it from the last time before that work until now does not agree: somebody, or the network, set it
 *   unknown   the office never heard of its clock before that work
 *   back      something that was pressed before it on the same tablet says a later time: its clock went back between the two
 *   no time   it says none, says a later one than the send, or one older than LONGEST_AWAY_MS
 *
 * Null: nobody can say, and the report waits as if it was made now. A clock that is set back for one press alone, and right again before anything else
 * is sent, is known to the tablet only. Pure.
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

/** What the office wrote of one event of the tablet. */
export interface HeardEvent {
  readonly serverTime: Date
  /** How far its clock was off at that send; null: no clock was sent. */
  readonly skewSeconds: number | null
  /** Its place in the tablet's queue, and the press by the tablet's clock. */
  readonly seq: number
  readonly deviceTime: Date | null
}

/**
 * `heard`: what the office wrote of this tablet, the oldest first: from the last time before that work until now. `pressed`: the events of the same
 * send. `seq`: its own place in the tablet's queue; null: not known, then the order says nothing.
 */
export function workedAtOf(time: QueuedTime & { readonly seq: number | null }, heard: readonly HeardEvent[], pressed: readonly { readonly seq: number | null; readonly occurredAt: Date | null }[] = []): Date | null {
  const at = pressedBySend(time)
  if (!at) return null
  const clocks = heard.filter((row) => row.skewSeconds !== null)
  const last = clocks.findLast((row) => row.serverTime <= at)
  if (!last) return null
  const now = clockCheck(time.sentAt!, time.receivedAt).skewSeconds
  if (clocks.some((row) => row.serverTime >= last.serverTime && Math.abs(row.skewSeconds! - now) * 1000 > CLOCK_WARN_MS)) return null
  const saysLater = (seq: number | null, said: Date | null): boolean => time.seq !== null && seq !== null && seq < time.seq && said !== null && said.getTime() - time.occurredAt!.getTime() > CLOCK_WARN_MS
  // What was written before the last good word of its clock says nothing any more, as above.
  return heard.some((row) => row.serverTime >= last.serverTime && saysLater(row.seq, row.deviceTime)) || pressed.some((event) => saysLater(event.seq, event.occurredAt)) ? null : at
}
