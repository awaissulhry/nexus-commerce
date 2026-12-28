/** The page of a campaign. Google and Meta have none in Nexus: they stand in the list of the Ad Manager. */
export function campaignPage(channel: string, id: string): string {
  const shop = channel.toLowerCase()
  return shop === 'google' || shop === 'meta' ? `/marketing/ads/campaigns?chs=${shop}` : shop === 'ebay' ? `/marketing/ads/ebay/campaigns/${encodeURIComponent(id)}` : `/marketing/ads/campaigns/${encodeURIComponent(id)}`
}
