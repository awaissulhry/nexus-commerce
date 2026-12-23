import type { BusinessDate } from '../../core/time'
import type { Late } from '../late'
import type { FirstStep } from '../one-first/rules'

/**
 * Production › Now: one row for one order (or a piece of work with no order, or a call that names none), with the ONE reason it waits for and
 * the ONE next act. Pure: apps/factory-api modules/production/now reads the facts, the web says the words.
 *
 *   the reason   the first that is true, in this order: somebody on the floor asks (the work has stopped) · the ONE piece made first has its
 *                answer, or waits for it (../one-first/rules) · it is not started · a
 *                part of it has no work though the rest was started (never hidden behind a rest that is ready) · every basket is ready · everything left is on hold · the floor says it will be late · no team has it · baskets nobody has, where
 *                this reader gives them to people · its day is over · baskets nobody has, which its team's leader gives out (nothing to do
 *                here) · somebody works on it · it is given to somebody · it waits
 *   the group    DO: a person in the office has something to do now; WELL: nothing to do here
 *   the order    late first (the most days first), then what has stopped (the longest first), then by the promised day; on hold last
 *   the filters  what a press on a chip or a department keeps (an order may answer to several)
 *
 * "Late" is the factory's one meaning (../late.ts), never decided here. Nothing here counts a person's work.
 */

export const NOW_REASONS = ['CALL', 'FIRST_YES', 'FIRST_CHANGE', 'FIRST_WAITS', 'TO_START', 'PART_LEFT', 'READY', 'HOLD', 'FLOOR_SAYS', 'NO_TEAM', 'NOBODY', 'DAY_OVER', 'WORKING', 'GIVEN', 'WAITS'] as const
export type NowReason = (typeof NOW_REASONS)[number]

/** The one button of a row: what is done about its reason. */
export const NOW_ACTS = ['ANSWER', 'REST', 'FIRST', 'START', 'START_REST', 'SHIP', 'LET_GO', 'LATE', 'TEAM', 'GIVE', 'LOOK'] as const
export type NowAct = (typeof NOW_ACTS)[number]

export const NOW_GROUPS = ['DO', 'WELL'] as const
export type NowGroup = (typeof NOW_GROUPS)[number]

/** The chips over the list. */
export const NOW_FILTERS = ['LATE', 'ASKS', 'NOBODY', 'HOLD', 'START', 'READY'] as const
export type NowFilter = (typeof NOW_FILTERS)[number]

const ACT_OF: Readonly<Record<NowReason, NowAct>> = Object.freeze({
  CALL: 'ANSWER',
  FIRST_YES: 'REST',
  FIRST_CHANGE: 'FIRST',
  FIRST_WAITS: 'FIRST',
  TO_START: 'START',
  PART_LEFT: 'START_REST',
  READY: 'SHIP',
  HOLD: 'LET_GO',
  FLOOR_SAYS: 'LATE',
  NO_TEAM: 'TEAM',
  NOBODY: 'GIVE',
  DAY_OVER: 'LATE',
  WORKING: 'LOOK',
  GIVEN: 'LOOK',
  WAITS: 'LOOK',
})

const NOTHING_TO_DO: readonly NowReason[] = ['READY', 'WORKING', 'GIVEN', 'WAITS']

/** One basket as the row reads it. */
export interface NowBasket {
  readonly bundleId: string
  /** The department it stands at (null: Ready to ship, or a step of no department). */
  readonly departmentId: string | null
  readonly ready: boolean
  readonly state: 'WAITING' | 'WORKING' | 'PAUSED'
  /** It is given to somebody today. */
  readonly given: boolean
  /** Its work order, or the basket itself, is on hold. */
  readonly held: boolean
  /** When it came to its step (ISO); null: it has stood there since it was printed. */
  readonly since: string | null
}

export interface NowFacts {
  /** When each open call about it was sent (ISO). */
  readonly calls: readonly string[]
  /** The most days of the floor's "will be late" that nobody answered; null: none stands. */
  readonly floorDays: number | null
  readonly late: Late | null
  /** Where the one piece that is made first stands (../one-first/rules firstStepOf); null: none, or the rest is started. */
  readonly first?: FirstStep | null | undefined
  /** It was printed, or work on it was released. */
  readonly started: boolean
  /** Its pieces that have no work though the others were started, and that can start now. */
  readonly leftToStart: number
  /** Teams take orders at its site, and none has this one. */
  readonly noTeam: boolean
  /** A basket may be given to a person at its site (its floor records name workers). */
  readonly givesToPeople: boolean
  /** The office may see the names there, so this reader can give a basket to a person; else only the team leader does. */
  readonly officeGives: boolean
  readonly baskets: readonly NowBasket[]
}

/** Whether nobody has a basket: it waits at a step, given to nobody today, and nothing holds it. */
export const nobodyHas = (basket: NowBasket): boolean => !basket.ready && !basket.held && !basket.given && basket.state === 'WAITING'

export interface NowRead {
  readonly reason: NowReason
  readonly act: NowAct
  readonly group: NowGroup
  readonly filters: readonly NowFilter[]
  /** The baskets the reason is about (NOBODY, HOLD, WORKING, GIVEN, READY), by id: the first ones a press ticks. */
  readonly about: readonly string[]
}

/** What a row says, and what is done about it (see the file's head). */
export function nowRowOf(facts: NowFacts): NowRead {
  const open = facts.baskets.filter((basket) => !basket.ready)
  const ready = facts.baskets.filter((basket) => basket.ready)
  const held = open.filter((basket) => basket.held)
  const nobody = facts.givesToPeople ? open.filter(nobodyHas) : []
  const working = open.filter((basket) => basket.state !== 'WAITING')
  const given = open.filter((basket) => basket.given)
  const allReady = facts.baskets.length > 0 && open.length === 0

  const reasonOf = (): NowReason => {
    if (facts.calls.length > 0) return 'CALL'
    if (facts.first === 'YES') return 'FIRST_YES'
    if (facts.first === 'CHANGE') return 'FIRST_CHANGE'
    if (facts.first === 'WAITS') return 'FIRST_WAITS'
    if (!facts.started) return 'TO_START'
    const stopped = open.length > 0 && held.length === open.length
    if (facts.leftToStart > 0 && !stopped) return 'PART_LEFT'
    if (allReady) return 'READY'
    if (stopped) return 'HOLD'
    if (facts.floorDays !== null) return 'FLOOR_SAYS'
    if (facts.noTeam) return 'NO_TEAM'
    if (nobody.length > 0 && facts.officeGives) return 'NOBODY'
    if (facts.late?.why === 'DAY_OVER') return 'DAY_OVER'
    if (nobody.length > 0) return 'NOBODY'
    if (working.length > 0) return 'WORKING'
    return given.length > 0 ? 'GIVEN' : 'WAITS'
  }
  const reason = reasonOf()
  /** The order has its team, and only its leader gives the baskets out: the office has done its part. */
  const leaders = reason === 'NOBODY' && !facts.officeGives
  const filters: NowFilter[] = []
  if (facts.late !== null) filters.push('LATE')
  if (facts.calls.length > 0 || facts.floorDays !== null) filters.push('ASKS')
  if (facts.started && !allReady && (nobody.length > 0 || facts.noTeam)) filters.push('NOBODY')
  if (held.length > 0) filters.push('HOLD')
  if (!facts.started || facts.first === 'YES' || facts.leftToStart > 0) filters.push('START')
  // The one piece made first is no order that is ready: its other pieces are not started.
  if (allReady && !facts.first) filters.push('READY')
  const about: Readonly<Partial<Record<NowReason, readonly NowBasket[]>>> = { NOBODY: nobody, NO_TEAM: open, HOLD: held, WORKING: working, GIVEN: given, READY: ready }
  return {
    reason,
    act: leaders ? 'LOOK' : ACT_OF[reason],
    group: leaders || NOTHING_TO_DO.includes(reason) ? 'WELL' : 'DO',
    filters,
    about: (about[reason] ?? open).map((basket) => basket.bundleId),
  }
}

/** What the list sorts a row by. */
export interface NowPlace {
  readonly key: string
  readonly read: Pick<NowRead, 'reason' | 'group'>
  readonly late: Late | null
  /** When its oldest open call was sent (ISO). */
  readonly calledAt: string | null
  readonly due: BusinessDate | null
}

/** Late, stopped, by day, on hold (see the file's head). */
function rankOf(row: NowPlace): number {
  if (row.read.group === 'WELL') return 4
  if (row.read.reason === 'HOLD') return 3
  if (row.late?.why === 'DAY_OVER') return 0
  return row.read.reason === 'CALL' ? 1 : 2
}

const LAST_DAY = '9999-12-31'

export function compareNow(a: NowPlace, b: NowPlace): number {
  const [rankA, rankB] = [rankOf(a), rankOf(b)]
  if (rankA !== rankB) return rankA - rankB
  if (rankA === 0 && a.late && b.late && a.late.days !== b.late.days) return b.late.days - a.late.days
  if (rankA === 1 && a.calledAt !== b.calledAt) return (a.calledAt ?? '') < (b.calledAt ?? '') ? -1 : 1
  const [dueA, dueB] = [a.due ?? LAST_DAY, b.due ?? LAST_DAY]
  if (dueA !== dueB) return dueA < dueB ? -1 : 1
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

// ---- a department over the list ---------------------------------------------------------------------------------------------------

export interface NowDepartment {
  readonly id: string
  /** The baskets that stand there now. */
  readonly baskets: number
  /** Of them, the ones nobody has (0 where the site gives no basket to a person). */
  readonly nobody: number
}

/** How many baskets stand at each department, and how many of them nobody has. */
export function nowDepartments(baskets: readonly (NowBasket & { readonly givesToPeople: boolean })[]): Map<string, NowDepartment> {
  const out = new Map<string, NowDepartment>()
  for (const basket of baskets) {
    if (basket.ready || basket.departmentId === null) continue
    const seen = out.get(basket.departmentId) ?? { id: basket.departmentId, baskets: 0, nobody: 0 }
    out.set(basket.departmentId, { ...seen, baskets: seen.baskets + 1, nobody: seen.nobody + (basket.givesToPeople && nobodyHas(basket) ? 1 : 0) })
  }
  return out
}
