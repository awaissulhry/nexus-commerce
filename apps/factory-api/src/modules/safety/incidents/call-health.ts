import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { isOpenCall } from '@nexus/factory-domain/production/calls/rules'
import { readsCallHealth } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { SAFETY_INCIDENTS_PEOPLE } from '@nexus/factory-domain/safety/incidents/permissions'
import type { Placed } from './access'

/**
 * Whether this reader reads the health in a call: its free words, its files, the name of who called. `own`: it is the reader's own call.
 * An office person by the right to the protected people of an incident, over the call's site; the floor only its own call. The tenant's
 * system reads everything (it writes the records).
 */
export function readsHealthOfCall(actor: Actor & { readonly audience: string }, place: Placed, call: { readonly typeCode: string; readonly status: string }, own = false): boolean {
  return readsCallHealth({
    hurt: call.typeCode === SAFETY_CODE,
    open: isOpenCall(call.status),
    protectedRight: actor.audience === 'system' || (actor.audience === 'office' && can(actor, SAFETY_INCIDENTS_PEOPLE, place)),
    own,
  })
}
