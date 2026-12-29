/**
 * The tabs of one campaign, one ad group and one portfolio: which a kind of campaign has, their words, and where an old link
 * leads. Pure (`one.vitest.test.ts`).
 */
import type { AdsManagerKind, AdsManagerLevel } from '@nexus/shared/ads-manager'

export type Tab = 'keywords' | 'searches' | 'blocked' | 'products' | 'groups' | 'automation' | 'settings' | 'audience' | 'history' | 'campaigns' | 'pageone' | 'words'
export const TAB_WORDS: Record<Tab, string> = {
  keywords: 'Keywords', searches: 'Searches', blocked: 'Blocked words', products: 'Products', groups: 'Ad groups', automation: 'Automation', settings: 'Settings', audience: 'Buyers', history: 'History', campaigns: 'Campaigns', pageone: 'Page one', words: 'Shared words',
}
/** What a campaign is, in the words of the page about it. */
export const KIND_LONG: Record<AdsManagerKind, string> = {
  sp_manual: 'Sponsored Products, manual', sp_auto: 'Sponsored Products, automatic', sb: 'Sponsored Brands', sd: 'Sponsored Display', tv: 'Sponsored TV', ebay_general: 'General: pay when it sells', ebay_priority: 'Priority: pay per click', ebay_smart: 'Priority, eBay picks the searches', ebay_offsite: 'Offsite', google: 'Google', meta: 'Meta', other: 'Other',
}
export const PORTFOLIO_TABS: readonly Tab[] = ['campaigns', 'pageone', 'words', 'automation', 'products', 'history']
/** What a campaign of this kind has. What it cannot have is not there: never a tab that is empty by nature. */
export function campaignTabs(kind: AdsManagerKind): readonly Tab[] {
  switch (kind) {
    case 'ebay_general': return ['products', 'automation', 'settings', 'history']
    case 'ebay_priority': return ['keywords', 'searches', 'blocked', 'products', 'groups', 'automation', 'settings', 'history']
    case 'ebay_smart': return ['products', 'searches', 'automation', 'settings', 'history']
    case 'ebay_offsite': return ['settings', 'automation', 'history']
    default: return ['keywords', 'searches', 'blocked', 'products', 'groups', 'automation', 'settings', 'audience', 'history']
  }
}
export const groupTabs = (channel: string): readonly Tab[] => (channel === 'EBAY' ? ['keywords', 'searches', 'blocked', 'products', 'settings', 'history'] : ['keywords', 'searches', 'blocked', 'products', 'settings', 'history'])

/** The words the old pages used in `?tab=`. */
const OLD: Record<string, Tab> = {
  details: 'settings', 'ad-groups': 'groups', 'search-terms': 'searches', 'negative-targets': 'blocked', ads: 'products', activity: 'history', targets: 'keywords', negatives: 'blocked', 'ad-group-negative-targets': 'blocked', 'ad-group-negative-keywords': 'blocked',
  overview: 'campaigns', coverage: 'pageone',
}
/** The tab an address asks for: today's word, or an old one; else the first the thing has. `keywords` of an old portfolio page were its shared words. */
export function tabOf(asked: string | null, has: readonly Tab[]): Tab {
  const word = (asked ?? '').toLowerCase()
  if (word === 'keywords' && has.includes('words')) return 'words'
  const tab = has.includes(word as Tab) ? (word as Tab) : OLD[word]
  return tab && has.includes(tab) ? tab : has[0]!
}
/** The lists that are lists of the Ad Manager. */
export const LEVEL_OF: Partial<Record<Tab, AdsManagerLevel>> = { keywords: 'keywords', searches: 'searches', products: 'ads', groups: 'groups', campaigns: 'campaigns' }

/** Every word of the address that belongs to one tab: another tab starts without them. */
export const TAB_PARAMS = ['q', 'sort', 'dir', 'page', 'size', 'cols', 'set', 'level', 'focus', 'open', 'group', 'match', 'status', 'who', 'low', 'state', 'job', 'spend', 'sales', 'acos', 'roas', 'orders', 'clicks', 'views', 'cpc', 'ctr', 'cvr', 'bid', 'target', 'hide', 'block', 'shop', 'by', 'what'] as const

/** An old address in today's words: its days, and the line it wanted to show. */
export function fromOld(p: URLSearchParams): URLSearchParams {
  const q = new URLSearchParams(p), day = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null)
  const [from, to] = [day(q.get('startDate')), day(q.get('endDate'))]
  if (from && to && from <= to && !q.has('from')) { q.set('from', from); q.set('to', to) }
  q.delete('startDate'); q.delete('endDate')
  // `focus` named one line, by its words (or its id: that one is looked up on the page).
  const focus = q.get('focus')
  if (focus && !isId(focus)) { if (!q.has('q')) q.set('q', focus); q.delete('focus') }
  return q
}
/** Nexus' ids are one long word of letters and digits (a product number of Amazon has ten); a search has spaces or is a real word. */
export const isId = (s: string): boolean => /^(?=.*\d)[a-z][a-z0-9_-]{19,39}$/.test(s)
