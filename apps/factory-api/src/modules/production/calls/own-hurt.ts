import { CLOSED_TOLD_MS, type CallCloser } from '@nexus/factory-domain/production/calls/closed'
import { isOldCall } from '@nexus/factory-domain/production/calls/ring'
import { OPEN_CALL_STATUSES, type CallStatus } from '@nexus/factory-domain/production/calls/rules'
import type { CommandCaller } from '../../../core/command'
import { floorOf } from './access'
import { closerOfCall, heardWords, type HeardWords } from './heard'
import { closedSafetyOf } from './own'
import { withLeft } from './left'
import { CALL_COLUMNS, callRecord, type CallRow, type Reader } from './store'

/**
 * The open calls for a person hurt that who is signed in here sent themselves, with how they stand: who has it, who comes, who is there. The
 * floor says it on every page until the call is closed. Never an old one (no sign of life for half an hour): it answers no press any more, so
 * it may not comfort. A call that names nobody is this device's. Nearly always there is none, so nothing else is read then.
 */
export interface OwnHurt {
  readonly id: string
  readonly status: CallStatus
  readonly sentAt: string
  /** Where the call is: its station, or the place that was said; null: not said yet. They may have called for two people. */
  readonly place: string | null
  readonly heard: HeardWords | null
  /** Who marked it seen, where a name may be said. */
  readonly seenBy: string | null
  readonly comers: { readonly by: { readonly kind: 'USER' | 'WORKER'; readonly name: string | null } | null; readonly at: string; readonly here: string | null }[]
}

export async function ownHurtCalls(caller: CommandCaller): Promise<OwnHurt[]> {
  const context = floorOf(caller)
  const now = new Date()
  const found = await caller.withClient((db) =>
    db.helpCall.findMany({
      where: { siteId: context.siteId, perPerson: true, status: { in: [...OPEN_CALL_STATUSES] }, OR: [{ workerId: context.actorId }, { workerId: null, deviceId: context.deviceId }] },
      // The newest: calls that nobody ever closed must not stand before the one of now.
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      take: 20,
      select: CALL_COLUMNS,
    }),
  )
  if (found.length === 0) return []
  const rows = await caller.withClient((db: Reader) => withLeft<CallRow>(db, found.reverse(), now))
  return Promise.all(rows.filter((row) => !isOldCall(row, row.comers, now)).map(async (row) => {
    const heard = await heardWords(caller, row)
    const record = await caller.withClient((db) => callRecord(db, row, context, now, heard))
    return {
      id: record.id,
      status: record.status,
      sentAt: record.sentAt,
      place: record.where,
      heard: record.heard ?? null,
      seenBy: record.coming?.step === 'SEEN' ? (record.coming.by?.name ?? null) : null,
      comers: record.comers.map(({ by, at, here }) => ({ by, at, here })),
    }
  }))
}

/** Their last call for a person hurt that somebody else closed a moment ago, and who (a role): the person may still be hurt, so it never just goes away. */
export async function ownClosedHurt(caller: CommandCaller): Promise<{ readonly id: string; readonly by: CallCloser } | null> {
  const context = floorOf(caller)
  const call = await caller.withClient((db) => closedSafetyOf(db, { siteId: context.siteId, deviceId: context.deviceId, workerId: context.actorId }, new Date(Date.now() - CLOSED_TOLD_MS)))
  if (!call) return null
  const by = await closerOfCall(caller, call)
  return by === 'YOU' ? null : { id: call.id, by }
}
