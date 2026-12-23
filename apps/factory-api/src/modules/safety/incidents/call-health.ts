import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { isOpenCall } from '@nexus/factory-domain/production/calls/rules'
import { readsCallHealth } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import type { Placed } from './access'

/**
 * Whether this reader reads the health in a call: its free words, its files, the name of who called. `own`: it is the reader's own call. A closed
 * call for a hurt person shows it to the floor only for the own call, and to nobody of the office: the safety people open it through the one door
 * that writes down who looked (./protected.ts openCall; `opensHealthOfCall` says who may). The tenant's system reads everything.
 */
export function readsHealthOfCall(actor: Actor & { readonly audience: string }, call: { readonly typeCode: string; readonly status: string }, own = false): boolean {
  return readsCallHealth({ hurt: call.typeCode === SAFETY_CODE, open: isOpenCall(call.status), system: actor.audience === 'system', own })
}

/** Whether this reader may open it there: the right to the people of an accident, at the call's site. */
export const opensHealthOfCall = (actor: Actor & { readonly audience: string }, place: Placed): boolean =>
  actor.audience === 'office' && can(actor, SAFETY_INCIDENTS_VIEW, place) && can(actor, SAFETY_INCIDENTS_PEOPLE, place)
