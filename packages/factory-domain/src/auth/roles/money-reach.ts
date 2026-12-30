import { inWords, type Issue } from '../../core/errors'
import type { Grant, ScopeSet } from '../../core/permissions'
import { GRAINS, type Grain } from '../grains/grains'
import { grantOf, type AssignmentScope, type HeldRole } from './roles'

/**
 * A money right (prices, costs, margins, wages, pay) is given over some companies, sites and customers, or over all. It is only as narrow as it was
 * given while every other role of the same person stays inside it: the same places and customers, or fewer. So two roles that do not go together
 * are not given to one person: the money right for some, beside a role that reaches further.
 *
 * Asked for every day on which the person's roles change (one that starts next month, one that ends before another), and also for the hours before
 * two-factor is proved, when the roles that ask for it are not there.
 */
export interface RoleInTime extends HeldRole {
  /** The assignment. */
  readonly id: string
  readonly validFrom: Date
  readonly validTo: Date | null
}

export interface MoneyReach {
  readonly grain: Grain
  /** The assignment that reaches further than the money right was given. */
  readonly wider: string
  /** The assignments that hold the money right, none of them as far as that. */
  readonly limited: readonly string[]
}

const EVERY = '*'
const has = (set: ScopeSet, id: string): boolean => set === 'all' || (id !== EVERY && set.includes(id))

/** Every part of this scope lies inside ONE of these grants. A record without a site or a customer is reached by a role limited to some, too. */
function covered(grants: readonly Grant[], scope: AssignmentScope, siteCompanies: ReadonlyMap<string, string>): boolean {
  const companies = scope.allCompanies ? [EVERY] : scope.companyIds
  const parties = scope.partyIds.length === 0 ? [EVERY] : scope.partyIds
  const reached = (company: string, site: string | null, party: string) => grants.some((grant) => has(grant.companies, company) && (site === null || has(grant.sites, site)) && has(grant.parties, party))
  return parties.every(
    (party) =>
      companies.every((company) => reached(company, scope.siteIds.length === 0 ? EVERY : null, party)) &&
      scope.siteIds.every((site) => {
        const company = siteCompanies.get(site)
        return company !== undefined && reached(company, site, party)
      }),
  )
}

/** The money rights of these roles that another of them carries further than they were given; empty: none. `siteCompanies`: the company of each site named. */
export function moneyReachesFurther(held: readonly RoleInTime[], siteCompanies: ReadonlyMap<string, string>, now: Date): MoneyReach[] {
  const at = now.getTime()
  const open = held.filter((one) => one.validTo === null || one.validTo.getTime() > at)
  if (open.length < 2 || open.every((one) => one.role.grains.length === 0)) return []
  const days = new Set([at, ...open.flatMap((one) => [one.validFrom.getTime(), one.validTo?.getTime() ?? at])].filter((day) => day >= at))
  const found = new Map<string, MoneyReach>()
  for (const day of [...days].sort((a, b) => a - b)) {
    const live = open.filter((one) => one.validFrom.getTime() <= day && (one.validTo === null || one.validTo.getTime() > day))
    for (const roles of [live, live.filter((one) => !one.role.requireMfa)])
      for (const grain of GRAINS) {
        const holders = roles.filter((one) => one.role.grains.includes(grain))
        if (holders.length === 0) continue
        const grants = holders.map((one) => grantOf(one.role, one.scope))
        for (const one of roles) {
          if (one.role.permissions.length === 0 || covered(grants, one.scope, siteCompanies)) continue
          const key = `${grain} ${one.id}`
          found.set(key, { grain, wider: one.id, limited: [...new Set([...(found.get(key)?.limited ?? []), ...holders.map((holder) => holder.id)])] })
        }
      }
  }
  return [...found.values()]
}

/** Of these: the ones a change of these assignments makes, or makes worse. */
export const reachesOf = (reaches: readonly MoneyReach[], changed: ReadonlySet<string>): MoneyReach[] => reaches.filter((reach) => changed.has(reach.wider) || reach.limited.some((id) => changed.has(id)))

/** The refusal. `code` ends its issue path; the web says it in the reader's words, with the two roles. */
export const MONEY_REACHES_FURTHER = Object.freeze({
  code: 'moneyReachesFurther',
  ...inWords('This person would see more money than they were given: one of their roles shows it for some customers, companies or sites only, and another of their roles reaches further. Give the role that shows money for everything the other one reaches, or limit the other role to the same customers, companies and sites.', 'Questa persona vedrebbe più importi di quelli dati: uno dei suoi ruoli li mostra solo per alcuni clienti, società o stabilimenti, e un altro arriva più lontano. Da’ il ruolo che mostra gli importi per tutto ciò che copre l’altro, o limita l’altro agli stessi clienti, società e stabilimenti.'),
})

/** A role as a page names it: a ready-made one by its key (the page has its words), a custom one as the tenant wrote it. */
export interface NamedRole {
  readonly key: string
  readonly name: string
}

/** What the refusal names: which money, the role that shows it and the role that reaches further; `person`: whose, where one change is about many people. */
export interface MoneyReachNames {
  readonly grains: readonly Grain[]
  readonly limited: NamedRole
  readonly wider: NamedRole
  readonly person?: string | undefined
}

/** The issues of a refusal: the code first, then the names, each with its own path (`label`: the role's key). `more`: people it is the same for. */
export function moneyReachIssues(path: string, names: MoneyReachNames, more = 0): Issue[] {
  const at = `${path}/${MONEY_REACHES_FURTHER.code}`
  return [
    { path: at, message: MONEY_REACHES_FURTHER.message },
    { path: `${at}/grains`, message: names.grains.join(' ') },
    { path: `${at}/limited`, message: names.limited.name, label: names.limited.key },
    { path: `${at}/wider`, message: names.wider.name, label: names.wider.key },
    ...(names.person === undefined ? [] : [{ path: `${at}/person`, message: names.person }]),
    ...(names.person === undefined && more === 0 ? [] : [{ path: `${at}/more`, message: String(more) }]),
  ]
}

/** The names a refusal carries (the web reads them); null: it is another refusal. */
export function moneyReachNames(issues: readonly { readonly path: string; readonly message: string; readonly label?: string | undefined }[]): (MoneyReachNames & { readonly more: number }) | null {
  const of = (part: string) => issues.find((issue) => issue.path.endsWith(`/${MONEY_REACHES_FURTHER.code}/${part}`))
  const role = (part: string): NamedRole | null => {
    const issue = of(part)
    return issue ? { key: issue.label ?? '', name: issue.message } : null
  }
  const [limited, wider, person] = [role('limited'), role('wider'), of('person')?.message]
  if (!limited || !wider) return null
  const grains = (of('grains')?.message ?? '').split(' ')
  return { grains: GRAINS.filter((grain) => grains.includes(grain)), limited, wider, ...(person === undefined ? {} : { person }), more: Number(of('more')?.message ?? 0) || 0 }
}
