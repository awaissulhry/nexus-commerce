import type { FactoryClient } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { TASKS_MANAGE } from '@nexus/factory-domain/tasks/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { heldRolesOf } from '../../../platform/auth/roles/access'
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

interface Asked {
  readonly tenantId: string
  readonly permission: Permission
  readonly place: { readonly companyId: string; readonly siteId?: string | undefined; readonly partyId?: string | undefined }
  /** Never named: the reader, or the person whose act it was. */
  readonly except: string | null
  readonly now: Date
}

/** The people of a place who hold a right now, by name (two-factor taken as proved: they prove it when they act). */
export async function peopleWhoMay(client: FactoryClient | CommandTx, asked: Asked): Promise<{ id: string; name: string }[]> {
  const users = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: READ_AT_MOST, select: { id: true, displayName: true } })
  const held = await heldRolesOf(client, users.map((user) => user.id), asked.now)
  return users
    .filter((user) => user.id !== asked.except && can({ audience: 'office', tenantId: asked.tenantId, userId: user.id, grants: sessionGrants({ requireMfa: false }, held.get(user.id) ?? [], true) }, asked.permission, asked.place))
    .map((user) => ({ id: user.id, name: user.displayName }))
}

export async function whoMay(caller: CommandCaller, query: { readonly act: WhoAct; readonly companyId: string; readonly siteId?: string | undefined }) {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  const place = { companyId: query.companyId, ...(query.siteId ? { siteId: query.siteId } : {}) }
  // The names of a company's people are for who works there.
  if (!can(actorOf(context), TASKS_MANAGE, place)) throw new ForbiddenError()
  return caller.withClient(async (client) => {
    const people: { id: string; name: string }[] = []
    for (const person of await peopleWhoMay(client, { tenantId: context.tenantId, permission: RIGHT[query.act], place, except: context.actorId, now })) {
      if (await mayBeAssigned(client, context.tenantId, person.id, { companyId: query.companyId, siteId: null, partyId: null }, false, now)) people.push(person)
    }
    return { people }
  })
}
