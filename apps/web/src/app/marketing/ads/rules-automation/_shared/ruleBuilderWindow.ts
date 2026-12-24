/**
 * ruleBuilderWindow.ts — the days a rule looks back over, and the template a person saves from the builder.
 *
 * 2026-12-24 — a budget or placement rule opened for an edit did not read its stored days: the field stood on 7 and the
 * save wrote 7, whatever the rule had. A template saved from the builder lost its days too, and a placement template
 * its place, so it always came back as "Top of search". Read and written here, for every rule type that has the field.
 * No React — `ruleBuilderWindow.vitest.test.ts`.
 */

/** The rule types that carry their own window (`actions[0].windowDays`), and the days a new rule starts with. */
const WINDOW_DEFAULT: Readonly<Record<string, number>> = { bid: 14, budget: 7, placement: 7 }
/** What the engine reads: the two settling days are left out, so a window under a week is noise. */
const clamp = (days: number) => Math.max(7, Math.min(90, Math.round(days)))

/** The field's text for a new rule of this type. */
export const newWindow = (slug: string): string => String(WINDOW_DEFAULT[slug] ?? 14)

/** The days a stored rule or template has, as the field shows them; null when it has none. */
export function storedWindow(from: { windowDays?: unknown } | null | undefined): string | null {
  const days = from?.windowDays == null ? NaN : Number(from.windowDays)
  return Number.isFinite(days) ? String(clamp(days)) : null
}

/** The field's days as a number: what the notes beside it say, and what a save writes. */
export const windowOf = (slug: string, text: string): number => clamp(Number(text) || (WINDOW_DEFAULT[slug] ?? 14))

/** `windowDays` for a save; nothing for a rule type without the field. */
export const windowToSave = (slug: string, text: string): { windowDays?: number } => (slug in WINDOW_DEFAULT ? { windowDays: windowOf(slug, text) } : {})

/** The list's choices, with the rule's own days when they are not one of them. */
export function windowOptions(days: readonly string[], value: string): Array<{ value: string; label: string }> {
  const all = days.includes(value) || !Number(value) ? [...days] : [...days, value].sort((a, b) => Number(a) - Number(b))
  return all.map((d) => ({ value: d, label: `Last ${d} Days` }))
}

interface TemplateGroup<C> { conditions: C[]; budgetOp?: string; budgetValue?: string; placeTarget?: string }
/** The criteria cards of a template: each with its THEN side, and on a placement rule the place it moves. */
export const templateGroups = <C>(slug: string, groups: ReadonlyArray<TemplateGroup<C>>) => groups.map((g) => ({
  conditions: g.conditions,
  action: { op: g.budgetOp ?? 'set', value: g.budgetValue ?? '', ...(slug === 'placement' ? { placeTarget: g.placeTarget ?? 'tos' } : {}) },
}))
