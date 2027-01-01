import type { BasketCard } from '../../../../../lib/production/baskets-board'
import { departmentOfAnswer, type Department } from '../../../../../lib/department/model' // owr-a-f8b (W6): the next department's short name
import { daysBetween, type HealthWhy } from './now' // owr-a-f8a (W6): the production read's own why, beside P's

/**
 * owr-s2-4 step 4 (O11, M-3; prototype rec.js productionTab) — Production now and Baskets as the design says them, pure. Every word comes
 * from a record: S5's baskets (their department, "Step k of n", the worker the office read names), the production read's next stage.
 */

/**
 * The order's baskets with their department (null: past the last department, or at an outside step). owr-a-f15 (W1, the lead's guard):
 * `outside` marks a basket at an outside step (S5's board `elsewhere`), which is never "ready".
 */
export type Baskets = readonly { readonly card: BasketCard; readonly dept: Department | null; readonly outside?: boolean }[] | null

/** Statuses before the factory's yes: production is not followed yet. */
const BEFORE: readonly string[] = ['DRAFT', 'PENDING_APPROVAL']
/**
 * owr-a-f8a (W6): statuses past the work — the pieces were made (READY) or part of them went out (PARTLY_SHIPPED). An order there with no
 * basket on the board (made before the baskets, or marked ready by hand) is never told "No basket yet. Print and start the work".
 */
const PAST_WORK: readonly string[] = ['READY', 'PARTLY_SHIPPED']

/**
 * owr-a-f8b (W6 part 2; P rec.js:440 `nextStage(leadB) === READY ? 'ready to ship' : STG(…).short`): what follows the lead basket — the next
 * DEPARTMENT of its own route (S5's card `next`, its short name), Ready to ship (the card's `next` null: no department follows), or not
 * said (null: an older answer sends no `next`).
 */
export type NextOfLead = { readonly kind: 'dept'; readonly short: string } | { readonly kind: 'ready' } | null

export type NowSentence =
  | { readonly kind: 'before' }
  | { readonly kind: 'noBasket' }
  /** owr-gh-s2-flow-words (glitch hunt T6): printed, no basket yet — this site makes the basket cards at cutting (basketsAtPrint off). */
  | { readonly kind: 'atCutting' }
  | { readonly kind: 'allReady' }
  /** Every basket is past its last step and the order is not Ready: a quality release is missing. */
  | { readonly kind: 'waitsRelease' }
  | { readonly kind: 'lead'; readonly dept: string; readonly next: NextOfLead; readonly since: string | null }
  | { readonly kind: 'none' }

/**
 * The sentence of Production now: before the yes "Not followed yet"; confirmed with no basket "No basket yet. Print and start the work";
 * every basket ready "Every piece is ready." (in production still: a quality release is missing, and the sentence says so); else the department of the basket furthest behind (the least of its steps done) → the next
 * department of THAT basket's route (owr-a-f8b, W6 part 2: S5's card `next`, never the brand stage) · since the newest move of the order's
 * baskets (the newest card `since`; none: no "since"). Baskets not read (null): no sentence (never "Not followed yet" on an order in
 * production, M-3). `locale` names the next department (its short name in the page's language, as the board's columns).
 */
export function nowSentenceOf(input: { readonly status: string; readonly baskets: Baskets; readonly locale: string; /** owr-gh-s2-flow-words (T6): the order was printed once (print/model.ts printedOnceOf). */ readonly printed?: boolean }): NowSentence {
  if (BEFORE.includes(input.status)) return { kind: 'before' }
  if (input.baskets === null) return { kind: 'none' }
  // owr-s2-16 (look round 2 S2-14; prototype rec.js:440 `!n ? 'No basket yet. Print and start the work…'`): any started order with no basket.
  // owr-a-f8a (W6): not one past the work — a READY order with none: every piece is ready (its status says so); part of it shipped: no
  // sentence (what is left may still be made; the board names nothing).
  // owr-gh-s2-flow-words (glitch hunt T6): printed already, no basket — the cards come at cutting; never "Print and start" again.
  if (input.baskets.length === 0) return input.status === 'READY' ? { kind: 'allReady' } : PAST_WORK.includes(input.status) ? { kind: 'none' } : input.printed ? { kind: 'atCutting' } : { kind: 'noBasket' }
  const lead = leadEntryOf(input.baskets)
  // owr-a-f15b (F15): baskets only at an outside step (leadOf: nothing to say) — never "Every piece is ready.": no sentence.
  if (!lead) return { kind: 'none' }
  if (lead.kind === 'ready') return { kind: input.status === 'IN_PRODUCTION' ? 'waitsRelease' : 'allReady' }
  const next = lead.entry.card.next
  return { kind: 'lead', dept: lead.entry.dept.shortName, next: next === undefined ? null : next === null ? { kind: 'ready' } : { kind: 'dept', short: departmentOfAnswer(next, input.locale).shortName }, since: newestSinceOf(input.baskets) }
}

/**
 * FR-10 (fix round 2026-12-21, R2 #10) — what a failed baskets read leaves (S5's board, band/use-order-flow.ts): a RE-read of the order
 * whose board is shown keeps it (owr-b-40: `keep`); a failed FIRST read says so — `problem`, a key of the `orders` words (readProblem:
 * `problem.read.rate_limited` after the one quiet retry) — never a silent nothing where "No basket yet" stood.
 */
export function basketsFailureOf(input: { readonly shownFor: string | null; readonly orderId: string; readonly problem: string }): { readonly keep: true } | { readonly keep: false; readonly problem: string } {
  return input.shownFor === input.orderId ? { keep: true } : { keep: false, problem: input.problem }
}

/**
 * FR-10 (R2 #10): Production now's part state for the baskets — the failed first read's key while no board is shown (the part draws
 * "Couldn't load Baskets" with Try again), else null (read, reading, or not asked: the sentence decides, as before).
 */
export function basketsFailedOf(flow: { readonly baskets: Baskets; readonly basketsProblem?: string | null }): string | null {
  return flow.baskets === null ? (flow.basketsProblem ?? null) : null
}

/** owr-a-f8b (W6 part 2; P rec.js:439 `since` = the newest basket move of the order): the newest card `since` of the order's baskets; none: null. */
export function newestSinceOf(baskets: NonNullable<Baskets>): string | null {
  return baskets.reduce<string | null>((newest, entry) => (entry.card.since && (newest === null || Date.parse(entry.card.since) > Date.parse(newest)) ? entry.card.since : newest), null)
}

/** Where the order is: the department of its basket furthest behind, or every basket past its last department (ready). */
export type BasketLead = { readonly kind: 'dept'; readonly dept: Department } | { readonly kind: 'ready' }

type OpenBasket = { readonly card: BasketCard; readonly dept: Department }

/** The basket furthest behind itself (its card: what follows it, W6), or ready, or nothing to say — leadOf's ONE rule. */
function leadEntryOf(baskets: Baskets): { readonly kind: 'dept'; readonly entry: OpenBasket } | { readonly kind: 'ready' } | null {
  if (!baskets || baskets.length === 0) return null
  const open = baskets.filter((entry): entry is OpenBasket => entry.dept !== null)
  // owr-a-f15 (the lead's guard): a basket at an outside step is not ready — with no department basket open, nothing is said (the chip
  // keeps "In production"; Production now keeps today's sentence until F15 PR 2).
  if (open.length === 0) return baskets.some((entry) => entry.outside === true) ? null : { kind: 'ready' }
  const share = (entry: OpenBasket) => (entry.card.progress && entry.card.progress.total > 0 ? entry.card.progress.done / entry.card.progress.total : 0)
  return { kind: 'dept', entry: open.reduce((a, b) => (share(b) < share(a) ? b : a)) }
}

/**
 * owr-a-f15 (W1; prototype core.js:361-366 whereOf "the basket that is least far decides the word") — the ONE rule of the basket furthest
 * behind, for Production now's sentence and the band's state chip: of the open baskets (in a department), the least share of its steps
 * done (none counted: 0); no open basket → ready; baskets not read (null) or none → null (nothing to say).
 */
export function leadOf(baskets: Baskets): BasketLead | null {
  const lead = leadEntryOf(baskets)
  return lead?.kind === 'dept' ? { kind: 'dept', dept: lead.entry.dept } : lead
}

/** A basket is still in a department (on an order quality released: it is being packed). */
export const stillPacking = (baskets: Baskets): boolean => leadOf(baskets)?.kind === 'dept'

/** The baskets whose check is signed and whose release waits (a paper, a second person): the Quality check page has them. */
export const waitingReleaseOf = (baskets: Baskets): number => (baskets ?? []).filter((entry) => entry.card.waitsRelease === true || entry.card.finalWait === 'RELEASE').length
/** The garments that wait for the final inspection of their order (a sampling plan): the same page starts it. */
export const waitingFinalOf = (baskets: Baskets): number => (baskets ?? []).reduce((sum, entry) => sum + (entry.card.finalWait === 'INSPECTION' ? (entry.card.pieces ?? 1) : 0), 0)

/**
 * owr-s2-16 (look round 2 S2-14; prototype rec.js:441 `passed`): "Passed:" per department of THIS order's route — how many baskets went past
 * each one (S5's board columns are the route's departments in order: a basket in a later column, or ready, passed it). None without baskets.
 */
export function passedOf(departments: readonly { readonly dept: Department }[] | null, baskets: Baskets): { readonly dept: Department; readonly count: number }[] | null {
  if (!departments || departments.length === 0 || !baskets || baskets.length === 0) return null
  const keyOf = (dept: Department) => dept.id ?? `no:${dept.no}`
  const at = (entry: NonNullable<Baskets>[number]) => (entry.dept ? departments.findIndex((tile) => keyOf(tile.dept) === keyOf(entry.dept!)) : departments.length)
  return departments.map((tile, index) => ({ dept: tile.dept, count: baskets.filter((entry) => at(entry) > index).length }))
}

/** "Ready k of n": the baskets past their last department (the board's Ready to ship: no department) of all; null when none is read. */
export function readyOfBaskets(baskets: Baskets): { readonly ready: number; readonly of: number } | null {
  if (!baskets || baskets.length === 0) return null
  // owr-a-f15b (F15): a basket at an outside step is not ready.
  return { ready: baskets.filter((entry) => entry.dept === null && entry.outside !== true).length, of: baskets.length }
}

/** What stands under more rows than these is out of sight. */
const PLACES_MOST = 6

/**
 * How many baskets the board names at the least: one for each line of which a piece is on a work order and did not leave. Only for the place of what is
 * not read yet, so the real rows never leave a hole; 0: not printed, so most likely none.
 */
export function basketsLikely(lines: readonly { readonly feeKind?: string | null | undefined; readonly takenOut?: boolean | undefined; readonly progress: { readonly inWorkOrders: number; readonly shipped: number } }[]): number {
  return Math.min(PLACES_MOST, lines.filter((line) => !line.feeKind && !line.takenOut && line.progress.inWorkOrders > line.progress.shipped).length)
}

/** "On it:" the workers S5's office read names on the open baskets, once each, in the board's order (none named: none drawn). */
export function onItOf(baskets: Baskets): string[] {
  return [...new Set((baskets ?? []).filter((entry) => entry.dept !== null).map((entry) => entry.card.worker?.name ?? null).filter((name): name is string => !!name))]
}

/** "How far": the share of the steps done (0–100) and the words' numbers — "Step k of n" (k = the step it is at) or "All n steps done". */
export function howFarOf(card: Pick<BasketCard, 'progress' | 'state'>, ready: boolean): { readonly pct: number | null; readonly words: { readonly kind: 'step'; readonly k: number; readonly n: number } | { readonly kind: 'done'; readonly n: number } | null } {
  const progress = card.progress && card.progress.total > 0 ? card.progress : null
  if (!progress) return { pct: ready ? 100 : null, words: null }
  const done = Math.min(progress.done, progress.total)
  if (ready || done >= progress.total) return { pct: 100, words: { kind: 'done', n: progress.total } }
  return { pct: Math.round((done / progress.total) * 100), words: { kind: 'step', k: done + 1, n: progress.total } }
}

/**
 * The Baskets section's answer (prototype productionTab › Baskets): before the yes "Not followed yet."; no basket "No basket yet. n lines
 * wait for a basket: …" (the lines named); owr-a-f8b (row 29; P rec.js:447-449 `wait`): baskets with a problem "N baskets wait for a
 * decision." (bold); else none. A basket's late warning is no answer here (P has none): it stays in "From the floor" (S5's part, its Will
 * be late rows with The date holds / Change the promise…).
 */
export type BasketsAnswer = { readonly kind: 'before' } | { readonly kind: 'none'; readonly lines: readonly string[] } | { readonly kind: 'wait'; readonly count: number } | { readonly kind: 'quiet' }

export function basketsAnswerOf(input: { readonly status: string; readonly baskets: NonNullable<Baskets>; readonly lines: readonly string[] }): BasketsAnswer {
  if (BEFORE.includes(input.status)) return { kind: 'before' }
  // owr-a-f8a (W6): an order past the work with no basket: no line "waits for a basket".
  if (input.baskets.length === 0) return PAST_WORK.includes(input.status) ? { kind: 'quiet' } : { kind: 'none', lines: input.lines }
  const wait = problemBasketsOf(input.baskets).length
  return wait > 0 ? { kind: 'wait', count: wait } : { kind: 'quiet' }
}

/**
 * owr-a-f8b (rows 26, 29, 30, W6; P rec.js:47 `probs = bs.filter((b) => b.problem && !b.shipped)`) — the baskets that wait for a decision:
 * EVERY basket of the board with an open problem from the floor (S5's card `flags.problem`), a ready-to-ship one too — the board lists
 * live baskets only (no shipped one: factory-api production/baskets/board-store.ts), so P's `!b.shipped` holds by itself — in the board's
 * order. ONE rule for Production now's "Open the problem" (the first), the Baskets answer, the rows of Problems & holds, what stops the
 * order and the at-risk "N problems on the floor.". None read: [].
 */
export function problemBasketsOf(baskets: Baskets): { readonly card: BasketCard; readonly problem: BasketProblem }[] {
  return (baskets ?? []).flatMap((entry) => {
    const problem = entry.card.flags?.problem ?? null
    return problem ? [{ card: entry.card, problem }] : []
  })
}

/** owr-a-f8b: a basket's open problem as S5's card says it (its kind, its help call). */
export type BasketProblem = NonNullable<NonNullable<BasketCard['flags']>['problem']>

/**
 * owr-a-f8b (W16 part 2; P rec.js:458-460 `qc` of `n`): "Quality check: {done} of {n} passed." — of the baskets whose route has a quality step
 * (S5's card `qualityDone` not null), how many passed it; none such (or not read): null (no sentence). `skipped`: the baskets a hand took past
 * the step with no check there, and who did, where this reader may see the name.
 */
export function qualityOf(baskets: Baskets): { readonly done: number; readonly of: number; readonly skipped: { readonly count: number; readonly by: readonly string[] } | null } | null {
  const checked = (baskets ?? []).filter((entry) => entry.card.qualityDone === true || entry.card.qualityDone === false)
  if (checked.length === 0) return null
  const skipped = checked.flatMap((entry) => (entry.card.qualitySkipped ? [entry.card.qualitySkipped.by] : []))
  return {
    done: checked.filter((entry) => entry.card.qualityDone === true).length,
    of: checked.length,
    skipped: skipped.length > 0 ? { count: skipped.length, by: [...new Set(skipped.filter((name): name is string => !!name))] } : null,
  }
}

/**
 * owr-a-f8b (row 29; P ui.js:15 basketPic → the LINE's garment picture): a basket's picture — its order line's (the order read's small
 * preview, by the card's `salesOrderLineId`), else the order's picture S5's card carries; none: null (no image).
 */
export function basketPictureOf(card: Pick<BasketCard, 'salesOrderLineId' | 'picture'>, lines: readonly { readonly id: string; readonly picture?: { readonly small: { readonly url: string } | null } | null }[]): string | null {
  const line = card.salesOrderLineId ? lines.find((entry) => entry.id === card.salesOrderLineId) : undefined
  return line?.picture?.small?.url ?? card.picture?.src ?? null
}

/**
 * owr-a-f8a (W6; prototype rec.js:410-414 healthOf, :444 the quiet why beside the word) — the ONE sentence beside the health word of
 * Production now, agreeing with the STORED word (the production read's; the word alone, never "Late · 2 d"):
 *   Late       "It was promised for 12/12/2026." (P)
 *   On track   Problems & holds' own answer, the same count: "Nothing stops this order." (P) / "1 thing stops this order."
 *   At risk    the production read's own why — a person's mark, a line planned after the promise, one with no date, a gate past its
 *              day (production/now healthWhyOf: what the word was computed from); only where it names none (its plain "plan · promise"
 *              line) P's: owr-a-f8b — the floor's open problems ("2 problems on the floor.", problemBasketsOf), then the floor's asks that
 *              wait ("1 ask from the floor waits."), then the promise in 3 days or less ("Promised in 2 days.", not for an order already
 *              READY); else that plain line
 *   No date    the read's own sentence ("No promise date given yet.")
 * `why` is healthWhyOf's answer; `today` and `promise` are days (YYYY-MM-DD); `stops` counts the basket problems too (Problems & holds'
 * own count, owr-a-f8b).
 */
export type FlowWhy =
  | { readonly kind: 'promised'; readonly promise: string }
  | { readonly kind: 'stops'; readonly count: number }
  | { readonly kind: 'problems'; readonly count: number }
  | { readonly kind: 'floorAsks'; readonly count: number }
  | { readonly kind: 'soon'; readonly days: number }
  | { readonly kind: 'read'; readonly why: HealthWhy }

/** P's "at risk" days: a promise this close (or closer) is said. */
const SOON_DAYS = 3

export function flowWhyOf(input: { readonly health: string | null; readonly why: HealthWhy | null; readonly promise: string | null; readonly stops: number; readonly problems: number; readonly floorAsks: number; readonly today: string; readonly status: string }): FlowWhy | null {
  const read: FlowWhy | null = input.why ? { kind: 'read', why: input.why } : null
  switch (input.health) {
    case 'LATE':
      return input.promise ? { kind: 'promised', promise: input.promise } : read
    case 'ON_TRACK':
      return { kind: 'stops', count: input.stops }
    case 'AT_RISK': {
      if (input.why && input.why.kind !== 'fromDates') return read
      // owr-a-f8b (P rec.js:412 `F.probs.length` before the asks): the floor's open problems ("2 problems on the floor.").
      if (input.problems > 0) return { kind: 'problems', count: input.problems }
      if (input.floorAsks > 0) return { kind: 'floorAsks', count: input.floorAsks }
      const days = input.promise && input.status !== 'READY' ? daysBetween(input.today, input.promise) : null
      if (days !== null && days <= SOON_DAYS) return { kind: 'soon', days: Math.max(0, days) }
      return read
    }
    default:
      return read
  }
}

/**
 * owr-a-f8d (walk row 8; P rec.js:43 pieceName `· piece k of n`): each basket's place among the baskets of its own line, only where the line
 * has two or more — k by the basket's code (the order they were printed in). A basket with no line, or alone on its line: no place.
 */
export function piecePlacesOf(cards: readonly Pick<BasketCard, 'bundleId' | 'code' | 'salesOrderLineId'>[]): ReadonlyMap<string, { readonly k: number; readonly n: number }> {
  const byLine = new Map<string, Pick<BasketCard, 'bundleId' | 'code'>[]>()
  for (const card of cards) if (card.salesOrderLineId) byLine.set(card.salesOrderLineId, [...(byLine.get(card.salesOrderLineId) ?? []), card])
  const places = new Map<string, { readonly k: number; readonly n: number }>()
  for (const mates of byLine.values()) {
    if (mates.length < 2) continue
    ;[...mates].sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '')).forEach((card, i) => places.set(card.bundleId, { k: i + 1, n: mates.length }))
  }
  return places
}
