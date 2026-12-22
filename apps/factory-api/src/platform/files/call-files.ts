import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { readsHealthOfCall } from '../../modules/safety/incidents/call-health'

/**
 * The photos and voice notes of a call for a person who is hurt show somebody's health: once the call is closed only the safety people and
 * the one who called open them (modules/safety/incidents/hurt-calls, THE rule for a call's words too). Any other call's files: as before.
 */
export async function opensCallFiles(caller: CommandCaller, context: RequestContext, record: { readonly recordType: string; readonly recordId: string }): Promise<boolean> {
  if (record.recordType !== 'HelpCall' || context.audience === 'system' || !isUuid(record.recordId)) return true
  const call = await caller.withClient((db) => db.helpCall.findUnique({ where: { id: record.recordId }, select: { siteId: true, status: true, workerId: true, type: { select: { code: true } }, station: { select: { companyId: true } } } }))
  // Out of reach or gone: the file's other walls answer.
  if (!call) return true
  return readsHealthOfCall(actorOf(context), { companyId: call.station.companyId, siteId: call.siteId }, { typeCode: call.type.code, status: call.status }, context.audience === 'floor' && call.workerId === context.actorId)
}
