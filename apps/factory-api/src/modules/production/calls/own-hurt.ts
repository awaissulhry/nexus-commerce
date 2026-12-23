import { placeOfStation } from '@nexus/factory-domain/production/calls/place'
import { isOldCall } from '@nexus/factory-domain/production/calls/ring'
import { OPEN_CALL_STATUSES, type CallStatus } from '@nexus/factory-domain/production/calls/rules'
import type { CommandCaller } from '../../../core/command'
import { floorOf } from './access'
import { heardWords, type HeardWords } from './heard'
import { CALL_COLUMNS, callRecord } from './store'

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
  const rows = await caller.withClient((db) =>
    db.helpCall.findMany({
      where: { siteId: context.siteId, perPerson: true, status: { in: [...OPEN_CALL_STATUSES] }, OR: [{ workerId: context.actorId }, { workerId: null, deviceId: context.deviceId }] },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      take: 5,
      select: CALL_COLUMNS,
    }),
  )
  if (rows.length === 0) return []
  return Promise.all(rows.filter((row) => !isOldCall(row, row.comers, now)).map(async (row) => {
    const heard = await heardWords(caller, row)
    const record = await caller.withClient((db) => callRecord(db, row, context, now, heard))
    return {
      id: record.id,
      status: record.status,
      sentAt: record.sentAt,
      place: record.saidPlace ? record.saidPlace.name : placeOfStation(row.station),
      heard: record.heard ?? null,
      seenBy: record.coming?.step === 'SEEN' ? (record.coming.by?.name ?? null) : null,
      comers: record.comers.map(({ by, at, here }) => ({ by, at, here })),
    }
  }))
}
