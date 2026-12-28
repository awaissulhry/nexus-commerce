/** `GET /advertising/money-pages/budgets` and the reads beside it, and what the page makes of them: each schedule with its week, its campaigns, what it does now and what comes next. Pure. */
import { budgetDayKey } from '@nexus/shared/ads-budget-day'
import { oneCurrency } from '../../../_parts/money/format'
import { momentIn, nextChange, type Moment, type Week } from '../../dayparting/_model/week'
import { budgetAt, type DayLimit, type MoneyLevel } from '../_model/levels'
import { draftOf, type Draft, type StoredSchedule } from '../_model/schedule'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import type { JustMoved } from '../../../_parts/money/justMoved'

export interface NoWrite { kind: 'read' | 'closed'; why: string }
export interface Camp {
  id: string; name: string; program: 'sp' | 'sb' | 'sd'; marketplace: string | null; currency: string | null; portfolioId: string | null; status: string; targeting: string | null
  /** Money is left out for a person who may not see it. */
  budgetCents?: number; ownBudgetCents?: number; startCents?: number | null; minCents?: number | null; maxCents?: number | null; spendCents?: number; salesCents?: number; limitAcosPct?: number | null; limitAcosTax?: AdsTaxPair
  orders: number; clicks: number; spent7d: boolean; noWrite: NoWrite | null; locked: boolean; lowSince: string | null; outNow: boolean; outWhy: string | null
}
export type Word = 'at' | 'way' | 'missed' | 'refused' | 'back' | 'you' | 'kept' | 'same'
export interface CampState { campaignId: string; word: Word; why: string | null; by: { kind: string; label: string; at: string | null } | null; setCents?: number | null; beforeCents?: number | null; at: string | null }
export interface BoardSchedule extends StoredSchedule { changedAt: string; madeAt: string; lastLook: string | null; states: CampState[] }
export type MoverKind = 'you' | 'rule' | 'schedule' | 'plan' | 'manager' | 'pool' | 'brain' | 'claude' | 'other'
export interface Move { campaignId: string; day: string; kind: MoverKind; id: string | null; name: string | null; changes: number; today: number; landed: number; lost: number; last: string }
export interface Board {
  now: string; test: boolean; engine: { sets: boolean; state: 'on' | 'stopped' | 'ask' | 'off' }; dayLimit: DayLimit
  campaigns: Camp[]; schedules: BoardSchedule[]; moves: Move[]
}
export interface RunsOut { days: number; from: string | null; to: string | null; usable: number; rows: Array<{ campaignId: string; days: number; of: number; topPct: number; guessed: boolean; minute: number | null; exact: boolean; emptySince: string | null; nextCents?: number; /** Its budget was changed in the last days: these empty days are of before that. */ moved?: JustMoved | null }> }
export interface EmptyHours { from: string; asked: number; days: number; share: number[][]; campaigns: number[] }
/** `GET /advertising/dayparting/heatmap` */
export interface HoursRead { from: string; to: string; windowDays: number; hasData: boolean; cells: Array<{ dow: number; hour: number; costCents?: number; salesCents?: number; orders: number; clicks: number; impressions: number }> }
export interface Options { portfolios: Array<{ externalPortfolioId: string; name: string }>; productLines: Array<{ id: string; sku: string; name: string; variations: number; campaigns: string[] }> }

export type Phase = 'off' | 'waits' | 'on' | 'out' | 'over'
export interface Plan {
  id: string; name: string; on: boolean; stored: BoardSchedule; week: Week; levels: MoneyLevel[]; draft: Draft; odd: string[]
  /** Its campaigns the board knows; `gone`: archived ones, or of an account that is gone. */
  camps: Camp[]; gone: string[]; size: number; markets: string[]; currency: string | null
  /** The own budgets of its campaigns, in cents; empty for a person who may not see money. */
  owns: number[]
  phase: Phase; now: Moment; level: MoneyLevel | null; next: ReturnType<typeof nextChange>; states: Map<string, CampState>; changes7d: number
}
export const ownOf = (c: Camp): number | null => c.ownBudgetCents ?? c.budgetCents ?? null

/** Off · not begun · runs · a date left out · its last day is over: by the budget day of Amazon, as the engine counts. */
export function phaseOf(s: Pick<StoredSchedule, 'enabled' | 'startDate' | 'endDate' | 'neverExpire'>, out: ReadonlyArray<{ from: string; to: string }>, now: Date): Phase {
  const today = budgetDayKey(now)
  if (!s.neverExpire && s.endDate && s.endDate.slice(0, 10) < today) return 'over'
  if (!s.enabled) return 'off'
  if (s.startDate && s.startDate.slice(0, 10) > today) return 'waits'
  return out.some((o) => o.from <= today && o.to >= today) ? 'out' : 'on'
}
/** Factors for whole days count the budget day of Amazon (UTC); hours count on the schedule's own clock. */
export const clockOfSchedule = (s: Pick<StoredSchedule, 'type' | 'timezone'>) => (s.type === 'budget-multiplier' ? 'UTC' : s.timezone || 'Europe/Rome')

export function plansOf(b: Board): Plan[] {
  const now = new Date(b.now), byId = new Map(b.campaigns.map((c) => [c.id, c])), moved = new Map<string, number>()
  for (const m of b.moves) if (m.kind === 'schedule' && m.id) moved.set(m.id, (moved.get(m.id) ?? 0) + m.changes)
  return b.schedules.map((s): Plan => {
    const { draft, odd } = draftOf(s), ids = draft.campaigns.map((c) => c.id), camps = ids.flatMap((id) => byId.get(id) ?? []), phase = phaseOf(s, draft.out, now), moment = momentIn(clockOfSchedule(s), now)
    const key = phase === 'on' ? draft.week[moment.day]![moment.hour]! : ''
    return {
      id: s.id, name: s.name, on: s.enabled, stored: s, week: draft.week, levels: draft.levels, draft, odd, camps, gone: draft.campaigns.filter((c) => !byId.has(c.id)).map((c) => c.name || c.id), size: ids.length,
      markets: [...new Set([...camps.map((c) => c.marketplace), ...draft.campaigns.filter((c) => !byId.has(c.id)).map((c) => c.marketplace)].filter((m): m is string => !!m))].sort(), currency: oneCurrency(camps),
      owns: camps.flatMap((c) => ownOf(c) ?? []), phase, now: moment, level: key ? draft.levels.find((l) => l.key === key) ?? null : null, next: phase === 'on' ? nextChange(draft.week, '', moment) : null,
      states: new Map(s.states.map((x) => [x.campaignId, x])), changes7d: moved.get(s.id) ?? 0,
    }
  })
}
export const levelIn = (p: Pick<Plan, 'levels'>, key: string) => (key ? p.levels.find((l) => l.key === key) ?? null : null)
export const total = (owns: readonly number[]) => owns.reduce((a, b) => a + b, 0)
export const sumAt = (p: Pick<Plan, 'owns'>, l: MoneyLevel | null) => p.owns.reduce((a, o) => a + budgetAt(l, o), 0)
/** The budgets as they stand now (a campaign the schedule stepped back from has another one). */
export const sumNow = (p: Pick<Plan, 'camps'>) => p.camps.reduce((a, c) => a + (c.budgetCents ?? 0), 0)
/** The highest total of a day of the week, and what a whole week can cost more, at most. */
export const dayMost = (row: readonly string[], levels: readonly MoneyLevel[], owns: readonly number[]) => owns.reduce((a, o) => a + Math.max(...row.map((k) => budgetAt(levels.find((l) => l.key === k), o))), 0)
export const weekMore = (week: Week, levels: readonly MoneyLevel[], owns: readonly number[]) => week.reduce((a, r) => a + dayMost(r, levels, owns) - total(owns), 0)

/** Only the campaigns and schedules of these markets; a schedule whose market nobody knows is never hidden. */
export const inMarkets = (markets: readonly string[] | null) => {
  const code = (m: string | null) => (m === 'UK' ? 'GB' : m), on = new Set((markets ?? []).map(code)), has = (m: string | null) => !markets || (!!m && on.has(code(m)))
  return { camp: (c: { marketplace: string | null }) => has(c.marketplace), plan: (p: Pick<Plan, 'markets'>) => !p.markets.length || p.markets.some(has) }
}
