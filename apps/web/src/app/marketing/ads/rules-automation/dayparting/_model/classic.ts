/**
 * An hourly schedule made with the builder of before the levels (an automation with the action `dayparting-schedule`), read
 * as a new plan: its "pause" hours become Min bid, because a plan never pauses a campaign. The old schedule itself is not
 * touched. Pure.
 */
import type { PlanDraft } from './planDraft'
import { dayOf, emptyWeek, paint } from './week'

interface ClassicWindow { day?: number; start?: string | number; end?: string | number; adj?: string }
export interface ClassicSchedule { name?: string; actions?: Array<{ type?: string; timezone?: string; campaigns?: Array<string | { id?: string }>; windows?: ClassicWindow[] }> }

const hourOf = (v: string | number | undefined, or: number) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').split(':')[0]); return Number.isFinite(n) && String(v ?? '') !== '' ? n : or }
export function classicDraft(rule: ClassicSchedule, start: PlanDraft, known: ReadonlySet<string>): PlanDraft {
  const action = (Array.isArray(rule.actions) ? rule.actions : []).find((a) => a.type === 'dayparting-schedule')
  let week = emptyWeek()
  for (const w of action?.windows ?? []) {
    // As it runs: of two rows on one hour the later one counts, and an end of 00:00 is midnight.
    if (!w.adj || typeof w.day !== 'number') continue
    const from = hourOf(w.start, -1), to = hourOf(w.end, -1) || 24
    if (from < 0 || to < 0) continue
    week = paint(week, w.adj === 'pause' ? 'pause' : '', (d, h) => d === dayOf(w.day!) && h >= from && h < to)
  }
  const campaigns = (action?.campaigns ?? []).flatMap((c) => (typeof c === 'string' ? c : c?.id ?? [])).filter((id) => known.has(id))
  return { ...start, name: rule.name ?? '', week, campaignIds: campaigns, timezone: action?.timezone || start.timezone }
}
