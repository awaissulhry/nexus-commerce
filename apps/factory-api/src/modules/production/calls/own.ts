import type { Prisma } from '@nexus/factory-db'
import { isPerPersonCode, placeOfStation } from '@nexus/factory-domain/production/calls/place'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'
import { withLeft } from './left'
import { CALL_COLUMNS, openCallOf, type CallRow, type Reader } from './store'

/**
 * Whose open call a second tap shows. A call for help never waits behind the call of another person:
 *
 *   SAFETY                       who calls is often not who is hurt, so a person may have several open calls, and a press closes none of them: which
 *                                of them it answers is factory-domain calls/press (./station.ts). Here only the second tap of one press is
 *                                the same call: ten seconds; where a call names nobody a minute, unless the press says "another person"
 *   at no station                one call for each device and kind, and for each person named: the open one this device sent for them
 *   every other kind, at a       one call for each station and kind, whoever presses there: the machine is down once
 *   station
 *
 * The database keeps the same three rules (…_production_help_call_place_guards; of a person hurt only the second tap, ten seconds), so two taps in one
 * moment end as one call.
 */

export interface Presser {
  readonly siteId: string
  readonly type: { readonly id: string; readonly code: string }
  readonly deviceId: string
  /** The person a call of theirs would name; null: it names nobody (the site records stations, or they have not read the notice). */
  readonly workerId: string | null
  /** The station they stand at (or name); null: at none. */
  readonly stationId: string | null
  /** When they pressed. */
  readonly pressedAt: Date
  /** The press says that it is for another person than the open calls'. */
  readonly another?: boolean | undefined
}

const OPEN = ['SENT', 'SEEN', 'ON_THE_WAY'] as const

/** The person's SAFETY calls, and their other calls from no station (about no basket), as the database's two rules count them. */
const safetyOf = (who: Pick<Presser, 'deviceId' | 'workerId'>): Prisma.HelpCallWhereInput => ({ perPerson: true, workerId: who.workerId, ...(who.workerId === null ? { deviceId: who.deviceId } : {}) })
const awayOf = (who: Pick<Presser, 'deviceId' | 'workerId'>): Prisma.HelpCallWhereInput => ({ standsElsewhere: true, perPerson: false, bundleId: null, deviceId: who.deviceId, workerId: who.workerId })

/** Of the calls for a person hurt only one of the same moment is surely about the same person. */
const sameMoment = (who: Pick<Presser, 'workerId' | 'pressedAt' | 'another'>): Prisma.HelpCallWhereInput => {
  const moment = who.another || who.workerId !== null ? CALL_LIMITS.anotherPressMs : CALL_LIMITS.samePressMs
  return { sentAt: { gte: new Date(who.pressedAt.getTime() - moment), lte: new Date(who.pressedAt.getTime() + moment) } }
}

/** The open calls for a person hurt that are this person's (they name nobody: this device's): the twenty newest, the newest last. No press closes one. */
export const safetyCallsOf = async (db: Reader, who: Pick<Presser, 'siteId' | 'deviceId' | 'workerId'>): Promise<CallRow[]> =>
  withLeft<CallRow>(db, (await db.helpCall.findMany({ where: { siteId: who.siteId, status: { in: [...OPEN] }, ...safetyOf(who) }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: 20, select: CALL_COLUMNS })).reverse(), new Date())

/** The person's own open call of the kind that a press of this moment is the second tap of, or (every kind but SAFETY) that it shows; or null. */
export async function ownOpenCall(db: Reader, who: Presser): Promise<CallRow | null> {
  if (!isPerPersonCode(who.type.code) && who.stationId !== null) return openCallOf(db, who.stationId, who.type.id, null)
  return db.helpCall.findFirst({
    where: { siteId: who.siteId, typeId: who.type.id, status: { in: [...OPEN] }, ...(isPerPersonCode(who.type.code) ? { ...safetyOf(who), ...sameMoment(who) } : awayOf(who)) },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    select: CALL_COLUMNS,
  })
}

/** The person's last call for a person hurt, closed since this moment; null: none, or they have an open one. */
export async function closedSafetyOf(db: Reader, who: Omit<Presser, 'type' | 'stationId' | 'pressedAt'>, since: Date): Promise<CallRow | null> {
  // One that is about the same person as another call was closed by nobody.
  const last = await db.helpCall.findFirst({ where: { siteId: who.siteId, lapsedAt: null, ...safetyOf(who) }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], select: CALL_COLUMNS })
  const at = last?.solvedAt ?? last?.cancelledAt ?? null
  return last && at && at >= since ? last : null
}

/** A press that was kept on the device: whose, of what, where they stood then (null: at no station) and when. */
export interface LatePress {
  readonly siteId: string
  readonly type: { readonly id: string; readonly code: string }
  readonly bundleId: string | null
  readonly workerId: string
  readonly station: { readonly id: string; readonly code: string; readonly name: string } | null
  /** At no station: the place that is known; null: none. */
  readonly place: string | null
  readonly pressedAt: Date
}

/**
 * The call that answered a press kept on the device meanwhile: this person's of the kind (and basket) that was SOLVED after they pressed.
 * They called again another way and got their help, so the late press rings nobody. A call that was taken back answers nothing: nobody came.
 * Every kind but SAFETY: it is about a place, and help for another machine is no help for this one, so only a call from the same station or department
 * answers it, or one from no station that is said to be there or whose place nobody said. A press for a person hurt is never answered like this: a
 * solved call rings nobody, and who pressed may have found another person (./station.ts sendCall).
 */
export function answeredSince(db: Reader, press: LatePress): Promise<CallRow[]> {
  const samePlace: Prisma.HelpCallWhereInput = press.bundleId !== null
    ? {}
    : press.station === null
      ? { standsElsewhere: true, ...(press.place === null ? {} : { OR: [{ place: null }, { place: press.place }] }) }
      : { OR: [{ standsElsewhere: false, stationId: press.station.id }, { standsElsewhere: true, place: null }, { standsElsewhere: true, place: placeOfStation(press.station) }] }
  return db.helpCall.findMany({
    where: { siteId: press.siteId, typeId: press.type.id, bundleId: press.bundleId, workerId: press.workerId, teamId: null, status: 'SOLVED', solvedAt: { gte: press.pressedAt }, AND: [samePlace] },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: 20,
    select: CALL_COLUMNS,
  })
}

/** The open calls a device shows as its own: those of its station (never another person's SAFETY call), and the person's own from elsewhere. */
export const shownAsOwn = (who: Omit<Presser, 'type' | 'pressedAt'>): Prisma.HelpCallWhereInput => ({
  siteId: who.siteId,
  teamId: null,
  status: { in: [...OPEN] },
  OR: [...(who.stationId === null ? [] : [{ stationId: who.stationId, standsElsewhere: false, perPerson: false }]), safetyOf(who), awayOf(who)],
})

/** May who is signed in here close the call or add to it: their own, or (every kind but SAFETY) one of this device or its station. */
export const isPressersCall = (call: Pick<CallRow, 'deviceId' | 'workerId' | 'stationId' | 'standsElsewhere' | 'perPerson'>, who: { readonly deviceId: string; readonly workerId: string; readonly stationId: string | null }): boolean =>
  call.perPerson
    ? call.workerId === null
      ? call.deviceId === who.deviceId
      : call.workerId === who.workerId
    : call.deviceId === who.deviceId || (!call.standsElsewhere && call.stationId === who.stationId)
