import { placeOfStation } from '@nexus/factory-domain/production/calls/place'
import { samePlace } from '@nexus/factory-domain/production/calls/press'
import type { CommandCaller } from '../../../core/command'
import type { CallRow } from './store'
import { leftStation, type Whereabouts } from './whereabouts'

/** Where a press for a person hurt is. */
export interface Pressed {
  /** The station of the tablet, or the one they named; null: at none. */
  readonly station: { readonly code: string; readonly name: string } | null
  /** At no station: the place their phone knows; null: none. */
  readonly known: string | null
  readonly deviceId: string
}

type Placed = Pick<CallRow, 'standsElsewhere' | 'station' | 'place' | 'deviceId'>

/** Is a press surely at the place that this call says (factory-domain calls/press)? */
export const isAtPlaceOf =
  (press: Pressed) =>
  (call: Placed): boolean =>
    samePlace({ place: press.station ? placeOfStation(press.station) : press.known, deviceId: press.deviceId }, { place: call.standsElsewhere ? call.place : placeOfStation(call.station), deviceId: call.deviceId })

/**
 * Is there anything new to say of where who called is, beside the place of their call? Not at that place, and not in the department of its station either:
 * picked in the morning, it says nothing of where they are now.
 */
export async function wentFrom(caller: CommandCaller, call: Placed & Pick<CallRow, 'stationId' | 'lineId'>, at: { readonly station: Pressed['station']; readonly known: string; readonly where: Whereabouts; readonly deviceId: string }): Promise<boolean> {
  if (isAtPlaceOf(at)(call)) return false
  return at.station !== null || call.standsElsewhere || (await caller.withClient((db) => leftStation(db, call, at.where)))
}
