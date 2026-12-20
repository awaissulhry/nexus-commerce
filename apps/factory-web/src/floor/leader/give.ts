import { SKILL_HOLD_CODE } from '@nexus/factory-domain/people/skills/qualification'
import { BASKET_OTHER_TEAM, PERSON_OTHER_TEAM } from '@nexus/factory-domain/production/dispatch/hand'
import { TAKE_OVER_RUNNING } from '@nexus/factory-domain/production/terminal/rules'
import { handPeopleOf } from '../../lib/team-hand/model'
import { SKILL_WARN } from '../../lib/team-hand/requests'
import type { OverrideWarning } from '../../lib/window-shell/override'
import type { BasketPicture, BasketTeam, TeamPerson } from '../basket/api'
import { anywayWarningsOf, knownWords } from '../tasks/shared/anyway'
import type { TaskProblem } from '../tasks/shared/task-api'
import { groupTitleOf, holdersOf, rowLookOf } from './model'
import type { GivePerson } from './view/GiveWindowView'
import type { RowLook } from './view/parts'

/**
 * owb-fl6 step 3 — Give to… without a screen: the people of the team with what each has (only where the site names workers: server B's
 * fl4), the team's baskets a person does not have, and the Undo of a give (back to who held it). S5 N25 (owner round 2026-12-17): the
 * people as the shared part reads them (lib/team-hand: working on · given today · free · not signed in), and the orders with a basket to
 * give (Give a whole order…).
 */

/** The label of a person: the name, or "Person n" (`words` builds it). */
export const personLabel = (person: TeamPerson, index: number, words: (n: number) => string): string => person.name ?? words(index + 1)

/** A person has this basket now: works on it, or was given it today. */
const hasBasket = (person: TeamPerson, code: string): boolean => person.holds?.code === code || (person.working ?? []).includes(code) || (person.given ?? []).includes(code)

/**
 * The people a basket (its code; null: a whole order) may be given to: only where the site names workers (at a station site the key is a
 * placeholder and the server refuses a give: SITE_NAMES_NO_WORKERS). Each with what he or she has now, by the baskets' NAMES (the short
 * chip leaves the person's name its room on a phone); `current`: has this basket already.
 */
export function givePeopleOf(team: BasketTeam, code: string | null, meKey: string | null): GivePerson[] {
  return handPeopleOf(team, meKey).map((row) => {
    const person = team.people.find((one) => one.key === row.key)
    return { ...row, current: code !== null && person !== undefined && hasBasket(person, code) }
  })
}

/** The site names no workers: Give to… and Who has what are not used here (the words say so). */
export const namesNoWorkers = (team: Pick<BasketTeam, 'people'>): boolean => team.people.length > 0 && team.people.every((person) => person.name === null)

/** The team's baskets (every order) a person does not have now, in the leader home's order, as basket cards (who has each, where named). */
export function giveBasketsOf(team: BasketTeam, personKey: string, locale = 'en'): RowLook[] {
  const person = team.people.find((one) => one.key === personKey)
  const holders = holdersOf(team)
  return team.orders
    .flatMap((order) => order.baskets)
    .filter((row) => !person || !hasBasket(person, row.code))
    .map((row) => rowLookOf(row, locale, holders.get(row.bundleId) ?? null))
}

/** S5 N25: an order of "Give a whole order…": its head's words and how many of its baskets the person does not have yet. */
export interface GiveOrder {
  readonly salesOrderId: string
  readonly title: string
  readonly number: string | null
  readonly picture: BasketPicture | null
  readonly baskets: number
}

/** The orders with a basket this person does not have, in the leader home's order. */
export function giveOrdersOf(team: BasketTeam, personKey: string): GiveOrder[] {
  const person = team.people.find((one) => one.key === personKey)
  return team.orders.flatMap((order) => {
    const open = order.baskets.filter((row) => !person || !hasBasket(person, row.code)).length
    return order.salesOrderId && open > 0 ? [{ salesOrderId: order.salesOrderId, title: groupTitleOf(order), number: order.number ?? null, picture: order.picture, baskets: open }] : []
  })
}

/** Who works on a basket now (a give takes it over from them); null: nobody. */
export function holderOf(team: BasketTeam, bundleId: string): TeamPerson | null {
  return team.people.find((person) => person.holds?.bundleId === bundleId) ?? null
}

/**
 * Video build PR-11 — the skills rule "warn" (409 `refusal/OVERRIDE_REASON_NEEDED`, alone): the same window as the hold, in the hold's words
 * (the person lacks a skill for this step either way); its reason goes as the API's `overrideReason` (lib/team-hand/requests SKILL_WARN).
 * Before, it was said as a refusal with no way on. With another refusal beside it, it stays the refusal.
 */
const skillWarnAlone = (problem: TaskProblem): boolean => problem.kind === 'refused' && problem.code === SKILL_WARN && (problem.others?.length ?? 0) === 0

/**
 * The warnings a give may be passed with, each in the floor's words (`anyway.<CODE>`): owr-s5-ov-c4-web (BLOCKS.md C45) the person lacks a
 * skill; S5 N25: someone works on the basket now ("Pause for ‹name› and give"), the basket or the person is another team's; PR-11: the skills
 * rule "warn" (SKILL_WARN). null: no window (an authorisation, a restricted order of another team, any other refusal: said in words).
 */
export const GIVE_WARNINGS: readonly string[] = [SKILL_HOLD_CODE, TAKE_OVER_RUNNING, BASKET_OTHER_TEAM, PERSON_OTHER_TEAM]
export const giveWarningsOf = (problem: TaskProblem, say: (key: string) => string): OverrideWarning[] | null =>
  skillWarnAlone(problem) ? [{ code: SKILL_WARN, words: giveWarningWords(SKILL_WARN, say) }] : anywayWarningsOf(problem, knownWords(GIVE_WARNINGS, say))

/** A give's warning in the floor's words (`anyway.<CODE>`); the skills rule "warn" says the hold's: the person lacks a skill either way. */
export const giveWarningWords = (code: string, say: (key: string) => string): string => say(`anyway.${code === SKILL_WARN ? SKILL_HOLD_CODE : code}`)

/**
 * Video build PR-12 — what an Undo that gives back (a take back's Undo, a give over a give's) may ask "Do it anyway" for: a give's warnings
 * (the person lacks the skill — rule "hold" or "warn" —, another team's basket or person), past the codes it was passed with. Never a
 * person who started on the basket since (TAKE_OVER_RUNNING): an Undo never pauses them (GiveWindow), it stays the refusal. null: no window.
 */
export function undoAsksOf(problem: TaskProblem, passed: readonly string[]): string[] | null {
  const warnings = giveWarningsOf(problem, (key) => key)
  if (!warnings || warnings.some((warning) => warning.code === TAKE_OVER_RUNNING)) return null
  const codes = newWarningsOf(warnings, passed).map((warning) => warning.code)
  return codes.length > 0 ? codes : null
}

/**
 * S5 N25 (C-hand-acts): a whole order asks its warnings one step at a time — what a refusal asks NOW, past the codes passed already; an
 * empty list: nothing new is asked (a refusal is said, the window never asks the same twice).
 */
export const newWarningsOf = (warnings: readonly OverrideWarning[], passed: readonly string[]): OverrideWarning[] => warnings.filter((warning) => !passed.includes(warning.code))
