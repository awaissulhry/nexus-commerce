import { parseInstant } from '@nexus/factory-domain/core/time'
import { workedAtOf } from '@nexus/factory-domain/production/scans/worked-at'
import type { CommandTx } from '../../../core/command'

/**
 * When the work of each event of ONE send was done, by the server's clock (factory-domain scans/worked-at). The tablet's clock is held against the
 * server's at the send, and against what the office last heard of it BEFORE that work: what it says since would be the same clock, set meanwhile.
 */
export async function workedAtOfSend(
  db: Pick<CommandTx, 'floorSyncEvent'>,
  send: { readonly deviceId: string | null; readonly sentAt: string | undefined; readonly occurredAt: readonly (string | undefined)[]; readonly receivedAt: Date },
): Promise<(occurredAt: string | undefined) => Date | null> {
  const { deviceId, receivedAt } = send
  const sentAt = send.sentAt ? parseInstant(send.sentAt) : null
  const doneAt = (occurredAt: string | undefined, lastSkewSeconds: number | null) => workedAtOf({ occurredAt: occurredAt ? parseInstant(occurredAt) : null, sentAt, receivedAt, lastSkewSeconds })
  const first = send.occurredAt.flatMap((occurredAt) => doneAt(occurredAt, null) ?? []).sort((a, b) => a.getTime() - b.getTime())[0]
  if (!deviceId || !first) return () => null
  const heard = await db.floorSyncEvent.findFirst({ where: { deviceId, clockSkewSeconds: { not: null }, serverTime: { lte: first } }, orderBy: { serverTime: 'desc' }, select: { clockSkewSeconds: true } })
  return (occurredAt) => doneAt(occurredAt, heard?.clockSkewSeconds ?? null)
}
