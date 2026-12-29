import type { OfficeMe } from '../api/office'
import type { Part } from '@nexus/factory-domain/org/parts'

/**
 * The signed-in office person as the web's screens see them: who they are, which tenant and company they work in,
 * which companies they may switch to, and what their grants allow. Plain data (server → client props).
 *
 * The permission list only HIDES what a person cannot open (navigation, buttons); the API checks every call itself.
 */

/**
 * Glitch hunt B25: the address a page request asked for (path + query). src/proxy.ts writes it on every page request (a
 * browser's own copy dropped), since a server layout cannot see its address; an office layout that finds no session
 * sends the person to `/sign-in?next=<it>` (auth-model `signInHref`), so the sign-in returns there.
 */
export const REQUEST_PATH_HEADER = 'x-factory-request-path'

export interface CompanyRef {
  id: string
  /** Unique in the tenant; the Office address `/w/<code>/…` uses it. */
  code: string
  name: string
  /** The country its papers are made in (factory-domain tax/abroad); absent: not answered. */
  country?: string
  /** Its clock (IANA): every time its pages show or take is on it (lib/i18n/clock); absent: not answered. */
  timeZone?: string
}

/** Whether a company outside Italy sells here: its pages ask none of the Italian things of a customer. Not known: in Italy. */
export const sellsAbroad = (company: Pick<CompanyRef, 'country'> | null | undefined): boolean => (company?.country ?? 'IT') !== 'IT'

export interface SiteRef {
  id: string
  name: string
  /** Short code (B-W2b-05: the API lists it; design data may leave it out). */
  code?: string
  /** Its clock (IANA): the day of its people and its goods (lib/i18n/clock `plantDayOf`); absent: not answered. */
  timeZone?: string
}

export interface OfficeSession {
  user: { id: string; email: string; displayName: string; locale: string }
  tenant: { id: string; slug: string; name: string }
  /** The company the request works in (`x-factory-company`, else the session's starting one). */
  company: CompanyRef | null
  /**
   * The companies this person may switch to: those their live roles reach (`me.companies`), else the current one. A
   * tenant of several companies starts a session in none (`company` null) until the address names one.
   */
  companies: CompanyRef[]
  /**
   * The current company's active sites this person's roles reach (B-W2b-05, `me.sites`): the top bar's switcher offers
   * them. Empty without a company or a site.
   */
  sites: SiteRef[]
  /**
   * The person reaches every site of the company (no site limit on a role that reaches it). False with a limit: "All
   * sites" then means all of THEIR sites, and a person limited to one site works in it without a choice.
   */
  allSites?: boolean
  permissions: readonly string[]
  mfa: { enabled: boolean; required: boolean; satisfied: boolean }
  /** The page this person begins with (shell/scope/start); null or absent: Today. */
  startPage?: string | null
  /**
   * The parts of the app this company uses (factory-domain org/parts): what is SHOWN, never what somebody may do. Ask it with `usesPart`.
   * Absent: not answered yet; nothing is hidden then.
   */
  partsOn?: readonly string[] | null
}

export function sessionFromMe(me: OfficeMe): OfficeSession {
  return {
    user: me.user,
    tenant: me.tenant,
    company: me.company,
    companies: me.companies.length > 0 ? me.companies : me.company ? [me.company] : [],
    sites: (me.sites ?? []).map((site) => ({ id: site.id, code: site.code, name: site.name, ...(site.timeZone ? { timeZone: site.timeZone } : {}) })),
    allSites: me.allSites ?? false,
    permissions: me.permissions,
    mfa: { enabled: me.mfa.enabled, required: me.mfa.required, satisfied: me.mfa.satisfied },
    startPage: me.startPage ?? null,
    partsOn: me.partsOn ?? null,
  }
}

/** Does this company use the part? What is not known hides nothing. */
export const usesPart = (session: Pick<OfficeSession, 'partsOn'>, part: Part): boolean => session.partsOn == null || session.partsOn.includes(part)

/** `can(permission)` for a permission list. */
export function permissionCheck(permissions: readonly string[]): (permission: string) => boolean {
  const held = new Set(permissions)
  return (permission) => held.has(permission)
}

/** The address prefix of a company's office pages. */
export function companyPrefix(code: string): string {
  return `/w/${encodeURIComponent(code)}`
}

/**
 * owr-b-33 / owr-b-37 — the address of a record's company: `/w/<code>` of the person's company with that id (`companies`). A record of
 * no company: `prefix` (the page's). A company not among `companies`: null — the caller draws no link rather than the record under the
 * wrong company's address.
 */
export function companyPrefixOf(companyId: string | null, companies: readonly Pick<CompanyRef, 'id' | 'code'>[], prefix: string): string | null {
  if (!companyId) return prefix
  const company = companies.find((one) => one.id === companyId)
  return company ? companyPrefix(company.code) : null
}

/**
 * An office address split into its company and the company-free rest: `/w/ACME/admin/users` → `ACME`, `/admin/users`.
 * Navigation manifests use the rest; the shell adds the prefix back.
 */
export function splitOfficePath(pathname: string): { company: string | null; path: string } {
  const match = /^\/w\/([^/?#]+)(\/[^?#]*)?/.exec(pathname)
  if (!match) return { company: null, path: pathname || '/' }
  let company: string
  try {
    company = decodeURIComponent(match[1])
  } catch {
    company = match[1]
  }
  return { company, path: match[2] && match[2] !== '/' ? match[2].replace(/\/+$/, '') : '/' }
}
