/**
 * The pure half of the Budgets and Placements reads (./budgets.ts, ./places.ts, ./rules.ts). No database, no clock of its own.
 *
 *   scheduleState   what stands on ONE campaign of a budget schedule, from the schedule's own record (`lastApplied`) and what
 *                   became of its queued write. The list route counts the same records (advertising.routes.ts `bsDelivery`);
 *                   this names them, so a person sees which campaign, why, and who took it.
 *   ownBudget       the campaign's own budget: while a schedule holds it, the one from just before its hours.
 *   emptyGrid       in which hours of the week the money was gone, from the first full reading of each budget day.
 *   actorOf         who moved a budget or a place, from the actor string every write carries.
 */
import type { BSApplied } from '../../../jobs/ad-budget-schedule.job.js'

export type ScheduleWord = 'at' | 'way' | 'missed' | 'refused' | 'back' | 'you' | 'kept' | 'same'
export interface ScheduleState {
  campaignId: string
  /**
   * at       its write is at Amazon
   * way      it left Nexus, Amazon has not answered
   * missed   Amazon did not get it (the gate, or the send failed)
   * refused  Nexus did not take it
   * back     somebody or something else moved the budget: the schedule stepped back until its next hours
   * you      the same, and it was a person
   * kept     its hours are over and somebody had changed the budget: that change stays
   * same     the budget has the wanted value already
   */
  word: ScheduleWord
  why: string | null
  /** Who took it (`back`, `you`). */
  by: { kind: string; label: string; at: string | null } | null
  /** The value it set, or wants, in cents; and the budget from before its hours. */
  setCents: number | null
  beforeCents: number | null
  at: string | null
}
const NOT_LANDED = new Set(['SKIPPED', 'FAILED', 'CANCELLED'])
const RESTORE = '#restore'
const toCents = (v: unknown): number | null => { const n = Number(v); return v == null || !Number.isFinite(n) ? null : Math.round(n * 100) }

export function scheduleState(campaignId: string, r: BSApplied, queue: { syncStatus: string; errorMessage: string | null } | undefined): ScheduleState {
  const over = (r.windowKey ?? '').endsWith(RESTORE)
  const out: ScheduleState = {
    campaignId, word: 'same', why: r.error ?? null, by: r.overriddenBy ? { kind: r.overriddenBy.kind, label: r.overriddenBy.label, at: r.overriddenBy.at ?? null } : null,
    setCents: r.ownCents ?? toCents(r.budget), beforeCents: r.baseCents ?? null, at: r.at ?? null,
  }
  const is = (word: ScheduleWord, why = out.why): ScheduleState => ({ ...out, word, why })
  // A write that did not land counts first: the local budget may say otherwise.
  if (r.outboundQueueId && queue && NOT_LANDED.has(queue.syncStatus)) return is('missed', queue.errorMessage ?? out.why)
  if (r.state === 'refused' || r.state === 'failed') return is('refused')
  if (r.state === 'yielded') return is(over ? 'kept' : out.by?.kind === 'operator' ? 'you' : 'back')
  if (r.state === 'applied' && (!r.outboundQueueId || !queue)) return is('way')
  if (queue?.syncStatus === 'PENDING' || queue?.syncStatus === 'IN_PROGRESS') return is('way')
  if (queue?.syncStatus === 'SUCCESS') return is('at')
  return is('same')
}

/** The records of one schedule, campaigns it does not have any more left out. */
export function scheduleStates(campaigns: unknown, lastApplied: unknown, queue: ReadonlyMap<string, { syncStatus: string; errorMessage: string | null }>): ScheduleState[] {
  const last = (lastApplied ?? {}) as Record<string, BSApplied>
  return (Array.isArray(campaigns) ? campaigns as Array<{ id?: unknown }> : []).flatMap((c) => {
    const id = String(c?.id ?? ''), r = last[id]
    return id && r && typeof r === 'object' ? [scheduleState(id, r, r.outboundQueueId ? queue.get(r.outboundQueueId) : undefined)] : []
  })
}

/** While a schedule holds a campaign at the value it set, the campaign's own budget is the one from before its hours. */
export function ownBudgetCents(liveCents: number, records: ReadonlyArray<BSApplied | undefined>): number {
  for (const r of records) if (r && r.baseCents != null && r.ownCents != null && r.ownCents === liveCents && !(r.windowKey ?? '').endsWith(RESTORE)) return r.baseCents
  return liveCents
}

// ── who ───────────────────────────────────────────────────────────────────────────────────

export type MoverKind = 'you' | 'rule' | 'schedule' | 'plan' | 'manager' | 'pool' | 'brain' | 'claude' | 'other'
/** From the actor string of a write; `id` names the rule, schedule or plan when there is one. */
export function moverOf(actor: string | null | undefined): { kind: MoverKind; id: string | null } {
  const a = (actor ?? '').replace(/^(automation:)+/, 'automation:')
  if (!a) return { kind: 'other', id: null }
  if (a.startsWith('user:cron-budget-pool')) return { kind: 'pool', id: null }
  if (a.startsWith('user:') || a === 'operator') return { kind: 'you', id: null }
  if (/claude|mcp/i.test(a)) return { kind: 'claude', id: null }
  if (!a.startsWith('automation:')) return { kind: 'other', id: null }
  const rest = a.slice('automation:'.length), after = (prefix: string) => (rest.startsWith(prefix) ? rest.slice(prefix.length) || null : undefined)
  if (rest.startsWith('budget-manager')) return { kind: 'manager', id: null }
  if (rest.startsWith('budget-pool')) return { kind: 'pool', id: null }
  const schedule = after('budget-schedule-'); if (schedule !== undefined) return { kind: 'schedule', id: schedule }
  const plan = after('rank-defend-'); if (plan !== undefined) return { kind: 'plan', id: plan }
  if (rest.startsWith('brain') || rest.startsWith('ads-brain') || rest.startsWith('bid-brain')) return { kind: 'brain', id: null }
  const rule = after('rule-'); if (rule !== undefined) return { kind: 'rule', id: rule }
  return /^c[a-z0-9]{20,}$/.test(rest) ? { kind: 'rule', id: rest } : { kind: 'other', id: null }
}

// ── the hours without money ───────────────────────────────────────────────────────────────

/** One budget day (00:00 to 24:00 UTC) of one campaign: when all of it was spent, and when there was money again (a higher budget). */
export interface EmptyDay { campaignId: string; day: string; from: Date; to: Date | null }
export interface EmptyHours {
  /** Days with a reading. */
  days: number
  /** [page day 0 = Monday][hour]: on how many of 100 days at least one of the campaigns had no money left in that hour. */
  share: number[][]
  /** For each hour: how many campaigns had no money left, on an average day. */
  campaigns: number[]
}
const HOUR = 3_600_000
const utcDayKey = (d: Date) => d.toISOString().slice(0, 10)
/** Weekday (0 = Monday), hour and day of an instant in a time zone. */
export function clockIn(tz: string): (d: Date) => { day: number; hour: number; minute: number; key: string } {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  return (d) => {
    const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
    return { day: Math.max(0, names.indexOf(p.weekday!)), hour: Number(p.hour) % 24, minute: Number(p.minute), key: `${p.year}-${p.month}-${p.day}` }
  }
}
export function emptyGrid(empty: readonly EmptyDay[], watched: readonly string[], tz: string, now: Date): EmptyHours {
  const at = clockIn(tz)
  /** "day hour" → the campaigns without money then; "which weekday and hour" → how many days were watched. */
  const out = new Map<string, Set<string>>(), of = new Map<string, { day: number; hour: number }>()
  const seen = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  const days = [...new Set(watched)]
  for (const d of days) {
    const start = Date.parse(`${d}T00:00:00Z`)
    for (let h = 0; h < 24; h++) { const t = start + h * HOUR; if (t >= now.getTime()) break; const c = at(new Date(t)); seen[c.day]![c.hour]!++ }
  }
  for (const e of empty) {
    const start = Date.parse(`${e.day}T00:00:00Z`), end = Math.min(e.to?.getTime() ?? start + 24 * HOUR, start + 24 * HOUR, now.getTime())
    for (let h = 0; h < 24; h++) {
      const from = start + h * HOUR
      // An hour counts when most of it had no money.
      if (Math.min(end, from + HOUR) - Math.max(e.from.getTime(), from) < HOUR / 2) continue
      const c = at(new Date(from)), key = `${c.key} ${c.hour}`
      of.set(key, { day: c.day, hour: c.hour })
      out.set(key, (out.get(key) ?? new Set()).add(e.campaignId))
    }
  }
  const hits = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)), many = Array.from({ length: 24 }, () => 0)
  for (const [key, who] of out) { const c = of.get(key)!; hits[c.day]![c.hour]!++; many[c.hour]! += who.size }
  const watchedAt = (h: number) => seen.reduce((n, r) => n + r[h]!, 0)
  return {
    days: days.length,
    share: hits.map((r, d) => r.map((n, h) => (seen[d]![h] ? Math.min(100, Math.round((n / seen[d]![h]!) * 100)) : 0))),
    campaigns: many.map((n, h) => (watchedAt(h) ? Math.round((n / watchedAt(h)) * 10) / 10 : 0)),
  }
}
/** The middle moment of the day (in minutes, in the time zone) at which the money was gone; null without one. */
export function usualEmptyAt(days: readonly EmptyDay[], tz: string): number | null {
  if (!days.length) return null
  const at = clockIn(tz)
  // Counted from the start of the budget day, so 01:00 at night does not stand beside 23:00.
  const list = days.map((d) => d.from.getTime() - Date.parse(`${d.day}T00:00:00Z`)).sort((a, b) => a - b), middle = list[Math.floor((list.length - 1) / 2)]!
  const c = at(new Date(Date.parse(`${utcDayKey(days[days.length - 1]!.from)}T00:00:00Z`) + middle))
  return c.hour * 60 + c.minute
}

// ── before and after ──────────────────────────────────────────────────────────────────────

/** Two spans of whole days of the same length: before the first change, and the newest settled ones. Null when there are under 3 after it. */
export function beforeAfter(firstChange: Date, settledThrough: Date, most = 14): { days: number; before: [Date, Date]; after: [Date, Date] } | null {
  const DAY = 86_400_000, day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const start = day(firstChange), end = day(settledThrough), days = Math.min(most, Math.round((end - start) / DAY))
  if (days < 3) return null
  return { days, before: [new Date(start - days * DAY), new Date(start - DAY)], after: [new Date(end - (days - 1) * DAY), new Date(end)] }
}

// ── the places of a campaign ──────────────────────────────────────────────────────────────

export type PlaceKey = 'top' | 'rest' | 'page'
export const PLACE_KEYS: readonly PlaceKey[] = ['top', 'rest', 'page']
const PLACE_OF: Record<string, PlaceKey> = { PLACEMENT_TOP: 'top', PLACEMENT_REST_OF_SEARCH: 'rest', PLACEMENT_PRODUCT_PAGE: 'page' }
export const LANE_OF: Record<PlaceKey, string> = { top: 'PLACEMENT_TOP', rest: 'PLACEMENT_REST_OF_SEARCH', page: 'PLACEMENT_PRODUCT_PAGE' }

export interface PlanLevel { key: string; placement: string; biasPct: number | null; pause: boolean; lanes: unknown }
export type PlaceRange = Partial<Record<PlaceKey, { from: number; to: number }>>
const pctOf = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? Math.max(0, Math.min(900, Math.round(x))) : 0 }
/** What one level sets: a blend every place (0 where it names none); one place, that one, and 0 for the other of top and rest. Null = left as it is. */
export function levelPlaces(l: PlanLevel, own?: Record<string, unknown> | null): Record<PlaceKey, number | null> {
  const lanes = (Array.isArray(own?.lanes) ? own!.lanes : Array.isArray(l.lanes) ? l.lanes : []) as Array<{ placement?: unknown; biasPct?: unknown }>
  const named = lanes.filter((x) => PLACE_OF[String(x?.placement ?? '')])
  if (!l.pause && named.length) { const out = { top: 0, rest: 0, page: 0 } as Record<PlaceKey, number | null>; for (const x of named) out[PLACE_OF[String(x.placement)]!] = pctOf(x.biasPct); return out }
  const pct = own?.biasPct ?? l.biasPct, place = PLACE_OF[l.placement] ?? 'top'
  if (l.pause && pct == null) return { top: null, rest: null, page: null }
  return { top: 0, rest: 0, page: null, [place]: pctOf(pct) }
}
/** The lowest and highest % an hourly plan sets at each place over its week; a place it never sets is left out. */
export function planRange(plan: { windows: unknown; defaultTargetKey: string | null; targetOverrides: unknown }, levels: ReadonlyMap<string, PlanLevel>): PlaceRange {
  const rows = (Array.isArray(plan.windows) ? plan.windows : []) as Array<{ targetKey?: unknown }>
  const keys = new Set([...rows.map((w) => String(w?.targetKey ?? '')), plan.defaultTargetKey ?? ''].filter(Boolean)), own = (plan.targetOverrides ?? {}) as Record<string, Record<string, unknown> | undefined>
  const out: PlaceRange = {}
  for (const k of keys) {
    const l = levels.get(k)
    if (!l) continue
    const p = levelPlaces(l, own[k])
    for (const key of PLACE_KEYS) { const v = p[key]; if (v == null) continue; const r = out[key]; out[key] = r ? { from: Math.min(r.from, v), to: Math.max(r.to, v) } : { from: v, to: v } }
  }
  return out
}

/**
 * "Pay less in the weak places": every bid goes down by `lessPct`, and the % of the best place up by as much, so a click there
 * costs the same. Null when Amazon's highest (+900%) would not be enough.
 */
export function keepBest(nowPct: number, lessPct: number): number | null {
  const next = Math.round(((1 + nowPct / 100) / (1 - lessPct / 100) - 1) * 100)
  return next > 900 ? null : next
}
/** A bid that goes down, never under Amazon's lowest (2 cents). */
export const lowerBid = (cents: number, lessPct: number) => Math.max(2, Math.round(cents * (1 - lessPct / 100)))
