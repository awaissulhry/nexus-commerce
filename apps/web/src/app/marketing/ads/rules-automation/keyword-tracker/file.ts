/**
 * The file of a list of searches: first what its numbers mean (the market, the week and how full it is, the days of the ads),
 * then the table. A number never travels without its week, and a missing one goes out as its words: an empty cell cannot say
 * which of three things it is. Pure; `saveFile.ts` writes it.
 */
import { marketName } from '../../_where/whereModel'
import { plural } from '../_searches/words'
import { dayWords } from '../bid/_shared/format'
import { lastDay, pct, signOf, topFrom, weekAge, weekWords, type Row } from './rank'
import type { ShareAnswer, WeeksAnswer } from './rankTypes'

export interface FileOf { market: boolean; rows: readonly Row[]; total: number; share: ShareAnswer; list: string | null; show: string; brand: boolean; words: string; adDays: string; top: WeeksAnswer['top'] }
export const NO_NUMBER = { outside: 'outside the report', week: 'none this week', never: 'never measured' } as const
export const fileName = (f: Pick<FileOf, 'market' | 'share'>): string => `${f.market ? 'market-share' : 'rank'}_${f.share.scope.market}_week-${f.share.period.asOf ?? 'none'}`
const whole = (f: FileOf): boolean => !f.share.period.truncated && !f.share.period.override.belowBar

export function firstLines(f: FileOf): string[] {
  const { period: p, scope: s, freshness } = f.share, week = p.asOf
  return [
    `Rank & share, ${f.market ? 'all searches of the Amazon report' : f.list ? `the list “${f.list}”` : 'the words of all lists'}`,
    `Market: ${marketName(s.market)}. Our products in the report: ${s.resolved.asinsWithSqpRows} of ${s.resolved.asins}`,
    week ? `Week: ${weekWords(week)}, ${whole(f) ? 'complete' : `NOT COMPLETE: ${p.rows} lines, a full week needs ${p.threshold}. Every share is too low`}, ${plural(weekAge(week), 'day')} old` : 'Week: none',
    p.prior.asOf ? `Compared with: ${weekWords(p.prior.asOf)}. A change is in points: from 4% to 5% is +1.0` : 'Compared with: no week that fits',
    `Our ads: the last ${f.adDays} days${freshness.ads.latest ? `, until ${dayWords(freshness.ads.latest)}` : ''}. Not the same days as the share`,
    f.top ? `Our ads at the very top: ${pct(f.top.avgShare, 1)} of all times it was possible, from ${topFrom(f.top)}, until ${dayWords(f.top.newest)}` : 'Our ads at the very top: Amazon sent no number',
    `My brand words: ${f.brand ? 'in the file' : 'left out'}. What you see: ${f.show}${f.words ? `, with “${f.words}”` : ''}`,
    `Rows: ${f.rows.length} of ${f.total}`,
    'No number is never 0. “none this week”, “never measured” and “outside the report” are three different things. 0.00 is a real zero',
    'A share under 0.01% is written as <0.01%',
  ]
}
type Cell = string | number | null
export interface Column { head: string; of: (r: Row) => Cell }
const eur = (c: number | null | undefined): Cell => (c === undefined ? 'hidden' : c === null ? null : c / 100), share = (v: number | null): Cell => (v === null ? null : pct(v, 2))
export function columnsOf(f: FileOf): Column[] {
  const said = (r: Row): Cell => (r.share === null ? NO_NUMBER[r.none ?? 'never'] : share(r.share)), all: Array<Column | null> = [
    { head: f.market ? 'Search' : 'Keyword', of: (r) => r.q }, { head: 'Market', of: (r) => r.market }, { head: 'Searches a week', of: (r) => r.searches }, { head: 'Amazon’s score', of: (r) => r.r?.bestSearchQueryScore ?? null },
    { head: 'Views, all sellers', of: (r) => r.views }, { head: 'Our views', of: (r) => r.r?.ourImpressions ?? null }, { head: 'Our share', of: said }, { head: 'Share, exact number', of: (r) => r.share },
    { head: 'Before', of: (r) => share(r.r?.priorShare ?? null) }, { head: 'Change, points', of: (r) => (r.share === null ? null : r.r?.deltaPt ?? null) }, { head: 'Days between', of: () => f.share.period.prior.gapDays },
    { head: 'Clicks, all sellers', of: (r) => r.r?.marketClicks ?? null }, { head: 'Our clicks', of: (r) => r.r?.ourClicks ?? null }, { head: 'Share of clicks', of: (r) => share(r.click) }, { head: 'Share of orders', of: (r) => (r.share === null ? null : share(r.w?.orderShare ?? null)) },
    { head: 'Best product', of: (r) => r.best?.name ?? null }, { head: 'Best product, ASIN', of: (r) => r.best?.asin ?? null }, { head: 'Best product alone', of: (r) => share(r.best?.share ?? null) }, { head: 'Our products', of: (r) => r.products },
    { head: 'Campaigns that bid', of: (r) => r.bids?.campaigns ?? 0 }, { head: 'Bid in the middle', of: (r) => (r.bids ? eur(r.bids.bidCents) : null) }, { head: 'Ads spent that week', of: (r) => eur(r.spentCents) }, { head: 'Clicks on our ads that week', of: (r) => r.adClicks }, { head: 'Orders from our ads that week', of: (r) => r.adOrders },
    { head: `Ads spent, ${f.adDays} days`, of: (r) => (r.r?.ad ? eur(r.r.ad.spendCents) : 0) }, { head: `Part of our ads money, ${f.adDays} days`, of: (r) => (!r.r?.ad ? null : r.r.ad.spendCents === undefined ? 'hidden' : share(r.r.ad.spendShare ?? null)) }, { head: 'Price of a click', of: (r) => (r.r?.ad ? eur(r.r.ad.cpcCents) : null) }, { head: `Clicks on our ads, ${f.adDays} days`, of: (r) => r.r?.ad?.clicks ?? 0 },
    { head: 'Look at this', of: (r) => signOf(r)?.word ?? null }, { head: 'Week', of: () => f.share.period.asOf }, { head: 'Last seen', of: (r) => (r.seen ? `${pct(r.seen.share, 2)} on ${lastDay(r.seen.week)}` : null) },
    { head: 'Small numbers', of: (r) => ([r.r?.lowConfidence && 'views', r.r?.lowConfidenceClicks && 'clicks'].filter(Boolean).join(' and ') || null) }, { head: 'My brand', of: (r) => (r.branded ? 'yes' : 'no') }, { head: 'On a list of mine', of: (r) => (r.watched.length ? 'yes' : 'no') },
  ]
  return all.filter((c): c is Column => !!c)
}
/** A search is what a buyer typed: a cell that begins like a sum must stay words. */
const cell = (v: Cell): string => { const s = v === null ? '' : String(v), safe = typeof v === 'string' && /^[=+\-@\t]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }
export function csvOf(f: FileOf, lines: boolean): string {
  const cols = columnsOf(f)
  return `\uFEFF${[...(lines ? [...firstLines(f).map((l) => cell(`# ${l}`)), ''] : []), cols.map((c) => cell(c.head)).join(','), ...f.rows.map((r) => cols.map((c) => cell(c.of(r))).join(','))].join('\n')}\n`
}
