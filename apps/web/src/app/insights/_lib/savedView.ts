/** Insights › Sales — a view that a person keeps: the grouping, the chip, the words and the choice on top. Pure. */
import { SALES_GROUPS, type SalesGroup } from './answers'
import { readChoice, START, writeChoice, type Choice } from './choice'

export const SALES_PICKS = ['all', 'best', 'worst', 'none'] as const
export type SalesPick = (typeof SALES_PICKS)[number]
/** `old`: a report of the old builder, kept in this browser only. */
export interface SalesView { id: string; name: string; by: SalesGroup; pick: SalesPick; q: string; choice: Choice | null; old?: boolean }
/** What is on the screen now. */
export interface CurrentView { by: SalesGroup; pick: SalesPick; q: string; choice: Choice }
export interface KeptView { id: string; name: string; filters: unknown }

/** What a kept view says; anything unknown falls back to the plain view. */
export function readView(v: KeptView): SalesView {
  const x = (v.filters && typeof v.filters === 'object' ? v.filters : {}) as Record<string, unknown>
  const text = (key: string) => (typeof x[key] === 'string' ? (x[key] as string) : '')
  const choice = new URLSearchParams(x.choice && typeof x.choice === 'object' ? (x.choice as Record<string, string>) : {})
  return { id: v.id, name: v.name, by: SALES_GROUPS.find((g) => g === text('by')) ?? 'product', pick: SALES_PICKS.find((p) => p === text('pick')) ?? 'all', q: text('q'), choice: { ...START, ...readChoice(choice) } }
}
export const filtersOf = (v: CurrentView) => ({ by: v.by, pick: v.pick, q: v.q, choice: writeChoice(v.choice) })
