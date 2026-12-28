/** The words and the start of the eBay side of Keyword harvest and Negative targeting. Pure (`searchesOfEbay.vitest.test.ts`). */
import { START_VIEW, type ManagerView } from '../../campaigns/_manager/view'

export type SearchJob = 'sold_no_keyword' | 'clicks_no_sale'
interface Words { title: string; says: string; none: string; noneSays: string; more?: { label: string; href: string } }
export const SEARCHES: Readonly<Record<SearchJob, Words>> = {
  sold_no_keyword: {
    title: 'You harvest by hand on eBay.', says: 'These searches sold and are no keyword yet. Press “Keyword”, look at the bid, and it goes to eBay at once.',
    none: 'Nothing to harvest on eBay', noneSays: 'A search shows up here when it sold and is no keyword yet. Nexus looks again with the next numbers of eBay.',
  },
  clicks_no_sale: {
    title: 'You block by hand on eBay.', says: 'These searches cost clicks and brought no sale. Press “Block”, look at it, and it goes to eBay at once.',
    none: 'No search wastes money on eBay', noneSays: 'A search shows up here when buyers clicked and nobody bought.', more: { label: 'Rules that take out a listing or stop a keyword', href: '/marketing/ads/rules-automation/bid?chs=ebay' },
  },
}
/** The list as it opens: the searches of this page, those that matter most first. */
export const searchView = (job: SearchJob): ManagerView => ({ ...START_VIEW, level: 'searches', filters: { job: [job] }, sort: job === 'sold_no_keyword' ? 'orders' : 'spend' })
