import type { Locale } from '../../../lib/i18n/locales'
import type { FactoryPeople } from './api'

/**
 * owb-po4.3 — Your people without a screen (pure; people.vitest.test.ts). The card "Factory people for your brand": each person's
 * name, role in the reader's language and picture (letters, or one of the people-picture icons, on its tone). No read: no card.
 */

export interface FactoryPersonRow {
  id: string
  name: string
  role: string
  picture: { kind: 'LETTERS' | 'ICON'; icon: string | null; colour: string | null; letters: string | null }
}

/** The card's rows, or null when the read did not answer (not built yet, or failed): then the card is not drawn. */
export function factoryRowsOf(answer: FactoryPeople | null, locale: Locale): FactoryPersonRow[] | null {
  if (!answer) return null
  return answer.people.map((person) => ({
    id: person.id,
    name: person.name,
    role: locale === 'it' ? person.role.it : person.role.en,
    picture: { kind: person.picture?.kind ?? 'LETTERS', icon: person.picture?.icon ?? null, colour: person.picture?.colour ?? null, letters: person.picture?.letters || null },
  }))
}

// ---- owr-s1-7 step 7.3 (R5 P17; design `portalTeam`, prototype portal.js:145-152): the design's table of "People of your company" ----

/** Each customer role's chip tone (the DS group tones; the design: Buyer emerald, Designer pink, Finance blue). */
export const ROLE_TONES: Readonly<Record<string, string>> = {
  'customer-buyer': 'emerald',
  'customer-designer': 'pink',
  'customer-finance': 'blue',
  'customer-quality': 'violet',
  'customer-production': 'orange',
  'customer-viewer': 'slate',
  'customer-admin': 'cyan',
}
export const roleToneOf = (roleKey: string | null): string => (roleKey ? (ROLE_TONES[roleKey] ?? 'slate') : 'slate')

/** The admin role's key (its own role on the portal). */
export const ADMIN_ROLE = 'customer-admin'

/**
 * The role chip's words (prototype "Buyer · Admin"): the role's name, and " · Admin" when the person is an admin on another role. A role
 * the portal has no words for shows the API's name; a person with no role says so in words (owr-gh-c-visual-p3, V13-P25: "No role yet",
 * never an empty chip with "—").
 */
export function roleWordsOf(row: { readonly roleKey: string | null; readonly roleName: string | null; readonly admin: boolean }, roleName: (key: string) => string, adminWord: string, noRoleWord: string): string {
  const name = row.roleKey ? roleName(row.roleKey) : (row.roleName ?? noRoleWord)
  return row.admin && row.roleKey !== ADMIN_ROLE ? `${name} · ${adminWord}` : name
}

/**
 * "What this person does" (prototype P_TEAM): the role's line (`people.what.<roleKey>`), and ", manages the people" for an admin on another
 * role (`people.whatAdmin`); a role with no line of ours: none.
 */
export function whatOf(row: { readonly roleKey: string | null; readonly admin: boolean }): { readonly key: string; readonly admin: boolean } | null {
  if (!row.roleKey || !(row.roleKey in ROLE_TONES)) return null
  return { key: `people.what.${row.roleKey}`, admin: row.admin && row.roleKey !== ADMIN_ROLE }
}

/** A person's letters (the design's avatar: letters on the person's ONE colour, as in the chat). */
export function lettersOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = words[0]?.[0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : ''
  return `${first}${last}`.toLocaleUpperCase() || '·'
}
