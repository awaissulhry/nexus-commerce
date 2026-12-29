import type { FastifyRequest } from 'fastify'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { answeredBy } from '@nexus/factory-domain/production/calls/press'
import { comingSince, hereSince, hurtStatus, isForgotten } from '@nexus/factory-domain/production/calls/ring'
import { CLOSED_TOLD_MS } from '@nexus/factory-domain/production/calls/closed'
import { minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import { isOpenCall, isPressedNow, sentAtOf } from '@nexus/factory-domain/production/calls/rules'
import { command, type CommandCaller } from '../../../core/command'
import { requireDevice } from '../../../platform/auth/floor/device'
import type { FloorDevice } from '../../../platform/auth/floor/store'
import { assertCsrf } from '../../../platform/auth/sessions/cookies'
import type { OfficeAuth } from '../../../platform/auth/sessions/office-auth'
import { asContext } from '../../../platform/branding/branding'
import { pressedAt } from '../../../platform/floor-sync/kinds'
import { systemContext } from '../../../platform/outbox/system'
import { departmentLooks } from '../baskets/store'
import { siteNumberOf } from './emergency'
import { closerOfCall, heardWords } from './heard'
import { safetyTypeOf } from './hurt'
import { closedSafetyOf, safetyCallsOf, type Presser } from './own'
import { isAtPlaceOf } from './press-place'
import { pressedAgain, ringOldCalls } from './ring'
import { routedStationOf } from './routed-station'
import { AlreadyOpen, isOpenCallClash, knownPlaceOf, raiseCallInCommand, stepInCommand, tellPlace } from './station'
import { callByClientEvent, readCall, siteOf, stationOf, type CallRow } from './store'

/**
 * A person is hurt and nobody is signed in on the device: the enrolled device calls by itself.
 *
 *   POST /production/calls/device/hurt           sends the call (the red button of the sign-in page; a call the device kept while its
 *                                                person's session ended). It names nobody. `another`: somebody else is hurt too
 *   POST /production/calls/device/hurt/place     where the person is, after the call went out from a device at no station
 *   POST /production/calls/device/hurt/mistake   the call taken back, in its first two minutes
 *   GET  /production/calls/device/hurt           how this device's calls stand, and the emergency number of the site
 *
 * Public, for the token of an enrolled device (requireDevice) and the CSRF double submit alone, so it opens nothing else: only this kind of
 * call, only at the device's own site, one call for each person hurt (a press from the place of an open one, or "call again" on its card, rings everybody
 * again; any other is a call of its own), each device its own number of requests, and no name of anybody in the answer. Who hears it is the one rule for every call (./heard.ts).
 */

const deviceView = (request: FastifyRequest, device: FloorDevice): CommandCaller => asContext(request, systemContext(device.tenantId, String(request.id)))
const presserOf = (device: FloorDevice, type: Presser['type'], pressedAt: Date): Presser => ({ siteId: device.siteId, type, deviceId: device.id, workerId: null, stationId: device.stationId, pressedAt })

export async function sendHurtFromDevice(auth: OfficeAuth, request: FastifyRequest, body: { readonly clientEventId: string; readonly occurredAt?: string | undefined; readonly sentAt?: string | undefined; readonly another?: boolean | undefined; readonly again?: boolean | undefined }) {
  assertCsrf(request)
  const { device } = await requireDevice(auth, request)
  const system = deviceView(request, device)
  const key = `${device.id}.${body.clientEventId}`
  const now = new Date()
  // The tablet's clock may be wrong: put right by how far it is off at the send, as every queued press is.
  const occurredAt = pressedAt(body.occurredAt, body.sentAt)

  const before = await system.withClient((db) => callByClientEvent(db, device.id, body.clientEventId))
  if (before) return { call: { id: before.id }, existing: true }

  const type = await safetyTypeOf(system, { id: device.siteId, companyId: device.companyId }, key)
  const who = presserOf(device, type, sentAtOf(occurredAt, now, true))
  await ringOldCalls(system, who)
  const own = device.stationId ? await system.withClient((db) => stationOf(db, device.stationId!)) : null
  const standsAt = own?.status === 'ACTIVE' ? own : null
  // Kept while its person was signed in, and sent when their session had ended: it says the department they had said
  // by that moment. One taken over from their last session (no placeToldAt) is where they stood yesterday: no call names it.
  const then = standsAt ? null : await system.withClient((db) => db.floorSession.findFirst({
    where: { siteId: device.siteId, deviceId: device.id, AND: [{ OR: [{ departmentId: { not: null }, placeToldAt: { lte: who.pressedAt } }, { atWarehouse: true }] }], startedAt: { lte: who.pressedAt }, endsAt: { gte: who.pressedAt }, idleExpiresAt: { gte: who.pressedAt }, OR: [{ endedAt: null }, { endedAt: { gte: who.pressedAt } }] },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { departmentId: true, atWarehouse: true },
  }))
  const place = standsAt ? null : await knownPlaceOf(system, device.companyId, { departmentId: then?.departmentId ?? null, lineId: device.lineId, atWarehouse: then?.atWarehouse })
  // Only a call that is surely of this place answers the press, or every open one when the press says "call again" (factory-domain calls/press). An old one
  // answers nothing: it was rung again beside it. Kept with no network: only a call of the very same station.
  const kept = !isPressedNow(who.pressedAt, now)
  const isHere = isAtPlaceOf({ station: standsAt, known: place, deviceId: device.id })
  const answered = async () =>
    answeredBy(await system.withClient((db) => safetyCallsOf(db, who)), { at: who.pressedAt, another: body.another ?? false, again: body.again && !kept }, (call) => isHere(call) && (!kept || !call.standsElsewhere))
  const open = await answered()
  if (open.length > 0) {
    for (const call of open) await pressedAgain(system, call, who.pressedAt, `${key}:${call.id}`)
    return { call: { id: open.at(-1)!.id }, existing: true }
  }

  const at = { siteId: device.siteId, deviceId: device.id, tenantId: device.tenantId, actorId: device.id }
  const station = standsAt ?? (await routedStationOf(system, at, { bundleId: null, typeId: type.id, lineId: device.lineId }).then((id) => system.withClient((db) => stationOf(db, id))))
  const site = (await system.withClient((db) => siteOf(db, device.siteId)))!
  try {
    const { result } = await command(system, { name: 'production.sendDeviceCall', idempotencyKey: key, input: { deviceId: device.id }, ...(occurredAt ? { deviceTime: occurredAt } : {}) }, async (tools) => {
      const id = await raiseCallInCommand(tools, { context: at, pressedBy: null, site, station: station!, ...(standsAt ? {} : { elsewhere: { place } }), another: true, type, deviceStationId: device.stationId, body: { clientEventId: body.clientEventId }, occurredAt })
      return { callId: id }
    })
    return { call: { id: result.callId }, existing: false }
  } catch (error) {
    // Two taps in one moment: the one that was first is the device's call. Whatever else went wrong is said, so that the press is sent again: it
    // must never pass for the call of somebody else.
    const won = error instanceof AlreadyOpen || isOpenCallClash(error) ? (await answered()).at(-1) : undefined
    if (won) return { call: { id: won.id }, existing: true }
    throw error
  }
}

/** A call this device sent for nobody by name, still open; else it is not here. */
async function ownOpen(system: CommandCaller, device: FloorDevice, callId: string): Promise<CallRow> {
  const call = await system.withClient((db) => readCall(db, callId))
  if (!call || call.deviceId !== device.id || call.workerId !== null || !call.perPerson || !isOpenCall(call.status)) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  return call
}

/** Where the person is, tapped on the device after the call went out. */
export async function placeOfDeviceCall(auth: OfficeAuth, request: FastifyRequest, body: { readonly callId: string; readonly departmentId: string }) {
  assertCsrf(request)
  const { device } = await requireDevice(auth, request)
  const system = deviceView(request, device)
  const call = await ownOpen(system, device, body.callId)
  const place = call.standsElsewhere ? await knownPlaceOf(system, device.companyId, { departmentId: body.departmentId, lineId: null }) : null
  if (place === null) throw new NotFoundError('Not a department of the factory.', 'Non è un reparto della fabbrica.')
  // The helper runs to what the call says: a place that could not be written is never told as told.
  const now = (await tellPlace(system, call, place)) ?? (await system.withClient((db) => readCall(db, call.id)))
  if (now?.place !== place) throw new ConflictError('The place did not go. Tap it again.', 'Non siamo riusciti a mandare il posto. Toccalo di nuovo.')
  return { call: { id: call.id }, place }
}

/** How long a call of the device can be taken back on it: a cloth or a pocket pressed the button. Later only who comes, or the office, closes it. */
const MISTAKE_MS = 2 * 60_000
const takesBack = (call: Pick<CallRow, 'createdAt'>, now: Date) => now.getTime() - call.createdAt.getTime() <= MISTAKE_MS

export async function takeBackDeviceCall(auth: OfficeAuth, request: FastifyRequest, body: { readonly callId: string }) {
  assertCsrf(request)
  const { device } = await requireDevice(auth, request)
  const system = deviceView(request, device)
  const call = await ownOpen(system, device, body.callId)
  if (!takesBack(call, new Date())) throw new ConflictError('It is too late to take this call back here: who comes, or the office, closes it.', 'È troppo tardi per ritirare qui questa chiamata: la chiude chi arriva, o l’ufficio.')
  await command(system, { name: 'production.cancelCallFromStation', idempotencyKey: `${device.id}.mistake.${call.id}`, input: { callId: call.id } }, async (tools) => {
    await stepInCommand(tools, call.id, 'CANCELLED', { at: tools.now, takerId: null, actor: 'STATION', reason: 'By mistake: taken back on the device that sent it.' })
    return { callId: call.id }
  })
  return { call: { id: call.id } }
}

/** How the device's own calls stand: no name of anybody (nobody is signed in to read it). */
export async function deviceHurt(auth: OfficeAuth, request: FastifyRequest) {
  const { device } = await requireDevice(auth, request)
  const system = deviceView(request, device)
  const now = new Date()
  const who = { siteId: device.siteId, deviceId: device.id, workerId: null }
  const { emergency, open, closed } = await system.withClient(async (db) => ({
    emergency: await siteNumberOf(db, device.siteId),
    // One that nobody closed in a whole shift stands on the list of the safety people; here it would hide what became of the call of today.
    open: (await safetyCallsOf(db, who)).filter((call) => !isForgotten(call, call.comers, now)),
    closed: await closedSafetyOf(db, who, new Date(now.getTime() - CLOSED_TOLD_MS)),
  }))
  const calls = await Promise.all(
    open.map(async (call) => ({
      id: call.id,
      status: hurtStatus(call, call.comers),
      minutes: minutesOpen(call.sentAt, now),
      /** Somebody has it on a screen: signed in on the floor, or a phone in a pocket that said it shows it. */
      heard: await heardWords(system, call).then((heard) => heard !== null && (heard.now || (heard.phones?.shown ?? 0) > 0)),
      comers: call.comers.map((comer) => ({ minutes: minutesOpen(comingSince(call, call.comers, comer), now), here: hereSince(call, comer) !== null })),
      place: call.place,
      /** Sent from no station, and nobody knows where: asked now. */
      asksPlace: call.standsElsewhere && call.place === null,
      /** Told on this device, so it can be put right here. */
      changesPlace: call.standsElsewhere,
      mistake: takesBack(call, now),
    })),
  )
  const asks = calls.some((call) => call.changesPlace)
  return {
    emergency,
    call: calls.at(-1) ?? null,
    calls,
    departments: asks ? await system.withClient((db) => departmentLooks(db)) : [],
    closed: calls.length === 0 && closed ? { id: closed.id, by: await closerOfCall(system, closed) } : null,
  }
}
