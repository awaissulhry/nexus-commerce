import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { safetyCallsOf } from './own'
import { callFromElsewhere, knownPlaceOf, namedWorker, tellPlace } from './station'
import { leftStation, whereaboutsOf } from './whereabouts'

/**
 * A person hurt who says on their device where they are now: their open calls go with them, so whoever comes runs to the new place. A call
 * from a tablet's station cannot leave it: a new one takes its place, and everybody hears it. Every other kind of call is about a place (the machine, the pieces): it stays where it was sent
 * from. A site that names nobody: only the calls of the person's own phone (a shared tablet may hold somebody else's). It never stands in the way
 * of the pick itself.
 */
export async function followPerson(caller: CommandCaller, context: FloorContext): Promise<void> {
  try {
    const where = await whereaboutsOf(caller, context)
    if (where.departmentId === null) return
    const calls = await caller.withClient(async (db) => {
      const named = await namedWorker(db, context.siteId, context.actorId)
      if (!named && (await db.device.findUnique({ where: { id: context.deviceId }, select: { mode: true } }))?.mode !== 'PHONE') return []
      return safetyCallsOf(db, { siteId: context.siteId, deviceId: context.deviceId, workerId: named?.workerId ?? null })
    })
    for (const call of calls) {
      const place = await knownPlaceOf(caller, call.station.companyId, where)
      if (place === null) continue
      if (!call.standsElsewhere) {
        if (await caller.withClient((db) => leftStation(db, call, where))) await callFromElsewhere(caller, call, where, place)
      } else if (place !== call.place) await tellPlace(caller, call, place)
    }
  } catch {
    // The next press of the red button tells it.
  }
}
