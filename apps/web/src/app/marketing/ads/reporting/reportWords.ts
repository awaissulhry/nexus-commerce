/** The ready reports in the words of a person: their names, their columns, why they have the days they have, and when a mail goes out. Pure (`reportWords.vitest.test.ts`). */
import { keywordWords } from '../campaigns/_manager/levels'
import { adsMarketName } from '@nexus/shared/ads-places'
import { money, percent, count, dayWords } from '../campaigns/_manager/format'
import { listOf, plural } from '../_today/values'
import { deriveState, REPORT_CATALOGUE, type ReportEntry, type ReportState } from './catalogue'
import type { ReportingCoverage } from './coverage'
import type { ColumnFormat, ColumnMeta } from './report-api'
import { RUNNABLE_REPORT_IDS } from './runnable'
import type { SavedReport } from './saved-api'
import type { Schedule } from './schedules-api'

export const ABOUT = ['Ads', 'Words', 'Market', 'Money', 'Nexus'] as const
export type About = (typeof ABOUT)[number]
interface Said { name: string; answers: string; about: About; noun: string; channel: 'AMAZON' | 'EBAY'; weekly?: boolean; /** It opens on another page. */ opens?: { href: string; label: string } }
const SAID: Readonly<Record<string, Said>> = {
  campaign: { name: 'Campaigns', answers: 'Which campaigns spend and sell', about: 'Ads', noun: 'campaigns', channel: 'AMAZON' }, 'advertised-product': { name: 'Products in ads', answers: 'Which products the money went to', about: 'Ads', noun: 'products', channel: 'AMAZON' },
  'search-term': { name: 'Searches', answers: 'What buyers typed before they saw you', about: 'Words', noun: 'searches', channel: 'AMAZON' }, targeting: { name: 'Keywords and targets', answers: 'How each keyword did', about: 'Words', noun: 'keywords', channel: 'AMAZON' },
  placement: { name: 'Placements', answers: 'Top of search, rest, product pages', about: 'Ads', noun: 'places', channel: 'AMAZON' }, hourly: { name: 'Hours', answers: 'Which hour of which weekday sells', about: 'Ads', noun: 'hours', channel: 'AMAZON' }, 'sb-sd': { name: 'Brand and display ads', answers: 'Sponsored Brands and Display', about: 'Ads', noun: 'campaigns', channel: 'AMAZON' },
  sqp: { name: 'Share of each search', answers: 'Your part of all views, clicks and orders', about: 'Market', noun: 'searches', channel: 'AMAZON', weekly: true }, 'brand-metrics': { name: 'Brand numbers', answers: 'Your brand beside the others', about: 'Market', noun: 'weeks', channel: 'AMAZON', weekly: true },
  coverage: { name: 'Coverage', answers: 'Share of views by search and week', about: 'Market', noun: 'searches', channel: 'AMAZON', weekly: true, opens: { href: '/marketing/ads/analytics', label: 'Opens in Analytics' } },
  economics: { name: 'Money by product', answers: 'Sales, fees, ads, cost and what is left', about: 'Money', noun: 'products', channel: 'AMAZON' }, 'ebay-economics': { name: 'eBay money by listing', answers: 'Margin and the highest rate you can pay', about: 'Money', noun: 'listings', channel: 'EBAY' },
  'console-import': { name: 'Read from files', answers: 'Old days, from the files of Amazon that you read in', about: 'Ads', noun: 'searches', channel: 'AMAZON' },
  'ad-group': { name: 'Ad groups', answers: 'Results by ad group', about: 'Ads', noun: 'ad groups', channel: 'AMAZON' }, pipeline: { name: 'Data and jobs', answers: 'Did every report arrive in time', about: 'Nexus', noun: 'jobs', channel: 'AMAZON', opens: { href: '/marketing/ads/settings?tab=trust', label: 'Opens in Ads settings' } },
}
/** In the list instead of "Every Monday by mail…", and on the page of a report that somebody opened by its address. */
export const NOT_MADE = 'Nexus does not make it yet'
/** What the page of a report that cannot be run says; null: it is made here. `opens`: it stands on another page. Pure. */
export function notMade(id: string): { title: string; more: string; opens?: Said['opens'] } | null {
  if (RUNNABLE_REPORT_IDS.includes(id)) return null
  if (!SAID[id] && !REPORT_CATALOGUE.some((r) => r.id === id)) return { title: 'There is no such report', more: 'The address may be old. All reports of Nexus stand in the list.' }
  const said = reportSaid(id)
  return said.opens ? { title: 'This one stands on another page', more: `${said.answers}.`, opens: said.opens } : { title: NOT_MADE, more: `${said.answers}. Nothing is broken: this one cannot be opened, saved or sent by mail.` }
}
/** Reports that open with the numbers of any channel (`ReportOne.tsx`); all others are made from what Amazon sends. */
export const ANY_CHANNEL: readonly string[] = ['campaign', 'advertised-product']
/** The ones that say something about eBay: those, and its own. */
export const ofEbay = (rows: readonly ReportRow[]): ReportRow[] => rows.filter((r) => r.said.channel === 'EBAY' || ANY_CHANNEL.includes(r.id))
export const reportSaid = (id: string): Said => SAID[id] ?? { name: REPORT_CATALOGUE.find((r) => r.id === id)?.title ?? id, answers: '', about: 'Ads', noun: 'lines', channel: 'AMAZON' }

// ── why a report has the data it has ──────────────────────────────────────────────

export const STATES = ['Ready', 'Partly there', 'Nothing runs', 'Blocked', 'Not asked yet', 'Reading…'] as const
export type StateWord = (typeof STATES)[number]
export type StateTone = 'positive' | 'warning' | 'neutral' | 'danger'
export const STATE_SAYS: Readonly<Record<StateWord, { tone: StateTone; says: string }>> = {
  Ready: { tone: 'positive', says: 'The days are here, from all markets that send them.' }, 'Partly there': { tone: 'warning', says: 'Some days are missing, or a market is late. The numbers are true, but too small.' },
  'Nothing runs': { tone: 'neutral', says: 'No campaign of this kind is on. The old days are here, no new ones come. This is no mistake.' }, Blocked: { tone: 'danger', says: 'Something is missing that the numbers need, for example the cost of a product. Nexus does not show wrong numbers.' },
  'Not asked yet': { tone: 'neutral', says: 'Nexus does not ask Amazon for it yet.' }, 'Reading…': { tone: 'neutral', says: '' },
}
const WORD: Readonly<Record<ReportState, StateWord>> = { ready: 'Ready', sparse: 'Partly there', idle: 'Nothing runs', blocked: 'Blocked', 'not-ingested': 'Not asked yet', unknown: 'Reading…' }
export interface ReportRow { id: string; entry: ReportEntry; said: Said; word: StateWord; why: string; first: string | null; last: string | null; rows: number | null; /** Lag of the last day. */ lag: number | null; /** "Italy yesterday, Germany 7 days ago", when the markets differ. */ byMarket: string | null; /** Nexus can make it: it opens as a list, as a file and by mail. */ makes: boolean; href: string | null }
export function reportRows(coverage: ReportingCoverage | null): ReportRow[] {
  return REPORT_CATALOGUE.map((entry): ReportRow => {
    const d = deriveState(entry, coverage), said = reportSaid(entry.id), jobs = entry.id === 'pipeline', c = entry.coverageKey && coverage && entry.ingested !== false ? coverage.reports[entry.coverageKey] : undefined, makes = RUNNABLE_REPORT_IDS.includes(entry.id) && d.state !== 'not-ingested' && d.state !== 'blocked'
    return { id: entry.id, entry, said, word: WORD[d.state], why: whyOf(entry, d, coverage), first: c?.firstDay ?? null, last: c?.lastDay ?? null, lag: c?.lagDays ?? null, byMarket: marketsSaid(c?.byMarket ?? []), rows: jobs ? coverage?.pipeline.reportJobs.reduce((n, j) => n + j.jobs, 0) ?? null : c?.rows ?? null, makes, href: said.opens?.href ?? (makes ? `/marketing/ads/reporting/${entry.id}` : null) }
  })
}
const agoSaid = (lag: number | null) => (lag === null ? 'nothing' : lag <= 0 ? 'today' : lag === 1 ? 'yesterday' : `${lag} days ago`)
/** Each market by its own last day; null when they are all the same: one late market must not hide behind the newest one. */
export function marketsSaid(list: ReadonlyArray<{ marketplace: string; lagDays: number | null }>): string | null {
  return new Set(list.map((m) => m.lagDays)).size > 1 ? [...list].sort((a, b) => (b.lagDays ?? 999) - (a.lagDays ?? 999)).map((m) => `${adsMarketName(m.marketplace)} ${agoSaid(m.lagDays)}`).join(', ') : null
}
function whyOf(entry: ReportEntry, d: ReturnType<typeof deriveState>, coverage: ReportingCoverage | null): string {
  if (!coverage) return ''
  const c = entry.coverageKey ? coverage.reports[entry.coverageKey] : undefined, markets = (c?.byMarket ?? []).map((m) => adsMarketName(m.marketplace)), kinds = (entry.adProducts ?? []).map((p) => coverage.campaigns.find((x) => x.adProduct === p)), paused = kinds.reduce((n, x) => n + (x?.paused ?? 0), 0)
  switch (d.state) {
    case 'not-ingested': return 'Nexus does not ask for it'
    case 'blocked': return `${count(coverage.ebayEconomicsStatus.reduce((n, r) => n + r.rows, 0))} listings have no product cost`
    case 'idle': return paused ? `All ${paused} campaigns are paused` : 'There is no campaign of this kind'
    case 'sparse': return !c?.rows ? 'Campaigns run, and nothing came yet' : d.worstMarket && d.worstMarket.lagDays > d.staleAfterDays ? `${adsMarketName(d.worstMarket.marketplace)} is ${plural(d.worstMarket.lagDays, 'day')} behind` : `${c.days} of ${c.spanDays} days are here`
    default: return entry.id === 'pipeline' ? 'Every feed of Nexus' : markets.length > 3 ? `All ${markets.length} markets` : listOf(markets)
  }
}
export const lagWords = (lag: number | null, day: string | null): string => (lag === null || !day ? 'None yet' : lag <= 0 ? 'Today' : lag === 1 ? 'Yesterday' : dayWords(day))
/** "1 Jul 2025 to yesterday" */
export function spanWords(first: string | null, last: string | null, lag: number | null, year = new Date().getFullYear()): string | null {
  if (!first || !last) return null
  const d = (s: string) => `${dayWords(s)}${Number(s.slice(0, 4)) === year ? '' : ` ${s.slice(0, 4)}`}`
  return first === last ? d(first) : `${d(first)} to ${lag !== null && lag <= 0 ? 'today' : lag === 1 ? 'yesterday' : d(last)}`
}

// ── columns ─────────────────────────────────────────────────────────────────────

const COLUMN: Readonly<Record<string, string>> = {
  date: 'Day', windowStart: 'First day', windowEnd: 'Last day', campaign: 'Campaign', campaignName: 'Campaign', marketplace: 'Market', adProduct: 'Kind of ad', portfolio: 'Portfolio', asin: 'ASIN', childAsin: 'ASIN', sku: 'SKU', msku: 'SKU', query: 'Search', searchQuery: 'Search', searchTerm: 'Search', matchType: 'Match', placement: 'Place', hour: 'Hour', weekday: 'Weekday', target: 'Keyword or target', kind: 'Kind', currency: 'Currency',
  impressions: 'Views', clicks: 'Clicks', cost: 'Spend', sales: 'Sales', orders: 'Orders', purchases: 'Orders', units: 'Pieces', ctr: 'Clicks of views', cpc: 'Price of a click', acos: 'ACoS', roas: 'ROAS', cvr: 'Clicks that buy', topOfSearchIS: 'Part of the top views',
  volume: 'How often searched', impressionsTotal: 'Views, all sellers', impressionsBrand: 'Your views', impressionShare: 'Part of views', clicksBrand: 'Your clicks', clickShare: 'Part of clicks', cartAddShare: 'Part of carts', purchasesBrand: 'Your orders', purchaseShare: 'Part of orders',
  computationDate: 'Week', categoryNodeName: 'Category', brandName: 'Brand', awarenessIndex: 'Known', considerationIndex: 'Liked', salesIndex: 'Bought', brandCustomers: 'Buyers', addToCarts: 'Put in the cart', viewedDetailPageOnly: 'Looked, no more', highValueCustomers: 'Good customers', newToBrandCustomerRate: 'New buyers', customerConversionRate: 'Bought after a look',
  unitsOrdered: 'Pieces', netProductSales: 'Sales', feesTotal: 'Fees', adsTotal: 'Ads', costOfGoodsSold: 'Product cost', netProceedsTotal: 'What is left',
}
/** Our word for a column; the server's own when there is none. "… — category median" is the middle brand. */
export function columnSaid(c: Pick<ColumnMeta, 'id' | 'label'>): string {
  if (COLUMN[c.id]) return COLUMN[c.id]!
  const stem = /^(.*)(Median|Top)$/.exec(c.id)
  if (stem && COLUMN[stem[1]!]) return `${COLUMN[stem[1]!]}, ${stem[2] === 'Top' ? 'best brands' : 'middle brand'}`
  return c.label.replace(' — category median', ', middle brand').replace(' — category top', ', best brands')
}
const POINTS = new Set(['awarenessIndex', 'considerationIndex', 'salesIndex'])
const KIND: Readonly<Record<string, string>> = { SPONSORED_PRODUCTS: 'Product ads', SPONSORED_BRANDS: 'Brand ads', SPONSORED_DISPLAY: 'Display ads', SPONSORED_TELEVISION: 'TV ads' }
const PLACE: ReadonlyArray<readonly [RegExp, string]> = [[/top of search/i, 'Top of search'], [/detail|product page/i, 'Product pages'], [/other|rest/i, 'Rest of search']]
const DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
/** One value in the words of its column; a number that is not there says so. */
export function valueSaid(v: unknown, c: Pick<ColumnMeta, 'id' | 'format' | 'hidden'>, currency: string): string {
  if (c.hidden) return '–'
  if (v == null || v === '') return c.id === 'acos' || c.id === 'roas' ? 'No sale' : c.format === 'text' || c.format === 'date' ? '–' : 'None'
  if (c.id === 'marketplace') return adsMarketName(String(v))
  if (c.id === 'adProduct') return KIND[String(v)] ?? String(v)
  if (c.id === 'placement') return PLACE.find(([re]) => re.test(String(v)))?.[1] ?? String(v)
  if (c.id === 'weekday' && /^\d$/.test(String(v))) return DAY[(Number(v) + 6) % 7]!
  if (c.id === 'categoryNodeName') { const p = String(v).split('/').filter(Boolean); return (p.length > 1 ? p.slice(1) : p).join(' › ') }
  if (c.format === 'text') return keywordWords(String(v)) // the four aims of an automatic campaign come as codes
  return numberSaid(v, c.id, c.format, currency)
}
export function numberSaid(v: unknown, id: string, format: ColumnFormat, currency: string, whole = false): string {
  if (format === 'text') return String(v)
  if (format === 'date') return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? dayWords(String(v).slice(0, 10)) : String(v)
  if (format === 'hour') return `${String(v).padStart(2, '0')}:00`
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  if (POINTS.has(id)) return `${Math.round(n * 100)}`
  // The server says money in whole units, a share as 0 to 1.
  return format === 'money' ? money(Math.round(n * 100), currency, whole) : format === 'pct' ? percent(n * 100, Math.abs(n) < 0.1 ? 2 : 1) : format === 'ratio' ? n.toFixed(2) : count(Math.round(n))
}
/** "searches" is "search", not "searche". */
export const oneOf = (noun: string): string => noun.replace(/(ch|sh|ss|x)es$/, '$1').replace(/([^s])s$/, '$1')
export const linesSaid = (n: number, noun: string): string => `${count(n)} ${n === 1 ? oneOf(noun) : noun}`

// ── mails ───────────────────────────────────────────────────────────────────────

export type Plan = Pick<Schedule, 'frequency' | 'hourLocal' | 'dayOfWeek' | 'dayOfMonth'>
export const WEEKDAYS = DAY
const at = (h: number) => `${String(h).padStart(2, '0')}:00`
const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
/** "every Monday at 08:00" */
export const planWords = (p: Plan): string => (p.frequency === 'daily' ? `every day at ${at(p.hourLocal)}` : p.frequency === 'monthly' ? `on the ${nth(p.dayOfMonth ?? 1)} of each month at ${at(p.hourLocal)}` : `every ${DAY[(p.dayOfWeek ?? 1) - 1]} at ${at(p.hourLocal)}`)
const cap = (s: string) => s.replace(/^./, (x) => x.toUpperCase())
export const planTitle = (p: Plan): string => cap(planWords(p))
/** The clock of Rome: the day, the weekday (1 = Monday) and the hour, whatever the clock of the browser says. */
export function romeNow(now = new Date()): { day: string; weekday: number; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value])), day = `${p.year}-${p.month}-${p.day}`
  return { day, weekday: ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1, hour: Number(p.hour) }
}
/** The day of the next mail, YYYY-MM-DD. The hour that runs now can still be sent. */
export function nextMail(p: Plan, now = new Date()): string {
  const r = romeNow(now), add = (n: number) => new Date(Date.parse(`${r.day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10), late = r.hour > p.hourLocal
  for (let n = late ? 1 : 0; n < 40; n++) { const day = add(n); if (p.frequency === 'daily' || (p.frequency === 'weekly' && ((r.weekday - 1 + n) % 7) + 1 === (p.dayOfWeek ?? 1)) || (p.frequency === 'monthly' && Number(day.slice(8, 10)) === (p.dayOfMonth ?? 1))) return day }
  return add(1)
}
const SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** "Mon 28 Dec" */
export const dateSaid = (day: string): string => `${SHORT[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]} ${dayWords(day)}`
export interface Mine { id: string; r: SavedReport; mail: Schedule | null }
/** One line for each report, and one more for each further mail of it: no mail may go out that nobody sees. */
export const mineOf = (saved: readonly SavedReport[], mails: readonly Schedule[]): Mine[] => saved.flatMap((r): Mine[] => { const own = mails.filter((m) => m.savedReportId === r.id); return own.length ? own.map((mail, i) => ({ id: i ? `${r.id}:${mail.id}` : r.id, r, mail })) : [{ id: r.id, r, mail: null }] })
export const DAYS_IN = [{ value: 'last7', label: 'The last 7 days' }, { value: 'last30', label: 'The last 30 days' }, { value: 'last90', label: 'The last 90 days' }, { value: 'prevWeek', label: 'The week before' }, { value: 'prevMonth', label: 'The month before' }, { value: 'monthToDate', label: 'This month until now' }, { value: 'saved', label: 'The same days each time' }]
export const people = (recipients: string): string[] => recipients.split(',').map((x) => x.trim()).filter(Boolean)
export const isMail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
/** What Nexus noted when a mail went out before all days were there: "IT is 4 days behind the end of this window; DE is …". Markets that miss the same days stand together. */
export function staleSaid(note: string): string {
  const by = new Map<number, string[]>()
  for (const part of note.split('; ')) { const m = /^(\S+) is (\d+) days behind the end of this window$/.exec(part); if (!m) return note; const n = Number(m[2]); by.set(n, [...(by.get(n) ?? []), adsMarketName(m[1]!)]) }
  return [...by].map(([n, names]) => `${listOf(names)}: the last ${plural(n, 'day')} ${n === 1 ? 'was' : 'were'} missing`).join('. ')
}
const PARTS: Readonly<Record<string, string>> = { markets: 'Markets', 'ad products': 'Kinds of ad', grouping: 'One line for each', columns: 'Columns' }
/** What a version of a saved report changed. The server notes it with its own names: "columns: added cost; removed acos; sort default → cost desc". */
export function versionSaid(note: string | null, version: number): string {
  if (!note || note === 'Created') return version === 1 ? 'First version' : '–'
  if (note === 'Saved with no changes') return 'Nothing changed'
  const back = /^Restored from v(\d+)$/.exec(note); if (back) return `Back to version ${back[1]}`
  let part = '', m: RegExpExecArray | null
  const name = (x: string) => (part === 'markets' ? adsMarketName(x) : part === 'ad products' ? KIND[x] : COLUMN[x]) ?? x, said: string[] = []
  for (const t of note.split('; ')) {
    if ((m = /^renamed "(?:.*)" → "(.*)"$/.exec(t))) said.push(`New name: “${m[1]}”`)
    else if ((m = /^window .+ became (.+)→(.+)$/.exec(t))) said.push(m[1] === 'any' || m[2] === 'any' ? 'Always the last days' : `Days: ${dayWords(m[1]!)} to ${dayWords(m[2]!)}`)
    else if ((m = /^(?:(markets|ad products|grouping|columns): )?(added|removed) (.+)$/.exec(t))) { const first = !!m[1]; if (m[1]) part = m[1]; const list = listOf(m[3]!.split(', ').map(name)); said.push(`${first ? `${PARTS[part]}: ` : ''}${m[2] === 'added' ? 'with' : 'without'} ${list}`) }
    else if ((m = /^search "(.*)"$/.exec(t))) said.push(`Search: “${m[1]}”`)
    else if (t === 'search cleared') said.push('No search')
    else if ((m = /^sort .+ → (\S+)(?: (?:asc|desc))?$/.exec(t))) said.push(m[1] === 'default' ? 'Sorted as at first' : `Sorted by ${COLUMN[m[1]!] ?? m[1]}`)
    else return note
  }
  return said.join(', ')
}
/** The report with the numbers of a file that was read in, on the days of that file: without them it opens on the last 30, where such a file has nothing. */
export const fileReport = (f: { windowStart: string | null; windowEnd: string | null } | null | undefined): string => `/marketing/ads/reporting/console-import?chs=amazon${f?.windowStart && f.windowEnd ? `&from=${f.windowStart.slice(0, 10)}&to=${f.windowEnd.slice(0, 10)}` : ''}`
/** Why a file was not read. */
export function fileSaid(said: string): string {
  const m = /^Not an Amazon unified-report export — missing (.+)$/.exec(said)
  return m ? `It is not the report “Unified” of the ads console. These columns are missing: ${m[1]}.` : said
}
export type MailState = 'Sent' | 'Not sent' | 'Mails are off' | null
export const mailState = (status: string | null | undefined): MailState => (!status ? null : status === 'SENT' ? 'Sent' : status === 'DRY_RUN' ? 'Mails are off' : 'Not sent')

/** The mail of a saved report. Null: it has none. Undefined: nobody knows yet, so no window may offer to make one. Pure. */
export const planOf = <M extends { savedReportId: string }>(savedId: string | null, mails: readonly M[] | null, waits: boolean): M | null | undefined => (waits ? undefined : savedId === null ? null : mails === null ? undefined : mails.find((m) => m.savedReportId === savedId) ?? null)
/**
 * The days that a change ("12% less than before") does not count, or null. A day of a market counts only when it and its day before both have
 * numbers: late or missing ones, as zero, would be a drop or a rise that never was. `w` is null when no day has both: then no change is said.
 */
export function leftOutSaid(w: { todayLeftOut: boolean; lateDays?: number; leftOut?: ReadonlyArray<{ market: string; days: number }>; weekly?: boolean } | null | undefined): string | null {
  if (w === null) return 'No change is said: Nexus has no days with numbers on both sides.'
  const late = w?.lateDays ?? 0, today = w?.todayLeftOut ? 'Today is not in the change: its numbers are not complete.' : null
  if (w?.leftOut?.length) {
    const by = new Map<number, string[]>()
    for (const x of w.leftOut) by.set(x.days, [...(by.get(x.days) ?? []), adsMarketName(x.market)])
    const why = `because one of its two sides has no numbers: ${listOf([...by].map(([n, names]) => `${plural(n, w.weekly ? 'week' : 'day')} of ${listOf(names)}`))}.`
    return today ? `${today} Also not in it, ${why}` : `Not in the change, ${why}`
  }
  if (late === 0) return today
  if (!today) return late === 1 ? 'The last day has no numbers yet, so it is not in the change.' : `The last ${late} days have no numbers yet, so they are not in the change.`
  return `Today and ${late === 1 ? 'yesterday' : `the ${late} days before it`} have no numbers yet, so they are not in the change.`
}
const SUM: ReadonlyArray<readonly [RegExp, string]> = [
  [/^"(.+)" is not a metric on this report$/, 'There is no number “$1” here. Take one from “Put in”'], [/^Unexpected character "(.+)"$/, '“$1” cannot stand in a sum'],
  [/^Missing a closing bracket$/, 'A bracket “)” is missing'], [/^Unexpected closing bracket$/, 'There is one bracket “)” too much'], [/^A formula must reference at least one metric.*$/, 'Put in one number of the report at least'], [/^The formula is too long.*$/, 'The sum is too long'],
]
/** What is wrong with a sum that a person writes: the server says it in words of a program, with a place that nobody counts. */
export function sumSaid(error: string | null | undefined): string {
  const said = (error ?? '').replace(/ \(at position \d+\)$/, '')
  for (const [is, words] of SUM) if (is.test(said)) return said.replace(is, words)
  return 'The sum is not complete'
}
/** "1 Mar to 31 Mar". */
export const daysSaid = (d: { from: string; to: string }): string => (d.from === d.to ? dayWords(d.from) : `${dayWords(d.from)} to ${dayWords(d.to)}`)
/** Files that were read in: a line with one sum for more days than the ones that are chosen. */
export const notWholeSaid = (n: { lines: number; from: string; to: string }): string => n.lines === 1
  ? `1 line of your files has one sum for ${daysSaid(n)}. That is more than the days you chose, so it is not in the numbers.`
  : `${count(n.lines)} lines of your files have one sum each for days from ${dayWords(n.from)} to ${dayWords(n.to)}. That is more than the days you chose, so they are not in the numbers.`
/** Lines of two files that can be the same, and nobody can know: one file lacks a column that the other one has. `d`: the days, in the report. */
export const unsureSaid = (n: number, d?: { from: string; to: string }): string =>
  `${plural(n, 'line')}${d ? ` of ${daysSaid(d)}` : ' of this file'} can be the same as ${n === 1 ? 'one' : 'lines'} of another file. One of the two files does not name the ad, the product, the keyword or the place, so nobody can know. ${d ? 'All of them are in the numbers' : 'All of them will count'}. Files with the same columns can be told apart.`
/** Before the yes: the file names no ad and no product, and neither did the older one. */
export const namelessSaid = (n: number): string =>
  `${plural(n, 'line')} ${n === 1 ? 'has' : 'have'} other numbers than before, for the same days. This file names no ad and no product. If it is about another product than the older file, throw it away and take the file with the column “Ad ID”.`
