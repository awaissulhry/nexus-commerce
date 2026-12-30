import { parseInstant } from '@nexus/factory-domain/core/time'
import { pressedBySend, workedAtOf, type HeardEvent } from '@nexus/factory-domain/production/scans/worked-at'
import type { CommandTx } from '../../../core/command'

/** One event of a send: the press by the tablet's clock, and its place in the tablet's queue (left out: not said). */
export interface PressedEvent {
  readonly occurredAt?: string | undefined
  readonly seq?: number | undefined
}

/**
 * When the work of each event of ONE send was done, by the server's clock (factory-domain scans/worked-at). The tablet's clock is held against the
 * server's at the send, and against everything the office wrote of it from the last time before that very work until now. One send may carry what
 * waited for days for somebody else, so each event looks from its own moment.
 */
export async function workedAtOfSend(
  db: Pick<CommandTx, 'floorSyncEvent'>,
  send: { readonly deviceId: string | null; readonly sentAt: string | undefined; readonly events: readonly PressedEvent[]; readonly receivedAt: Date },
): Promise<(event: PressedEvent) => Date | null> {
  const { deviceId, receivedAt } = send
  const sentAt = send.sentAt ? parseInstant(send.sentAt) : null
  const timeOf = (event: PressedEvent) => ({ occurredAt: event.occurredAt ? parseInstant(event.occurredAt) : null, sentAt, receivedAt, seq: event.seq ?? null })
  const pressed = send.events.map(timeOf)
  const first = pressed.flatMap((time) => pressedBySend(time) ?? []).sort((a, b) => a.getTime() - b.getTime())[0]
  if (!deviceId || !first) return () => null
  const select = { serverTime: true, clockSkewSeconds: true, deviceSeq: true, deviceTime: true } as const
  const before = await db.floorSyncEvent.findFirst({ where: { deviceId, clockSkewSeconds: { not: null }, serverTime: { lte: first } }, orderBy: { serverTime: 'desc' }, select })
  // Never heard of before the oldest of them: what was heard since may still be before the others.
  const since = await db.floorSyncEvent.findMany({ where: { deviceId, serverTime: { gt: first } }, orderBy: { serverTime: 'asc' }, select })
  const heard = [...(before ? [before] : []), ...since].map((row): HeardEvent => ({ serverTime: row.serverTime, skewSeconds: row.clockSkewSeconds, seq: row.deviceSeq, deviceTime: row.deviceTime }))
  return (event) => workedAtOf(timeOf(event), heard, pressed)
}
