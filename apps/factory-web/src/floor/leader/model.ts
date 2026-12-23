import type { BasketRow, BasketTeam, TeamOrder, TeamRow } from '../basket/api'
import { seenKeyOf, unseenForYou, type SeenItem } from '../basket/home/seen'
import type { ForYouItem } from '../basket/api'
import { deptOf } from '../basket/model'
import type { RowLook } from './view/parts'
import { floorDate } from '../format'
// N27: the team's five numbers as the server counts them (the team read's rows are the live ones: `ready` is never true here).
import { teamTiles } from '@nexus/factory-domain/production/baskets/board'

/**
 * owb-fl6 step 3 (design § 5zf C "My team today: four numbers of the TEAM … never a number of one person"; § 5zg C "the team's baskets
 * by order, the step of each basket is a button"; P/fsteps.js leaderHome, ordGroups; P/fplus.js leaderToday) — the leader's home without a
 * screen: the five team numbers and what a tap on one keeps, the orders with their baskets (Do this first on top, then a problem, then
 * late), For you. Pure, so the tests hold the rules.
 */

// S5 N27 (owner round 2026-12-17; picture floor-baskets): Given stands apart from Waiting — handed to a person today, not worked on yet.
export const TEAM_FILTERS = ['working', 'given', 'waiting', 'late', 'problem'] as const
export type TeamFilter = (typeof TEAM_FILTERS)[number]

/** The five numbers, as the server counts them for the TEAM (never one person's); an older server counts no Given. */
export const teamNumbersOf = (team: Pick<BasketTeam, 'numbers'>): Readonly<Record<TeamFilter, number>> => ({ working: team.numbers.working, given: team.numbers.given ?? 0, waiting: team.numbers.waiting, late: team.numbers.late, problem: team.numbers.problem })

/** Given to a person today and not being worked on (the domain's teamTiles rule, for one row). */
export const isGiven = (row: Pick<TeamRow, 'state' | 'givenTo'>): boolean => row.state !== 'WORKING' && Boolean(row.givenTo)

/** What a tap on a number keeps: Working · Given · Waiting (the rest, also paused) · Late · Problem. */
export function keeps(filter: TeamFilter, row: TeamRow): boolean {
  switch (filter) {
    case 'working':
      return row.state === 'WORKING'
    case 'given':
      return isGiven(row)
    case 'waiting':
      return row.state !== 'WORKING' && !isGiven(row)
    case 'late':
      return row.flags.late
    case 'problem':
      return row.flags.problem
  }
}

export interface OrderGroup {
  readonly key: string
  readonly order: TeamOrder
  readonly rows: readonly TeamRow[]
}

const groupRank = (rows: readonly BasketRow[]): number => (rows.some((row) => row.flags.first) ? 0 : rows.some((row) => row.flags.problem) ? 1 : rows.some((row) => row.flags.late) ? 2 : 3)

/**
 * N27 (the Owner, 2026-12-17: the Baskets tab follows the department picked in the phone's head): a basket is in a department when its
 * step now is; null (All departments, or none picked) keeps every basket. A basket at a step outside every department shows only
 * under All. A view over the team's own rows: a pick never adds a row.
 */
export const inDepartment = (row: BasketRow, departmentId: string | null): boolean => departmentId === null || row.step.department?.id === departmentId

/**
 * The team's baskets by order (a filter keeps some; N27: so does the department; an order left empty goes): Do this first first, then a
 * problem, then late. `group.order` stays whole, so Change all still sends every basket of the order.
 */
export function groupsOf(team: Pick<BasketTeam, 'orders'>, filter: TeamFilter | null, departmentId: string | null = null): OrderGroup[] {
  return team.orders
    .map((order, index) => ({
      key: order.salesOrderId ?? `order-${index}`,
      order,
      rows: order.baskets
        .filter((row) => inDepartment(row, departmentId) && (!filter || keeps(filter, row)))
        .sort((a, b) => Number(b.flags.first) - Number(a.flags.first) || a.code.localeCompare(b.code)),
    }))
    .filter((group) => group.rows.length > 0)
    // The team's own orders first, then the ones no team has.
    .sort((a, b) => Number(a.order.noTeam ?? false) - Number(b.order.noTeam ?? false) || groupRank(a.rows) - groupRank(b.rows) || a.order.customerCode.localeCompare(b.order.customerCode))
}

/** Every basket of the team (the Baskets part's count). */
export const teamBasketsOf = (team: Pick<BasketTeam, 'orders'>): number => team.orders.reduce((sum, order) => sum + order.baskets.length, 0)

/** N27: the five numbers of the department picked — the server's for All (null); else the domain's count over that department's rows. */
export function numbersOf(team: Pick<BasketTeam, 'numbers' | 'orders'>, departmentId: string | null): Readonly<Record<TeamFilter, number>> {
  if (departmentId === null) return teamNumbersOf(team)
  const rows = team.orders.flatMap((order) => order.baskets).filter((row) => inDepartment(row, departmentId))
  return teamTiles(rows.map((row) => ({ state: row.state, late: row.flags.late, problem: row.flags.problem, ready: false, given: Boolean(row.givenTo) })))
}

/** N27: the Baskets part's count for the department picked (null: every basket of the team). */
export const basketsOf = (team: Pick<BasketTeam, 'orders'>, departmentId: string | null): number =>
  departmentId === null ? teamBasketsOf(team) : team.orders.reduce((sum, order) => sum + order.baskets.filter((row) => inDepartment(row, departmentId)).length, 0)

/** For you of the leader: the same ONE list (news hidden once opened here; problems and asks while they wait), newest first. */
/** owr-s5-19 step 12: `gotIt` — this device's "Got it" marks (a changed design got here leaves For you, as the worker's). */
export const leaderForYouOf = (team: Pick<BasketTeam, 'forYou'>, seen: readonly string[], gotIt: readonly string[] = []): ForYouItem[] => unseenForYou(team.forYou, seen, gotIt).sort((a, b) => b.at.localeCompare(a.at))

// ---- owb-fl-lm3a (look match): the rows as the prototype draws them -------------------------------------------------------------

/**
 * A team row as the leader's rows draw it (its department in the page's language; the worker only where the team read names him).
 * owb-fl-lm8 (G6): what the basket is (label, pieces), a new design, and who holds it — the row's own worker first ("Mine" for the
 * leader's own), else the one Who has what names.
 */
export function rowLookOf(row: TeamRow, locale: string, worker: string | null = null): RowLook {
  return {
    key: row.bundleId,
    code: row.code,
    picture: row.picture,
    state: row.state,
    first: row.flags.first,
    problem: row.flags.problem,
    worker: row.worker?.name ?? worker,
    dept: deptOf(row.step.department, locale),
    label: row.label ?? null,
    pieces: row.pieces ?? null,
    size: row.size ?? null,
    toMeasure: Boolean(row.toMeasure),
    newDesign: row.flags.newDesign ?? false,
    sentBack: row.sentBack ?? false,
    mine: row.worker?.mine ?? false,
    // owr-s5-6 (F5): the Restricted and On hold chips.
    restricted: row.restricted ?? false,
    repair: row.repair ?? false,
    onHold: row.onHold ?? false,
    // S5 N25: whom it is given to today, while it waits ("Given · Omar" in the place of "Waiting"; started and paused: "Paused").
    given: row.state === 'WAITING' && row.givenTo ? { name: row.givenTo.name, mine: row.givenTo.mine } : null,
  }
}

/** Who holds which basket (bundle id → the person's name), where the site names workers: the rows say it. */
export const holdersOf = (team: Pick<BasketTeam, 'people'>): ReadonlyMap<string, string> =>
  new Map(team.people.flatMap((person) => (person.name && person.holds ? [[person.holds.bundleId, person.name] as const] : [])))

/** An order is late when one of its baskets is (the order's head says "Late"). */
export const groupLate = (group: Pick<OrderGroup, 'order'>): boolean => group.order.baskets.some((row) => row.flags.late)

/** S5 N25: how many people the team card names (a number of the team's people, never of one person's work). */
export const namedPeopleOf = (team: Pick<BasketTeam, 'people'>): number => team.people.filter((person) => person.name !== null).length

/** The asks that wait for the leader (For you's ASK lines): the Team part's "Asks n". */
export const asksOf = (team: Pick<BasketTeam, 'forYou'>): number => team.forYou.filter((item) => item.kind === 'ASK').length

/** The team's own orders and baskets (the team card's "🛍 n · 📦 n"): an order no team has is nobody's load. */
export const loadOf = (team: Pick<BasketTeam, 'orders'>): { readonly orders: number; readonly baskets: number } => {
  const orders = team.orders.filter((order) => !order.noTeam)
  return { orders: orders.length, baskets: teamBasketsOf({ orders }) }
}

// ---- owb-fl-lm7 (look match: P/fsteps.js fsEditModal `sibs`, P/fplus.js handCard) --------------------------------------------------

/**
 * How many baskets of the team the order has (the route window's "All baskets of the order (2)"; the prototype counts the leader's
 * own baskets of that order): by the order, or by one of its baskets' code; null when the team read lists neither.
 */
export function teamOrderCountOf(team: Pick<BasketTeam, 'orders'>, of: { readonly salesOrderId: string } | { readonly code: string }): number | null {
  const order = team.orders.find((one) => ('salesOrderId' in of ? one.salesOrderId === of.salesOrderId : one.baskets.some((row) => row.code === of.code)))
  return order ? order.baskets.length : null
}

/** The team's handover note as a For you line's key (the note's "Seen" lives on this device only, settle 12); null: none to see. */
export const handoverSeenItemOf = (team: Pick<BasketTeam, 'handover'>): SeenItem | null => (team.handover?.writtenAt ? { kind: 'HANDOVER', bundleId: null, at: team.handover.writtenAt } : null)

/** The note was marked Seen on this device. */
export function handoverSeenOf(team: Pick<BasketTeam, 'handover'>, seen: readonly string[]): boolean {
  const item = handoverSeenItemOf(team)
  return item !== null && seen.includes(seenKeyOf(item))
}

/**
 * owb-fl-lm7: one basket's route window offers "Only this basket · All baskets of the order" when the basket has an order and the team
 * has more than one basket of it (the prototype's `sibs > 1`); while the count is read (undefined) none; unknown (null) both, as before.
 */
export function orderScopes(salesOrderId: string | null, count: number | null | undefined): boolean {
  if (!salesOrderId || count === undefined) return false
  return count === null || count > 1
}

// ---- owb-fl-lm8 (look row 17; P/fsteps.js ordGroups `og-h`): an order's group head -----------------------------------------------

/** The group head's first line: "SEED-C1 · Team suit — riders" (the customer's CODE, then the order's subject when it has one). */
export const groupTitleOf = (order: Pick<TeamOrder, 'customerCode' | 'subject'>): string => [order.customerCode, order.subject ?? ''].map((word) => word.trim()).filter((word) => word !== '').join(' · ')

/**
 * The promised day as the floor reads it: "24/11/2026" (dd/mm/yyyy, the day itself whatever the time zone); '' for none. owr-s5-4 step
 * 1: in the floor's language (Urdu: ur-PK with Latin digits, floor/format.ts).
 */
export function orderDayOf(due: string | null, locale: string): string {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return ''
  return floorDate(`${due}T00:00:00.000Z`, { locale, timeZone: 'UTC' })
}

/** The line "People missing today" with its − and +: the day's number leads to it. */
export const MISSING_ID = 'fw-ld-missing'
