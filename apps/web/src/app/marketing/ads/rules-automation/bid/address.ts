/**
 * The address of the Bids page, and what the words of the page before it mean. Links of other pages, saved links and
 * bookmarks go on working: every old word is read here. Pure.
 *
 *   view=keywords              the keywords, not the rules (before: view=bids)
 *   view=rates                 the rate of every eBay listing; rate=over or rate=none: only the ones that lose money, or have no ad
 *   rule=<id>&tab=<tab>        the window of one rule; rule=brain the Brain's
 *   bid=<targetId>&tab=<tab>   the window of one keyword; with to=<cents> the window to change its bid opens once, with that bid in it
 *   asks=<rule id | 1>         everything that waits, at one rule or at all
 *   win=order                  who wins when two want the same bid
 *   show=a,b                   which rules or keywords; mode=a,b which modes; who=a,b who sets the bid; match=a,b
 *   q=<words>                  the search; archived=1 the archived rules
 *   portfolio · campaign · adGroup · product   the filter this page shares with harvest and negatives (scopeFilterModel.ts)
 */
import { MODES, type BidMode } from './rules/bidRulesModel'
import { OWNER_KINDS, type OwnerKind } from './bids/bidsModel'

const many = (v: string | null | undefined) => [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))]

/** rates: the listings of eBay with their rate; only with eBay alone in the bar "Where". */
export type BidsPageView = 'rules' | 'rates' | 'keywords'
export const viewOf = (raw: string | null | undefined): BidsPageView => (raw === 'keywords' || raw === 'bids' ? 'keywords' : raw === 'rates' ? 'rates' : 'rules')

export const RULE_TABS = ['what', 'waiting', 'try', 'history', 'help'] as const
export type RuleTab = (typeof RULE_TABS)[number]
const RULE_TAB_WAS: Record<string, RuleTab> = { overview: 'what', settings: 'what', preview: 'try', effect: 'help' }
export const ruleTabOf = (raw: string | null | undefined): RuleTab | null => (RULE_TABS as readonly string[]).includes(raw ?? '') ? (raw as RuleTab) : RULE_TAB_WAS[raw ?? ''] ?? null

export const BRAIN_TABS = ['camps', 'did', 'clash', 'help'] as const
export type BrainTab = (typeof BRAIN_TABS)[number]
const BRAIN_TAB_WAS: Record<string, BrainTab> = { overview: 'camps', campaigns: 'camps', what: 'camps', history: 'did', clashes: 'clash', effect: 'help' }
export const brainTabOf = (raw: string | null | undefined): BrainTab => (BRAIN_TABS as readonly string[]).includes(raw ?? '') ? (raw as BrainTab) : BRAIN_TAB_WAS[raw ?? ''] ?? 'camps'

/** two: two helpers wanted another bid within a day · also: set up to be written by more than one · changed: in 7 days. */
export const KEYWORD_SHOWS = ['two', 'also', 'changed', 'low', 'left', 'refused'] as const
export type KeywordShow = (typeof KEYWORD_SHOWS)[number]
const KEYWORD_SHOW_WAS: Record<string, KeywordShow> = { changed7d: 'changed', contested: 'also' }
export const keywordShows = (raw: string | null | undefined): KeywordShow[] => [...new Set(many(raw).flatMap((v) => ((KEYWORD_SHOWS as readonly string[]).includes(v) ? [v as KeywordShow] : KEYWORD_SHOW_WAS[v] ? [KEYWORD_SHOW_WAS[v]!] : [])))]

export const RULE_SHOWS = ['waiting', 'changed'] as const
export type RuleShow = (typeof RULE_SHOWS)[number]
export const ruleShows = (raw: string | null | undefined): RuleShow[] => many(raw).filter((v): v is RuleShow => (RULE_SHOWS as readonly string[]).includes(v))

export const modesOf = (raw: string | null | undefined): BidMode[] => many(raw).map((v) => v.toUpperCase()).filter((v): v is BidMode => (MODES as readonly string[]).includes(v))
export const ownersOf = (raw: string | null | undefined): OwnerKind[] => many(raw).map((v) => v.toUpperCase()).filter((v): v is OwnerKind => (OWNER_KINDS as readonly string[]).includes(v))
/** A bid that a link brought, in cents; null: none, or no bid. */
export const bidToOf = (raw: string | null | undefined): number | null => (/^[1-9]\d{0,6}$/.test(raw ?? '') ? Number(raw) : null)
export const matchesOf = (raw: string | null | undefined): string[] => many(raw)

/**
 * The address in the words of the bar "Where" (`mks`) and of this page; null when it holds nothing old. Only what cannot
 * simply be read where it stands is written again: the market, a tile that was a set of modes, an old "new rule" link.
 */
export function modernAddress(search: string): string | null {
  const q = new URLSearchParams(search)
  let old = false
  if (q.has('market')) {
    old = true
    const codes = many(q.get('market')).map((m) => m.toUpperCase()).filter((m) => /^[A-Z]{2}$/.test(m))
    q.delete('market')
    if (codes.length && !q.has('mks') && !q.has('at')) q.set('mks', codes.join(','))
  }
  if (q.get('show') === 'on') { old = true; q.delete('show'); if (!q.has('mode')) q.set('mode', 'WATCH,ASK,AUTO') }
  if (q.get('new') === '1') { old = true; q.delete('new'); q.set('builder', 'new') }
  // Commas stay commas, so a copied address can be read.
  return old ? q.toString().replace(/%2C/g, ',') : null
}

export { marketsOf } from '../../_parts/whereAsked'
