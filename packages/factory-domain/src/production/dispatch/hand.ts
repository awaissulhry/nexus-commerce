import { inBoth, type CheckResult } from '../../core/overrides'
import type { DispatchRefusal } from './rules'

/**
 * The team leader manages the team by hand, with no scan (S5 N25 + N27, owner round 2026-12-17; session-5 plan.md § 2 N25, § 3;
 * research-parts/1-leader-phone.md § 4, § 5 G1–G8), pure. apps/factory-api modules/production/dispatch (assignments.ts, withdraw.ts,
 * order-give.ts, own-team.ts) and production/onbehalf (report.ts, start.ts) apply them; the office and the floor share every rule.
 *
 *   ownTeamOf        "own team" (G8): a hand act of a team leader ON THE FLOOR on a basket of another team is the
 *                    override kit's warning BASKET_OTHER_TEAM, passed with a reason ("Do it anyway…"); a person of another team
 *                    PERSON_OTHER_TEAM, the same; a basket of another team's RESTRICTED order (need to know) is refused
 *                    (RESTRICTED_OTHER_TEAM), never passed. A basket or a person of NO team is nobody else's: no warning and
 *                    no stop (a site that uses no teams gives as before). The office has no team of its own: its acts are checked by its rights
 *                    and the brand wall, as before (the API leaves this out for the office)
 *   givenBasketsOf   which baskets today's gives hand to a person (G1): a row naming baskets hands those while they stand at its step; a row of the whole step
 *                    (no basket named) hands every basket standing at that step of its work order. Only rows of TODAY are passed in
 *                    (a give opens a restricted basket only while it is open: never a give of another day)
 *   rowOpens         need to know: a row of today that names a basket opens it for its person the whole day, also after they finished
 *                    its step (their own Undo, their own work read back); a whole-step row only while the basket stands there
 *   givenRowsOf      the reverse: the give each basket is out on today (a row naming the basket first; else a whole-step row)
 *   givenToOf        … and to whom
 *   orderSteps       a whole order given at once (G6): its baskets grouped by the step each stands at (one give per step, in ONE
 *                    command, one history group); a basket ready to ship and one the person holds today already are left out
 *   personDay        Team › Who has what (G7): per person the CODES of the team's baskets they work on and were given today, and
 *                    whether they are signed in today. Never a count of one person (Statuto dei Lavoratori art. 4; W1, F2): the
 *                    lists name baskets; a number is never made of them here
 *   withdrawPlan     a take back (G2): which baskets leave the row and what the row keeps (a row that keeps none goes)
 *
 * No money, no customer name: codes and ids only.
 */

const refusal = (code: string, message: string, fix: string): DispatchRefusal => Object.freeze({ code, message, fix })

/** The kit's codes of the own-team check (warnings, passed with a reason). */
export const BASKET_OTHER_TEAM = 'BASKET_OTHER_TEAM'
export const PERSON_OTHER_TEAM = 'PERSON_OTHER_TEAM'

/** The hard stops and the words of the hand acts (409 `refusal/<CODE>` + `fix`). */
export const HAND_REFUSALS = Object.freeze({
  RESTRICTED_OTHER_TEAM: refusal('RESTRICTED_OTHER_TEAM', "This basket's order is restricted to its own team: another team does not hand it out.", 'Ask the team leader of its team, or the office.'),
  NOT_GIVEN: refusal('NOT_GIVEN', 'This basket is not given to this person today: nothing to take back.', 'Read the team again.'),
  WHOLE_STEP_ROW: refusal('WHOLE_STEP_ROW', 'This give is the whole step, not single baskets: it is taken back whole.', 'Take back the whole give.'),
  WHOLE_STEP_SHARED: refusal('WHOLE_STEP_SHARED', 'This person has a whole step that also holds baskets of another order: it is not taken back with this order.', 'Take back that give by itself.'),
  NOTHING_TO_GIVE: refusal('NOTHING_TO_GIVE', 'No basket of this order is left to give: each is ready to ship, or this person has it already.', 'Nothing to do.'),
  NOTHING_TO_TAKE_BACK: refusal('NOTHING_TO_TAKE_BACK', 'This person has no basket of this order today.', 'Nothing to do.'),
  GROUP_UNKNOWN: refusal('GROUP_UNKNOWN', 'This give is not known here, or there is nothing left of it to undo.', 'Read the team again.'),
  PAUSE_FOR_NOTICE: refusal('PAUSE_FOR_NOTICE', 'The person working on it has not acknowledged the information notice in force: their time is not closed for them (L. 300/1970 art. 4 c.3).', 'They acknowledge the notice on a tablet first; then give it.'),
})

// ── own team ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One basket as the own-team check reads it. */
export interface TeamBasket {
  readonly bundleId: string
  /** Every team the basket is with (apps/factory-api baskets/store basketTeamsOf: the rows that name it, else the order's in charge and whole-order rows). */
  readonly teams: readonly string[]
  /** Its order is restricted on the floor (SalesOrder.floorRestricted, need to know). */
  readonly restricted: boolean
  /** The caller was given it today (an open give of today names them): inside its need to know. */
  readonly givenToCaller: boolean
}

export interface OwnTeamFacts {
  /** The team the caller leads today at the device's site (null: none). */
  readonly leaderTeamId: string | null
  readonly baskets: readonly TeamBasket[]
  /** The person the act is for (a give, a start or a done for): in the caller's team today, or in another one? null: the act names nobody new (a take back). */
  readonly person: { readonly inTeam: boolean; readonly inOtherTeam: boolean } | null
}

export interface OwnTeamOutcome {
  /** A hard stop (another team's restricted order), or null. */
  readonly refusal: DispatchRefusal | null
  /** The warnings to pass with a reason (none: every basket and the person are the caller's team's). */
  readonly checks: readonly CheckResult[]
}

/** The own-team check of a floor team leader's hand act (see the file's head). Words never name a person or a customer. */
export function ownTeamOf(facts: OwnTeamFacts): OwnTeamOutcome {
  const own = (basket: TeamBasket) => facts.leaderTeamId !== null && basket.teams.includes(facts.leaderTeamId)
  const foreign = facts.baskets.filter((basket) => !own(basket) && basket.teams.length > 0)
  if (foreign.some((basket) => basket.restricted && !basket.givenToCaller)) return { refusal: HAND_REFUSALS.RESTRICTED_OTHER_TEAM, checks: [] }
  const checks: CheckResult[] = []
  if (foreign.length > 0) {
    const words = foreign.length === 1 ? 'This basket is not your team’s: its own team leader hands it out.' : `${foreign.length} of these baskets are not your team’s: their own team leader hands them out.`
    const it = foreign.length === 1 ? 'Questo cesto non è della tua squadra: lo dà il suo capo squadra.' : `${foreign.length} di questi cesti non sono della tua squadra: li dà il loro capo squadra.`
    checks.push({ code: BASKET_OTHER_TEAM, ...inBoth(words, it), overridable: true })
  }
  if (facts.person && !facts.person.inTeam && facts.person.inOtherTeam) checks.push({ code: PERSON_OTHER_TEAM, ...inBoth('This person is in another team today, not in yours.', 'Oggi questa persona è in un’altra squadra, non nella tua.'), overridable: true })
  return { refusal: null, checks }
}

// ── today's gives ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A give of today as these rules read it (a DispatchAssignment row). */
export interface GiveRow {
  readonly id: string
  readonly workerId: string | null
  readonly workOrderId: string | null
  readonly workOrderOperationId: string | null
  /** None: the whole step. */
  readonly bundleIds: readonly string[]
}

/** A basket and the step it stands at now (null: ready to ship). */
export interface PlacedBasket {
  readonly bundleId: string
  readonly workOrderId: string
  readonly operationId: string | null
}

/**
 * Whether a row hands this basket to its person NOW: it names it (at the row's step, when it has one: a basket worked on to the next
 * step is not given any more), or it is the whole step the basket stands at.
 */
export function rowGives(row: GiveRow, basket: PlacedBasket): boolean {
  if (row.workerId === null || basket.operationId === null) return false
  if (row.bundleIds.length > 0) return row.bundleIds.includes(basket.bundleId) && (row.workOrderOperationId === null || row.workOrderOperationId === basket.operationId)
  return row.workOrderId === basket.workOrderId && row.workOrderOperationId === basket.operationId
}

/** Whether a row of today opens this basket for its person (need to know): it names it, at any step of the day, or it hands it now. */
export function rowOpens(row: GiveRow, basket: PlacedBasket): boolean {
  return row.workerId !== null && (row.bundleIds.includes(basket.bundleId) || rowGives(row, basket))
}

/** The baskets today's rows hand to one person (see the file's head). */
export function givenBasketsOf(rows: readonly GiveRow[], workerId: string, baskets: readonly PlacedBasket[]): Set<string> {
  const theirs = rows.filter((row) => row.workerId === workerId)
  return new Set(baskets.filter((basket) => theirs.some((row) => rowGives(row, basket))).map((basket) => basket.bundleId))
}

/** The give each basket is out on today: a row naming it first (the latest of them), else a whole-step row (the latest). */
export function givenRowsOf<Row extends GiveRow>(rows: readonly Row[], baskets: readonly PlacedBasket[]): Map<string, Row> {
  const out = new Map<string, Row>()
  for (const basket of baskets) {
    const row = rows.filter((one) => one.bundleIds.length > 0 && rowGives(one, basket)).at(-1) ?? rows.filter((one) => one.bundleIds.length === 0 && rowGives(one, basket)).at(-1)
    if (row) out.set(basket.bundleId, row)
  }
  return out
}

/** Who each basket is given to today (givenRowsOf's rows). */
export function givenToOf(rows: readonly GiveRow[], baskets: readonly PlacedBasket[]): Map<string, string> {
  return new Map([...givenRowsOf(rows, baskets)].flatMap(([bundleId, row]) => (row.workerId ? [[bundleId, row.workerId] as const] : [])))
}

// ── a whole order ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OrderSteps {
  /** operationId → the baskets to give there, in the baskets' order (one give per step). */
  readonly steps: ReadonlyMap<string, readonly string[]>
  /** Baskets left out: ready to ship (nothing left to give). */
  readonly ready: readonly string[]
  /** Baskets left out: the person holds them today already. */
  readonly theirs: readonly string[]
}

/** A whole order's baskets by the step each stands at (see the file's head). */
export function orderSteps(baskets: readonly PlacedBasket[], heldByPerson: ReadonlySet<string>): OrderSteps {
  const steps = new Map<string, string[]>()
  const ready: string[] = []
  const theirs: string[] = []
  for (const basket of baskets) {
    if (basket.operationId === null) ready.push(basket.bundleId)
    else if (heldByPerson.has(basket.bundleId)) theirs.push(basket.bundleId)
    else steps.set(basket.operationId, [...(steps.get(basket.operationId) ?? []), basket.bundleId])
  }
  return { steps, ready, theirs }
}

// ── who has what ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A team basket as the person lists read it. */
export interface DayBasket {
  readonly bundleId: string
  readonly code: string
  /** Who has its open stretch now (working or paused), or null. */
  readonly holderId: string | null
  /** Who it is given to today, or null. */
  readonly givenTo: string | null
}

export interface PersonDay {
  /** Codes of the baskets they have open now (working or paused). */
  readonly working: readonly string[]
  /** Codes of the baskets given to them today that they have not opened. */
  readonly given: readonly string[]
  readonly signedIn: boolean
}

/** One person's day on Team › Who has what (see the file's head): codes, never a count. */
export function personDay(workerId: string, baskets: readonly DayBasket[], signedIn: boolean): PersonDay {
  const working = baskets.filter((basket) => basket.holderId === workerId).map((basket) => basket.code)
  const given = baskets.filter((basket) => basket.givenTo === workerId && basket.holderId !== workerId).map((basket) => basket.code)
  return { working, given, signedIn }
}

// ── take back ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface WithdrawPlan {
  /** The baskets taken back (none: the whole step of a row that names none). */
  readonly taken: readonly string[]
  /** What the row keeps; null: the row goes (it keeps no basket, or it was the whole step). */
  readonly kept: readonly string[] | null
}

/**
 * A take back of a give (see the file's head): none named = the whole row; a row of the whole step is taken back whole; a basket the
 * row does not name is refused (NOT_GIVEN). Answers the plan or the refusal.
 */
export function withdrawPlan(rowBundleIds: readonly string[], named: readonly string[] | undefined): WithdrawPlan | DispatchRefusal {
  if (!named || named.length === 0) return { taken: [...rowBundleIds], kept: null }
  if (rowBundleIds.length === 0) return HAND_REFUSALS.WHOLE_STEP_ROW
  if (named.some((bundleId) => !rowBundleIds.includes(bundleId))) return HAND_REFUSALS.NOT_GIVEN
  const kept = rowBundleIds.filter((bundleId) => !named.includes(bundleId))
  return { taken: rowBundleIds.filter((bundleId) => named.includes(bundleId)), kept: kept.length > 0 ? kept : null }
}

export const isRefusal = (value: WithdrawPlan | DispatchRefusal): value is DispatchRefusal => 'code' in value

// ── the words a give over running work keeps ──────────────────────────────────────────────────────────────────────────────

/** The closing HAND_BACK's words when a give pauses someone's work for them (the take over's twin: their time is kept). */
export const GIVE_OVER_REASON = 'Paused for them by the team leader and given to another person.'

/** The closing row's client scan id: from the give's command (its own new id), unique on its device. */
export const giveOverClientId = (closeId: string): string => `give-over:${closeId}`
