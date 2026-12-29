/** May this person see all money (`financials.view`)? The same switch as the filter of the answers (field-filter.ts). */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'

export const seesMoney = (request: FastifyRequest): boolean => seesPart(request, FIELDS.financialsView)

/** May this person see one part of the money (what things cost us, the fees …)? "All money" opens every part. */
export function seesPart(request: FastifyRequest, part: string): boolean {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return true
  const rights = request.__rbacResolved
  return !!rights && (rights.isOwner || rights.permissions.has(FIELDS.financialsView) || rights.permissions.has(part))
}

/**
 * A preHandler for an address that is money from top to bottom. FINANCIAL_ONLY_ROUTE_PREFIXES (financial-fields.ts) names
 * such addresses, but nothing reads that list: a route closes itself with this.
 */
export async function moneyOnly(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!seesMoney(request)) await reply.code(403).send({ error: 'You need the right to see all money for this.', code: 'forbidden' })
}

/** The same for an address that is the money of the ads from top to bottom, such as a file of bids and budgets. */
export async function adMoneyOnly(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (seesMoney(request) || request.__rbacResolved?.permissions.has(FIELDS.financialsAdspendView)) return
  await reply.code(403).send({ error: 'forbidden', message: 'This file has the bids and budgets of the ads. You need the right to see the money of the ads for it.' })
}

/** May this person see what one right opens (`financials.costs.view`, …)? The right to all money opens each of them. */
export function seesRight(request: FastifyRequest): (right: string) => boolean {
  const all = seesMoney(request), rights = request.__rbacResolved
  return (right) => all || !!rights?.permissions.has(right)
}
