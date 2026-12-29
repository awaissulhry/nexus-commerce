/** A special day of a plan: from a moment to a moment one level, or a whole other week, in place of the plan's week. Pure. */
import { momentIn, weekOf, type Week } from './week'

export interface SpecialDraft { id?: string; name: string; startsAt: string; endsAt: string; windows: unknown; defaultTargetKey: string | null; enabled: boolean }
const HOUR = 3_600_000

/** One level all the time, or null when the special day has a week of its own. */
export const oneLevel = (s: Pick<SpecialDraft, 'windows' | 'defaultTargetKey'>): string | null => (Array.isArray(s.windows) && s.windows.length ? null : s.defaultTargetKey ?? null)
export const weekOfSpecial = (s: Pick<SpecialDraft, 'windows' | 'defaultTargetKey'>): { week: Week; rest: string } => ({ week: weekOf(s.windows), rest: s.defaultTargetKey ?? '' })

/** Hours of the special day (those still to come), and how many hold another level than the plan's week. */
export function specialHours(s: SpecialDraft, plan: { week: Week; rest: string }, timezone: string, now: Date = new Date()): { all: number; change: number; keys: string[]; nights: string[] } {
  const own = weekOfSpecial(s), from = Math.max(new Date(s.startsAt).getTime(), Math.floor(now.getTime() / HOUR) * HOUR), to = new Date(s.endsAt).getTime()
  const keys = new Set<string>(), nights = new Set<string>()
  let all = 0, change = 0
  for (let t = from; t < to && all < 24 * 400; t += HOUR) {
    const { day, hour } = momentIn(timezone, new Date(t)), k = own.week[day]![hour] || own.rest, was = plan.week[day]![hour] || plan.rest
    all++; keys.add(k)
    if (k !== was) change++
    if (hour >= 1 && hour < 5) nights.add(k)
  }
  return { all, change, keys: [...keys], nights: [...nights] }
}
/** Why it cannot be saved; null when it can. */
export function specialHeld(s: SpecialDraft): string | null {
  if (!s.name.trim()) return 'Give the special day a name first'
  const a = new Date(s.startsAt).getTime(), b = new Date(s.endsAt).getTime()
  if (Number.isNaN(a) || Number.isNaN(b)) return 'Choose from when, and to when'
  if (b <= a) return 'The end must come after the start'
  if (b <= Date.now()) return 'These days are over already'
  return s.defaultTargetKey === null && !(Array.isArray(s.windows) && s.windows.length) ? 'Choose what it does' : null
}
/** Special days that work in the same hours. Of two, the engine takes the one that began later. */
export const sameHours = (s: SpecialDraft, others: readonly SpecialDraft[]): SpecialDraft[] =>
  others.filter((o) => (s.id === undefined || o.id !== s.id) && o.enabled && new Date(o.startsAt).getTime() < new Date(s.endsAt).getTime() && new Date(o.endsAt).getTime() > new Date(s.startsAt).getTime())
