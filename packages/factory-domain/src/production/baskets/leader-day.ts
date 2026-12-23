import { plusDays } from '../../calendars/dates'
import type { BusinessDate } from '../../core/time'
import type { Late } from '../late'
import { compareWaiting, type WaitingBasket } from '../now/waiting'

/**
 * The team leader's day on the phone, pure (apps/factory-api production/baskets/leader-day.ts reads it, the leader's home draws it):
 *
 *   momentOf          which question the first screen answers: START (who is here, what do we make, who waits for work), MIDDLE (what may be
 *                     late), END (what goes to tomorrow, what the next leader must know). It follows the leader's own SHIFT, never the clock
 *                     on the wall: a site with two shifts has two mornings
 *   proposeTeamShares who gets which basket: the baskets in the order they are handed out (../now/waiting compareWaiting), each to somebody
 *                     who is here and can work in its department; among those one who is set up for the step, then the
 *                     one with the fewest baskets, then one who did this product there before. It proposes; the leader changes any row, and nothing is given before they press
 *   mayBeLate         a guess, said as one ("may"): the promised day is today or tomorrow and more steps are left than fit
 *
 * How many baskets a person has only ORDERS the proposal. It is never an answer and never shown: a list names people and baskets, and no
 * number of one person stands anywhere.
 */

// ---- the moment ------------------------------------------------------------------------------------------------------------------------

export const LEADER_MOMENTS = ['START', 'MIDDLE', 'END'] as const
export type LeaderMoment = (typeof LEADER_MOMENTS)[number]

export interface LeaderShift {
  readonly start: Date
  readonly end: Date
}

const HOUR = 3_600_000
export const LEADER_DAY = Object.freeze({
  /** The first hours of a shift: work is shared out. */
  startMs: 2 * HOUR,
  /** The last hour of a shift: the work is handed over. */
  endMs: HOUR,
  /** Who comes this early works the shift that begins, not the one that ends. */
  earlyMs: HOUR,
  /** Who signs in up to this long after a start came for that shift. */
  arriveMs: 2 * HOUR,
  /** Still there after the shift: the evening's card stays this long. */
  afterMs: 3 * HOUR,
  /** The most baskets of one proposal: it stays one phone screen; the next press shares out the next ones. */
  shares: 6,
  /** Steps that fit into one shift, for the guess "may be late". */
  stepsOfShift: 3,
})

/**
 * The shift the leader is in. `came`: every sign-in of their day. One of them alone says little: a leader looks at their phone at home, hours
 * before the shift, or signs in anew just after it. So:
 *
 *   1. a shift they ARRIVED for (a sign-in from an hour before its start to two hours after it): the one that ended a while ago and they are
 *      still there, else the one that runs, else the one that begins soon
 *   2. none: the shift their first sign-in fell into, else the one that runs, begins soon or ended a while ago
 *
 * null: no shift near.
 */
export function shiftOf(shifts: readonly LeaderShift[], came: readonly Date[], now: Date): LeaderShift | null {
  const at = now.getTime()
  const sorted = [...shifts].sort((a, b) => a.start.getTime() - b.start.getTime())
  const ended = sorted.filter((shift) => shift.end.getTime() <= at && at < shift.end.getTime() + LEADER_DAY.afterMs).reverse()
  const runs = sorted.filter((shift) => shift.start.getTime() <= at && at < shift.end.getTime()).reverse()
  const soon = sorted.filter((shift) => at < shift.start.getTime() && shift.start.getTime() - LEADER_DAY.earlyMs <= at)
  const arrived = (shift: LeaderShift) => came.some((one) => shift.start.getTime() - LEADER_DAY.earlyMs <= one.getTime() && one.getTime() < shift.start.getTime() + LEADER_DAY.arriveMs)
  const theirs = [...ended, ...runs, ...soon].find(arrived)
  if (theirs) return theirs
  const first = [...came].sort((a, b) => a.getTime() - b.getTime())[0]
  const fellInto = first ? sorted.filter((shift) => shift.start.getTime() - LEADER_DAY.earlyMs <= first.getTime() && first.getTime() < shift.end.getTime()).at(-1) : undefined
  if (fellInto && at < fellInto.end.getTime() + LEADER_DAY.afterMs) return fellInto
  return runs[0] ?? soon[0] ?? ended[0] ?? null
}

/** Outside every shift the day is still to begin. A short shift keeps a middle: its start is never more than a third of it. */
export function momentOf(shift: LeaderShift | null, now: Date): LeaderMoment {
  if (!shift) return 'START'
  const length = shift.end.getTime() - shift.start.getTime()
  if (now.getTime() >= shift.end.getTime() - Math.min(LEADER_DAY.endMs, length / 3)) return 'END'
  return now.getTime() < shift.start.getTime() + Math.min(LEADER_DAY.startMs, length / 3) ? 'START' : 'MIDDLE'
}

/** How much of the shift is left, 1 (all) to 0 (none); no shift: all of it. */
export function shiftLeft(shift: LeaderShift | null, now: Date): number {
  if (!shift) return 1
  const length = shift.end.getTime() - shift.start.getTime()
  return length <= 0 ? 0 : Math.min(1, Math.max(0, (shift.end.getTime() - now.getTime()) / length))
}

// ---- share out -------------------------------------------------------------------------------------------------------------------------

export interface TeamHand {
  readonly workerId: string
  /** Signed in on a device today. */
  readonly here: boolean
  /** The leader who asks: never proposed, but may be picked. */
  readonly self: boolean
  /** The departments they can work in; none known: every one (the office has not said). */
  readonly departmentIds: readonly string[]
  /** The baskets they have now (worked on, or given today). It orders the proposal and is never shown. */
  readonly has: number
  /** The products they did before, each with its department (`kindKey`). */
  readonly did: ReadonlySet<string>
  /** The steps they are not set up for (a skill is missing): proposed only when nobody of the others is. */
  readonly notFor: ReadonlySet<string>
}

export interface TeamWaiting extends WaitingBasket {
  readonly departmentId: string | null
  /** The product it is; null: none. */
  readonly styleId: string | null
  /** The step it stands at. */
  readonly operationId: string | null
}

/** `workerId` null: nobody here can be proposed, the leader picks. */
export interface TeamShare {
  readonly bundleId: string
  readonly workerId: string | null
  /** They are not set up for this step: the press will ask for a reason, and the leader is told before it. */
  readonly unfit: boolean
}

export const kindKey = (styleId: string | null, departmentId: string | null): string => `${styleId ?? ''}|${departmentId ?? ''}`

const worksIn = (hand: TeamHand, departmentId: string | null): boolean => departmentId !== null && hand.departmentIds.includes(departmentId)

/** Who may be proposed a basket of this department, the best first. */
function handsFor(people: readonly TeamHand[], basket: TeamWaiting, extra: ReadonlyMap<string, number>): TeamHand[] {
  const load = (hand: TeamHand) => hand.has + (extra.get(hand.workerId) ?? 0)
  const did = (hand: TeamHand) => Number(hand.did.has(kindKey(basket.styleId, basket.departmentId)))
  const unfit = (hand: TeamHand) => Number(basket.operationId !== null && hand.notFor.has(basket.operationId))
  const here = people.filter((hand) => hand.here && !hand.self)
  const known = here.filter((hand) => worksIn(hand, basket.departmentId))
  const able = known.length > 0 ? known : here.filter((hand) => hand.departmentIds.length === 0)
  return able.sort((a, b) => unfit(a) - unfit(b) || load(a) - load(b) || did(b) - did(a) || (a.workerId < b.workerId ? -1 : 1))
}

/**
 * The proposal: at most `LEADER_DAY.shares` baskets, the most urgent first. A basket nobody here can take stands in its place without a
 * name: the leader sees it and picks.
 */
export function proposeTeamShares(people: readonly TeamHand[], waiting: readonly TeamWaiting[], limit: number = LEADER_DAY.shares): TeamShare[] {
  const extra = new Map<string, number>()
  return [...waiting]
    .sort(compareWaiting)
    .slice(0, limit)
    .map((basket) => {
      const hand = handsFor(people, basket, extra)[0] ?? null
      if (hand) extra.set(hand.workerId, (extra.get(hand.workerId) ?? 0) + 1)
      return { bundleId: basket.bundleId, workerId: hand?.workerId ?? null, unfit: hand !== null && basket.operationId !== null && hand.notFor.has(basket.operationId) }
    })
}

// ---- may be late -----------------------------------------------------------------------------------------------------------------------

export const MAY_BE_LATE_WHYS = ['DAY_OVER', 'MAY'] as const
export type MayBeLateWhy = (typeof MAY_BE_LATE_WHYS)[number]

export interface MayBeLateFacts {
  readonly late: Late | null
  readonly promised: BusinessDate | null
  readonly today: BusinessDate
  /** The steps still to do, the one it stands at included. */
  readonly stepsLeft: number
  /** How much of the shift is left (`shiftLeft`). */
  readonly left: number
  /** The floor told the office about it already, and the office has not answered, or answered today. */
  readonly told: boolean
}

/** Late is a fact (its day is over); "may" is the guess. null: nothing to say, or it is told. */
export function mayBeLate(facts: MayBeLateFacts): MayBeLateWhy | null {
  if (facts.told || facts.stepsLeft <= 0) return null
  if (facts.late?.why === 'DAY_OVER') return 'DAY_OVER'
  if (facts.promised === null) return null
  const fits = facts.left * LEADER_DAY.stepsOfShift
  if (facts.promised === facts.today) return facts.stepsLeft > fits ? 'MAY' : null
  return facts.promised === plusDays(facts.today, 1) && facts.stepsLeft > fits + LEADER_DAY.stepsOfShift ? 'MAY' : null
}
