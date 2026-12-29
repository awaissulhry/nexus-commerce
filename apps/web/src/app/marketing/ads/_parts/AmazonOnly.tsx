/** A page that makes something of Amazon, while only eBay is chosen: it says so, why eBay has none of it, and where eBay does the same job. */
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { useOnlyChannel } from '../_where/WhereProvider'

const ADS = '/marketing/ads'
export const AMAZON_ONLY = {
  campaign: { title: 'This page makes campaigns for Amazon', says: 'You look at eBay now. A campaign of eBay is made on its own page: you pick listings, and a rate or a bid.', label: 'New eBay campaign', href: `${ADS}/create?chs=ebay` },
  plan: { title: 'Hourly plans work on Amazon', says: 'You look at eBay now. eBay tells its numbers by the day, so no plan by the hour can work there.', label: 'Rates and bids of eBay', href: `${ADS}/rules-automation/bid?chs=ebay` },
  schedule: { title: 'Budget schedules work on Amazon', says: 'You look at eBay now. eBay tells no hours. The budget a day of its keyword campaigns you change by hand.', label: 'Budgets of eBay', href: `${ADS}/rules-automation/budget?chs=ebay` },
  goal: { title: 'Goals work on Amazon', says: 'You look at eBay now. There a rule keeps the rate inside what a sale earns.', label: 'Rates and bids of eBay', href: `${ADS}/rules-automation/bid?chs=ebay` },
  pool: { title: 'Shared money works on Amazon', says: 'You look at eBay now. There each market has a limit for the month.', label: 'Months of eBay', href: `${ADS}/budget-manager?chs=ebay` },
} as const
export type AmazonOnlyKind = keyof typeof AMAZON_ONLY

export function AmazonOnly({ kind }: { kind: AmazonOnlyKind }) {
  const on = useOnlyChannel('ebay'), x = AMAZON_ONLY[kind]
  return on ? <Banner tone="info" title={x.title} action={<Button size="sm" asChild><AdsLink href={x.href}>{x.label}</AdsLink></Button>}>{x.says}</Banner> : null
}
