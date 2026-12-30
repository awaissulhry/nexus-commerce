/**
 * The alerts of the ads, from numbers that were read already. Pure (`alerts-pure.vitest.test.ts`).
 *
 * One trouble is one alert: all campaigns of one product with the same trouble stand together, so 40 campaigns that lost the same
 * product are not 40 lines. A campaign whose product nobody knows stands alone. Two currencies never stand in one alert, because
 * their money cannot be added.
 *
 * The limits are a person's (AdsAlertLimit), else the ones of Nexus below: the same as before for the four alerts there were.
 */
import { adsMonthDays, adsMonthDone, adsMonthOutlook, adsMonthStopAt, type AdsMonthRow } from '@nexus/shared/ads-month'
import type { AdsTodayAlert, AdsTodayLimit, AdsTodayTrouble } from '@nexus/shared/ads-today'
import type { AdsManagerRef } from '@nexus/shared/ads-manager'

/** Nexus' own numbers, in the unit of each trouble. `null`: it has no number. */
export const NEXUS_LIMITS: Readonly<Record<AdsTodayTrouble, { n: number | null; unit: 'cents' | 'times' | 'percent' | 'days' | 'hours' | 'minute' | null }>> = {
  no_sale: { n: 1000, unit: 'cents' }, too_expensive: { n: 1.5, unit: 'times' }, spend_jump: { n: 2, unit: 'times' }, sales_drop: { n: 50, unit: 'percent' }, month_budget: { n: 0, unit: 'percent' }, month_goes_on: { n: null, unit: null }, still_paused: { n: null, unit: null }, out_of_budget: { n: 3, unit: 'days' },
  sold_out: { n: null, unit: null }, buy_box: { n: null, unit: null }, old_stock: { n: 180, unit: 'days' }, still_low: { n: null, unit: null },
  ebay_over_limit: { n: null, unit: null }, ebay_over_earn: { n: null, unit: null }, ebay_fees_jump: { n: 3, unit: 'times' }, ebay_clicks_fell: { n: 40, unit: 'percent' }, ebay_ended: { n: 3, unit: 'days' }, changed_there: { n: null, unit: null }, not_compared: { n: 13, unit: 'hours' },
}
export type Limits = ReadonlyMap<AdsTodayTrouble, { on: boolean; n: number | null }>
export const limitOf = (l: Limits, t: AdsTodayTrouble): number => l.get(t)?.n ?? NEXUS_LIMITS[t].n ?? 0
export const isOn = (l: Limits, t: AdsTodayTrouble): boolean => l.get(t)?.on ?? true
export function limitsList(l: Limits): AdsTodayLimit[] {
  return (Object.keys(NEXUS_LIMITS) as AdsTodayTrouble[]).map((trouble) => ({ trouble, on: isOn(l, trouble), n: l.get(trouble)?.n ?? NEXUS_LIMITS[trouble].n }))
}

/** One campaign in the days looked at and in as many days before. Money in the smallest unit of its currency. */
export interface CampaignDays {
  id: string; name: string; market: string | null; currency: string | null; product: AdsManagerRef | null
  costCents: number; salesCents: number; orders: number; clicks: number; beforeCostCents: number; beforeSalesCents: number
  /** The ACoS it is measured against, as a part of one, and whose it is. */
  goal: number; goalFrom: 'campaign' | 'account' | 'nexus'
}
export interface Found { trouble: AdsTodayTrouble; serious: boolean; row: CampaignDays; moneyCents: number | null }

/** The least that must have been spent or sold before a percent means anything. */
const LEAST_COST = 500, LEAST_SALES = 2000
export function troublesOf(rows: readonly CampaignDays[], l: Limits): Found[] {
  const out: Found[] = []
  for (const row of rows) {
    const acos = row.salesCents > 0 ? row.costCents / row.salesCents : null
    if (isOn(l, 'no_sale') && row.orders === 0 && row.costCents >= limitOf(l, 'no_sale')) out.push({ trouble: 'no_sale', serious: true, row, moneyCents: row.costCents })
    else if (isOn(l, 'too_expensive') && acos !== null && acos > row.goal && row.costCents >= LEAST_COST) out.push({ trouble: 'too_expensive', serious: acos > row.goal * limitOf(l, 'too_expensive'), row, moneyCents: Math.round(row.costCents - row.goal * row.salesCents) })
    if (isOn(l, 'spend_jump') && row.beforeCostCents > LEAST_COST && row.costCents > row.beforeCostCents * limitOf(l, 'spend_jump')) out.push({ trouble: 'spend_jump', serious: false, row, moneyCents: row.costCents - row.beforeCostCents })
    if (isOn(l, 'sales_drop') && row.beforeSalesCents > LEAST_SALES && row.salesCents < (row.beforeSalesCents * limitOf(l, 'sales_drop')) / 100) out.push({ trouble: 'sales_drop', serious: false, row, moneyCents: null })
  }
  return out
}

export interface Group { key: string; trouble: AdsTodayTrouble; serious: boolean; product: AdsManagerRef | null; market: string | null; currency: string | null; rows: CampaignDays[]; moneyCents: number | null; sums: { cost: number; sales: number; orders: number; clicks: number; beforeCost: number; beforeSales: number } }
const sum = (rows: readonly CampaignDays[], of: (r: CampaignDays) => number) => rows.reduce((n, r) => n + of(r), 0)
/** The campaigns with the same trouble of the same product together, the most money first. */
export function groupsOf(found: readonly Found[]): Group[] {
  const by = new Map<string, Found[]>()
  for (const f of found) { const key = `${f.trouble}|${f.row.product?.id ?? f.row.id}|${f.row.currency ?? ''}`; by.set(key, [...(by.get(key) ?? []), f]) }
  return [...by].map(([key, list]): Group => {
    const rows = list.map((f) => f.row).sort((a, b) => b.costCents - a.costCents || a.name.localeCompare(b.name)), markets = [...new Set(rows.map((r) => r.market))], known = list.filter((f) => f.moneyCents !== null)
    return {
      key, trouble: list[0]!.trouble, serious: list.some((f) => f.serious), product: rows[0]!.product, market: markets.length === 1 ? markets[0]! : null, currency: rows[0]!.currency, rows, moneyCents: known.length ? sum(known.map((f) => ({ ...f.row, costCents: f.moneyCents! })), (r) => r.costCents) : null,
      sums: { cost: sum(rows, (r) => r.costCents), sales: sum(rows, (r) => r.salesCents), orders: sum(rows, (r) => r.orders), clicks: sum(rows, (r) => r.clicks), beforeCost: sum(rows, (r) => r.beforeCostCents), beforeSales: sum(rows, (r) => r.beforeSalesCents) },
    }
  })
}

/** A bid that costs less: 20% down, never under what a click can cost, and always at least one cent. */
export const DOWN_PCT = 20
export const lowerBid = (cents: number, floorCents = 5): number => Math.max(floorCents, Math.min(cents - 1, Math.round(cents * (1 - DOWN_PCT / 100))))
/** The keywords worth a lower bid: over the goal, with enough clicks to say so. */
export interface KeywordDays { id: string; name: string; campaign: AdsManagerRef; bidCents: number; costCents: number; salesCents: number; clicks: number }
export const ENOUGH_CLICKS = 10
export const tooDear = (k: KeywordDays, goal: number): boolean => k.clicks >= ENOUGH_CLICKS && k.bidCents > 5 && (k.salesCents === 0 || k.costCents / k.salesCents > goal)

/** The first seriously expensive ones, then the rest: the order of the list. */
export const byWeight = (a: Pick<AdsTodayAlert, 'serious' | 'moneyCents' | 'id'>, b: Pick<AdsTodayAlert, 'serious' | 'moneyCents' | 'id'>): number => Number(b.serious) - Number(a.serious) || (b.moneyCents ?? -1) - (a.moneyCents ?? -1) || a.id.localeCompare(b.id)

/** The month of a market: on which day its money ends at this pace, and what is missing. The same line as the Budget Manager draws. Null: it fits. */
export function monthEnds(p: { budgetCents: number; daily: readonly number[]; daysInMonth: number; overPct: number }): { day: number; missingCents: number; perDayCents: number } | null {
  const look = adsMonthOutlook({ days: p.daysInMonth, done: p.daily.length, dailySpendCents: p.daily, capCents: p.budgetCents, stops: false })
  if (look.lineCents == null || look.overCents == null || look.lineCents <= p.budgetCents * (1 + p.overPct / 100)) return null
  return { day: look.emptyDay ?? p.daysInMonth, missingCents: look.overCents, perDayCents: look.perDayCents! }
}

/**
 * One for each market that is at the limit of its month while Sponsored Brands or Display still spend. Nexus cannot stop them: it says so, once. `works`: the
 * budget guard works. While it is off or only watches it stops nothing at all, so there is nothing to say about these alone.
 */
export function goesOnAlerts(rows: readonly AdsMonthRow[], month: string, now: Date, works: boolean): Array<Omit<AdsTodayAlert, 'mark'>> {
  if (!works) return []
  return rows.flatMap((r): Array<Omit<AdsTodayAlert, 'mark'>> => {
    const at = adsMonthStopAt(r), dayCents = r.goesOn?.dayCents ?? 0
    if (at == null || r.spendCents == null || r.spendCents < at || !dayCents) return []
    // Today is one of the days that are left: it still costs.
    const left = adsMonthDays(month) - adsMonthDone(month, now)
    return [{
      id: `month_goes_on|${r.market}|${month}`, trouble: 'month_goes_on', serious: true, channel: 'amazon', market: r.market, currency: r.currency ?? 'EUR', product: null, campaigns: [], moneyCents: dayCents * left, since: null,
      facts: { spent: r.spendCents, budget: at, perDay: dayCents, n: r.goesOn!.campaigns, month, ...(r.brands ? { pauses: r.brands.on ? 1 : 0 } : {}) }, chart: null, choices: [{ repair: 'look', more: null, lines: [], held: null }],
    }]
  })
}

/**
 * Nexus paused them at the month limit, the reason is over for longer than a day, and Amazon does not have them on again (limit-pause.service.ts): it asks on by
 * itself, and a person has to look why. And those that wait for a person's choice, because nobody knows who switched them off. One alert of each for a market;
 * `rows` of this month.
 */
export function stillPausedAlerts(rows: readonly AdsMonthRow[]): Array<Omit<AdsTodayAlert, 'mark'>> {
  return rows.flatMap((r): Array<Omit<AdsTodayAlert, 'mark'>> => {
    const all = r.tag ? [] : r.brands?.paused?.campaigns ?? []
    return ([['', all.filter((c) => c.late)], ['|asks', all.filter((c) => c.asks)]] as const).filter(([, late]) => late.length > 0).map(([kind, late]) => ({
      id: `still_paused|${r.market}${kind}`, trouble: 'still_paused', serious: true, channel: 'amazon', market: r.market, currency: r.currency ?? 'EUR', product: null, campaigns: late.map((c) => ({ id: c.id, name: c.name })), moneyCents: null,
      since: late.map((c) => c.since).sort()[0]!, facts: { n: late.length, ...(kind ? { asks: 1 } : {}) }, chart: null, choices: [{ repair: 'look', more: null, lines: [], held: null }],
    }))
  })
}
