import type { FactoryClient } from '@nexus/factory-db'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { grantOf } from '@nexus/factory-domain/auth/roles/roles'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import type { CommandTx } from '../../core/command'
import { heldRoles } from '../auth/roles/access'

/**
 * s3-files (owner round 2026-12-17, N31; contract § 6, the lead's yes to the pre-existing fixes): a file that goes OUT later than it was
 * chosen — a file-set link's download or preview, a record mail's attachment — is checked again when it goes: a file marked priced
 * since goes only while the person who sent it still sees prices (and, for a link, still makes links over its customer). The person's
 * live office roles, as a session of theirs would hold them (its two-factor taken as proved: the grant, not the sign-in).
 */
export async function officePersonNow(client: FactoryClient | CommandTx, tenantId: string, userId: string, now: Date): Promise<Actor> {
  const held = await heldRoles(client, userId, now)
  const actor: Actor = { audience: 'office', tenantId, userId, grants: held.map(({ role, scope }) => grantOf(role, scope)) }
  return actor
}

/** Whether a priced file may still go out for this person now (a file that shows no prices always may). */
export async function pricedMayGo(client: FactoryClient | CommandTx, file: { readonly priced?: boolean | null }, sender: { readonly tenantId: string; readonly userId: string | null; readonly now: Date; readonly right?: { readonly permission: Permission; readonly scope: { readonly companyId?: string | null; readonly partyId?: string | null } } }): Promise<boolean> {
  if (file.priced !== true) return true
  if (!sender.userId) return false
  const actor = await officePersonNow(client, sender.tenantId, sender.userId, sender.now)
  if (!seesPrices(actor)) return false
  return sender.right ? can(actor, sender.right.permission, sender.right.scope) : true
}
