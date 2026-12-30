import { inWords, type Issue } from '../../core/errors'
import { isUuid } from '../../core/ids'
import type { Grant, Permission, ScopeSet } from '../../core/permissions'
import { GRAINS, grainPermission, grainWords, isGrain, twoFactorGrainsOf, type Grain } from '../grains/grains'
import { FACTORY_PERMISSIONS, FLOOR_AREA } from '../permissions/catalogue'
import type { PermissionRegistry } from '../permissions/registry'
import { templateOf, type RoleContent } from './templates'

/**
 * Roles, assignments and the grants they give (plan A1 §2.3 Role and RoleAssignment, §3.11; features PLT-030,
 * PLT-032, PLT-045). Pure: the API reads the rows and asks these functions.
 *
 * An assignment gives one role to one person, limited to:
 *   companies   every company of the tenant (`allCompanies`, also those added later) or exactly a list (never empty)
 *   sites       a list, or none for no site limit
 *   parties     a list of customers or suppliers, or none for no party limit
 * and live from `validFrom` until `validTo` (when set) or until it is ended. Each live assignment is one Grant: its
 * role's permissions plus a `money.<grain>` permission per grain, over the assignment's scope; a session holds the
 * union. A role that requires two-factor gives nothing until two-factor was proved on the session; a person who
 * requires two-factor (User.requireMfa) holds nothing at all until then.
 */

/** Custom roles' keys start with this; template keys never contain a dot, so they never clash. */
export const CUSTOM_KEY_PREFIX = 'custom.'
const SLUG = /^[a-z][a-z0-9_]{1,47}$/

export const customKey = (slug: string): string => `${CUSTOM_KEY_PREFIX}${slug}`
export const isCustomKey = (key: string): boolean => key.startsWith(CUSTOM_KEY_PREFIX)

/** The permission that makes an administrator: whoever holds it over every company can fix anyone's access. */
export const ADMIN_PERMISSION: Permission = 'roles.assign'

/** A role's content with its lists sorted and without repeats (what is stored and compared). */
export function normalizeContent<T extends Pick<RoleContent, 'permissions' | 'grains'>>(content: T): T {
  return {
    ...content,
    permissions: [...new Set(content.permissions)].sort(),
    grains: GRAINS.filter((grain) => content.grains.includes(grain)),
  }
}

/** What is wrong with a custom role's content (paths name the body fields). */
export function roleProblems(
  content: Pick<RoleContent, 'name' | 'requireMfa' | 'permissions' | 'grains'>,
  registry: PermissionRegistry = FACTORY_PERMISSIONS,
): Issue[] {
  const issues: Issue[] = []
  if (content.name.trim() === '' || content.name.length > 100) issues.push({ path: 'name', ...inWords('Expected 1 to 100 characters.', 'Da 1 a 100 caratteri.') })
  content.permissions.forEach((permission, index) => {
    const definition = registry.get(permission)
    if (!definition) issues.push({ path: `permissions/${index}`, ...inWords('Not a permission of the factory.', 'Questo permesso non c’è.') })
    else if (definition.grain !== undefined) issues.push({ path: `permissions/${index}`, ...inWords('A money grain: list it in grains.', 'Questo è un permesso sugli importi: sceglilo tra gli importi.') })
    else if (definition.link === true) {
      issues.push({ path: `permissions/${index}`, ...inWords('Held only by a one-off link session, from its purpose; a role cannot give it.', 'Questo permesso è solo dei link usati una volta: un ruolo non lo può dare.') })
    }
    // Custom roles are office roles: the floor's permissions come only with the floor templates.
    else if (definition.area === FLOOR_AREA) issues.push({ path: `permissions/${index}`, ...inWords('Held only by floor roles.', 'Solo i ruoli di reparto hanno questo permesso.') })
    // B-W2b-162: and the portal's only with the partner templates.
    else if (definition.partner === true) issues.push({ path: `permissions/${index}`, ...inWords("Held only by partner roles (a portal's people).", 'Solo i ruoli dei portali (clienti e fornitori) hanno questo permesso.') })
  })
  content.grains.forEach((grain, index) => {
    if (!isGrain(grain)) issues.push({ path: `grains/${index}`, ...inWords(`${String(grain)} is not a money grain (${GRAINS.join(', ')}).`, 'Questo tipo di importo non c’è: sceglilo dall’elenco.') })
  })
  // B-CP-011 (Owner O6): price, cost and margin (TWO_FACTOR_GRAINS).
  const sensitive = twoFactorGrainsOf(content.grains)
  if (sensitive.length > 0 && !content.requireMfa) {
    issues.push({ path: 'requireMfa', ...inWords(`A role that sees ${grainWords(sensitive)} requires two-factor.`, 'Un ruolo che vede prezzi, costi o margini chiede il doppio fattore.') })
  }
  return issues
}

// ── B-CP-011 (customer page lane, the money wall; Owner O3): only the Owner gives prices ───────────────────────────────────
/**
 * Our prices are seen only by the Owner and the people the Owner names. So a role that holds the price grain (Finance, a
 * custom "Accountant (prices)", any custom role with it) is given ONLY by a holder of the Owner role: a role assignment, an
 * invitation's roles, a custom role made or edited to see prices, and the guest Accountant's portal (it sees prices) or a
 * later end of its access. Lowering (a role without the price grain, an earlier end) and ending stay free: they never widen
 * the circle. The API asks who holds the Owner role; the words and the code are here.
 */
export const ONLY_OWNER_GIVES_PRICES = Object.freeze({
  /** The last part of the issue path (`roles/0/roleId/onlyOwnerGivesPrices`). */
  code: 'onlyOwnerGivesPrices',
  ...inWords('Only the Owner gives a role that sees prices.', 'Solo il titolare dà un ruolo che vede i prezzi.'),
} as const)

/**
 * glitch hunt 12-07 (gh-b-1): only an Owner changes the access of an Owner — suspend, reactivate, deactivate, force a new
 * password, a new sign-in link, or end the Owner role. Without it an administrator could remove the only Owner, and nobody
 * could give the Owner role again (it sees prices: only an Owner gives it). With "never on yourself" this also keeps one
 * Owner for good: an Owner acts on an Owner only when there are two. 403, issue path `<path>/ownerOnly`.
 */
export const OWNER_ONLY = Object.freeze({
  code: 'ownerOnly',
  ...inWords('Only an Owner changes the access of an Owner.', 'Solo un titolare cambia l’accesso di un titolare.'),
} as const)

/** Who opens somebody's account ends up inside it (a link in the hand): so only over people who work where one's own right reaches, whole. */
export const ACCOUNT_OUT_OF_REACH = Object.freeze({
  code: 'accountOutOfReach',
  ...inWords('This person also works where you do not look after the accounts: whoever looks after that company does it, or the Owner.', 'Questa persona lavora anche dove non gestisci tu gli accessi: lo fa chi gestisce quella società, o il titolare.'),
})

/** A login that sees money is opened again only by who sees the same money, or the Owner (moneyNotHeld). */
export const ONLY_OWNER_SEES_MONEY = Object.freeze({
  code: 'onlyOwnerSeesMoney',
  ...inWords('This person sees money that you do not see: only the Owner gives them a new phone.', 'Questa persona vede degli importi che tu non vedi: solo il titolare le dà un telefono nuovo.'),
} as const)

/** The grain only the Owner gives. */
export const OWNER_GIVEN_GRAIN: Grain = 'price'

/** A role with these grains sees our prices. */
export const seesPrices = (grains: readonly string[]): boolean => grains.includes(OWNER_GIVEN_GRAIN)

/** The refusal of giving a role with these grains (at `path`, e.g. `roles/0/roleId`) when the giver is not the Owner. */
export function priceGiverProblems(grains: readonly string[], giverIsOwner: boolean, path: string): Issue[] {
  if (giverIsOwner || !seesPrices(grains)) return []
  return [{ path: `${path}/${ONLY_OWNER_GIVES_PRICES.code}`, message: ONLY_OWNER_GIVES_PRICES.message }]
}
// ── end B-CP-011 ──

/** The custom key for a slug, or a problem. */
export function customKeyProblems(slug: string): Issue[] {
  return SLUG.test(slug) ? [] : [{ path: 'key', ...inWords('Expected 2 to 48 lower-case letters, digits or underscores, starting with a letter.', 'Da 2 a 48 lettere minuscole, cifre o _, e la prima è una lettera.') }]
}

/** What changed between two contents (for the audit row and the role screens). */
export interface ContentChange {
  readonly permissionsAdded: readonly string[]
  readonly permissionsRemoved: readonly string[]
  readonly grainsAdded: readonly Grain[]
  readonly grainsRemoved: readonly Grain[]
}

export function contentChange(
  before: Pick<RoleContent, 'permissions' | 'grains'>,
  after: Pick<RoleContent, 'permissions' | 'grains'>,
): ContentChange {
  const minus = <T>(a: readonly T[], b: readonly T[]): T[] => [...new Set(a)].filter((item) => !b.includes(item)).sort() as T[]
  return {
    permissionsAdded: minus(after.permissions, before.permissions),
    permissionsRemoved: minus(before.permissions, after.permissions),
    grainsAdded: minus(after.grains, before.grains),
    grainsRemoved: minus(before.grains, after.grains),
  }
}

/** True when the second content gives something the first does not (more permissions, grains, or less two-factor). */
export function widens(before: Pick<RoleContent, 'permissions' | 'grains' | 'requireMfa'>, after: Pick<RoleContent, 'permissions' | 'grains' | 'requireMfa'>): boolean {
  const change = contentChange(before, after)
  return change.permissionsAdded.length > 0 || change.grainsAdded.length > 0 || (before.requireMfa && !after.requireMfa)
}

/**
 * What the template a custom role was copied from now has that the copy lacks: shown on the role screens, never
 * applied by itself (a template update does not widen a custom role). Empty for a role not based on a template.
 */
export function templateAdds(role: { readonly basedOn: string | null } & Pick<RoleContent, 'permissions' | 'grains'>): Pick<ContentChange, 'permissionsAdded' | 'grainsAdded'> {
  const source = role.basedOn === null ? undefined : templateOf(role.basedOn)
  if (!source) return { permissionsAdded: [], grainsAdded: [] }
  const change = contentChange(role, source)
  return { permissionsAdded: change.permissionsAdded, grainsAdded: change.grainsAdded }
}

/** The scope of one assignment, as stored. */
export interface AssignmentScope {
  readonly allCompanies: boolean
  readonly companyIds: readonly string[]
  /** Empty: no site limit. */
  readonly siteIds: readonly string[]
  /** Empty: no party limit. */
  readonly partyIds: readonly string[]
}

export function scopeProblems(scope: AssignmentScope): Issue[] {
  const issues: Issue[] = []
  if (scope.allCompanies && scope.companyIds.length > 0) issues.push({ path: 'companyIds', ...inWords('Either every company or a list, not both.', 'O tutte le società o un elenco, non tutti e due.') })
  if (!scope.allCompanies && scope.companyIds.length === 0) issues.push({ path: 'companyIds', ...inWords('Name at least one company, or choose every company.', 'Scegli almeno una società, o tutte.') })
  for (const field of ['companyIds', 'siteIds', 'partyIds'] as const) {
    const ids = scope[field]
    if (ids.some((id) => !isUuid(id))) issues.push({ path: field, ...inWords('Expected ids.', 'Scegli dall’elenco.') })
    if (new Set(ids).size !== ids.length) issues.push({ path: field, ...inWords('An id is listed twice.', 'Una voce c’è due volte.') })
  }
  return issues
}

const scopeSet = (ids: readonly string[], emptyMeans: 'all' | 'none'): ScopeSet => (ids.length === 0 && emptyMeans === 'all' ? 'all' : Object.freeze([...ids].sort()))

/** The grant of one assignment of a role. */
export function grantOf(role: Pick<RoleContent, 'permissions' | 'grains'>, scope: AssignmentScope): Grant {
  const permissions = [...new Set([...role.permissions, ...role.grains.filter(isGrain).map(grainPermission)])].sort() as Permission[]
  return Object.freeze({
    permissions: Object.freeze(permissions),
    companies: scope.allCompanies ? 'all' : scopeSet(scope.companyIds, 'none'),
    sites: scopeSet(scope.siteIds, 'all'),
    parties: scopeSet(scope.partyIds, 'all'),
  })
}

/** An assignment is live: started, not past its end, not ended. */
export function isLive(assignment: { readonly validFrom: Date; readonly validTo: Date | null; readonly endedAt: Date | null }, now: Date): boolean {
  const at = now.getTime()
  return assignment.endedAt === null && assignment.validFrom.getTime() <= at && (assignment.validTo === null || assignment.validTo.getTime() > at)
}

/** One live assignment with its role, as the session's grants are built from. */
export interface HeldRole {
  readonly role: Pick<RoleContent, 'permissions' | 'grains' | 'requireMfa'>
  readonly scope: AssignmentScope
}

/** Two-factor is required for this person: by their own flag or by a role they hold. */
export function mfaRequiredFor(user: { readonly requireMfa: boolean }, held: readonly HeldRole[]): boolean {
  return user.requireMfa || held.some(({ role }) => role.requireMfa)
}

/**
 * The grants of a session: one per live assignment, without the roles that require two-factor until it was proved on
 * the session; nothing at all when the person requires two-factor and has not proved it.
 */
export function sessionGrants(user: { readonly requireMfa: boolean }, held: readonly HeldRole[], mfaProved: boolean): Grant[] {
  if (user.requireMfa && !mfaProved) return []
  return held.filter(({ role }) => mfaProved || !role.requireMfa).map(({ role, scope }) => grantOf(role, scope))
}

/**
 * What of an assignment's scope the assigner's ADMIN_PERMISSION grants do not reach (plan A1 §3.11; no escalation): a
 * person gives roles only within their own roles.assign scope. Each part of the new scope needs ONE grant of the
 * assigner that reaches it, with a party limit at least as tight:
 *   every company, no site limit       a grant over every company and every site
 *   every company, some sites          per site, a grant over every company that reaches the site
 *   some companies, no site limit      per company, a grant that reaches it with every site
 *   some companies, some sites         per company a grant that reaches it; per site a grant that reaches its company
 *                                      and the site
 * `siteCompanies` maps each site of the new scope to its company. Empty: the assigner may give it. `right`: another right than giving roles
 * whose reach is asked (who makes a link into somebody's account: users.resetPassword).
 */
export function uncoveredScope(assignerGrants: readonly Grant[], scope: AssignmentScope, siteCompanies: ReadonlyMap<string, string>, right: Permission = ADMIN_PERMISSION): Issue[] {
  return notReached(assignerGrants.filter((grant) => grant.permissions.includes(right)), scope, siteCompanies)
}

/**
 * The money rights of a person that another person does not hold over the same companies, sites and customers. Who opens a login for
 * somebody else (a new phone) can end up inside it: so only who sees all of that money already, or the Owner. Each grain once, sorted.
 */
export function moneyNotHeld(actor: readonly HeldRole[], person: readonly HeldRole[], siteCompanies: ReadonlyMap<string, string>): Grain[] {
  const missing = new Set<Grain>()
  for (const { role, scope } of person)
    for (const grain of role.grains) {
      const holding = actor.filter((held) => held.role.grains.includes(grain)).map((held) => grantOf(held.role, held.scope))
      if (notReached(holding, scope, siteCompanies).length > 0) missing.add(grain)
    }
  return [...missing].sort()
}

/** What of a scope none of these grants reaches; each part needs ONE grant that reaches it whole. */
function notReached(grants: readonly Grant[], scope: AssignmentScope, siteCompanies: ReadonlyMap<string, string>): Issue[] {
  const reaches = (set: ScopeSet, id: string): boolean => set === 'all' || set.includes(id)
  const parties = (grant: Grant): boolean =>
    grant.parties === 'all' || (scope.partyIds.length > 0 && scope.partyIds.every((party) => reaches(grant.parties, party)))
  const some = (test: (grant: Grant) => boolean): boolean => grants.some((grant) => parties(grant) && test(grant))
  const issues: Issue[] = []
  const wider = (path: string, what: string) => issues.push({ path, ...inWords(`Outside where your right to give roles reaches: ${what}.`, 'Il tuo permesso di dare ruoli non arriva fin lì.') })

  if (scope.allCompanies) {
    if (scope.siteIds.length === 0) {
      if (!some((grant) => grant.companies === 'all' && grant.sites === 'all')) wider('allCompanies', 'every company and site')
    } else {
      for (const site of scope.siteIds) {
        if (!some((grant) => grant.companies === 'all' && reaches(grant.sites, site))) wider('siteIds', `site ${site} in every company`)
      }
    }
  } else {
    for (const company of scope.companyIds) {
      const fits = scope.siteIds.length === 0 ? (grant: Grant) => reaches(grant.companies, company) && grant.sites === 'all' : (grant: Grant) => reaches(grant.companies, company)
      if (!some(fits)) wider('companyIds', `company ${company}`)
    }
    for (const site of scope.siteIds) {
      const company = siteCompanies.get(site)
      if (company === undefined || !some((grant) => reaches(grant.companies, company) && reaches(grant.sites, site))) wider('siteIds', `site ${site}`)
    }
  }
  return issues
}

/** The assignment makes its holder an administrator (ADMIN_PERMISSION over every company). */
export function isAdminAssignment(role: Pick<RoleContent, 'permissions'>, scope: Pick<AssignmentScope, 'allCompanies'>): boolean {
  return scope.allCompanies && role.permissions.includes(ADMIN_PERMISSION)
}
