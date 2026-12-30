import type { PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { firstName, welcomeMessage } from '@nexus/factory-domain/auth/partners/welcome-message'
import { PARTNER_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { phoneProblem } from '@nexus/factory-domain/parties/addresses'
import { FIRST_PERSON_ROLE, languageOfCountry, NEW_CUSTOMER_TYPES, type NewCustomerType } from '@nexus/factory-domain/parties/new-customer'
import { isEmailAddress } from '@nexus/factory-domain/parties/tax'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import {
  addressBody,
  addressDraftProblems,
  blankAddress,
  blankIdentity,
  identityBody,
  identityProblems,
  type AddressDraft,
  type IdentityDraft,
  type Problems,
} from '../../../parties/_shared/model'
import type { Delivery, Look, Made, NewBrandBody, Ready } from './api'
import { pageTimeZone } from '../../../../lib/i18n/clock'

/**
 * "New brand" (Sales › Customers; also from Users, All settings and the search): ONE window for the brand, the person who orders and
 * their login. Pure: what is typed, what is missing and why, what is sent, what the window says before and after. Words: catalogue
 * `new-brand`. The link stands in the window's state alone; closing the window forgets it.
 */

export const NS = 'new-brand'
export const TYPES = NEW_CUSTOMER_TYPES
export type { NewCustomerType }

export interface NewBrandDraft {
  readonly type: NewCustomerType
  readonly name: string
  readonly country: string
  readonly person: { readonly name: string; readonly email: string; readonly phone: string; readonly language: 'it' | 'en' }
  /** Give the person a login. */
  readonly login: boolean
  readonly roleKey: string
  /** Asked only when the person works in several companies; null: every company. */
  readonly companyId: string | null
  readonly withTax: boolean
  readonly identity: IdentityDraft
  readonly address: AddressDraft
  readonly paymentTerms: string
}

/** `country`: a company outside Italy starts with its own. */
export const blankDraft = (companyId: string | null = null, country = 'IT'): NewBrandDraft => ({
  type: 'BRAND',
  name: '',
  country,
  person: { name: '', email: '', phone: '', language: languageFor(country) },
  login: true,
  roleKey: FIRST_PERSON_ROLE,
  companyId,
  withTax: false,
  identity: blankIdentity(country, true),
  address: blankAddress(country, true),
  paymentTerms: '',
})

/** The person's language follows the country until it was picked: Italian where Italian is spoken, else English. */
export const languageFor = languageOfCountry

/** The person's first name for the window's sentences (one rider: the rider's own). */
export function personName(draft: NewBrandDraft): string {
  return draft.person.name.trim() || (draft.type === 'RIDER' ? draft.name.trim() : '')
}
export const calledName = (draft: NewBrandDraft): string => firstName(personName(draft))

/** The roles of a customer's portal, the admin first (what "Change…" offers). */
export const LOGIN_ROLES: readonly string[] = [FIRST_PERSON_ROLE, ...PARTNER_ROLE_TEMPLATES.filter((template) => template.kind === 'CUSTOMER' && template.key !== FIRST_PERSON_ROLE).map((template) => template.key)]

/** Why no login can be given now, before anything typed is looked at. */
export type LoginStop = 'rules' | 'right' | null
export function loginStop(ready: Ready | null): LoginStop {
  if (!ready) return null
  if (!ready.mayInvite) return 'right'
  return ready.rulesPublished ? null : 'rules'
}

export type Asked = 'no' | 'going' | 'yes'
/** The missing portal rules of one company, as a window says them; `at`: its name, where several companies stand on the page. */
export interface RulesMissing {
  readonly companyId: string
  readonly at?: string | undefined
  readonly mayPublish: boolean
  readonly ask: { readonly id: string; readonly name: string } | null
  readonly asked: Asked
  /** The window that writes them. */
  readonly href: string
}

/** The login is given with this press: asked, possible, and the person has a name and an address. */
export function givesLogin(draft: NewBrandDraft, ready: Ready | null): boolean {
  return draft.login && loginStop(ready) === null && personName(draft) !== '' && draft.person.email.trim() !== ''
}

/** A fresh code is asked: a login, and the last code is older than its 5 minutes. */
export const asksCode = (draft: NewBrandDraft, ready: Ready | null, now: number = Date.now()): boolean => givesLogin(draft, ready) && !(ready?.codeUntil && Date.parse(ready.codeUntil) > now + 20_000)

const addressTyped = (address: AddressDraft): boolean => [address.line1, address.line2, address.city, address.postalCode, address.province].some((value) => value.trim() !== '')

/** What is wrong, by field (keys of `new-brand` or, for tax and address, of `parties`). */
export function draftProblems(draft: NewBrandDraft, look: Look | null, ready: Ready | null): Problems {
  const problems: Problems = {}
  if (draft.name.trim() === '') problems.name = { key: 'problem.name' }
  else if (draft.name.trim().length > 200) problems.name = { key: 'problem.tooLong' }
  const { email, phone } = draft.person
  const wants = draft.login && loginStop(ready) === null
  if (draft.person.name.trim().length > 120) problems['person.name'] = { key: 'problem.tooLong' }
  if (email.trim() !== '' && !isEmailAddress(email.trim().toLowerCase())) problems['person.email'] = { key: 'problem.email' }
  else if (wants && email.trim() !== '' && look !== null && look.address !== 'NONE') problems['person.email'] = { key: 'problem.taken' }
  if (personName(draft) === '' && (email.trim() !== '' || phone.trim() !== '')) problems['person.name'] = { key: 'problem.personName' }
  if (phone.trim() !== '' && phoneProblem(phone.trim())) problems['person.phone'] = { key: 'problem.phone' }
  if (draft.withTax) for (const [field, problem] of Object.entries(identityProblems({ ...draft.identity, country: draft.country }))) problems[`identity.${field}`] = problem
  if (addressTyped(draft.address)) for (const [field, problem] of Object.entries(addressDraftProblems({ ...draft.address, country: draft.country }))) problems[`address.${field}`] = problem
  if (draft.paymentTerms.trim().length > 500) problems.paymentTerms = { key: 'problem.tooLong' }
  return problems
}

/**
 * The first thing the press still needs, in words beside the button (keys of `new-brand`); null: nothing. The code comes last: it is
 * typed when all the rest is there.
 */
export function missingOf(draft: NewBrandDraft, look: Look | null, ready: Ready | null, wantsCode: boolean, code: string): string | null {
  const problems = draftProblems(draft, look, ready)
  if (problems.name) return problems.name.key === 'problem.name' ? `missing.name.${draft.type}` : 'missing.look'
  if (problems['person.name']) return problems['person.name'].key === 'problem.personName' ? 'missing.personName' : 'missing.look'
  if (problems['person.email']) return problems['person.email'].key === 'problem.taken' ? 'missing.taken' : 'missing.email'
  if (problems['person.phone']) return 'missing.phone'
  if (inFold(problems)) return 'missing.fold'
  return givesLogin(draft, ready) && wantsCode && code.length < 6 ? 'missing.code' : null
}

/** A problem inside the fold "Tax number, address, payment": it opens by itself. */
export const inFold = (problems: Problems): boolean => Object.keys(problems).some((field) => field.startsWith('identity.') || field.startsWith('address.') || field === 'paymentTerms')

export function bodyOf(draft: NewBrandDraft, ready: Ready | null, companies: number): NewBrandBody {
  const name = personName(draft)
  const login = givesLogin(draft, ready)
  const typed = name !== '' && (draft.person.name.trim() !== '' || draft.person.email.trim() !== '' || draft.person.phone.trim() !== '')
  return {
    type: draft.type,
    name: draft.name.trim(),
    country: draft.country,
    ...(companies > 1 ? { companyId: draft.companyId } : {}),
    ...(draft.withTax ? { taxIdentity: identityBody({ ...draft.identity, country: draft.country }, false) } : {}),
    ...(addressTyped(draft.address) ? { address: addressBody({ ...draft.address, country: draft.country }) } : {}),
    ...(draft.paymentTerms.trim() ? { paymentTerms: draft.paymentTerms.trim() } : {}),
    ...(typed ? { person: { name, email: draft.person.email.trim().toLowerCase() || null, phone: draft.person.phone.trim() || null, language: draft.person.language } } : {}),
    ...(login ? { login: { roleKey: draft.roleKey } } : {}),
  }
}

/** What went wrong with the press: at which field (or none), in this app's words. */
export function pressProblem(error: unknown): { readonly field: string | null; readonly key: string } {
  if (!isApiError(error)) return { field: null, key: 'problem.unavailable' }
  const paths = error.issues.map(issuePath)
  const at = (part: string) => paths.some((path) => path.includes(part))
  if (error.kind === 'forbidden') return { field: null, key: 'problem.forbidden' }
  if (error.english.startsWith('The portal terms of this company are not published yet')) return { field: null, key: 'problem.rules' }
  if (at('taxIdentity') || at('vatNumber') || at('fiscalCode')) return { field: 'identity.vatNumber', key: 'problem.taxTaken' }
  if (at('person/email') || paths.includes('email')) return { field: 'person.email', key: error.kind === 'conflict' ? 'problem.taken' : 'problem.email' }
  if (at('person/phone')) return { field: 'person.phone', key: 'problem.phone' }
  if (at('person/name')) return { field: 'person.name', key: 'problem.personName' }
  if (at('body/country')) return { field: 'country', key: 'problem.country' }
  if (at('body/name')) return { field: 'name', key: 'problem.name' }
  if (error.kind === 'unavailable') return { field: null, key: 'problem.unavailable' }
  return { field: null, key: 'problem.other' }
}

// ---- the link, after ------------------------------------------------------------------------------------------------------------

/** One link to give, with what the window says about it (New brand, New link…, Invite…: the same window). */
export interface LinkToGive {
  readonly partyId: string
  readonly brand: string
  readonly userId: string
  /** The person's version: what "Stop the link" sends. */
  readonly version: number
  readonly name: string
  readonly email: string
  readonly phone: string | null
  readonly language: 'it' | 'en'
  readonly expiresAt: string
  /** Null: it was shown before (a repeated press), never again. */
  readonly link: string | null
  readonly delivery: Delivery
  /** What the person comes for: the words that go with the link are theirs. Absent: a customer's. */
  readonly kind?: PartnerKind | null
  /** Right after "New brand" (its title and words), else a new link for somebody who is there. */
  readonly first: boolean
  /** Their very first link, given from their own page: there was no other link that stops now. */
  readonly noOther?: boolean
  /** The person used the portal before: the link sets a new password. */
  readonly again?: boolean
  /** With `again`, a supplier's or a workshop's person: the link signs them in, for 15 minutes; it cannot be stopped, it ends by itself. */
  readonly signIn?: boolean
}

export const linkOf = (made: Made, draft: NewBrandDraft): LinkToGive | null =>
  made.login
    ? { partyId: made.party.id, brand: made.party.name, userId: made.login.userId, version: made.login.version, name: made.login.displayName, email: made.login.email, phone: draft.person.phone.trim() || null, language: draft.person.language, expiresAt: made.login.expiresAt, link: made.login.link ?? null, delivery: made.login.delivery, first: true }
    : null

/** The message that goes with the link, in the person's language. */
export const messageOf = (give: LinkToGive, from: string, factory: string): string =>
  give.link ? welcomeMessage({ locale: give.language, name: give.name, from, factory, link: give.link, expiresAt: new Date(give.expiresAt), timeZone: pageTimeZone(), kind: give.kind, again: give.again, signIn: give.signIn }) : ''

/** What became of the mail, as the link's window says it. */
export const mailWords = (delivery: Delivery): 'mailOff' | 'mailSent' | 'mailFailed' => (delivery === 'sent' || delivery === 'already_sent' ? 'mailSent' : delivery === 'not_sent' ? 'mailFailed' : 'mailOff')
