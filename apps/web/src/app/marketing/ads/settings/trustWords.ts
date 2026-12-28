/** Ads settings › Trust in words: one line for a value that differs on Amazon or eBay, and what the page says about the last comparison. Pure (`trustWords.vitest.test.ts`). */
import type { AdsDiffer, AdsDifferWhy, AdsTrustAnswer } from '@nexus/shared/ads-settings'
import { money, percent } from '../campaigns/_manager/format'
import { currencyOf } from '../rules-automation/bid/_shared/format'
import { ebayMarket } from '../_shared/ebayMarket'

/** One difference as the eBay comparison gives it: a rate in percent, a budget in cents. */
export interface EbayDrift { campaignId: string; campaignName: string; marketplace: string; kind: 'ad_rate' | 'budget' | 'ad_removed'; listingId: string | null; /** The name of the listing; null: no listing has this number any more. */ title?: string | null; /** Both left out: this person may not see money. */ nexusValue?: number; ebayValue?: number | null; setAt: string }
export interface TrustRow {
  id: string; channel: 'AMAZON' | 'EBAY'; kind: string; name: string; campaign: { id: string; name: string } | null; market: string | null
  field: string; nexus: string; shop: string; why: AdsDifferWhy; since: string; needs: boolean; canTake: boolean; /** What "Take theirs" sends as seen. */ seen: string | null
  doneAt: string | null; by: string | null; canBack: boolean; ebay: EbayDrift | null
}

export const KIND: Readonly<Record<AdsDiffer['kind'], string>> = { campaign: 'Campaign', group: 'Ad group', keyword: 'Keyword or target', ad: 'Ad of a product' }
const FIELD: Readonly<Record<string, string>> = { state: 'State', dailyBudget: 'Budget a day', biddingStrategy: 'Bidding', name: 'Name', portfolioId: 'Portfolio', targetingType: 'Kind', matchType: 'Match', keywordText: 'Word', value: 'Target', sku: 'Product', existence: 'Is it there?' }
export const fieldWord = (f: string): string => FIELD[f] ?? 'Value'
const VALUE: Readonly<Record<string, string>> = { enabled: 'On', paused: 'Paused', archived: 'Archived', legacy_for_sales: 'Down only', auto_for_sales: 'Up and down', manual: 'Fixed', rule_based: 'By a rule', 'on amazon': 'Yes', 'never sent': 'Never arrived', 'not returned': 'Not found', auto: 'Automatic', exact: 'Exact', phrase: 'Phrase', broad: 'Broad' }
export function valueWord(field: string, v: string | null): string {
  if (field === 'portfolioId') return v ? 'In a portfolio' : 'In no portfolio'
  if (v === null || v === '') return 'Nothing'
  return VALUE[v.toLowerCase()] ?? v
}
export const WHY: Readonly<Record<AdsDifferWhy, string>> = { theirs: 'Changed at the shop', not_taken: 'The shop did not take it', on_way: 'On its way' }

export function rowOf(d: AdsDiffer): TrustRow {
  const cash = d.currency !== null, side = (c: number | null | undefined) => (c === undefined ? 'Hidden' : c === null ? 'Nothing' : money(c, d.currency!))
  return { id: d.id, channel: 'AMAZON', kind: KIND[d.kind], name: d.name, campaign: d.campaign, market: d.market, field: fieldWord(d.field), nexus: cash ? side(d.nexusCents) : valueWord(d.field, d.nexus), shop: cash ? side(d.shopCents) : valueWord(d.field, d.shop), why: d.why, since: d.since, needs: d.needs, canTake: d.canTake && !(cash && d.shopCents === undefined), seen: cash ? (d.shopCents == null ? null : String(d.shopCents / 100)) : d.shop, doneAt: d.doneAt, by: d.by, canBack: d.canBack, ebay: null }
}
/** A budget is in the money of its market: pounds in the United Kingdom. */
export function ebayRowOf(d: EbayDrift): TrustRow {
  const market = ebayMarket(d.marketplace), currency = currencyOf(market), v = (x: number | null | undefined) => (x === undefined ? 'Hidden' : x === null ? 'Not there' : d.kind === 'budget' ? money(x, currency) : percent(x, 1))
  return { id: `ebay:${d.campaignId}:${d.kind}:${d.listingId ?? ''}`, channel: 'EBAY', kind: d.listingId ? d.title || `Listing ${d.listingId}` : 'Campaign', name: d.campaignName, campaign: { id: d.campaignId, name: d.campaignName }, market, field: { ad_rate: 'Ad rate', budget: 'Budget a day', ad_removed: 'Ad' }[d.kind], nexus: v(d.nexusValue), shop: v(d.ebayValue), why: 'theirs', since: d.setAt, needs: true, canTake: d.nexusValue !== undefined, seen: null, doneAt: null, by: null, canBack: false, ebay: d }
}

export interface Said { tone: 'success' | 'warning' | 'neutral'; title: string; words: string }
/** The line on top. "Not compared" is never "all is well": without a fresh comparison an empty list says nothing. */
export function headWords(c: AdsTrustAnswer['compared'], needs: number, when: (at: string) => string): Said {
  if (c.running) return { tone: 'neutral', title: 'Nexus compares now', words: 'It reads all values of Amazon. With many campaigns this takes some minutes. You can go on with your work.' }
  if (c.state === 'never') return { tone: 'warning', title: 'Not compared yet', words: c.failed ?? 'Until the first comparison nobody knows if all is the same. Your ads go on.' }
  if (c.state === 'old') return { tone: 'warning', title: `Not compared since ${when(c.at!)}`, words: `${c.failed ? `The last try did not come to its end: ${c.failed} ` : ''}So nobody knows if all is the same. Your ads go on.` }
  if (needs) return { tone: 'warning', title: needs === 1 ? '1 value is not the same' : `${needs} values are not the same`, words: 'Someone changed a value at a shop, or a shop did not take a change of Nexus. You choose which one is right.' }
  return { tone: 'success', title: 'Same as at the shops', words: `Nexus compared ${when(c.at!)}${c.values ? `: ${c.values.toLocaleString('en-GB')} things of ${c.campaigns ?? 'all'} campaigns` : ''}. Nothing needs you.` }
}
/** How late a report is, by its own rhythm. */
export function feedWords(f: { status: string; lagDays: number | null; lastDataDay: string | null; cadence: string }): { words: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' } {
  if (f.status === 'never') return { words: 'Never came', tone: 'neutral' }
  if (f.status === 'failing') return { words: 'Its last tries failed', tone: 'danger' }
  if (f.status === 'late') return { words: f.lagDays === null ? 'Late' : `${f.lagDays} ${f.lagDays === 1 ? 'day' : 'days'} old`, tone: 'warning' }
  return f.status === 'idle' ? { words: 'Nothing new', tone: 'neutral' } : { words: 'In time', tone: 'positive' }
}
export const FEED: Readonly<Record<string, { name: string; for: string }>> = {
  'daily-perf': { name: 'Campaigns and ads, by day', for: 'Cost, clicks and sales everywhere' }, targeting: { name: 'Keywords, by day', for: 'Bids and rules' }, 'search-terms': { name: 'What people searched', for: 'New keywords and blocks' }, placement: { name: 'Places in the search', for: 'Top of search, product pages' },
  hourly: { name: 'The day of today, by hour', for: 'Hourly bids and “today”' }, sqp: { name: 'What all buyers search', for: 'Analytics and Rank & share' }, 'brand-metrics': { name: 'The brand, by week', for: 'Reporting › Brand' }, economics: { name: 'Fees and cost of each sale', for: 'Profit' },
}
