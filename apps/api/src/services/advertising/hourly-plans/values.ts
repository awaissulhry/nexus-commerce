/**
 * The own values of an hourly bid plan: what a level (`RankTarget`) does differently in this plan or in one campaign of
 * it, on top of the level's standard. Pure.
 *
 *   stored   `RankScheduleGroup.targetOverrides`  { [campaignId]: { [levelKey]: { biasPct, … } } }
 *            and, since 2026-12-24, `{ '*': { [levelKey]: … } }`: the plan's value, the same for every campaign of it,
 *            also for one that joins later.
 *   read     `AdSchedule.targetOverrides`         { [levelKey]: … }, one row per campaign: the only thing the engine reads.
 *
 * So the plan's value is written into each member's row, under the campaign's own value (which wins field by field). The
 * stored map holds each member's finished value beside `*`: a reader that knows only campaign ids (the playbook, Claude's
 * plan tool) still sees what the engine does. A map without `*` is stored exactly as it came.
 */

/** Level key → the fields that differ. */
export type LevelValues = Record<string, Record<string, unknown>>
/** Campaign id (or `*` for the plan) → its level values. */
export type PlanValues = Record<string, unknown>

/** The plan's own place in the map: no campaign id can be this. */
export const WHOLE_PLAN = '*'

const objectOf = (v: unknown): Record<string, unknown> => (v != null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** `own` over `plan`, level by level and field by field. */
function over(plan: unknown, own: unknown): LevelValues {
  const out: LevelValues = {}
  for (const layer of [objectOf(plan), objectOf(own)]) {
    for (const [level, fields] of Object.entries(layer)) out[level] = { ...out[level], ...objectOf(fields) }
  }
  return out
}

/** What one campaign's row holds: its entry, over the plan's value. */
export function memberValues(values: PlanValues | null | undefined, campaignId: string): unknown {
  const all = objectOf(values)
  return WHOLE_PLAN in all ? over(all[WHOLE_PLAN], all[campaignId]) : all[campaignId] ?? {}
}

/** What the plan's row holds: the map as it came, and with a plan value each member's finished value too. */
export function storedValues(values: PlanValues | null | undefined, campaignIds: readonly string[]): PlanValues {
  const all = objectOf(values)
  if (!(WHOLE_PLAN in all)) return all
  if (!Object.keys(objectOf(all[WHOLE_PLAN])).length) { const { [WHOLE_PLAN]: _none, ...rest } = all; return rest }
  return { ...all, ...Object.fromEntries(campaignIds.map((id) => [id, memberValues(all, id)])) }
}

/**
 * The map to save a plan again with, when only its hours or its members change (hours added, a template, an old version, a
 * campaign more). A value a person set on one campaign was written to that campaign's row alone, so the plan's map did
 * not know it and the next such save wiped it: the rows, which the engine reads, win.
 */
export function keptValues(values: PlanValues | null | undefined, members: ReadonlyArray<{ campaignId: string; targetOverrides?: unknown }>): PlanValues {
  const all = { ...objectOf(values) }
  for (const m of members) {
    const row = objectOf(m.targetOverrides)
    if (Object.keys(row).length) all[m.campaignId] = row
    else if (!(WHOLE_PLAN in all)) delete all[m.campaignId]
  }
  return all
}
