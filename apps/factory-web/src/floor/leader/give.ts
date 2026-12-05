import { SKILL_HOLD_CODE } from '@nexus/factory-domain/people/skills/qualification'
import type { DepartmentTone } from '../../lib/department/model'
import type { OverrideWarning } from '../../lib/window-shell/override'
import type { BasketTeam, TeamPerson } from '../basket/api'
import { basketNameOf } from '../basket/model'
import { anywayWarningsOf, knownWords } from '../tasks/shared/anyway'
import type { TaskProblem } from '../tasks/shared/task-api'
import { deptOfBasket, holdersOf, rowLookOf } from './model'
import type { GivePerson } from './view/GiveWindowView'
import type { RowLook } from './view/parts'

/**
 * owb-fl6 step 3 — Give to… without a screen: the people of the team with what each holds (only where the site names workers: server B's
 * fl4), the team's baskets a person does not hold, and the Undo of a give (back to who held it).
 */

/** The label of a person: the name, or "Person n" (`words` builds it). */
export const personLabel = (person: TeamPerson, index: number, words: (n: number) => string): string => person.name ?? words(index + 1)

/**
 * The people a basket may be given to: only where the site names workers (`name` set; at a station site the key is a placeholder and the
 * server refuses a give: SITE_NAMES_NO_WORKERS). Each with what he or she holds. owr-s5-19 step 2 (look row W-97 (1); P/fsteps.js
 * ftoModal `bdiN(x.id)` "B-0405"): the held basket by its NAME (basket/model basketNameOf), never its card code — the short chip
 * leaves the person's name its room on a phone.
 */
export function givePeopleOf(team: BasketTeam, bundleId: string, words: (n: number) => string): GivePerson[] {
  return team.people.flatMap((person, index) => (person.name === null ? [] : [{ key: person.key, label: personLabel(person, index, words), holds: person.holds ? basketNameOf(person.holds.code) : null, current: person.holds?.bundleId === bundleId, elsewhere: person.elsewhere === true }]))
}

/** The tone of the basket a person holds (its department's; slate: none known), for the chip that names it (P/fsteps.js ftoModal). */
export function holdsToneOf(team: BasketTeam, personKey: string, locale: string): DepartmentTone {
  const holds = team.people.find((person) => person.key === personKey)?.holds
  return (holds ? deptOfBasket(team, holds.bundleId, locale)?.tone : null) ?? 'slate'
}

/** The site names no workers: Give to… and Who has what are not used here (the words say so). */
export const namesNoWorkers = (team: Pick<BasketTeam, 'people'>): boolean => team.people.length > 0 && team.people.every((person) => person.name === null)

/** The team's baskets (every order) a person does not hold now, in the leader home's order, as basket cards (who holds each, where named). */
export function giveBasketsOf(team: BasketTeam, personKey: string, locale = 'en'): RowLook[] {
  const holds = team.people.find((person) => person.key === personKey)?.holds?.bundleId ?? null
  const holders = holdersOf(team)
  return team.orders.flatMap((order) => order.baskets).filter((row) => row.bundleId !== holds).map((row) => rowLookOf(row, locale, holders.get(row.bundleId) ?? null))
}

/** Who held a basket before a give (the Undo gives it back to them); null: nobody. */
export function holderOf(team: BasketTeam, bundleId: string): TeamPerson | null {
  return team.people.find((person) => person.holds?.bundleId === bundleId) ?? null
}

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C45; P/fsteps.js:149-151 ftoModal, P/fplus.js:168 fgive): a give
 * refused because the person lacks a skill (the override kit's NOT_QUALIFIED: a hold of a skill alone, production.dispatch.manage may pass
 * it) — its line in the floor's words (`anyway.NOT_QUALIFIED`); null: no window (an authorisation, any other refusal: as before).
 */
export const giveWarningsOf = (problem: TaskProblem, say: (key: string) => string): OverrideWarning[] | null => anywayWarningsOf(problem, knownWords([SKILL_HOLD_CODE], say))
