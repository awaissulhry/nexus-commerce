import type { BusinessDate } from '../../core/time'
import type { Late } from '../late'

/**
 * The baskets that wait for a pair of hands, in the order they are handed out: "Do this first" on top, then the late ones (a day that is over,
 * the most days first; then what the floor says will be late), then by the promised day, then the ones that wait longest. One order for the
 * office's Teams and for everybody who gives work out. Pure.
 */
export interface WaitingBasket {
  readonly bundleId: string
  readonly first: boolean
  readonly late: Late | null
  readonly due: BusinessDate | null
  /** When it came to its step (ISO); null: it has stood there since it was printed. */
  readonly since: string | null
}

const LAST_DAY = '9999-12-31'
const lateRank = (late: Late | null): number => (late === null ? 2 : late.why === 'DAY_OVER' ? 0 : 1)

export function compareWaiting(a: WaitingBasket, b: WaitingBasket): number {
  if (a.first !== b.first) return a.first ? -1 : 1
  const [rankA, rankB] = [lateRank(a.late), lateRank(b.late)]
  if (rankA !== rankB) return rankA - rankB
  if (a.late && b.late && a.late.days !== b.late.days) return b.late.days - a.late.days
  const [dueA, dueB] = [a.due ?? LAST_DAY, b.due ?? LAST_DAY]
  if (dueA !== dueB) return dueA < dueB ? -1 : 1
  if (a.since !== b.since) return (a.since ?? '') < (b.since ?? '') ? -1 : 1
  return a.bundleId < b.bundleId ? -1 : a.bundleId > b.bundleId ? 1 : 0
}

// ---- share out: who gets which -------------------------------------------------------------------------------------------------------

export interface FreePerson {
  readonly workerId: string
  readonly departmentIds: readonly string[]
  readonly teamIds: readonly string[]
}
export interface ShareableBasket extends WaitingBasket {
  readonly departmentId: string | null
  /** The teams it is with; none: every team may take it. */
  readonly teams: readonly { readonly id: string }[]
}

/** May this person be proposed this basket: it waits in a department of theirs, and it is with their team or with none. */
export const fitsPerson = (basket: Pick<ShareableBasket, 'departmentId' | 'teams'>, person: Pick<FreePerson, 'departmentIds' | 'teamIds'>): boolean =>
  basket.departmentId !== null && person.departmentIds.includes(basket.departmentId) && (basket.teams.length === 0 || basket.teams.some((team) => person.teamIds.includes(team.id)))

/**
 * The app's proposal for "Share out": one basket for each free person, the baskets in the order they are handed out, each to the first person
 * it fits who has none yet. The person who presses changes any row before it goes. Pure; it decides nothing.
 */
export function proposeShares(people: readonly FreePerson[], waiting: readonly ShareableBasket[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const basket of [...waiting].sort(compareWaiting)) {
    // The one who fits the fewest baskets first, so nobody is left with nothing while another could take something else.
    const open = people.filter((person) => !out.has(person.workerId) && fitsPerson(basket, person)).sort((a, b) => waiting.filter((one) => fitsPerson(one, a)).length - waiting.filter((one) => fitsPerson(one, b)).length)
    if (open[0]) out.set(open[0].workerId, basket.bundleId)
  }
  return out
}
