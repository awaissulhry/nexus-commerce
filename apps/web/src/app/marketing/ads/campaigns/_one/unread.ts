/** Days nobody read are said, never counted as nothing: " · 29 of 30 days read", in the head beside the days. */
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'

export function readWords({ total }: Pick<AdsPlacesSummary, 'total'>): string {
  const { days, of } = total.read
  return days >= of ? '' : days === 0 ? ' · no day read yet' : ` · ${days} of ${of} days read`
}
