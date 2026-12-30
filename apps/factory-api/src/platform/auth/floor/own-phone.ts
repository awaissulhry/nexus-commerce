import type { FastifyRequest } from 'fastify'
import { saidAlways, ConflictError } from '@nexus/factory-domain/core/errors'
import { idleEndAt } from '@nexus/factory-domain/auth/floor/session'
import type { OfficeAuth } from '../sessions/office-auth'
import { floorSessionOf } from './authenticator'
import { OwnPhonePinError } from './own-phone-pin'
import { floorSteppedUp } from './step-up'
import { deviceTiming, floorCommand, floorContext, type FloorDevice } from './store'
import type { CommandTx } from '../../../core/command'

/**
 * A person's own phone (Device.mode PHONE: only its one person signs in on it) keeps them signed in until the shift ends, 12 hours at
 * most (factory-domain auth/floor/session `staysSignedIn`). What it opens for so long is only the work of one person; what asks more
 * still asks the PIN: a signature and My day (./step-up.ts), "do it anyway" (platform/overrides passChecks), and to switch this on again. A lost phone: the office
 * revokes it, and it stops at its next request.
 */

const STAY_WORDS = saidAlways('Enter your PIN first: the phone then stays open until the shift ends.', 'Prima scrivi il tuo PIN: poi il telefono resta aperto fino alla fine del turno.')

/** POST /floor/phone/stay-signed-in: the person's switch. It counts at once, for the session that is open too. On: with the PIN. */
export async function setStaySignedIn(auth: OfficeAuth, request: FastifyRequest, on: boolean): Promise<{ readonly staySignedIn: boolean }> {
  const session = floorSessionOf(request)
  const { device } = session
  if (device.mode !== 'PHONE') throw new ConflictError('Only on your own phone. A tablet is shared: it signs out by itself.', 'Solo sul tuo telefono. Un tablet è di tutti: esce da solo.')
  if (device.staySignedIn === on) return { staySignedIn: on }
  // Whoever holds the phone may make it stricter; to keep it open for a whole shift says its person, by their PIN.
  if (on && !floorSteppedUp(session.pinVerifiedAt, auth.clock.now())) throw new OwnPhonePinError(STAY_WORDS)
  await floorCommand(auth, floorContext(request, device, session.workerId), { name: 'floor.staySignedIn', input: { on } }, async ({ tx, now, audit }) => {
    await tx.device.updateMany({ where: { id: device.id, status: 'ACTIVE' }, data: { staySignedIn: on, updatedAt: now } })
    const timing = await deviceTiming(tx, { ...device, staySignedIn: on })
    await tx.floorSession.updateMany({ where: { id: session.id, endedAt: null }, data: { lastSeenAt: now, idleExpiresAt: idleEndAt(now, timing.idleMinutes, session.endsAt) } })
    audit({ recordType: 'Device', recordId: device.id, companyId: device.companyId, siteId: device.siteId, before: { staySignedIn: device.staySignedIn }, after: { staySignedIn: on } })
    return null
  })
  return { staySignedIn: on }
}

/**
 * Where the person stood when they last used their own phone: a new session starts there, so the morning asks the PIN and nothing more (the
 * department stands in the head of every page, one tap changes it). The last place they SAID counts: who stood at the warehouse after a
 * department starts with none, so a call for help asks where they are and never names the table of before. Only a department that is still open, and its station while it is one.
 * A shared tablet starts with none: who comes next stands somewhere else.
 *
 * It is where they stood, not where they say they stand: the new session keeps it without `placeToldAt`, and no call for help names it before
 * they said it today (modules/production/calls/store.ts callPlaceOf).
 */
export async function lastPlaceOf(tx: CommandTx, device: Pick<FloorDevice, 'id' | 'siteId' | 'mode' | 'personalWorkerId'>, workerId: string): Promise<{ readonly departmentId: string; readonly stationId: string | null } | null> {
  if (device.mode !== 'PHONE' || device.personalWorkerId !== workerId) return null
  const last = await tx.floorSession.findFirst({ where: { deviceId: device.id, workerId, OR: [{ departmentId: { not: null } }, { atWarehouse: true }] }, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], select: { departmentId: true, stationId: true } })
  if (!last?.departmentId) return null
  const department = await tx.department.findFirst({ where: { id: last.departmentId, status: 'ACTIVE' }, select: { id: true, workCentreKind: true } })
  if (!department) return null
  const station = last.stationId ? await tx.station.findFirst({ where: { id: last.stationId, siteId: device.siteId, status: 'ACTIVE', workCentre: { kind: department.workCentreKind } }, select: { id: true } }) : null
  return { departmentId: department.id, stationId: station?.id ?? null }
}
