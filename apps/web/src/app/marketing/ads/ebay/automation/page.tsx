import { movedTo, type OldQuery } from '../../_shared/movedTo'
import { EbayAutomationHub } from './EbayAutomationHub'

export const dynamic = 'force-dynamic'

/** Its lists "Suggestions" and "Applied" stand in the page Suggestions now: an old link (also with `highlight=<question>`) opens there. */
export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  const { tab, highlight, ...rest } = await searchParams
  if (tab === 'suggestions') return movedTo('/marketing/ads/suggestions?chs=ebay', Promise.resolve({ ...rest, ...(highlight ? { open: highlight } : {}) }))
  if (tab === 'applied') return movedTo('/marketing/ads/suggestions?chs=ebay&view=you', Promise.resolve(rest))
  return <EbayAutomationHub />
}
