import { inWords, type Issue } from '../core/errors'
import { isEmailAddress } from './tax'
import type { PartyKind, PartyRole } from './rules'

/**
 * A new customer from ONE window: the brand (or a shop, a club, one rider), the person who orders and, when wanted, that person's
 * login to the portal. Pure: what each choice makes, the short code from the name, what a login needs. apps/factory-api
 * modules/parties/new-customer writes it in one command.
 */

export const NEW_CUSTOMER_TYPES = ['BRAND', 'SHOP', 'RIDER'] as const
export type NewCustomerType = (typeof NEW_CUSTOMER_TYPES)[number]

/** What each choice makes: its roles and whether it is a person. */
export const NEW_CUSTOMER_MAKES: Readonly<Record<NewCustomerType, { readonly roles: readonly PartyRole[]; readonly kind: PartyKind }>> = Object.freeze({
  BRAND: { roles: ['CUSTOMER', 'BRAND'], kind: 'ORGANISATION' },
  SHOP: { roles: ['CUSTOMER'], kind: 'ORGANISATION' },
  RIDER: { roles: ['CUSTOMER'], kind: 'PERSON' },
})

/** The role of the first person of a new customer: their own admin (orders with prices, adds colleagues). */
/** The language proposed for a person of a country: Italian where it is spoken, else English. The office changes it with one press. */
export const languageOfCountry = (country: string | null | undefined): 'it' | 'en' => (country && !['IT', 'SM', 'VA'].includes(country.toUpperCase()) ? 'en' : 'it')

export const FIRST_PERSON_ROLE = 'customer-admin'

const CODE_LENGTH = 24
const LEGAL_FORMS = /\b(S\.?R\.?L\.?S?|S\.?P\.?A\.?|S\.?N\.?C\.?|S\.?A\.?S\.?|GMBH|LTD|SARL|SAS|SL|BV|AG|INC)\b/g

/** A short code from a name: capital letters and digits, words joined by "-", without the legal form, 24 characters at most ("" when none). */
export function suggestPartyCode(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase()
    .replace(LEGAL_FORMS, ' ')
    .split(/[^A-Z0-9]+/)
    .filter((word) => word !== '')
  let code = ''
  for (const word of words) {
    const next = code ? `${code}-${word}` : word
    if (next.length > CODE_LENGTH) break
    code = next
  }
  return (code || (words[0] ?? '').slice(0, CODE_LENGTH)).replace(/-+$/, '')
}

/** The codes to try, in order: the name's own, then `-2`, `-3` …; a name without a Latin letter or a digit starts at the type's word. */
export function codeChoices(name: string, type: NewCustomerType, most = 50): string[] {
  const base = suggestPartyCode(name) || (type === 'RIDER' ? 'RIDER' : type)
  return Array.from({ length: most }, (_, index) => (index === 0 ? base : `${base.slice(0, CODE_LENGTH - 1 - String(index + 1).length).replace(/-+$/, '')}-${index + 1}`))
}

/** What a login needs of the person (paths name the body's fields). */
export function loginProblems(person: { readonly name?: string | null | undefined; readonly email?: string | null | undefined } | null | undefined): Issue[] {
  const issues: Issue[] = []
  if (!person?.name?.trim()) issues.push({ path: 'body/person/name', ...inWords('A login is for a person: give their name.', 'Un accesso è di una persona: scrivi il suo nome.') })
  if (!person?.email?.trim() || !isEmailAddress(person.email)) issues.push({ path: 'body/person/email', ...inWords('A login needs an e-mail address: it is the sign-in name.', 'Un accesso ha bisogno di una e-mail: è il nome con cui si entra.') })
  return issues
}
