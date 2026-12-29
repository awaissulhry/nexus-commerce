/**
 * What-if › Week by week, pure. The weeks stand in the output of a run (`byWeek`, apps/api …/replenishment/plan/scenario-weeks.ts); a run from
 * before 28 December 2026 has none, and the page says "run it again". Every cell shows today's plan and the what-if: "1,204 → 980".
 */
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { csvLines, dayWords, euros, plural, weekWords } from './planWords'
import type { RunOutput } from './whatIfModel'

export interface WeekSide { stock: number; newOrder: number; openOrders: number; soldOut: number }
export interface ScenarioWeek { weekStart: string; base: WeekSide; scenario: WeekSide; /** No key: this person may not see what things cost us. */ baselineCostCents?: number; scenarioCostCents?: number }
export interface Made { forecastUntil: string | null; trend: { factor: number; known: boolean }; noYear: number }
export interface ScenarioWeeks { weeks: ScenarioWeek[]; later: { base: number; scenario: number; baselineCostCents?: number; scenarioCostCents?: number }; skus: number; made: Made }

const count = (n: number) => n.toLocaleString('en-GB')
/** "1,204 → 980"; the same on both sides stands once. */
export const both = (a: number, b: number, words: (n: number) => string = count): string => (a === b ? words(a) : `${words(a)} → ${words(b)}`)
/** Nothing on both sides is a dash. */
export const bothOrDash = (a: number, b: number, words: (n: number) => string = count): string => (a === 0 && b === 0 ? '—' : both(a, b, words))
export const moneyBoth = (a: number | undefined, b: number | undefined): string => (isHidden(a) || isHidden(b) ? HIDDEN_WORD : bothOrDash(a, b, euros))

export interface WeekLine { id: string; week: string; stock: string; goods: string; soldOut: string; pay: string; worse: boolean; tone?: 'total' | 'muted' }

/** The rows of the table: the weeks, "Later" when something comes or is paid after them, and all together. */
export function weekLines(w: ScenarioWeeks): WeekLine[] {
  const rows: WeekLine[] = w.weeks.map(x => ({
    id: x.weekStart, week: weekWords(x.weekStart), stock: both(x.base.stock, x.scenario.stock), goods: bothOrDash(x.base.newOrder, x.scenario.newOrder),
    soldOut: bothOrDash(x.base.soldOut, x.scenario.soldOut), pay: moneyBoth(x.baselineCostCents, x.scenarioCostCents), worse: x.scenario.soldOut > x.base.soldOut,
  }))
  const { later } = w, hidden = isHidden(later.baselineCostCents)
  if (later.base || later.scenario || later.baselineCostCents || later.scenarioCostCents) {
    rows.push({ id: 'later', week: 'Later', stock: '', goods: bothOrDash(later.base, later.scenario), soldOut: '', pay: moneyBoth(later.baselineCostCents, later.scenarioCostCents), worse: false, tone: 'muted' })
  }
  const all = totals(w)
  rows.push({ id: 'all', week: 'Together', stock: '', goods: both(all.base, all.scenario), soldOut: '', pay: hidden ? HIDDEN_WORD : moneyBoth(all.baselineCostCents, all.scenarioCostCents), worse: false, tone: 'total' })
  return rows
}

/** All weeks and "Later": the same totals as the result above. */
export function totals(w: ScenarioWeeks) {
  const sum = (first: number, of: (x: ScenarioWeek) => number) => w.weeks.reduce((n, x) => n + of(x), first)
  return {
    base: sum(w.later.base, x => x.base.newOrder), scenario: sum(w.later.scenario, x => x.scenario.newOrder),
    baselineCostCents: sum(w.later.baselineCostCents ?? 0, x => x.baselineCostCents ?? 0), scenarioCostCents: sum(w.later.scenarioCostCents ?? 0, x => x.scenarioCostCents ?? 0),
  }
}

export type WeekView = 'stock' | 'money'
/** The points of the chart: pieces here at the end of the week, or euros to pay in it. */
export function weekPoints(w: ScenarioWeeks, view: WeekView): Array<{ week: string; today: number; whatIf: number }> {
  return w.weeks.map(x => ({
    week: dayWords(x.weekStart),
    today: view === 'stock' ? x.base.stock : Math.round((x.baselineCostCents ?? 0) / 100), whatIf: view === 'stock' ? x.scenario.stock : Math.round((x.scenarioCostCents ?? 0) / 100),
  }))
}
export const weeksMoneyHidden = (w: ScenarioWeeks): boolean => isHidden(w.later.baselineCostCents)

/** One sentence under the chart: the first week in which more SKUs are sold out than in today's plan. */
export function weeksVerdict(w: ScenarioWeeks): string {
  const worse = w.weeks.find(x => x.scenario.soldOut > x.base.soldOut)
  if (worse) return `From the week of ${dayWords(worse.weekStart)} more is sold out than in today's plan: ${plural(worse.scenario.soldOut, 'SKU', 'SKUs')}, not ${worse.base.soldOut}.`
  const now = w.weeks.find(x => x.base.soldOut > 0)
  return now ? `Not more is sold out than in today's plan (${plural(now.base.soldOut, 'SKU', 'SKUs')} in the week of ${dayWords(now.weekStart)}).` : 'Nothing is sold out in these weeks.'
}

const times = (n: number) => n.toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
/** How the sales ahead were made: said wherever weeks or months after the forecast stand. */
export function madeWords(m: Made): string {
  const after = m.trend.known ? `the sales of the same month last year × ${times(m.trend.factor)}, the trend of the last 90 days` : 'the sales of the same month last year, without a trend: a year before there are too few sales to say one'
  const first = m.forecastUntil ? `Until ${dayWords(m.forecastUntil, { year: true })}: the sales forecast. After it: ${after}.` : `There is no sales forecast yet. The next 90 days: the speed of today. After them: ${after}.`
  return m.noYear ? `${first} ${plural(m.noYear, 'SKU has', 'SKUs have')} no year of sales yet: there the speed of today goes on.` : first
}
/** The last week is past the forecast: then the words above are needed. */
export const pastForecast = (lastDay: string, m: Made): boolean => !m.forecastUntil || lastDay > m.forecastUntil

export function weeksCsv(w: ScenarioWeeks): string {
  const cents = (n: number | undefined) => (isHidden(n) ? HIDDEN_WORD : Math.round(n / 100)), all = totals(w), hidden = weeksMoneyHidden(w)
  return csvLines([
    ['Week of', "Stock at week end, today's plan", 'Stock at week end, what-if', "New order comes, today's plan", 'New order comes, what-if', "SKUs sold out, today's plan", 'SKUs sold out, what-if', "To pay, today's plan (EUR)", 'To pay, what-if (EUR)'],
    ...w.weeks.map(x => [x.weekStart, x.base.stock, x.scenario.stock, x.base.newOrder, x.scenario.newOrder, x.base.soldOut, x.scenario.soldOut, cents(x.baselineCostCents), cents(x.scenarioCostCents)]),
    ...(weekLines(w).some(r => r.id === 'later') ? [['Later', '', '', w.later.base, w.later.scenario, '', '', cents(w.later.baselineCostCents), cents(w.later.scenarioCostCents)]] : []),
    ['Together', '', '', all.base, all.scenario, '', '', hidden ? HIDDEN_WORD : cents(all.baselineCostCents), hidden ? HIDDEN_WORD : cents(all.scenarioCostCents)],
  ])
}

/** The weeks of a run, or null: a run of before has none. */
export const weeksOf = (o: RunOutput | null | undefined): ScenarioWeeks | null => {
  const w = (o as { byWeek?: ScenarioWeeks } | null | undefined)?.byWeek
  return w && Array.isArray(w.weeks) && w.weeks.length ? w : null
}
