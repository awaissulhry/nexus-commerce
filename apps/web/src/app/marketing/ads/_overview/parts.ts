'use client'

/** What the parts of the Overview share: the question about places and days, and the first of the reads that the others wait for. */
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { Where } from '../_frame'
import type { Read } from '../rules-automation/dayparting/_data/api'

export interface Days { from: string; to: string }
/** `at`, `channels` and `markets` as every ads read takes them, and the days when a person chose some. */
export const asked = (where: Pick<Where, 'query'>, days: Days | null, more: Record<string, string> = {}): string => {
  // How the page is split is a question of the numbers on top only: the other reads are the same for each way to look.
  const q = new URLSearchParams(where.query); q.delete('split')
  for (const [k, v] of Object.entries({ ...(days ?? {}), ...more })) q.set(k, v)
  return q.toString()
}
export interface PartProps {
  where: Where
  days: Days | null
  summary: Read<AdsPlacesSummary>
  /** A part that is lower on the page reads after the numbers on top stand. */
  go: boolean
  put: (next: Record<string, string | null>) => void
}
/** Is a shop of the choice one that Nexus also changes? */
export const shopsOf = (where: Pick<Where, 'has'>) => ({ amazon: where.has('AMAZON'), ebay: where.has('EBAY'), google: where.has('GOOGLE'), meta: where.has('META') })
/** The page of a campaign. Google and Meta have none in Nexus: they stand in the list of the Ad Manager. */
export const campaignHref = (channel: string, id: string): string => (channel === 'GOOGLE' || channel === 'META' ? `/marketing/ads/campaigns?chs=${channel.toLowerCase()}` : channel === 'EBAY' ? `/marketing/ads/ebay/campaigns/${encodeURIComponent(id)}` : `/marketing/ads/campaigns/${encodeURIComponent(id)}`)
