import type { FastifyRequest } from 'fastify'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'
import { systemCallerOf } from '../files/files'
import { linkSessionOf } from './authenticator'

/** The clock of the company that sent the link, and nothing else of it: a link reads no company. */
export async function senderTimeZone(request: FastifyRequest): Promise<string> {
  const { tenantId, companyId } = linkSessionOf(request)
  const company = await systemCallerOf(request)(tenantId).withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { timezone: true } }))
  return company?.timezone ?? BUSINESS_TIME_ZONE
}
