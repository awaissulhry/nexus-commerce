/** The choice of the Change log as the server reads it, old saved links, and the words of its filters. Pure (`log.vitest.test.ts`). */
import { ADS_TODAY_MAKERS, type AdsTodayLogHead, type AdsTodayMaker, type AdsTodayRun, type AdsTodayStep } from '@nexus/shared/ads-today'
import { ymd } from '../campaigns/_manager/format'

/** What a change was about: one word of the page holds the kinds of the API that belong to it. */
export const WHAT: ReadonlyArray<{ id: string; label: string; kinds: readonly string[] }> = [
  { id: 'bid', label: 'Bid', kinds: ['bid'] }, { id: 'group', label: 'Bid of an ad group', kinds: ['start_bid'] }, { id: 'rate', label: 'Rate', kinds: ['rate', 'rate_cap'] }, { id: 'budget', label: 'Budget', kinds: ['budget', 'cap', 'limits_budget'] }, { id: 'place', label: 'Placement', kinds: ['place_top', 'place_rest', 'place_page', 'places'] },
  { id: 'new', label: 'New keyword', kinds: ['keyword_new', 'keywords', 'found'] }, { id: 'block', label: 'Blocked word', kinds: ['block', 'block_gone'] }, { id: 'onoff', label: 'On and off', kinds: ['status', 'kept_off', 'kept_off_over', 'kept_off_no'] }, { id: 'ads', label: 'Products and listings', kinds: ['product_new', 'ad_new', 'picture', 'listings_in', 'listings_out', 'matched', 'cost'] },
  { id: 'made', label: 'Campaign made or changed', kinds: ['campaign_new', 'group_new', 'portfolio_new', 'copied', 'name', 'portfolio', 'bidding_type', 'first_day', 'last_day', 'target_acos', 'limits_bid', 'limit_own', 'currency', 'locks'] }, { id: 'note', label: 'Note', kinds: ['note'] },
  { id: 'switch', label: 'Switch, rule or limit', kinds: ['rule_switch', 'may', 'stop_start', 'rule_level', 'helper', 'rule', 'schedule', 'limit', 'protected'] },
  { id: 'other', label: 'Other', kinds: ['page_one_saw', 'checked', 'harvest_place', 'accepted', 'other'] },
]
/** What became of it. `bad`: held back or refused; `back`: taken back. */
export const WENT_CHOICE: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'arrived', label: 'Arrived' }, { id: 'on_its_way', label: 'On its way' }, { id: 'bad', label: 'Did not arrive' }, { id: 'held', label: 'Held back' }, { id: 'refused', label: 'Refused' }, { id: 'stopped', label: 'Stopped' }, { id: 'replaced', label: 'Replaced' }, { id: 'not_known', label: 'Not known' }, { id: 'test', label: 'Test, not sent' }, { id: 'changed_there', label: 'Changed there' }, { id: 'back', label: 'Taken back' },
]
const list = (v: string | null) => [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))]

/** The columns the server can sort by, over all pages. Nothing chosen: the newest first. */
export const LOG_SORTS = ['when', 'who', 'name', 'market', 'shop'] as const
export type LogSort = (typeof LOG_SORTS)[number]
export interface LogChoice { from: string; to: string; maker: AdsTodayMaker[]; what: string[]; went: string[]; by: string | null; product: string | null; campaign: string | null; portfolio: string | null; q: string; hourly: boolean; back: boolean; noname: boolean; noreason: boolean; page: number; per: number; sort: LogSort; dir: 'asc' | 'desc' }
const DAY = 86_400_000
export function choiceOf(p: URLSearchParams, now = new Date()): LogChoice {
  const day = (k: string) => { const v = p.get(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null }, on = (k: string) => p.get(k) === '1', n = (k: string, d: number, most: number) => { const v = Number(p.get(k)); return Number.isInteger(v) && v >= 1 && v <= most ? v : d }
  return {
    from: day('from') ?? ymd(new Date(now.getTime() - 6 * DAY)), to: day('to') ?? ymd(now), maker: list(p.get('maker')).filter((m): m is AdsTodayMaker => (ADS_TODAY_MAKERS as readonly string[]).includes(m)), what: list(p.get('what')).filter((w) => WHAT.some((x) => x.id === w)), went: list(p.get('went')).filter((w) => WENT_CHOICE.some((x) => x.id === w)),
    by: p.get('by'), product: p.get('product'), campaign: p.get('campaign'), portfolio: p.get('portfolio'), q: p.get('q') ?? '', hourly: on('hourly') || list(p.get('maker')).includes('plan'), back: on('back'), noname: on('noname'), noreason: on('noreason'), page: n('page', 1, 1000), per: n('per', 50, 200),
    sort: LOG_SORTS.find((s) => s === p.get('sort')) ?? 'when', dir: p.get('dir') === 'asc' ? 'asc' : 'desc',
  }
}
/** The question to the server: the places of the bar "Where" and this choice. `head`: only the time and the places. */
export function queryOf(c: LogChoice, where: Record<string, string>, head = false): string {
  const p = new URLSearchParams({ ...where, from: c.from, to: c.to, ...(c.hourly ? { hourly: '1' } : {}) })
  if (head) return p.toString()
  const put = (k: string, v: string | null) => { if (v) p.set(k, v) }
  put('maker', c.maker.join(',')); put('what', c.what.flatMap((w) => WHAT.find((x) => x.id === w)?.kinds ?? []).join(',')); put('went', c.went.join(',')); put('by', c.by); put('product', c.product); put('campaign', c.campaign); put('portfolio', c.portfolio); put('q', c.q.trim())
  put('back', c.back ? '1' : null); put('noname', c.noname ? '1' : null); put('noreason', c.noreason ? '1' : null); p.set('page', String(c.page)); p.set('per', String(c.per))
  if (c.sort !== 'when' || c.dir !== 'desc') { p.set('sort', c.sort); p.set('dir', c.dir) }
  return p.toString()
}
/** The first number: the changes of today, or, when today is not in the chosen days, all of these days. */
export const firstTile = (h: Pick<AdsTodayLogHead, 'today' | 'byDay'>, to: string, today: string): { label: string; n: number } => (to < today ? { label: 'Changes', n: h.byDay.reduce((sum, d) => sum + d.n, 0) } : { label: 'Changes today', n: h.today })
export const isNarrowed = (c: LogChoice): boolean => c.maker.length > 0 || c.what.length > 0 || c.went.length > 0 || !!(c.by || c.product || c.campaign || c.portfolio || c.q.trim()) || c.back || c.noname || c.noreason
/** Everything a person can choose, taken away: for "Show all changes". */
export const CLEAR: Readonly<Record<string, null>> = { maker: null, what: null, went: null, by: null, product: null, campaign: null, portfolio: null, q: null, back: null, noname: null, noreason: null, page: null }

const OLD_KIND: Readonly<Record<string, string>> = { bid: 'bid,group', harvest: 'new,block', negative: 'block', budget: 'budget', placement: 'place' }
const OLD_FIELD: Readonly<Record<string, string>> = { dailyBudget: 'budget', bid: 'bid', defaultBid: 'group', status: 'onoff' }
/** A saved link, or one of another page, in the words of today. */
export function fromOld(p: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(p), kind = p.get('kind'), field = p.get('field'), id = p.get('campaignId')
  if (kind !== null) { out.delete('kind'); if (OLD_KIND[kind] && !out.has('what')) out.set('what', OLD_KIND[kind]!) }
  if (field !== null) { out.delete('field'); const w = OLD_FIELD[field] ?? (/^PLACEMENT/.test(field) ? 'place' : null); if (w && !out.has('what')) out.set('what', w) }
  if (id !== null) { out.delete('campaignId'); if (id && !out.has('campaign')) out.set('campaign', id) }
  return out
}

// ── look by look ────────────────────────────────────────────────────────────────────────────────

/** "7 changes": what a look did at the shop, in one line of tags. */
export const RESULT: ReadonlyArray<{ id: string; label: string; fits: (r: AdsTodayRun) => boolean }> = [
  { id: 'all', label: 'All arrived', fits: (r) => r.arrived === r.n }, { id: 'some', label: 'Some did not arrive', fits: (r) => r.held + r.refused > 0 }, { id: 'way', label: 'On their way', fits: (r) => r.onTheirWay > 0 },
]
const WHY_NOT: Readonly<Record<string, string>> = { back: 'Taken back', again: 'The next look sets it again', late: 'Over 24 hours', nothing: 'Nothing arrived', one_by_one: 'One by one, in the changes' }
export const runBackWords = (r: Pick<AdsTodayRun, 'why'>): string => WHY_NOT[r.why ?? ''] ?? ''
/** `amazon:<id of the look>`: the id its way back takes. */
export const runIdOf = (r: Pick<AdsTodayRun, 'id'>): string => r.id.slice(r.id.indexOf(':') + 1)

// ── switches and limits ─────────────────────────────────────────────────────────────────────────

export interface Control { id: string; at: string; by: string; userId: string | null; kind: string; what: string; from: string | null; to: string | null; ruleId?: string }
const STEP: Readonly<Record<string, AdsTodayStep>> = { Off: 'OFF', Watch: 'WATCH', 'Ask me': 'ASK', Auto: 'AUTO' }, RANK: readonly AdsTodayStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
/** The level a rule had before is not written down: it is the one of its change before, when that stands in the list. The newest first. */
export const withBefore = (rows: readonly Control[]): Control[] => rows.map((r, i) => (r.from === null && r.ruleId ? { ...r, from: rows.slice(i + 1).find((x) => x.ruleId === r.ruleId)?.to ?? null } : r))
/** May Nexus do more after it, or less? Null: that cannot be told. */
export function doesMore(r: Pick<Control, 'kind' | 'from' | 'to'>): boolean | null {
  if (r.kind === 'stop') return false
  if (r.kind === 'start') return true
  if (r.kind === 'campaign-allowed') return r.to === 'Yes' ? true : r.to === 'No' ? false : null
  // Without the tax a sale leaves less for ads; with it back in the number, more.
  if (r.kind === 'tax-out') return r.to === 'With the tax in it' ? true : r.to?.startsWith('Without the tax') ? false : null
  const a = r.from ? STEP[r.from] : undefined, b = r.to ? STEP[r.to] : undefined
  return a && b && a !== b ? RANK.indexOf(b) > RANK.indexOf(a) : null
}
export const stepOf = (word: string | null): AdsTodayStep | null => (word ? STEP[word] ?? null : null)

// ── the weeks ───────────────────────────────────────────────────────────────────────────────────

/** "14 to 20 Dec". */
export function weekWords(monday: string, sunday: string): string {
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], d = (s: string) => Number(s.slice(8, 10)), n = (s: string) => m[Number(s.slice(5, 7)) - 1]
  return n(monday) === n(sunday) ? `${d(monday)} to ${d(sunday)} ${n(sunday)}` : `${d(monday)} ${n(monday)} to ${d(sunday)} ${n(sunday)}`
}
/** One sentence about the week, from the change of cost and sales in percent. Null: one of them cannot be compared. */
export function weekSays(costPct: number | null, salesPct: number | null): string | null {
  if (costPct == null || salesPct == null) return null
  const w = (p: number) => (Math.abs(p) < 3 ? 'about the same' : `${Math.abs(p).toFixed(0)}% ${p > 0 ? 'more' : 'less'}`), good = salesPct - costPct
  return `${good >= 3 ? 'A good week' : good <= -3 ? 'A weaker week' : 'A week like the one before'}: the ads cost ${w(costPct)} and sold ${w(salesPct)}.`
}
