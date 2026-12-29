/**
 * What the address of the page Keyword harvest holds, in the words of the page now and of the page before. Pure.
 *
 *   view     searches (no word) · rules · sources
 *   show     which list of the view: a chip of the searches, of the rules or of the sources
 *   term     the window of a search · tab
 *   rule     the window of a rule · tab         source  the window of an ad group · tab
 *   asks     everything that waits: 1, or the rule that asks
 *   q        the words of the search box        by, kind  "More filters"
 *
 * Before: view=terms, list=skipped, tab=results, rq / sq for the words of the rules and the sources, other words in `show`.
 */
import { marketToWhere } from '../../_where/oldMarket'
import { modesOf, ruleTabOf, type RuleTab } from '../bid/address'
import { showOf, type Show } from './searches/searchModel'

export type HarvestView = 'searches' | 'rules' | 'sources'
export const viewOf = (raw: string | null | undefined): HarvestView => (raw === 'rules' || raw === 'sources' ? raw : 'searches')

export const TERM_TABS = ['overview', 'where', 'help', 'history'] as const
export type TermTab = (typeof TERM_TABS)[number]
export const termTabOf = (raw: string | null | undefined): TermTab => (raw === 'results' ? 'help' : (TERM_TABS as readonly string[]).includes(raw ?? '') ? (raw as TermTab) : 'overview')

export const RULE_SHOWS = ['', 'on', 'ASK', 'AUTO', 'WATCH', 'OFF', 'did', 'held', 'arch'] as const
export type RuleShow = (typeof RULE_SHOWS)[number]
const RULE_WAS: Readonly<Record<string, RuleShow>> = { harvested: 'did', asks: '' }
export const ruleShowOf = (raw: string | null | undefined): RuleShow => { const v = raw ?? '', up = v.toUpperCase(); return RULE_WAS[v] ?? ((RULE_SHOWS as readonly string[]).includes(v) ? (v as RuleShow) : modesOf(up)[0] ?? '') }

export const SOURCE_SHOWS = ['', 'with', 'without', 'sold', 'off'] as const
export type SourceShow = (typeof SOURCE_SHOWS)[number]
const SOURCE_WAS: Readonly<Record<string, SourceShow>> = { rule: 'with', norule: 'without', converting: 'sold', paused: 'off' }
export const sourceShowOf = (raw: string | null | undefined): SourceShow => SOURCE_WAS[raw ?? ''] ?? ((SOURCE_SHOWS as readonly string[]).includes(raw ?? '') ? ((raw ?? '') as SourceShow) : '')
export const SOURCE_TABS = ['searches', 'rules', 'history'] as const
export type SourceTab = (typeof SOURCE_TABS)[number]
export const sourceTabOf = (raw: string | null | undefined): SourceTab => ((SOURCE_TABS as readonly string[]).includes(raw ?? '') ? (raw as SourceTab) : 'searches')

export { ruleTabOf, showOf, type RuleTab, type Show }

/** An address of the page before, in the words of this one; null when it is one of now. Its market is the one of the bar "Where". */
export function modernAddress(search: string): string | null {
  const q = new URLSearchParams(search), was = q.toString(), view = viewOf(q.get('view'))
  if (q.get('view') === 'terms') q.delete('view')
  if (q.get('list')) { if (q.get('list') === 'skipped') q.set('show', 'skipped'); q.delete('list') }
  if (view === 'searches' && q.get('tab') === 'results') q.set('tab', 'help')
  for (const k of ['rq', 'sq']) { const v = q.get(k); if (v !== null) { if (!q.has('q') && v) q.set('q', v); q.delete(k) } }
  const show = q.get('show')
  if (show !== null) {
    if (view === 'rules') { if (show === 'asks') { q.delete('show'); if (!q.has('asks')) q.set('asks', '1') } else { const n = ruleShowOf(show); if (n) q.set('show', n); else q.delete('show') } }
    if (view === 'sources') { const n = sourceShowOf(show); if (n) q.set('show', n); else q.delete('show') }
  }
  if (view === 'rules' && q.get('archived') === '1') { q.set('show', 'arch'); q.delete('archived') }
  marketToWhere(q)
  const now = q.toString()
  return now === was ? null : now
}
