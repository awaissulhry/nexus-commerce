/**
 * Insights — ONE choice for the four tabs: period, compare, channel, market. It stands in the address
 * (`?period=&first=&last=&compare=&channel=&market=`), so Back, a bookmark and a copied address show the same numbers, and it
 * is kept for the browser tab, so it stays when the tab of the page changes. Old addresses are read too (`window`, `from`,
 * `to`, `channels`, `markets`). Pure.
 *
 * Tax shares the period alone. Its papers go to the accountant and must hold everything, so it never takes the channel or the
 * market of another tab (`Chosen`): it has its own two, they begin empty each time the tab is opened, and they stand in its
 * address, on top of its page and in the names of its files.
 */
import type { CompareKey, PeriodKey } from './answers'
import { rangeWords } from './words'

export interface Choice {
  /** null = nobody picked one: each tab starts with its own (this month; for Tax the last quarter). */
  period: PeriodKey | null
  first: string | null
  last: string | null
  compare: CompareKey | null
  channel: string
  market: string
}
export const START: Choice = { period: null, first: null, last: null, compare: null, channel: '', market: '' }

export const PERIODS: { value: PeriodKey; label: string; group: string }[] = [
  { value: 'today', label: 'Today', group: 'Days' }, { value: 'yesterday', label: 'Yesterday', group: 'Days' }, { value: '7d', label: 'Last 7 days', group: 'Days' }, { value: '30d', label: 'Last 30 days', group: 'Days' }, { value: '90d', label: 'Last 90 days', group: 'Days' },
  { value: 'month', label: 'This month', group: 'Months' }, { value: 'last_month', label: 'Last month', group: 'Months' },
  { value: 'quarter', label: 'This quarter', group: 'Quarters and years' }, { value: 'last_quarter', label: 'Last quarter', group: 'Quarters and years' }, { value: 'year', label: 'This year', group: 'Quarters and years' }, { value: 'last_year', label: 'Last year', group: 'Quarters and years' },
  { value: 'custom', label: 'Own dates', group: 'Quarters and years' },
]
const isDay = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v)
const DAY = 86_400_000
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`)
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const plusDays = (day: string, n: number) => iso(utc(day) + n * DAY)
/** The same day some months away; the last day of a shorter month when it has no such day. */
export const addMonth = (day: string, n: number) => { const [y, m, d] = day.split('-').map(Number); return iso(Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()))) }
export const daysIn = (first: string, last: string) => Math.round((utc(last) - utc(first)) / DAY) + 1

/** The first and last day of a period, for the small words in the list. The server decides; this only shows. */
export function daysOfPeriod(key: PeriodKey, today: string, own?: Pick<Choice, 'first' | 'last'>): { first: string; last: string } | null {
  const [y, m] = today.split('-').map(Number)
  const month = (year: number, index: number) => iso(Date.UTC(year, index, 1))
  const end = (year: number, index: number) => iso(Date.UTC(year, index + 1, 0))
  const q = Math.floor((m - 1) / 3) * 3
  switch (key) {
    case 'today': return { first: today, last: today }
    case 'yesterday': return { first: plusDays(today, -1), last: plusDays(today, -1) }
    case '7d': return { first: plusDays(today, -6), last: today }
    case '30d': return { first: plusDays(today, -29), last: today }
    case '90d': return { first: plusDays(today, -89), last: today }
    case 'month': return { first: month(y, m - 1), last: today }
    case 'last_month': return { first: month(y, m - 2), last: end(y, m - 2) }
    case 'quarter': return { first: month(y, q), last: today }
    case 'last_quarter': return { first: month(y, q - 3), last: end(y, q - 1) }
    case 'year': return { first: month(y, 0), last: today }
    case 'last_year': return { first: month(y - 1, 0), last: end(y - 1, 11) }
    case 'custom': return own && isDay(own.first) && isDay(own.last) ? { first: own.first, last: own.last } : null
  }
}
/** The days of a period in few signs, for the end of a line in the list: "1 to 24 Dec", "from 26 Sep", "Oct to Dec". */
export function daysHint(days: { first: string; last: string }, today: string): string {
  const words = rangeWords(days.first, days.last)
  return words.length <= 12 ? words : days.last === today ? `from ${rangeWords(days.first, days.first)}` : words.replace(/\d+ /g, '')
}
/** Today where the business is. */
export const todayIn = (timeZone: string, now: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

/** Which comparisons make sense: "the same days last month" only when the period is not longer than a month. */
export function comparesFor(period: PeriodKey, own?: Pick<Choice, 'first' | 'last'>): { value: CompareKey; label: string; short: string }[] {
  const days = period === 'custom' && own && isDay(own.first) && isDay(own.last) ? daysIn(own.first, own.last) : 1
  const long = ['90d', 'quarter', 'last_quarter', 'year', 'last_year'].includes(period) || days > 31
  return [
    ...(long ? [] : [{ value: 'month' as const, label: period === 'last_month' ? 'The month before' : 'Same days last month', short: 'vs last month' }]),
    { value: 'before', label: 'The days before', short: 'vs before' }, { value: 'year', label: 'Same days last year', short: 'vs last year' }, { value: 'none', label: 'Do not compare', short: 'No compare' },
  ]
}
export function compareOf(period: PeriodKey, asked: CompareKey | null, own?: Pick<Choice, 'first' | 'last'>): CompareKey {
  if (asked && comparesFor(period, own).some((c) => c.value === asked)) return asked
  return period === 'month' || period === 'last_month' ? 'month' : period === 'year' || period === 'last_year' ? 'year' : 'before'
}

const OLD_WINDOWS: Record<string, PeriodKey> = { today: 'today', '1d': 'today', '7d': '7d', '30d': '30d', '90d': '90d', mtd: 'month', qtd: 'quarter', ytd: 'year', '365d': 'last_year', custom: 'custom' }
const COMPARES: readonly CompareKey[] = ['before', 'month', 'year', 'none']

/** What the address says; a part it does not name is left out. */
export function readChoice(search: { get(name: string): string | null }): Partial<Choice> {
  const out: Partial<Choice> = {}
  const [first, last] = [search.get('first') ?? search.get('from'), search.get('last') ?? search.get('to')]
  const period = PERIODS.find((p) => p.value === search.get('period'))?.value ?? OLD_WINDOWS[search.get('window') ?? '']
  if (isDay(first) && isDay(last) && first <= last && (!period || period === 'custom')) Object.assign(out, { period: 'custom', first, last })
  else if (period && period !== 'custom') Object.assign(out, { period, first: null, last: null })
  const compare = COMPARES.find((c) => c === search.get('compare'))
  if (compare) out.compare = compare
  const channel = search.get('channel') ?? search.get('channels'), market = search.get('market') ?? search.get('markets')
  if (channel !== null) out.channel = channel.split(',')[0].trim().toUpperCase()
  if (market !== null) out.market = market.split(',')[0].trim().toUpperCase().replace(/^GB$/, 'UK')
  return out
}

/** The channel and market of Tax alone. */
export type TaxPart = Pick<Choice, 'channel' | 'market'>
export interface Chosen { choice: Choice; taxPart: TaxPart }
export const WHOLE: TaxPart = { channel: '', market: '' }
export const isTax = (pathname: string | null): boolean => /\/insights\/tax\/?$/.test(pathname ?? '')
/** The choice as the page on the screen sees it. */
export const seenOn = (all: Chosen, tax: boolean): Choice => (tax ? { ...all.choice, ...all.taxPart } : all.choice)
export function changed(all: Chosen, next: Partial<Choice>, tax: boolean): Chosen {
  if (!tax) return { ...all, choice: { ...all.choice, ...next } }
  const { channel = all.taxPart.channel, market = all.taxPart.market, ...rest } = next
  return { choice: { ...all.choice, ...rest }, taxPart: { channel, market } }
}
/**
 * A page opens. An address that names any part of the choice says all of it: what it leaves out is as on a first visit, never
 * what was chosen an hour ago. An address that names nothing keeps the choice (`keep`), or shows the page as on a first visit.
 */
export function opened(all: Chosen, named: Partial<Choice>, { tax, keep }: { tax: boolean; keep: boolean }): Chosen {
  const says = Object.keys(named).length > 0
  if (!tax) return { choice: says || !keep ? { ...START, ...named } : all.choice, taxPart: WHOLE }
  const { channel = '', market = '', ...days } = named
  return { choice: says || !keep ? { ...START, ...days, channel: all.choice.channel, market: all.choice.market } : all.choice, taxPart: { channel, market } }
}

/** The query for the address, without what stands as on a first visit. */
export function writeChoice(c: Choice): Record<string, string> {
  return {
    ...(c.period ? { period: c.period } : {}), ...(c.period === 'custom' && c.first && c.last ? { first: c.first, last: c.last } : {}),
    ...(c.compare ? { compare: c.compare } : {}), ...(c.channel ? { channel: c.channel } : {}), ...(c.market ? { market: c.market } : {}),
  }
}
export const CHOICE_KEYS = ['period', 'first', 'last', 'compare', 'channel', 'market', 'window', 'from', 'to', 'channels', 'markets', 'brands']

/** What is asked from the server. `tax`: whole quarters, and nothing to compare with. */
export function askedFor(c: Choice, tax = false): Record<string, string> {
  const period = c.period ?? (tax ? 'last_quarter' : 'month')
  return { ...writeChoice({ ...c, period, compare: null }), compare: tax ? 'none' : compareOf(period, c.compare, c) }
}
export function sameChoice(a: Choice, b: Choice): boolean { return JSON.stringify(writeChoice(a)) === JSON.stringify(writeChoice(b)) }

/** "vs Nov", "vs 2025", "before": the head of a column that compares. */
export function versusWords(compare: { key: CompareKey; firstDay: string; lastDay: string } | null): string {
  if (!compare) return ''
  if (compare.key === 'year') return `vs ${compare.lastDay.slice(0, 4)}`
  if (compare.key === 'month') return `vs ${rangeWords(compare.lastDay, compare.lastDay).split(' ')[1]}`
  return 'vs before'
}
