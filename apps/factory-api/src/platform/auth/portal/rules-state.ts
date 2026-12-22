import type { FactoryClient } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { PRIVACY_MANAGE } from '@nexus/factory-domain/privacy/permissions'
import { TASKS_MANAGE } from '@nexus/factory-domain/tasks/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import { mayBeAssigned } from '../../tasks/tasks'
import { heldRoles } from '../roles/access'
import { holdsOwnerRole } from '../roles/assignments'
import { portalTermsInForce } from './terms'

/**
 * What a window that wants to invite somebody says before anything is typed: are the portal terms of the company published (./terms.ts:
 * no invitation goes out before), may the caller publish them, and else whom to ask with a task.
 */
export interface PortalRulesState {
  readonly published: boolean
  readonly mayPublish: boolean
  /** Who may publish them and may be asked with a task; null: published, the caller may, nobody to ask, or the caller keeps no tasks. */
  readonly ask: { readonly id: string; readonly name: string } | null
}

/** Who may publish the portal terms and may be asked with a task: an Owner first, else the first by name. */
async function whomToAsk(client: FactoryClient, tenantId: string, companyId: string, now: Date): Promise<PortalRulesState['ask']> {
  const people = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: 200, select: { id: true, displayName: true } })
  let first: { id: string; name: string } | null = null
  for (const person of people) {
    const actor: Actor = { audience: 'office', tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(client, person.id, now), true) }
    if (!can(actor, PRIVACY_MANAGE, { companyId }) || !(await mayBeAssigned(client, tenantId, person.id, { companyId: null, siteId: null, partyId: null }, false, now))) continue
    const entry = { id: person.id, name: person.displayName }
    if (await holdsOwnerRole(client, person.id, now)) return entry
    first ??= entry
  }
  return first
}

export async function portalRulesState(client: FactoryClient, context: OfficeContext, companyId: string, now: Date): Promise<PortalRulesState> {
  const actor = actorOf(context)
  const published = (await portalTermsInForce(client, companyId)) !== null
  const mayPublish = can(actor, PRIVACY_MANAGE, { companyId })
  return { published, mayPublish, ask: published || mayPublish || !holds(actor, TASKS_MANAGE) ? null : await whomToAsk(client, context.tenantId, companyId, now) }
}
