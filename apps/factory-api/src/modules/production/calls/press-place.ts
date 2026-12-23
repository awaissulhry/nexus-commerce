import { placeOfStation } from '@nexus/factory-domain/production/calls/place'
import type { PressPlace } from '@nexus/factory-domain/production/calls/press'
import type { CommandCaller } from '../../../core/command'
import type { CallRow } from './store'
import { leftStation, type Whereabouts } from './whereabouts'

/** Where a press for a person hurt is. */
export interface Pressed {
  /** The station of the tablet, or the one they named; null: at none. */
  readonly station: { readonly id: string; readonly code: string; readonly name: string } | null
  /** At no station: the place their phone knows; null: none. */
  readonly known: string | null
  readonly where: Whereabouts
  /** When they picked that place on the phone; null: they did not pick it there. */
  readonly pickedAt: Date | null
}

/**
 * Is a press at the place of a call, surely at another one, or can nobody tell (factory-domain calls/press)? A department picked BEFORE the call
 * says nothing sure of a call from a tablet's station: they may have pressed there on their way, and stand there still.
 */
export async function pressPlaceOf(caller: CommandCaller, call: Pick<CallRow, 'standsElsewhere' | 'stationId' | 'lineId' | 'place' | 'sentAt'>, press: Pressed): Promise<PressPlace> {
  const surely = (press.station !== null || press.where.departmentId === null || (press.pickedAt?.getTime() ?? 0) > call.sentAt.getTime()) ? 'OTHER' : 'UNKNOWN'
  if (!call.standsElsewhere) {
    if (press.station !== null) return press.station.id === call.stationId ? 'SAME' : 'OTHER'
    if (press.known === null) return 'UNKNOWN'
    return (await caller.withClient((db) => leftStation(db, call, press.where))) ? surely : 'SAME'
  }
  const here = press.station ? placeOfStation(press.station) : press.known
  if (here === null || call.place === null) return 'UNKNOWN'
  return here === call.place ? 'SAME' : surely
}

/** These calls with where the press is, seen from each. */
export async function pressPlacesOf(caller: CommandCaller, calls: readonly CallRow[], press: Pressed): Promise<(call: Pick<CallRow, 'id'>) => PressPlace> {
  const places = new Map<string, PressPlace>()
  for (const call of calls) places.set(call.id, await pressPlaceOf(caller, call, press))
  return (call) => places.get(call.id) ?? 'UNKNOWN'
}
