import type { DepartmentAnswer } from '../department/model'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "tap a person → one window"; the approved pictures floor-person and
 * office-person) — THE person window without a screen: what a person has now, and what may be done with each basket by hand, with no
 * scan. ONE part for the floor (the team leader's phone, floor/leader/person) and the office (Production › Teams): each draws its own
 * view over the same data, the same words (`messages/<locale>/hand-acts.json`) and the same acts (./requests.ts).
 *
 *   handPeopleOf   the team's people for "Who has what": the CODES each works on and was given today, free, not signed in today —
 *                  never a count of one person (Statuto art. 4), names only where the site names workers
 *   handPersonOf   one person: their baskets now (the one they work on first, then the given ones) with their give
 *   handActsOf     the four acts on a basket and why one is held: Start for · Done for · Give to another… · Take back
 *   takeBackRows   what "Take back all" sends: one take back per give (a whole-step give has no basket of its own: it goes whole)
 *   takeBackOf     the same for ONE basket: a whole-step give takes every basket of it along
 *   takenBackOf    what a take back took, for its Undo: the baskets the server names, or the whole step again
 *   HAND_REASONS   why someone does it for the person: the approved tiles and the server's reason codes
 *
 * Pure: the tests hold every rule. The server decides again (production/dispatch/hand, production/onbehalf/rules).
 */

// ---- what the window reads (GET /production/baskets/team names them; the office's read gives the same) ---------------------------

export interface HandPicture {
  readonly fileId: string
  readonly src: string
  readonly expiresAt?: string | null | undefined
}

/** Who a basket is given to today, and the give itself. */
export interface HandGivenTo {
  readonly name: string
  readonly mine: boolean
  readonly assignmentId: string
  readonly version: number
  readonly wholeStep: boolean
  /** When it was given (null or absent: not known) and the worker who gave it (null: the office). */
  readonly at?: string | null | undefined
  readonly by?: string | null | undefined
}

export interface HandRowRead {
  readonly bundleId: string
  readonly code: string
  readonly picture: HandPicture | null
  readonly label?: string | null | undefined
  readonly pieces?: number | null | undefined
  readonly step: { readonly operationId: string | null; readonly department: DepartmentAnswer | null }
  readonly state: 'WAITING' | 'WORKING' | 'PAUSED'
  readonly givenTo?: HandGivenTo | null | undefined
}

export interface HandPersonRead {
  readonly key: string
  readonly name: string | null
  readonly holds: { readonly bundleId: string; readonly code: string } | null
  readonly elsewhere?: boolean | undefined
  readonly working?: readonly string[] | undefined
  readonly given?: readonly string[] | undefined
  readonly signedIn?: boolean | null | undefined
  readonly signedInAt?: string | null | undefined
}

export interface HandTeamRead {
  readonly team: { readonly name: string } | null
  readonly orders: readonly { readonly salesOrderId: string | null; readonly baskets: readonly HandRowRead[] }[]
  readonly people: readonly HandPersonRead[]
}

// ---- Who has what ------------------------------------------------------------------------------------------------------------------

/** A basket's code in "Who has what": what the person does with it, and its basket. */
export interface HandCode {
  readonly code: string
  readonly paused: boolean
}

export interface HandPersonRow {
  readonly key: string
  /** The first name; the whole name when two people of the team share it. */
  readonly label: string
  readonly name: string
  readonly mine: boolean
  readonly working: readonly HandCode[]
  readonly given: readonly string[]
  /** Works a basket of another team now (never named). */
  readonly elsewhere: boolean
  /** Has nothing and is here. */
  readonly free: boolean
  /** Not signed in on a device today. */
  readonly away: boolean
}

const rowsOf = (team: HandTeamRead): HandRowRead[] => team.orders.flatMap((order) => order.baskets)

/** A person's short name: the first name, or the whole name when another person of the list has the same first name. */
export function handShortName(name: string, all: readonly (string | null)[]): string {
  const first = (words: string): string => words.trim().split(/\s+/)[0] ?? ''
  const mine = first(name)
  if (!mine) return name
  return all.filter((one) => one !== null && first(one) === mine).length > 1 ? name.trim() : mine
}

/** The codes a person works on (an older server: the one held) and was given today. */
const codesOf = (person: HandPersonRead): { readonly working: readonly string[]; readonly given: readonly string[] } => ({
  working: person.working && person.working.length > 0 ? person.working : person.holds ? [person.holds.code] : [],
  given: person.given ?? [],
})

/**
 * The people of the team in the read's order, the reader's own row last ("You"). A person the site does not name is left out: no act
 * reaches them (the server refuses: a site that records stations names nobody).
 */
export function handPeopleOf(team: HandTeamRead, meKey: string | null): HandPersonRow[] {
  const paused = new Set(rowsOf(team).filter((row) => row.state === 'PAUSED').map((row) => row.code))
  const names = team.people.map((person) => person.name)
  const people = team.people.flatMap((person): HandPersonRow[] => {
    if (person.name === null) return []
    const { working, given } = codesOf(person)
    const elsewhere = person.elsewhere === true
    const away = person.signedIn === false && working.length === 0 && !elsewhere
    const nothing = working.length === 0 && given.length === 0 && !elsewhere
    return [{ key: person.key, label: handShortName(person.name, names), name: person.name, mine: person.key === meKey, working: working.map((code) => ({ code, paused: paused.has(code) })), given, elsewhere, free: nothing && !away, away }]
  })
  return [...people.filter((person) => !person.mine), ...people.filter((person) => person.mine)]
}

// ---- one person --------------------------------------------------------------------------------------------------------------------

export interface HandGive {
  readonly assignmentId: string
  readonly version: number
  readonly wholeStep: boolean
  readonly at: string | null
  readonly by: string | null
}

export interface HandBasket {
  readonly bundleId: string
  readonly code: string
  readonly picture: HandPicture | null
  readonly label: string | null
  /** Its pieces; null: one garment. */
  readonly pieces: number | null
  readonly salesOrderId: string | null
  readonly operationId: string | null
  readonly department: DepartmentAnswer | null
  /** What the person does with it now: GIVEN — theirs, not started. */
  readonly state: 'WORKING' | 'PAUSED' | 'GIVEN'
  /** The give that made it theirs today; null: they took it themselves (nothing to take back). */
  readonly give: HandGive | null
}

export interface HandPerson {
  readonly key: string
  readonly label: string
  readonly name: string
  readonly mine: boolean
  readonly team: string | null
  readonly signedIn: boolean | null
  readonly signedInAt: string | null
  readonly elsewhere: boolean
  readonly baskets: readonly HandBasket[]
}

/** One person with their baskets now: the ones they work on, then the ones given to them. null: not in the team (any more). */
export function handPersonOf(team: HandTeamRead, key: string, meKey: string | null): HandPerson | null {
  const person = team.people.find((one) => one.key === key)
  if (!person || person.name === null) return null
  const name = person.name
  const { working, given } = codesOf(person)
  // The read names the person a basket is given to by name only: two people of one name leave it open whose give it is.
  const oneName = team.people.filter((one) => one.name === name).length === 1
  const basketOf = (code: string, theirs: boolean): HandBasket[] => {
    for (const order of team.orders) {
      const row = order.baskets.find((one) => one.code === code)
      if (!row) continue
      const give = row.givenTo && (theirs || (oneName && row.givenTo.name === name)) ? row.givenTo : null
      return [
        {
          bundleId: row.bundleId,
          code: row.code,
          picture: row.picture,
          label: row.label ?? null,
          pieces: row.pieces ?? null,
          salesOrderId: order.salesOrderId,
          operationId: row.step.operationId,
          department: row.step.department,
          state: theirs ? 'GIVEN' : row.state === 'PAUSED' ? 'PAUSED' : 'WORKING',
          give: give ? { assignmentId: give.assignmentId, version: give.version, wholeStep: give.wholeStep, at: give.at ?? null, by: give.by ?? null } : null,
        },
      ]
    }
    return []
  }
  return {
    key: person.key,
    label: handShortName(name, team.people.map((one) => one.name)),
    name,
    mine: person.key === meKey,
    team: team.team?.name ?? null,
    signedIn: person.signedIn ?? null,
    signedInAt: person.signedInAt ?? null,
    elsewhere: person.elsewhere === true,
    baskets: [...working.flatMap((code) => basketOf(code, false)), ...given.filter((code) => !working.includes(code)).flatMap((code) => basketOf(code, true))],
  }
}

// ---- the acts ----------------------------------------------------------------------------------------------------------------------

export const HAND_ACTS = ['start', 'done', 'give', 'takeBack'] as const
export type HandAct = (typeof HAND_ACTS)[number]

/**
 * Why an act is held (its words: hand-acts `held.<why>`): your own work is your own Start and Done (BEHALF_SELF); they work on it
 * already; they paused it (they go on with it themselves); it stands at no step of the floor; nobody gave it (they took it
 * themselves); giving and taking back need the network.
 */
export const HAND_HELD = ['self', 'running', 'paused', 'noStep', 'notGiven', 'offline'] as const
export type HandHeld = (typeof HAND_HELD)[number]

export function handActsOf(person: Pick<HandPerson, 'mine'>, basket: Pick<HandBasket, 'state' | 'operationId' | 'give'>, online: boolean): Readonly<Record<HandAct, HandHeld | null>> {
  const own = person.mine ? 'self' : basket.operationId === null ? 'noStep' : null
  return {
    start: own ?? (basket.state === 'WORKING' ? 'running' : basket.state === 'PAUSED' ? 'paused' : null),
    done: own,
    give: online ? null : 'offline',
    takeBack: !basket.give ? 'notGiven' : online ? null : 'offline',
  }
}

/** What "Take back all" takes back: each give once, with the baskets of it shown here (a whole-step give: whole, no basket named). */
export interface TakeBackRow {
  readonly assignmentId: string
  readonly version: number
  readonly bundleIds: readonly string[] | null
  /** A whole-step give: the step it is of (its baskets stand there); else null. */
  readonly wholeStep: string | null
  readonly baskets: readonly HandBasket[]
}

export function takeBackRows(baskets: readonly HandBasket[]): TakeBackRow[] {
  const rows = new Map<string, HandBasket[]>()
  for (const basket of baskets) if (basket.give) rows.set(basket.give.assignmentId, [...(rows.get(basket.give.assignmentId) ?? []), basket])
  return [...rows.values()].map((group) => {
    const give = group[0]!.give!
    return { assignmentId: give.assignmentId, version: give.version, bundleIds: give.wholeStep ? null : group.map((basket) => basket.bundleId), wholeStep: give.wholeStep ? group[0]!.operationId : null, baskets: group }
  })
}

/** Take back on ONE basket: its give — a whole-step give goes whole, so the person's other baskets of it go too. */
export const takeBackOf = (baskets: readonly HandBasket[], one: HandBasket): TakeBackRow[] =>
  takeBackRows(one.give?.wholeStep ? baskets.filter((basket) => basket.give?.assignmentId === one.give!.assignmentId) : [one])

/** What a take back took, as its Undo gives it back: baskets by name, and whole steps (the server names no basket of those). */
export interface TakenBack {
  readonly bundleIds: readonly string[]
  readonly wholeSteps: readonly string[]
}

/** `takenBack`: the server's answer. A whole-step give names no basket there: the whole step is given again, never a list of baskets. */
export const takenBackOf = (row: Pick<TakeBackRow, 'wholeStep'>, takenBack: readonly string[]): TakenBack => (row.wholeStep ? { bundleIds: [], wholeSteps: [row.wholeStep] } : { bundleIds: takenBack, wholeSteps: [] })

/** How many of the person's baskets were given to them (the words "Take back all 2": the baskets, shown only from two). */
export const takeBackCount = (baskets: readonly HandBasket[]): number => baskets.filter((basket) => basket.give !== null).length

// ---- why it is done for them -------------------------------------------------------------------------------------------------------

/** The approved tiles (picture floor-donefor) and the server's reason codes (factory-domain onbehalf/rules ON_BEHALF_REASON_CODES). */
export const HAND_REASONS = [
  { key: 'forgot', code: 'FORGOT_TO_SCAN' },
  { key: 'phone', code: 'TABLET_DOWN' },
  { key: 'away', code: 'CALLED_AWAY' },
  { key: 'other', code: 'OTHER' },
] as const
export type HandReasonKey = (typeof HAND_REASONS)[number]['key']

/** "Other…" needs a few words, as the server asks (3 to 200 characters). */
export const HAND_NOTE = Object.freeze({ min: 3, max: 200 })

export interface HandReason {
  readonly reasonCode: (typeof HAND_REASONS)[number]['code']
  readonly note?: string
}

/** The reason as the server takes it, or null while it is not whole. */
export function handReasonOf(key: HandReasonKey | null, note: string): HandReason | null {
  const reason = HAND_REASONS.find((one) => one.key === key)
  if (!reason) return null
  if (reason.code !== 'OTHER') return { reasonCode: reason.code }
  const words = note.trim().slice(0, HAND_NOTE.max)
  return words.length >= HAND_NOTE.min ? { reasonCode: reason.code, note: words } : null
}

/** The pieces a Done for may say: 1 to the basket's own (a garment: 1); − and + stop there. */
export const basketPieces = (basket: Pick<HandBasket, 'pieces'>): number => Math.max(1, basket.pieces ?? 1)
export const stepPieces = (good: number, step: -1 | 1, pieces: number): number => Math.min(pieces, Math.max(1, good + step))
