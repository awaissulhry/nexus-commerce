/**
 * One hourly plan on the page that makes or changes it: what is stored ⇄ what a person edits. Pure.
 *
 *   stored → draft   `draftOf`: the week as the engine reads it, the values of the levels split into the plan's and one
 *                    campaign's own (`splitValues`), on or off as it is.
 *   draft → save     `planBody`: every field the plan stores is sent. What nobody changed goes back exactly as it came: the
 *                    rows of the week, the values, the time zone. On or off is sent only when the person changed it, so a
 *                    plan switched on elsewhere meanwhile is not switched off by a save of its hours.
 */
import type { Own, OwnValues } from './levels'
import { emptyWeek, isPainted, weekOf, windowsToSave, type Week } from './week'

/** `GET /advertising/rank-schedule-groups/:id`. `values`: the level values as its campaigns' rows hold them. */
export interface StoredPlan {
  id: string; name: string; enabled?: boolean; timezone: string; marketplace: string | null
  windows: unknown; defaultTargetKey: string | null; portfolioId: string | null
  values: Record<string, unknown>; campaignIds: string[]
}
/** The plan's own place in the map of values (apps/api hourly-plans/values.ts). */
export const WHOLE_PLAN = '*'

export interface PlanDraft {
  name: string
  /** '' = no whole portfolio. */
  portfolioId: string
  campaignIds: string[]
  week: Week
  /** The level of all other hours; '' = nothing. */
  rest: string
  timezone: string
  /** null = it could not be read whether the plan is on: a save waits. */
  auto: boolean | null
  planOwn: OwnValues
  campaignOwn: Record<string, OwnValues>
}

const objectOf = (v: unknown): Record<string, unknown> => (v != null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
/** Compared whatever the order of the keys. */
const text = (v: unknown): string => JSON.stringify(v, (_k, x) => (x != null && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
const equal = (a: unknown, b: unknown) => text(a ?? null) === text(b ?? null)

/**
 * The plan's values and each campaign's own. A campaign's entry holds its finished value (the plan's under its own), so
 * its own is what differs. A plan saved before it could have a value of its own: a level that is the same in every one of
 * its campaigns is the plan's.
 */
export function splitValues(values: Record<string, unknown>, campaignIds: readonly string[]): { plan: OwnValues; campaigns: Record<string, OwnValues> } {
  const entry = (id: string) => objectOf(values[id])
  let plan = objectOf(values[WHOLE_PLAN]) as OwnValues
  if (!(WHOLE_PLAN in values) && campaignIds.length > 1) {
    const first = entry(campaignIds[0]!)
    plan = Object.fromEntries(Object.entries(first).filter(([level, own]) => Object.keys(objectOf(own)).length > 0 && campaignIds.every((id) => equal(entry(id)[level], own)))) as OwnValues
  }
  const campaigns: Record<string, OwnValues> = {}
  for (const id of campaignIds) {
    const own: OwnValues = {}
    for (const [level, fields] of Object.entries(entry(id))) {
      const under = objectOf(plan[level])
      const differs = Object.fromEntries(Object.entries(objectOf(fields)).filter(([k, v]) => !(k in under) || !equal(under[k], v)))
      if (Object.keys(differs).length) own[level] = differs
    }
    if (Object.keys(own).length) campaigns[id] = own
  }
  return { plan, campaigns }
}

/** The values to save. Nothing changed and the same campaigns: exactly what is stored. */
export function valuesToSave(stored: StoredPlan | null, draft: PlanDraft): Record<string, unknown> {
  if (stored && equal([...stored.campaignIds].sort(), [...draft.campaignIds].sort())) {
    const was = splitValues(stored.values, stored.campaignIds)
    if (equal(was.plan, draft.planOwn) && equal(was.campaigns, draft.campaignOwn)) return stored.values
  }
  const out: Record<string, unknown> = {}
  if (Object.keys(draft.planOwn).length) out[WHOLE_PLAN] = draft.planOwn
  for (const id of draft.campaignIds) if (draft.campaignOwn[id]) out[id] = draft.campaignOwn[id]
  return out
}

export const newDraft = (rest: string): PlanDraft => ({ name: '', portfolioId: '', campaignIds: [], week: emptyWeek(), rest, timezone: 'Europe/Rome', auto: false, planOwn: {}, campaignOwn: {} })
export function draftOf(p: StoredPlan): PlanDraft {
  const { plan, campaigns } = splitValues(p.values, p.campaignIds)
  return {
    name: p.name, portfolioId: p.portfolioId ?? '', campaignIds: [...p.campaignIds], week: weekOf(p.windows), rest: p.defaultTargetKey ?? '', timezone: p.timezone || 'Europe/Rome',
    auto: typeof p.enabled === 'boolean' ? p.enabled : null, planOwn: plan, campaignOwn: campaigns,
  }
}

/**
 * Were prices taken out of this plan's own values? A save sends the whole plan, and would lose them. Looked for in the values as they came:
 * a level whose only own value was a price is empty now, and looks like one without an own value.
 */
export const hidesValues = (p: Pick<StoredPlan, 'values'> | null, seesMoney: boolean): boolean => !seesMoney && !!p && Object.values(p.values ?? {}).some((v) => v != null && typeof v === 'object' && Object.keys(v).length > 0)

/** One level's own value put into the plan's values, or one campaign's; null takes it out. */
export function setOwn<T extends { planOwn: OwnValues; campaignOwn: Record<string, OwnValues> }>(d: T, level: string, own: Own | null, campaignId?: string): T {
  const put = (all: OwnValues): OwnValues => { const { [level]: _was, ...rest } = all; return own ? { ...rest, [level]: own } : rest }
  if (!campaignId) return { ...d, planOwn: put(d.planOwn) }
  const mine = put(d.campaignOwn[campaignId] ?? {}), { [campaignId]: _all, ...others } = d.campaignOwn
  return { ...d, campaignOwn: Object.keys(mine).length ? { ...others, [campaignId]: mine } : others }
}

/** Why the plan cannot be saved yet, in the order a person fills it in; null when it can. */
export function saveHeld(d: PlanDraft): string | null {
  if (d.auto === null) return 'Nexus cannot read now if this plan is on. Try again in a minute.'
  if (!d.name.trim()) return 'Give the plan a name first'
  if (!d.campaignIds.length) return 'Pick at least one campaign'
  if (!isPainted(d.week) && !d.rest) return 'Paint some hours first, or choose a level for all other hours'
  return null
}

export interface PlanBody {
  name: string; campaignIds: string[]; windows: unknown[]; defaultTargetKey: string | null; targetOverrides: Record<string, unknown>
  timezone: string; portfolioId: string | null; marketplace?: string; enabled?: boolean
}
export function planBody(stored: StoredPlan | null, d: PlanDraft): PlanBody {
  const sameCampaigns = !!stored && equal([...stored.campaignIds].sort(), [...d.campaignIds].sort())
  return {
    name: d.name.trim(), campaignIds: d.campaignIds, windows: windowsToSave(stored?.windows, d.week), defaultTargetKey: d.rest || null, targetOverrides: valuesToSave(stored, d),
    timezone: d.timezone, portfolioId: d.portfolioId || null,
    // With other campaigns the server says the market again.
    ...(sameCampaigns && stored.marketplace ? { marketplace: stored.marketplace } : {}),
    ...(d.auto !== null && (!stored || d.auto !== stored.enabled) ? { enabled: d.auto } : {}),
  }
}
export const isDirty = (was: PlanDraft, now: PlanDraft) => !equal({ ...was, campaignIds: [...was.campaignIds].sort() }, { ...now, campaignIds: [...now.campaignIds].sort() })
