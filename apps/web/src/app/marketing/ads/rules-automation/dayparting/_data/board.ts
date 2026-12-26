/**
 * What the Hourly bids pages know, in one shape: the plans, their campaigns, the levels, what runs now. The answers of the
 * API become one `Plan` and one `CampaignRow` each, so the list, the windows and the page of one plan say the same.
 */
import { formatMoney } from '../../../_shell/adsMarkets'
import { levelIn, levelOf, type Level, type LevelRow, type Money, type OwnValues } from '../_model/levels'
import { splitValues, type StoredPlan } from '../_model/planDraft'
import { at, momentIn, nextChange, weekOf, type Moment, type Week } from '../_model/week'
import { planWorks, type Works } from '../_model/works'

export interface BoardCampaign {
  id: string; name: string; marketplace: string | null; currency: string | null; portfolioId: string | null; status: string; targeting: string | null
  spendCents?: number; salesCents?: number; orders: number; clicks: number; middleBidCents?: number | null
  whyNoWrite: string | null; outOfBudget: string | null
  today: { changes: number; lastAt: string | null; refusedAt: string | null; refusedWhy: string | null }
}
export interface BoardPlan extends StoredPlan { enabled: boolean; changedAt: string; lastLook: string | null; elsewhere: string[] }
export interface SpecialDay { id: string; groupId: string; name: string; startsAt: string; endsAt: string; enabled: boolean; defaultTargetKey?: string | null }
export interface Engine { sets: boolean; state: 'on' | 'stopped' | 'ask' | 'off'; why: string | null }
export interface Board {
  now: string; windowDays: number; engine: Engine; test: boolean; plans: BoardPlan[]; campaigns: BoardCampaign[]
  strays: Array<{ id: string; name: string; marketplace: string | null; status: string }>
  own: Record<string, Record<string, unknown>>
  events: SpecialDay[]; today: { changes: number; byHour: number[] }
}
/** `GET /advertising/rank-runtime`, the part these pages read. */
export interface Runtime {
  /** How far the clock of the server is from the clock of the database, which the plans follow. */
  clock?: { skewMinutes?: number }
  campaigns: Array<{
    campaignId: string; activeTargetKey: string | null; eventName: string | null; scheduleEnabled: boolean; lastEvaluatedAt: string | null
    livePlacement: { top: number | null; rest: number | null; product: number | null }
    mode: { kind: string; label: string; detail: string }
    ceiling: { capPct: number | null; binding: boolean; baseAlone?: boolean; maxCpcCents: number | null; label: string } | null
  }>
}
export type RuntimeRow = Runtime['campaigns'][number]
export interface ScopeOptions {
  portfolios: Array<{ externalPortfolioId: string; name: string }>
  productLines: Array<{ id: string; sku: string; name: string; variations: number; campaigns: string[] }>
}

export interface Sums { spend: number | null; sales: number | null; orders: number; clicks: number; currency: string | null; mixed: boolean }
export interface CampaignRow {
  id: string; c: BoardCampaign; plan: Plan | null
  /** Its level now, with its own value over the plan's; null when no plan sets it. */
  level: Level | null
  own: OwnValues | null
  run: RuntimeRow | null
}
export interface Plan {
  id: string; name: string; on: boolean; timezone: string; stored: BoardPlan
  week: Week; rest: string; now: Moment
  /** Each level as this plan uses it (its own values over the standard), and those values alone. */
  levels: Level[]
  own: OwnValues
  members: BoardCampaign[]
  /** Campaigns it holds that the list does not have any more (archived, or another kind of ad). */
  strays: Board['strays']
  size: number
  markets: string[]
  portfolio: string
  sums: Sums
  middleBid: number | null
  works: Works
  next: ReturnType<typeof nextChange>
  special: SpecialDay[]
  capped: number
  changedAt: string
}

export const statusOf = (s: string) => (/^paused$/i.test(s) ? 'paused' : /^(enabled|active)$/i.test(s) ? 'enabled' : /^archived$/i.test(s) ? 'archived' : 'other') as 'enabled' | 'paused' | 'archived' | 'other'
export const cents = (v: number | null | undefined, currency: string | null | undefined, digits = 2) => (v == null ? '–' : formatMoney(v / 100, currency, digits))
export const moneyIn = (currency: string | null): Money => (v) => (currency ? formatMoney(v / 100, currency, 2) : (v / 100).toFixed(2))
export const acosOf = (s: { spend: number | null; sales: number | null }) => (s.spend && s.sales ? (s.spend / s.sales) * 100 : null)

export function sumsOf(cs: readonly BoardCampaign[]): Sums {
  const used = cs.filter((c) => (c.spendCents ?? 0) > 0 || (c.salesCents ?? 0) > 0), currencies = [...new Set((used.length ? used : cs).map((c) => c.currency))]
  const seen = cs.every((c) => c.spendCents !== undefined), mixed = currencies.length > 1
  const add = (f: (c: BoardCampaign) => number) => cs.reduce((a, c) => a + f(c), 0)
  return { spend: seen && !mixed ? add((c) => c.spendCents!) : null, sales: seen && !mixed ? add((c) => c.salesCents ?? 0) : null, orders: add((c) => c.orders), clicks: add((c) => c.clicks), currency: mixed ? null : currencies[0] ?? null, mixed }
}
/** The normal bid in the middle of a plan: the middle one of its campaigns' middles; none when they pay in two kinds of money. */
export function middleOf(cs: readonly BoardCampaign[]): number | null {
  const bids = cs.flatMap((c) => c.middleBidCents ?? []).sort((a, b) => a - b)
  return bids.length && new Set(cs.map((c) => c.currency)).size === 1 ? bids[Math.floor((bids.length - 1) / 2)]! : null
}

const ENGINE_WHY: Record<Engine['state'], string> = {
  on: '', stopped: 'Nexus is stopped, so no plan sets anything now.', ask: 'Amazon is on “Ask me”, so plans set nothing by themselves.', off: 'The hourly plans are switched off for this business, so none sets anything.',
}
export const engineWords = (e: Engine) => (e.sets ? null : ENGINE_WHY[e.state] || 'No plan sets anything now.')

export function plansOf(board: Board, rows: readonly LevelRow[], runtime: Runtime | null, options: ScopeOptions | null, now: Date): { plans: Plan[]; campaigns: CampaignRow[] } {
  const byId = new Map(board.campaigns.map((c) => [c.id, c])), away = new Map(board.strays.map((c) => [c.id, c])), byKey = new Map(rows.map((r) => [r.key, r]))
  const run = new Map((runtime?.campaigns ?? []).map((r) => [r.campaignId, r])), folder = new Map((options?.portfolios ?? []).map((p) => [p.externalPortfolioId, p.name]))
  const planOf = new Map<string, Plan>(), ownOf = new Map<string, CampaignRow['own']>()
  const plans = board.plans.map((stored): Plan => {
    const { plan: planOwn, campaigns: ownValues } = splitValues(stored.values, stored.campaignIds)
    const members = stored.campaignIds.flatMap((id) => byId.get(id) ?? []), moment = momentIn(stored.timezone, now), week = weekOf(stored.windows), rest = stored.defaultTargetKey ?? ''
    const special = board.events.filter((e) => e.groupId === stored.id), folders = [...new Set(members.map((c) => c.portfolioId ?? ''))]
    const refused = members.filter((c) => c.today.refusedAt), closed = members.filter((c) => c.whyNoWrite), capped = members.filter((c) => run.get(c.id)?.ceiling?.binding).length
    const plan: Plan = {
      id: stored.id, name: stored.name, on: stored.enabled, timezone: stored.timezone, stored, week, rest, now: moment,
      levels: rows.map((r) => levelOf(r, planOwn[r.key])), own: planOwn, members, strays: stored.campaignIds.flatMap((id) => away.get(id) ?? []), size: stored.campaignIds.length,
      markets: [...new Set([...members, ...stored.campaignIds.flatMap((id) => away.get(id) ?? [])].flatMap((c) => c.marketplace ?? []))].sort(),
      portfolio: stored.portfolioId ? folder.get(stored.portfolioId) ?? 'Whole portfolio' : folders.length === 1 && folders[0] ? folder.get(folders[0]) ?? '' : folders.length > 1 ? 'Several portfolios' : '',
      sums: sumsOf(members), middleBid: middleOf(members), next: nextChange(week, rest, moment), special, capped, changedAt: stored.changedAt,
      works: planWorks({
        on: stored.enabled, campaigns: members.length, lastLook: stored.lastLook, refused: refused.length, refusedWhy: refused.find((c) => c.today.refusedWhy)?.today.refusedWhy,
        closed: closed.length, closedWhy: closed[0]?.whyNoWrite, outOfBudget: members.filter((c) => c.outOfBudget).length, capped, elsewhere: stored.elsewhere.length, engine: engineWords(board.engine),
      }, now.getTime()),
    }
    for (const id of stored.campaignIds) { planOf.set(id, plan); ownOf.set(id, ownValues[id] ?? null) }
    return plan
  })
  const campaigns = board.campaigns.map((c): CampaignRow => {
    const plan = planOf.get(c.id) ?? null, own = plan ? ownOf.get(c.id) ?? null : board.own[c.id] ? (board.own[c.id] as OwnValues) : null
    const live = run.get(c.id) ?? null, key = plan ? (live?.eventName ? live.activeTargetKey ?? '' : at(plan.week, plan.rest, plan.now.day, plan.now.hour)) : ''
    const row = byKey.get(key), planLevel = plan ? levelIn(plan.levels, key) : null
    return { id: c.id, c, plan, own, run: live, level: plan ? (row && own?.[key] ? levelOf(row, plan.own[key], own[key]) : planLevel) : null }
  })
  return { plans, campaigns }
}
/** The level a plan holds in this hour. */
export const levelNow = (p: Plan) => levelIn(p.levels, at(p.week, p.rest, p.now.day, p.now.hour))
/** Only the plans and campaigns of these markets; a plan of two markets shows in both, one without a campaign in all. */
export const inMarkets = (markets: readonly string[] | null) => {
  const code = (m: string | null) => (m === 'UK' ? 'GB' : m), on = new Set((markets ?? []).map(code))
  const has = (m: string | null) => !markets || (!!m && on.has(code(m)))
  return { plan: (p: Plan) => !p.markets.length || p.markets.some(has), campaign: (c: { marketplace: string | null }) => has(c.marketplace) }
}
