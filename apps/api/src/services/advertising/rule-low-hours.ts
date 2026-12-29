/**
 * The low and normal hours of a rule's `dayparting_apply` action: which of its weekly windows is in force now, and whether
 * the rule still wants a campaign low. One reading for the action (automation-action-handlers.ts) and for the low-bid
 * watch, which gives the bids back when nobody holds them low any more. Pure.
 */
export interface RuleWindow { day: number; start: string; end: string; adj: string }

const DOW_NAME: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
export function nowInTimezone(tz: string, now: Date = new Date()): { dow: number; hour: number } {
  let dowName = 'Mon', hourStr = '0'
  try {
    dowName = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now)
    hourStr = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hour12: false }).format(now)
  } catch { /* invalid tz → defaults */ }
  return { dow: DOW_NAME[dowName] ?? 1, hour: Number(hourStr) % 24 }
}

const hh = (t: string) => Number(String(t).split(':')[0])
// 2d (review 3.9) — an end of '00:00' is midnight at the end of the day (24), not its start: the builder offers no
// '24:00', so a window running to midnight never fired. An empty end stays 0 (never active).
const hhEnd = (t: string) => (String(t ?? '').trim() !== '' && hh(t) === 0 ? 24 : hh(t))

export const windowsOf = (action: Record<string, unknown>): RuleWindow[] => (Array.isArray(action.windows) ? action.windows : []) as RuleWindow[]

/** The window in force at this day and hour (the last one wins if overlapping): 'pause' = low bids, 'enable' = normal. */
export function activeRuleWindow(windows: readonly RuleWindow[], at: { dow: number; hour: number }): RuleWindow | undefined {
  return windows.filter((w) => w.day === at.dow && hh(w.start) <= at.hour && at.hour < hhEnd(w.end) && (w.adj === 'enable' || w.adj === 'pause')).pop()
}

export interface LowHoursRule { enabled: boolean; actions: unknown }

/**
 * Why this rule no longer holds a campaign low, in words; null while it still does. A rule with "normal bids" hours keeps
 * the campaign low until they begin (that is what it says); one without them means low in its low hours only.
 */
export function ruleLetGo(rule: LowHoursRule | null, campaignId: string, now: Date = new Date()): string | null {
  if (!rule) return 'the rule that lowered them was deleted'
  if (!rule.enabled) return 'the rule that lowered them is switched off'
  const actions = (Array.isArray(rule.actions) ? rule.actions : []) as Array<Record<string, unknown> & { type?: string; timezone?: string; campaignIds?: unknown }>
  // The stock guard's stops end when the product sells again, not with an hour (ads-low-bid-watch.service.ts).
  if (actions.some((a) => a.type === 'retail_guard')) return null
  const mine = actions.filter((a) => a.type === 'dayparting_apply' && windowsOf(a).some((w) => w.adj === 'pause'))
  if (!mine.length) return 'the rule that lowered them has no low hours any more'
  const covering = mine.filter((a) => Array.isArray(a.campaignIds) && (a.campaignIds as string[]).includes(campaignId))
  if (!covering.length) return 'the rule that lowered them no longer covers this campaign'
  for (const a of covering) {
    const active = activeRuleWindow(windowsOf(a), nowInTimezone(a.timezone ?? 'Europe/Rome', now))
    if (active?.adj === 'pause') return null
    if (!active && windowsOf(a).some((w) => w.adj === 'enable')) return null
  }
  return 'its low hours are over'
}
