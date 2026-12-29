/**
 * What the address of the page Rank & share holds, in the words of the page now and of the two pages before it. Pure.
 *
 *   view     keywords (no word) · market · rules
 *   show     one of the chips                          list    the list of words; "all" on Keywords: every word of every list
 *   week     another week, by its first day            ads     the days of our ads: 7, 14 (30 has no word)
 *   brand    1: my brand words too                     q       the words of the search box
 *   word     the window of a search · tab              rule    the window of a rule · tab
 *   asks     the questions of the rules: 1, or a rule  win     about · lists · places
 *   land     the market of the list, when the bar "Where" holds several (`at` is a word of the bar: single places)
 *   product, portfolio, campaign: one of them
 *
 * Before: `kw=`, `row=<search>@<market>`, `period`, `adWindow`, `branded`, `measured`, `signal`, `view=unbid`, `line`, `weeks`, and a
 * list that kept its order and page.
 */
import { marketToWhere } from '../../_where/oldMarket'
import { modesOf, ruleTabOf, type RuleTab } from '../bid/address'
import { SHOWS, type Show } from './rank'

export const VIEWS = ['keywords', 'market', 'rules'] as const
export type View = (typeof VIEWS)[number]
export const viewOf = (raw: string | null | undefined): View => ((VIEWS as readonly string[]).includes(raw ?? '') ? (raw as View) : 'keywords')
export const showOf = (raw: string | null | undefined): Show => ((SHOWS as readonly string[]).includes(raw ?? '') ? (raw as Show) : 'all')
export const RULE_SHOWS = ['', 'on', 'ASK', 'AUTO', 'WATCH', 'OFF', 'did', 'held', 'arch'] as const
export type RuleShow = (typeof RULE_SHOWS)[number]
export const ruleShowOf = (raw: string | null | undefined): RuleShow => { const v = raw ?? ''; return (RULE_SHOWS as readonly string[]).includes(v) ? (v as RuleShow) : modesOf(v.toUpperCase())[0] ?? '' }
export const WORD_TABS = ['overview', 'products', 'ads', 'weeks', 'history'] as const
export type WordTab = (typeof WORD_TABS)[number]
export const wordTabOf = (raw: string | null | undefined): WordTab => ((WORD_TABS as readonly string[]).includes(raw ?? '') ? (raw as WordTab) : 'overview')
export const WINS = ['about', 'lists', 'places'] as const
export type Win = (typeof WINS)[number]
export const winOf = (raw: string | null | undefined): Win | null => ((WINS as readonly string[]).includes(raw ?? '') ? (raw as Win) : null)
export const AD_DAYS = ['7', '14', '30'] as const
export const adDaysOf = (raw: string | null | undefined): string => ((AD_DAYS as readonly string[]).includes(raw ?? '') ? raw! : '30')
export const weekOf = (raw: string | null | undefined): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(raw ?? '') ? raw! : null)
export { ruleTabOf, type RuleTab }
/** The word for the market that you press on the page. Never a word of the bar "Where": that would throw its places away. */
export const LAND = 'land'

const SIGNAL: Readonly<Record<string, Show>> = { outbid: 'outbid', 'weak-relevance': 'noclick', cannibalized: 'two' }
/** An address of before, in the words of this page; null when it is one of now. Its market is the one of the bar "Where". */
export function modernAddress(search: string): string | null {
  const q = new URLSearchParams(search), was = q.toString(), move = (from: string, to: string, say: (v: string) => string | null = (v) => v) => { const v = q.get(from); if (v === null) return; q.delete(from); const now = say(v); if (now) q.set(to, now) }
  for (const k of ['sort', 'dir', 'page', 'pageSize', 'limit', 'offset', 'weeks', 'kind']) q.delete(k)
  if (q.get('view') === 'keywords') q.delete('view')
  if (q.get('view') === 'unbid') { q.set('view', 'market'); q.set('show', 'nobid') }
  move('signal', 'show', (v) => SIGNAL[v] ?? null)
  move('measured', 'show', (v) => (v === 'yes' ? 'has' : v === 'no' ? 'none' : null))
  move('period', 'week', weekOf)
  move('adWindow', 'ads', (v) => (v === '7' || v === '14' ? v : null))
  move('branded', 'brand', (v) => (v === '1' || v === 'true' ? '1' : null))
  move('line', 'product')
  move('kw', 'word')
  const row = q.get('row')
  if (row !== null) { q.delete('row'); const at = row.lastIndexOf('@'), word = at > 0 ? row.slice(0, at) : row; if (word) q.set('word', word); if (at > 0 && !q.has('market')) q.set('market', row.slice(at + 1).toUpperCase()) }
  if (q.has('archived')) { if (q.get('view') === 'rules' && q.get('archived') === '1') q.set('show', 'arch'); q.delete('archived') }
  marketToWhere(q)
  const now = q.toString()
  return now === was ? null : now
}
/** The page Share of voice is a view of this one: a link with a word of its market report opens that, every other one the rules. */
export function fromShareOfVoice(search: string): string {
  const q = new URLSearchParams(search), report = ['list', 'period', 'signal', 'row', 'adWindow', 'branded', 'q', 'line', 'portfolio', 'campaign', 'weeks', 'measured'].some((k) => q.has(k)) || q.get('view') === 'unbid'
  if (!q.get('view') || q.get('view') === 'all') q.set('view', report ? 'market' : 'rules')
  return modernAddress(q.toString()) ?? q.toString()
}
