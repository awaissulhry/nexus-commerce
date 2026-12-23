import { can } from '@nexus/factory-domain/core/permissions'
import { SALES_RETURNS_MANAGE, SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import type { RuleContext } from '../fan-out'

/**
 * Who hears that the goods of a return are here, or that it was a mistake (./arrivals.ts): its owner; without one, or when they may not read it any
 * more, whoever keeps returns there. The same arrival also moves the return's status: these people hear it once, not a second time as its followers
 * (../view-follow/rules.ts).
 */
export async function hearOfArrival(context: RuleContext, row: { readonly companyId: string; readonly siteId: string; readonly partyId: string; readonly ownerId: string | null }): Promise<string[]> {
  const place = { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }
  const owner = row.ownerId ? await context.reader(row.ownerId) : null
  if (row.ownerId && owner && can(owner.actor, SALES_RETURNS_VIEW, place)) return [row.ownerId]
  const people: string[] = []
  for (const userId of await context.people()) {
    const reader = await context.reader(userId)
    if (reader && can(reader.actor, SALES_RETURNS_MANAGE, place)) people.push(userId)
  }
  return people
}
