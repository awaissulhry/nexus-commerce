import type { FactoryClient } from '@nexus/factory-db'
import { isPartnerKind, partnerKindsOf, type Capability, type PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { holdsSeat, splitRoleKeys } from '@nexus/factory-domain/auth/partners/rules'
import { partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import type { LimitsAskKind } from '@nexus/factory-domain/production-brand/kinds'
import type { ProductionShareLevel } from '@nexus/factory-domain/production-brand/levels'
import { URGENT_MAX } from '@nexus/factory-domain/production-brand/urgency'
import type { CommandTx } from '../../../core/command'
import { liveAssignment } from '../roles/access'

/**
 * The reads of partner organisations and their people (B-W2b-162), in the tenant's OFFICE scope: Role, RoleAssignment,
 * Invitation and PortalSettings have no partner grant (B-W2b-152). The portal's own routes read their party's User rows
 * in the partner scope first (row-level security: their own party only) and the rest here, filtered by those people.
 */

type Reader = FactoryClient | CommandTx

export const PARTY_SELECT = { id: true, code: true, country: true, companyId: true, legalName: true, tradeName: true, roles: true, status: true } as const

export interface PartnerParty {
  readonly id: string
  readonly code: string
  readonly country: string
  readonly companyId: string | null
  readonly name: string
  readonly roles: readonly string[]
  readonly status: string
  /** The portals it may have people of (its roles). */
  readonly kinds: readonly PartnerKind[]
}

export const partyView = (row: { id: string; code: string; country: string; companyId: string | null; legalName: string; tradeName: string | null; roles: string[]; status: string }): PartnerParty => ({
  id: row.id,
  code: row.code,
  country: row.country,
  companyId: row.companyId,
  name: row.tradeName ?? row.legalName,
  roles: row.roles,
  status: row.status,
  kinds: partnerKindsOf(row.roles),
})

export async function partyById(client: Reader, partyId: string): Promise<PartnerParty | null> {
  const row = await client.party.findUnique({ where: { id: partyId }, select: PARTY_SELECT })
  return row ? partyView(row) : null
}

export interface PortalSettingsView {
  readonly exists: boolean
  readonly portalOn: boolean
  readonly maxUsers: number | null
  readonly allowedRoleKeys: readonly string[]
  readonly version: number
  // B-PR-14: the customer's production limits (B-PR-12's columns; office only: the partner role has no grant on the table).
  readonly productionLevel: ProductionShareLevel
  readonly productionUrgencyOn: boolean
  readonly productionUrgentMax: number
  readonly productionAskKinds: readonly LimitsAskKind[] // B-SA-005b: + DESIGN
  readonly productionApproverId: string | null
  readonly overrideFourEyes: boolean
  /** Read only here: saved by B-PR-42a's route (production.brand.manage, L21). */
  readonly productionSupervisorId: string | null
  readonly productionBackupId: string | null
  /** B-CP-078: made-to-measure lines in the customer's portal drafts (on by default; drafts only). */
  readonly mtmDraftsOn: boolean
}

const SETTINGS_SELECT = {
  portalOn: true,
  maxUsers: true,
  allowedRoleKeys: true,
  version: true,
  // B-PR-14
  productionLevel: true,
  productionUrgencyOn: true,
  productionUrgentMax: true,
  productionAskKinds: true,
  productionApproverId: true,
  overrideFourEyes: true,
  productionSupervisorId: true,
  productionBackupId: true,
  mtmDraftsOn: true, // B-CP-078
} as const

/** A party's portal settings (id = the party's id, B-W2b-152); no row: everything OFF, no limit (B-PR-14: Status only, urgency off, quota 3, no asks). */
export async function settingsOf(client: Reader, partyId: string): Promise<PortalSettingsView> {
  const rows = await client.portalSettings.findMany({ where: { partyId }, select: SETTINGS_SELECT, take: 1 })
  const row = rows[0]
  if (row) return { exists: true, ...row, productionAskKinds: row.productionAskKinds as LimitsAskKind[] }
  return {
    exists: false,
    portalOn: false,
    maxUsers: null,
    allowedRoleKeys: [],
    version: 0,
    productionLevel: 'STATUS',
    productionUrgencyOn: false,
    productionUrgentMax: URGENT_MAX.byDefault,
    productionAskKinds: [],
    productionApproverId: null,
    overrideFourEyes: false,
    productionSupervisorId: null,
    productionBackupId: null,
    mtmDraftsOn: true, // B-CP-078: the column's default
  }
}

/** B-PR-15: the order states still in production for the customer (something is left to make or ship). */
const OPEN_ORDER_STATES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const

/**
 * B-PR-14: how many of the customer's open orders are marked Urgent now (its OWN orders only; the limits card's "n urgent
 * now"). B-PR-15 (schema wave 3/5): the count of the party's BrandOrderProduction rows marked URGENT whose sales order is still
 * open (CONFIRMED, IN_PRODUCTION, READY, PARTLY_SHIPPED; a shipped order keeps its last urgency as history and no longer
 * counts), read in the office scope like the rest of the card. Marks count whether the customer's switch is on or off (off:
 * the card says they are dormant).
 */
export async function urgentNowOf(client: Reader, partyId: string): Promise<number> {
  return client.brandOrderProduction.count({ where: { partyId, urgency: 'URGENT', salesOrder: { status: { in: [...OPEN_ORDER_STATES] } } } })
}

/** B-PR-14: the office people named on the limits card (supervisor, backup) and the customer's approver, by id: name and state. */
export async function namedPeopleOf(client: Reader, ids: readonly (string | null)[]): Promise<Map<string, { readonly name: string; readonly active: boolean }>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await client.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true, status: true } })
  return new Map(rows.map((row) => [row.id, { name: row.displayName, active: row.status === 'ACTIVE' }]))
}

export const PERSON_SELECT = {
  id: true,
  email: true,
  displayName: true,
  locale: true,
  status: true,
  audience: true,
  partyId: true,
  partnerKind: true,
  accessUntil: true,
  lastSignInAt: true,
  version: true,
  createdAt: true,
} as const

export interface PartnerPerson {
  readonly id: string
  /** Their address; for a person asked for at an address somebody else holds, the address asked for. */
  readonly email: string
  /** Asked for at an address somebody else held (User.askedEmail): they cannot sign in. The office's alone, never said in the portal. */
  readonly held: boolean
  readonly displayName: string
  readonly locale: string
  readonly status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'
  readonly partyId: string
  readonly kind: PartnerKind | null
  readonly accessUntil: Date | null
  readonly lastSignInAt: Date | null
  readonly version: number
  /** The main role (live assignment, or the open invitation's for an invited person). */
  readonly roleKey: string | null
  readonly capabilities: readonly Capability[]
  /** An invited person's open invitation. */
  readonly invitation: { readonly id: string; readonly expiresAt: Date; readonly invitedById: string | null } | null
  /** Holds one of the party's seats (maxUsers). */
  readonly seat: boolean
}

type PersonRow = { id: string; email: string; displayName: string; locale: string; status: PartnerPerson['status']; audience: string; partyId: string | null; partnerKind: string | null; accessUntil: Date | null; lastSignInAt: Date | null; version: number }

/** The party's people (any status), with their roles and open invitations, by name. `onlyIds`: these people only. */
export async function peopleOf(client: Reader, partyId: string, now: Date, onlyIds?: readonly string[]): Promise<PartnerPerson[]> {
  const rows = (await client.user.findMany({
    where: { partyId, audience: 'PARTNER', ...(onlyIds ? { id: { in: [...onlyIds] } } : {}) },
    orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    take: 1000,
    select: PERSON_SELECT,
  })) as PersonRow[]
  return withAccess(client, rows, now)
}

/** The people of these rows with their roles and open invitations (rows read in any scope that sees them). */
export async function withAccess(client: Reader, rows: readonly PersonRow[], now: Date): Promise<PartnerPerson[]> {
  const ids = rows.map((row) => row.id)
  if (ids.length === 0) return []
  const [asked, assignments, invitations] = await Promise.all([
    // The office scope reads it (the partner role has no grant on askedEmail, so a row read in the partner scope has none).
    client.user.findMany({ where: { id: { in: ids }, askedEmail: { not: null } }, select: { id: true, askedEmail: true } }),
    client.roleAssignment.findMany({
      where: { userId: { in: ids }, ...liveAssignment(now), role: { audience: 'PARTNER' } },
      orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
      select: { userId: true, role: { select: { key: true } } },
    }),
    client.invitation.findMany({
      where: { userId: { in: ids }, audience: 'PARTNER', acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, userId: true, expiresAt: true, invitedById: true, partnerRoleKeys: true },
    }),
  ])
  return rows.map((row) => {
    const invitation = invitations.find((entry) => entry.userId === row.id) ?? null
    const keys = row.status === 'INVITED' ? (invitation?.partnerRoleKeys ?? []) : assignments.filter((entry) => entry.userId === row.id).map((entry) => entry.role.key)
    const split = splitRoleKeys(keys)
    const askedEmail = asked.find((entry) => entry.id === row.id)?.askedEmail ?? null
    return {
      id: row.id,
      email: askedEmail ?? row.email,
      held: askedEmail !== null,
      displayName: row.displayName,
      locale: row.locale,
      status: row.status,
      partyId: row.partyId!,
      kind: isPartnerKind(row.partnerKind) ? row.partnerKind : null,
      accessUntil: row.accessUntil,
      lastSignInAt: row.lastSignInAt,
      version: row.version,
      roleKey: split.roleKey,
      capabilities: split.capabilities,
      invitation: invitation ? { id: invitation.id, expiresAt: invitation.expiresAt, invitedById: invitation.invitedById } : null,
      seat: holdsSeat({ status: row.status, invitationOpen: invitation !== null }),
    }
  })
}

/** Who holds the address a person was asked for at (FREE: nobody any more, so the invitation can be sent again). The office's alone. */
export type HeldBy = 'OFFICE' | 'OTHER_ORGANISATION' | 'FREE'

export async function heldByOf(client: Reader, people: readonly PartnerPerson[]): Promise<Map<string, HeldBy>> {
  const held = people.filter((person) => person.held)
  if (held.length === 0) return new Map()
  const holders = await client.user.findMany({ where: { email: { in: held.map((person) => person.email) } }, select: { email: true, audience: true } })
  return new Map(
    held.map((person) => {
      const holder = holders.find((row) => row.email === person.email)
      return [person.id, holder ? (holder.audience === 'OFFICE' ? 'OFFICE' : 'OTHER_ORGANISATION') : 'FREE']
    }),
  )
}

/** One partner person of a party, or null (unknown, an office person, or of another party). */
export async function personOf(client: Reader, partyId: string, userId: string, now: Date): Promise<PartnerPerson | null> {
  const [person] = await peopleOf(client, partyId, now, [userId])
  return person ?? null
}

/** The seats the party's people hold now, leaving one person out (the one a change is for). */
export async function seatsTaken(client: Reader, partyId: string, now: Date, except?: string): Promise<number> {
  return (await peopleOf(client, partyId, now)).filter((person) => person.seat && person.id !== except).length
}

/** The ids of the tenant's PARTNER system roles with these keys (missing ones are left out). */
export async function partnerRoleIds(client: Reader, keys: readonly string[]): Promise<Map<string, string>> {
  const rows = await client.role.findMany({ where: { key: { in: [...keys] }, audience: 'PARTNER', system: true }, select: { id: true, key: true } })
  return new Map(rows.map((row) => [row.key, row.id]))
}

/** A person's main role in words: its name, and whether it sees prices. */
export function roleWords(roleKey: string | null): { readonly roleName: string | null; readonly seesPrices: boolean; readonly admin: boolean } {
  const template = roleKey ? partnerTemplateOf(roleKey) : undefined
  return { roleName: template?.name ?? null, seesPrices: template?.grains.includes('price') === true, admin: template?.admin === true }
}

/** Locks the party row for the rest of the command: invitations and role changes of one party run one at a time (seats). */
export async function lockParty(tx: CommandTx, partyId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Party" WHERE "id" = ${partyId}::uuid FOR UPDATE`
}
