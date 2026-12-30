import { parseInstant } from '@nexus/factory-domain/core/time'
import { pressedBySend, workedAtOf } from '@nexus/factory-domain/production/scans/worked-at'
import type { CommandTx } from '../../../core/command'

/**
 * When the work of each event of ONE send was done, by the server's clock (factory-domain scans/worked-at). The tablet's clock is held against the
 * server's at the send, and against what the office last heard of it BEFORE that very work: what it says since would be the same clock, set
 * meanwhile. One send may carry what waited for days for somebody else, so each event looks from its own moment.
 */
export async function workedAtOfSend(
  db: Pick<CommandTx, 'floorSyncEvent'>,
  send: { readonly deviceId: string | null; readonly sentAt: string | undefined; readonly occurredAt: readonly (string | undefined)[]; readonly receivedAt: Date },
): Promise<(occurredAt: string | undefined) => Date | null> {
  const { deviceId, receivedAt } = send
  const sentAt = send.sentAt ? parseInstant(send.sentAt) : null
  const timeOf = (occurredAt: string | undefined) => ({ occurredAt: occurredAt ? parseInstant(occurredAt) : null, sentAt, receivedAt })
  const pressed = send.occurredAt.flatMap((occurredAt) => pressedBySend(timeOf(occurredAt)) ?? []).sort((a, b) => a.getTime() - b.getTime())
  if (!deviceId || pressed.length === 0) return () => null
  const [first, last] = [pressed[0]!, pressed.at(-1)!]
  const select = { serverTime: true, clockSkewSeconds: true } as const
  const before = await db.floorSyncEvent.findFirst({ where: { deviceId, clockSkewSeconds: { not: null }, serverTime: { lte: first } }, orderBy: { serverTime: 'desc' }, select })
  const since = last > first ? await db.floorSyncEvent.findMany({ where: { deviceId, clockSkewSeconds: { not: null }, serverTime: { gt: first, lte: last } }, orderBy: { serverTime: 'asc' }, select }) : []
  const heard = [...(before ? [before] : []), ...since]
  return (occurredAt) => {
    const time = timeOf(occurredAt)
    const at = pressedBySend(time)
    return at ? workedAtOf({ ...time, lastSkewSeconds: heard.findLast((row) => row.serverTime <= at)?.clockSkewSeconds ?? null }) : null
  }
}
