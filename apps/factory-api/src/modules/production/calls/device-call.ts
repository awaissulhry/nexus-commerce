import type { FastifyRequest } from 'fastify'
import { hereSince, hurtStatus } from '@nexus/factory-domain/production/calls/ring'
import { CLOSED_TOLD_MS } from '@nexus/factory-domain/production/calls/closed'
import { minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import { sentAtOf } from '@nexus/factory-domain/production/calls/rules'
import { command, type CommandCaller } from '../../../core/command'
import { requireDevice } from '../../../platform/auth/floor/device'
import type { FloorDevice } from '../../../platform/auth/floor/store'
import { assertCsrf } from '../../../platform/auth/sessions/cookies'
import type { OfficeAuth } from '../../../platform/auth/sessions/office-auth'
import { asContext } from '../../../platform/branding/branding'
import { pressedAt } from '../../../platform/floor-sync/kinds'
import { systemContext } from '../../../platform/outbox/system'
import { siteNumberOf } from './emergency'
import { closerOfCall, heardWords } from './heard'
import { safetyTypeOf } from './hurt'
import { closedSafetyOf, safetyCallsOf, type Presser } from './own'
import { lapseOldCalls, pressedAgain } from './ring'
import { routedStationOf } from './routed-station'
import { knownPlaceOf, raiseCallInCommand } from './station'
import { callByClientEvent, readCall, siteOf, stationOf, type CallRow } from './store'

/**
 * A person is hurt and nobody is signed in on the device: the enrolled device calls by itself.
 *
 *   POST /production/calls/device/hurt   sends the call (the red button of the sign-in page; a call the device kept while its person's
 *                                        session ended). It names nobody
 *   GET  /production/calls/device/hurt   how this device's call stands, and the emergency number of the site
 *
 * Public, for the token of an enrolled device (requireDevice) and the CSRF double submit alone, so it opens nothing else: only this kind of
 * call, only at the device's own site, at most one open call for each device (a press while it is open rings everybody again), and no name
 * of anybody in the answer. Who hears it is the one rule for every call (./heard.ts).
 */

const deviceView = (request: FastifyRequest, device: FloorDevice): CommandCaller => asContext(request, systemContext(device.tenantId, String(request.id)))
const presserOf = (device: FloorDevice, type: Presser['type'], pressedAt: Date): Presser => ({ siteId: device.siteId, type, deviceId: device.id, workerId: null, stationId: device.stationId, pressedAt })

export async function sendHurtFromDevice(auth: OfficeAuth, request: FastifyRequest, body: { readonly clientEventId: string; readonly occurredAt?: string | undefined; readonly sentAt?: string | undefined }) {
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
  const who = presserOf(device, type, sentAtOf(occurredAt, now))
  await lapseOldCalls(system, who)
  const again = async (open: CallRow) => {
    await pressedAgain(system, open, who.pressedAt, key)
    return { call: { id: open.id }, existing: true }
  }
  const open = (await system.withClient((db) => safetyCallsOf(db, who)))[0]
  if (open) return again(open)

  const at = { siteId: device.siteId, deviceId: device.id, tenantId: device.tenantId, actorId: device.id }
  const own = device.stationId ? await system.withClient((db) => stationOf(db, device.stationId!)) : null
  const standsAt = own?.status === 'ACTIVE' ? own : null
  const station = standsAt ?? (await routedStationOf(system, at, { bundleId: null, typeId: type.id, lineId: device.lineId }).then((id) => system.withClient((db) => stationOf(db, id))))
  const site = (await system.withClient((db) => siteOf(db, device.siteId)))!
  // Kept while its person was signed in, and sent when their session had ended: it says the department they had said
  // by that moment. One taken over from their last session (no placeToldAt) is where they stood yesterday: no call names it.
  const then = standsAt ? null : await system.withClient((db) => db.floorSession.findFirst({
    where: { siteId: device.siteId, deviceId: device.id, departmentId: { not: null }, placeToldAt: { lte: who.pressedAt }, startedAt: { lte: who.pressedAt }, endsAt: { gte: who.pressedAt }, idleExpiresAt: { gte: who.pressedAt }, OR: [{ endedAt: null }, { endedAt: { gte: who.pressedAt } }] },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { departmentId: true },
  }))
  const place = standsAt ? null : await knownPlaceOf(system, device.companyId, { departmentId: then?.departmentId ?? null, lineId: device.lineId })
  try {
    const { result } = await command(system, { name: 'production.sendDeviceCall', idempotencyKey: key, input: { deviceId: device.id }, ...(occurredAt ? { deviceTime: occurredAt } : {}) }, async (tools) => {
      const id = await raiseCallInCommand(tools, { context: at, pressedBy: null, site, station: station!, ...(standsAt ? {} : { elsewhere: { place } }), type, deviceStationId: device.stationId, body: { clientEventId: body.clientEventId }, occurredAt })
      return { callId: id }
    })
    return { call: { id: result.callId }, existing: false }
  } catch (error) {
    // Two taps in one moment: the one that was first is the device's call.
    const won = (await system.withClient((db) => safetyCallsOf(db, who)))[0]
    if (won) return { call: { id: won.id }, existing: true }
    throw error
  }
}

/** How the device's own call stands: no name of anybody (nobody is signed in to read it). */
export async function deviceHurt(auth: OfficeAuth, request: FastifyRequest) {
  const { device } = await requireDevice(auth, request)
  const system = deviceView(request, device)
  const now = new Date()
  const who = { siteId: device.siteId, deviceId: device.id, workerId: null }
  const { emergency, open, closed } = await system.withClient(async (db) => ({
    emergency: await siteNumberOf(db, device.siteId),
    open: (await safetyCallsOf(db, who)).at(-1) ?? null,
    closed: await closedSafetyOf(db, who, new Date(now.getTime() - CLOSED_TOLD_MS)),
  }))
  const call = open ? await system.withClient((db) => readCall(db, open.id)) : null
  const heard = call ? await heardWords(system, call) : null
  return {
    emergency,
    call: call
      ? {
          id: call.id,
          status: hurtStatus(call, call.comers),
          minutes: minutesOpen(call.sentAt, now),
          /** Somebody who is signed in on the floor has it on their screen. */
          heard: heard?.now ?? false,
          comers: call.comers.map((comer) => ({ minutes: minutesOpen(comer.comingAt, now), here: hereSince(call, comer) !== null })),
        }
      : null,
    closed: !call && closed ? { id: closed.id, by: await closerOfCall(system, closed) } : null,
  }
}
