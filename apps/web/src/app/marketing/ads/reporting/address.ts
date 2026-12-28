/**
 * Reporting: its parts and the words of its address, the days of the window and the days it is compared with, and the sums of a week.
 * Pure (`address.vitest.test.ts`).
 *
 *   tab      business (no word) · brand · explorer · hours · reports
 *   from, to the days; without them the last 30 finished days          cmp   before (no word) · year · none
 *   brand    one of several brands (part Brand)
 *   view     a saved view                                              cat, line, line2, by, in   what a part shows
 */
import type { AdsPlacesDay, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { completeDaysWindow, isoDay } from './report-api'

export const TABS = ['business', 'brand', 'explorer', 'hours', 'reports'] as const
export type Tab = (typeof TABS)[number]
export const TAB_NAME: Readonly<Record<Tab, string>> = { business: 'Business', brand: 'Brand', explorer: 'Explorer', hours: 'By hour', reports: 'Reports' }
export const TAB_SAYS: Readonly<Record<Tab, string>> = {
  business: 'What the ads cost, and what is left for you.', brand: 'Your brand beside the others of your category.', explorer: 'Every euro, by product, portfolio, market or channel.', hours: 'Which hours sell, and how today is going.', reports: 'Lists you open, send by mail or take to Excel.',
}
const WAS: Readonly<Record<string, Tab>> = { hourly: 'hours', library: 'reports' }
export const tabOf = (raw: string | null | undefined): Tab => ((TABS as readonly string[]).includes(raw ?? '') ? (raw as Tab) : WAS[raw ?? ''] ?? 'business')

export type Compare = 'before' | 'year' | 'none'
export const compareOf = (raw: string | null | undefined): Compare => (raw === 'year' || raw === 'none' ? raw : 'before')
export const DAY = 86_400_000
export interface Days { from: string; to: string }
const isDay = (s: string | null | undefined): s is string => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '')
/** The window of the page: the one in the address, else the last 30 finished days. */
export function daysOf(p: URLSearchParams, now = new Date()): Days {
  const from = p.get('from'), to = p.get('to')
  return isDay(from) && isDay(to) && from <= to ? { from, to } : completeDaysWindow(30, now)
}
export const lengthOf = (d: Days): number => Math.round((Date.parse(`${d.to}T00:00:00Z`) - Date.parse(`${d.from}T00:00:00Z`)) / DAY) + 1
/** The words of the address for a window: the last finished days are kept as a number, so that a saved view goes on with the days. */
export const daysWords = (d: Days, now = new Date()): Record<'from' | 'to', string | null> => { const own = completeDaysWindow(30, now); return d.from === own.from && d.to === own.to ? { from: null, to: null } : { from: d.from, to: d.to } }
const shift = (day: string, by: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY).toISOString().slice(0, 10)
/** The same weekdays a year before: 52 weeks. */
export const yearBefore = (d: Days): Days => ({ from: shift(d.from, -364), to: shift(d.to, -364) })
export const compareWords = (c: Compare, days: number): string => (c === 'before' ? `Compare: ${days} ${days === 1 ? 'day' : 'days'} before` : c === 'year' ? 'Compare: same days last year' : 'Compare: nothing')
export const COMPARES = (days: number) => (['before', 'year', 'none'] as const).map((value) => ({ value, label: compareWords(value, days) }))

/** Old links: other names of the parts, one market in `market`, and Market share, which is Analytics now. */
export function fromOld(p: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(p), tab = p.get('tab'), market = p.get('market') ?? p.get('marketplace')
  if (tab && WAS[tab]) out.set('tab', WAS[tab]!)
  if (tab === 'business') out.delete('tab')
  for (const k of ['market', 'marketplace']) out.delete(k)
  if (market && /^[A-Z]{2}$/.test(market) && !out.has('mks')) out.set('mks', market)
  return out
}
/** An address of Reporting that another page answers now; null: this one. */
export function movedOn(asked: Readonly<Record<string, string | string[] | undefined>>): string | null {
  return asked.tab === 'market-share' ? '/marketing/ads/analytics?tab=market' : null
}

// ── change ─────────────────────────────────────────────────────────────────────

/** now against before, in percent; null when nobody knows, or there was nothing before. */
export const changePct = (now: number | null | undefined, before: number | null | undefined): number | null => (now == null || before == null || before === 0 ? null : ((now - before) / Math.abs(before)) * 100)

// ── weeks ──────────────────────────────────────────────────────────────────────

export interface WeekSum { monday: string; sunday: string; whole: boolean; spend: number; sales: number | null; shop: number | null; /** Days of it whose shop sales are known. */ shopDays: number }
const mondayOf = (day: string): string => { const d = new Date(`${day}T00:00:00Z`); return shift(day, -((d.getUTCDay() + 6) % 7)) }
/** The days as weeks from Monday to Sunday, the oldest first, in one currency. A week is whole when all its days are in the window and were read. */
export function weeksOf(days: readonly AdsPlacesDay[], currency: string): WeekSum[] {
  const by = new Map<string, AdsPlacesDay[]>()
  for (const d of days) { const m = mondayOf(d.date); by.set(m, [...(by.get(m) ?? []), d]) }
  return [...by].map(([monday, list]) => {
    const read = list.filter((d) => d.read.days > 0), shop = list.filter((d) => d.shop?.some((s) => s.currency === currency && s.grossRevenueCents !== undefined))
    return {
      monday, sunday: shift(monday, 6), whole: list.length === 7 && read.length === 7 && list.every((d) => d.read.days === d.read.of), spend: read.reduce((n, d) => n + (d.numbers.cost?.find((c) => c.currency === currency)?.spendCents ?? 0), 0),
      sales: read.length ? read.reduce((n, d) => n + d.sales.reduce((m, s) => m + (s.currency === currency ? s.salesCents ?? 0 : 0), 0), 0) : null, shop: shop.length ? shop.reduce((n, d) => n + d.shop!.find((s) => s.currency === currency)!.grossRevenueCents!, 0) : null, shopDays: shop.length,
    }
  })
}

// ── the numbers of the business ─────────────────────────────────────────────────

/** The currency most of the ads money is in; the page says when there is another one. */
export const mainCurrency = (s: AdsPlacesSummary | null): string => s?.total.numbers.cost?.[0]?.currency ?? s?.shop.sums[0]?.currency ?? 'EUR'
export interface Business {
  currency: string
  /** Money in other currencies stands apart. */
  others: string[]
  shop: number | null; shopSpend: number | null; tacos: number | null
  spend: number | null
  /** Only when one channel is chosen: two channels count a sale in two ways. */
  sales: number | null
  byChannel: Array<{ channel: string; label: string; sales: number; spend: number; acos: number | null }>
  profit: number | null; beforeAds: number | null; costKnownPct: number | null
  /** Taken out for this person, which is not the same as "nobody knows": the sales of the shop, and what a sale leaves. */
  hides: { shop: boolean; profit: boolean }
}
export function businessOf(s: AdsPlacesSummary, currency = mainCurrency(s)): Business {
  const shop = s.shop.sums.find((x) => x.currency === currency), profit = s.shop.profit?.sums.find((x) => x.currency === currency), cost = s.total.numbers.cost?.find((x) => x.currency === currency)
  const byChannel = s.channels.flatMap((c) => { const one = c.sales.find((x) => x.currency === currency); return one ? [{ channel: c.channel, label: c.label, sales: one.salesCents ?? 0, spend: c.numbers.cost?.find((x) => x.currency === currency)?.spendCents ?? 0, acos: one.acos ?? null }] : [] })
  return {
    currency, others: [...new Set([...(s.total.numbers.cost ?? []).map((c) => c.currency), ...s.shop.sums.map((x) => x.currency)])].filter((c) => c !== currency),
    shop: shop?.grossRevenueCents ?? null, shopSpend: shop?.spendCents ?? null, tacos: shop?.tacos ?? null, spend: cost?.spendCents ?? null, sales: byChannel.length === 1 ? byChannel[0]!.sales : null, byChannel,
    profit: profit?.profitAfterAdsCents ?? null, beforeAds: profit?.profitBeforeAdsCents ?? null, costKnownPct: profit?.costKnownPct ?? null,
    hides: { shop: !!shop && shop.grossRevenueCents === undefined, profit: !s.shop.profit || (!!profit && profit.profitAfterAdsCents === undefined) },
  }
}
export { isoDay }
