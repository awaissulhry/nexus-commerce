import { MONEY_REACHES_FURTHER } from '@nexus/factory-domain/auth/roles/money-reach'
import { nameKey, typedNames, type PersonAct, type PersonNeed, type PersonState, type TypedName } from '@nexus/factory-domain/people/everybody/rules'
import { isApiError } from '../../../lib/api/errors'
import type { FloorLocale } from '../../../lib/i18n/locales'
import type { AddOptions, Everybody, Person } from './api'

/** People › Everybody: what the page shows of the answer, and where its doors lead. No React, no words. */

export const NS = 'people-everybody'
export const EVENTS = ['employee.created', 'employee.updated', 'team.changed', 'leaver.started', 'leaver.step_done', 'leaver.ended'] as const

export const SHOWS = ['all', 'needs', 'office', 'floor', 'left'] as const
export type Show = (typeof SHOWS)[number]
export const showOf = (text: string | null | undefined): Show => ((SHOWS as readonly (string | null | undefined)[]).includes(text) ? (text as Show) : 'all')

// Who left and can still sign in stays with the others until somebody closes it (as the API counts).
const gone = (person: Person): boolean => (person.state === 'LEFT' && !person.needs.includes('OFFICE_OPEN')) || person.state === 'CLOSED'
const IN: Readonly<Record<Show, (person: Person) => boolean>> = {
  all: (person) => !gone(person),
  needs: (person) => !gone(person) && person.needs.length > 0,
  office: (person) => !gone(person) && person.office !== null && person.office.status !== 'DEACTIVATED',
  floor: (person) => !gone(person) && person.floor?.active === true,
  left: gone,
}

/** The rows shown: the chip, then the words typed (name, team, address). */
export function shownPeople(all: Everybody, show: Show, query: string): Person[] {
  const words = nameKey(query).split(' ').filter(Boolean)
  return all.people.filter((person) => {
    if (words.length === 0) return IN[show](person)
    // A name typed is looked for everywhere: who left is found too.
    const text = nameKey(`${person.name} ${person.team?.name ?? ''} ${person.office?.email ?? ''} ${person.site?.name ?? ''}`)
    return words.every((word) => text.includes(word))
  })
}

export type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'info'
export const STATE_TONE: Readonly<Record<PersonState, Tone>> = {
  WORKS: 'success',
  STARTS: 'info',
  LEAVES: 'warning',
  LEFT: 'neutral',
  PAUSED: 'neutral',
  CLOSED: 'neutral',
  NO_SIGN_IN: 'warning',
  NOT_YET_IN: 'warning',
  INVITED: 'warning',
  INVITE_OVER: 'danger',
}

/** Who does what the reader may not: the words name the keeper. */
export const KEEPER: Readonly<Record<PersonAct, 'badges' | 'records' | 'logins'>> = {
  NEW_PIN: 'badges',
  NEW_BADGE: 'badges',
  PRINT_AGAIN: 'badges',
  GIVE_SIGN_IN: 'badges',
  SEND_AGAIN: 'logins',
  OPEN_AGAIN: 'badges',
  MAKE_RECORD: 'records',
  SET_SKILL: 'records',
  STAYS: 'records',
  CAME_BACK: 'records',
  CLOSE_OFFICE: 'logins',
}

/** Needs that the chips of "Signs in with" already say; the others get their own line. */
export const SAID_BY_CHIPS: readonly PersonNeed[] = ['PIN_LOCKED', 'BADGE', 'PIN', 'BADGE_OLD', 'NOT_YET_IN', 'INVITED', 'INVITE_OVER', 'SIGN_IN']

export const hrefs = (prefix: string) => ({
  record: (id: string) => `${prefix}/people/employees/${encodeURIComponent(id)}`,
  history: (id: string) => `${prefix}/people/employees/${encodeURIComponent(id)}?tab=activity`,
  worker: (id: string) => `${prefix}/admin/users/floor/${encodeURIComponent(id)}`,
  login: (id: string) => `${prefix}/admin/users/${encodeURIComponent(id)}`,
  team: (id: string) => `${prefix}/people/employees?view=teams&team=${encodeURIComponent(id)}`,
  register: `${prefix}/people/employees?rows=ALL`,
  teams: `${prefix}/people/employees?view=teams`,
  importList: `${prefix}/people/employees?import=1`,
  board: `${prefix}/production/board`,
  letter: `${prefix}/admin/privacy`,
})

/** The page's own address opens Everybody, also with its window asked for (`?add=1`, for one team too); a question of the register (a filter, a view, an import) still opens the register. */
const REGISTER_ASKS = ['tile', 'rows', 'q', 'view', 'line', 'team', 'new', 'import', 'f', 'f2', 'f3', 'open', 'cols', 'savedView', 'sort']
export const asksRegister = (params: { has(name: string): boolean } | null | undefined): boolean => params?.has('add') !== true && REGISTER_ASKS.some((name) => params?.has(name) === true)

export const nameIn = (row: { readonly name: string; readonly nameI18n: Readonly<Record<string, string>> }, locale: string): string => row.nameI18n[locale] ?? row.name

// ---- "Add people…" --------------------------------------------------------------------------------------------------------------------

export interface AddDraft {
  readonly place: 'floor' | 'office'
  readonly names: string
  readonly siteId: string
  readonly departmentId: string
  readonly teamId: string
  readonly floorRoleId: string
  readonly locale: string
  /** The office side: one person by mail. */
  readonly officeName: string
  readonly email: string
  readonly roleId: string
}

/** Another page's "Add somebody new…": this page with its window open, for one team when it is known. */
export const newPersonHref = (prefix: string, teamId: string | null = null): string => `${prefix}/people/employees?add=1${teamId ? `&team=${encodeURIComponent(teamId)}` : ''}`

/** `teamId`: the window was asked for from a team; the site is the team's then. */
export function newDraft(options: AddOptions, siteId: string | null, office: boolean, teamId: string | null = null): AddDraft {
  const ofTeam = teamId ? options.sites.find((one) => one.teams.some((team) => team.id === teamId)) : undefined
  const site = ofTeam ?? options.sites.find((one) => one.id === siteId) ?? options.sites[0] ?? null
  return {
    place: options.sites.length === 0 && office ? 'office' : 'floor',
    names: '',
    siteId: site?.id ?? '',
    departmentId: '',
    teamId: ofTeam ? teamId! : '',
    floorRoleId: options.floorRoles.find((role) => role.key === 'operator')?.id ?? options.floorRoles[0]?.id ?? '',
    // The language of the site, not of the office: the first one its tablets offer.
    locale: site?.languages[0] ?? 'en',
    officeName: '',
    email: '',
    roleId: '',
  }
}

export interface Known {
  readonly name: string
  readonly person: Person
}

export interface NamesRead {
  readonly names: readonly TypedName[]
  readonly good: readonly TypedName[]
  readonly bad: readonly TypedName[]
  /** Worked here before: their old row comes back, no second one is made. */
  readonly before: readonly Known[]
  /** A person of the same name works here now: said, never a stop (two people may have one name). */
  readonly here: readonly Known[]
}

/** The names typed, read against the people the page knows. A name that worked here before is not added a second time. */
export function readNames(text: string, people: readonly Person[], records: boolean): NamesRead {
  const names = typedNames(text)
  const bad = names.filter((one) => one.problem === 'LONG' || (one.problem === 'ONE_WORD' && records))
  const byName = new Map<string, Person[]>()
  for (const person of people) byName.set(nameKey(person.name), [...(byName.get(nameKey(person.name)) ?? []), person])
  const known = names.flatMap((one) => (byName.get(nameKey(one.name)) ?? []).map((person) => ({ name: one.name, person })))
  const before = known.filter((one) => one.person.state === 'LEFT' && one.person.may.comeBack)
  const left = new Set(before.map((one) => nameKey(one.name)))
  return { names, bad, good: names.filter((one) => !bad.includes(one) && !left.has(nameKey(one.name))), before, here: known.filter((one) => one.person.state !== 'LEFT' && one.person.state !== 'CLOSED') }
}

/** People whose badge must be printed: none, too old, or never used. The others keep the one in their pocket. */
export const badgeless = (people: readonly Person[]): Person[] => people.filter((person) => person.may.badge && (person.floor?.badge === null || person.floor?.everIn === false || person.needs.includes('BADGE_OLD')))

/** The paper speaks the worker's language where the house has it. */
export const paperLocale = (locale: string): FloorLocale => (locale === 'it' || locale === 'ur' ? locale : 'en')

/** The refusals this page has words for; any other is said in one plain sentence. */
export const REFUSALS = ['SIGNS', 'BADGE_UNUSED', 'LEFT', 'ALREADY_LEAVING', 'BEFORE_START', 'TOO_FAR', 'NOT_OPEN', 'PAST_LAST_DAY', 'SIGNED_IN', 'TOO_LATE', 'LEAVING', 'IN_USE', 'NOTHING', 'TOO_EARLY', 'AGENCY_END', 'MISTAKE', 'NOT_LEFT', 'HAS_SIGN_IN', 'SIGN_IN_OFF', 'TEAM_NOT_OPEN', 'DEPARTMENT_NOT_OPEN', 'SITE_ARCHIVED', 'MOVES_REFUSED', 'WORKER_LINKED', 'ACCOUNT_TAKEN'] as const

/** The people of one press of "Add people…", while the whole of it can still be taken back (a day). */
export interface AddedGroup {
  readonly at: string
  readonly people: readonly Person[]
}
export function addedGroups(people: readonly Person[]): readonly AddedGroup[] {
  const groups = new Map<string, Person[]>()
  for (const person of people) if (person.addedAt) groups.set(person.addedAt, [...(groups.get(person.addedAt) ?? []), person])
  return [...groups].map(([at, group]) => ({ at, people: group })).sort((a, b) => b.at.localeCompare(a.at))
}
/** Who signed in already is no mistake any more: they stay when the others go. */
export const staysAdded = (person: Person): boolean => person.floor?.everIn === true

/** What the server said no to, as a key of the page's words. */
export function problemOf(error: unknown): string {
  if (!isApiError(error)) return 'problem.internal'
  for (const issue of error.issues) {
    const path = Array.isArray(issue.path) ? issue.path.join('/') : String(issue.path ?? '')
    const code = /^refusal\/(\w+)$/.exec(path)?.[1]
    if (code && (REFUSALS as readonly string[]).includes(code)) return `refusal.${code}`
    if (path.endsWith('onlyOwnerGivesPrices')) return 'problem.ownerPrices'
    if (path.endsWith('ownerOnly')) return 'problem.ownerOnly'
    if (path.endsWith('onlyOwnerSeesMoney')) return 'problem.ownerMoney'
    if (path.endsWith('accountOutOfReach')) return 'problem.outOfReach'
    if (path.endsWith(MONEY_REACHES_FURTHER.code)) return 'problem.moneyFurther'
  }
  switch (error.kind) {
    case 'forbidden':
      return 'problem.forbidden'
    case 'conflict':
      return 'problem.conflict'
    case 'invalid':
      return 'problem.invalid'
    case 'unavailable':
      return 'problem.unavailable'
    default:
      return 'problem.internal'
  }
}

/** "Print badges…" with these people of the staff register ticked (an address holds 100 of them). */
export const printBadgesHref = (prefix: string, employeeIds: readonly string[]): string => `${prefix}/people/employees?print=${employeeIds.slice(0, 100).map(encodeURIComponent).join(',')}`
