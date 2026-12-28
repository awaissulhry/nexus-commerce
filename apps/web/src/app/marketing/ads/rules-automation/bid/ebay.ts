/**
 * The page with only eBay chosen: "Rates and bids". A listing pays a part of the price when an ad sells (its rate); a keyword
 * pays for a click (its bid). Its own words, the numbers above it and its ready rules. Pure (`ebay.vitest.test.ts`).
 */
import type { Metric } from '@/design-system/components'
import type { AdsOverviewGaps } from '@nexus/shared/ads-overview'

export const EBAY_TITLE = 'Rates and bids', EBAY_SUB = 'On eBay you pay a part of the price when an ad sells, or a bid for a click. Here you see who sets it, and why.'
export const EBAY_VIEWS = [{ value: 'rules', label: 'Rules' }, { value: 'rates', label: 'Rates' }, { value: 'keywords', label: 'Keyword bids' }]
/** Where a rule of eBay is made; `template`: the name of the ready rule it starts from. */
export const EBAY_NEW_RULE = '/marketing/ads/ebay/automation/rules/new'
export const ebayRuleHref = (template: string): string => `${EBAY_NEW_RULE}?template=${encodeURIComponent(template)}`

export interface ReadyRule { id: string; title: string; says: string; /** The name the server knows it by; null: Nexus cannot do it yet. */ template: string | null }
/** What the server has stands first; what it cannot do yet says so. Each one is seen whole before it is saved, and starts on Ask me. */
export const READY: readonly ReadyRule[] = [
  { id: 'down', title: 'The rate goes down when it costs too much', says: 'Over 20% of the sales in 14 days: the rate 10% lower.', template: 'Fee % creep-down (CPS)' },
  { id: 'over', title: 'Never over what a sale earns', says: 'A rate over it goes down to 80% of what a sale earns.', template: 'Rate above break-even — repair (CPS)' },
  { id: 'clicks', title: 'Take out clicks without a sale', says: '30 clicks in 30 days and no sale: the listing leaves the ads.', template: 'Click bleeder — remove ad (CPS)' },
  { id: 'stock', title: 'Back in stock, back in the ads', says: 'A listing with stock again is shown again.', template: 'Restock re-promote (CPS)' },
  { id: 'bid', title: 'Seen, but almost no clicks', says: '1,000 views in 14 days and under 2 clicks: the keyword bid 20% lower.', template: 'Keyword bid-down on thin CTR (CPC)' },
  { id: 'word', title: 'A keyword with clicks and no sale stops', says: '20 clicks in 30 days and no sale: the keyword is paused.', template: 'Keyword bleeder — pause (CPC)' },
  { id: 'best', title: 'Ads only on the best listing', says: 'Of all listings of a product, only the best one gets an ad.', template: null },
  { id: 'new', title: 'Every new listing gets an ad', says: 'A listing that is new for sale goes into a campaign.', template: null },
]

/** The ready rule in plain words; the server knows it by a technical name. */
export const readyTitle = (template: string): string => READY.find((r) => r.template === template)?.title ?? template

/** `on`: the one whose listings are shown now. The numbers of eBay beside the ones of the rules: the rates that lose money, and the listings nobody advertises. What was not read says "–", never 0. */
export function ebayTiles(gaps: Pick<AdsOverviewGaps, 'rates' | 'covered'> | null, error: boolean, on: string | null, to: (which: 'over' | 'none') => void): Metric[] {
  const unread = error ? 'Could not be read' : gaps ? 'Not known' : 'Not read yet', rates = gaps?.rates ?? null, covered = gaps?.covered ?? null, idle = covered ? Math.max(0, covered.live - covered.withAd) : null, worst = rates?.worst ?? null
  return [
    { label: 'Rates over what a sale earns', value: rates ? rates.over : '–', accent: rates?.over ? 'var(--nds-danger)' : 'var(--nds-border-strong)', active: on === 'over', onClick: () => to('over'), hint: !rates ? unread : !rates.over ? 'None' : worst ? `The worst: ${worst.name}${worst.ratePct !== undefined && worst.earnsPct !== undefined ? `, ${pct(worst.ratePct)} of ${pct(worst.earnsPct)}` : ''}` : 'Look at the rates' },
    { label: 'Listings without an ad', value: idle ?? '–', accent: 'var(--nds-primary)', active: on === 'none', onClick: () => to('none'), hint: covered ? `${covered.withAd} of ${covered.live} have one` : unread },
  ]
}
const pct = (v: number) => `${Number(v.toFixed(1))}%`
