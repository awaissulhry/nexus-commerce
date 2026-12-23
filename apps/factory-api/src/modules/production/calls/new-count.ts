import { NEW_COUNT_CALLS } from '@nexus/factory-domain/production/calls/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { floorOf } from './access'
import { routedStationOf } from './routed-station'
import { knownPlaceOf, openOrRaiseCallInCommand, placeOf } from './station'
import { stationOf, typesOfSite } from './store'

/**
 * The call that brings the team leader to a basket's new count (../scans/scans.ts: something in a basket that came back is bad, and the count
 * waits for their yes). It is written in the command that asks the count, so there is never an ask nobody was called to, whichever way it came:
 * pressed, or kept on a phone with no network and sent later.
 *
 * `newCountCall` reads what a call needs before that command and answers its writing. Null: this site has no such call, or nobody to route it to:
 * the count is asked all the same. An open call of the same kind for the same basket stands for it.
 */
export async function newCountCall(caller: CommandCaller, basket: { readonly id: string; readonly workOrderId: string }): Promise<((tools: CommandTools, call: { readonly clientEventId: string; readonly note: string }) => Promise<void>) | null> {
  const context = floorOf(caller)
  const here = await placeOf(caller, context)
  const types = await caller.withClient((db) => typesOfSite(db, context.siteId, { active: true }))
  const type = NEW_COUNT_CALLS.map((code) => types.find((row) => row.code === code)).find((row) => row !== undefined)
  if (!type) return null
  // Who stands at no station calls the team leaders of the site; a site with nobody to route to has no such call.
  const stationId = here.stationId ?? (await routedStationOf(caller, context, { bundleId: basket.id, typeId: type.id }).catch(() => null))
  const station = stationId ? await caller.withClient((db) => stationOf(db, stationId)) : null
  if (!station || station.siteId !== context.siteId || station.status !== 'ACTIVE') return null
  const place = here.stationId ? null : await knownPlaceOf(caller, station.companyId, here)
  return async (tools, call) => {
    await openOrRaiseCallInCommand(tools, {
      context,
      site: here.site,
      station,
      ...(here.stationId ? {} : { elsewhere: { place } }),
      type,
      deviceStationId: here.deviceStationId,
      body: { clientEventId: call.clientEventId, workOrderId: basket.workOrderId, bundleId: basket.id, note: call.note },
      // Now, also for a count a phone kept: the leader is called when there is something to answer.
      occurredAt: null,
    })
  }
}
