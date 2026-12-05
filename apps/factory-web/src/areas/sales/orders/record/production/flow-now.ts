import type { BasketCard } from '../../../../../lib/production/baskets-board'
import type { Department } from '../../../../../lib/department/model'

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

export type NowSentence =
  | { readonly kind: 'before' }
  | { readonly kind: 'noBasket' }
  | { readonly kind: 'allReady' }
  | { readonly kind: 'lead'; readonly dept: string; readonly next: string | null }
  | { readonly kind: 'none' }

/**
 * The sentence of Production now: before the yes "Not followed yet"; confirmed with no basket "No basket yet. Print and start the work";
 * every basket ready "Every piece is ready."; else the department of the basket furthest behind (the least of its steps done) → the next
 * stage the production read names. Baskets not read (null): no sentence (never "Not followed yet" on an order in production, M-3).
 */
export function nowSentenceOf(input: { readonly status: string; readonly baskets: Baskets; readonly next: string | null }): NowSentence {
  if (BEFORE.includes(input.status)) return { kind: 'before' }
  if (input.baskets === null) return { kind: 'none' }
  // owr-s2-16 (look round 2 S2-14; prototype rec.js:440 `!n ? 'No basket yet. Print and start the work…'`): any started order with no basket.
  if (input.baskets.length === 0) return { kind: 'noBasket' }
  const lead = leadOf(input.baskets)
  // owr-a-f15b (F15): baskets only at an outside step (leadOf: nothing to say) — never "Every piece is ready.": no sentence.
  if (!lead) return { kind: 'none' }
  if (lead.kind === 'ready') return { kind: 'allReady' }
  return { kind: 'lead', dept: lead.dept.shortName, next: input.next }
}

/** Where the order is: the department of its basket furthest behind, or every basket past its last department (ready). */
export type BasketLead = { readonly kind: 'dept'; readonly dept: Department } | { readonly kind: 'ready' }

/**
 * owr-a-f15 (W1; prototype core.js:361-366 whereOf "the basket that is least far decides the word") — the ONE rule of the basket furthest
 * behind, for Production now's sentence and the band's state chip: of the open baskets (in a department), the least share of its steps
 * done (none counted: 0); no open basket → ready; baskets not read (null) or none → null (nothing to say).
 */
export function leadOf(baskets: Baskets): BasketLead | null {
  if (!baskets || baskets.length === 0) return null
  const open = baskets.filter((entry): entry is { readonly card: BasketCard; readonly dept: Department } => entry.dept !== null)
  // owr-a-f15 (the lead's guard): a basket at an outside step is not ready — with no department basket open, nothing is said (the chip
  // keeps "In production"; Production now keeps today's sentence until F15 PR 2).
  if (open.length === 0) return baskets.some((entry) => entry.outside === true) ? null : { kind: 'ready' }
  const share = (entry: (typeof open)[number]) => (entry.card.progress && entry.card.progress.total > 0 ? entry.card.progress.done / entry.card.progress.total : 0)
  return { kind: 'dept', dept: open.reduce((a, b) => (share(b) < share(a) ? b : a)).dept }
}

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
 * wait for a basket: …" (the lines named); baskets late "n baskets wait for a decision"-like words for the late ones; else none.
 */
export type BasketsAnswer = { readonly kind: 'before' } | { readonly kind: 'none'; readonly lines: readonly string[] } | { readonly kind: 'late'; readonly count: number } | { readonly kind: 'quiet' }

export function basketsAnswerOf(input: { readonly status: string; readonly baskets: NonNullable<Baskets>; readonly lines: readonly string[] }): BasketsAnswer {
  if (BEFORE.includes(input.status)) return { kind: 'before' }
  if (input.baskets.length === 0) return { kind: 'none', lines: input.lines }
  const late = input.baskets.filter((entry) => !!entry.card.late).length
  return late > 0 ? { kind: 'late', count: late } : { kind: 'quiet' }
}
