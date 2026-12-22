import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { SAFETY_INCIDENTS_PEOPLE } from '@nexus/factory-domain/safety/incidents/permissions'
import type { CommandTx } from '../../core/command'
import { hurtRefusals } from '../floor-sync/hurt'

/**
 * Who called for a person who is hurt is somebody's health: once the call is closed only the safety people read it
 * (modules/safety/incidents/call-health.ts). The history keeps who pressed, for good; so whoever lacks the right to the protected people of an
 * accident at that site reads the rows of such a call without who and without which device, and the other rows of the same press too (the pause
 * booked for it names the same person). Asked for the rows of one person, they do not get them: a match would say it as well.
 */
type Reader = FactoryClient | CommandTx

interface Row {
  readonly audience: string
  readonly requestId: string
}

/**
 * Of these floor requests: those that wrote a call for a hurt person (or one that was refused on its way) the reader may not read the people of.
 * Once its health went after its term nobody reads who it was, here either: the call says so, a refused one is no longer there.
 */
async function hiddenRequests(db: Reader, actor: Actor, where: Prisma.AuditLogWhereInput): Promise<Set<string>> {
  const rows = await db.auditLog.findMany({ where: { AND: [where, { recordType: { in: ['HelpCall', 'FloorRefusedAction', 'FloorSyncEvent'] }, audience: 'FLOOR' }] }, select: { recordType: true, recordId: true, requestId: true } })
  const idsOf = (type: string) => [...new Set(rows.flatMap((row) => (row.recordType === type && row.recordId ? [row.recordId] : [])))]
  const reads = (place: { readonly companyId: string; readonly siteId: string }) => can(actor, SAFETY_INCIDENTS_PEOPLE, place)
  // A call sent again because its answer was lost writes only the ledger of the device: that row says the call it became.
  const eventIds = idsOf('FloorSyncEvent')
  const events = eventIds.length === 0 ? [] : await db.floorSyncEvent.findMany({ where: { id: { in: eventIds }, resultType: 'HelpCall' }, select: { id: true, resultId: true } })
  const refusedIds = idsOf('FloorRefusedAction')
  const callIds = [...new Set([...idsOf('HelpCall'), ...events.map((event) => event.resultId)])]
  const calls = callIds.length === 0 ? [] : await db.helpCall.findMany({ where: { id: { in: callIds }, type: { code: SAFETY_CODE } }, select: { id: true, siteId: true, healthErasedAt: true, station: { select: { companyId: true } } } })
  const refused = await hurtRefusals(db, refusedIds)
  const there = new Set((refusedIds.length === 0 ? [] : await db.floorRefusedAction.findMany({ where: { id: { in: refusedIds } }, select: { id: true } })).map((row) => row.id))
  const hidden = new Set([
    ...calls.filter((call) => call.healthErasedAt !== null || !reads({ companyId: call.station.companyId, siteId: call.siteId })).map((call) => call.id),
    ...[...refused.values()].filter((row) => !reads(row)).map((row) => row.id),
    ...refusedIds.filter((id) => !there.has(id)),
  ])
  for (const event of events) if (hidden.has(event.resultId)) hidden.add(event.id)
  return new Set(rows.filter((row) => row.recordId !== null && hidden.has(row.recordId)).map((row) => row.requestId))
}

/** What of a row's values names the person or their phone; new rows of such a call hold none of it (production/calls/station.ts). */
const NAMING = ['workerId', 'employeeId', 'deviceId', 'note', 'solvedById', 'cancelledById', 'seenById', 'onTheWayById', 'createdById', 'discardedById', 'clientEventId']
const unnamed = (values: Prisma.JsonValue | null): Prisma.JsonValue | null =>
  values !== null && typeof values === 'object' && !Array.isArray(values) ? Object.fromEntries(Object.entries(values).filter(([key]) => !NAMING.includes(key))) : values

/** The rows that are the call itself. Another record of the same press (the pause it booked) has a page of its own that names the person: no way to it from here. */
const ABOUT_THE_CALL: ReadonlySet<string> = new Set(['HelpCall', 'FloorRefusedAction'])

interface Named extends Row {
  readonly actorId: string
  readonly recordType: string
  readonly recordId: string
  readonly before: Prisma.JsonValue | null
  readonly after: Prisma.JsonValue | null
  readonly deviceId?: string | null
  /** A press of the floor is known by its device and its own number: the key says the device too. */
  readonly idempotencyKey?: string | null
}
export type Walled<R> = Omit<R, 'actorId' | 'recordId'> & { readonly actorId: string | null; readonly recordId: string | null }

/** The rows as this reader reads them: without who and which device where the press was about a hurt person. */
export async function wallHurtCalls<R extends Named>(db: Reader, actor: Actor, rows: readonly R[]): Promise<Walled<R>[]> {
  const requests = [...new Set(rows.filter((row) => row.audience === 'FLOOR').map((row) => row.requestId))]
  const hidden = requests.length === 0 ? new Set<string>() : await hiddenRequests(db, actor, { requestId: { in: requests } })
  if (hidden.size === 0) return [...rows]
  return rows.map((row) =>
    row.audience === 'FLOOR' && hidden.has(row.requestId)
      ? { ...row, actorId: null, recordId: ABOUT_THE_CALL.has(row.recordType) ? row.recordId : null, ...('deviceId' in row ? { deviceId: null } : {}), ...('idempotencyKey' in row ? { idempotencyKey: null } : {}), before: unnamed(row.before), after: unnamed(row.after) }
      : row,
  )
}

/** Asked for these people's rows: without those of such a press. */
export async function withoutHurtCalls(db: Reader, actor: Actor, actorIds: readonly string[]): Promise<Prisma.AuditLogWhereInput> {
  if (actorIds.length === 0) return {}
  const hidden = await hiddenRequests(db, actor, { actorId: { in: [...actorIds] } })
  return hidden.size === 0 ? {} : { requestId: { notIn: [...hidden] } }
}
