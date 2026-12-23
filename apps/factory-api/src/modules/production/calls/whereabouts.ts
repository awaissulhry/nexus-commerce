import { pickStation, stationsOfDepartment, type SiteStation } from '@nexus/factory-domain/production/baskets/station-pick'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { standsAtWarehouse } from '../../inventory/warehouse-phone/stands'
import { workerLineOf } from '../baskets/worker-line'
import { systemView } from '../scans/access'
import { devicePlaceOf, sessionPlaceOf, type Reader } from './store'

/**
 * Where the person stands who calls from this device now.
 *
 *   a tablet at a station     its station, whatever department is picked on it: it cannot stand elsewhere
 *   a department was picked   the department, in words. A department brings one station for each kind of work, and two departments may do the
 *   (an own phone, a tablet   same kind: the station the pick took by itself says nothing of where the person stands, so no call names it.
 *   at no station)            Only a station they picked by hand is named, behind the department
 *   "I am at the warehouse"    said on an own phone: no department of the factory, so it has its own word
 *   nothing was picked        the line of a line's tablet, else not said yet
 *
 * A call from a department is no station's call: it hangs on the station picked by hand, else on one of the people who answer it
 * (./routed-station.ts), and says its place in words (HelpCall.place), which is what everybody who comes reads.
 */
export interface Whereabouts {
  /** The station the call is sent from; null: its place is in words. */
  readonly stationId: string | null
  /** The station picked by hand in the department. */
  readonly picked: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly departmentId: string | null
  /** The line whose leaders a call from no station goes to first. */
  readonly lineId: string | null
  /** The device's own station: a fixed tablet's (the station's waiting books only there). */
  readonly deviceStationId: string | null
  /** Where they stood in their last session on their own phone and have not said today (./store.ts): asked, never named as the place of a call. */
  readonly notSaid: { readonly departmentId: string; readonly stationId: string | null } | null
  /** They said that they are at the warehouse. */
  readonly atWarehouse?: true
}

const STATION = { id: true, code: true, name: true, siteId: true, lineId: true, status: true, workCentre: { select: { kind: true } } } as const

export async function whereaboutsOf(caller: CommandCaller, context: Pick<FloorContext, 'siteId' | 'deviceId' | 'actorId'>): Promise<Whereabouts> {
  const { device, session, department, stations, warehouse } = await caller.withClient(async (db: Reader) => {
    const device = await devicePlaceOf(db, context.deviceId)
    const session = await sessionPlaceOf(db, context)
    const said = session.departmentId !== null && (session.phone || device.stationId === null)
    return {
      device,
      session,
      warehouse: !said && device.stationId === null && (await standsAtWarehouse(db, context)),
      department: said ? await db.department.findUnique({ where: { id: session.departmentId! }, select: { workCentreKind: true } }) : null,
      stations: said && session.stationId ? await db.station.findMany({ where: { siteId: context.siteId, status: 'ACTIVE' }, select: STATION }) : [],
    }
  })
  if (!department) return { stationId: device.stationId, picked: null, departmentId: null, lineId: device.lineId, deviceStationId: device.stationId, notSaid: session.notSaid, ...(warehouse ? { atWarehouse: true as const } : {}) }

  const known: SiteStation[] = stations.map(({ workCentre, status, ...station }) => ({ ...station, kind: workCentre.kind, active: status === 'ACTIVE' }))
  const own = stationsOfDepartment(department, context.siteId, known)
  // A station that is none of this department's (its work was changed since) says nothing.
  const taken = stations.find((station) => station.id === session.stationId && own.some((one) => one.id === station.id)) ?? null
  const byItself = async (): Promise<string | null> => {
    try {
      const line = own.length > 1 ? await systemView(caller).withClient((db: Reader) => workerLineOf(db, context, serverClock.now())) : null
      const pick = pickStation(department, { siteId: context.siteId, lineId: line }, known)
      return pick.kind === 'TAKEN' ? pick.station.id : null
    } catch {
      // A press asks this: when their line cannot be read, the department is said without a station.
      return taken?.id ?? null
    }
  }
  const picked = taken && taken.id !== (await byItself()) ? { id: taken.id, code: taken.code, name: taken.name } : null
  return { stationId: null, picked, departmentId: session.departmentId, lineId: taken?.lineId ?? device.lineId, deviceStationId: device.stationId, notSaid: null }
}

/**
 * When they picked the department of their session on this device, or said that they are at the warehouse; null: neither. The session keeps no time of its own, so it is
 * read from the history of the pick. A press asks this, so it never fails: what cannot be read is no pick of now.
 */
export async function pickedAt(caller: CommandCaller, context: Pick<FloorContext, 'deviceId'>): Promise<Date | null> {
  try {
    return await systemView(caller).withClient(async (db: Reader) => {
      const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } })
      if (!device?.currentSessionId) return null
      const pick = await db.auditLog.findFirst({ where: { recordType: 'FloorSession', recordId: device.currentSessionId, action: { in: ['floor.session.pickDepartment', 'floor.session.atWarehouse'] } }, orderBy: [{ at: 'desc' }], select: { at: true } })
      return pick?.at ?? null
    })
  } catch {
    return null
  }
}

/** The station whose calls this person sees and may close as their own: the tablet's, or the one they picked by hand. */
export const standsAt = (where: Pick<Whereabouts, 'stationId' | 'picked'>): string | null => where.stationId ?? where.picked?.id ?? null

/**
 * Is the person somewhere else than the station their open call was sent from? A department is the station's own when no other department does
 * its kind of work: picked in the morning, it says nothing new of who called at a station of it. Not known where they are: no.
 */
export async function leftStation(db: Reader, call: { readonly stationId: string; readonly lineId: string | null }, where: Whereabouts): Promise<boolean> {
  const at = standsAt(where)
  if (at !== null) return at !== call.stationId
  if (where.departmentId === null) return where.lineId !== null && where.lineId !== call.lineId
  const station = await db.station.findUnique({ where: { id: call.stationId }, select: { workCentre: { select: { kind: true } } } })
  const departments = station ? await db.department.findMany({ where: { status: 'ACTIVE', workCentreKind: station.workCentre.kind }, select: { id: true } }) : []
  return !(departments.length === 1 && departments[0]!.id === where.departmentId)
}
