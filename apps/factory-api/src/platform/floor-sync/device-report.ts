import type { FastifyRequest } from 'fastify'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { SYSTEM_ACTOR_ID, type FloorContext } from '../../core/context'
import { requireDevice } from '../auth/floor/device'
import { assertCsrf } from '../auth/sessions/cookies'
import type { OfficeAuth } from '../auth/sessions/office-auth'
import { asContext } from '../branding/branding'
import { systemCallerOf } from '../files/files'
import { syncQueue, type SentEvent } from './sync'

/**
 * POST /floor/sync/device: the report of an accident that a device kept, sent by the enrolled device alone while nobody is signed in on it. It may
 * say that somebody is hurt, so it waits for no sign-in, as the call for help (modules/production/calls/device-call.ts).
 *
 * Public, for the token of an enrolled device (requireDevice) and the CSRF double submit alone, and it opens nothing else: this one kind of event,
 * one in a request, at the device's own site. It goes the way of the queue (./sync.ts), so it is made once whoever sends it again, and what is
 * refused is kept and reaches the safety people. Who pressed is named when they were signed in on this device then; else nobody is. The answer
 * names nobody.
 */
export async function reportFromDevice(auth: OfficeAuth, request: FastifyRequest, body: { readonly sentAt?: string | undefined; readonly event: SentEvent }) {
  assertCsrf(request)
  const { device } = await requireDevice(auth, request)
  const context: FloorContext = {
    audience: 'floor',
    tenantId: device.tenantId,
    siteId: device.siteId,
    // Nobody: the system carries it in, on this device.
    actorId: SYSTEM_ACTOR_ID,
    deviceId: device.id,
    grants: [{ permissions: ['floor.work'] as Permission[], companies: [device.companyId], sites: [device.siteId], parties: 'all' }],
    requestId: String(request.id),
  }
  const { serverTime, clock, events } = await syncQueue({ caller: asContext(request, context), system: systemCallerOf(request) }, { sentAt: body.sentAt, events: [body.event] }, undefined)
  return { serverTime, clock, event: events[0]! }
}
