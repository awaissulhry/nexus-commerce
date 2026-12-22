import type { FastifyRequest } from 'fastify'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import type { AuditAs, CommandCaller } from '../../../core/command'
import { systemCallerOf } from '../../files/files'

/**
 * A portal person's own act that the partner role may not write itself (it only reads the row): the tenant's system writes it, and the history
 * says the person of the customer, never the factory (core/command.ts AuditEntry.as). The act may name this one party and no other.
 */
export function asPerson(request: FastifyRequest, who: { readonly tenantId: string; readonly companyId: string; readonly partyId: string; readonly userId: string }): { readonly caller: CommandCaller; readonly as: AuditAs } {
  const caller = systemCallerOf(request)(who.tenantId) as CommandCaller & { factoryContext: unknown }
  const context = caller.factoryContext as { readonly grants: readonly Grant[] }
  const party: Grant = { permissions: [], companies: [who.companyId], sites: 'all', parties: [who.partyId] }
  caller.factoryContext = { ...context, grants: [...context.grants, party] } as never
  return { caller, as: { audience: 'PARTNER', actorId: who.userId, partyId: who.partyId } }
}
