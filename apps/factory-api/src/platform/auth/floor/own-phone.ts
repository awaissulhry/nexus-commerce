import type { FastifyRequest } from 'fastify'
import { ConflictError } from '@nexus/factory-domain/core/errors'
import { idleEndAt } from '@nexus/factory-domain/auth/floor/session'
import type { OfficeAuth } from '../sessions/office-auth'
import { floorSessionOf } from './authenticator'
import { deviceTiming, floorCommand, floorContext } from './store'

/**
 * A person's own phone (Device.mode PHONE: only its one person signs in on it) keeps them signed in until the shift ends, 12 hours at
 * most (factory-domain auth/floor/session `staysSignedIn`). What it opens for so long is only the work of one person; what asks more
 * still asks the PIN: a signature and My day (./step-up.ts), and "do it anyway" (platform/overrides passChecks). A lost phone: the office
 * revokes it, and it stops at its next request.
 */

/** POST /floor/phone/stay-signed-in: the person's switch. It counts at once, for the session that is open too. */
export async function setStaySignedIn(auth: OfficeAuth, request: FastifyRequest, on: boolean): Promise<{ readonly staySignedIn: boolean }> {
  const session = floorSessionOf(request)
  const { device } = session
  if (device.mode !== 'PHONE') throw new ConflictError('Only on your own phone. A tablet is shared: it signs out by itself.')
  if (device.staySignedIn === on) return { staySignedIn: on }
  await floorCommand(auth, floorContext(request, device, session.workerId), { name: 'floor.staySignedIn', input: { on } }, async ({ tx, now, audit }) => {
    await tx.device.updateMany({ where: { id: device.id, status: 'ACTIVE' }, data: { staySignedIn: on, updatedAt: now } })
    const timing = await deviceTiming(tx, { ...device, staySignedIn: on })
    await tx.floorSession.updateMany({ where: { id: session.id, endedAt: null }, data: { lastSeenAt: now, idleExpiresAt: idleEndAt(now, timing.idleMinutes, session.endsAt) } })
    audit({ recordType: 'Device', recordId: device.id, companyId: device.companyId, siteId: device.siteId, before: { staySignedIn: device.staySignedIn }, after: { staySignedIn: on } })
    return null
  })
  return { staySignedIn: on }
}
