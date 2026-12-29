import { hurtNow, SHIFT_MS } from '@nexus/factory-domain/production/calls/ring'
import { CALL_REFUSALS, isOpenCall, type SamePersonAnswer } from '@nexus/factory-domain/production/calls/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { command, type CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { floorOf, refuse } from './access'
import { giveWayInCommand, ringInCommand } from './ring'
import { isSendersCall, raiseCallInCommand } from './station'
import { callAfter, callForReceipt, lockCall, readCall, readType, siteOf, stationOf, type CallRow } from './store'
import { whereaboutsOf } from './whereabouts'

/**
 * Two open calls for a person hurt of one caller: is it the same person? No machine may say it, only who called (./station.ts keeps both open), on
 * the card of the newer call:
 *
 *   HERE_NOW      the person is at the place of the newer call: the earlier one gives way to it
 *   STILL_THERE   the person is where they were (who called ran for help and pressed again): the newer one gives way, and the earlier one rings
 *   "Another person", and no answer at all: both stay; nothing is sent
 *
 * The call that gives way names the other one as what it led to, so whoever was coming reads both places, and safety asks for one report. It never
 * gives way while somebody stands there: they see who is hurt, and they close it. There is a way back (`callAgainFor`): a closed call cannot open
 * again, so a new one goes out from the old place with the old words.
 */
export async function samePerson(caller: CommandCaller, callId: string, body: { readonly earlierId: string; readonly answer: SamePersonAnswer }, key?: string) {
  const context = floorOf(caller)
  const newer = await ownHurtCall(caller, context, callId)
  const earlier = await ownHurtCall(caller, context, body.earlierId)
  if (newer.id === earlier.id || newer.workerId !== earlier.workerId) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  const [goesId, staysId] = body.answer === 'HERE_NOW' ? [earlier.id, newer.id] : [newer.id, earlier.id]
  const { result, replayed } = await command(caller, { name: 'production.samePersonHurt', idempotencyKey: key, input: { callId, ...body } }, async (tools) => {
    const { tx, now } = tools
    // Always in the same order, so two answers at one moment never wait for each other.
    const locked = new Map<string, CallRow | null>()
    for (const id of [goesId, staysId].sort()) locked.set(id, await lockCall(tx, id))
    const goes = locked.get(goesId)
    const stays = locked.get(staysId)
    if (!goes || !stays) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
    for (const call of [goes, stays]) if (!isOpenCall(call.status)) refuse(call.status === 'SOLVED' ? CALL_REFUSALS.SOLVED : CALL_REFUSALS.CANCELLED)
    if (hurtNow(goes, goes.comers).here.length > 0) refuse(CALL_REFUSALS.SOMEBODY_THERE)
    await giveWayInCommand(tools, goes, body.answer === 'HERE_NOW' ? 'Who called said: the same person, who is at the place of the newer call now.' : 'Who called said: the same person, who is still at the place of the earlier call.')
    await tx.helpCall.update({ where: { id: goes.id }, data: { outcomeRecordType: 'HelpCall', outcomeRecordId: stays.id }, select: { id: true } })
    // What was said of the person goes with them.
    if (stays.note === null && goes.note !== null) await tx.helpCall.update({ where: { id: stays.id }, data: { note: goes.note, updatedAt: now }, select: { id: true } })
    if (body.answer === 'STILL_THERE') await ringInCommand(tools, (await lockCall(tx, stays.id))!, 'PRESSED', now)
    return { call: await callForReceipt(tx, (await readCall(tx, stays.id))!, context, now), closedId: goes.id }
  })
  return { ...(await callAfter(caller, context, result)), replayed }
}

/** "Not right": the call that gave way was about another person after all, or its place was right. A new one goes out, from its place and with its words. */
export async function callAgainFor(caller: CommandCaller, callId: string, body: { readonly clientEventId: string }, key?: string) {
  const context = floorOf(caller)
  const old = await ownHurtCall(caller, context, callId)
  const ended = old.lapsedAt
  if (isOpenCall(old.status) || ended === null || Date.now() - ended.getTime() > SHIFT_MS) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  const site = (await caller.withClient((db) => siteOf(db, context.siteId)))!
  const station = await caller.withClient((db) => stationOf(db, old.stationId))
  const type = await caller.withClient((db) => readType(db, old.typeId))
  if (!type || !station || station.status !== 'ACTIVE') throw new NotFoundError('Station not found at this site.', 'Postazione non trovata in questo stabilimento.')
  const { deviceStationId } = await whereaboutsOf(caller, context)
  const { result, replayed } = await command(caller, { name: 'production.sendCall', idempotencyKey: key ?? `${context.deviceId}.${body.clientEventId}`, input: { callId, ...body } }, async (tools) => {
    const id = await raiseCallInCommand(tools, {
      context,
      site,
      station,
      ...(old.standsElsewhere ? { elsewhere: { place: old.place } } : {}),
      type,
      deviceStationId,
      body: { clientEventId: body.clientEventId, note: old.note ?? undefined, workOrderId: old.workOrderId ?? undefined, bundleId: old.bundleId ?? undefined },
      occurredAt: null,
      another: true,
    })
    return { call: await callForReceipt(tools.tx, (await readCall(tools.tx, id))!, context, tools.now) }
  })
  return { ...(await callAfter(caller, context, result)), replayed }
}

/** A call for a person hurt that who is signed in here sent (it names nobody: this device). */
async function ownHurtCall(caller: CommandCaller, context: FloorContext, callId: string): Promise<CallRow> {
  const call = await caller.withClient((db) => readCall(db, callId))
  if (!call || call.siteId !== context.siteId || !call.perPerson || !(await isSendersCall(caller, context, call))) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  return call
}
