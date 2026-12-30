import type { Capability, PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import type { LoginState } from '@nexus/factory-domain/auth/partners/logins'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import { PARTNER_ROLE_TEMPLATES, partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import { languageOfCountry } from '@nexus/factory-domain/parties/new-customer'
import { isEmailAddress } from '@nexus/factory-domain/parties/tax'
import { addDays, dayOf } from '../../../admin/users/partners/model'
import type { LinkToGive } from '../new-brand/model'
import type { Login, LoginBrand } from './api'

/**
 * The logins' rules without a screen: which filter shows whom, the act each state asks for (a button in the row, the rest behind ⋯), what
 * each window says and sends. One set for the list of all brands, a customer's page and a supplier's.
 */

export const NS = 'logins'

// ---- the list -------------------------------------------------------------------------------------------------------------------

export const FILTERS = ['ALL', 'SIGNS_IN', 'NEVER_IN', 'LINK_WAITS', 'ASKS', 'ENDS_SOON', 'PAUSED', 'DOOR_CLOSED', 'NOBODY', 'OTHERS'] as const
export type Filter = (typeof FILTERS)[number]

/** Whoever comes in stands under "Signs in", also near the last day; a link that ended under "Link waits" (it waits for a new one). */
const STATES_OF: Readonly<Partial<Record<Filter, readonly LoginState[]>>> = {
  SIGNS_IN: ['SIGNS_IN', 'ENDS_SOON'],
  NEVER_IN: ['NEVER_IN'],
  LINK_WAITS: ['LINK_WAITS', 'NO_LINK'],
  ASKS: ['ASKS'],
  ENDS_SOON: ['ENDS_SOON', 'ENDED'],
  PAUSED: ['PAUSED'],
  DOOR_CLOSED: ['DOOR_CLOSED'],
}

const nobody = (brand: LoginBrand): boolean => brand.customer && brand.people.length === 0

/** How many stand behind each filter: people, but brands for "Nobody yet". A filter with nobody is not offered (All always is). */
export function filterCounts(brands: readonly LoginBrand[]): ReadonlyArray<{ readonly filter: Filter; readonly count: number }> {
  const people = brands.flatMap((brand) => brand.people)
  return FILTERS.map((filter) => {
    if (filter === 'ALL') return { filter, count: people.length }
    if (filter === 'NOBODY') return { filter, count: brands.filter(nobody).length }
    if (filter === 'OTHERS') return { filter, count: brands.filter((brand) => !brand.customer).flatMap((brand) => brand.people).length }
    return { filter, count: people.filter((person) => STATES_OF[filter]!.includes(person.state)).length }
  }).filter(({ filter, count }) => filter === 'ALL' || count > 0)
}

const fold = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** The organisations and people a filter and the search show. The search finds a person by name or e-mail, a brand with all its people. */
export function shownBrands(brands: readonly LoginBrand[], filter: Filter, query: string): LoginBrand[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const has = (text: string) => words.every((word) => fold(text).includes(word))
  return brands.flatMap((brand) => {
    if (filter === 'NOBODY' && !nobody(brand)) return []
    if (filter === 'OTHERS' && brand.customer) return []
    const states = STATES_OF[filter]
    const inFilter = states ? brand.people.filter((person) => states.includes(person.state)) : brand.people
    if (states && inFilter.length === 0) return []
    if (words.length === 0 || has(`${brand.party.name} ${brand.party.code}`)) return [{ ...brand, people: inFilter }]
    const found = inFilter.filter((person) => has(`${person.displayName} ${person.email} ${brand.party.name}`))
    return found.length > 0 ? [{ ...brand, people: found }] : []
  })
}

// ---- one login -----------------------------------------------------------------------------------------------------------------------

export type Act = 'newLink' | 'stopLink' | 'pause' | 'letIn' | 'longer' | 'change' | 'takeAway'

export interface RowActs {
  /** Beside the state, the first one the main one (`urgent`: drawn as the primary button). */
  readonly buttons: readonly Act[]
  readonly urgent: boolean
  /** Behind ⋯. */
  readonly menu: readonly Act[]
}

export function rowActs(person: Login, may: LoginBrand['may']): RowActs {
  const buttons: Act[] = []
  const link = may.invite && person.way !== null
  if (link && (person.state === 'ASKS' || person.state === 'LINK_WAITS' || person.state === 'NO_LINK' || person.state === 'NEVER_IN')) buttons.push('newLink')
  if (may.invite && person.state === 'LINK_WAITS') buttons.push('stopLink')
  if (may.manage) {
    if (person.state === 'ENDS_SOON' || person.state === 'ENDED') buttons.push('longer')
    if (person.state === 'PAUSED') buttons.push('letIn')
    if (person.status === 'ACTIVE' && person.state !== 'LINK_WAITS' && person.state !== 'NEVER_IN' && person.state !== 'ENDED' && person.state !== 'DOOR_CLOSED') buttons.push('pause')
  }
  const menu: Act[] = []
  // An invited person's rights change on their open link; without one the new link comes first.
  const holds = person.status === 'ACTIVE' || person.status === 'SUSPENDED' || person.link !== null
  if (may.manage && holds) menu.push('change')
  if (may.manage && holds && !buttons.includes('longer')) menu.push('longer')
  if (link && !buttons.includes('newLink')) menu.push('newLink')
  if (may.invite && person.link !== null && !buttons.includes('stopLink')) menu.push('stopLink')
  if (may.manage && person.status === 'ACTIVE' && !buttons.includes('pause')) menu.push('pause')
  if (may.manage && (person.status === 'ACTIVE' || person.status === 'SUSPENDED')) menu.push('takeAway')
  return { buttons, urgent: person.state === 'ASKS' || person.state === 'NO_LINK', menu }
}

/** Days from now until a moment, begun ones counted (0: it has passed). */
export const daysUntil = (at: string, now: Date): number => Math.max(0, Math.ceil((Date.parse(at) - now.getTime()) / 86_400_000))

// ---- the windows ---------------------------------------------------------------------------------------------------------------------

export interface PersonDraft {
  readonly name: string
  readonly email: string
  readonly roleKey: string
  readonly capabilities: readonly Capability[]
  readonly language: 'it' | 'en'
  /** The last day (YYYY-MM-DD); '': no end. */
  readonly until: string
  /** Our orders go to this address too (asked only while nobody of a supplier gets them). */
  readonly getsOrders?: boolean
}

/** Which window is open, and for whom. */
export type LoginWindow =
  | { readonly kind: Act; readonly brand: LoginBrand; readonly person: Login }
  | { readonly kind: 'invite' | 'closeDoor' | 'openDoor'; readonly brand: LoginBrand; readonly person: null; /** Whom the window starts with (a contact's ⋯). */ readonly start?: { readonly name: string; readonly email: string } }
export type WindowKind = LoginWindow['kind']

/** These send an invitation: they wait for the portal rules of the company. */
export const invites = (window: LoginWindow): boolean => window.kind === 'invite' || (window.kind === 'newLink' && (window.person.way ?? 'INVITATION') === 'INVITATION')

/** These act at once when no code is asked; the others tell first what happens, or ask something. */
export const actsAtOnce = (kind: WindowKind): boolean => kind === 'stopLink' || kind === 'letIn' || kind === 'openDoor'

/** A fresh code is asked in the window: the last one no longer holds (a few seconds of room for the way there). */
export const needsCode = (codeUntil: string | null, now: number): boolean => codeUntil === null || Date.parse(codeUntil) - 10_000 <= now

/** The roles this organisation's people can have, each portal's admin first. */
export function rolesFor(brand: Pick<LoginBrand, 'kinds'>): string[] {
  return brand.kinds.flatMap((kind) => PARTNER_ROLE_TEMPLATES.filter((template) => template.kind === kind).sort((a, b) => Number(b.admin) - Number(a.admin)).map((template) => template.key))
}
export const kindOfRole = (roleKey: string): PartnerKind | null => partnerTemplateOf(roleKey)?.kind ?? null
export const capabilitiesOf = (roleKey: string): { readonly allowed: readonly Capability[]; readonly byDefault: readonly Capability[] } => partnerTemplateOf(roleKey)?.capabilities ?? { allowed: [], byDefault: [] }
/** Who answers our orders at a supplier or a workshop: its admin, and who has the role for orders or jobs. */
const ANSWERS_ORDERS = ['supplier-admin', 'supplier-orders', 'subcontractor-admin', 'subcontractor-jobs']
/** The window asks whether our orders go to this person too: nobody of theirs gets them yet, and this role answers them. */
export const asksOrders = (open: LoginWindow, roleKey: string): boolean => open.kind === 'invite' && open.brand.nobodyGetsOrders && ANSWERS_ORDERS.includes(roleKey)

/** An adviser's login always ends on a day. */
export const needsEnd = (roleKey: string): boolean => kindOfRole(roleKey) === 'GUEST'

/** The ends offered with one press, from today. */
export const quickEnds = (today: string): ReadonlyArray<{ readonly key: 'months3' | 'year' | 'never'; readonly day: string }> => [
  { key: 'months3', day: addDays(today, 91) },
  { key: 'year', day: addDays(today, 365) },
  { key: 'never', day: '' },
]

export function draftFor(open: LoginWindow, today: string): PersonDraft {
  if (open.person) {
    const { person } = open
    return { name: person.displayName, email: person.email, roleKey: person.roleKey ?? '', capabilities: person.capabilities, language: person.locale, until: open.kind === 'longer' ? addDays(today, 91) : person.accessUntil ? dayOf(person.accessUntil) : '' }
  }
  const { party } = open.brand
  const contact = open.start ? { ...open.start, language: null } : open.brand.contact
  const roles = rolesFor(open.brand)
  // The first person of an organisation is its admin; a colleague after that is not made one without a word.
  const roleKey = (open.brand.people.length === 0 ? roles[0] : (roles.find((key) => partnerTemplateOf(key)?.admin !== true) ?? roles[0])) ?? ''
  return { name: contact?.name ?? '', email: contact?.email ?? '', roleKey, capabilities: capabilitiesOf(roleKey).byDefault, language: contact?.language ?? languageOfCountry(party.country), until: needsEnd(roleKey) ? addDays(today, 91) : '', ...(open.brand.nobodyGetsOrders ? { getsOrders: true } : {}) }
}

export type DraftProblems = Partial<Record<'name' | 'email' | 'roleKey' | 'until', string>>

export function draftProblems(kind: WindowKind, draft: PersonDraft, today: string): DraftProblems {
  const problems: DraftProblems = {}
  if (kind === 'invite') {
    if (draft.name.trim() === '') problems.name = 'problem.name'
    if (!isEmailAddress(draft.email.trim())) problems.email = 'problem.email'
  }
  if ((kind === 'invite' || kind === 'change') && draft.roleKey === '') problems.roleKey = 'problem.role'
  if (kind === 'invite' || kind === 'longer') {
    if (draft.until !== '' && draft.until <= today) problems.until = 'problem.until'
    if (draft.until === '' && needsEnd(draft.roleKey)) problems.until = 'problem.untilNeeded'
  }
  return problems
}

/** Save on what stands already: nobody is asked, no code is needed, and it is no change of somebody else. */
export function changesNothing(open: LoginWindow, draft: PersonDraft): boolean {
  if (!open.person) return false
  const { person } = open
  if (open.kind === 'change') return draft.roleKey === (person.roleKey ?? '') && [...draft.capabilities].sort().join() === [...person.capabilities].sort().join()
  return open.kind === 'longer' && draft.until === (person.accessUntil ? dayOf(person.accessUntil) : '')
}

/** How many people come back when the door opens again. */
export const comeBack = (brand: LoginBrand): number => brand.people.filter((person) => person.status === 'ACTIVE' && person.state !== 'ENDED').length

/** Who of the customer can pause a colleague too: its own admin that comes in, but not the person themselves. */
export function ownAdmin(brand: LoginBrand, except: string): string | null {
  const admin = brand.customer ? brand.people.find((person) => person.admin && person.status === 'ACTIVE' && person.id !== except) : undefined
  return admin ? firstName(admin.displayName) : null
}

/** The link's window for an answer that holds a link. */
export function linkToGive(
  brand: LoginBrand,
  person: { readonly id: string; readonly name: string; readonly email: string; readonly phone: string | null; readonly language: 'it' | 'en'; readonly version: number; readonly kind: PartnerKind | null },
  way: NonNullable<Login['way']>,
  answer: { readonly expiresAt: string; readonly link?: string | undefined; readonly delivery: LinkToGive['delivery'] },
): LinkToGive {
  return {
    partyId: brand.party.id,
    brand: brand.party.name,
    userId: person.id,
    version: person.version,
    name: person.name,
    email: person.email,
    phone: person.phone,
    language: person.language,
    expiresAt: answer.expiresAt,
    link: answer.link ?? null,
    delivery: answer.delivery,
    kind: person.kind,
    first: false,
    ...(way === 'INVITATION' ? {} : { again: true }),
    ...(way === 'SIGN_IN' ? { signIn: true } : {}),
  }
}
