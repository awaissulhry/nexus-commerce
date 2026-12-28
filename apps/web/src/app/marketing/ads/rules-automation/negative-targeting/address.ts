/**
 * What the address of the page Negative targeting holds, in the words of the page now and of the page before. Pure.
 *
 *   view     wasting (no word) · stopped · words · rules
 *   show     which list of the view: one of its chips
 *   row      the window of a row of Wasting or Stopped · tab        word   the window of a word · tab
 *   rule     the window of a rule · tab
 *   asks     everything that waits: 1, or the rule that asks        protected   the protected words: 1 · tab
 *   q        the words of the search box                            kind, by    "More filters"
 *
 * Before: other words in `show`, `kind=term`, tab=terms, `archived=1`, and a list that kept its order and page (`sort`, `page`).
 */
import { marketToWhere } from '../../_where/oldMarket'
import { modesOf, ruleTabOf, type RuleTab } from '../bid/address'
import { SHOWS, type Show } from './waste/rows'
import { STOP_SHOWS, type StopShow } from './waste/stopped'
import { WORD_SHOWS, type WordShow } from './words/words'

export const VIEWS = ['wasting', 'stopped', 'words', 'rules'] as const
export type View = (typeof VIEWS)[number]
export const viewOf = (raw: string | null | undefined): View => ((VIEWS as readonly string[]).includes(raw ?? '') ? (raw as View) : 'wasting')

const oneOf = <T extends string>(list: readonly T[], was: Readonly<Record<string, T>>) => (raw: string | null | undefined): T | null => was[raw ?? ''] ?? ((list as readonly string[]).includes(raw ?? '') ? (raw as T) : null)
export const showOf = oneOf<Show>(SHOWS, { 'turned-on': 'on', clashes: 'clash' })
export const stopShowOf = oneOf<StopShow>(STOP_SHOWS, { kept: 'paused', negated: 'blocked', 'turned-on': 'on', 'still-bought': 'still' })
export const wordShowOf = oneOf<WordShow>(WORD_SHOWS, {})

export const RULE_SHOWS = ['', 'on', 'ASK', 'AUTO', 'WATCH', 'OFF', 'did', 'held', 'arch'] as const
export type RuleShow = (typeof RULE_SHOWS)[number]
export const ruleShowOf = (raw: string | null | undefined): RuleShow => { const v = raw ?? ''; return (RULE_SHOWS as readonly string[]).includes(v) ? (v as RuleShow) : modesOf(v.toUpperCase())[0] ?? '' }

export const ROW_TABS = ['overview', 'where', 'history'] as const
export type RowTab = (typeof ROW_TABS)[number]
export const rowTabOf = (raw: string | null | undefined): RowTab => ((ROW_TABS as readonly string[]).includes(raw ?? '') ? (raw as RowTab) : 'overview')
export const STOP_TABS = ['help', 'where', 'history'] as const
export type StopTab = (typeof STOP_TABS)[number]
export const stopTabOf = (raw: string | null | undefined): StopTab => ((STOP_TABS as readonly string[]).includes(raw ?? '') ? (raw as StopTab) : 'help')
export const WORD_TABS = ['overview', 'searches', 'where', 'history'] as const
export type WordTab = (typeof WORD_TABS)[number]
export const wordTabOf = (raw: string | null | undefined): WordTab => (raw === 'terms' ? 'searches' : (WORD_TABS as readonly string[]).includes(raw ?? '') ? (raw as WordTab) : 'overview')
export const SAFE_TABS = ['words', 'kept', 'history'] as const
export type SafeTab = (typeof SAFE_TABS)[number]
export const safeTabOf = (raw: string | null | undefined): SafeTab => ((SAFE_TABS as readonly string[]).includes(raw ?? '') ? (raw as SafeTab) : 'words')
export { ruleTabOf, type RuleTab }

export const KINDS = ['search', 'keyword', 'page'] as const
const KIND_WAS: Readonly<Record<string, string>> = { term: 'search,page', all: '' }
/** The kinds a list keeps; none: every kind. */
export const kindsOf = (raw: string | null | undefined): string[] => (raw ?? '').split(',').filter((x) => (KINDS as readonly string[]).includes(x))

/** An address of the page before, in the words of this one; null when it is one of now. Its market is the one of the bar "Where". */
export function modernAddress(search: string): string | null {
  const q = new URLSearchParams(search), was = q.toString(), view = viewOf(q.get('view'))
  if (q.get('view') === 'wasting') q.delete('view')
  for (const k of ['sort', 'page', 'pageSize']) q.delete(k)
  const show = q.get('show'), kind = q.get('kind'), put = (v: string | null) => { if (v) q.set('show', v); else q.delete('show') }
  if (show !== null) put(view === 'stopped' ? stopShowOf(show) : view === 'words' ? wordShowOf(show) : view === 'rules' ? ruleShowOf(show) : showOf(show))
  if (kind !== null && kind in KIND_WAS) { if (KIND_WAS[kind]) q.set('kind', KIND_WAS[kind]!); else q.delete('kind') }
  if (view === 'words' && q.get('tab') === 'terms') q.set('tab', 'searches')
  if (view === 'stopped' && q.get('tab') === 'overview') q.delete('tab')
  if (q.has('archived')) { if (view === 'rules' && q.get('archived') === '1') q.set('show', 'arch'); q.delete('archived') }
  marketToWhere(q)
  const now = q.toString()
  return now === was ? null : now
}
