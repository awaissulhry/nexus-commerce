import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { heldRoles } from '../../../platform/auth/roles/access'
import { mayBeAssigned } from '../../../platform/tasks/tasks'
import { officeContextOf } from '../store'

/**
 * Who may do what the reader may not: a person without the right to write to a supplier asks a buyer, a buyer who may not move a promised
 * day asks Sales. The answer is names only (tasks.manage: the reader then gives one of them a task), each a colleague of this place who
 * holds the right now and can be given a task.
 */
export const WHO_ACTS = ['BUY', 'SALES'] as const
export type WhoAct = (typeof WHO_ACTS)[number]
const RIGHT: Readonly<Record<WhoAct, Permission>> = { BUY: PURCHASING_SEND, SALES: ORDERS_MANAGE }
const READ_AT_MOST = 200

export async function whoMay(caller: CommandCaller, query: { readonly act: WhoAct; readonly companyId: string; readonly siteId?: string | undefined }) {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  const place = { companyId: query.companyId, ...(query.siteId ? { siteId: query.siteId } : {}) }
  return caller.withClient(async (client) => {
    const users = await client.user.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: READ_AT_MOST, select: { id: true, displayName: true } })
    const people: { id: string; name: string }[] = []
    for (const user of users) {
      if (user.id === context.actorId) continue
      const actor = { audience: 'office' as const, tenantId: context.tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(client, user.id, now), true) }
      if (can(actor, RIGHT[query.act], place) && (await mayBeAssigned(client, context.tenantId, user.id, { companyId: query.companyId, siteId: null, partyId: null }, false, now))) people.push({ id: user.id, name: user.displayName })
    }
    return { people }
  })
}
