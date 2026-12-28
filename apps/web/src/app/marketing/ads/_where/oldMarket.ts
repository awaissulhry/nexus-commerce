import { isAdsMarketCode } from '@nexus/shared/ads-places'

/**
 * The pages before had a market of their own in the address (`?market=IT`). Now the bar "Where" holds it (`mks`), and it does not
 * read the old word: without this a saved link opens the places of last time. A choice of the bar in the address is stronger. Pure.
 */
export function marketToWhere(q: URLSearchParams): void {
  const raw = q.get('market')
  if (raw === null) return
  q.delete('market')
  const codes = [...new Set(raw.split(',').map((m) => m.trim().toUpperCase()).filter(isAdsMarketCode))]
  if (codes.length && !q.has('mks') && !q.has('at')) q.set('mks', codes.join(','))
}
