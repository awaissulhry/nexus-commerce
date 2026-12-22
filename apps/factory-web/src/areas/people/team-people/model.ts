import { isApiError } from '../../../lib/api/errors'
import type { Person } from '../everybody/api'
import type { PickedPerson } from './api'

/** "New team" and "Who comes into this team?": what the window knows of the people who exist, and what it sends. */

export const NS = 'team-people'

export interface Choice {
  readonly key: string
  readonly name: string
  readonly person: Person
  /** Why this person cannot come now, as a key of the page's words; null: they can. */
  readonly held: 'noRecord' | 'otherSite' | null
  /** The team they are in now; they leave it when they come. */
  readonly now: { readonly id: string; readonly name: string; readonly leads: boolean } | null
}

/**
 * The people who can be put into a team: everybody of the site who works on the floor or stands in the register, who has no team first. Who
 * is in this team already is left out. A floor worker without a staff record gets one in the same press where the reader keeps records; for
 * anybody else the person is shown with the reason, so nobody makes them a second time.
 */
export function choicesOf(people: readonly Person[], options: { readonly teamId: string | null; readonly keepsRecords: boolean }): Choice[] {
  return people
    .filter((person) => person.state !== 'LEFT' && person.state !== 'CLOSED' && (person.employeeId !== null || person.floor !== null) && (options.teamId === null || person.team?.id !== options.teamId))
    .map((person) => ({
      key: person.key,
      name: person.name,
      person,
      held: person.employeeId === null ? (options.keepsRecords ? null : ('noRecord' as const)) : person.may.team ? null : ('otherSite' as const),
      now: person.team ? { ...person.team, leads: person.isLead } : null,
    }))
    .sort((a, b) => Number(a.now !== null) - Number(b.now !== null) || a.name.localeCompare(b.name))
}

export const shownChoices = (choices: readonly Choice[], query: string): Choice[] => {
  const words = query.trim().toLowerCase()
  return words === '' ? [...choices] : choices.filter((choice) => choice.name.toLowerCase().includes(words))
}

export const picksOf = (choices: readonly Choice[], chosen: readonly string[], leader: string | null): PickedPerson[] =>
  choices
    .filter((choice) => chosen.includes(choice.key))
    .map((choice) => ({ ...(choice.person.employeeId ? { employeeId: choice.person.employeeId } : { workerId: choice.person.floor!.workerId }), ...(choice.key === leader ? { leads: true as const } : {}) }))

export interface TeamPeopleModel {
  /** null: a new team. */
  readonly team: { readonly id: string; readonly name: string; readonly leader: string | null } | null
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  readonly siteId: string
  readonly name: string
  readonly query: string
  /** null: the people are being read. */
  readonly choices: readonly Choice[] | null
  readonly chosen: readonly string[]
  readonly leader: string | null
  readonly busy: boolean
  readonly problem: { readonly key: string; readonly words: string | null } | null
}

export type TeamPeopleChange = Partial<Pick<TeamPeopleModel, 'siteId' | 'name' | 'query' | 'chosen' | 'leader'>>

/** Why the press waits, as a key of the page's words. */
export const heldOf = (model: TeamPeopleModel): string | null => {
  if (model.busy) return 'busy'
  if (!model.team && model.siteId === '') return 'held.site'
  if (!model.team && model.name.trim() === '') return 'held.name'
  if (model.team && model.chosen.length === 0) return 'held.people'
  return null
}

/** Pressed once: chosen. Pressed again: not chosen, and no leader any more. */
export const toggled = (model: Pick<TeamPeopleModel, 'chosen' | 'leader'>, key: string): Pick<TeamPeopleModel, 'chosen' | 'leader'> =>
  model.chosen.includes(key) ? { chosen: model.chosen.filter((one) => one !== key), leader: model.leader === key ? null : model.leader } : { chosen: [...model.chosen, key], leader: model.leader }

/** What the server said no to: its own words name the person or the team, so they are shown. */
export function problemOf(error: unknown): { readonly key: string; readonly words: string | null } {
  if (!isApiError(error)) return { key: 'problem.internal', words: null }
  const codes = error.issues.map((issue) => /^refusal\/(\w+)$/.exec(Array.isArray(issue.path) ? issue.path.join('/') : String(issue.path ?? ''))?.[1])
  if (codes.includes('NAME_TAKEN')) return { key: 'problem.nameTaken', words: null }
  if (codes.includes('NO_RECORD')) return { key: 'problem.noRecord', words: error.message }
  if (codes.includes('MOVES_REFUSED')) return { key: 'problem.moves', words: null }
  if (error.kind === 'forbidden') return { key: 'problem.forbidden', words: null }
  if (error.kind === 'network' || error.kind === 'unavailable') return { key: 'problem.offline', words: null }
  return { key: 'problem.internal', words: null }
}
