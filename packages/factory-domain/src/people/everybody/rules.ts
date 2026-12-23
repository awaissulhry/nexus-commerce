import type { BusinessDate } from '../../core/time'

/**
 * People › Everybody: one row for one person, office or floor or both, with what is missing and the one act that repairs it. Pure: the
 * API (apps/factory-api modules/people/everybody) reads the facts and says what the reader may do; the page draws them.
 *
 *   state   one word for the row, the strongest first: left, leaves, starts, then how the sign-in stands
 *   needs   what is missing, the most urgent first; the row's button is the act of the first one the reader may do
 *
 * Nothing here is a figure about a person's work, and "last time in" is no rule of this file: the API gives it only where the site may
 * show names of its workers.
 */

export const PERSON_STATES = ['LEFT', 'LEAVES', 'STARTS', 'PAUSED', 'CLOSED', 'NO_SIGN_IN', 'INVITE_OVER', 'INVITED', 'NOT_YET_IN', 'WORKS'] as const
export type PersonState = (typeof PERSON_STATES)[number]

export const PERSON_NEEDS = [
  /** They left, or their last day has passed, and the office sign-in still works: it stays open until somebody closes it. */
  'OFFICE_OPEN',
  /** Too many wrong PINs: it opens by itself after some minutes; a forgotten one needs a new PIN. */
  'PIN_LOCKED',
  /** A worker without a badge. */
  'BADGE',
  /** Signs with the PIN and has none: the badge chooses none for them, the office tells one. */
  'PIN',
  /** A badge nobody used in time: it chooses no PIN any more (auth/floor/first-pin). */
  'BADGE_OLD',
  /** The link of the invitation ran out. */
  'INVITE_OVER',
  /** Invited, not in yet. */
  'INVITED',
  /** Has a badge, never signed in. */
  'NOT_YET_IN',
  /** In the register, no way to sign in anywhere. */
  'SIGN_IN',
  /** On the floor, no staff record: two rows for one person, or one half of a person. */
  'RECORD',
  /** On the floor, no department they can work in. */
  'SKILL',
] as const
export type PersonNeed = (typeof PERSON_NEEDS)[number]

export const PERSON_ACTS = ['NEW_PIN', 'NEW_BADGE', 'PRINT_AGAIN', 'SEND_AGAIN', 'GIVE_SIGN_IN', 'MAKE_RECORD', 'SET_SKILL', 'STAYS', 'CAME_BACK', 'OPEN_AGAIN', 'CLOSE_OFFICE'] as const
export type PersonAct = (typeof PERSON_ACTS)[number]

/** The floor sign-in of a person, as the rules read it. */
export interface FloorFacts {
  readonly active: boolean
  readonly hasBadge: boolean
  readonly hasPin: boolean
  /** The office gave a PIN that the worker has not changed yet. */
  readonly pinMustChange: boolean
  readonly locked: boolean
  /** The badge may still choose the first PIN. */
  readonly choosesPin: boolean
  /** A role of theirs signs with the PIN: the office tells one, the badge alone chooses none. */
  readonly signs: boolean
  readonly everIn: boolean
}

export interface OfficeFacts {
  readonly status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'
  readonly invitationOpen: boolean
}

export interface PersonFacts {
  readonly today: BusinessDate
  /** The staff record; null: none (a floor worker or an office login alone). */
  readonly record: { readonly status: 'ACTIVE' | 'LEFT'; readonly startDate: BusinessDate; readonly lastWorkingDay: BusinessDate | null; readonly departments: number } | null
  readonly floor: FloorFacts | null
  readonly office: OfficeFacts | null
}

const floorLive = (facts: PersonFacts): FloorFacts | null => (facts.floor?.active ? facts.floor : null)
const officeLive = (facts: PersonFacts): OfficeFacts | null => (facts.office && facts.office.status !== 'DEACTIVATED' ? facts.office : null)

/** The row's one word. */
export function stateOf(facts: PersonFacts): PersonState {
  const { record, today } = facts
  if (record?.status === 'LEFT') return 'LEFT'
  if (record && record.lastWorkingDay !== null) return 'LEAVES'
  if (record && record.startDate > today) return 'STARTS'
  const floor = floorLive(facts)
  const office = officeLive(facts)
  if (!floor && !office) {
    if (!facts.floor && !facts.office) return 'NO_SIGN_IN'
    return facts.office ? 'CLOSED' : 'PAUSED'
  }
  // One way in that works is enough: the other one stands under "needs".
  if ((floor && floor.everIn && (floor.hasPin || floor.choosesPin)) || office?.status === 'ACTIVE') return 'WORKS'
  if (office?.status === 'SUSPENDED' && !floor) return 'PAUSED'
  if (office?.status === 'INVITED' && !floor) return office.invitationOpen ? 'INVITED' : 'INVITE_OVER'
  return 'NOT_YET_IN'
}

/** Their work here is over: they left, or the last day has passed and the case is not closed yet. */
export const isOver = (record: PersonFacts['record'], today: BusinessDate): boolean => record !== null && (record.status === 'LEFT' || (record.lastWorkingDay !== null && record.lastWorkingDay < today))

/** What is missing, the most urgent first. Of a person who left only one thing can be: an office sign-in nobody closed. */
export function needsOf(facts: PersonFacts): PersonNeed[] {
  const office = officeLive(facts)
  const open: PersonNeed[] = office && isOver(facts.record, facts.today) ? ['OFFICE_OPEN'] : []
  if (facts.record?.status === 'LEFT') return open
  const needs = new Set<PersonNeed>(open)
  const floor = floorLive(facts)
  if (floor) {
    if (floor.locked) needs.add('PIN_LOCKED')
    if (!floor.hasBadge) needs.add('BADGE')
    else if (!floor.hasPin && !floor.choosesPin) needs.add(floor.signs ? 'PIN' : 'BADGE_OLD')
    else if (!floor.everIn) needs.add('NOT_YET_IN')
    if (!facts.record) needs.add('RECORD')
    else if (facts.record.departments === 0) needs.add('SKILL')
  }
  if (office?.status === 'INVITED') needs.add(office.invitationOpen ? 'INVITED' : 'INVITE_OVER')
  if (facts.record && !facts.floor && !facts.office) needs.add('SIGN_IN')
  return PERSON_NEEDS.filter((need) => needs.has(need))
}

const ACT_OF: Readonly<Record<PersonNeed, PersonAct>> = {
  OFFICE_OPEN: 'CLOSE_OFFICE',
  PIN_LOCKED: 'NEW_PIN',
  BADGE: 'NEW_BADGE',
  PIN: 'NEW_PIN',
  BADGE_OLD: 'PRINT_AGAIN',
  INVITE_OVER: 'SEND_AGAIN',
  INVITED: 'SEND_AGAIN',
  NOT_YET_IN: 'PRINT_AGAIN',
  SIGN_IN: 'GIVE_SIGN_IN',
  RECORD: 'MAKE_RECORD',
  SKILL: 'SET_SKILL',
}

/** The row's own button: the act the state asks for, else the act of the first need the reader may repair; null: none. */
export function actOf(state: PersonState, needs: readonly PersonNeed[], may: (act: PersonAct) => boolean): PersonAct | null {
  // Before everything else: somebody who left can still sign in.
  if (needs.includes('OFFICE_OPEN') && may('CLOSE_OFFICE')) return 'CLOSE_OFFICE'
  const byState: Partial<Record<PersonState, PersonAct>> = { LEFT: 'CAME_BACK', LEAVES: 'STAYS', PAUSED: 'OPEN_AGAIN', CLOSED: 'OPEN_AGAIN' }
  const first = byState[state]
  if (first) return may(first) ? first : null
  for (const need of needs) if (may(ACT_OF[need])) return ACT_OF[need]
  return null
}

// ---- adding several people at once ----------------------------------------------------------------------------------------------------

export const ADD_PEOPLE_LIMIT = 100
/** "Undo" of adding people: for one day, and only while none of them ever signed in. */
export const ADDED_UNDO_HOURS = 24

export interface TypedName {
  readonly line: number
  readonly name: string
  readonly firstName: string
  readonly lastName: string
  /** ONE_WORD: a staff record has two names. LONG: more than the register keeps. TWICE: the same name stands above. */
  readonly problem: 'ONE_WORD' | 'LONG' | 'TWICE' | null
}

/** The same person by name, for a hint only: two people may have one name. */
export const nameKey = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** One name on each line, as typed or pasted from a list: numbers and dots in front go, empty lines too. */
export function typedNames(text: string): TypedName[] {
  const seen = new Set<string>()
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const name = raw
      .replace(/^\s*(?:\d+\s*[.)-]?|[-•*])\s+/u, '')
      .replace(/[\t;]+.*$/u, '')
      .replace(/\s+/gu, ' ')
      .trim()
    if (name === '') return []
    const words = name.split(' ')
    const firstName = words[0]!
    const lastName = words.slice(1).join(' ')
    const key = nameKey(name)
    const twice = seen.has(key)
    seen.add(key)
    const problem = lastName === '' ? ('ONE_WORD' as const) : firstName.length > 80 || lastName.length > 80 ? ('LONG' as const) : twice ? ('TWICE' as const) : null
    return [{ line: index + 1, name, firstName, lastName, problem }]
  })
}

export const ADDED_REFUSALS = ['SIGNED_IN', 'TOO_LATE', 'LEAVING', 'IN_USE'] as const
export type AddedRefusal = (typeof ADDED_REFUSALS)[number]

/** Why one added person cannot be taken back (null: they can). */
export function addedRefusal(facts: { readonly createdAt: Date; readonly everIn: boolean; readonly leaving: boolean; readonly used: boolean }, now: Date): AddedRefusal | null {
  if (facts.everIn) return 'SIGNED_IN'
  if (now.getTime() - facts.createdAt.getTime() > ADDED_UNDO_HOURS * 60 * 60_000) return 'TOO_LATE'
  if (facts.leaving) return 'LEAVING'
  return facts.used ? 'IN_USE' : null
}

// ---- coming back ----------------------------------------------------------------------------------------------------------------------

export const COME_BACK_REFUSALS = ['NOT_LEFT', 'MISTAKE', 'TOO_EARLY', 'TOO_FAR', 'AGENCY_END'] as const
export type ComeBackRefusal = (typeof COME_BACK_REFUSALS)[number]

/** Why a person cannot come back on their record from `firstDay` (null: they can). */
export function comeBackRefusal(facts: {
  readonly status: 'ACTIVE' | 'LEFT'
  readonly addedByMistake: boolean
  readonly lastDay: BusinessDate | null
  readonly firstDay: BusinessDate
  readonly latest: BusinessDate
  readonly agency: boolean
  readonly contractEnd: BusinessDate | null
}): ComeBackRefusal | null {
  if (facts.status !== 'LEFT') return 'NOT_LEFT'
  if (facts.addedByMistake) return 'MISTAKE'
  if (facts.lastDay !== null && facts.firstDay <= facts.lastDay) return 'TOO_EARLY'
  if (facts.firstDay > facts.latest) return 'TOO_FAR'
  if (facts.agency && (facts.contractEnd === null || facts.contractEnd < facts.firstDay)) return 'AGENCY_END'
  return null
}
