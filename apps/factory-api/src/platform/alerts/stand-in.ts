import type { FactoryClient } from '@nexus/factory-db'
import type { HeldRole } from '@nexus/factory-domain/alerts/rules'
import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import type { CommandTx } from '../../core/command'
import { heldRoles, liveAssignment } from '../auth/roles/access'

type Reader = FactoryClient | CommandTx

/**
 * Whom an alert is for when nobody has the role its rule tells: the Owners. A new factory has one person, the Owner, and every built-in rule tells
 * finance, the buyer, the planner …: without this nobody hears of anything. As soon as somebody who can sign in holds the role at the alert's place,
 * only they are told. Nobody gets a right by it: each alert is still shown and sent only to who may see it (./store maySee, visibleWhere).
 *
 * One rule, read in two ways: Today, the list and its counters ask what ONE person holds (`heldWithStandIn`); the bell and the mail ask WHO is told
 * (`ownersAt`, ./routes/recipients.ts).
 */
const SCOPE = { roleId: true, allCompanies: true, companyIds: true, siteIds: true, partyIds: true } as const
type ScopeRow = { readonly roleId: string; readonly allCompanies: boolean; readonly companyIds: string[]; readonly siteIds: string[]; readonly partyIds: string[] }
const heldOfRow = (row: ScopeRow): HeldRole => ({ roleId: row.roleId, scope: { allCompanies: row.allCompanies, companyIds: row.companyIds, siteIds: row.siteIds, partyIds: row.partyIds } })

/** A person's live office roles; an Owner has beside them the roles that rules tell, each except where somebody holds it. */
export async function heldWithStandIn(db: Reader, userId: string, now: Date): Promise<HeldRole[]> {
  const held = await heldRoles(db, userId, now)
  const own = held.map((entry): HeldRole => ({ roleId: entry.roleId, scope: entry.scope }))
  const asOwner = held.filter((entry) => entry.system && entry.roleKey === OWNER_TEMPLATE)
  if (asOwner.length === 0) return own
  const told = [...new Set((await db.alertRule.findMany({ where: { recipientRoleId: { not: null } }, distinct: ['recipientRoleId'], select: { recipientRoleId: true } })).map((rule) => rule.recipientRoleId!))]
  const holders = told.length === 0 ? [] : (await db.roleAssignment.findMany({ where: { roleId: { in: told }, ...liveAssignment(now), user: { status: 'ACTIVE' } }, orderBy: { id: 'asc' }, select: SCOPE })).map(heldOfRow)
  return [...own, ...told.flatMap((roleId) => asOwner.map((owner): HeldRole => ({ roleId, scope: owner.scope, unless: holders.filter((holder) => holder.roleId === roleId) })))]
}

/** The Owners who can sign in now, each with the places their role reaches. */
export async function ownersNow(db: Reader, now: Date): Promise<{ readonly userId: string; readonly role: HeldRole }[]> {
  const rows = await db.roleAssignment.findMany({ where: { ...liveAssignment(now), role: { audience: 'OFFICE', system: true, key: OWNER_TEMPLATE }, user: { status: 'ACTIVE' } }, orderBy: [{ userId: 'asc' }, { id: 'asc' }], select: { ...SCOPE, userId: true } })
  return rows.map((row) => ({ userId: row.userId, role: heldOfRow(row) }))
}
