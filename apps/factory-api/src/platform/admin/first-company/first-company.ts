import type { FactoryDatabase } from '@nexus/factory-db'
import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandSettings } from '../../../core/command'
import { completeContext } from '../../../core/context'
import { INVITATION_TTL_MS } from '../../auth/invitations/invitations'
import { syncRolesInCommand } from '../../auth/roles/sync'
import { mintToken, tokenHash } from '../../auth/sessions/secrets'
import { normalizeEmail } from '../../auth/users/email'
import { ORG_CODE } from '../org/contract'

/**
 * GOLIVE step 2: the first real business on an EMPTY database (a new server; plan go-live-server-2026-12-01 § step 2).
 * Before it nobody can sign in, so nobody can make anything: the demo seed and the tests write their tenants by hand
 * (packages/factory-db seed/_core.ts + auth.ts + roles.ts, auth/sessions/testing/harness.ts addTenant). This makes, as the
 * app would:
 *   1. the tenant (platform scope: the business people sign in to, by its slug);
 *   2. in ONE command of the tenant, as its first Owner (audited, like every write): the Owner's user (INVITED, two-factor
 *      required), the first company (code, legal name, VAT number, country: the rest is set in Admin), the system roles
 *      from their templates (the worker's sync, roles/sync.ts), the Owner role over every company (written straight in:
 *      nobody exists who could give it), the files account (R2 in FAKE mode: the local file store, which own-server keeps in
 *      FACTORY_LOCAL_FILES_DIR; nothing else can make it) and the Owner's invitation (72 hours);
 *   3. the invitation link `<web origin>/accept-invitation#token=…`, returned to the caller (the CLI writes it to a file
 *      only the server's user reads). The Owner opens it, sets a password, then sets up two-factor: until then the
 *      session holds no permission (invitations.ts accept, office/account.ts).
 * Refusals: any OTHER tenant exists (this makes the first business only), or a tenant with this slug already has people.
 * A tenant with this slug and no person is one an earlier run left when its command failed (the platform login may not
 * delete a tenant): it is used again.
 * Mail is not sent: an own server has no mail yet; the link is the only way in. If that link lapses unused, the CLI's
 * --new-owner-link makes a new one (newOwnerLink below, owr-b-93).
 */

export class FirstCompanyError extends Error {
  override name = 'FirstCompanyError'
}

export interface FirstCompanyInput {
  /** The business's sign-in name: 2-40 lower-case letters, digits or hyphens, from a letter. */
  readonly slug: string
  /** The business's name (the tenant's). */
  readonly name: string
  readonly companyCode: string
  readonly legalName: string
  readonly vatNumber?: string | null
  /** ISO 3166-1 alpha-2; default IT. */
  readonly country?: string
  readonly ownerEmail: string
  readonly ownerName: string
  /** The tenant's default and the Owner's language; default it. */
  readonly locale?: 'it' | 'en'
  /** FACTORY_WEB_ORIGIN: the link points at the web. */
  readonly webOrigin: string
}

export interface FirstCompany {
  readonly tenantId: string
  readonly companyId: string
  readonly ownerId: string
  readonly rolesCreated: number
  readonly invitationExpiresAt: string
  /** The one-time sign-up link of the Owner: a secret, never logged. */
  readonly link: string
}

export const SLUG = /^[a-z][a-z0-9-]{1,39}$/
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/

interface Checked {
  readonly slug: string
  readonly name: string
  readonly companyCode: string
  readonly legalName: string
  readonly vatNumber: string | null
  readonly country: string
  readonly ownerEmail: string
  readonly ownerName: string
  readonly locale: 'it' | 'en'
  readonly webOrigin: string
}

/** The input, trimmed and checked; every problem in one error. */
export function checkFirstCompanyInput(input: FirstCompanyInput): Checked {
  const text = (value: string | null | undefined) => (value ?? '').trim()
  const checked: Checked = {
    slug: text(input.slug),
    name: text(input.name),
    companyCode: text(input.companyCode).toUpperCase(),
    legalName: text(input.legalName),
    vatNumber: text(input.vatNumber) || null,
    country: (text(input.country) || 'IT').toUpperCase(),
    ownerEmail: normalizeEmail(input.ownerEmail ?? ''),
    ownerName: text(input.ownerName),
    locale: input.locale ?? 'it',
    webOrigin: text(input.webOrigin),
  }
  const problems: string[] = []
  if (!SLUG.test(checked.slug)) problems.push('slug: 2-40 lower-case letters, digits or hyphens, starting with a letter')
  if (checked.name.length < 1 || checked.name.length > 200) problems.push('name: 1-200 characters')
  if (!ORG_CODE.test(checked.companyCode)) problems.push('company code: 1-20 capital letters, digits or hyphens')
  if (checked.legalName.length < 1 || checked.legalName.length > 200) problems.push('legal name: 1-200 characters')
  if (checked.vatNumber !== null && checked.vatNumber.length > 32) problems.push('VAT number: at most 32 characters')
  if (!/^[A-Z]{2}$/.test(checked.country)) problems.push('country: an ISO 3166-1 code such as IT')
  if (checked.ownerEmail.length > 254 || !EMAIL.test(checked.ownerEmail)) problems.push('owner e-mail: an e-mail address')
  if (checked.ownerName.length < 1 || checked.ownerName.length > 200) problems.push("owner name: 1-200 characters")
  if (checked.locale !== 'it' && checked.locale !== 'en') problems.push('locale: it or en')
  if (!isOrigin(checked.webOrigin)) problems.push('web origin: an origin such as https://factory.example.com')
  if (problems.length > 0) throw new FirstCompanyError(`The first business cannot be made: ${problems.join('; ')}.`)
  return checked
}

/** Makes the first business of an empty database (see above). */
export async function makeFirstCompany(
  database: FactoryDatabase,
  input: FirstCompanyInput,
  settings: CommandSettings = COMMAND_SETTINGS,
): Promise<FirstCompany> {
  const checked = checkFirstCompanyInput(input)
  const tenants = await database.withScope({ audience: 'platform' }, (client) => client.tenant.findMany({ select: { id: true, slug: true }, orderBy: { slug: 'asc' } }))
  const others = tenants.filter((tenant) => tenant.slug !== checked.slug)
  if (others.length > 0) {
    throw new FirstCompanyError(`This database already has a business (${others.map((tenant) => tenant.slug).join(', ')}): this command makes the first one only.`)
  }
  const ownerId = newId()
  let tenantId = tenants[0]?.id
  if (tenantId) {
    const people = await database.withScope({ audience: 'office', tenantId, actorId: ownerId }, (client) => client.user.count())
    if (people > 0) throw new FirstCompanyError(`The business ${checked.slug} exists already and has people: nothing was changed.`)
  } else {
    tenantId = newId()
    const id = tenantId
    await database.withScope({ audience: 'platform' }, (client) =>
      client.tenant.create({ data: { id, slug: checked.slug, name: checked.name, status: 'ACTIVE', defaultLocale: checked.locale }, select: { id: true } }),
    )
  }

  // Minted outside the command, as invitations.ts does: only its hash is written.
  const token = mintToken(tenantId, ownerId)
  const context = completeContext({ audience: 'office', tenantId, actorId: ownerId, grants: [] }, `first-company-${newId()}`)
  const { webOrigin: _origin, ...recorded } = checked
  const { result } = await runCommand(callerFor(database, context), { name: 'org.firstCompany', input: recorded }, async (tools) => {
    const { tx, now, audit } = tools
    await tx.user.create({
      data: { id: ownerId, email: checked.ownerEmail, displayName: checked.ownerName, locale: checked.locale, status: 'INVITED', requireMfa: true, createdAt: now, createdById: ownerId },
      select: { id: true },
    })
    audit({ recordType: 'User', recordId: ownerId, after: { email: checked.ownerEmail, displayName: checked.ownerName, status: 'INVITED', requireMfa: true } })

    const companyId = newId()
    await tx.company.create({
      data: { id: companyId, code: checked.companyCode, legalName: checked.legalName, vatNumber: checked.vatNumber, country: checked.country, createdAt: now, updatedAt: now, createdById: ownerId },
      select: { id: true },
    })
    audit({ recordType: 'Company', recordId: companyId, companyId, after: { code: checked.companyCode, legalName: checked.legalName, vatNumber: checked.vatNumber, country: checked.country } })

    const roles = await syncRolesInCommand(tools)
    const owner = await tx.role.findFirst({ where: { key: OWNER_TEMPLATE, system: true, audience: 'OFFICE' }, select: { id: true } })
    if (!owner) throw new FirstCompanyError('The owner role was not made by the template sync.')
    const assignmentId = newId()
    await tx.roleAssignment.create({ data: { id: assignmentId, userId: ownerId, roleId: owner.id, allCompanies: true, validFrom: now, grantedById: null, createdAt: now }, select: { id: true } })
    audit({ recordType: 'RoleAssignment', recordId: assignmentId, after: { userId: ownerId, roleKey: OWNER_TEMPLATE, allCompanies: true }, reason: 'The first Owner of a new business: nobody could give it.' })

    const filesAccountId = newId()
    await tx.integrationAccount.create({
      data: { id: filesAccountId, companyId: null, provider: 'R2', code: 'files', label: "Files (this server's own folder)", mode: 'FAKE', status: 'ACTIVE', createdById: ownerId },
      select: { id: true },
    })
    audit({ recordType: 'IntegrationAccount', recordId: filesAccountId, after: { provider: 'R2', code: 'files', mode: 'FAKE' } })

    const invitationId = newId()
    const expiresAt = toUtcIso(new Date(now.getTime() + INVITATION_TTL_MS))
    await tx.invitation.create({ data: { id: invitationId, userId: ownerId, email: checked.ownerEmail, tokenHash: tokenHash(token.value), invitedById: null, createdAt: now, expiresAt }, select: { id: true } })
    audit({ recordType: 'Invitation', recordId: invitationId, after: { userId: ownerId, email: checked.ownerEmail, expiresAt } })
    return { companyId, rolesCreated: roles.created, expiresAt }
  }, settings)

  return {
    tenantId,
    companyId: result.companyId,
    ownerId,
    rolesCreated: result.rolesCreated,
    invitationExpiresAt: result.expiresAt,
    link: `${checked.webOrigin}/accept-invitation#token=${encodeURIComponent(token.value)}`,
  }
}

export interface OwnerLink {
  readonly tenantId: string
  readonly ownerId: string
  readonly invitationExpiresAt: string
  /** How many earlier links of the Owner stopped working now (expired or not). */
  readonly invitationsRevoked: number
  /** The Owner's new one-time sign-up link: a secret, never logged. */
  readonly link: string
}

/**
 * owr-b-93 (no-stops S11, lead 43 12-05): a NEW link for the first Owner when the first one lapsed (72 hours) before they
 * used it. Without it a rerun of the command refuses ("exists already and has people") and nobody else can invite: a
 * go-live-day stop. Only while the business's ONE person is the first Owner, still INVITED (never signed in) and holding
 * the Owner role: then their open links are revoked and a new 72-hour one is made, in one command of the Owner, audited.
 * Once anyone signed in, Admin › Users invites people; nothing here changes a person who has a password.
 */
export async function newOwnerLink(
  database: FactoryDatabase,
  input: { readonly slug: string; readonly webOrigin: string },
  settings: CommandSettings = COMMAND_SETTINGS,
): Promise<OwnerLink> {
  const slug = (input.slug ?? '').trim()
  const webOrigin = (input.webOrigin ?? '').trim()
  const problems: string[] = []
  if (!SLUG.test(slug)) problems.push('slug: 2-40 lower-case letters, digits or hyphens, starting with a letter')
  if (!isOrigin(webOrigin)) problems.push('web origin: an origin such as https://factory.example.com')
  if (problems.length > 0) throw new FirstCompanyError(`No new Owner link: ${problems.join('; ')}.`)

  const tenant = await database.withScope({ audience: 'platform' }, (client) => client.tenant.findUnique({ where: { slug }, select: { id: true } }))
  if (!tenant) throw new FirstCompanyError(`No business ${slug} on this database: make it with the command without --new-owner-link. Nothing was changed.`)
  const tenantId = tenant.id
  const people = await database.withScope({ audience: 'office', tenantId, actorId: newId() }, (client) =>
    client.user.findMany({ select: { id: true, status: true, audience: true }, orderBy: { createdAt: 'asc' }, take: 2 }),
  )
  const owner = people[0]
  if (!owner) throw new FirstCompanyError(`The business ${slug} has nobody in it: run the command without --new-owner-link. Nothing was changed.`)
  if (people.length > 1) throw new FirstCompanyError(`The business ${slug} has more than one person: an Admin invites again in Admin › Users. Nothing was changed.`)
  if (owner.audience !== 'OFFICE' || owner.status !== 'INVITED') {
    throw new FirstCompanyError(`The Owner of ${slug} has signed in already (${owner.status.toLowerCase()}): this command makes a link only for an Owner who never signed in. Nothing was changed.`)
  }

  const token = mintToken(tenantId, owner.id)
  const context = completeContext({ audience: 'office', tenantId, actorId: owner.id, grants: [] }, `first-company-link-${newId()}`)
  const { result } = await runCommand(callerFor(database, context), { name: 'org.firstCompany.ownerLink', input: { slug } }, async ({ tx, now, audit }) => {
    // The person's row lock, as every invite takes it: an accept at the same moment cannot cross this.
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${owner.id}::uuid FOR UPDATE`
    const current = await tx.user.findUnique({ where: { id: owner.id }, select: { status: true, email: true } })
    if (current?.status !== 'INVITED') throw new FirstCompanyError(`The Owner of ${slug} signed in meanwhile: nothing was changed.`)
    const ownerRole = await tx.roleAssignment.count({ where: { userId: owner.id, allCompanies: true, validTo: null, role: { key: OWNER_TEMPLATE, system: true } } })
    if (ownerRole === 0) throw new FirstCompanyError(`The one person of ${slug} is not its first Owner: nothing was changed.`)
    const revoked = await tx.invitation.updateMany({ where: { userId: owner.id, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
    const invitationId = newId()
    const expiresAt = toUtcIso(new Date(now.getTime() + INVITATION_TTL_MS))
    await tx.invitation.create({ data: { id: invitationId, userId: owner.id, email: current.email, tokenHash: tokenHash(token.value), invitedById: null, createdAt: now, expiresAt }, select: { id: true } })
    audit({ recordType: 'Invitation', recordId: invitationId, after: { userId: owner.id, email: current.email, expiresAt, invitationsRevoked: revoked.count } })
    return { expiresAt, invitationsRevoked: revoked.count }
  }, settings)

  return {
    tenantId,
    ownerId: owner.id,
    invitationExpiresAt: result.expiresAt,
    invitationsRevoked: result.invitationsRevoked,
    link: `${webOrigin}/accept-invitation#token=${encodeURIComponent(token.value)}`,
  }
}

function isOrigin(value: string): boolean {
  try {
    const origin = new URL(value)
    return (origin.protocol === 'https:' || origin.protocol === 'http:') && origin.origin === value
  } catch {
    return false
  }
}
