import type { MilestoneKind, Schedule } from '../../api'

/**
 * owr-s2-16b (look round 2 S2-15; prototype rec.js:668 moneyTab "Payments" planLine) — the ONE plan in one sentence, from the schedule's
 * live steps: "ONE plan: 30 % with the order, the rest before it ships." · "ONE plan: all with the order." · "ONE plan: all on the invoice.
 * No deposit." A share is a payment term, never an amount (every reader of the tab reads it). Pure: the view says it.
 */
export type PlanLine =
  | { readonly kind: 'split'; readonly pct: number; readonly when: Exclude<MilestoneKind, 'DEPOSIT'> }
  | { readonly kind: 'all' }
  | { readonly kind: 'none'; readonly when: Exclude<MilestoneKind, 'DEPOSIT'> }

export function planLineOf(schedule: Pick<Schedule, 'steps'>): PlanLine {
  const live = schedule.steps.filter((step) => step.status !== 'CANCELLED')
  const deposit = live.find((step) => step.kind === 'DEPOSIT') ?? null
  const rest = live.find((step) => step.kind !== 'DEPOSIT') ?? null
  const when = (rest?.kind ?? 'ON_INVOICE') as Exclude<MilestoneKind, 'DEPOSIT'>
  const pct = deposit?.sharePct != null ? Number(deposit.sharePct) : Number.NaN
  if (!deposit) return { kind: 'none', when }
  if (!rest || pct >= 100) return { kind: 'all' }
  return Number.isFinite(pct) && pct > 0 ? { kind: 'split', pct, when } : { kind: 'none', when }
}
