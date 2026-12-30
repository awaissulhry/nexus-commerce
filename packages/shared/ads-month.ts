/**
 * ads-month.ts — the ads money of ONE month: what each channel may cost in each market, what it cost so far, and where the
 * month ends. The API answers with these types (GET /api/advertising/money-pages/month …) and the web reads them; the
 * arithmetic both sides use stands here, so a number is counted in one place.
 *
 * THE RULES
 *   · A month and its days are budget days (ads-budget-day.ts): 00:00 to 24:00 UTC.
 *   · Today is never counted: a shop tells the cost of a day the next morning. A day nobody read is null, not zero.
 *   · Money of two currencies is never added. `sumByCurrency` gives one amount for each.
 *   · A budget of 0 is no budget at all (null), as the engine reads it.
 *   · A money key with `?` is not there for a person who may not see it (ads-manager.ts): that is not "nobody set one", which is null.
 *   · eBay has no month budgets: it has ONE limit per market that stands for every month, and at the limit only Nexus stops.
 */
import { budgetDayStart } from './ads-budget-day.js'

export type AdsMonthKind = 'past' | 'now' | 'next'
/** `pct`: the part of the month's money this day may use. Empty list: the same every day. */
export interface AdsMonthDay { day: number; pct: number }

/** What is saved for one market and one month. */
export interface AdsMonthPlan {
  id: string | null
  /** null: no budget is set, so nothing guards the month. */
  budgetCents?: number | null
  /** Keep the pace. null: the channel has no such helper. */
  pace: boolean | null
  /** Stop at the limit. */
  stop: boolean
  calendar: AdsMonthDay[]
}

export interface AdsMonthRow {
  /** The place (`amazon-IT`); a second budget inside a market carries its own word: `amazon-IT#gifts`. */
  id: string
  place: string
  channel: string
  market: string
  /** "Italy". */
  name: string
  currency: string | null
  /** The word of a second budget inside this market. No helper reads it: it is only counted. */
  tag: string | null
  /** `standing`: one limit for every month (eBay); `plan` and `next` are then the same number. */
  standing: boolean
  plan: AdsMonthPlan
  /** The month after; null when the answer is not about this month. */
  next: AdsMonthPlan | null
  /** The month before. */
  last: { spendCents?: number | null; budgetCents?: number | null }
  /** The market's own month limit in the ads settings (Amazon): it stops the market too, whatever the switch here says. */
  settingsLimitCents?: number | null
  /** What the read days of the month cost; null: no day of it was read. */
  spendCents?: number | null
  /** One entry for each finished day, the first day first; null: that day was not read. */
  dailySpendCents?: Array<number | null>
  campaigns: number
  /** Of them those with a budget a day: an eBay campaign that pays a rate has none. */
  withBudget: number
  /** Campaigns with a lowest or a highest budget of their own. */
  withLimit: number
  /** Sponsored Products campaigns that are on and that Nexus may not change, although it may write in this market. */
  closed: number
  /** Why Nexus changes nothing here; null when it may. */
  noWrite: string | null
  /** The helper holds this many campaigns on very low bids now, because the month is at its limit. */
  stopped: { since: string; campaigns: number } | null
  /** eBay: since when the limit of this month holds this market. Nexus changes nothing there, and a person neither; the ads go on. */
  heldSince?: string | null
  /** With `heldSince`: a person has stopped all of eBay too, so no other market goes on, and the 1st alone does not start this one. */
  shopStopped?: true
  /**
   * Campaigns that nothing stops at the limit: they go on. `dayCents`: what they cost a day, over the last 7 finished days that were read; null: none of
   * those was. `kept`: of them, those that somebody switched on again after Nexus had paused them; `closed`: those that Nexus may not change. null as a whole:
   * there is no such campaign here, or the month is not this one.
   */
  goesOn: { campaigns: number; dayCents?: number | null; kept?: number; closed?: number } | null
  /** Sponsored Brands and Display at the limit. Not there: the shop has no such switch, or the month is not this one. */
  brands?: AdsMonthBrands | null
}
export interface AdsMonthBrands {
  /** "Pause Brands at the limit" of this market. */
  on: boolean
  /** Campaigns that are on now, and that the switch pauses at the limit. */
  campaigns: number
  /** Those that Nexus holds off now, because of the limit. */
  paused: AdsMonthPaused | null
  /** Paused at a limit, and off still because somebody chose that: Nexus does not switch them on again. `since`: off since. Not there: none. */
  keptOff?: Array<{ id: string; name: string; since: string }>
}
export interface AdsMonthPaused {
  since: string
  campaigns: Array<{ id: string; name: string; since: string; /** Amazon has it off (false: Nexus still asks). */ arrived: boolean; /** Its way back has begun, and Amazon does not have it yet. */ coming: boolean; /** … for longer than a day. */ late: boolean; /** Nobody knows who switched it off, Nexus or a person: it stays off until a person chooses. */ asks?: true }>
  /** `2027-01-01`: the day they come back by themselves. */
  backOn: string
}

/**
 * on        it works for real
 * ask       the main switch is on "ask me": it starts nothing new and only gives back what it put low
 * test      it works, and nothing leaves Nexus
 * watch     it only counts
 * stopped   everything is stopped: very low bids still land at a limit, all else waits
 * off       it does not run
 * unknown   nobody could read it
 */
export type AdsMonthEngineState = 'on' | 'ask' | 'test' | 'watch' | 'stopped' | 'off' | 'unknown'
export interface AdsMonthEngine {
  state: AdsMonthEngineState
  /** The server's own sentence: why it is so. */
  why: string | null
  lastLookAt: string | null
  /** null: nobody knows when it looks next (it is off, or its clock is not the usual one). */
  nextLookAt: string | null
}

export interface AdsMonthAnswer {
  /** `2026-12`. */
  month: string
  kind: AdsMonthKind
  days: number
  /** Finished days of the month: 0 on the 1st, all of them once it is over. */
  done: number
  /** The first month anything is known of; there is nothing to open before it. */
  firstMonth: string
  /** Changes stay in Nexus: the whole installation is in test mode. */
  test: boolean
  engine: AdsMonthEngine
  rows: AdsMonthRow[]
}

// ── months and days ─────────────────────────────────────────────────────────────

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export const isAdsMonth = (m: string): boolean => MONTH.test(m)
const partsOf = (month: string): [number, number] => { const [y, m] = month.split('-').map(Number); return [y!, m!] }
const keyOf = (y: number, m: number): string => { const d = new Date(Date.UTC(y, m - 1, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` }

export const adsMonthOf = (at: Date): string => budgetDayStart(at).toISOString().slice(0, 7)
/** `n` months after (or, negative, before). */
export const adsMonthPlus = (month: string, n: number): string => { const [y, m] = partsOf(month); return keyOf(y, m + n) }
export const adsMonthDays = (month: string): number => { const [y, m] = partsOf(month); return new Date(Date.UTC(y, m, 0)).getUTCDate() }
/** Which day of the week the 1st is: 0 = Monday. */
export const adsMonthFirstWeekday = (month: string): number => { const [y, m] = partsOf(month); return (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7 }
export const adsMonthKind = (month: string, at: Date): AdsMonthKind => { const now = adsMonthOf(at); return month === now ? 'now' : month < now ? 'past' : 'next' }
/** How many days of the month are over. */
export const adsMonthDone = (month: string, at: Date): number => { const kind = adsMonthKind(month, at); return kind === 'past' ? adsMonthDays(month) : kind === 'next' ? 0 : budgetDayStart(at).getUTCDate() - 1 }

// ── where the month ends ──────────────────────────────────────────────────────────

export interface AdsMonthOutlook {
  /** Days with a number, and what one of them cost in the middle; null: no day was read. */
  readDays: number
  perDayCents: number | null
  /** Where the month ends when every day costs what a read day cost: a straight line, no stop counted. */
  lineCents: number | null
  /** The same with the stop: when something stops the market at its limit, only what goes on there comes on top (`goesOnDayCents`). */
  endsCents: number | null
  /** The line against the budget: over (positive) or under (negative); null without a budget. */
  overCents: number | null
  /** The day on which the budget is used up; null: it lasts, or there is no budget. */
  emptyDay: number | null
  /** What each day that is left may cost; null without a budget. */
  leftPerDayCents: number | null
}

export interface OutlookInput {
  days: number
  done: number
  dailySpendCents?: readonly (number | null)[]
  /** The limit in force: the lower of the month's budget and the limit of the settings. */
  capCents: number | null
  /** Something really stops the ads at the limit. */
  stops: boolean
  /** What the campaigns that no stop reaches cost a day (AdsMonthRow.goesOn). */
  goesOnDayCents?: number | null
}
export function adsMonthOutlook(x: OutlookInput): AdsMonthOutlook {
  const read = (x.dailySpendCents ?? []).slice(0, x.done).filter((v): v is number => v != null)
  const spent = read.reduce((a, b) => a + b, 0), cap = x.capCents != null && x.capCents > 0 ? x.capCents : null
  const left = x.days - x.done
  const leftPerDayCents = cap == null || left <= 0 ? null : Math.max(0, Math.round((cap - spent) / left))
  if (!read.length) return { readDays: 0, perDayCents: null, lineCents: null, endsCents: null, overCents: null, emptyDay: null, leftPerDayCents }
  const rate = spent / read.length, line = Math.round(rate * x.days)
  // The day it is used up: seen on the real days first, then on the line.
  let run = 0, emptyDay: number | null = null
  if (cap != null) for (let d = 1; d <= x.days; d++) { run += d <= x.done ? x.dailySpendCents?.[d - 1] ?? rate : rate; if (run >= cap) { emptyDay = d; break } }
  // After the day of the limit only those go on that no stop reaches. Never past the line itself.
  const after = emptyDay == null ? 0 : (x.goesOnDayCents ?? 0) * (x.days - Math.max(emptyDay, x.done))
  return {
    readDays: read.length, perDayCents: Math.round(rate), lineCents: line,
    endsCents: cap != null && x.stops ? Math.max(spent, Math.min(cap + after, line), Math.min(spent + after, line)) : line,
    overCents: cap == null ? null : line - cap, emptyDay, leftPerDayCents,
  }
}

/** The end of the month when each day that is left costs what the last `n` read days did. */
export function adsMonthEndAt(x: Pick<OutlookInput, 'days' | 'done' | 'dailySpendCents'>, n: number): number | null {
  const read = (x.dailySpendCents ?? []).slice(0, x.done).filter((v): v is number => v != null)
  if (!read.length) return null
  const last = read.slice(-n), rate = last.reduce((a, b) => a + b, 0) / last.length
  return Math.round(read.reduce((a, b) => a + b, 0) + rate * (x.days - read.length))
}

/** The limit that counts: the lower of the budget here and the limit in the settings. */
export const adsMonthCap = (r: Pick<AdsMonthRow, 'plan' | 'settingsLimitCents'>): number | null => {
  const all = [r.plan.budgetCents, r.settingsLimitCents].filter((v): v is number => v != null && v > 0)
  return all.length ? Math.min(...all) : null
}
/** Does something stop the ads of this market at its limit? On eBay only Nexus stops, the ads go on. */
export const adsMonthStops = (r: Pick<AdsMonthRow, 'plan' | 'settingsLimitCents' | 'standing' | 'noWrite' | 'tag'>): boolean =>
  !r.standing && !r.noWrite && !r.tag && ((r.plan.stop && r.plan.budgetCents !== null) || r.settingsLimitCents != null)

/** Where the ads of this market stop: the budget, when "Stop at the limit" is on, and the limit in the settings, the lower one. null: nothing stops them. */
export const adsMonthStopAt = (r: Pick<AdsMonthRow, 'plan' | 'settingsLimitCents' | 'standing' | 'noWrite' | 'tag'>): number | null =>
  (adsMonthStops(r) ? adsMonthCap({ plan: r.plan.stop ? r.plan : { ...r.plan, budgetCents: null }, settingsLimitCents: r.settingsLimitCents }) : null)

/**
 * A market is "too fast" when its line goes past the limit by more than one part in a hundred: a line is a guess, and a
 * warning for a few cents would be noise.
 */
export const adsMonthFits = (o: Pick<AdsMonthOutlook, 'overCents'>, capCents: number | null): boolean => o.overCents == null || capCents == null || o.overCents <= Math.max(100, capCents / 100)

// ── the money of each day ─────────────────────────────────────────────────────────

/** The part of each day, 1 to `days`, adding up to 100. No calendar: the same every day. */
export function adsMonthParts(calendar: readonly AdsMonthDay[], days: number): number[] {
  const own = Array.from({ length: days }, (_, i) => calendar.find((c) => c.day === i + 1)?.pct)
  if (!own.some((v) => v != null && v > 0)) return Array<number>(days).fill(100 / days)
  const raw = own.map((v) => Math.max(0, v ?? 0)), sum = raw.reduce((a, b) => a + b, 0)
  return raw.map((v) => (v / sum) * 100)
}
/** Weights to a calendar of whole days that adds up to exactly 100 (two decimals; the last day takes the rest). */
export function adsMonthCalendar(weights: readonly number[]): AdsMonthDay[] {
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0)
  if (!(sum > 0)) return []
  const out = weights.map((w, i) => ({ day: i + 1, pct: Math.round((Math.max(0, w) / sum) * 10_000) / 100 }))
  const last = [...out].reverse().find((d) => d.pct > 0)!
  last.pct = Math.round((last.pct + 100 - out.reduce((a, d) => a + d.pct, 0)) * 100) / 100
  return out
}

// ── sums ───────────────────────────────────────────────────────────────────────

/** One amount for each currency, the biggest first. A null amount adds nothing; a row without a currency is left out. */
export function sumByCurrency<T extends { currency: string | null }>(rows: readonly T[], of: (r: T) => number | null): Array<{ currency: string; cents: number }> {
  const out = new Map<string, number>()
  for (const r of rows) { const v = of(r); if (r.currency && v != null) out.set(r.currency, (out.get(r.currency) ?? 0) + v) }
  return [...out].map(([currency, cents]) => ({ currency, cents })).sort((a, b) => b.cents - a.cents || a.currency.localeCompare(b.currency))
}

// ── the next look of the helpers ───────────────────────────────────────────────────

/**
 * down · up   the budget goes there
 * refused     more than a budget may move in one day: nothing is sent, also not the allowed part
 * closed      Nexus may not change this campaign
 * brain       the Brain, or a lock of a person, holds this budget
 * person      a change of a person is on its way: the helper steps back
 * same        nothing to change
 */
export type AdsLookDoes = 'down' | 'up' | 'refused' | 'closed' | 'brain' | 'person' | 'same'
export interface AdsNextLookLine { id: string; name: string; spendCents?: number | null; budgetCents?: number; nextCents?: number | null; does: AdsLookDoes; why: string }
export interface AdsNextLookMarket {
  place: string
  name: string
  currency: string | null
  /** Keep the pace has something to do here now. */
  acts: boolean
  paceOn: boolean
  /** All campaigns together may cost this today. */
  todayCents?: number | null
  leftCents?: number | null
  daysLeft: number
  /** Campaigns that get very low bids, and campaigns that get their bids back. */
  stops: number
  givesBack: number
  /** Campaigns that are paused, because very low bids do not stop them. */
  pauses?: number
  /** Their names. */
  pausing?: string[]
  noWrite: string | null
  lines: AdsNextLookLine[]
}
export interface AdsNextLook { markets: AdsNextLookMarket[] }

// ── limits by product ───────────────────────────────────────────────────────────

/** The month limit of one product (or category) in one market, and what it cost. Only Sponsored Products count. */
export interface AdsMonthLimit {
  key: string
  level: 'product' | 'category'
  scopeId: string
  name: string
  sku: string | null
  imageUrl: string | null
  place: string
  market: string
  currency: string | null
  limitCents?: number | null
  spendCents?: number
  /** Products whose ads stand in the same ad groups: at the limit they stop too. */
  also: string[]
  /** The version of the stored row (0: there is none yet). */
  version: number
  noWrite: string | null
}
export interface AdsMonthLimits { month: string; days: number; done: number; items: AdsMonthLimit[]; unattributed: Array<{ currency: string; spendCents?: number }> }
