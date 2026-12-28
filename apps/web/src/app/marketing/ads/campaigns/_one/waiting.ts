/**
 * "Waiting for you": what a rule wants to change here, in plain words, from the three places that hold such questions:
 * the rules of Amazon (`/advertising/suggestions`), the rules of eBay and the guards of page one. Pure (`one.vitest.test.ts`).
 */
import { ebayShown, shownOf, type Changed, type EbayShown, type Shown } from '../../_shared/shown'
import type { Suggestion } from '../../suggestions/_shared/types'
import { count, money, percent } from '../_manager/format'
import { plainWords } from '../../_shared/serverWords'
import { NEEDS_MONEY, askHidden } from '../../_shared/whole'

/** `shown`: what stands on the page, sent back with a yes; `seen`: the one of a question of eBay, in its words. */
export interface Ask_ { /** The object of the server's answer that it is from (_shared/waitingList.ts). */ read?: object; shown?: Shown; seen?: EbayShown; /** Its money, for the numbers of an answer. */ cur?: string | null; id: string; from: 'rule' | 'ebay' | 'guard'; what: string; why: string; now: string; next: string; /** Something to look at first. */ warn?: string; /** The campaign, on a page with many. */ where?: string; /** Why it cannot get a yes from this person. */ held?: string }

const LANE: Record<string, string> = { PLACEMENT_TOP: 'Top of search', PLACEMENT_REST_OF_SEARCH: 'Rest of search', PLACEMENT_PRODUCT_PAGE: 'Product pages' }
const cents = (eur: number | null | undefined, cur: string | null) => (eur == null ? '–' : money(Math.round(eur * 100), cur))
/** Only what the rule looked at: its own numbers are in points or in parts of one. */
function whyOf(s: Suggestion, cur: string | null): string {
  // The rule's own numbers of its own days; else the last 30 days, and then it says so.
  const own = (s.proposedAction as { metrics?: Suggestion['metrics'] } | null)?.metrics, m = own ?? s.metrics, days = own ? '' : ' in 30 days'
  const said = (s.proposedAction as { reason?: string } | null)?.reason ?? s.ruleCriteria ?? null
  const numbers = m ? [m.acos != null ? `ACoS ${percent(m.acos * 100, 0)}` : m.clicks && !m.orders ? 'no sale' : null, m.clicks != null ? `${count(m.clicks)} clicks` : null, m.spendCents ? `${money(m.spendCents, cur)} spent` : null].filter(Boolean).join(', ') + days : ''
  return [plainWords(said, { currency: cur }), numbers].filter(Boolean).join(' · ') || (s.ruleName ?? 'A rule asks')
}
export function ruleAsk(s: Suggestion, cur: string | null): Ask_ {
  const a = (s.proposedAction ?? {}) as { type?: string; placement?: string; query?: string; matchType?: string; to?: string }, name = s.entityType === 'SEARCH_TERM' ? s.source?.keyword ?? a.query ?? s.entityName ?? s.entityId.split(':').at(-1)! : s.entityName ?? s.source?.keyword ?? s.source?.label ?? ''
  const base = { read: s, id: s.id, from: 'rule' as const, shown: shownOf(s), cur, why: whyOf(s, cur), ...(s.source?.campaignName ? { where: s.source.campaignName } : s.entityType === 'CAMPAIGN' && s.entityName ? { where: s.entityName } : {}) }
  switch (s.family) {
    case 'bids': return { ...base, what: `Bid of “${name}”`, now: money(s.current?.bidCents, cur), next: money(s.suggested?.bidCents, cur), ...(s.suggested?.bidCents == null && askHidden(s, true) ? { held: NEEDS_MONEY } : {}) }
    case 'budget': return { ...base, what: 'Budget a day', now: cents(s.current?.dailyBudgetEur, cur), next: cents(s.suggested?.budgetEur, cur), ...(s.suggested?.budgetEur == null && askHidden(s) ? { held: NEEDS_MONEY } : {}) }
    case 'placement': return { ...base, what: LANE[a.placement ?? ''] ?? 'Places', now: s.current?.placementPct == null ? '–' : `+${s.current.placementPct}%`, next: s.suggested?.placementPct == null ? '–' : `+${s.suggested.placementPct}%` }
    case 'negatives': return { ...base, what: `Block “${name}”`, now: 'Shows', next: 'Blocked' }
    case 'new-keywords': return { ...base, what: `New keyword “${name}”`, now: '–', next: s.suggested?.bidCents != null ? `Bid ${money(s.suggested.bidCents, cur)}` : 'A keyword' }
    default: return { ...base, what: s.ruleName ?? 'A change', now: '–', next: (s.proposedAction as { wouldChange?: string } | null)?.wouldChange ?? 'See Suggestions' }
  }
}

export interface EbayProposal { /** What it is about, in one word: it goes back with a yes. */ stamp?: string; id: string; kind: string; entityRef: { listingId?: string; keywordText?: string; campaignId?: string }; /** null: taken out for a person who may not see money. */ proposedAction: { from?: string | number | null; to?: string | number | null }; reasoning: { rule?: string; why?: string; clampNote?: string | null; facts?: Record<string, unknown> } | null; status?: string }
const EBAY: Record<string, (name: string) => string> = {
  adjust_ad_rate: (n) => `Rate of ${n}`, step_ad_rate: (n) => `Rate of ${n}`, bid_down_keyword: (n) => `Bid of ${n}`, bid_up_keyword: (n) => `Bid of ${n}`, adjust_bid: (n) => `Bid of ${n}`, pause_ad: (n) => `Take ${n} out`, pause_keyword: (n) => `Pause ${n}`, add_negative_keyword: (n) => `Block ${n}`, raise_budget: () => 'Budget a day', lower_budget: () => 'Budget a day',
}
const SAID: Array<[RegExp, string]> = [[/^(active|running|enabled)$/i, 'Runs'], [/^removed/i, 'Out of the ads'], [/^paused$/i, 'Paused'], [/^archived$/i, 'Archived']]
const said = (v: string | number | null | undefined): string => (v == null || v === '' ? '–' : SAID.find(([r]) => r.test(String(v)))?.[1] ?? String(v))
/** `names`: the titles of the listings, by their number. */
export function ebayAsk(p: EbayProposal, names: ReadonlyMap<string, string>): Ask_ {
  const item = p.entityRef.listingId, name = p.entityRef.keywordText ? `“${p.entityRef.keywordText}”` : item ? `“${names.get(item) ?? item}”` : 'all listings'
  return { read: p, id: p.id, from: 'ebay', what: (EBAY[p.kind] ?? ((n: string) => `A change of ${n}`))(name), why: plainWords(p.reasoning?.why ?? p.reasoning?.rule, { shop: 'eBay' }) || 'A rule asks', now: said(p.proposedAction.from), next: said(p.proposedAction.to), seen: ebayShown(p), ...(p.proposedAction.to === null ? { held: NEEDS_MONEY } : {}), ...(p.reasoning?.clampNote ? { warn: plainWords(p.reasoning.clampNote, { shop: 'eBay' }) } : {}) }
}

/** The same question with the numbers of the answer; null: another card, it has to be read again. Pure. */
export function askWith(a: Ask_, c: Changed | { now: string; next: string; stamp?: string } | null | undefined): Ask_ | null {
  if (!c) return null
  if (typeof c.now === 'string') return { ...a, now: said(c.now), next: said(c.next as string), seen: { now: c.now, next: c.next as string, stamp: c.stamp ?? null } }
  const { unit, now, next, stamp } = c as Changed
  if (!unit || now == null || next == null) return null
  const say = (v: number) => (unit === 'place' ? `+${v}%` : money(v, a.cur ?? null))
  return { ...a, now: say(now), next: say(next), shown: { now, next, stamp } }
}

export interface Drift { campaignId: string; kind: string; listingId: string | null; /** Both left out: this person may not see money. */ nexusValue?: number | null; ebayValue?: number | null }
export function driftWords(d: Drift, names: ReadonlyMap<string, string>, cur: string | null): { what: string; nexus: string; ebay: string } {
  const of = d.listingId ? `“${names.get(d.listingId) ?? d.listingId}”` : null, show = (v: number | null | undefined) => (v == null ? '–' : d.kind === 'budget' ? money(v, cur) : percent(v, 1))
  if (d.kind === 'ad_removed') return { what: of ?? 'A listing', nexus: 'In the campaign', ebay: 'Gone from it' }
  return { what: d.kind === 'budget' ? 'Budget a day' : of ? `Rate of ${of}` : 'Rate for all listings', nexus: show(d.nexusValue), ebay: show(d.ebayValue) }
}
