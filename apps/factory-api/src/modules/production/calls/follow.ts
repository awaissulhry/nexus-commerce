import { hurtNow, isOldCall } from '@nexus/factory-domain/production/calls/ring'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { safetyCallsOf } from './own'
import { pressPlaceOf } from './press-place'
import { knownPlaceOf, namedWorker, tellCaller } from './station'
import { whereaboutsOf } from './whereabouts'

/**
 * Who called for a person hurt picks another department on their device: they may have run on for help, or for bandages, and the hurt person lies
 * where they were. So the call stays where it is, with who comes; it only says where who called is now. Never of an old call, and never while
 * somebody is with the hurt person: then the pick is about their work. Every other kind of call is about a place (the machine, the pieces). A site
 * that names nobody: only the calls of the person's own phone (a shared tablet may hold somebody else's). It never stands in the way of the pick itself.
 */
export async function followPerson(caller: CommandCaller, context: FloorContext): Promise<void> {
  try {
    const where = await whereaboutsOf(caller, context)
    if (where.departmentId === null && !where.atWarehouse) return
    const calls = await caller.withClient(async (db) => {
      const named = await namedWorker(db, context.siteId, context.actorId)
      if (!named && (await db.device.findUnique({ where: { id: context.deviceId }, select: { mode: true } }))?.mode !== 'PHONE') return []
      return safetyCallsOf(db, { siteId: context.siteId, deviceId: context.deviceId, workerId: named?.workerId ?? null })
    })
    const now = new Date()
    for (const call of calls.filter((row) => !isOldCall(row, row.comers, now) && hurtNow(row, row.comers).here.length === 0)) {
      const place = await knownPlaceOf(caller, call.station.companyId, where)
      if (place === null) continue
      // Picked this moment, so it is surely where they are.
      const at = await pressPlaceOf(caller, call, { station: null, known: place, where, pickedAt: now })
      const walked = at === 'SAME' ? null : place
      if (walked !== call.callerPlace) await tellCaller(caller, call, walked)
    }
  } catch {
    // The next press of the red button tells it.
  }
}
