/** May this person see all money (`financials.view`)? The same switch as the filter of the answers (field-filter.ts). */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'

export function seesMoney(request: FastifyRequest): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  const rights = request.__rbacResolved
  return !!rights && (rights.isOwner || rights.permissions.has(FIELDS.financialsView))
}

/**
 * A preHandler for an address that is money from top to bottom. FINANCIAL_ONLY_ROUTE_PREFIXES (financial-fields.ts) names
 * such addresses, but nothing reads that list: a route closes itself with this.
 */
export async function moneyOnly(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!seesMoney(request)) await reply.code(403).send({ error: 'You need the right to see all money for this.', code: 'forbidden' })
}

/** May this person see what one right opens (`financials.costs.view`, …)? The right to all money opens each of them. */
export function seesRight(request: FastifyRequest): (right: string) => boolean {
  const all = seesMoney(request), rights = request.__rbacResolved
  return (right) => all || !!rights?.permissions.has(right)
}
