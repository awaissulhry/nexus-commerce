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
  const rows = await db.auditLog.findMany({ where: { AND: [where, { recordType: { in: ['HelpCall', 'FloorRefusedAction'] }, audience: 'FLOOR' }] }, select: { recordType: true, recordId: true, requestId: true } })
  const idsOf = (type: string) => [...new Set(rows.flatMap((row) => (row.recordType === type && row.recordId ? [row.recordId] : [])))]
  const reads = (place: { readonly companyId: string; readonly siteId: string }) => can(actor, SAFETY_INCIDENTS_PEOPLE, place)
  const [callIds, refusedIds] = [idsOf('HelpCall'), idsOf('FloorRefusedAction')]
  const calls = callIds.length === 0 ? [] : await db.helpCall.findMany({ where: { id: { in: callIds }, type: { code: SAFETY_CODE } }, select: { id: true, siteId: true, healthErasedAt: true, station: { select: { companyId: true } } } })
  const refused = await hurtRefusals(db, refusedIds)
  const there = new Set((refusedIds.length === 0 ? [] : await db.floorRefusedAction.findMany({ where: { id: { in: refusedIds } }, select: { id: true } })).map((row) => row.id))
  const hidden = new Set([
    ...calls.filter((call) => call.healthErasedAt !== null || !reads({ companyId: call.station.companyId, siteId: call.siteId })).map((call) => call.id),
    ...[...refused.values()].filter((row) => !reads(row)).map((row) => row.id),
    ...refusedIds.filter((id) => !there.has(id)),
  ])
  return new Set(rows.filter((row) => row.recordId !== null && hidden.has(row.recordId)).map((row) => row.requestId))
}

/** What of a row's values names the person or their phone; new rows of such a call hold none of it (production/calls/station.ts). */
const NAMING = ['workerId', 'employeeId', 'deviceId', 'note', 'solvedById', 'cancelledById', 'seenById', 'onTheWayById', 'createdById', 'discardedById', 'clientEventId']
const unnamed = (values: Prisma.JsonValue | null): Prisma.JsonValue | null =>
  values !== null && typeof values === 'object' && !Array.isArray(values) ? Object.fromEntries(Object.entries(values).filter(([key]) => !NAMING.includes(key))) : values

interface Named extends Row {
  readonly actorId: string
  readonly before: Prisma.JsonValue | null
  readonly after: Prisma.JsonValue | null
  readonly deviceId?: string | null
  /** A press of the floor is known by its device and its own number: the key says the device too. */
  readonly idempotencyKey?: string | null
}
export type Walled<R> = Omit<R, 'actorId'> & { readonly actorId: string | null }

/** The rows as this reader reads them: without who and which device where the press was about a hurt person. */
export async function wallHurtCalls<R extends Named>(db: Reader, actor: Actor, rows: readonly R[]): Promise<Walled<R>[]> {
  const requests = [...new Set(rows.filter((row) => row.audience === 'FLOOR').map((row) => row.requestId))]
  const hidden = requests.length === 0 ? new Set<string>() : await hiddenRequests(db, actor, { requestId: { in: requests } })
  if (hidden.size === 0) return [...rows]
  return rows.map((row) =>
    row.audience === 'FLOOR' && hidden.has(row.requestId)
      ? { ...row, actorId: null, ...('deviceId' in row ? { deviceId: null } : {}), ...('idempotencyKey' in row ? { idempotencyKey: null } : {}), before: unnamed(row.before), after: unnamed(row.after) }
      : row,
  )
}

/** Asked for these people's rows: without those of such a press. */
export async function withoutHurtCalls(db: Reader, actor: Actor, actorIds: readonly string[]): Promise<Prisma.AuditLogWhereInput> {
  if (actorIds.length === 0) return {}
  const hidden = await hiddenRequests(db, actor, { actorId: { in: [...actorIds] } })
  return hidden.size === 0 ? {} : { requestId: { notIn: [...hidden] } }
}
