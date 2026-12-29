import type { FastifyRequest } from 'fastify'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { companyZone } from '../../core/zones'
import { portalSessionOf } from '../auth/portal/authenticator'
import { systemCallerOf } from '../files/files'

/** The clock of the company whose portal this is, and nothing else of it: a partner reads no company, so it is read beside. Never inside a partner's command. */
export function portalTimeZone(request: FastifyRequest): Promise<string> {
  const known = zones.get(request)
  if (known) return known
  const session = portalSessionOf(request)
  const read = systemCallerOf(request)(session.tenantId).withClient((client) => companyZone(client, session.company.id))
  zones.set(request, read)
  return read
}
/** Read once for a request, whoever asks. */
const zones = new WeakMap<FastifyRequest, Promise<string>>()

/** The day of a moment at that company (now: its today): what the partner's pages call late, and the first or last day they offer. */
export const portalDay = async (request: FastifyRequest, at: Date): Promise<BusinessDate> => businessDate(at, await portalTimeZone(request))
